// K1 (docs/p4-contract.md): the server decides keyword alerts itself (Zulip alert words miss Korean
// particles and compounds). Shared by web/server.mjs and web/dev/mock-server.mjs.
//
// web/data/keywords.json: { version: 1, users: { "<userId>": ["예산", "감사"] } } — the only source of keywords.
// A user without an entry is migrated once from Zulip's alert words (first 10); Zulip is never written to.
import { createJsonStore } from "./json-store.mjs";

export { KEYWORD_MAX as KEYWORD_LIMIT } from "./settings.mjs";
import { KEYWORD_MAX } from "./settings.mjs";
const STORED_MAX = 50; // older lists may be longer than 10 (then only deleting is allowed)
const HANGUL = /[ᄀ-ᇿ㄰-㆏ꥠ-꥿가-힯ힰ-퟿]/;

function normal(text) {
  return String(text || "").normalize("NFC").toLowerCase();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Word-boundary patterns, made once per keyword (a message is checked against every viewer's keywords).
const PATTERNS_MAX = 5000;
const patterns = new Map(); // normalised keyword -> RegExp
function wordPattern(word) {
  let pattern = patterns.get(word);
  if (!pattern) {
    if (patterns.size >= PATTERNS_MAX) patterns.clear();
    // Boundary = not an ASCII letter or digit, so Korean particles and compounds still match:
    // "API를", "KTX로", "2025년", "서울API" hit; "rapid" does not (P4 QA decision).
    pattern = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(word)}(?![A-Za-z0-9])`, "iu");
    patterns.set(word, pattern);
  }
  return pattern;
}

// Keywords found in `text` (the readable body: no mention / quote / marker syntax), in list order.
// A keyword with any Hangul matches anywhere (particles, compounds: "예산" in "추경예산이");
// any other keyword must stand alone among ASCII letters and digits ("API를", "서울API" hit; "rapid" does not).
// Case is ignored, both sides NFC-normalised.
export function keywordHit(text, keywords) {
  const body = normal(text);
  if (!body || !Array.isArray(keywords) || !keywords.length) return [];
  const hits = [];
  for (const keyword of keywords) {
    const word = normal(keyword).trim();
    if (!word || hits.includes(keyword)) continue;
    const found = HANGUL.test(word) ? body.includes(word) : wordPattern(word).test(body);
    if (found) hits.push(keyword);
  }
  return hits;
}

function validList(list) {
  return Array.isArray(list) && list.length <= STORED_MAX
    && list.every((word) => typeof word === "string" && word.length >= 2 && word.length <= 30 && word === word.trim());
}

function validate(data) {
  if (!data || data.version !== 1 || !data.users || typeof data.users !== "object" || Array.isArray(data.users)) {
    throw new Error("invalid keywords store");
  }
  for (const [userId, list] of Object.entries(data.users)) {
    if (!/^\d{1,15}$/.test(userId) || !validList(list)) throw new Error("invalid keywords user");
  }
  return data;
}

export function createKeywordStore(filePath) {
  const store = createJsonStore(filePath, { empty: () => ({ version: 1, users: {} }), validate });
  return {
    // The user's list, or null when the user has no entry yet (not migrated).
    async get(userId) {
      const list = (await store.read()).users[String(userId)];
      return list ? [...list] : null;
    },
    // Writes the list only when there is no entry yet (migration); returns the stored list.
    async init(userId, list) {
      const result = await store.update((data) => {
        const key = String(userId);
        if (data.users[key]) return { changed: false, list: [...data.users[key]] };
        data.users[key] = [...list];
        return { changed: true, list: [...list] };
      });
      return result.list;
    },
    // fn(current list) -> { list } to store, or { status, error } (nothing written).
    async apply(userId, fn) {
      return store.update((data) => {
        const key = String(userId);
        const out = fn([...(data.users[key] || [])]);
        if (!out.list) return { changed: false, ...out };
        data.users[key] = out.list;
        return { changed: true, list: [...out.list] };
      });
    },
  };
}

// Keyword list change for POST / DELETE (same rules on the mock and the server).
// Result: { list } (possibly unchanged) or { status, error }.
export function changeKeywordList(list, method, word, { invalid, full }) {
  if (!word) return { status: 400, error: invalid };
  const index = list.findIndex((one) => normal(one) === normal(word));
  if (method === "POST") {
    if (index !== -1) return { list };
    if (list.length >= KEYWORD_MAX) return { status: 400, error: full };
    return { list: [...list, word] };
  }
  if (index === -1) return { list };
  return { list: list.filter((_, n) => n !== index) };
}
