# Testing

RPE Redux has one source gate, one functional unit suite, one desktop smoke suite, and a thin set of platform checks. Frontend and design modules carry no unit tests: their behavior is checked in the browser loop and proven end to end by the desktop smoke suite. This page says what each suite covers, how to run a single case, and where a new test belongs.

For everyday behavior checks, use the browser loop (`npm run dev`) and let hot reload apply the change. The source gate is the reporting check; the desktop smoke suite validates the packaged window and runs in CI on Windows.

## Contents

- [Suites at a glance](#suites-at-a-glance)
- [Source gate](#source-gate)
- [Unit suite](#unit-suite)
- [Streaming chart pipeline](#streaming-chart-pipeline)
- [Desktop smoke suite](#desktop-smoke-suite)
- [Quick audio check](#quick-audio-check)
- [Platform checks](#platform-checks)
- [Fixtures](#fixtures)
- [Adding a test](#adding-a-test)
- [Troubleshooting](#troubleshooting)
- [Housekeeping](#housekeeping)

## Suites at a glance

| Suite | Command | Covers | Needs |
| --- | --- | --- | --- |
| Source gate | `npm run check` | Types, lint, style rules, generated font ranges/budgets, Less compile, docs links, icons, SDK, test boundaries, functional unit suite, Go tests | `npm ci` |
| Formatting gate | `npm run verify` | `check` plus Prettier over source and docs | `npm ci` |
| Unit suite | `npm run test:unit` | Host-independent functional contracts under `src/test/**/*.test.mjs` | Node.js 22.18+ |
| Smoke suite | `npm run smoke` | Contract journeys and experience journeys against the packaged window | `npm run build -- --debug`; Windows |
| Browser smoke | `npm run smoke:browser` | Experience journeys against the running browser development loop | `npm run dev`; Chrome or Chromium |
| Go service | `npm run test:server` | `src/backend/**/*_test.go` | Go 1.25.3+ |
| Rust | `npm run check:native` | `cargo fmt --check` and `cargo check` | Rust stable |
| Docs site | `npm run build:docs` | Extension SDK site into `docs-site-dist/` | `npm ci` |
| Extension methods | `npm run check:extensions` | Method registry vs capability gate (part of `check`) | `npm ci` |

CI runs `npm run verify` on Windows and `npm run check` on Linux (`.github/workflows/check.yml`). The same workflow runs a `smoke` job on `windows-latest`: it installs Node, Go, and Rust, builds the debug desktop executable with `npm run build -- --debug --without-bundled-tools`, runs `npm run smoke`, and uploads `.scratch/e2e-smoke-quality/artifacts` as the `desktop-smoke` artifact, including on failure. When a change touches `src-tauri/**`, the workflow also runs conditional Linux and Windows Rust jobs with `cargo fmt --check`, `cargo check`, and `cargo test`. There is no tracked Git hook; run the gates yourself before reporting.

Three workflows cover the repository contracts around that gate: **Pull request title** runs `scripts/checkPullRequestTitle.mjs` because a squash merge turns the title into the commit subject on `main`; **Release preparation** runs `scripts/prepareRelease.mjs` from the Actions tab; and **Dependency audit** scans the shipped npm dependencies weekly, with the Go scan advisory because govulncheck resolves the standard library through its own toolchain. See [Development](development.md) for the release path.

## Source gate

`npm run check` is the gate every change must pass:

```powershell
npm run check:types   # tsc --noEmit over src/
npm run check:lint    # eslint .
npm run check:style   # style rules + Less compile
npm run check:docs    # docs/ links and language rules
npm run check:icons   # theme icon coverage
npm run check:sdk     # tsc -p sdk/tsconfig.json
npm run check:extensions # Extension method registry vs capability gate
npm run check:test-boundaries # no unit test depends on frontend/design source
npm run test:unit
npm run test:server
```

`npm run verify` adds `prettier --check` over source, scripts, and all maintained Markdown, TypeScript, JavaScript, JSON, and HTML files. `npm run fix` applies ESLint and Prettier fixes to source, scripts, and maintained Markdown, TypeScript, JavaScript, JSON, and HTML files.

`npm run check:font` validates the generated Source Han Sans face used by interface, canvas, and game-preview text and its lazy slices. It rejects missing or orphaned WOFF2 files, overlapping or uncoalesced `unicode-range` declarations, subset/lazy range overlap, and slices over 200 KiB.

The style gate rejects raw colours, fonts, radii, and `!important`; take values from the design tokens. The docs gate rejects Han characters in English documents under `docs/` (only `*-zh.md` may contain Chinese), a missing local link target, and resurrecting `docs/agents/`. It scans `docs/` only: relative links in the root `README`, `AGENTS.md`, and `CONTRIBUTING` are not gated, and Prettier in `npm run verify` covers `docs/**/*.md`, not the root Markdown files.

## Unit suite

`npm run test:unit` runs `node --import ./src/test/setup.mjs --test "src/test/**/*.test.mjs"`. The files execute the TypeScript sources directly through Node's built-in type stripping, so there is no bundler step and no compiled test output. The setup registers the product-page catalogs that the browser defers to the editor shell, so text assertions see the complete English and Chinese pair.

```powershell
npm run test:unit                          # whole suite
node --import ./src/test/setup.mjs --test src/test/editor/transactions/transactionKernel.test.mjs
node --import ./src/test/setup.mjs --test --test-name-pattern="delete" "src/test/**/*.test.mjs"
```

The suite covers functional, host-independent contracts: chart rules, formats and migration, paged streaming data, editing transactions, document state, Extension runtime and sandbox, collaboration and client protocols, settings registries, update and network policy, media analysis, and build/release tooling. It does not import or read `src/frontend/` or `src/design/`: UI and presentation behavior belongs to the browser loop and the smoke suite. `npm run check:test-boundaries` enforces that split and rejects any `.test.*` file under `src/frontend/` or `src/design/`.

Each file owns one contract and starts with a header comment naming it. Tests are grouped below `src/test/` by topic and subsystem, such as `chart/format/`, `editor/transactions/`, `extensions/runtime/`, `collaboration/sync/`, and `settings/registry/`. The files import production modules with explicit `.ts` extensions and use `node:test` with `node:assert/strict`. There are no per-directory fixtures for the unit suite; data lives in the test file unless several suites share it.

`src/test/` also holds non-test helpers:

| Helper | Purpose |
| --- | --- |
| `cdpHarness.mjs` | Launches the desktop executable or a browser and drives it over CDP. Used by the smoke suite and browser benchmarks. |
| `extensionLifecycleHarness.mjs` | Shared Extension lifecycle fixture used by the Extension runtime suites. |
| `makeFixtures.mjs` | Regenerates and verifies the shared binary fixtures (see [Fixtures](#fixtures)). |
| `e2eJourneySmoke.mjs` | The smoke command-line entry point; `scripts/smoke.mjs` drives it. |

The `collaborationDesktop.test.mjs` suite needs the packaged Go sidecar. It skips when `src-tauri/resources/redux-service` is absent; build it with `npm run build:server` to include it. It starts the sidecar on ephemeral ports (`--port 0 --collab-port 0 --ai-port 0`), so it does not collide with a running desktop build. The rest of the unit suite does not touch the window or native APIs; the suites that start a room server use loopback sockets.

### Streaming chart pipeline

`src/test/chart/streaming/` owns the streaming contract:

| File | Contract |
| --- | --- |
| `chartStreamCodec.test.mjs` | Length-prefixed frames survive arbitrary chunk boundaries; line batches preserve raw JSON. |
| `chartSlicedSerialize.test.mjs` | The sliced serializer writes the same text as `serializeChart` across slice boundaries. |
| `chartStreamContract.test.mjs` | One JSON fixture pins frame bytes, frame kinds, shared line flags, and the index/summary fields that the Go consumer shares. |
| `chartDocumentStreaming.test.mjs` | Project summary + asset manifest + header/index frames become a paged document; line batches are fetched on demand. |
| `chartPagedPreviewRefresh.test.mjs` | A paged document keeps its facade chart object across edits while refreshing the sampled preview scene. |
| `chartStreamingRenderEquivalence.test.mjs` | A paged scene matches the full scene for line state and visible notes, including static lines, judge-line events, and zero/low/negative note speeds. |

The render-equivalence suite is the correctness gate for paging: it compares `SceneRuntime` sampling and `visibleNotes` against the full chart for deterministic tricky and randomized corpora. Do not replace it with a pixel snapshot; the scene data is the renderer's shared input.

The editor enables the paged session above 10,000 lines, or for a chart whose indexed notes and events exceed 100,000 objects, only when no Extension, MCP, or collaboration session needs the synchronous full chart; those features keep the eager path. A dense chart skips the initial time-window preload, so startup materializes only the selected line and its ancestors.

Use the benchmark for scale comparisons, not as a unit test:

```powershell
npm run benchmark:streaming -- --lines 2000 --notes 20
npm run benchmark:streaming -- --lines 10000 --notes 20 --visible-time 1
```

`--visible-time` controls the note pre-roll window used by the generated corpus. A large value (the default) makes every line a conservative paging candidate; a bounded value demonstrates the time-window working set. Both runs are useful: the first measures conservative correctness, the second measures paged loading.

It reports whole-chart parse, scan/index, eager materialization, paged time-window loading, and chunked serialization with heap/RSS. The numbers are machine-specific; compare runs on the same host.

`npm run benchmark:crud` measures the edit path that pointer drags, keyboard edits, and inspector fields hit: note and event update, delete, and insert through the public transaction API, for a cold session and for an importer-seeded session. It reports median, p95, and max against the 3 ms per-edit ceiling (a 144 Hz frame is 6.94 ms, and an edit shares that frame with rendering) and never exits non-zero because a machine is slow. Pass `--chart-file path/to/chart.json` to measure a real chart, `--chart` to run one case, `--iters` for more samples, and `--json` for machine-readable output. The committed `chartEditBudget.test.mjs` guards the transaction work counters and the fingerprint round trip instead of wall-clock time, so it can run in the unit suite.

`npm run benchmark:render` isolates the render seams with a mock WebGL surface: shader source/overlay uploads, shared note-input submission, GPU-side overlay composition, timeline batch begin/finish and command submission, and cross-canvas capture. The `withSharedInput` case is the target architecture: note geometry is submitted into the shader source target without a note Canvas upload. It is a CPU/API submission benchmark, not a GPU time measurement. Use the browser loop for a real profile: set `window.__reduxRenderProfile = true` in the devtools console, record a Performance trace while playing or dragging the timeline, then inspect User Timing marks beginning with `redux.preview.shader` and `redux.timeline.line`.

`npm run benchmark:inspector` measures what one selection publication costs the Inspector: selection routing, the notes pane's property rows, the events pane's entries, and the batch-edit plan of the whole selection. Every step is measured at several selection sizes because the cost is per selected object; the batch plan is the only step whose cost grows past the frame budget, which is why the batch pane previews a large selection more slowly than it selects one. It reports median, p95, and max against a 4 ms per-publication ceiling (a 60 Hz frame is 16.7 ms, and the publication shares it with the canvas draw and the React commit) and never exits non-zero because a machine is slow. Pass `--sizes 1,500,5000` to pick the selection sizes, `--notes`/`--lines` to size the synthetic chart, `--chart-file path/to/chart.json` to measure a real chart, and `--json` for machine-readable output. React views are stubbed, so the reported numbers are the model and planning cost the editor pays before React runs; DOM and commit cost need the browser loop.

## Desktop smoke suite

`npm run smoke` launches the debug executable and runs the journeys from `src/test/e2e/journeyGroups.mjs`:

| Group | Journey |
| --- | --- |
| `api-contract` | `window.redux` API and Extension contract |
| `documents` | cold open, PEZ open with resources, PE package conversion, create, save round trip, replace policy |
| `settings` | settings pages and persistence |
| `startup-home` | a clean exit and a crash both relaunch to the empty Project list |
| `experience-create` | home → Ctrl+N → pointer placement, selection, nudge, undo/redo, delete, hold placement, region toggle, playback |
| `experience-events` | event-field placement through the keyboard path and undo |
| `experience-settings` | settings window from the home button, rail navigation, a real toggle, and its persistence across close/reopen |
| `experience-timeline-selection` | place notes through the canvas, Shift-click a marquee, and verify both notes are selected |
| `experience-editing-workflow` | open a chart fixture; add and edit judge lines and fields; place, select, marquee, and batch-edit notes and events; switch event layers; drive multi-line and clone editing; generate curve notes and a curve trajectory |
| `experience-noise-field` | create an active noise-area chart and verify the visible preview surface paints it |

The first four groups are **contract journeys**: they keep the shared startup chart and call the public API, so they prove the document and Extension pipeline. `startup-home` restarts the packaged app on one profile and proves a launch never reopens a chart. The `experience-*` groups are **experience journeys**: they start on the home screen (`startsAtHome`), press real keys, move a real pointer over the timelines, and click real toolbar and settings controls, then assert the resulting document, selection, and DOM state. A mixed selection needs one process per group, which `npm run smoke` does.

```powershell
npm run build -- --debug            # prerequisite for a local run
npm run smoke                       # every group, one fresh profile per group
npm run smoke -- --list             # group names
npm run smoke -- --scenario=documents
npm run smoke -- --scenario=experience-create
```

The runner creates an isolated profile under `.scratch/e2e-smoke-quality/runs/` and writes screenshots and round-trip artifacts under `.scratch/e2e-smoke-quality/artifacts/`. It drives the real window through the WebView2 debugging protocol, so it runs on Windows only; Linux acceptance stays manual until an equivalent driver exists. CI runs the full suite in the `Desktop smoke (Windows)` job and uploads the artifacts after both passing and failing runs.

Treat the smoke suite as the final acceptance check for packaged behavior, not an edit loop. Locally it needs a fresh debug build, so run it after the browser checks and the source gate are green; CI builds the debug executable and runs it on every push and pull request.

A journey is an async function that receives the runner. Use `runner.callApi` for product API calls, `runner.evaluate` for DOM probes, `runner.waitFor` instead of fixed sleeps, and `runner.assert` for checks. Contract journeys start with `startupPath`, experience journeys with `startAtHome`; a journey that drives window input marks itself with `startsAtHome = true`. Keep journeys limited to stable P0 paths that must be proven in the packaged window. Everyday UI behavior is checked in the browser loop; do not add frontend or design unit tests to compensate for a missing journey.

Keep implementation-detail assertions out of the functional unit suite. A test that pins "this function reuses a buffer", "this value is cached", or "this call happens once" belongs to the change that introduced it, not to the repository: it fails on harmless refactors and proves nothing about the product. Assert the observable result instead — parsed document data, public API envelopes, persisted state, or protocol messages — and leave the internal fast path free to change.

### Browser smoke

`npm run smoke:browser` runs the `experience-*` groups from the same registry against the running development loop through a local Chrome or Chromium over the Chrome DevTools Protocol. It shares the journey functions and real keyboard and pointer input with the desktop suite, so the full authoring workflow can be exercised locally without a packaged window. The runner starts a throwaway browser profile and writes its report to `.scratch/e2e-smoke-quality/artifacts/journey-report-browser.json`.

```powershell
npm run dev -- --no-open --data-dir .scratch/smoke-browser-data
npm run smoke:browser -- --list
npm run smoke:browser -- --scenario=experience-editing-workflow
```

The first command must stay running. Pass `--url=http://127.0.0.1:<port>` when the loop is not in this worktree, or set `CHROME_PATH` when Chrome or Chromium is not installed conventionally. Browser smoke does not replace the desktop suite for native dialogs, window lifecycle, or WebView2 behavior.

## Quick audio check

```powershell
npm run dev:desktop
```

Open a chart with clear drum attacks and a sustained sound. Set the four hit-sound levels to zero under **Settings → Audio**. At 1×, play the same five to ten seconds with **Keep pitch when changing speed** on and off at the same music level. Listen to the attacks and the sound between them; with unity-rate passthrough they should sound alike once playback settles.

Enable pitch preservation and replay the section at 0.75×, 0.5×, and 0.25×. Listen for repeated attacks or wavering sustained tones. Switch back to 1× while playing, then seek and resume to check playhead alignment. Restore the hit-sound levels and replay the section to isolate artifacts that only occur when hit sounds are mixed in.

## Platform checks

- `npm run test:server` runs the Go service tests in `src/backend/`. The collaboration room tests bind ephemeral ports and clean up their data directory.
- `npm run check:native` checks Rust formatting and compilation. It does not run Rust unit tests; use `cargo test --manifest-path src-tauri/Cargo.toml` when a change adds one.
- `node scripts/checkExtensionMethods.mjs` (also `npm run check:extensions`) is the static gate for the Extension method registry; it runs in `npm run check`.
- `node scripts/checkTestBoundaries.mjs` (also `npm run check:test-boundaries`) rejects unit tests that depend on `frontend/` or `design/` source; it runs in `npm run check`.
- `npm run check:project-schema` verifies that the Go embed copy matches the canonical Project schema owned by `src/core/global/documentStore/`; run `npm run project-schema:generate` after changing that schema.
- `npm run build:docs` builds the Extension documentation site; its renderer, links, navigation, and generated API pages are exercised by `src/test/docs/site/docsSite.test.mjs` as part of `npm run test:unit`.

## Fixtures

`src/test/fixtures/` holds data shared by more than one suite:

| Path | Used by |
| --- | --- |
| `smoke.pez`, `smoke.json`, `smoke.official.json`, `smoke.pec.txt`, `smoke.png`, `smoke.wav` | chart format, PEZ, import, and smoke suites |
| `collab-contract.json` | the shared Go/TypeScript room contract vector |
| `fingerprint.json` and `corpus/` | the chart compatibility corpus |
| `signed-update/` | the Rust updater tests |

`makeFixtures.mjs` owns the generated fixtures and the semantic fingerprint:

```powershell
node src/test/makeFixtures.mjs           # rewrite, then verify
node src/test/makeFixtures.mjs --check   # verify without writing
```

Do not hand-edit a generated fixture. When a change intentionally alters one, run the generator and commit the regenerated file with the test change.

## Adding a test

1. Start in the browser loop. If the change is visible behavior in `frontend/` or `design/`, verify it there and add or extend a P0 smoke journey only when a stable path must be proven in the packaged window. Do not add unit tests for these modules.
2. For a host-independent functional rule in `core/`, the SDK, the Go service, or build tooling, extract a pure contract at the owning module and add `src/test/<topic>/<subsystem>/<subject>.test.mjs` with a one-line header comment stating the contract, then one `test(...)` per contract. Name the behavior, not the function.
3. Import production modules with explicit `.ts` extensions. Assert returned values and stable error codes instead of implementation detail. The test must not import or read `frontend/` or `design/` source.
4. For a P0 path that only exists in the packaged window, add a journey under `src/test/e2e/` and register it in `journeyGroups.mjs`.
5. Keep additive tests green in the same run: `npm run check:test-boundaries`, `npm run test:unit`, and, when runtime wiring changed, the smoke group that covers it.

Tests should not write outside `.scratch/` or the OS temporary directory. Use `mkdtemp` for scratch directories, close every server and socket in `finally`, and tolerate the Windows delay before a SQLite file can be removed.

## Troubleshooting

- **`npm run smoke` reports a missing debug executable** — run `npm run build -- --debug` first; the smoke runner launches `src-tauri/target/debug/rpe-redux.exe`.
- **`npm run dev` reports its ports are already in use** — another loop is probably running in this worktree. Stop it; if the recorded set is truly stale, rotate it with `npm run dev -- --new-ports`. Do not copy another worktree's `.scratch/dev/ports.json`.
- **The packaged sidecar suite is skipped** — `npm run build:server` writes `src-tauri/resources/redux-service(.exe)`.
- **Smoke fails to start the window** — a previous run can hold the loopback port or the profile. The runner retries three times; if it still fails, close the leftover `rpe-redux` processes and retry.
- **`npm run check:docs` rejects a link or language** — links are relative to the document, and English documents cannot contain Han characters.
- **`npm run check:test-boundaries` rejects a functional test** — the test imports or reads frontend/design source. Move the pure rule to `core/` if it deserves a contract test, or cover the behavior in the browser loop and smoke suite instead.
- **A drift or lost update after a quick successive run** — the collaboration suites compare revisions; rerun the single suite before assuming a source bug.

## Housekeeping

`.scratch/` is gitignored scratch space, not part of the tree. Test runs leave profiles, screenshots, and temporary databases there; delete the folder when it grows or when a run reports a stale lock. The tracked suites are the ones listed above — a `.mjs` under `src/test/` that no command reaches is a helper or dead weight, not a test. Keep that distinction when adding a file: runnable functional unit tests end in `.test.mjs`, shared harnesses and smoke journey modules do not, and `npm run check:test-boundaries` keeps unit tests independent of frontend and design source.
