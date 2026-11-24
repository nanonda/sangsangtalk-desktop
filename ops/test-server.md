# 상상톡 테스트 서버 1대 설치 (폐쇄망, IP 운영)

운영 기본 문서(`README.md`, `rocky9.md`, `firewall.md`, `pki/README.md`)는 **2대 구성**(① 웹, ② WAS·DB)이다.
이 문서는 그 파일들을 **서버 1대**에 모두 올리는 테스트 서버 절차다. 순서대로 따라 하고, 원래 문서와 같은 부분은 링크로 넘긴다.
명령은 따로 적지 않았으면 서버의 root 셸(`sudo -i`)에서 실행한다.

`확인 필요`는 코드·문서로 확인하지 못한 부분이다. 설치하면서 결과를 적어 두고 PM에게 알린다(맨 아래 목록).

## 0. 구성

| 항목 | 값 |
|---|---|
| 서버 | IP `107.10.100.19`, Rocky Linux 9.5 x86_64(설치 당일 `uname -m`로 재확인), 4코어·16GB, OS 디스크 100GB, DATA 디스크 300GB |
| 직원 앱 주소 | `https://107.10.100.19/` — nginx 443 → 상상톡 웹 서버 `127.0.0.1:43123` |
| Zulip 관리 화면 | `https://107.10.100.19:8443/` — 같은 서버의 Docker Zulip(`ZULIP_HTTPS_PORT=8443`). 관리자 PC만 |
| 도메인(DNS) | 없음. IP로 접속하고 인증서도 IP SAN으로 만든다 |
| 로그인 | 아이디/비밀번호. 웹 서버 `LOGIN_DOMAIN=sangsangtalk.test`가 `@sangsangtalk.test`를 붙인다(`docs/p3-contract.md` "추가: 로그인 규칙") |
| 반입 | USB(4GB 넘는 파일 가능) |

```
직원 PC(상상톡 앱) ──443──▶ nginx ─▶ 상상톡 웹 서버(127.0.0.1:43123)
                                         │ https://107.10.100.19:8443 (같은 서버 안, 내부 CA 검증)
관리자 PC ──8443(Zulip 관리 화면)──────▶ Docker Zulip(컨테이너 443) + RabbitMQ·Redis·Memcached
                                         │ 44703 TLS(compose 내부망, publish 안 함)
                                         ▼
                                       PostgreSQL
```

### 2대 문서와 다른 점

| 항목 | 2대(운영 기본) | 1대(이 문서) |
|---|---|---|
| 서버 | ① 웹, ② WAS·DB 따로 | 한 대에 nginx·웹 서버·Docker Zulip 모두 |
| 주소 | DNS 이름(`talk.…`, `zulip.…`) | IP `107.10.100.19` 하나. 포트로 나눈다 |
| Zulip 포트 | 443 | **8443**(nginx가 443을 쓰므로). `ZULIP_HTTPS_PORT=8443` |
| `ZULIP_EXTERNAL_HOST` | `zulip.eumseong.local` | `107.10.100.19:8443`(포트 포함, 아래 8절) |
| `ZULIP_ORIGIN`(웹 서버) | `https://zulip.eumseong.local` | `https://107.10.100.19:8443` |
| 웹 서버 → Zulip | ①에서 ②로 망을 거친다. ②의 DOCKER-USER에서 ① IP 허용 | 같은 서버 안에서 자기 IP의 8443으로 간다. NIC로 들어오는 패킷이 아니므로 DOCKER-USER 허용 목록에 넣지 않는다(10절) |
| 인증서 이름 | DNS SAN | 웹·Zulip 인증서 모두 **IP SAN `107.10.100.19`**. DB는 그대로 `database` |
| `/etc/sangsangtalk` | ② 0700 root, ① 0750 root:sangsangtalk | 0750 root:sangsangtalk(웹 서버 계정이 `ca/`를 읽어야 함). `zulip.env`·`pki/`·`tls/`는 root 전용 |
| 방화벽 | ① firewalld 443, ② DOCKER-USER 443 | firewalld 443(직원 대역), DOCKER-USER **8443(관리자 PC만)** |
| 백업 | ② 전체 백업 + ① `--notes-only` 두 줄 | 전체 백업 한 줄이 `web/data`까지 복사한다(15절) |
| 디스크 | 정하지 않음 | DATA 300GB를 LVM·XFS로 나눠 `/var/lib/docker`, `/opt/sangsangtalk`, `/var/backups/sangsangtalk` |

## 1. 반입 패키지 만들기 (이 PC: Windows + Git Bash + Docker Desktop)

1. Docker Desktop을 켠다. 인터넷이 되어야 한다.
2. 반입할 커밋을 정한다. **로그인 규칙(`LOGIN_DOMAIN`, 아이디 로그인) 구현과 이 문서가 커밋된 뒤의 커밋**이어야 한다. 패키지에는 커밋된 내용만 들어간다(미커밋 변경은 빠짐).
3. Git Bash에서:

```bash
cd /c/SangsangTalk
git log -1 --format='%H %cs %s'               # 반입할 커밋 확인(아래 <커밋>)

# Rocky 9.5 컨테이너 이미지 태그(2026-11-24 PM 확인: rockylinux/rockylinux:9.5 매니페스트 있음)
docker pull --platform linux/amd64 rockylinux/rockylinux:9.5

# 미리보기(아무것도 만들지 않음)
bash ops/make-offline-bundle.sh <커밋> --with-rocky9 --rocky-image rockylinux/rockylinux:9.5 --out "C:/Users/<사용자>/sangsangtalk-offline" --dry-run
# 실제로 만들기
bash ops/make-offline-bundle.sh <커밋> --with-rocky9 --rocky-image rockylinux/rockylinux:9.5 --out "C:/Users/<사용자>/sangsangtalk-offline"
```

- 결과: `C:\Users\<사용자>\sangsangtalk-offline\sangsangtalk-offline-<커밋 12자리>\`
  (`source-<커밋>.tar.gz`, `images/*.tar` 5개, `rpms/`, `node/`, `images.txt`, `MANIFEST.txt`, `SHA256SUMS`). 실패하면 스크립트가 부분 폴더를 지운다.
- `docker pull … :9.5`가 "not found"면 태그가 없는 것이다. 그때는 `--rocky-image`를 빼고(기본 `rockylinux/rockylinux:9` = 받는 날의 최신 9.x) 만든다.
- 확인 필요: 9.5 컨테이너 안의 dnf가 9.5 저장소를 쓰는지 최신 9.x 저장소를 쓰는지. 9.5가 지원 종료되어 9.5 저장소를 찾지 못하면 스크립트가 dnf 오류로 멈춘다. 그때도 `--rocky-image` 없이 만든다.
  어느 쪽이든 `rpms/BUILT-ON.txt`에 받은 컨테이너의 OS 버전이 남는다. 최신 9.x RPM이면 서버에 설치할 때 glibc 같은 기본 패키지가 같은 9.x 안에서 함께 올라갈 수 있다(`rocky9.md` 1절).
- 서버가 `aarch64`라면(설치 당일 `uname -m`) `--platform linux/arm64`로 다시 만든다. 기본값 `linux/amd64`는 x86_64용이다.
- **Git Bash에서는 `--out`을 Windows 형식 경로로 준다**(예 `--out "C:/Users/<사용자>/sangsangtalk-offline"`). 기본값(`~/…` → `/c/Users/…`)으로 두면 Git Bash가 docker `-v` 경로를 잘못 바꿔 RPM이 컨테이너 밖에 남지 않고 "RPM을 하나도 받지 못했다"로 중단된다. `MSYS_NO_PATHCONV=1`은 스크립트의 git 검사를 깨뜨리므로 쓰지 않는다(2026-11-24 확인).

함께 USB에 담을 것:

| 파일 | 어디서 |
|---|---|
| `sangsangtalk-offline-<커밋 12자리>/` 폴더 전체 | 위 결과 |
| 직원 PC 설치파일 `SangsangTalk_<버전>_x64-setup.exe` | GitHub Actions에서 `app_url=https://107.10.100.19/`로 빌드한 것(14절) |
| (필요할 때) Rocky 9.5 DVD ISO | `lvm2`·`cronie` 등 반입 RPM에 없는 기본 패키지가 서버에 없을 때(4·15절) |

## 2. USB 반입과 검증

```bash
uname -m                                   # x86_64 인지 확인(아니면 1절의 --platform)
lsblk -o NAME,SIZE,FSTYPE,MOUNTPOINT       # USB 장치 확인(예 sdc1 — 실제 이름 확인)
mkdir -p /mnt/usb && mount -o ro /dev/<USB 파티션> /mnt/usb
cp -a /mnt/usb/sangsangtalk-offline-<커밋12자리> /opt/
umount /mnt/usb

cd /opt/sangsangtalk-offline-<커밋12자리>
sha256sum -c SHA256SUMS                    # 모든 줄이 OK여야 한다. 하나라도 FAILED면 쓰지 않는다
ln -sfn "$PWD" /opt/sangsangtalk-offline
cat MANIFEST.txt rpms/BUILT-ON.txt
```

- 4GB 넘는 파일은 FAT32에 담을 수 없으므로 USB는 exFAT 또는 NTFS일 것이다. 확인 필요: Rocky 9.5 기본 커널로 그 USB를 마운트할 수 있는지.
  안 되면 관리자 PC에서 SSH(`scp`)로 같은 폴더를 `/opt/`에 복사한 뒤 똑같이 `sha256sum -c`로 검증한다.
- 반입 패키지는 OS 디스크의 `/opt/`에 둔다(DATA 디스크는 4절에서 만든다).

## 3. Rocky 9.5 기본 설정

> **주의: Rocky Linux 9.5는 보안 업데이트가 끝난 마이너 버전이다**(`rocky9.md` 0절). 테스트 서버이므로 9.5로 진행하지만,
> 운영으로 쓰기 전에는 최신 9.x로 올리거나 새로 설치한다.

`rocky9.md` 1절을 그대로 따른다. 요점:

```bash
cat /etc/rocky-release ; uname -m ; getenforce       # 9.5, x86_64, Enforcing
timedatectl set-timezone Asia/Seoul
hostnamectl set-hostname <기관 규칙의 이름>
```

- SELinux는 `Enforcing` 그대로 둔다.
- 반입 RPM 로컬 저장소 등록(`/etc/yum.repos.d/sangsangtalk-offline.repo`)과 `D=(dnf …)` 배열, `--assumeno` 미리보기는 `rocky9.md` 1절의 명령을 그대로 쓴다.
  미리보기는 Docker 묶음과 nginx **둘 다** 해 본다(1대에 모두 설치하므로).
- chrony: `rocky9.md` 1절. 내부 NTP 주소는 확인 필요(없으면 지금은 건너뛰고 서버 시각만 맞춘다).
- `"${D[@]}" install policycoreutils-python-utils` (`semanage`가 7절에서 필요).

## 4. DATA 디스크: LVM + XFS

DATA 300GB 디스크에 논리 볼륨 셋을 만든다. 용량은 볼륨 그룹 비율로 나눈다(디스크 표기가 GB/GiB 중 무엇이든 맞게).

| 논리 볼륨 | 비율 | 마운트 | 내용 |
|---|---|---|---|
| `lv_docker` | 50% | `/var/lib/docker` | 이미지·컨테이너·볼륨(Zulip 첨부, PostgreSQL) |
| `lv_app` | 7% | `/opt/sangsangtalk` | 소스, 웹 서버 데이터(`web/data`) |
| `lv_backup` | 40% | `/var/backups/sangsangtalk` | `backup.sh` 결과 |
| (남김) | 3% | — | 나중에 `lvextend`용 |

**Docker를 설치하기 전에** 한다(`/var/lib/docker`가 비어 있어야 한다).

> **경고: `DISK`에 OS 디스크나 USB를 넣으면 그 디스크의 데이터가 모두 지워진다.** 아래 4-1의 확인을 모두 통과한 디스크만 쓴다.

**4-1. 빈 디스크 확인**

```bash
rpm -q lvm2 xfsprogs                       # 둘 다 있어야 한다. 없으면 Rocky 9.5 DVD ISO를 저장소로 걸어 설치(rocky9.md 1절 괄호)
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINT  # 파티션·파일시스템이 없는 약 300GB 디스크를 찾는다
DISK=/dev/<DATA 디스크>                    # 예 /dev/sdb — 반드시 lsblk로 확인(확인 필요: 실제 장치 이름)

[ -b "$DISK" ] && [ "$(lsblk -dno TYPE "$DISK")" = disk ] || { echo "중단: $DISK 는 디스크 블록 장치가 아니다"; false; }
lsblk -no NAME,FSTYPE,MOUNTPOINT "$DISK"   # 한 줄(디스크 자신)이고 FSTYPE·MOUNTPOINT가 비어 있어야 한다. 파티션이 보이면 중단
wipefs -n "$DISK"                          # 아무것도 출력하지 않아야 한다(-n: 읽기만, 지우지 않음). 출력이 있으면 중단
pvs                                        # $DISK 가 목록에 없어야 한다
lsblk -dno SIZE "$DISK"                    # 약 300G 인지
```

위 다섯 가지 중 하나라도 어긋나면 진행하지 않고 PM에게 보고한다.

**4-2. 볼륨 만들기** (한 번만 실행)

```bash
pvcreate "$DISK"
vgcreate vg_data "$DISK"
lvcreate -n lv_docker -l 50%VG vg_data
lvcreate -n lv_app    -l 7%VG  vg_data
lvcreate -n lv_backup -l 40%VG vg_data
lvs vg_data                                # lv_docker·lv_app·lv_backup 세 개가 보여야 한다. 아니면 여기서 멈춘다
mkfs.xfs /dev/vg_data/lv_docker
mkfs.xfs /dev/vg_data/lv_app
mkfs.xfs /dev/vg_data/lv_backup
```

**4-3. fstab과 마운트** (`lvs`로 세 볼륨을 확인한 뒤)

```bash
mkdir -p /var/lib/docker /opt/sangsangtalk /var/backups/sangsangtalk
if grep -q 'vg_data-lv_' /etc/fstab; then
  echo "이미 fstab 에 vg_data 줄이 있다. 추가하지 않는다:"; grep 'vg_data-lv_' /etc/fstab
else
  cat >>/etc/fstab <<'EOF'
/dev/mapper/vg_data-lv_docker  /var/lib/docker            xfs  defaults  0 0
/dev/mapper/vg_data-lv_app     /opt/sangsangtalk          xfs  defaults  0 0
/dev/mapper/vg_data-lv_backup  /var/backups/sangsangtalk  xfs  defaults  0 0
EOF
fi
systemctl daemon-reload
mount -a
findmnt --verify                           # 오류(error)가 없어야 한다. fstab이 틀리면 재부팅 때 응급 모드로 떨어진다
chmod 0700 /var/backups/sangsangtalk
restorecon -Rv /var/lib/docker /opt/sangsangtalk /var/backups/sangsangtalk   # 마운트 지점 SELinux 라벨을 정책 기본값으로
df -h /var/lib/docker /opt/sangsangtalk /var/backups/sangsangtalk
xfs_info /var/lib/docker | grep ftype      # ftype=1 이어야 Docker overlay2가 동작한다
```

- 백업 볼륨이 같은 서버·같은 디스크에 있으므로 디스크 고장에는 대비가 안 된다. 테스트 서버라도 중요한 시험 데이터가 생기면 백업 폴더를 USB 등으로 따로 꺼낸다.
- 재부팅 뒤 세 곳이 다시 붙는지 한 번 확인한다(`reboot` 후 `df -h`).

## 5. Docker CE, 이미지, 소스

`rocky9.md` 2절대로 Docker CE를 설치하되, **시작하기 전에** 4절에서 붙인 `/var/lib/docker`의 SELinux 라벨을 확인한다
(Podman 제거 → `"${D[@]}" install docker-ce …` → `/etc/docker/daemon.json`(`selinux-enabled: true` 등) → 아래 라벨 확인 → `systemctl enable --now docker`).

```bash
# docker-ce 설치 뒤, docker 시작 전
restorecon -R /var/lib/docker
ls -Zd /var/lib/docker                     # container_var_lib_t 여야 한다. 다르면 시작하지 말고 PM에게 보고
systemctl enable --now docker
```

```bash
docker info --format '{{.ServerVersion}} {{.Driver}} root={{.DockerRootDir}}'   # root=/var/lib/docker
for f in /opt/sangsangtalk-offline/images/*.tar; do docker load -i "$f"; done
docker image ls

# 소스: 맨 위 sangsangtalk-<커밋>/ 폴더를 벗겨 /opt/sangsangtalk(lv_app) 바로 아래에 푼다
tar -xzf /opt/sangsangtalk-offline/source-*.tar.gz -C /opt/sangsangtalk --strip-components=1
restorecon -R /opt/sangsangtalk
ls /opt/sangsangtalk                       # ops/ web/ desktop/ … 이 보여야 함
```

이미지 ID가 `images.txt`와 달라 보이는 것은 이미지 저장소 방식 차이일 수 있다(`README.md` 배치 순서 1번). 검증 기준은 2절의 `sha256sum -c`다.

## 6. 계정과 설정 폴더

웹 서버 전용 계정을 먼저 만든다(`systemd/sangsangtalk-web.service` 머리 주석과 같음). 1대에서는 이 계정이 `/etc/sangsangtalk/ca/`를 읽어야 하므로 `/etc/sangsangtalk`을 0750 root:sangsangtalk로 만든다.

```bash
useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin sangsangtalk
install -d -o sangsangtalk -g sangsangtalk -m 0700 /opt/sangsangtalk/web/data
install -d -o root -g sangsangtalk -m 0750 /etc/sangsangtalk
install -d -o root -g root         -m 0700 /etc/sangsangtalk/tls          # nginx 인증서·키
install -d -o root -g sangsangtalk -m 0750 /etc/sangsangtalk/ca           # 웹 서버가 읽는 루트 CA
install -d -o root -g root         -m 0700 /etc/sangsangtalk/pki /etc/sangsangtalk/pki/db /etc/sangsangtalk/pki/zulip   # 컨테이너용
```

## 7. 인증서 (내부 CA, IP SAN)

`pki/README.md`의 2순위(자체 내부 CA) 방법이다. 스크립트는 IP 주소를 IP SAN으로 넣는다(`make-internal-ca.sh`의 `is_ip`).
웹(nginx)과 Zulip은 같은 IP지만 인증서는 따로 만든다. DB는 2대와 같이 compose 서비스 이름 `database`.

```bash
cd /opt/sangsangtalk
bash ops/pki/make-internal-ca.sh --out /root/sangsangtalk-pki --org "SangsangTalk Test" \
  --web 107.10.100.19 --zulip 107.10.100.19 --db database
P=/root/sangsangtalk-pki
openssl x509 -in $P/web/server.crt -noout -subject -ext subjectAltName                 # IP Address:107.10.100.19
openssl x509 -in $P/zulip/zulip.combined-chain.crt -noout -subject -ext subjectAltName  # IP Address:107.10.100.19
openssl x509 -in $P/db/server.crt -noout -subject -ext subjectAltName                  # DNS:database
```

배치(경로는 `pki/README.md`와 같고 CA 파일 이름만 테스트용):

```bash
# nginx(ops/nginx/sangsangtalk.conf 의 경로)
install -o root -g root -m 0644 $P/web/server.crt /etc/sangsangtalk/tls/talk.fullchain.pem
install -o root -g root -m 0600 $P/web/server.key /etc/sangsangtalk/tls/talk.key
# 웹 서버(Node)가 Zulip 인증서를 검증할 CA → web.env 의 ZULIP_CA_FILE
install -o root -g sangsangtalk -m 0640 $P/ca/ca.crt /etc/sangsangtalk/ca/sangsangtalk-test-root-ca.pem
# DB 인증서와 DB 검증용 CA → zulip.env 의 ZULIP_DB_TLS_DIR, ZULIP_DB_CA_FILE
install -o root -g root -m 0644 $P/db/server.crt /etc/sangsangtalk/pki/db/server.crt
install -o root -g root -m 0600 $P/db/server.key /etc/sangsangtalk/pki/db/server.key
install -o root -g root -m 0644 $P/ca/ca.crt     /etc/sangsangtalk/pki/ca.crt
# Zulip HTTPS 인증서(9절에서 zulip 볼륨으로 복사)
install -o root -g root -m 0644 $P/zulip/zulip.combined-chain.crt /etc/sangsangtalk/pki/zulip/
install -o root -g root -m 0600 $P/zulip/zulip.key                /etc/sangsangtalk/pki/zulip/
# SELinux: 컨테이너가 읽는 pki/ 에 영구 라벨(rocky9.md 2절, pki/README.md)
semanage fcontext -a -t container_file_t '/etc/sangsangtalk/pki(/.*)?'
restorecon -Rv /etc/sangsangtalk
ls -Z /etc/sangsangtalk/pki /etc/sangsangtalk/pki/db /etc/sangsangtalk/pki/zulip    # container_file_t
```

- 직원 PC·관리자 PC에 넣을 루트 인증서는 `$P/ca/ca.crt`(공개 파일)다(설치는 14절).
- `$P/ca/ca.key`(루트 키)는 발급이 끝나면 서버에서 지우고 오프라인 매체에 보관한다(`pki/README.md`). 인증서 갱신 때 다시 필요하다.

## 8. `/etc/sangsangtalk/zulip.env`

`compose/compose.was-db.yaml`이 요구하는 값을 모두 넣는다. 비밀값 6개는 서버에서 만들고 화면에 출력하지 않는다.
16진수(`openssl rand -hex`)로 만드는 이유: 이 값들이 RabbitMQ 설정 파일(`default_pass = …`)과 Memcached SASL 파일 줄에 그대로 들어가므로 특수문자를 피한다.

**이 블록은 한 번만 실행한다.** 다시 실행하면 비밀값이 새로 만들어져 이미 만든 DB와 맞지 않게 된다. 그래서 파일이 이미 있으면 아무것도 하지 않고 멈춘다.

```bash
if [ -e /etc/sangsangtalk/zulip.env ]; then
  echo "중단: /etc/sangsangtalk/zulip.env 가 이미 있다. 덮어쓰지 않는다(값을 바꾸려면 편집기로 해당 줄만 고친다)."
else
install -o root -g root -m 0600 /dev/null /etc/sangsangtalk/zulip.env
{
  for k in POSTGRES_PASSWORD MEMCACHED_PASSWORD RABBITMQ_PASSWORD REDIS_PASSWORD SECRET_KEY EMAIL_PASSWORD; do
    printf 'ZULIP__%s=%s\n' "$k" "$(openssl rand -hex 32)"
  done
  cat <<'EOF'
ZULIP_EXTERNAL_HOST=107.10.100.19:8443
ZULIP_ADMINISTRATOR=admin01@sangsangtalk.test
ZULIP_APP_BIND_ADDRESS=107.10.100.19
ZULIP_HTTPS_PORT=8443
ZULIP_DB_TLS_DIR=/etc/sangsangtalk/pki/db
ZULIP_DB_CA_FILE=/etc/sangsangtalk/pki/ca.crt
EOF
} >>/etc/sangsangtalk/zulip.env
fi
grep -c '^ZULIP__' /etc/sangsangtalk/zulip.env        # 6
cd /opt/sangsangtalk
docker compose --env-file /etc/sangsangtalk/zulip.env -f ops/compose/compose.was-db.yaml config --quiet && echo "compose 설정 OK"
```

| 변수 | 값 | 설명 |
|---|---|---|
| `ZULIP__POSTGRES_PASSWORD` 등 `ZULIP__*` 6개 | `openssl rand -hex 32` | `ZULIP__EMAIL_PASSWORD`는 메일을 쓰지 않으므로 아무 값(M12). **PostgreSQL 비밀번호는 DB를 처음 만들 때 정해지므로** 첫 기동 뒤에는 바꾸지 않는다 |
| `ZULIP_EXTERNAL_HOST` | `107.10.100.19:8443` | 관리자 PC·웹 서버가 Zulip에 붙는 주소(호스트:포트). 웹 서버 `ZULIP_ORIGIN`의 호스트·포트와 같아야 한다 |
| `ZULIP_ADMINISTRATOR` | `admin01@sangsangtalk.test` | 서버 관리자 주소(메일은 가지 않음) |
| `ZULIP_APP_BIND_ADDRESS` | `107.10.100.19` | Zulip을 이 주소의 `ZULIP_HTTPS_PORT`에만 publish(0.0.0.0 아님) |
| `ZULIP_HTTPS_PORT` | `8443` | 호스트 포트. 컨테이너 안은 443 그대로(`8443:443`). nginx의 443과 겹치지 않게 |
| `ZULIP_DB_TLS_DIR` | `/etc/sangsangtalk/pki/db` | DB `server.crt`·`server.key` |
| `ZULIP_DB_CA_FILE` | `/etc/sangsangtalk/pki/ca.crt` | DB 인증서를 발급한 루트(`verify-full`) |

- `zulip.env`를 잃으면 compose를 다시 띄울 수 없다(DB 비밀번호). 기관 절차에 따라 안전한 곳에 사본을 둔다. 저장소·문서·메신저에는 올리지 않는다.
- **`ZULIP_EXTERNAL_HOST`에 포트를 붙이는 방식의 근거:** 개발용 `compose.yaml`이 같은 방식이다
  (`SETTING_EXTERNAL_HOST` 기본 `localhost.localdomain:9991`, 포트 `9991:443`). 웹 서버는 Zulip에 요청할 때 Node 기본 `Host` 헤더(`호스트:포트`, 기본 포트가 아니면 포트 포함)를 보내므로
  `107.10.100.19:8443`과 같아진다. 개발 환경은 이 조합(이름 + 443이 아닌 호스트 포트)으로 매일 쓰고 있다.
  **확인 필요:** 호스트가 DNS 이름이 아니라 **IP 주소**일 때 Zulip 12.3이 문제없이 동작하는지(Django `ALLOWED_HOSTS`, 루트 도메인 조직 찾기). 이 PC에서 Docker가 꺼져 있어 이미지 안 코드를 읽지 못했다.
  9절 기동 뒤 `curl`(13절)과 관리자 PC 브라우저로 확인한다. 400 Bad Request나 "조직이 없음"이 나오면 PM에게 보고한다.

## 9. Zulip 기동 (첫 기동 마이그레이션 대기)

**9-1. 먼저 DOCKER-USER(8443은 관리자 PC만).** Docker가 publish한 포트는 firewalld를 거치지 않는다. 그래서 `compose up` **전에** 이 규칙을 넣어 8443이 직원 대역에 열리는 시간이 없게 한다.
`firewall.md` "Docker 포트 제한" 절의 스크립트와 유닛을 그대로 쓰고 **값만** 바꾼다(확인 필요: 실제 관리자 PC IP).

```bash
ip -o -4 addr show | awk '$4 ~ /^107\.10\.100\.19\//{print $2}'   # 107.10.100.19 가 붙은 NIC 이름(아래 IF)
```

```bash
# /usr/local/sbin/sangsangtalk-docker-user.sh (0700 root) 에서 바꿀 세 줄
IF=<위에서 찾은 NIC>         # 예 ens192
PORT=8443                   # ZULIP_HTTPS_PORT
ALLOW=(<관리자 PC IP>)      # 웹 서버는 같은 서버라 넣지 않는다(10절 5번)
```

그다음 `firewall.md`대로 `/etc/systemd/system/sangsangtalk-docker-user.service`를 만들고 `systemctl daemon-reload && systemctl enable --now sangsangtalk-docker-user`.
`iptables -S DOCKER-USER`에 `--ctorigdstport 8443`의 관리자 PC `RETURN`과 `DROP` 줄이 보이면 9-2로 넘어간다.

**9-2. Zulip 기동**

```bash
cd /opt/sangsangtalk
C=(docker compose --env-file /etc/sangsangtalk/zulip.env -f ops/compose/compose.was-db.yaml)
M=(exec -u zulip zulip /home/zulip/deployments/current/manage.py)

"${C[@]}" create            # 볼륨(sangsangtalk_zulip 등)과 컨테이너를 만든다(아직 시작 안 함)
# Zulip HTTPS 인증서를 zulip 볼륨의 /data/certs/manual/ 에 넣는다(CERTIFICATES=manual, pki/README.md)
docker run --rm -v sangsangtalk_zulip:/data -v /etc/sangsangtalk/pki/zulip:/src:ro,z \
  --entrypoint sh ghcr.io/zulip/zulip-server:12.3-0 -c \
  'install -d -m 0755 /data/certs/manual &&
   install -m 0600 /src/zulip.key /data/certs/manual/zulip.key &&
   install -m 0644 /src/zulip.combined-chain.crt /data/certs/manual/zulip.combined-chain.crt'
"${C[@]}" up -d
"${C[@]}" logs -f zulip     # "Database migrations completed." 이 나올 때까지 기다린 뒤 Ctrl+C
"${C[@]}" ps                # 5개 서비스가 running
```

- 새 DB이므로 PGroonga(한국어 검색)가 처음부터 켜진 채로 만들어진다. 첫 기동은 DB 초기화와 전체 마이그레이션 때문에 몇 분 걸릴 수 있다. 도중에 컨테이너를 끄지 않는다(`README.md` "2단계 운영 반영" 1절).
- PGroonga 확장 확인(버전 한 줄): `"${C[@]}" exec -T database psql -U zulip -d zulip -Atc "select extversion from pg_extension where extname='pgroonga'"`
- SELinux 거부가 의심되면 `ausearch -m AVC -ts recent`(`rocky9.md` 확인 필요 항목).

## 10. 방화벽

`firewall.md`의 규칙을 1대에 맞춘 것이다. 아래 값은 실제 값으로 바꾼다(확인 필요: 직원 PC 대역, 관리자 PC IP, NIC 이름).

| # | 출발 | 도착 | 포트 | 용도 | 막는 곳 |
|---|---|---|---|---|---|
| 1 | 직원 PC 대역 | 서버 | 443/tcp | 상상톡 앱 → nginx | firewalld |
| 2 | 관리자 PC | 서버 | 443/tcp | 상상톡 화면 확인(선택) | firewalld |
| 3 | 관리자 PC | 서버 | 8443/tcp | Zulip 관리 화면 | DOCKER-USER |
| 4 | 관리자 PC | 서버 | 22/tcp | SSH | firewalld |
| 5 | 서버 자신(웹 서버) | 서버 자신 `107.10.100.19:8443` | 8443/tcp | 웹 서버 → Zulip API | 규칙 없음(아래) |

**열지 않는 것:** 직원 PC → 8443(Zulip 직접 접속, `README.md` "3단계 운영 반영" 1절), 43123(웹 서버는 127.0.0.1에서만 들음), DB·큐·캐시(publish 안 함).

8443(3번)은 9-1의 DOCKER-USER가 이미 막고 있다. 여기서는 firewalld로 SSH와 443을 정한다.

> **VM 콘솔(가상화 관리 화면의 콘솔) 접근을 확보한 뒤 진행한다.** 관리자 PC IP를 잘못 넣고 SSH를 public에서 빼면 SSH로 다시 들어올 수 없다.

**10-1. 값 검사와 허용 추가** (아직 아무것도 빼지 않는다). 값이 틀리면 `중단:`을 출력하고 아무 규칙도 넣지 않는다.

```bash
STAFF=<직원 PC 대역, 예 107.10.0.0/16>
ADMIN=<관리자 PC IP, 예 107.10.100.50>

ipv4_ok() {   # 점 네 개의 0~255, 앞자리 0 없음
  [[ $1 =~ ^(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){3}$ ]] || return 1
  local o; for o in ${1//./ }; do (( o <= 255 )) || return 1; done
}
if ipv4_ok "$ADMIN" && [[ $STAFF == */* ]] && ipv4_ok "${STAFF%/*}" \
   && [[ ${STAFF#*/} =~ ^([8-9]|[12][0-9]|3[0-2])$ ]]; then
  firewall-cmd --permanent --new-zone=sstalk-admin
  firewall-cmd --permanent --zone=sstalk-admin --add-source="$ADMIN/32"
  firewall-cmd --permanent --zone=sstalk-admin --add-service=ssh
  firewall-cmd --permanent --zone=sstalk-admin --add-service=https
  firewall-cmd --permanent --zone=public --add-rich-rule="rule family=\"ipv4\" source address=\"$STAFF\" service name=\"https\" accept"
  firewall-cmd --reload
  firewall-cmd --list-all --zone=sstalk-admin ; firewall-cmd --list-all --zone=public
else
  echo "중단: ADMIN(IPv4 하나) 또는 STAFF(IPv4/8~32 대역) 형식이 틀렸다. ADMIN=$ADMIN STAFF=$STAFF"
fi
```

- `--new-zone`은 이미 같은 존이 있으면 오류를 내고 나머지 줄은 계속된다(다시 실행했을 때).

**10-2. 새 SSH 창으로 확인.** 지금 SSH 창은 닫지 않은 채, 관리자 PC에서 **새** SSH 창으로 서버에 접속되는지 본다.
접속되면 `sstalk-admin` 존이 관리자 PC에 맞게 걸린 것이다. 안 되면 10-3을 하지 말고 `ADMIN` 값을 다시 본다.

**10-3. public에서 SSH 등 빼기** (10-2가 된 뒤에만)

```bash
firewall-cmd --permanent --zone=public --remove-service=ssh
firewall-cmd --permanent --zone=public --remove-service=cockpit
firewall-cmd --permanent --zone=public --remove-service=dhcpv6-client
firewall-cmd --reload
firewall-cmd --list-all --zone=public          # services 에 ssh 가 없고, rich rules 에 STAFF 의 https 가 있다
```

다시 관리자 PC에서 새 SSH 창으로 접속되는지 한 번 더 본다.

**웹 서버 → Zulip(5번)이 DOCKER-USER에 걸리지 않는 이유:** 규칙은 `-i <NIC>`(그 NIC로 **들어오는** 패킷)에만 걸린다.
웹 서버가 자기 IP `107.10.100.19:8443`으로 여는 연결은 서버 안에서 만들어진 패킷이라 NIC로 들어오지 않고, Docker 문서상 DOCKER-USER가 있는 FORWARD 체인이 아니라 OUTPUT 경로로 컨테이너에 간다.
그래서 2대와 달리 허용 목록에 서버 IP를 넣지 않는다. 13절의 서버 안 `curl`이 성공하면 이 경로가 열려 있는 것이다(확인 필요: 실서버에서 Docker 29 + firewalld 조합으로 확인).

- `firewall-cmd --reload` 뒤 DOCKER-USER 규칙이 사라지면 `systemctl restart sangsangtalk-docker-user`(`firewall.md` 확인 필요 항목과 같음).

## 11. 조직과 관리자 계정

관리자 PC에 루트 인증서를 먼저 넣는다(14절 1번, `ca.crt`). 관리자 계정 예: 아이디 `admin01` → Zulip 계정 `admin01@sangsangtalk.test`.
아이디는 영문·숫자 6~30자, 비밀번호는 8자 이상에 특수문자 1개 이상(`docs/p3-contract.md`). **비밀번호는 설치할 때 직접 입력하고 문서·메신저에 적지 않는다.**

**11-1. 조직 만들기(메일 없이 명령으로).** 상상톡 서버 명령(`-r ''`)은 루트 도메인 조직(string_id `""`)을 전제로 한다.
Zulip 12.3에는 `create_realm` 명령이 있다. 조직과 첫 소유자 계정을 함께 만들고, 비밀번호는 파일로 받는다(2026-11-24 PM이 12.3 이미지에서 `--help`로 확인).

```bash
cd /opt/sangsangtalk
C=(docker compose --env-file /etc/sangsangtalk/zulip.env -f ops/compose/compose.was-db.yaml)
M=(exec -u zulip zulip /home/zulip/deployments/current/manage.py)

# 비밀번호 파일: 화면에 보이지 않게 입력해 컨테이너 안 임시 파일로 만든다(명령줄·셸 기록에 남기지 않음)
read -rsp '관리자 비밀번호: ' PW; echo
printf '%s' "$PW" | "${C[@]}" exec -T -u zulip zulip sh -c 'umask 077; cat > /tmp/pw.tmp'; unset PW

# create_realm 이 실패해도 임시 비밀번호 파일은 반드시 지운다(한 줄로 묶음: ; 뒤는 앞 명령의 성패와 상관없이 실행)
"${C[@]}" "${M[@]}" create_realm --string-id '' --password-file /tmp/pw.tmp '상상톡' admin01@sangsangtalk.test '관리자'; rc=$?; "${C[@]}" exec -T -u zulip zulip rm -f /tmp/pw.tmp; echo "create_realm 종료 코드 $rc (0이면 성공)"
"${C[@]}" exec -T -u zulip zulip test ! -e /tmp/pw.tmp && echo "임시 파일 삭제 확인"
"${C[@]}" "${M[@]}" list_realms     # string_id가 빈 조직이 하나 있어야 한다
```

- `--string-id ''`가 루트 도메인으로 받아들여지지 않고 오류가 나면, 그 문구를 PM에게 보고한다(확인 필요: 실제 생성은 테스트 서버에서 처음 해 본다).
- 대안: `"${C[@]}" "${M[@]}" generate_realm_creation_link`로 나온 `https://107.10.100.19:8443/new/…` 주소를 관리자 PC 브라우저로 열어 만든다. 확인 메일을 요구하면 메일이 가지 않으므로(M12) 진행할 수 없다.

**11-2. 조직 설정과 권한** (2대 문서 그대로, 로그인 ID만 바꿔서):

1. `README.md` "M12. 메일 없이 운영"의 조직 설정 표(관리자 PC에서 `https://107.10.100.19:8443/` 조직 설정). 직원 계정을 만들기 전에 한다.
2. `README.md` "2단계 운영 반영" 2-1(읽음 확인·수정 제한 600초, `shell <<'PY'`)과 2-2(CMS 직원 생성 권한):
   ```bash
   "${C[@]}" "${M[@]}" change_user_role -r '' admin01@sangsangtalk.test can_create_users
   ```
   (조직을 만든 계정은 소유자이므로 `admin` 역할 명령은 필요 없다. 다른 관리자 계정을 쓰면 2-2의 `admin` 줄도.)
3. `README.md` "3단계 운영 반영" 4절: 직원 사진 변경을 막을지 정한다(`avatar_changes_disabled`).

직원 계정은 웹 서버(12절)가 뜬 뒤 상상톡 앱의 관리자 화면(CMS "직원 추가")에서 아이디로 만든다. 비밀번호 초기화·잠금 풀기·도용 대응은 `README.md` "2단계 운영 반영" 3절(로그인 ID는 `<아이디>@sangsangtalk.test`).

## 12. 웹 서버: Node.js, systemd, nginx

**12-1. Node.js 24:** `rocky9.md` 3절 "Node.js 24" 그대로(`/opt/node`).

**12-2. `/etc/sangsangtalk/web.env`:** `SESSION_KEY`는 서버에서 만들고 출력하지 않는다.
**이 블록은 한 번만 실행한다.** 다시 실행해 `SESSION_KEY`가 바뀌면 저장된 로그인 세션을 모두 읽지 못해 전원이 다시 로그인해야 한다. 그래서 파일이 이미 있으면 멈춘다.

```bash
if [ -e /etc/sangsangtalk/web.env ]; then
  echo "중단: /etc/sangsangtalk/web.env 가 이미 있다. 덮어쓰지 않는다(값을 바꾸려면 편집기로 해당 줄만 고친다)."
else
install -o root -g sangsangtalk -m 0640 /dev/null /etc/sangsangtalk/web.env
{
  cat <<'EOF'
HOST=127.0.0.1
PORT=43123
PUBLIC_ORIGIN=https://107.10.100.19
ZULIP_ORIGIN=https://107.10.100.19:8443
ZULIP_CA_FILE=/etc/sangsangtalk/ca/sangsangtalk-test-root-ca.pem
MAX_UPLOAD_MB=100
LOGIN_DOMAIN=sangsangtalk.test
EOF
  printf 'SESSION_KEY=%s\n' "$(openssl rand -base64 32)"
} >>/etc/sangsangtalk/web.env
fi
grep -c '^SESSION_KEY=' /etc/sangsangtalk/web.env      # 1
```

| 변수 | 값 | 설명 |
|---|---|---|
| `PUBLIC_ORIGIN` | `https://107.10.100.19` | 직원 앱 주소. 끝에 `/`·포트 없이(443). 브라우저 `Origin`과 정확히 같아야 한다 |
| `ZULIP_ORIGIN` | `https://107.10.100.19:8443` | `ZULIP_EXTERNAL_HOST`와 같은 호스트·포트. 127.0.0.1이 아니다(Zulip은 `107.10.100.19:8443`에만 publish, 인증서도 그 IP) |
| `ZULIP_CA_FILE` | `/etc/sangsangtalk/ca/sangsangtalk-test-root-ca.pem` | Node는 OS 인증서 저장소를 쓰지 않으므로 필수 |
| `LOGIN_DOMAIN` | `sangsangtalk.test` | 아이디에 `@sangsangtalk.test`를 붙인다. 점이 있는 도메인만 받는다(아니면 서버가 시작하지 않음) |
| `SESSION_KEY` | `openssl rand -base64 32` | 32바이트 base64(44자). 있으면 재시작해도 로그인이 유지된다 |
| `AUDIT_KEEP_MONTHS`·`WATERMARK`·`AUTO_LOCK_MINUTES` | 비움(기본값) | `README.md` "2단계 운영 반영" 4절 |

- 웹 서버는 Zulip 주소가 IP이면 SNI(`servername`)를 보내지 않고 인증서를 IP SAN으로 검증한다(`web/lib/runtime-config.mjs` `zulipHostOptions`). 실서버 journal에 TLS 오류가 없는지 본다.

**12-3. systemd:** `systemd/sangsangtalk-web.service` 머리 주석 중 아직 안 한 줄만 한다(계정·폴더·CA는 6·7절에서 했다).

```bash
cp /opt/sangsangtalk/ops/systemd/sangsangtalk-web.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now sangsangtalk-web
systemctl status sangsangtalk-web --no-pager
journalctl -u sangsangtalk-web -n 50 --no-pager      # 설정 오류는 한국어로 나온다
```

**12-4. nginx:** `rocky9.md` 3절 "nginx"대로 하되 `server_name`을 IP로 바꾼다. 인증서는 7절에서 이미 넣었다.

```bash
"${D[@]}" install nginx
cp /opt/sangsangtalk/ops/nginx/sangsangtalk.conf /etc/nginx/conf.d/sangsangtalk.conf
sed -i 's/server_name talk\.eumseong\.local;/server_name 107.10.100.19;/' /etc/nginx/conf.d/sangsangtalk.conf
grep -n 'server_name\|ssl_certificate' /etc/nginx/conf.d/sangsangtalk.conf
restorecon -Rv /etc/nginx/conf.d /etc/sangsangtalk
setsebool -P httpd_can_network_connect 1
nginx -t && systemctl enable --now nginx
```

- `/etc/nginx/nginx.conf`의 기본 `listen 80 default_server` 블록은 지우거나 주석 처리한다(80은 열지 않음, `rocky9.md` 3절).
- `D` 배열은 3절(`rocky9.md` 1절)에서 정의한 것이다. 새 셸이면 다시 정의한다.
- nginx는 0.0.0.0:443(및 [::]:443), Zulip은 107.10.100.19:8443이라 포트가 겹치지 않는다.

## 13. 동작 확인

서버에서:

```bash
CA=/etc/sangsangtalk/ca/sangsangtalk-test-root-ca.pem
ss -ltnp | grep -E ':(443|8443|43123)\b'                     # nginx 443, docker 8443, node 127.0.0.1:43123
curl -sS --cacert $CA https://107.10.100.19:8443/api/v1/server_settings | head -c 300; echo   # Zulip(인증 없이 열리는 API). JSON이면 OK
curl -sS --cacert $CA https://107.10.100.19/api/session/status; echo                          # {"signedIn":false}
iptables -S DOCKER-USER
```

- 첫 `curl`이 인증서 오류면 7절 Zulip 인증서(IP SAN)와 9절 볼륨 복사를 본다. 400이면 8절의 `ZULIP_EXTERNAL_HOST` 확인 필요 항목이다.
- 두 번째가 502면 웹 서버(`journalctl -u sangsangtalk-web`)를 본다.

관리자 PC(루트 인증서를 넣은 뒤):

- 브라우저 `https://107.10.100.19:8443/` → Zulip 로그인 화면, 인증서 경고 없음. `admin01@sangsangtalk.test`로 로그인된다.
- 브라우저 `https://107.10.100.19/` → 상상톡 로그인 화면(관리자 PC는 앱이 아니어도 화면 확인용). 아이디 `admin01`로 들어가진다(`@` 없이).

직원 PC(PowerShell):

```powershell
Test-NetConnection 107.10.100.19 -Port 443     # TcpTestSucceeded : True
Test-NetConnection 107.10.100.19 -Port 8443    # TcpTestSucceeded : False  ← 직원은 Zulip에 직접 닿지 않아야 한다
```

## 14. 직원 PC

1. **루트 인증서:** 7절의 `ca.crt`(공개 파일)를 관리자 PC로 옮겨(USB 또는 `scp`) 직원 PC의 "신뢰할 수 있는 루트 인증 기관(로컬 컴퓨터)"에 넣는다.
   관리자 권한 명령 프롬프트: `certutil -addstore -f Root ca.crt`. 확인: `certutil -store Root "SangsangTalk Test Internal Root CA"`(CN = `--org` 값 + ` Internal Root CA`). 여러 대면 GPO(`pki/README.md`).
2. **설치파일:** GitHub → Actions → **Windows** → **Run workflow** → `app_url`에 `https://107.10.100.19/`(끝의 `/`까지) → 실행.
   끝나면 실행 화면의 아티팩트 `sangsangtalk-windows-nsis-107-10-100-19`를 내려받는다(`BUILD.md` "Building for a server address").
   이름에 `-107-10-100-19`가 없는 아티팩트는 개발 주소(`127.0.0.1`)용이니 쓰지 않는다. 서명 없는 설치파일이라 SmartScreen 경고가 날 수 있다.
3. 설치 → 실행 → 아이디/비밀번호로 로그인. 트레이 아이콘에 로그인 상태가 보이는지 본다.
   - 트레이의 연결 상태 확인은 창(WebView2)과 별개로 Windows SChannel로 `https://107.10.100.19/`에 접속한다(`desktop/src-tauri/src/lib.rs` `tls_connect`).
     IP SAN 인증서로 붙는 것은 로컬 시험으로 확인했다. 창은 정상인데 트레이만 "연결 안 됨"이면 루트 인증서 설치부터 본다.

## 15. 백업 (cron)

1대에서는 전체 백업 한 줄로 Zulip 백업과 웹 서버 데이터(`web/data`의 쪽지 인덱스·2·3단계 파일)를 같은 회차 폴더에 담는다.
`backup.sh`의 `--notes-file` 기본값이 `<저장소>/web/data/notes.json` = `/opt/sangsangtalk/web/data/notes.json`이기 때문이다. 2대처럼 `--notes-only` 줄을 따로 두지 않는다.
결과는 `/var/backups/sangsangtalk/<yyyyMMdd-HHmmss>/`(4절의 `lv_backup`), 로그는 `/var/backups/sangsangtalk/backup.log`, 기본 30일 보관(아래 기준으로 조정).

```bash
rpm -q cronie && systemctl is-enabled crond      # 없으면 Rocky 9.5 DVD ISO 저장소에서 설치(확인 필요: 최소 설치에 들어 있는지)
# 먼저 손으로 한 번
/opt/sangsangtalk/ops/backup.sh --compose-file /opt/sangsangtalk/ops/compose/compose.was-db.yaml --env-file /etc/sangsangtalk/zulip.env
tail -n 3 /var/backups/sangsangtalk/backup.log    # 마지막 줄 "백업 완료"
ls /var/backups/sangsangtalk/*/                   # zulip-backup-….tar.gz, notes.json(있으면), web-data/
du -sh /var/backups/sangsangtalk/*/               # 1회분 크기
df -h /var/backups/sangsangtalk                   # 백업 볼륨 전체·남은 크기
```

**보관 일수 정하기.** `manage.py backup`은 매번 DB와 첨부 **전체**를 담으므로 1회분 크기 × 보관 일수만큼 자리가 든다.
`보관 일수 ≤ (백업 볼륨 크기 × 0.8) ÷ 1회분 크기`로 정하고(20%는 여유), 기본 30일이 이보다 크면 cron 줄에 `--retention-days <일수>`를 붙인다.
첨부가 늘면 1회분도 커지므로 **매주 한 번** `df -h /var/backups/sangsangtalk`와 `du -sh`로 다시 본다. 남은 자리가 1회분의 2배보다 작아지면 보관 일수를 줄이거나 `lv_backup`을 늘린다(4절 남김 3%, `lvextend -r`).

```bash
cat >/etc/cron.d/sangsangtalk-backup <<'EOF'
# 매일 03:30 (서버 현지 시각). 화면 출력은 로그 파일로(결과 판정은 /var/backups/sangsangtalk/backup.log)
30 3 * * * root /opt/sangsangtalk/ops/backup.sh --compose-file /opt/sangsangtalk/ops/compose/compose.was-db.yaml --env-file /etc/sangsangtalk/zulip.env >>/var/log/sangsangtalk-backup-cron.log 2>&1
EOF
chmod 0644 /etc/cron.d/sangsangtalk-backup
```

- 다음 날 `tail -n 3 /var/backups/sangsangtalk/backup.log`와 `tail /var/log/sangsangtalk-backup-cron.log`로 cron이 돌았는지 본다.
  `/var/log/sangsangtalk-backup-cron.log`는 하루 몇 줄이라 테스트 기간에는 그대로 둔다(오래 쓰면 logrotate 대상에 넣는다).

- `notes.json`·`prefs.json` 등은 처음 쓰일 때 생기므로 설치 직후에는 `[WARN]`/`[INFO] … 건너뜀`이 정상이다(`restore.md`).
- 백업에는 `zulip-secrets.conf`가 들어 있다. 같은 디스크에만 두지 말고 주기적으로 USB 등으로 꺼낸다(4절). 복원은 `restore.md` 리눅스 절.

## 16. 문제 해결

| 증상 | 볼 곳 |
|---|---|
| 직원 앱이 "서버에 연결할 수 없음" | 직원 PC `Test-NetConnection 107.10.100.19 -Port 443` → False면 firewalld(10절 직원 대역). True면 서버 `systemctl status nginx sangsangtalk-web` |
| 앱·브라우저 인증서 경고 | 루트 인증서 설치(14절 1번), `openssl x509 -in /etc/sangsangtalk/tls/talk.fullchain.pem -noout -ext subjectAltName`이 `IP Address:107.10.100.19`인지 |
| 앱이 다른 주소(127.0.0.1)를 연다 | `app_url` 없이 빌드한 설치파일이다. 아티팩트 이름에 `-107-10-100-19`가 있는 것으로 다시 설치(14절 2번) |
| nginx 502 | `journalctl -u sangsangtalk-web -n 100`. 설정 오류면 고치고 `systemctl reset-failed sangsangtalk-web; systemctl start sangsangtalk-web` |
| 웹 서버가 시작하지 않음(설정 오류) | journal의 한국어 메시지: `ZULIP_CA_FILE`(권한 0640 root:sangsangtalk, `/etc/sangsangtalk` 0750), `SESSION_KEY`(44자), `LOGIN_DOMAIN`(점 있는 도메인), `PUBLIC_ORIGIN`·`ZULIP_ORIGIN` 형식 |
| 로그인이 Zulip 연결 오류로 실패 | 서버에서 13절 첫 `curl`. 실패면 `"${C[@]}" ps`, `"${C[@]}" logs --tail 100 zulip` |
| 아이디로는 안 되고 `admin01@sangsangtalk.test`로는 된다 | `web.env`의 `LOGIN_DOMAIN`, 그리고 반입한 커밋에 로그인 규칙 구현이 들어 있는지(1절 2번) |
| 5번 틀려 30분 잠김 | `README.md` "2단계 운영 반영" 3-2(`reset_authentication_attempt_count`) |
| Zulip이 DB에 못 붙음(`certificate verify failed` 등) | DB 인증서 SAN `database`, `/etc/sangsangtalk/pki` 라벨(`ls -Z`가 `container_file_t`), `ausearch -m AVC -ts recent` |
| Zulip 첫 기동이 오래 걸림 | `"${C[@]}" logs -f zulip`에서 마이그레이션 진행 중인지. 끄지 말고 기다린다 |
| 직원 PC에서 8443이 열림 | `iptables -S DOCKER-USER`에 8443 DROP이 있는지. `firewall-cmd --reload` 뒤 사라졌으면 `systemctl restart sangsangtalk-docker-user` |
| 관리자 PC에서 8443이 안 열림 | DOCKER-USER `ALLOW`에 관리자 PC IP, `IF`가 107.10.100.19가 붙은 NIC인지 |
| 재부팅 뒤 Docker가 이상함 | `df -h /var/lib/docker`로 `lv_docker`가 붙었는지(4절 fstab) |
| 디스크 부족 | `df -h`, `vgs`(남겨 둔 3%로 `lvextend -r -l +100%FREE /dev/vg_data/<볼륨>`) |

## 확인 필요 (설치하면서 결과를 PM에게)

1. (확인됨, 2026-11-24) `rockylinux:9.5` 컨테이너도 dnf는 **최신 9.x 저장소**에서 받는다(RPM 155개 중 57개가 el9_8·el9_9). 9.5 서버에 설치하면 Docker 의존성과 함께 일부 시스템 패키지가 최신 9.x로 올라간다. 처음부터 최신 9.x로 설치하는 것을 권장한다(3절).
2. (확인됨, 2026-11-24) 이 PC(Windows Git Bash)에서 `--out`을 Windows 형식 경로로 주면 끝까지 된다(1절). 결과 1.6GB, SHA256SUMS 174개 모두 OK.
3. 서버 아키텍처(`uname -m`), 실제 NIC 이름, DATA 디스크 장치 이름, 직원 PC 대역, 관리자 PC IP, 내부 NTP 주소.
4. Rocky 9.5에서 반입 USB(exFAT/NTFS)를 마운트할 수 있는지(안 되면 `scp`).
5. 최소 설치에 `lvm2`·`xfsprogs`·`cronie`가 있는지(없으면 DVD ISO 저장소).
6. **`ZULIP_EXTERNAL_HOST`가 IP:포트(`107.10.100.19:8443`)일 때 Zulip 12.3이 정상 동작하는지**(포트를 붙이는 방식 자체는 개발 `compose.yaml`과 같음).
7. `create_realm --string-id ''`로 루트 도메인 조직과 첫 관리자가 만들어지는지(명령과 인자는 12.3에서 확인함, 실제 생성은 처음).
8. 웹 서버 → 자기 IP 8443 경로가 DOCKER-USER·firewalld(Docker 29)와 상관없이 열려 있는지(13절 첫 `curl`).
9. (해결, 2026-11-24) 웹 서버는 Zulip 주소가 IP이면 SNI를 보내지 않고, 인증서는 IP SAN으로 검증한다. 로컬 IP SAN 인증서로 시험해 통과했다.
10. (코드·로컬 시험으로 확인, 2026-11-24) 데스크톱 트레이 상태 확인(native-tls/SChannel)은 IP 호스트와 IP SAN 인증서로 붙는다. 실서버에서 트레이가 "연결 안 됨"이면 루트 인증서가 설치됐는지부터 본다.
11. `rocky9.md`·`firewall.md`의 기존 확인 필요 항목(SELinux AVC, firewalld reload 뒤 DOCKER-USER 유지)은 1대에서도 같다.
