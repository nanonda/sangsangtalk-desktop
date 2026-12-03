/* 상상톡 관리 화면(/admin) — docs/p2-contract.md C1·C2, 시안 design/admin.html.
 * 사용자 데이터는 textContent로만 넣는다(innerHTML 금지). */

const $ = (selector) => document.querySelector(selector);
const PAGE_USERS = 20;

/* P2: 메신저에서 고른 테마·글자 크기를 관리 화면에도 쓴다(메신저가 localStorage에 둔 마지막 값). */
(() => {
  let display = {};
  try {
    display = JSON.parse(localStorage.getItem("sangsangtalk.display") || "{}") || {};
  } catch {
    display = {};
  }
  const dark = window.matchMedia?.("(prefers-color-scheme: dark)") || null;
  const apply = () => {
    // 기본은 밝게(PM 결정). "system"을 고른 사람만 Windows 설정을 따른다.
    const theme = display.theme === "dark" ? "dark" : display.theme === "system" && dark?.matches ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
  };
  apply();
  dark?.addEventListener?.("change", apply);
})();
const PAGE_AUDIT = 50;
const ROLE_LABEL = { owner: "소유자", admin: "관리자", moderator: "중재자", member: "일반", guest: "손님" };
const ACTION_LABEL = {
  login: "로그인",
  login_fail: "로그인 실패",
  logout: "로그아웃",
  file_download: "파일 내려받기",
  file_upload: "파일 올리기",
  recall: "메시지 회수",
  admin_users_list: "직원 목록 보기",
  admin_user_create: "직원 추가",
  admin_user_update: "직원 정보 수정",
  admin_user_deactivate: "퇴직 처리",
  admin_user_reactivate: "복귀 처리",
  admin_password: "비밀번호 초기화 요청",
  admin_dept_sync: "부서방 동기화",
  admin_dept_sync_preview: "부서방 미리 보기",
  admin_audit_view: "감사 로그 보기",
  admin_user_logout: "세션 끊기",
  password_change: "비밀번호 변경",
  lock: "화면 잠금",
  unlock_fail: "잠금 해제 실패",
  urgent_send: "중요 메시지",
  notice_ack: "공지 확인",
  session_revoke: "다른 기기 로그아웃",
  admin_policy: "정책 변경",
  avatar_change: "사진 변경",
};

const state = {
  me: null,
  users: [],
  preview: null, // 부서방 동기화 미리 보기(GET dryRun=1)
  audit: [],
  userPage: 1,
  auditPage: 1,
  auditGen: 0,
  editing: null, // 수정 중인 직원(null이면 추가)
  pending: null, // 퇴직·복귀 확인 중인 { user, action }
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(id) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "i");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#${id}`);
  svg.append(use);
  return svg;
}

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function api(method, path, body) {
  const options = { method, headers: {} };
  if (body !== undefined) {
    options.headers["content-type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    showGate("로그인이 끝났습니다. 상상톡에서 다시 로그인하세요.", true);
    throw new ApiError("다시 로그인해 주세요.", 401);
  }
  // 잠겼거나(423) 비밀번호를 먼저 바꿔야 하면(403) 메신저에서 처리한다.
  if ((response.status === 423 && data.locked) || (response.status === 403 && data.mustChangePassword)) {
    location.href = "/";
    throw new ApiError("", response.status);
  }
  if (!response.ok) throw new ApiError(data.error || "요청을 처리하지 못했습니다.", response.status);
  return data;
}

function showGate(text, link) {
  $("#adm").hidden = true;
  $("#gate").hidden = false;
  $("#gate-text").textContent = text;
  $("#gate-link").hidden = !link;
}

let toastTimer = 0;
function toast(text, { error = false } = {}) {
  const node = $("#toast");
  window.clearTimeout(toastTimer);
  node.textContent = text;
  node.classList.toggle("err", error);
  toastTimer = window.setTimeout(() => {
    node.textContent = "";
  }, error ? 8000 : 4000);
}

/* ── K2 초성 검색(docs/p4-contract.md K2, 4-A QA·리뷰 → PM 결정). app.js와 admin.js에 같은 코드를 둔다(바꾸면 둘 다). ──
 * matchKorean(name, query, others) → { hit, rank }
 *   rank 0: 이름 첫 글자부터 맞음 / 1: 이름 어디서든 맞음 / 2: 그 밖의 필드(직위·부서 등, 그냥 포함)
 * 규칙: 이름·검색어의 공백은 무시 · 초성은 그 글자의 초성과 비교 · 완성 글자는 같아야
 *       · 마지막 글자: 받침이 없으면 초성·중성만, 받침이 있으면 "받침 일치" 또는 "이름 글자에 받침이 없고 그 받침이 다음 글자의 초성"
 *         (조합 중 "홍기"·"홍긷" → 홍기동, "김"은 "기현"에 안 걸림) · 쌍자음 구분 · 영문은 대소문자 무시 */
const CHOSEONG = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
// 받침 번호(1~27) → 그 받침을 다음 글자로 넘길 때의 [남는 받침 번호, 넘어가는 초성]
const JONG_SPLIT = { 1: [0, "ㄱ"], 2: [0, "ㄲ"], 3: [1, "ㅅ"], 4: [0, "ㄴ"], 5: [4, "ㅈ"], 6: [4, "ㅎ"], 7: [0, "ㄷ"], 8: [0, "ㄹ"],
  9: [8, "ㄱ"], 10: [8, "ㅁ"], 11: [8, "ㅂ"], 12: [8, "ㅅ"], 13: [8, "ㅌ"], 14: [8, "ㅍ"], 15: [8, "ㅎ"], 16: [0, "ㅁ"], 17: [0, "ㅂ"],
  18: [17, "ㅅ"], 19: [0, "ㅅ"], 20: [0, "ㅆ"], 21: [0, "ㅇ"], 22: [0, "ㅈ"], 23: [0, "ㅊ"], 24: [0, "ㅋ"], 25: [0, "ㅌ"], 26: [0, "ㅍ"], 27: [0, "ㅎ"] };

function hangulParts(char) {
  const code = char ? char.codePointAt(0) - 0xac00 : -1;
  if (code < 0 || code > 11171) return null;
  return { initial: CHOSEONG[Math.floor(code / 588)], medial: Math.floor((code % 588) / 28), final: code % 28 };
}

function charMatches(q, s, last, next) {
  if (q === s) return true;
  if (CHOSEONG.includes(q)) return hangulParts(s)?.initial === q;
  const qp = hangulParts(q);
  if (!qp || !last) return false;
  const sp = hangulParts(s);
  if (!sp || sp.initial !== qp.initial || sp.medial !== qp.medial) return false;
  if (!qp.final || sp.final === qp.final) return true;
  // 조합 중: 친 받침(의 뒷부분)이 다음 글자의 초성으로 넘어갈 수 있으면 맞는 것으로 본다.
  const [rest, moved] = JONG_SPLIT[qp.final] || [];
  return sp.final === rest && hangulParts(next)?.initial === moved;
}

function koreanIndex(name, query) {
  const s = Array.from(name);
  const q = Array.from(query);
  for (let i = 0; i + q.length <= s.length; i += 1) {
    if (q.every((char, j) => charMatches(char, s[i + j], j === q.length - 1, s[i + j + 1]))) return i;
  }
  return -1;
}

function matchKorean(name, query, others = []) {
  const q = String(query || "").normalize("NFC").toLowerCase().replace(/\s+/g, "");
  if (!q) return { hit: true, rank: 0 };
  const n = String(name || "").normalize("NFC").toLowerCase().replace(/\s+/g, "");
  const at = koreanIndex(n, q);
  if (at >= 0) return { hit: true, rank: at === 0 ? 0 : 1 };
  const plain = String(query || "").normalize("NFC").trim().toLowerCase();
  if (others.some((text) => String(text || "").normalize("NFC").toLowerCase().includes(plain))) return { hit: true, rank: 2 };
  return { hit: false, rank: 3 };
}

/* 같은 rank 안에서는 가나다순 */
function byMatch(query, nameOf, othersOf = () => []) {
  return (a, b) => matchKorean(nameOf(a), query, othersOf(a)).rank - matchKorean(nameOf(b), query, othersOf(b)).rank
    || String(nameOf(a) || "").localeCompare(String(nameOf(b) || ""), "ko");
}

function localId(loginId) {
  return String(loginId || "").split("@")[0];
}

function domainOf(loginId) {
  const parts = String(loginId || "").split("@");
  return parts.length > 1 ? parts.slice(1).join("@") : "";
}

function loginDomain() {
  return (typeof state.me?.loginDomain === "string" && state.me.loginDomain.trim()) || domainOf(state.me?.email) || "";
}

function nameOf(userId) {
  return state.users.find((user) => user.userId === userId)?.fullName || (userId ? `#${userId}` : "—");
}

function shortDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : `${date.getMonth() + 1}월 ${date.getDate()}일`;
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function dateInput(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function avatarNode(user) {
  const node = el("span", "av turtle");
  node.setAttribute("aria-hidden", "true");
  const img = document.createElement("img");
  img.src = "/assets/turtle-front.png";
  img.alt = "";
  node.append(img);
  return node;
}

function pager(container, total, size, page, onPage) {
  container.replaceChildren();
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return;
  const button = (label, target, { current = false, aria = "" } = {}) => {
    const node = el("button", "", label);
    node.type = "button";
    if (aria) node.setAttribute("aria-label", aria);
    if (current) node.setAttribute("aria-current", "page");
    node.disabled = target < 1 || target > pages;
    node.addEventListener("click", () => onPage(target));
    return node;
  };
  container.append(button("‹", page - 1, { aria: "이전 쪽" }));
  const shown = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  let last = 0;
  for (const n of [...shown].sort((a, b) => a - b)) {
    if (n - last > 1) container.append(el("span", "gap", "…"));
    container.append(button(String(n), n, { current: n === page, aria: `${n}쪽` }));
    last = n;
  }
  container.append(button("›", page + 1, { aria: "다음 쪽" }));
}

/* ── 화면 전환(#users #dept #audit) ── */

function currentView() {
  const view = location.hash.slice(1);
  return ["users", "dept", "audit", "policy"].includes(view) ? view : "users";
}

function route() {
  const view = currentView();
  for (const name of ["users", "dept", "audit", "policy"]) {
    $(`#view-${name}`).hidden = name !== view;
    const link = $(`#nav-${name}`);
    if (name === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (view === "users") renderUsers();
  if (view === "dept") {
    loadPreview();
    loadSyncInfo();
  }
  if (view === "audit") loadAudit();
  if (view === "policy") loadPolicy();
}

/* ── D1 정책 ── */

const POLICY_EXT_MAX = 50;
const policyState = { data: null, busy: false };

function polSaved(kind, text = "") {
  const node = $("#pol-saved");
  node.replaceChildren();
  node.hidden = !kind;
  node.classList.toggle("err", kind === "err");
  if (!kind) return;
  node.append(icon(kind === "err" ? "a-warn" : "a-check"), kind === "err" ? text || "저장하지 못해 이전 값으로 되돌렸습니다" : "저장됨");
}

function polExtError(text) {
  $("#pol-ext-error").hidden = !text;
  $("#pol-ext-error span").textContent = text || "";
  $("#pol-ext-input").classList.toggle("bad", Boolean(text));
  if (text) $("#pol-ext-input").setAttribute("aria-invalid", "true");
  else $("#pol-ext-input").removeAttribute("aria-invalid");
}

function normalizePolicy(data) {
  const list = (value) => (Array.isArray(value) ? value.filter((ext) => typeof ext === "string").map((ext) => ext.replace(/^\./, "").toLowerCase()) : []);
  const builtIn = list(data?.builtInExtensions);
  return {
    forcePreviewHidden: Boolean(data?.forcePreviewHidden),
    builtIn,
    // blockedExtensions는 합친 목록이다(기본 + 추가). 화면에서는 추가분만 따로 보인다.
    extra: list(data?.blockedExtensions).filter((ext) => !builtIn.includes(ext)),
    maxUploadMb: Number(data?.maxUploadMb) || 0,
  };
}

async function loadPolicy() {
  $("#pol-load-error").textContent = "";
  polSaved("");
  polExtError("");
  try {
    const data = await api("GET", "/api/admin/policy");
    policyState.data = normalizePolicy(data);
  } catch (error) {
    if (error.status === 401 || !error.message) return;
    $("#pol-load-error").textContent = error.message || "정책을 불러오지 못했습니다.";
  }
  renderPolicy();
}

function extChip(ext, removable) {
  const chip = el("span", removable ? "ext-chip" : "ext-chip builtin", ext);
  chip.setAttribute("role", "listitem");
  if (!removable) {
    chip.title = "기본 차단 · 뺄 수 없음";
    return chip;
  }
  const remove = el("button", "");
  remove.type = "button";
  remove.setAttribute("aria-label", `${ext} 차단 풀기`);
  remove.disabled = policyState.busy;
  remove.append(icon("a-x"));
  remove.addEventListener("click", () => {
    savePolicy({ blockedExtensions: policyState.data.extra.filter((item) => item !== ext) }, `${ext} 차단을 풀었습니다.`)
      .then(() => $("#pol-ext-input").focus());
  });
  chip.append(remove);
  return chip;
}

function renderPolicy() {
  const data = policyState.data;
  $("#pol-body").hidden = !data;
  if (!data) return;
  const toggle = $("#pol-preview");
  toggle.setAttribute("aria-checked", String(data.forcePreviewHidden));
  toggle.disabled = policyState.busy;
  $("#pol-preview-on").hidden = !data.forcePreviewHidden;
  $("#pol-builtin-n").textContent = `기본 차단 ${data.builtIn.length}개 · 뺄 수 없습니다`;
  $("#pol-builtin").replaceChildren(...data.builtIn.map((ext) => extChip(ext, false)));
  $("#pol-extra-n").textContent = data.extra.length ? `기관에서 추가 ${data.extra.length}개` : "기관에서 추가한 형식 없음";
  $("#pol-extra").replaceChildren(...data.extra.map((ext) => extChip(ext, true)));
  $("#pol-extra").hidden = !data.extra.length;
  const full = data.extra.length >= POLICY_EXT_MAX;
  $("#pol-ext-note").textContent = `추가 ${data.extra.length}/${POLICY_EXT_MAX} · 점(.) 없이 영문·숫자 1~10자`;
  $("#pol-ext-input").disabled = full || policyState.busy;
  $("#pol-ext-add").disabled = full || policyState.busy;
  $("#pol-max").textContent = data.maxUploadMb ? `${data.maxUploadMb}MB` : "-";
}

/* 바꾸면 바로 저장. 실패하면 서버 값을 다시 읽어 되돌린다. */
async function savePolicy(change, done) {
  if (!policyState.data || policyState.busy) return false;
  const before = policyState.data;
  policyState.busy = true;
  if (change.forcePreviewHidden !== undefined) policyState.data = { ...before, forcePreviewHidden: change.forcePreviewHidden };
  if (change.blockedExtensions !== undefined) policyState.data = { ...before, extra: change.blockedExtensions };
  polSaved("");
  renderPolicy();
  try {
    const data = await api("PATCH", "/api/admin/policy", change);
    policyState.data = normalizePolicy(data);
    polSaved("ok");
    if (done) toast(done);
    return true;
  } catch (error) {
    if (error.status === 401 || !error.message) return false;
    policyState.data = before;
    polSaved("err", (error.status === 400 || error.status === 503) && error.message ? error.message : "");
    if (change.blockedExtensions !== undefined) polExtError(error.message || "");
    try {
      policyState.data = normalizePolicy(await api("GET", "/api/admin/policy"));
    } catch {
      // 읽지 못하면 바꾸기 전 값으로 둔다.
    }
    return false;
  } finally {
    policyState.busy = false;
    renderPolicy();
  }
}

$("#pol-preview").addEventListener("click", async () => {
  const next = !policyState.data?.forcePreviewHidden;
  await savePolicy({ forcePreviewHidden: next }, next ? "모든 직원의 알림 미리 보기를 숨김으로 고정했습니다." : "알림 미리 보기 고정을 풀었습니다.");
  $("#pol-preview").focus();
});

$("#pol-ext-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#pol-ext-input");
  const ext = input.value.trim().toLowerCase().replace(/^\./, "");
  polExtError("");
  if (!/^[a-z0-9]{1,10}$/.test(ext)) {
    polExtError("확장자는 점 없이 영문·숫자 1~10자로 입력해 주세요.");
    input.focus();
    return;
  }
  const data = policyState.data;
  if (data.builtIn.includes(ext)) {
    polExtError(`${ext}는 기본으로 막혀 있습니다.`);
    input.focus();
    return;
  }
  if (data.extra.includes(ext)) {
    input.value = "";
    polExtError(`${ext}는 이미 추가되어 있습니다.`);
    input.focus();
    return;
  }
  if (await savePolicy({ blockedExtensions: [...data.extra, ext] }, `${ext} 형식을 막았습니다.`)) input.value = "";
  input.focus();
});

window.addEventListener("hashchange", route);

/* ── C1 직원 관리 ── */

async function loadUsers() {
  const data = await api("GET", "/api/admin/users");
  state.users = Array.isArray(data.users) ? data.users : [];
  renderFilters();
  renderNavCounts();
}

function departments() {
  return [...new Set(state.users.map((user) => user.department).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko"));
}

function renderFilters() {
  const select = $("#user-dept");
  const keep = select.value;
  select.replaceChildren(new Option("모든 부서", ""));
  for (const dept of departments()) select.append(new Option(dept, dept));
  select.value = departments().includes(keep) ? keep : "";
  const datalist = $("#dept-options");
  datalist.replaceChildren(...departments().map((dept) => new Option(dept)));
  const auditUser = $("#audit-user");
  const keepUser = auditUser.value;
  auditUser.replaceChildren(new Option("모든 직원", ""));
  for (const user of [...state.users].sort((a, b) => a.fullName.localeCompare(b.fullName, "ko"))) auditUser.append(new Option(user.fullName, String(user.userId)));
  auditUser.value = keepUser;
}

function renderNavCounts() {
  $("#nav-users-n").textContent = String(state.users.filter((user) => user.active).length);
  $("#nav-dept-n").textContent = String(departments().length);
}

function filteredUsers() {
  const query = $("#user-q").value.trim().toLowerCase();
  const dept = $("#user-dept").value;
  const which = $("#user-state").value;
  return state.users
    .filter((user) => which === "all" || (which === "active" ? user.active : !user.active))
    .filter((user) => !dept || user.department === dept)
    // K2: 이름은 초성·글자별, 아이디·부서·직위는 그냥 포함. 찾는 중이면 맞는 정도 순서가 먼저다.
    .filter((user) => matchKorean(user.fullName, query, userOthers(user)).hit)
    .sort((a, b) => (query
      ? matchKorean(a.fullName, query, userOthers(a)).rank - matchKorean(b.fullName, query, userOthers(b)).rank || a.fullName.localeCompare(b.fullName, "ko")
      : Number(b.active) - Number(a.active) || (a.department || "").localeCompare(b.department || "", "ko") || a.fullName.localeCompare(b.fullName, "ko")));
}

function userOthers(user) {
  return [String(user.loginId || ""), user.department || "", user.position || ""];
}

function renderUsers() {
  const rows = $("#user-rows");
  const list = filteredUsers();
  const active = state.users.filter((user) => user.active).length;
  $("#user-count").textContent = `재직 ${active}명 · 퇴직 ${state.users.length - active}명`;
  const pages = Math.max(1, Math.ceil(list.length / PAGE_USERS));
  state.userPage = Math.min(state.userPage, pages);
  rows.replaceChildren();
  if (!list.length) {
    const tr = el("tr");
    const td = el("td", "empty", state.users.length ? "조건에 맞는 직원이 없습니다." : "직원이 없습니다.");
    td.colSpan = 7;
    tr.append(td);
    rows.append(tr);
  }
  for (const user of list.slice((state.userPage - 1) * PAGE_USERS, state.userPage * PAGE_USERS)) {
    const tr = el("tr", user.active ? "" : "inactive");
    const name = el("span", "pn");
    name.append(avatarNode(user), el("b", "", user.fullName));
    if (user.userId === state.me.userId) name.append(el("span", "pill member", "나"));
    const id = el("code", "", localId(user.loginId));
    id.title = user.loginId;
    const userDomain = domainOf(user.loginId);
    if (userDomain && userDomain !== loginDomain()) id.append(el("span", "dom", `@${userDomain}`));
    const role = el("span", `pill ${user.role || "member"}`, ROLE_LABEL[user.role] || "일반");
    const status = el("span");
    status.append(el("span", user.active ? "pill on" : "pill off", user.active ? "재직" : user.deactivatedAt ? `퇴직 · ${shortDate(user.deactivatedAt)}` : "퇴직"));
    if (user.active && user.mustChangePassword) {
      const wait = el("span", "pill warn", "비밀번호 변경 대기");
      wait.title = "다음 로그인 때 새 비밀번호를 정해야 합니다.";
      status.append(" ", wait);
    }
    const acts = el("span", "ra");
    const action = (label, handler, danger) => {
      const button = el("button", danger ? "txt-btn danger" : "txt-btn", label);
      button.type = "button";
      button.setAttribute("aria-label", `${user.fullName} ${label}`);
      button.addEventListener("click", () => handler(user, button));
      acts.append(button);
    };
    if (user.active) {
      action("수정", openUserDialog);
      action("비밀번호", openPasswordDialog);
      if (user.userId !== state.me.userId) action("세션 끊기", (target) => askState(target, "logout"));
      // 관리자·소유자는 권한부터 내려야 퇴직 처리할 수 있다. 나 자신도 안 된다.
      if (user.role !== "admin" && user.role !== "owner" && user.userId !== state.me.userId) action("퇴직 처리", (target) => askState(target, "deactivate"), true);
    } else {
      action("복귀 처리", (target) => askState(target, "reactivate"));
    }
    const cells = [name, id, user.department || "—", user.position || "—", role, status, acts];
    cells.forEach((cell, index) => {
      const td = el("td", index === 6 ? "r" : "");
      td.append(cell);
      tr.append(td);
    });
    rows.append(tr);
  }
  pager($("#user-pager"), list.length, PAGE_USERS, state.userPage, (page) => {
    state.userPage = page;
    renderUsers();
  });
}

for (const id of ["#user-q", "#user-dept", "#user-state"]) {
  $(id).addEventListener("input", () => {
    state.userPage = 1;
    renderUsers();
  });
}

/* 추가·수정 패널 */
let dialogOpener = null;

function openUserDialog(user = null, opener = null) {
  state.editing = user;
  dialogOpener = opener || document.activeElement;
  const editing = Boolean(user);
  $("#user-dialog-title").textContent = editing ? `직원 정보 수정 · ${user.fullName}` : "직원 추가";
  $("#user-info").hidden = editing;
  $("#f-name").value = user?.fullName || "";
  $("#f-id-field").hidden = editing;
  $("#f-id").value = "";
  $("#f-domain").textContent = loginDomain() ? `@${loginDomain()}` : "@(도메인 없음)";
  $("#f-dept").value = user?.department || "";
  $("#f-pos").value = user?.position || "";
  $("#f-role-field").hidden = !editing;
  $("#f-role").value = user?.role || "member";
  const self = editing && user.userId === state.me.userId;
  // 소유자 권한은 소유자만 주거나 바꿀 수 있다.
  const iAmOwner = state.me.role === "owner";
  const targetOwner = user?.role === "owner";
  $("#f-role").querySelector('option[value="owner"]').hidden = !iAmOwner && !targetOwner;
  $("#f-role").disabled = self || (targetOwner && !iAmOwner);
  $("#f-role-help").textContent = self ? "내 권한은 바꿀 수 없습니다."
    : targetOwner && !iAmOwner ? "소유자 권한은 소유자만 바꿀 수 있습니다."
      : "관리자·소유자는 관리 화면에 들어올 수 있습니다.";
  $("#f-pw-field").hidden = editing;
  $("#f-pw").value = "";
  const must = $("#f-must");
  $("#f-must-field").hidden = !editing || self;
  must.checked = Boolean(user?.mustChangePassword);
  // 계약은 켜기만 한다(끄는 것은 직원이 비밀번호를 바꾸면 서버가 한다).
  must.disabled = Boolean(user?.mustChangePassword);
  $("#f-must-help").textContent = user?.mustChangePassword
    ? "이미 요청했습니다. 직원이 비밀번호를 바꾸면 자동으로 풀립니다."
    : "켜면 이 직원은 다음에 로그인할 때 새 비밀번호를 정해야 메신저를 쓸 수 있습니다.";
  $("#f-note").hidden = false;
  $("#f-note").textContent = editing ? "부서를 바꾸면 다음 동기화 때 부서 대화방도 옮겨집니다." : "저장하면 부서 대화방에도 자동으로 들어갑니다(다음 동기화 때).";
  $("#user-error").textContent = "";
  $("#user-submit").textContent = editing ? "저장" : "직원 추가";
  $("#user-submit").disabled = false;
  $("#user-dialog").showModal();
  $("#f-name").focus();
}

$("#user-add").addEventListener("click", (event) => openUserDialog(null, event.currentTarget));
$("#user-close").addEventListener("click", () => $("#user-dialog").close());
$("#user-cancel").addEventListener("click", () => $("#user-dialog").close());
$("#user-dialog").addEventListener("close", () => {
  if (dialogOpener?.isConnected) dialogOpener.focus();
});

$("#user-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const editing = state.editing;
  const error = $("#user-error");
  const fullName = $("#f-name").value.trim();
  const department = $("#f-dept").value.trim();
  const position = $("#f-pos").value.trim();
  if (!fullName) {
    error.textContent = "이름을 입력하세요.";
    $("#f-name").focus();
    return;
  }
  let body;
  if (editing) {
    body = { fullName, department, position };
    if (!$("#f-role").disabled && $("#f-role").value !== editing.role) body.role = $("#f-role").value;
    if (!$("#f-must-field").hidden && !$("#f-must").disabled && $("#f-must").checked) body.mustChangePassword = true;
  } else {
    const id = $("#f-id").value.trim();
    const password = $("#f-pw").value;
    if (!loginDomain()) {
      error.textContent = "아이디 도메인을 알 수 없습니다. 서버의 LOGIN_DOMAIN 설정을 확인하세요.";
      return;
    }
    if (!/^[A-Za-z0-9]{6,30}$/.test(id)) {
      error.textContent = "아이디는 영문·숫자 6~30자로 정하세요.";
      $("#f-id").focus();
      return;
    }
    const pwLength = Array.from(password).length;
    // 특수문자 = ASCII 문장부호(한글은 특수문자 아님, PM 결정)
    if (pwLength < 8 || pwLength > 100 || !/[!-\/:-@\[-`{-~]/.test(password)) {
      error.textContent = "비밀번호는 8자 이상이고 특수문자를 하나 이상 넣어야 합니다.";
      $("#f-pw").focus();
      return;
    }
    body = { fullName, loginId: `${id}@${loginDomain()}`, department, position, password };
  }
  const submit = $("#user-submit");
  submit.disabled = true;
  submit.textContent = "저장하는 중…";
  error.textContent = "";
  try {
    const data = editing
      ? await api("PATCH", `/api/admin/users/${editing.userId}`, body)
      : await api("POST", "/api/admin/users", body);
    $("#f-pw").value = "";
    await loadUsers();
    $("#user-dialog").close();
    renderUsers();
    toast(editing ? `${data.user?.fullName || fullName} 님 정보를 고쳤습니다.` : `${data.user?.fullName || fullName} 님을 추가했습니다.`);
  } catch (failure) {
    if (failure.status === 401) return;
    error.textContent = failure.message || "저장하지 못했습니다.";
  } finally {
    submit.disabled = false;
    submit.textContent = editing ? "저장" : "직원 추가";
  }
});

/* 비밀번호(방식 결정 전: 서버 관리자에게 요청) */
function openPasswordDialog(user, opener) {
  dialogOpener = opener || document.activeElement;
  $("#pw-title").textContent = `비밀번호 초기화 · ${user.fullName}`;
  $("#pw-text").value = `${user.fullName} · ${localId(user.loginId)} · ${user.department || "부서 없음"} — 비밀번호 초기화`;
  $("#pw-copied").textContent = "";
  $("#pw-dialog").showModal();
  $("#pw-copy").focus();
}

$("#pw-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("#pw-text").value);
    $("#pw-copied").textContent = "복사했습니다. 서버 관리자에게 전달하세요.";
  } catch {
    $("#pw-text").select();
    $("#pw-copied").textContent = "복사하지 못했습니다. 글을 직접 복사하세요.";
  }
});
$("#pw-dialog").addEventListener("close", () => {
  if (dialogOpener?.isConnected) dialogOpener.focus();
});

/* 퇴직·복귀 확인 */
function askState(user, action) {
  state.pending = { user, action };
  dialogOpener = document.activeElement;
  const deactivate = action === "deactivate";
  const logout = action === "logout";
  $("#state-title").textContent = logout ? `${user.fullName} 님의 세션을 끊을까요?` : deactivate ? `${user.fullName} 님을 퇴직 처리할까요?` : `${user.fullName} 님을 복귀 처리할까요?`;
  $("#state-text").textContent = logout
    ? "열려 있는 상상톡 창이 모두 로그아웃됩니다.\n다시 로그인하면 계속 쓸 수 있습니다.\n도용이 의심되면 비밀번호도 바꾸고, 서버 관리자에게 API 키 재발급을 요청하세요."
    : deactivate
      ? "바로 로그아웃되고 다시 로그인할 수 없습니다.\n주고받은 대화와 파일은 그대로 남습니다.\n부서 대화방에서는 다음 동기화 때 빠집니다.\n나중에 복귀 처리로 되살릴 수 있습니다."
      : "다시 로그인할 수 있게 됩니다.\n부서 대화방에는 다음 동기화 때 들어갑니다.";
  $("#state-ok").textContent = logout ? "세션 끊기" : deactivate ? "퇴직 처리" : "복귀 처리";
  $("#state-ok").className = deactivate || logout ? "btn danger" : "btn primary";
  $("#state-ok").disabled = false;
  $("#state-error").textContent = "";
  $("#state-dialog").showModal();
  $("#state-cancel").focus();
}

$("#state-cancel").addEventListener("click", () => $("#state-dialog").close());
$("#state-dialog").addEventListener("close", () => {
  state.pending = null;
  if (dialogOpener?.isConnected) dialogOpener.focus();
});
$("#state-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const pending = state.pending;
  if (!pending) return;
  const button = $("#state-ok");
  button.disabled = true;
  try {
    const data = await api("POST", `/api/admin/users/${pending.user.userId}/${pending.action}`);
    if (pending.action === "logout") {
      $("#state-dialog").close();
      const ended = Number(data.ended) || 0;
      toast(ended ? `${pending.user.fullName} 님의 세션 ${ended}개를 끊었습니다.` : `${pending.user.fullName} 님은 열린 세션이 없었습니다.`);
      return;
    }
    await loadUsers();
    $("#state-dialog").close();
    renderUsers();
    toast(pending.action === "deactivate" ? `${pending.user.fullName} 님을 퇴직 처리했습니다.` : `${pending.user.fullName} 님을 복귀 처리했습니다.`);
  } catch (failure) {
    if (failure.status === 401) return;
    $("#state-error").textContent = failure.message || "처리하지 못했습니다.";
    button.disabled = false;
  }
});

/* ── C1 부서 대화방 ── */

/* 미리 보기(GET dryRun=1): 관리자가 들어 있지 않은 부서방도 정확하다. 바꾸지 않는다. */
async function loadPreview() {
  $("#dept-rows").replaceChildren(emptyRow(4, "미리 보기를 불러오는 중…"));
  try {
    state.preview = await api("GET", "/api/admin/dept-sync?dryRun=1");
  } catch (failure) {
    if (failure.status === 401) return;
    state.preview = null;
    $("#dept-rows").replaceChildren(emptyRow(4, failure.message || "미리 보기를 가져오지 못했습니다."));
    return;
  }
  renderDept();
}

function emptyRow(span, text) {
  const tr = el("tr");
  const td = el("td", "empty", text);
  td.colSpan = span;
  tr.append(td);
  return tr;
}

function namesText(ids, sign) {
  const names = ids.slice(0, 3).map((id) => {
    const user = state.users.find((item) => item.userId === id);
    return user && !user.active ? `${user.fullName}(퇴직)` : nameOf(id);
  });
  return `${sign}${ids.length} ${names.join(", ")}${ids.length > 3 ? " 외" : ""}`;
}

function renderDept() {
  const rows = $("#dept-rows");
  rows.replaceChildren();
  const details = Array.isArray(state.preview?.details) ? state.preview.details : [];
  $("#nav-dept-n").textContent = String(details.length || departments().length);
  if (!details.length) {
    rows.append(emptyRow(4, "부서가 적힌 직원이 없습니다."));
  }
  for (const item of details) {
    const add = Array.isArray(item.add) ? item.add : [];
    const remove = Array.isArray(item.remove) ? item.remove : [];
    const members = state.users.filter((user) => user.active && user.department === item.name).length;
    const tr = el("tr");
    const nameCell = el("td");
    nameCell.append(el("b", "", item.name));
    const missing = item.action === "create" || item.action === "conflict";
    const roomCell = el("td", "", item.action === "restore" ? `${item.name} (보관됨)` : missing ? "없음" : item.name);
    if (missing) roomCell.style.color = "var(--ink-3)";
    const diffCell = el("td");
    if (item.action === "create") diffCell.append(el("span", "diff new", `새로 만듦 · ${add.length}명`));
    else if (item.action === "restore") diffCell.append(el("span", "diff new", `다시 열기 · ${add.length ? `+${add.length}명` : "인원 그대로"}`));
    else if (item.action === "conflict") diffCell.append(el("span", "diff rm", "같은 이름의 일반 그룹이 있어 만들 수 없음"));
    if (item.action === "update" || item.action === "restore") {
      if (add.length && item.action === "update") diffCell.append(el("span", "diff add", namesText(add, "+")));
      if (remove.length) diffCell.append(el("span", "diff rm", namesText(remove, "−")));
    }
    if (item.action === "none") diffCell.append(el("span", "diff same", "바뀌는 것 없음"));
    tr.append(nameCell, roomCell, el("td", "", `${members}명`), diffCell);
    rows.append(tr);
  }
  const conflicts = Array.isArray(state.preview?.conflicts) ? state.preview.conflicts : [];
  const note = $("#dept-note");
  note.hidden = !conflicts.length;
  note.textContent = conflicts.length ? `이름이 겹치는 일반 그룹(${conflicts.join(", ")})의 이름을 바꾼 뒤 다시 동기화하세요.` : "";
}

function formatTime(iso, { seconds = false } = {}) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const day = `${date.getMonth() + 1}월 ${date.getDate()}일`;
  if (seconds) return `${day} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  return `${day} ${new Intl.DateTimeFormat("ko-KR", { hour: "numeric", minute: "2-digit" }).format(date)}`;
}

/* 마지막 동기화는 감사 로그의 최근 admin_dept_sync로 보여 준다. */
async function loadSyncInfo() {
  try {
    const data = await api("GET", "/api/admin/audit?action=admin_dept_sync");
    const last = (Array.isArray(data.entries) ? data.entries : []).find((entry) => entry.ok !== false);
    $("#sync-last").textContent = last ? `마지막 동기화: ${formatTime(last.at)} (${nameOf(last.userId)})` : "마지막 동기화: 기록 없음";
  } catch {
    // 표시만 못 한다.
  }
}

$("#sync-run").addEventListener("click", async () => {
  const button = $("#sync-run");
  button.disabled = true;
  button.querySelector("span").textContent = "동기화하는 중…";
  $("#sync-error").textContent = "";
  try {
    const data = await api("POST", "/api/admin/dept-sync");
    $("#sync-result-title").textContent = `동기화를 마쳤습니다 · ${new Intl.DateTimeFormat("ko-KR", { hour: "numeric", minute: "2-digit" }).format(new Date())}`;
    const restored = Number(data.restored) || 0;
    $("#sync-created").textContent = `${Number(data.created) || 0}개${restored ? ` (다시 연 대화방 ${restored}개)` : ""}`;
    $("#sync-added").textContent = `${Number(data.added) || 0}명`;
    $("#sync-removed").textContent = `${Number(data.removed) || 0}명`;
    $("#sync-result").hidden = false;
    if (Array.isArray(data.conflicts) && data.conflicts.length) $("#sync-error").textContent = `만들지 못한 부서: ${data.conflicts.join(", ")} (같은 이름의 일반 그룹이 있음)`;
    await loadUsers();
    loadPreview();
    loadSyncInfo();
  } catch (failure) {
    if (failure.status === 401) return;
    $("#sync-error").textContent = failure.message || "동기화하지 못했습니다.";
  } finally {
    button.disabled = false;
    button.querySelector("span").textContent = "지금 동기화";
  }
});

/* ── C2 감사 로그 ── */

/* 감사 로그 "대상" 칸: 백엔드 형식표(실서버=목업, 4-A Q3) 그대로. 모르는 형식은 원래 값 그대로 둔다. */
function fileNameOf(path) {
  const decode = (value) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  const [base, query = ""] = String(path).split("?");
  const last = base.split("/").pop() || "";
  if (!last || /^\.[^./]*$/.test(last)) {
    const named = new URLSearchParams(query).get("name"); // URLSearchParams가 이미 디코딩한다
    if (named) return named;
  }
  return decode(last || base);
}

function auditTarget(entry) {
  const target = String(entry.target ?? "");
  const action = String(entry.action || "");
  const id = /^\d+$/.test(target) ? Number(target) : null;
  switch (action) {
    case "login":
      if (target === "browser_admin") return "브라우저 관리자 로그인";
      break;
    case "login_fail":
      if (target === "app_only") return "데스크톱 앱 전용이라 거부";
      if (target) return localId(target); // 로그인에 쓴 아이디(@ 앞만)
      break;
    case "logout":
      if (target === "unlock_failed") return "잠금 해제 5번 실패로 로그아웃";
      if (target === "unlock_rate_limited") return "잠금 해제 시도 제한(30분)으로 로그아웃";
      break;
    case "lock":
      if (!target) return "화면 잠금";
      break;
    case "unlock_fail":
      if (/^[1-5]$/.test(target)) return `${target}번째 실패`;
      break;
    case "password_change":
      if (target === "rate_limited") return "시도 제한";
      break;
    case "recall":
    case "urgent_send":
      if (id !== null) return `메시지 #${id}`;
      break;
    case "notice_ack": {
      const room = roomOf(target);
      if (room) return room;
      break;
    }
    case "file_upload":
    case "file_download":
      if (target.includes("/")) return fileNameOf(target);
      if (id !== null) return `메시지 #${id}`;
      break;
    case "avatar_change":
      if (target === "upload") return "사진 올림";
      if (target === "delete") return "사진 지움";
      break;
    case "session_revoke": {
      const others = /^others:(\d+)$/.exec(target);
      if (others) return `다른 로그인 ${Number(others[1])}개 끊음`;
      if (/^[a-f0-9]{12}$/i.test(target)) return "로그인 1개 끊음";
      break;
    }
    case "admin_user_create":
      if (id !== null) return nameOf(id);
      break;
    case "admin_user_update": {
      const match = /^(\d+):([a-zA-Z,]*)$/.exec(target);
      if (match) {
        const FIELD = { fullName: "이름", department: "부서", position: "직위", role: "역할", mustChangePassword: "비밀번호 변경 요구" };
        const fields = match[2].split(",").filter(Boolean).map((field) => FIELD[field] || field);
        return `${nameOf(Number(match[1]))} · ${fields.length ? `${fields.join("·")} 바꿈` : "바꾼 것 없음"}`;
      }
      break;
    }
    case "admin_user_deactivate":
      if (id !== null) return `${nameOf(id)} · 퇴직`;
      break;
    case "admin_user_reactivate":
      if (id !== null) return `${nameOf(id)} · 복귀`;
      break;
    case "admin_user_logout": {
      const match = /^(\d+):(\d+)$/.exec(target);
      if (match) return `${nameOf(Number(match[1]))} · 로그인 ${Number(match[2])}개 끊음`;
      break;
    }
    case "admin_password":
      if (id !== null) return `${nameOf(id)} · 비밀번호 초기화 요청`;
      break;
    case "admin_policy": {
      const parts = Object.fromEntries(target.split(",").map((part) => part.split(":")));
      if ("preview" in parts || "ext" in parts) {
        const out = [];
        if ("preview" in parts) out.push(parts.preview === "1" ? "미리 보기 숨김 켬" : "미리 보기 숨김 끔");
        if ("ext" in parts) out.push(`추가 확장자 ${Number(parts.ext) || 0}개`);
        return out.join(" · ");
      }
      break;
    }
    case "admin_dept_sync": {
      const match = /^(\d+)(?:\+(\d+))?\/(\d+)\/(\d+)$/.exec(target);
      if (match) return `부서방 만듦 ${match[1]} · 되살림 ${match[2] || 0} · 넣음 ${match[3]} · 뺌 ${match[4]}`;
      break;
    }
    default:
      break;
  }
  return target || "—";
}

/* "group:12:1012" → "그룹 12 · 메시지 #1012", "general:1012" → "전체 대화방 · 메시지 #1012", "dm:3:1012" → "1:1 홍길동 · …" */
function roomOf(target) {
  const match = /^(general|group:(\d+)|dm:(\d+)(?:-(\d+))?)(?::(\d+))?$/.exec(target);
  if (!match) return "";
  const messageId = match[5] || "";
  let room = "전체 대화방";
  if (match[2]) room = `그룹 ${match[2]}`;
  if (match[3]) room = `1:1 ${nameOf(Number(match[3]))}${match[4] ? ` · ${nameOf(Number(match[4]))}` : ""}`;
  return messageId ? `${room} · 메시지 #${messageId}` : room;
}

async function loadAudit() {
  const gen = ++state.auditGen;
  const params = new URLSearchParams();
  const from = $("#audit-from").value;
  const to = $("#audit-to").value;
  const user = $("#audit-user").value;
  const action = $("#audit-action").value;
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (user) params.set("userId", user);
  // "관리 작업"은 서버의 접두어 필터(admin_*)로 거른다.
  if (action) params.set("action", action === "admin" ? "admin_*" : action);
  $("#audit-count").textContent = "불러오는 중…";
  try {
    const data = await api("GET", `/api/admin/audit?${params}`);
    if (gen !== state.auditGen) return;
    let entries = Array.isArray(data.entries) ? data.entries : [];
    state.audit = entries;
    state.auditPage = 1;
    renderAudit();
  } catch (failure) {
    if (failure.status === 401 || gen !== state.auditGen) return;
    $("#audit-count").textContent = "";
    state.audit = [];
    renderAudit(failure.message || "감사 로그를 가져오지 못했습니다.");
  }
}

function renderAudit(errorText = "") {
  const rows = $("#audit-rows");
  rows.replaceChildren();
  const list = state.audit;
  // 서버는 최신순 1000건까지만 준다.
  if (!errorText) $("#audit-count").textContent = list.length >= 1000 ? "최근 1000건만 표시 · 기간을 좁혀 보세요" : `${list.length}건`;
  if (!list.length) {
    const tr = el("tr");
    const td = el("td", "empty", errorText || "조건에 맞는 기록이 없습니다.");
    td.colSpan = 6;
    tr.append(td);
    rows.append(tr);
  }
  for (const entry of list.slice((state.auditPage - 1) * PAGE_AUDIT, state.auditPage * PAGE_AUDIT)) {
    const tr = el("tr");
    const who = entry.action === "login_fail" && !entry.userId && entry.target !== "app_only" ? localId(entry.target) || "—" : nameOf(entry.userId);
    const ip = el("code", "", entry.ip || "—");
    const action = el("span");
    action.append(el("span", "act", entry.action || ""), ACTION_LABEL[entry.action] || (String(entry.action).startsWith("admin_") ? "관리 작업" : ""));
    const ok = entry.ok !== false;
    const result = el("span", ok ? "pill ok" : "pill fail", ok ? "성공" : "실패");
    const shownTarget = entry.action === "login_fail" && entry.target !== "app_only" ? "—" : auditTarget(entry);
    const targetCell = el("span", "", shownTarget);
    const rawTarget = String(entry.target ?? "");
    if (rawTarget && rawTarget !== shownTarget) targetCell.title = rawTarget;
    const cells = [el("span", "nowrap", formatTime(entry.at, { seconds: true })), who, ip, action, targetCell, result];
    for (const cell of cells) {
      const td = el("td");
      td.append(cell);
      tr.append(td);
    }
    rows.append(tr);
  }
  pager($("#audit-pager"), list.length, PAGE_AUDIT, state.auditPage, (page) => {
    state.auditPage = page;
    renderAudit();
    $("#main").scrollTop = 0;
  });
}

for (const id of ["#audit-from", "#audit-to", "#audit-user", "#audit-action"]) {
  $(id).addEventListener("change", loadAudit);
}

/* ── 시작 ── */

async function boot() {
  let me;
  try {
    const response = await fetch("/api/session");
    if (response.status === 401) {
      showGate("로그인이 필요합니다. 상상톡에서 관리자 계정으로 로그인하세요.", true);
      return;
    }
    me = await response.json();
  } catch {
    showGate("서버에 연결하지 못했습니다.", false);
    return;
  }
  if (!me?.isAdmin) {
    showGate("관리자만 볼 수 있습니다.", true);
    return;
  }
  if (me.locked || me.mustChangePassword) {
    location.href = "/";
    return;
  }
  state.me = me;
  $("#me-role").textContent = ROLE_LABEL[me.role] || "관리자";
  const today = new Date();
  $("#audit-from").value = dateInput(new Date(today.getFullYear(), today.getMonth(), 1));
  $("#audit-to").value = dateInput(today);
  try {
    await loadUsers();
  } catch (failure) {
    if (failure.status === 401) return;
    showGate(failure.status === 403 ? "관리자만 볼 수 있습니다." : failure.message || "관리 정보를 가져오지 못했습니다.", true);
    return;
  }
  const self = state.users.find((user) => user.userId === me.userId);
  $("#me-who").textContent = [me.fullName, self?.position].filter(Boolean).join(" · ");
  $("#gate").hidden = true;
  $("#adm").hidden = false;
  route();
}

boot();
