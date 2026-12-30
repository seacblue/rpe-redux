# Development

This guide covers the local workflow, the required checks, and the runtime contracts a change must preserve. Ownership boundaries are in [Architecture](architecture.md); packaging and update details are in [Desktop runtime](desktop.md).

## Contents

- [Quick start](#quick-start)
- [Prerequisites](#prerequisites)
- [Commands](#commands)
- [Repository tour](#repository-tour)
- [Verification](#verification)
- [Runtime contracts](#runtime-contracts)
- [Contribution patterns](#contribution-patterns)
- [React and rendering](#react-and-rendering)
- [Debugging](#debugging)
- [Documentation](#documentation)

## Quick start

```powershell
npm ci
npm run dev            # Go service + Vite, hot reload, default browser
npm run dev:desktop    # Tauri window when the change needs native behaviour
npm run test:unit      # functional unit contracts only
npm run check          # the source gate before you report work
```

`npm run dev` is the fast development loop: it starts the Go service and Vite together, injects the worktree's fixed ports into the page, and opens the editor in the default browser. It does not stage FFmpeg or Cloudflared, build the sidecar executable, compile Rust, or open a Tauri window. Interface, editor, settings, and Project list changes reload in place.

The browser loop uses `.scratch/dev/data/` as its profile, so experiments do not touch the desktop Project document store. Native file dialogs, OS file drops, update installation, Extension installation, and the collaboration tunnel still need the desktop window. Export and chart import have browser paths; use `npm run dev:desktop` when the change touches the native host.

The developer section starts closed in every host, the browser loop included: build mode never grants developer mode, so `F3`, `F4`, `F12`, and the Developer settings page behave here exactly as they do in a packaged build. Open the section in the loop the way a user does — Settings → About, then activate the logo ten times.

`npm run dev:web` runs Vite without the Go sidecar. With no injected development runtime the page selects the browser SQLite document store in `src/core/platform/browser/documentStore/` and keeps charts in OPFS. Use it for the static web edition; `npm run build:web` produces the same page for GitHub Pages, and `.github/workflows/pages.yml` deploys `dist/`.

The app uses hash routes (`#/chart/<id>`), so static hosting never needs an SPA fallback. The web build still needs its served asset base: it defaults to `/`, and the Pages workflow passes the `configure-pages` base path to `REDUX_WEB_BASE` (empty for a user site or custom domain, `/repo` for a project site). Vite's development server serves the shell while the hash selects the destination.

`npm run dev:desktop` stages the Go sidecar and media helpers, then opens the Tauri window. Both loops keep one fixed port set per checkout in `.scratch/dev/ports.json`, so parallel checkouts and AI runs do not fight over the backend address. The first run chooses free ports below the Windows ephemeral range; later runs reuse them. Pass `--new-ports` to rotate the set, or pin one value with a flag:

```powershell
npm run dev -- --backend-port=48121 --no-open
npm run dev:desktop -- --frontend-port=4174 --backend-port=48121 --ai-port=48122 --collab-port=48130
```

The flags accept either `--name-port=value` or `--name-port value`. They update the worktree port record for later runs and are not written to the desktop Runtime ports settings. The browser loop also accepts `--data-dir <path>`; its default is `.scratch/dev/data`. A packaged executable accepts the same `--backend-port`, `--ai-port`, and `--collab-port` flags; give each parallel copy its own backend and collaboration ports so both can host or join a room.

### Parallel checkouts and AI sessions

The port record is worktree-local state, not shared configuration. The first loop in a checkout picks a random free set and writes `.scratch/dev/ports.json`; every later run reuses it. That is what lets concurrent checkouts, developers, and AI sessions keep separate backend, AI bridge, and collaboration ports without coordinating by hand.

- Keep one loop running while you edit and let hot reload apply the change; rebuild only when the packaged host is involved.
- Run one loop per checkout. From automation, pass `--no-open` and read the app URL from the console.
- Do not edit or copy the port record, and do not pin a shared default to make two checkouts match.
- If a recorded port is held by an unrelated process, stop that process or rotate the set with `--new-ports`. Do not start a second loop on a fresh set while the first one is still running.

A good first hour looks like this:

1. Open the editor and go through the Project document list, create a chart, and press `Ctrl+K` to see the settings pages.
2. Read [Architecture](architecture.md) for the layers, then `frontend/app/` (`App`, `Shell`, `Workbench`) for how the window is composed.
3. Follow one feature from registry to surface in [Repository tour](#repository-tour).
4. UI work: verify in the browser loop and add a P0 smoke journey only for a stable packaged path. Functional rules: add a focused unit test in the matching `src/test/<topic>/` folder. Frontend and design modules carry no unit tests.

## Prerequisites

Node.js 22.18+ and Go 1.26.12+ cover the browser loop. The desktop loop additionally needs Rust with the native linker for the selected target and the platform webview (WebView2 on Windows, WebKitGTK 4.1 on Linux). Install JavaScript dependencies with `npm ci`. On Debian/Ubuntu, install `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf` before the first desktop build.

## Commands

```powershell
npm run dev                  # Go service + Vite in the browser with hot reload
npm run dev:desktop          # stage native helpers and launch Tauri
npm run dev:web              # Vite only, no service (UI shell and fixtures)
npm run dev:server           # Go service only on its default port
npm run build                # release installer + staged portable folder
npm run build -- --portable  # portable folder only
npm run build -- --fast      # release-shaped smoke build with thin LTO
npm run build -- --debug     # debug executable for smoke tests
npm run build -- --without-bundled-tools  # skip the FFmpeg and Cloudflared downloads
npm run build -- --help      # list the build modes
npm run build:web            # frontend bundle only
npm run build:docs           # Extension SDK documentation site
npm run build:server         # target-specific Go sidecar
npm run build:icons          # sync the dark reference theme icon manifest
npm run build:font           # regenerate the CJK UI subset and lazy slices
npm run check:font           # validate generated font ranges, files, and budgets
npm run deps:check           # staged FFmpeg/Cloudflared status, offline
npm run check                # types, lint, style, docs, icons, SDK, extensions, test boundaries, unit, and Go tests
npm run check:native         # Rust formatting and compile check
npm run verify               # check + formatting
npm run release:prepare      # bump the shared version, rebuild CHANGELOG.md, consume changesets
npm run check:test-boundaries # reject unit tests that depend on frontend/design source
npm run test:unit            # functional TypeScript unit tests only
npm run test:server          # embedded Go service and room tests
npm run smoke                # P0 desktop journeys (local: needs build -- --debug; CI runs it)
npm run smoke -- --list      # smoke group names
npm run smoke:browser        # experience journeys against the running browser loop
npm run dev:collab           # standalone collaboration room server
```

`npm run check` is the gate; [Testing](testing.md) explains what each part covers, how to run a single test, and where fixtures live.

### Builds without the bundled tools

Local `npm run build` and `npm run dev:desktop` never resolve a vendor's latest FFmpeg or Cloudflare Tunnel release. They reuse a tool already staged on the machine, or leave the optional feature unavailable, so testing does not require network access. `--without-bundled-tools` explicitly leaves both tools out and makes the same fallback visible in the packaged build. The application still starts; chart export reports that the build has no encoder, and hosting a room uses the LAN bridge instead of a Cloudflare tunnel. Release CI sets `REDUX_RELEASE_BUILD=1`, resolves both vendors' latest stable assets, verifies them, and fails if either cannot be staged.

### Changesets and release notes

Every product pull request adds a `.changeset/*.md` file. The file declares the `rpe-redux` bump and contains both Chinese and English sections with the same category-and-list shape used by the root changelog. The PR workflow rejects a non-release pull request without a valid bilingual Changeset; the generated release-preparation pull request and a Dependabot pull request are the only exceptions, because the first consumes the pending files and the second changes nothing a reader would find in the notes.

`npm run changeset` creates a file and `npm run check:changeset` validates the active ones. `npm run release:prepare` is the release path: it derives the next version from the pending bumps, writes it to `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock`, rebuilds the single bilingual section of `CHANGELOG.md`, deletes the Changesets it consumed, and re-validates the result with the same checks the release workflow runs. `--version <version>` overrides the derived bump, `--dry-run` prints the plan without touching the tree, `--allow-empty` releases a hand-written section when no Changeset is pending, and `--offline` skips the contributor lookup.

Every release credits its contributors. A Changeset may name them in a language-neutral `### Contributors` block with one `- @login` per line; an empty block opts the change out, and a Changeset without the block credits the human author of the pull request whose squash commit added the file plus every human `Co-authored-by` trailer on it. Bots, the repository maintainer, and a login the Changeset text already names are skipped. The lookup reads the pull request through the authenticated `gh` CLI, so the Release preparation workflow passes `GH_TOKEN`; without a token, or with `--offline`, the release warns and continues without that credit. The **Contributor credit** workflow comments the current credit, and a copy-ready Changeset template when the pull request has none, on every human pull request; it never edits contributor files. `npm run release:changelog` accepts the same `--offline` flag.

The same preparation runs from the Actions tab. **Release preparation** takes the version (empty derives it), opens the `chore(release): prepare <version>` pull request with the version bump, the rebuilt changelog, and the consumed Changesets, and enables squash auto-merge. It never tags, publishes, or builds. A pull request opened with the default `GITHUB_TOKEN` cannot start the source checks; add a `RELEASE_PAT` secret so the workflow triggers them by itself.

`npm run release:changelog -- --version <version>` still regenerates only the changelog, for previewing the notes without touching the version.

### Publishing a desktop release

Preparation and publishing stay separate. `npm run release:prepare` or the **Release preparation** workflow makes the tree release-ready and merges the version bump; nothing below runs on its own from that merge.

Every path below produces the same GitHub Release with the same signed assets. The prepare job creates the Release when it does not exist yet and reuses it when it does, so re-running a release is safe: existing assets are replaced with `--clobber`.

1. **Push a semver tag.** The tag push creates the published Release, then builds and uploads the packages:

   ```powershell
   git tag v1.0.0
   git push origin v1.0.0
   ```

2. **Publish a Release in the GitHub UI.** Releases → **Draft a new release**, choose or create the tag, then **Publish release**. The `release` event runs the same pipeline against that Release; no local tag is required.

3. **Run the workflow from the Actions tab.** Actions → **Release desktop builds** → **Run workflow**, enter the version without the leading `v` (for example `1.0.0` or `1.1.0-beta.1`). The run creates the tag at the selected branch head, publishes the Release, and builds it in one go.

All three paths require `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` to carry the released version; the prepare job fails fast with the mismatched file instead of publishing installers with the wrong version.

A version with a hyphen (for example `1.1.0-beta.1`) is published as a GitHub pre-release. GitHub only surfaces the newest stable release on the repository home page, so an alpha or beta series appears there as a tag count until a stable release exists; the Releases page lists every release. The desktop app filters pre-releases unless **Settings → Help → Beta channel** is enabled.

The release workflow builds the Windows x64, Windows ARM64, Windows x86, and Linux x64 packages and uploads them to the Release. `npm run build -- --debug` is unrelated: it produces the executable the smoke suite drives locally and in CI.

The desktop window is the supported product. `npm run dev` starts the browser development loop; `npm run dev:web` runs only the Vite server. Release builds stage the portable application at `release/RPE-Redux-portable/RPE-Redux/`.

`--fast` keeps the release code paths and installer shape but uses thin LTO and parallel codegen. Use it for local acceptance; publish with the normal `npm run build`.

## Repository tour

Read in this order; each step narrows from the whole window to one feature.

| Path | Owns |
| --- | --- |
| `src/core/global/chart/` | Chart rules, timing, serialization, resources. Host-free: no React, Tauri, storage, or network. |
| `src/core/edit/` | Editing session, operations, transactions, history, shortcuts, sampling. |
| `src/core/global/document/`, `src/core/global/documentStore/` | Document lifecycle and the Project document list. |
| `src/core/api/` | The frozen host facade Extensions receive; `window.redux` exists only in development and automation. |
| `src/design/` | Tokens, controls, icons, and reusable visual patterns. No product domain types. |
| `src/frontend/app/` | The window frame: `App`, `Shell`, `Workbench`, theme chrome. |
| `src/frontend/chrome/` | Persistent chrome: title bar, menus, toolbar frame, transport, sidebar rail, status bar. |
| `src/frontend/screens/` | Full-surface screens: `welcome`, `startup`, `editor`, `global`, `settings`. |
| `src/frontend/overlays/` | Shared surfaces above the screens: modals, context menus, help, notices. |
| `src/frontend/platform/` | Browser and desktop host adapters. |
| `src/i18n/` | English and Chinese message catalogs; every user-visible string goes here. |
| `src-tauri/` | Desktop host: window, native files, updater, sidecar lifecycle. |
| `src/backend/` | Local Go/SQLite service: Project document store, revisions, assets, preferences, rooms. |
| `src/test/` | Functional unit suite, P0 smoke journeys, and fixtures (see [Testing](testing.md)). |
| `scripts/` | Build, release, docs, and check tooling. |
| `docs/` and `docs-sdk/` | Internal engineering contracts and the public Extension site. |

Two area READMEs go deeper than this table: [src/README.md](../src/README.md) maps the source directories and their ownership, and [src/backend/README.md](../src/backend/README.md) lists the local service's routes, ports, and commands.

The composition root is `src/frontend/app/App.tsx`. It mounts `frontend/screens/editor/workspace/runtime/composition/EditorProviderTree.tsx`, and `EditorAssembly.ts` connects the document, playback, preview, timeline, inspector, session, and update runtimes. `runtime/bindings/` and `runtime/commands/` expose the operations that toolbar actions, shortcuts, sidebar items, and inspector actions call.

A feature arrives as a registered contribution beside its owner: a toolbar row, inspector pane, expanded inspector mode, sidebar item, settings section, shortcut, or command. To add one, find the owning module, register beside it, and let the existing registry compose it. [Architecture](architecture.md) has the full ownership map and the rules that keep the layers apart.

## Verification

Use the browser loop for behavior checks while you work; it reloads the editor in place. Frontend and design modules carry no unit tests: verify them in the browser loop and through the desktop smoke suite. For a host-independent functional rule, run the focused unit test beside the change, then the source gate before reporting:

```powershell
node --test src/test/<topic>/<subject>.test.mjs
npm run check
npm run verify
```

`npm run check` is the source gate: it type-checks incrementally, runs the test boundary check and the functional TypeScript unit suite, reuses the ESLint and Prettier caches, compiles the Less manifest, checks the SDK, and runs the Go tests. `npm run verify` adds formatting.

Build the desktop executable locally when you need packaged runtime behavior or final acceptance. CI builds the debug executable and runs the full smoke suite on Windows for every push and pull request:

```powershell
npm run build -- --debug
npm run smoke
```

`npm run smoke` launches the debug application and runs the P0 scenarios in `src/test/e2e/`: API and Extension contract, document open/create/save, settings pages, startup isolation, and experience journeys that start at home and drive the editor and settings through real input. Feature-specific regression suites are not part of the default run; [Testing](testing.md) lists the groups and their commands. The harness drives WebView2 over CDP, so the smoke suite runs on Windows only; Linux acceptance is manual until a WebDriver harness exists.

Source checks verify types, lint, unit behavior, and formatting. Inspect the running desktop app for input, rendering, playback, native dialogs, and other behavior that the browser loop cannot reach. `npm run build` is the full release build and belongs at the end of the task, not in the edit loop.

## Runtime contracts

### Local service

The desktop host starts `redux-service`, waits for its JSON listening event (`port`, `aiPort`, `db`, `version`, `collabPort`), and reuses an already-healthy instance. The service owns the SQLite document store, revisions, content-addressed assets, preferences, document occupancy, collaboration rooms, and the loopback AI/MCP listener. Mutating main-port routes require the per-process internal write token stored in `preferences-endpoint.json` beside `redux.db` (carried via `X-Redux-Preference-Token` or `Authorization: Bearer`, never query parameters; local Vite origins are allowed only with `--dev`).

### Collaboration

The sidecar hosts rooms on `ws://127.0.0.1:47830` by default and stores room data under `<database directory>/collaboration`. Creating a room uses the bundled Cloudflare Quick Tunnel or a configurable LAN bridge and returns an `rperedux://` invitation link. Joiners can also enter a custom `ws://` or `wss://` address. On Windows, `rperedux://` links register the scheme under HKCU; `take_deep_link` hands the launch URL to the frontend, which treats `rperedux://chart/<id>` as the boot route and `rperedux://join?...` as an invitation. Linux builds keep the paste-link path until a desktop-file scheme registration ships.

The room server is authoritative for ordering, locks, undo audit, and asset integrity. The host keeps the app and Tunnel alive while the room is active. Room data contains host resume tokens and uploaded media; treat it as credential material.

Extensions remain client-local. A manifest may classify an Extension as `local`, `chart`, or `shared-service`; only the latter requires the same package on clients using that feature. The room does not install, transfer, or execute Extension code. Its existing chunked transfer is reserved for validated chart assets, so the Extension installer can keep its own fingerprint, consent, and sandbox boundary. The scope is currently descriptive; room admission does not auto-install or reject packages based on it.

### MCP

The product AI entry point is the embedded MCP server. It serves Streamable HTTP at `POST`/`DELETE /mcp` on the loopback AI listener (default `127.0.0.1:47822`) and `redux-service --mcp-stdio` bridges newline-delimited JSON-RPC over stdin/stdout to the running sidecar through the atomic `runtime-endpoints.json` discovery file beside `redux.db`. The default tool list is `redux_guide`, `redux_read`, `redux_edit`, and `redux_script`; the gateways expose flat `view`/`action` arguments documented in the guide, and full schemas stay behind `redux://schema/...` resources. The canonical guide is `sdk/llm-guide.md`, served through `redux_guide`; the only MCP resources are `redux://schema/chart`, `redux://schema/transaction`, and `redux://schema/script`. Every `/mcp` call requires the persistent client token as `Authorization: Bearer` (the Settings MCP JSON config includes the header), and `--mcp-stdio` attaches that token automatically.

The service also exposes a private authenticated multi-window editor bridge at `/api/mcp/bridge` and its handshake at `/api/mcp/endpoint`. These are internal implementation details keyed by window `instanceId` and authenticated via header or `Sec-WebSocket-Protocol` (never query tokens). The MCP server enforces loopback listeners, loopback peers, and a loopback `Host` allowlist. Every `/mcp` request also requires `Authorization: Bearer <client token>` (never a query parameter) and returns HTTP 401 `unauthorized` otherwise. The token is generated once in owner-only `mcp-client-token.json` beside `redux.db`, persists across restarts, and is repeated in `mcp-endpoint.json` for Settings config copying and `--mcp-stdio` discovery; deleting `mcp-client-token.json` while the service is stopped rotates it. Settings copies the JSON config with the Authorization header included; the editor-side consent and access-mode policy still gates every tool after authentication.

Settings → General → AI-assisted development owns the consent boundary: the master switch, access mode (`off | read | write`), independent high-risk write switches, and prompt. In `read` mode applied writes, proposal acceptance, and applied-edit undo are refused; `apply` queues a reviewable proposal instead, while reads and proposal rejection stay available. Advanced field writes follow the Advanced Editing AI permissions. Collaboration rooms are human-only: AI chart writes, proposal creation, and preview frame capture are refused with `disabled` while a room is open.

### Updates

`npm run build` produces the platform packages (NSIS on Windows; deb, rpm, and AppImage on Linux) and the portable folder. Release CI uses `src-tauri/updater.conf.json` to enable signed updater artifacts. Stable and beta releases share the workflow; GitHub's prerelease flag is the channel marker. Run `npm run release:prepare` before publishing a tag: it keeps `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock` on one version, and the release workflow checks that they match the tag.

The checked-in build has no update source: `UPDATE_REPOSITORY` and `UPDATE_PUBLIC_KEY` in `src/core/platform/desktop/updateConfig.ts` are empty, so the in-app update page reports that updates are not configured. See [Desktop runtime](desktop.md#updates) for the signing and endpoint inputs.

## Contribution patterns

Add settings to `src/core/settings/features/` and matching English and Chinese keys to `src/i18n/messages/`. Register shared actions, shortcuts, and sidebar items through their registries at startup; register the surface's toolbar rows, inspector pages, expanded inspector modes, and drawer pages from the owning module. Keep action IDs stable and namespaced.

The screen roots are `frontend/screens/global`, `frontend/screens/editor`, `frontend/screens/welcome`, `frontend/screens/startup`, and `frontend/screens/settings`. `frontend/app` owns the frame, `frontend/chrome` owns persistent chrome, `frontend/overlays` owns shared overlays, and `frontend/platform` owns host bridges.

Document lifecycle belongs in `core/global/document/` and `frontend/screens/editor/workspace/document/`; editor document bindings stay in `core/edit/document/`. Chart rules belong in `core/global/chart/`, and React components call them through the owning runtime.

## React and rendering

React owns layout and low-frequency state. Frame timestamps, pointer positions, and per-frame draw data stay in the renderer. Canvas and WebGL resources are created by the feature that owns the surface and are disposed with the document. Use narrow subscriptions or direct renderer calls instead of broad React state updates.

## Debugging

- **DevTools exist only in debug builds.** `npm run build -- --debug` produces an executable with F12 DevTools and element inspection; release builds answer DevTools with `unavailable:devtools`.
- **Isolated profiles and CDP.** The debug executable accepts `--user-data-dir=<directory>` for a throwaway profile and `--remote-debugging-port=<port>` for the WebView2 debugging protocol. The smoke harness uses both; point a browser or CDP client at the printed port to inspect the live window.
- **Performance monitor.** F3 toggles it, and the same switch is on the developer settings page. The monitor is a developer surface: while the section is closed its switch refuses to move and the panel stays hidden, so a release host starts silent. Developer mode is the host flag, or ten activations of the About logo, and only then can the monitor be switched on or shown.
- **Developer detector.** Enable it in Settings → Developer and press F4 to open the panel. It collects deprecated API calls, out-of-range values, invalid requests, and caught or uncaught errors; rows deduplicate by kind, source, and message, and the buffer keeps the newest 500. The deprecation registry is generated from `@deprecated` JSDoc under `src/core/api/` by `npm run generate:deprecations`; `npm run check` fails on a stale registry or on non-test source that calls a deprecated path. Add new boundary checks with `src/core/dev/checks.ts`, and call sites live in the API guard, the Extension bridge, `values.ts`, and the browser error capture.
- **Environment summary.** The developer settings page lists the version, channel, Tauri, WebView2, Chromium, system, GPU, theme, language, data directory, and developer-mode source. Its copy button produces the same list as plain text for a bug report.
- **Note borders.** Enable note borders in Settings → Developer to draw red outlines around preview notes; the outlines follow each note's rotation, and Holds show their painted head, body, and tail using the active skin's cap heights. Click a border to turn it green and show its authored parameters.
- **Diagnostic bundle.** The developer settings page exports one zip with a sanitized environment, an input-free semantic action sequence, structured frontend/backend warnings and errors, runtime diagnostics, redacted log tails, extension inventory, chart health counters, playback texture/frame summaries, preview geometry, and renderer health counters; it never exports chart pixels or typed field contents. Renderer counters cover frame timings and render paths, WebGL/context state, shader failures, skin texture uploads, Canvas fallback reasons, texture-group quality, `bufferSubData`, and draw calls. Paths, raw chart metadata, and raw log payloads stay out of the bundle. Action and issue buffers are bounded to the newest session records.
- **Logs and data.** Application logs live in `user-data/logs/`; **Settings → General → Files → Open app data folder** reveals them with the SQLite document store.

## Documentation

Keep comments in English. Document the purpose and contract of a feature, not its historical detours. Update the relevant README or ownership document when a public contract or directory changes. When publishing, replace the section in `CHANGELOG.md`; the release workflow publishes that section as the GitHub release body, and the desktop changelog fetches that body and shows the section for the interface language. Release notes support `@name` attribution markers (bold and underlined in the app, never links), `<red>text</red>` theme colour spans, inline backtick code, and fenced multiline code blocks; the syntax is listed in `CHANGELOG.md`.

The recurring frontend ownership and shared-primitive review is covered by [Repository rules](../AGENTS.md).
