# Windows build

This archive builds the SangsangTalk Tauri shell and checks the web session-status contract. It does not contain the Zulip password file, note metadata, or dependency build output.

## Prerequisites

- Windows 10 or 11, 64-bit
- Node.js 24.20.0 and the npm that ships with it (11.19.0 on the development PC)
- Rust stable, installed with rustup for the `stable-x86_64-pc-windows-msvc` toolchain
- Visual Studio Build Tools 2022 with the `Microsoft.VisualStudio.Workload.VCTools` workload
- WebView2 Runtime

The Tauri CLI downloads NSIS while it builds the installer. GitHub `windows-latest` already provides the MSVC linker and WebView2.

## Commands

From the archive root:

```
node --check web/server.mjs
node --check web/lib/note-store.mjs
node --check web/session-status.check.mjs
node web/session-status.check.mjs
```

The check starts `web/server.mjs` on an ephemeral port. It does not need Zulip. `GET /api/session/status` must return HTTP 200 and JSON whose only field is `signedIn: false` for an anonymous request and for an unknown session cookie.

From `desktop`:

```
npm ci
npm run build -- --bundles nsis --no-sign
```

`npm ci` installs the locked `@tauri-apps/cli` 2.12.4. The app crate is Tauri 2.12.5. Unsigned outputs:

- `desktop/src-tauri/target/release/sangsangtalk-desktop.exe`
- `desktop/src-tauri/target/release/bundle/nsis/SangsangTalk_0.1.0_x64-setup.exe`

`web/package.json` has no dependencies and no lockfile.

### Desktop dependencies (stage 3)

Stage 3 (`docs/p3-contract.md`, P5) adds these exact-version crates to `desktop/src-tauri/Cargo.toml`:

- `tauri-plugin-global-shortcut = "=2.4.1"`: the optional global shortcut that brings the window to the front (default off, `Ctrl+Shift+Space`). Only Rust registers shortcuts; the web page gets no global-shortcut permission.
- `serde` (`=1.0.229`, `derive`) and `serde_json` (`=1.0.154`): read and write the per-device settings file below.

`Cargo.lock` stays at lockfile version 4. Commit `Cargo.toml` and `Cargo.lock` together; `npm run build` needs no extra setup on the development PC or on CI.

### Per-device app settings

The close-window action (`tray`, the default, or `quit`) and the global shortcut (on/off and the key) are stored per PC, not on the server, in:

```
%LOCALAPPDATA%\com.sangsangtalk.desktop\settings.json
```

The folder name is the `identifier` in `tauri.conf.json`. The installer does not create the file; the app writes it the first time a staff member changes one of these settings. A missing or broken file reads as the defaults (close to tray, shortcut off), and a key that cannot be parsed resets the shortcut to the default. Server backups do not include it. Autostart is not in this file; it stays with the autostart plugin (the tray menu item).

### Versions

The version appears in four files. Raise them together for every release:

- `desktop/package.json` (`version`)
- `desktop/src-tauri/tauri.conf.json` (`version`, used in the installer name `SangsangTalk_<version>_x64-setup.exe`)
- `desktop/src-tauri/Cargo.toml` (`[package] version`; `Cargo.lock` follows on the next build)
- `web/package.json` (`version`, added in stage 3, currently `0.1.0`). The web server reports it as `version` in `/api/session`, and the settings screen shows it next to the desktop version (`app_info`).

All four are `0.1.0` now. The web server and the installer are deployed separately, so keep the same number to make the settings screen meaningful.

## GitHub Actions

`.github/workflows/windows.yml` runs on `windows-latest` for `push`, `pull_request`, and `workflow_dispatch`. It installs Node.js 24.20.0 and Rust stable, runs `npm ci`, runs the checks above, builds the NSIS installer, and uploads:

- `sangsangtalk-windows-executable` — the standalone executable
- `sangsangtalk-windows-nsis` — the NSIS installer

A dispatched run with `app_url` adds a suffix to both names (below).

The workflow action implementations are pinned to immutable commit SHAs. npm and Cargo dependency lockfiles are committed, and direct application dependencies use exact versions.

Signing is off unless the workflow is dispatched with `sign` set to true. The workflow file does not contain secret values.

### Building for a server address (`app_url`)

`push` and `pull_request` builds always use the development default `http://127.0.0.1:43123/`. To build an installer for a server, run the workflow by hand:

1. GitHub → the repository → **Actions** → **Windows** (left list) → **Run workflow**.
2. Pick the branch (`main`), and type the address in **app_url**, for example `https://107.10.100.19/` (the closed-network test server, `ops/test-server.md`). Leave `sign` off unless the signing secrets exist.
3. **Run workflow**. When the run is green, download the artifacts from the run's **Summary** page.

The value follows the rule in "Production (closed-network) build" below: lowercase `http://` or `https://`, a host (DNS name or IPv4), an optional `:port`, and a trailing `/`. `https://107.10.100.19/` is accepted (`build.rs` allows IPv4 hosts). These fail the run: no trailing slash (`https://107.10.100.19`), the default port written out (`https://107.10.100.19:443/`), a path, uppercase letters, or IPv6. An empty `app_url` builds the development default, the same as a push build.

The workflow passes the value to the build only as the `SANGSANGTALK_APP_URL` environment variable. It checks the format first and stops before the build if the value has anything else (for example a line break). After the build it checks that `desktop/src-tauri/gen/schemas/capabilities.json` names the address.

With an address the artifact names get a suffix made from the host and port, so installers for different servers are not mixed up:

| `app_url` | Artifacts |
| --- | --- |
| empty, or a push build | `sangsangtalk-windows-executable`, `sangsangtalk-windows-nsis` |
| `https://107.10.100.19/` | `sangsangtalk-windows-executable-107-10-100-19`, `sangsangtalk-windows-nsis-107-10-100-19` |
| `https://talk.example.org:8443/` | `...-talk-example-org-8443` |

The installer file inside keeps the name `SangsangTalk_<version>_x64-setup.exe`. Rename it or keep it in the suffixed folder when you hand it out. CI does not set `SANGSANGTALK_CAPTURE_BLOCK`, so these installers have capture blocking off.

The address is compiled in. A server whose address changes needs a new installer.

## Signing secrets

Add these repository secrets only when you want signing. Names are placeholders; this archive has no values for them.

| Secret | Used when |
| --- | --- |
| `WINDOWS_CERTIFICATE` | `sign` is true. Base64-encoded Authenticode PFX. |
| `WINDOWS_CERTIFICATE_PASSWORD` | `sign` is true. Password for that PFX. An empty password is treated as incomplete. |
| `TAURI_SIGNING_PRIVATE_KEY` | `sign` is true and `bundle.createUpdaterArtifacts` is enabled. Tauri updater private key. Updater artifacts are off in the current config, so this secret is not required for the default build. |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | The updater private key is encrypted. Required in that case; otherwise omit it. |

If `sign` is true and a required secret is missing, not valid base64, or does not import a certificate, the job fails before or during the build and does not upload an installer it claimed to sign. A signed build also fails when the NSIS installer has no valid Authenticode signature.

The dispatch copies the imported certificate thumbprint into `tauri.conf.json` on the runner only. The committed config has no thumbprint.

## Production (closed-network) build

The app address is fixed at build time by `SANGSANGTALK_APP_URL`. It cannot be changed while the app runs. Without it the build uses `http://127.0.0.1:43123/` (the development default).

Format: `http://` or `https://`, a host, an optional `:port`, and a trailing `/`. Lowercase only. No path, query, `#`, or user info. Any other value fails the build.

`talk.eumseong.local` is only an example. `.local` is reserved for mDNS (RFC 6762), so Windows may try multicast DNS instead of the internal DNS server and resolve slowly or not at all. Use a name in the organization's real internal DNS domain.

PowerShell, from `desktop`:

```
$env:SANGSANGTALK_APP_URL='https://talk.eumseong.local/'
npm ci
npm run build -- --bundles nsis --no-sign
Remove-Item Env:SANGSANGTALK_APP_URL
```

The `web-bridge` capability (the remote URL allowed to call the shell) is generated during the build from this value. The result is recorded in `desktop/src-tauri/gen/schemas/capabilities.json`; check that it names the production origin before you ship the installer.

Certificates: the WebView2 window and the https status check use the Windows certificate store. Deploy the organization's root CA to staff PCs (for example by Group Policy). The app does not bundle a certificate.

The web server is different: Node uses its own CA list, not the OS store. Give it the internal CA with `ZULIP_CA_FILE` (preferred) or `NODE_EXTRA_CA_CERTS`, in `/etc/sangsangtalk/web.env`. Web server variables: `HOST`, `PORT`, `PUBLIC_ORIGIN`, `SESSION_KEY` (32-byte base64), `ZULIP_ORIGIN`, `ZULIP_CA_FILE`, `ZULIP_TLS_INSECURE` (development only), `MAX_UPLOAD_MB`, and from stage 2 `AUDIT_KEEP_MONTHS` (default 12), `WATERMARK` (on unless `0`), `AUTO_LOCK_MINUTES` (default 30, `0` = off). Stage 3 adds no variables: the admin policy lives in `web/data/policy.json` and is edited on the admin screen. See `.env.example`, `ops/systemd/sangsangtalk-web.service` and `ops/README.md` ("2단계 운영 반영").

### Screen-capture blocking (optional, off by default)

`SANGSANGTALK_CAPTURE_BLOCK` is a second build-time variable (`desktop/src-tauri/build.rs`). It is compiled into the executable, so changing it means building and shipping a new installer.

| Value | Result |
| --- | --- |
| not set, or `0` | Off (default). The window can be captured as usual. |
| `1` | On. The main window is built with `content_protected(true)` (`desktop/src-tauri/src/lib.rs`). Tauri's window layer (tao 0.37.2) then calls `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)`. |
| anything else, including an empty value | The build fails with `SANGSANGTALK_CAPTURE_BLOCK=... is invalid; use 1 (on) or 0 (off)`. |

When it is on, the SangsangTalk window is left out of screenshots, screen recordings and screen sharing (remote support and meeting tools included). Staff also cannot capture it for legitimate work, which is why it is off by default; turn it on only when the organization decides to. It does not stop someone photographing the monitor; the web server's watermark (`WATERMARK`) covers that case. Microsoft documents `WDA_EXCLUDEFROMCAPTURE` for Windows 10 version 2004 and later; on older versions the window shows as black instead (not tested here).

PowerShell, from `desktop`, production address with capture blocking:

```
$env:SANGSANGTALK_APP_URL='https://talk.eumseong.local/'
$env:SANGSANGTALK_CAPTURE_BLOCK='1'
npm ci
npm run build -- --bundles nsis --no-sign
Remove-Item Env:SANGSANGTALK_APP_URL, Env:SANGSANGTALK_CAPTURE_BLOCK
```

Cargo rebuilds the app when the value changes (`rerun-if-env-changed`). The GitHub Actions workflow does not set it, so CI installers have capture blocking off. To check an installer, install it and take a screenshot (Win+Shift+S) of the open window: with blocking on, the window is missing or black in the capture. Name or label capture-blocking installers so they are not mixed up with the default build.

## Closed-network server files

`ops/README.md` lists the three-tier files and the deployment order:

- `ops/compose/compose.app.yaml` ([app]: Zulip, RabbitMQ, Redis, Memcached; outbound Internet features off) and `ops/compose/compose.db.yaml` ([DB]: PostgreSQL 14). Both use the project name `sangsangtalk`, so volume and secret names match the development stack. Run them with `docker compose --env-file /etc/sangsangtalk/zulip.env -f ops/compose/<file> up -d`.
- `ops/nginx/sangsangtalk.conf` and `ops/systemd/sangsangtalk-web.service` ([web]).
- `ops/firewall.md`: allowed ports per tier.
- `ops/test-server.md`: the one-server test setup reached by IP (`https://107.10.100.19/` for staff, Zulip admin on port 8443), step by step in Korean, including the `app_url` CI build.

The development `compose.yaml` reads `ZULIP_EXTERNAL_HOST` (default `localhost.localdomain:9991`) and `ZULIP_HTTPS_PORT` (default `9991`). With both unset it renders exactly as before.

Checks run on the development PC:

```
docker compose config                                   # unchanged with defaults
docker compose --env-file <dummy.env> -f ops/compose/compose.app.yaml config
docker compose --env-file <dummy.env> -f ops/compose/compose.db.yaml config
bash -n ops/backup.sh ops/make-offline-bundle.sh
bash ops/make-offline-bundle.sh <commit> --dry-run
```

### Offline bundle

`ops/make-offline-bundle.sh <commit> [--out DIR] [--platform linux/amd64] [--dry-run]` runs on a PC with Internet access. It writes `sangsangtalk-offline-<commit>/` (default under `~/sangsangtalk-offline`, outside the repository) with:

- `source-<commit>.tar.gz` from `git archive` (committed files only, LF line endings). The script stops if the commit contains `.env` or `.env.*` at any path (except `.env.example`), `*.pem`, `*.key`, `*.pfx`, `*.p12`, anything under `.credentials/`, or anything under `web/data/`.
- `images/*.tar` from `docker save` for `ghcr.io/zulip/zulip-server:12.3-0`, `zulip/zulip-postgresql:14`, `memcached:alpine`, `rabbitmq:4.2`, `redis:alpine`. With the containerd image store it adds `--platform` when `docker save` supports it.
- `images.txt` (reference only: tag, registry digest, image ID, platform), `MANIFEST.txt`, `SHA256SUMS`

If any step fails, the script deletes the partial bundle folder.

Build the bundle from a commit that already contains the `.gitattributes` `export-ignore` rule. Older commits still put `.claude/` in the source archive; the script logs a note when the rule is missing.

On the closed network, `sha256sum -c SHA256SUMS` is the check that counts: every line must be OK. Then `docker load -i` each tar and extract the source with `tar -xzf source-<commit>.tar.gz -C /opt/sangsangtalk --strip-components=1`. Image IDs in `images.txt` are for reference only, because they depend on the Docker image store. With the containerd store the image ID is the registry (index/manifest) digest and `RepoDigests` survives `docker load`. With the classic overlay2 (graphdriver) store the image ID is the config digest and `RepoDigests` is empty after `docker load`. If the two machines use different stores, the IDs will differ even for the same image. `docker info -f '{{.DriverStatus}}'` shows which store a machine uses.

The Windows desktop installer is built separately (above) and carried with the bundle.

## Backup

`ops/backup.ps1` (Windows PowerShell 5.1) runs Zulip's own `manage.py backup` inside the running `zulip` container, copies the tarball to `C:\SangsangTalk-backup\<yyyyMMdd-HHmmss>\`, removes the temporary file in the container, deletes backup folders older than 30 days (`-RetentionDays`, `-BackupRoot`), and appends to `backup.log` in the backup root. It exits non-zero on failure. The tarball contains `/etc/zulip`, including `zulip-secrets.conf`, so keep the backup folder private. Restore steps and the Task Scheduler command are in `ops/restore.md`; nothing is scheduled automatically.

`ops/backup.sh` is the Linux (bash) version for the closed-network servers, with the same steps, logs and exit codes (`--compose-file`, `--env-file`, `--backup-root`, `--retention-days`, `--notes-only` for the web server, `--dry-run`). It also copies the stage-2 and stage-3 web data (`web/data/notices.json`, `prefs.json`, `admin-meta.json`, `audit/`, `activity.json`, `policy.json`, and any `<file>.bak` left by an interrupted save) into `web-data/` in the same backup folder (`--web-data-dir`); `sessions.json` is left out. `backup.ps1` copies only `notes.json`. Linux restore steps and cron examples are in `ops/restore.md`.

## Notes

The shell loads `SANGSANGTALK_APP_URL` as set at build time (default `http://127.0.0.1:43123/`). It does not bundle the web server. Debug builds only (`npm run dev`) write a diagnostic word to `%LOCALAPPDATA%\com.sangsangtalk.desktop\link-state.txt` and ignore write errors; release builds do not. The file is not a credential. CI does not run the GUI.

Autostart stays off unless the tray item (or the PC app tab in settings) turns it on. From stage 3 the shell shows Windows notifications with a chosen sound, a taskbar overlay badge for unread messages, taskbar flashing, and urgent notifications that stay until dismissed (`docs/p3-contract.md` N2, N5, N7). When the window is hidden in the tray there is no taskbar button, so the tray icon's unread mark is the only cue.
