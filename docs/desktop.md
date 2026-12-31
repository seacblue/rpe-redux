# Desktop runtime

The desktop product runs in a Tauri 2 window with the platform webview (WebView2 on Windows, WebKitGTK on Linux) and a local Go/SQLite sidecar. This document describes the runtime layout, build outputs, updates, and session persistence.

## Contents

- [Layout](#layout)
- [Build outputs](#build-outputs)
- [Documentation site](#documentation-site)
- [Updates](#updates)
- [Session and window state](#session-and-window-state)
- [Crash-recovery drafts](#crash-recovery-drafts)
- [Native input limits](#native-input-limits)
- [Multiple instances](#multiple-instances)
- [Acceptance](#acceptance)

## Layout

The deployment root holds the executable, the bundled resources, and writable user data. Windows installers and portable folders use the executable directory; a packaged Linux build uses `$XDG_DATA_HOME/io.rperedux.editor` (falling back to `~/.local/share/io.rperedux.editor`) because the executable is installed under `/usr`:

```text
rpe-redux(.exe)
resources/redux-service
assets/ themes/ skins/ extensions/
user-data/        SQLite document store, preferences, backups, logs, extensions/
                  mcp-endpoint.json (per-process editor-bridge token)
webview-data/     WebView2 or WebKitGTK profile
```

A portable build adds `portable.marker`, which keeps every path beside the executable on any platform. `REDUX_PROFILE_DIR` overrides the user-data and webview roots for isolated test runs.

The running app polls `themes/`, `skins/`, and `extensions/`. Dropping a package into any of those folders updates the relevant picker or Extension list without a restart. GitHub and marketplace installs are written to `user-data/extensions/`; a manually dropped portable package in `extensions/` keeps precedence for the same id.

At startup the host reconciles bundled Extension and note-skin folders with the writable deployment root, and removes explicitly retired legacy theme folders. The manifest `.redux-bundled-resources.json` records only paths this synchronizer actually wrote; a modified or unmarked package, including a same-ID skin override, is preserved. Theme packages remain frontend build-time folders because the native external-theme contract is a top-level JSON document. Standalone built-in scripts are compiled into the frontend bundle and are not copied into an external `scripts/` folder.

`user-data/redux.db` is the SQLite document store and preference store. Crash recovery writes drafts as rows in the same database; **Settings → General → Files** controls autosave and the per-chart retention limit. This build writes drafts but does not expose a draft-restore list, so the Files page has no recovery action. The Go service creates the current Project schema on first open; its `PRAGMA user_version` marker is the UTC date (YYYYMMDD) on which the layout last changed, while Project databases from the older numbered series through 9 still migrate in place. The native host runs the file-format and post-update handoff before starting the service.

Video export uses the bundled FFmpeg distribution for the target architecture to mux MP4 files. The Render chart settings offer a standard rate-control mode and an optional VBR 2x peak mode. Standard mode uses the platform H.264 encoder through WebCodecs with the configured bitrate as its average target when the platform supports it; VBR 2x mode uses PNG frames and FFmpeg with a peak target twice the configured average. The platform save dialog chooses the destination and confirms replacement of an existing file. Resolution, frame rate, video bitrate, rate-control mode, music volume, and hit-sound volume are configurable. The range defaults to the whole song and accepts beats or song time. A bitrate of `-1` selects a target from the output geometry, and the inspector estimates the output size before the export starts. Rendering uses a snapshot captured at export and continues while editing; progress and cancellation are available from the sidebar task control. During encoding, the task exposes the growing fragmented MP4 and publishes the final destination when encoding succeeds. The bundled FFmpeg license and build information are included under `resources/ffmpeg/`.

## Native input limits

The main document receives a per-process capability token through a top-frame initialization script. The script attaches the token to `ipc://` / `http://ipc.localhost` requests; every custom command invoked from the `main` webview rejects calls without it with `host_token_invalid`. Path-bearing native commands also check the token beside their argument parsing. The extension sandbox is a subframe with an opaque origin, so it cannot read the token or run the guarded block. Tauri's own invoke key is still present in every frame and is not a substitute for this token.

Document and import reads have hard byte ceilings. Oversized input returns a stable snake_case error instead of being loaded into memory:

| Input                                  | Ceiling                                             |
| -------------------------------------- | --------------------------------------------------- |
| Chart JSON or one PEZ chart entry      | 512 MiB                                             |
| One chart resource or media response   | 256 MiB                                             |
| One PEZ or loose-document resource set | 1 GiB                                               |
| `extra.json` sidecar                   | 64 MiB                                              |
| Picked file (`read_picked_file`)       | 256 MiB                                             |
| One OS asset drop                      | 512 MiB total, 4096 files                           |
| Save chart stream                      | 256 MiB cumulative                                  |
| Save asset stream                      | 1 GiB total, 256 MiB per asset                      |
| Project document                       | 1 GiB total, 256 MiB per file, 50,000 files         |
| Portable update payload                | 2 GiB total, 1 GiB per file, 20,000 entries         |
| App backup import                      | 8 GiB total, 8 GiB database, 256 MiB per other file |

Disk snapshots stream files through SHA-256 instead of reading them whole, and portable-update extraction caps the bytes actually copied as well as the sizes declared by the ZIP central directory.

## Build outputs

`npm run build` produces the platform packages and stages the portable folder at `release/RPE-Redux-portable/RPE-Redux/`. Windows produces the NSIS installer; Linux produces deb, rpm, and AppImage packages. `npm run build -- --portable` skips the installer. The staging step preserves `RPE-Redux/user-data`, so the Project document store and settings survive a rebuild. `npm run build -- --debug` produces the debug executable used by `npm run smoke`. `npm run build -- --fast` uses thin LTO and parallel codegen for local acceptance; publish with the normal build. Local release builds check the executable's embedded entry page before staging the portable folder; cross-target builds require verification on the target host. `npm run build -- --help` lists every mode.

`npm run build:web` produces the static web edition in `dist/`. GitHub Pages deploys that directory through `.github/workflows/pages.yml`; the web edition keeps its Project document store in browser OPFS, not `user-data/redux.db`, and its backup surface is limited to downloading and importing a standalone SQLite file. Automatic and manual whole-project snapshots, verification, compaction, and restore are provided only by the Go service. The workflow passes the `configure-pages` base path to `REDUX_WEB_BASE` (empty for a user site or custom domain, `/repo` for a project site). Hash routes such as `#/chart/<id>` load directly without a `404.html` fallback. The desktop bundle uses base `/` and Tauri's own `index.html` fallback for its static assets.

### Bundled third-party binaries

Release CI stages FFmpeg through `scripts/prepareFfmpeg.mjs` and the Cloudflare Tunnel client through `scripts/prepareCloudflared.mjs` with `REDUX_RELEASE_BUILD=1`. The checked-in `scripts/dependencySources.json` stores only vendor repositories, target selectors, and license paths: it never stores a version, moving-release URL, or digest. Each release job asks the GitHub Releases API for the latest stable release, selects the compatible asset, and verifies GitHub's SHA-256 digest (or computes the digest when the API does not provide one).

A verified archive is cached under `.local-tools/`, and a staged copy under `src-tauri/resources/` is reused only when it matches the release asset resolved for that build. `npm run deps:check` reports source rules and any staged tool without contacting a vendor. Local builds skip the latest lookup entirely: they reuse an existing staged tool or continue without it, while the host reports the affected feature as unavailable. A release build fails when it cannot resolve or stage the latest asset.

`npm run build -- --without-bundled-tools` and `npm run dev:desktop -- --without-bundled-tools` skip both downloads, so work unrelated to export or public rooms does not wait for them. The build compiles and the application starts; the two features then degrade with a warning notice instead of failing. Chart export reports that this build carries no encoder, and hosting a room uses the LAN bridge instead of a Cloudflare tunnel. Release packaging always stages both tools; publish only from a build without the flag.

To change a vendor or asset policy, update only the corresponding source rule in `scripts/dependencySources.json`. Do not add a version or fixed download URL: the release workflow must continue to follow the vendor's latest stable release. The staging scripts verify every downloaded byte against the release metadata before packaging.

### Architectures

- **Windows x64** is the default NSIS target.
- **Windows ARM64** is built natively on GitHub's `windows-11-arm` runner. The app and Go sidecar target ARM64; the bundled FFmpeg and Cloudflared helpers are x64 and run under Windows ARM64 emulation.
- **32-bit x86** ships a full NSIS target. The app, Go sidecar, Cloudflared, and FFmpeg target 32-bit Windows; release CI selects the latest compatible defisym GPL asset.
- **Linux x64** ships deb, rpm, and AppImage packages from GitHub's `ubuntu-22.04` runner. The app, Go sidecar, Cloudflared, and FFmpeg target `x86_64-unknown-linux-gnu`; release CI selects the latest BtbN GPL asset. Linux ARM64 is not built yet.

Release CI uses `src-tauri/updater.conf.json` to enable updater artifacts and requires the signing secret. For a local Authenticode signature, run `src-tauri/signWindowsArtifact.ps1 -Path <installer or executable>`; the helper creates a development certificate when none exists and can reuse a thumbprint or `SignCode.exe` from the parameters.

## Documentation site

`npm run build:docs` generates the static extension-development documentation into `docs-site-dist/`; `npm run build` runs the same generator before Tauri collects bundle resources. The installer carries the folder as `docs-site-dist` in the Tauri resource directory and the Go sidecar serves it read-only on `http://127.0.0.1:47821/docs/`, so **Settings → Help → extension development docs** can open it in the system browser. The route accepts `GET` and `HEAD`, falls back to `index.html` for SPA client routes, and sends `Cache-Control: no-cache` so a rebuilt site is picked up without stale assets.

The host passes `--docs-dir` only when it finds a usable bundle. Resolution order is `REDUX_DOCS_DIR`, then `docs-site-dist` inside the Tauri resource directory, then the repository copy found from the development executable's ancestors. Without a bundle the route answers 503, `/api/health` reports `docs: false`, and a running sidecar that lacks the surface is restarted instead of reused by a launch that expects it.

## Updates

The update source is compiled into the application. `UPDATE_REPOSITORY` and `UPDATE_PUBLIC_KEY` in `src/core/platform/desktop/updateConfig.ts` name the release repository and its public key; the Rust build reads the same key from `REDUX_UPDATE_PUBLIC_KEY` at compile time and treats it as the trust anchor, so the renderer cannot substitute it. The release workflow passes the `REDUX_UPDATE_PUBLIC_KEY` repository variable into the build. A binary compiled without that variable reports **updates are not configured** and refuses to install a downloaded package; users upgrade by installing a newer package.

Two consequences matter when publishing the first signed release:

- Installs produced before the key existed embedded no public key. They cannot verify a signed update and need one manual install of a signed build.
- The release repository must stay public: the host fetches `releases/latest/download/<manifest>` without credentials.

Help → Changelog opens a modal with the running version's published GitHub release notes, rendered in the interface language. Its first line links to the selected GitHub Release page and opens it in the system browser. An available-update badge opens a separate future-release notes mode; it shows the selected newer release and offers Skip this version, Later, and Update now actions in the footer. The release workflow publishes the matching section of `CHANGELOG.md`, which holds only the current release's notes, as the GitHub release body; that file lists Chinese first and English second. The modal title names the shown release's version and date, and the notes may include `@name` attribution markers, colour text, inline code, and fenced multiline code blocks (see `CHANGELOG.md`); attribution markers are local styling, not links. Opening the surface fetches the notes when the store has not loaded them yet. A check runs when the user presses Verify on Settings → Help, or at startup in a configured release build. **Settings → Help → Automatically download updates** is off by default: a found release opens the three-action prompt without downloading anything, and only Update now starts the package download and installation flow. The manual result is reported as a toast.

The first launch after an update shows a post-update surface instead of opening the full changelog directly. When `src/frontend/screens/settings/updates/whatsNew.ts` has a curated entry for the installed version (the bundled `1.0.24` entry is the current example), the modal walks through its ordered highlight slides with the shared **WizardNav** footer: a large Back button on the left and Next on the right, changing to Get started on the final slide. Each slide puts its selectable cards in the body rather than adding extra footer decisions. `1.0.24` has two slides: the new RPE Classic theme and the independent grid color preset, each with its settings choice cards. A version without a curated entry shows **Update complete** and names the installed version. Both modes put a **Full changelog** button in the title row immediately left of Close; clicking it opens the regular changelog modal. Entries are keyed by normalized version and their copy lives in paired `chrome.postUpdate.*` message keys, so most releases need no extra content.

**Settings → Help → Update package download policy** controls only background package staging: **Wi-Fi and metered networks**, **Wi-Fi only**, or **Never download automatically**. A staged package is signature-verified and held by the host; installation still requires an explicit restart choice. On Windows, the verified bytes are also cached under `user-data/update-cache`. When the user closes the app without choosing an update action, the next launch authenticates that cache again and offers the same package without downloading it. The cache is removed after the target version starts, when the user skips that release, or when the signature or version no longer matches. The Wi-Fi-only policy accepts only the active Wi-Fi class and rejects a known metered connection. Windows uses active adapter classification; Linux prefers NetworkManager's `Metered` and active connection properties, then the XDG NetworkMonitor portal, then `nmcli`.

On Windows, a signed release installs through a portable update payload rather than the NSIS installer. The host fetches `redux-latest.json` from the release, verifies the ZIP with the build's updater key, snapshots durable data, and exits. A background helper waits for the editor and sidecar to stop, replaces the application files in place, and relaunches the new executable. The payload never contains `user-data`, `webview-data`, or `portable.marker`; those paths are rejected if a package carries them. The helper keeps a rollback copy of every replaced file until the relaunched build reports a health handshake from its first startup. A launch failure, an early exit, or a health timeout restores the previous files and relaunches the old build; the rollback copy is removed only after the handshake, and staging cleanup waits for the helper process to exit. A restore that fails keeps the rollback tree and records the combined failure in `logs/update.log`. The first update from a build that predates this manifest still uses the signed NSIS installer in `latest.json`; later updates use the portable path. The NSIS installer remains the first-install and fallback artifact. The next launch refreshes the Windows uninstall entry's displayed version when the executable still runs from the recorded install location.

On Linux, Tauri can replace only an AppImage in place: the running application swaps its own AppImage file. deb and rpm installations do not self-update through this path, so those users upgrade through their package manager or by downloading a new package.

Publishing signed updates:

1. Generate the key pair once with `npx tauri signer generate -w <private-key-file>`. Store the private key and its password in a password manager; both are unrecoverable.
2. Set the repository secrets `TAURI_SIGNING_PRIVATE_KEY` (the whole private key file content) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Put the public key from `<private-key-file>.pub` in the repository variable `REDUX_UPDATE_PUBLIC_KEY` and in `UPDATE_PUBLIC_KEY` in `src/core/platform/desktop/updateConfig.ts`; keep `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` in sync.
3. Set `UPDATE_REPOSITORY` to the public release repository; the workflow passes `REDUX_UPDATE_PUBLIC_KEY` from the repository variable into the Rust build.
4. Bump `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` to the same version, then publish the release tag.

Key handling rules:

- The private key never leaves the release workflow: it is injected only into the `tauri-action` build and the portable-payload signing steps, and it must never appear in the repository, an artifact, a log, or a chat. GitHub secrets are write-only, so keep an offline copy.
- The public key is public: it is embedded in every installer and verified against each release signature. It can be committed and shared freely.
- Losing the private key means older installs cannot accept newly signed builds; a leaked key means an attacker can sign installs, so rotate it by publishing a build with a new key, which needs one manual install to migrate.
- Publishing one version twice is safe: the release job reuses an existing release for the tag and replaces its assets.

The release workflow exposes the signing key only to the steps that sign installers or the portable payload. Checkout, dependency installation, and build steps run without it; a missing key selects the unsigned build path. Every action in the release and source-check workflows is pinned to a full commit SHA with a readable version comment, so update the SHA and its comment together when upgrading an action.

The signed workflow uploads `.sig` files and one merged `latest.json` carrying a platform entry per artifact for the NSIS fallback. It also uploads one `RPE.Redux_<version>_<arch>_portable-update.zip` and `.sig` per Windows architecture, then merges their signatures into `redux-latest.json`. The stable endpoints are `https://github.com/seacblue/rpe-redux/releases/latest/download/latest.json` and `.../redux-latest.json`; an explicit version uses that release's tag endpoint. `scripts/packagePortableUpdate.mjs` stages the payload and signs it with `--app-version`, and `scripts/buildPortableManifest.mjs` merges the signatures.

### Release channels

A beta is a GitHub Release marked **Set as a pre-release**, with a semantic version such as `1.1.0-beta.1` (tag `v1.1.0-beta.1`). The release workflow runs for pre-releases and uploads the same signed assets. GitHub's prerelease flag is the channel marker the app reads.

The app lists releases through the GitHub API and filters them before choosing the newest version:

- Stable users ignore every release whose GitHub prerelease flag is set.
- Users with **Settings → Help → Beta channel (pre-releases)** enabled include prereleases and stable releases, so a later stable release still wins. The switch is available when **Automatically download updates** is on.
- Every manual check uses the same filter.

Creating the GitHub release is the publication step: mark the version and the pre-release flag consistently. No separate beta feed or branch is required.

The Verify row on Settings → Help fetches the configured GitHub repository and reports the result as a toast after at most 15 seconds. When a newer release is eligible, the changelog modal offers an install action that downloads it through the signed updater path. The settings UI does not offer a local installer picker or adjacent `.exe.sig` verification; the host checks its own update artifacts before handoff.

Before installation the app flushes preferences, checkpoints SQLite, and writes `user-data/backups/pre-update-<from>-to-<to>-<time>.zip`, including external skins, themes, and extensions. The archive stores a standalone `VACUUM INTO` snapshot of the Project document store instead of the live main/WAL pair, so a sidecar write after the checkpoint cannot make the backup inconsistent. The written archive is reopened and its database must pass `PRAGMA integrity_check`; a failure stops the update before handoff. Backup import validates the staged database as a readable SQLite document store with the expected tables before accepting it, and refuses to overwrite existing skin or extension files. The database is applied on the next start: the app moves the live `redux.db` and its `-wal`/`-shm` sidecars to `redux.db.bak-<time>`, installs the staged copy, and keeps the newest such backup. A failed promotion restores the previous files; an interrupted promotion is completed or undone from its journal before the service opens the database. User resources are read from folders beside the executable; packaged resources remain in the installed bundle. The newest five pre-update backups are kept.

The updater checks user resources for active writers and for changes during preparation and before handoff; the local helper checks again after the app exits. A conflict refuses installation and reopens the app with the affected path. The target is recorded in `pending-update.json` at handoff; the next launch records the matching version in `update-result.json`, opens the post-update introduction or brief notice, and clears the marker so later launches stay quiet.

Portable builds carry `portable.marker`, show the published release notes when an update source is configured, and update by replacing the portable folder.

## Session and window state

A launch never reopens the previous run's chart. An unexpected exit, an update restart, a crash, and a normal close all come back to the Project document list with an empty document; only an address that names a chart, a startup file, or an explicit open from the Project document store or a native dialog installs one. The editor therefore keeps no last-document record to sample or restore.

Window geometry is always stored in `user-data/window-state.json`; when that file is missing, an existing Roaming `window-state.json` is imported once. The last size, position, and maximized state are restored on the next launch when the rectangle is still visible on a connected monitor.

The native main window is created hidden, restores its geometry before the first show, and is revealed after the frontend has attached the durable preferences. This avoids exposing the default rectangle while the cached rectangle is being applied. General → Interface controls the windowed/fullscreen presentation and a logical window-size preset. Tauri's WebView fullscreen is borderless and does not change the monitor video mode, so the product's Exclusive option uses the same safe compatibility path. In fullscreen modes the minimize/maximize controls are hidden while the top-bar close action remains at the frame edge; it still uses the normal close guard.

## Crash-recovery drafts

Autosave writes drafts to `recovery_drafts` in `user-data/redux.db`. Assets are stored once by SHA-256 content hash in `recovery_asset_blobs`, and `recovery_asset_refs` maps each draft and name to that hash. Rewriting a draft or keeping several drafts of the same chart therefore shares the bytes instead of copying them; two drafts that reference identical content share one blob. The `write_recovery_asset` command keeps its staged-upload contract, and an existing database upgrades on first open: legacy `recovery_assets` rows move into the shared tables, duplicate bytes collapse to one blob, and the old table is dropped in the same transaction. An interrupted migration retries from the old table on the next open. After a successful migration the host rebuilds the database file, so the freed pages return to the filesystem instead of staying on SQLite's free list; if the rebuild cannot run, the migrated rows stay usable and later writes reuse those pages.

Draft ownership is stable across restarts:

- A document with a path belongs to `path:<sha256 of the normalised path>`; Windows paths compare case-insensitively.
- A pathless draft whose id names an existing Project document belongs to `project:<id>`.
- Every other pathless draft belongs to `untitled:<id>`, where the editor persists one id for its untitled family and one for detached room sessions. Missing or deleted projects never create a new random family.

The Files settings page exposes **Backups kept per chart** (`autosave-limit`, default 10, range 1-100). Each recovery write sends that value and prunes older drafts for the same owner, so it applies per document path, Project document, or untitled family. Startup cleanup additionally removes drafts whose Project document no longer exists, surplus drafts beyond the configured limit for every family, and blobs no draft references. The same blob collection runs after each write and delete, so removing a draft reclaims its unique assets immediately while blobs still shared by another draft survive. Age alone never deletes a draft, so upgrading keeps every recoverable draft that fits the retention rule.

A **Project document** also keeps a backup branch tree, because a project needs a restorable history the editor can list and reload. `chart_snapshots` stores one full chart per node with its creation time, note count, event count, reason (`auto`, `manual`, `restore`), and parent node; `chart_snapshot_assets` pins the asset manifest that node was saved with, and `chart_snapshot_heads` records the node the project currently sits on. The same `autosave-limit` value prunes this tree, and its blobs are shared with the project and revision manifests through the content-addressed `assets` table.

Every autosave tick appends an `auto` node for the open project and moves the head onto it. **File → Restore from backup…** and the Project list context menu list a project's nodes newest first. Applying one appends the chart it replaces as a `restore` node, writes the chosen chart back to the project, and moves the head onto the chosen node; the work on screen is therefore never lost, and choosing the `restore` node later returns to the chart that was replaced. A native file has no project and keeps only its recovery draft.

Three rules keep a backup from ever being written incomplete:

- A Project document is opened through a paged facade that exposes placeholder lines for content it has not loaded. The snapshot writer resolves the chart's document, materializes every line, and only then serializes, so a large chart is stored whole rather than with its paged-out lines emptied. `registeredChartDocument` also recognizes a shallow copy of a facade by its line array, because the snapshot is taken as `{ ...chart }`.
- `assertSnapshotComplete` refuses a chart that still contains placeholder lines, turning an upstream bug into a visible backup error instead of silent loss.
- An automatic backup whose chart and manifest match the current head is skipped: an idle editor must not fill the retention window with copies of itself and evict the history it exists to keep. A manual capture always stores.

A restore is one transaction on the service, so a failure leaves the project exactly as it was.

The `recovery_drafts`/`chart_snapshots` split is deliberate: crash recovery is host-local and survives a Project restore rollback, while backups are Project data. A whole-project backup or app backup does not carry the backup trees, and restoring one clears them with the projects they belonged to, so no node points at a chart the restored Project document store no longer has.

## Multiple instances

Starting another editor first probes the fixed loopback port. A healthy `rpe-redux-server` that serves the same database and reports the same version is reused; a foreign listener, another database profile, or a version mismatch is an error or a restart. The host asks a stale sidecar to stop through its loopback control route before spawning the current build. If a freshly spawned sidecar exits before readiness or fails the health probe, the host makes up to three total launch attempts with short exponential backoff, so a transient process termination can recover without user action. Deterministic failures such as a port conflict, database error, or identity mismatch are reported immediately. Each launch keeps its own window and process, while the first copy owns the sidecar process and every copy registers a frontend instance and heartbeat. The owner leaves the sidecar running while another instance is alive, and the backend exits after its last live instance leaves or expires.

Desktop build inputs are validated together before Vite, the Go sidecar, or Tauri packaging starts: `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` must carry one exact product version. Collaboration admission also requires an exact product-version match: joining, resuming, and inspecting a room invitation are rejected when the builds differ, so every participant updates together.

A normal exit requests `POST /api/shutdown` on the owner with the per-process internal write token read from `preferences-endpoint.json` beside the active `redux.db` (respecting `REDUX_SERVER_DB` when set) and waits for the Go process to drain HTTP work, flush collaboration state, and close SQLite; only a timeout falls back to terminating it. The sidecar logs the restart reason to `logs/backend.log`. `/api/health` keeps the existing `name`, `api`, `ok`, `projects`, `instances`, `backendId`, and `db` fields and adds `version`, `aiPort`, and `collab: { enabled, ok, port?, error? }`, so a room listener that failed to bind reports `collab.ok: false` instead of appearing fully healthy.

Beside the active SQLite database, the sidecar atomically maintains local runtime records with owner-only permissions: `mcp-endpoint.json` (the per-process editor-bridge token, WebSocket path, and the external `/mcp` client token discovered via `GET /api/mcp/endpoint`), `mcp-client-token.json` (the persistent external `/mcp` client token required as `Authorization: Bearer`; generated once and retained across sidecar restarts until deleted while stopped), `preferences-endpoint.json` (the per-process internal write token guarding mutating main-port routes, preferences, and graceful shutdown), and `runtime-endpoints.json` (the active PID, loopback ports, and `/mcp` URL used by `redux-service --mcp-stdio` and removed on clean shutdown only by its owning PID). Never put credentials in URL queries. Treat the credential files as local secret material; each new sidecar process replaces `mcp-endpoint.json` and `preferences-endpoint.json`, while `mcp-client-token.json` persists.

The Project document store uses SQLite WAL mode with a busy timeout, so concurrent service processes serialize writes. Project document commits use the revision check for optimistic concurrency.

For parallel development or AI-driven test runs, `npm run dev` and `npm run dev:desktop` share one fixed port record per checkout at `.scratch/dev/ports.json`. The first run chooses free ports below the Windows ephemeral range, and later runs reuse them; `--new-ports` rotates the set, while `--backend-port`, `--frontend-port`, `--ai-port`, and `--collab-port` pin individual values. The browser loop also starts the Go service directly with a profile under `.scratch/dev/data`, so it does not touch the desktop Project document store. These are process-only overrides; they do not rewrite the saved Runtime ports settings. A packaged executable accepts `--backend-port`, `--ai-port`, and `--collab-port`; if the selected backend port is occupied, the launch stops without switching to a random port and the startup screen explains how to choose another one for the next run. Isolated backend and collaboration ports let each copy host or join a room without sharing the other copy's authority.

The one-room-per-backend claim uses a named kernel mutex on Windows, keyed by the backend port, so copies that share a backend also share the claim while isolated port sets stay independent. Linux keeps the claim process-local until an equivalent kernel lock ships, so host or join a room from one instance per data directory there.

A document path or Project document has one occupancy owner. Opening it from a second instance raises a warning that names the other window's frontend port and the Project's backend port; its choices release the other window's locks, clear this chart's backend record, repair and retry, or cancel the open. The lease is released when the document closes; an abandoned lease expires with its instance heartbeat.

## Acceptance

Inspect startup, document open/save, playback at every exposed rate, settings persistence, updates, launching to an empty Project list, native dialogs, the title-bar window controls, and the matching window commands in the File menu in the packaged application. On Linux, also confirm the resize frame works under the target desktop's window manager and that data lands under the XDG data directory. For multiple instances, verify backend reuse, duplicate-document occupancy, all four recovery choices, and that closing the owner leaves the sidecar running for the other window. Also verify that a normal exit persists collaboration state, that a version mismatch restarts the sidecar, and that an occupied room port reports `collab.ok: false` without blocking the main service. The P0 smoke suite covers repeatable interaction paths on Windows; it drives WebView2 over CDP, so Linux acceptance stays manual until a WebDriver harness exists. Subjective audio and visual quality need a listening and visual check.
