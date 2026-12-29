# Contributing to RPE Redux

RPE Redux is a desktop chart editor for Windows and Linux, built from React, TypeScript, Tauri, and a local Go/SQLite service. Contributions are welcome when they keep the product focused and preserve chart compatibility.

[简体中文](CONTRIBUTING-zh.md), English

## Before you start

Read these documents first:

- [AGENTS.md](AGENTS.md) for ownership, verification, and conventions.
- [Architecture](docs/architecture.md) for layers, runtime composition, and feature ownership.
- [Development](docs/development.md) for the local workflow and commands.
- [Testing](docs/testing.md) for the suites, fixtures, and test placement.
- [Compatibility](docs/compatibility.md) before changing chart serialization or bundled resources.

## Set up

Requirements: Node.js 22.18+ and Go 1.26.12+ for the browser loop. The desktop loop additionally needs Windows 10/11 with the WebView2 runtime or Linux with WebKitGTK 4.1, Rust stable, and the platform C++ toolchain (MSVC on Windows, `build-essential` on Linux).

```powershell
npm ci
npm run dev
```

`npm run dev` starts the Go service and Vite together, keeps one fixed port set per checkout, and opens the editor in your browser with hot reload. `npm run dev:desktop` stages the native helpers and launches the Tauri window when the change needs the desktop host.

Keep the browser loop running while you edit, and leave the port record worktree-local: the first run picks a random free set in `.scratch/dev/ports.json`, and later runs reuse it. Do not copy or edit that file, so parallel checkouts and AI sessions keep separate backend, AI bridge, and collaboration ports.

## Workflow

1. Create a focused branch from `main`.
2. Change the module that owns the behavior, then register the feature through the existing contribution registry.
3. Add English and Chinese strings together under `src/i18n/`.
4. Add or update the verification named by [Testing](docs/testing.md): UI changes are checked in the browser loop and covered by the P0 smoke suite, while host-independent functional rules get a focused unit test. Frontend and design modules carry no unit tests.
5. Run the source gate before opening a pull request. CI also builds the debug desktop executable and runs the smoke suite on Windows; run the debug build and smoke suite locally when the change needs the packaged runtime before pushing.
6. Record user-visible changes in the release notes when publishing.

Use a conventional commit subject such as `feat(editor): add curve handles` or `fix(desktop): restore window geometry`. Keep the subject imperative and the body limited to the contract and verification.

## Verification

Use the browser loop for behavior checks while you edit. Do not add unit tests for `frontend/` or `design/`; functional unit tests live under `src/test/` and cover host-independent contracts only:

```powershell
npm run dev
node --test src/test/<topic>/<subject>.test.mjs
```

Before opening a pull request, run the source gate:

```powershell
npm run check
npm run verify
```

CI builds the debug executable and runs the smoke suite on every push and pull request. Build locally when the change needs the packaged runtime before pushing, or for final acceptance:

```powershell
npm run build -- --debug
npm run smoke
npm run build
```

`npm run check` covers TypeScript, ESLint, style rules, documentation links, icon checks, the SDK type-check, the Extension method registry check, the test boundary check, the functional TypeScript unit suite, and the Go tests. `npm run verify` adds formatting. `npm run build -- --debug` produces the executable used by `npm run smoke`; the smoke suite covers the P0 desktop journeys and runs in CI on Windows. `npm run build` is the full release build and belongs at the end of the task, not in the edit loop. See [Testing](docs/testing.md) for the individual suites and single-test commands.

Run `npm run check:native` when a change touches Rust. Run `npm run test:server` when a change touches the Go service or collaboration rooms.

## What belongs where

| Area | Owner |
| --- | --- |
| Chart rules, timing, serialization, resources | `src/core/global/chart/` |
| Editing session, operations, transactions | `src/core/edit/` |
| Document lifecycle and Project document store | `src/core/global/document/`, `src/core/global/documentStore/` |
| Shared visual primitives and tokens | `src/design/` |
| Visible product surfaces | `src/frontend/screens/` |
| Host bridges and platform adapters | `src/core/platform/`, `src/frontend/platform/` |
| Desktop window, files, updates | `src-tauri/` |
| Local HTTP service and SQLite store | `src/backend/` |
| Extension author contract | `sdk/`, `src/core/api/sdk.ts` |

`core/` stays host-independent. `design/` does not import product domain types. `frontend/` may import core implementation modules directly. Chart rules do not import React, Tauri, storage, or the network.

## Code and documentation

- Every source file starts with a short English header comment that states what the file owns and why it exists.
- Document exported functions, classes, methods, and non-obvious invariants next to their declarations. One concise sentence is enough when the signature is self-explanatory.
- Comments describe the current contract: purpose, parameters, return value, and invariants. Historical decisions and open issues belong in the issue tracker, not in the source tree.
- User-visible strings go through `src/i18n/`; diagnostic messages stay in English and are translated only at the UI boundary.
- Documentation states what an area is for and how it works today. English documents use a plain name; Chinese documents use the `-zh.md` suffix.
- Update the relevant README or ownership document when a directory or public contract changes.

## Assets, licensing, and compatibility

- Preserve `LICENSE`, `NOTICE`, resource manifests, and compatibility-sensitive chart serialization.
- Third-party dependencies use the committed lockfiles: `package-lock.json`, `src-tauri/Cargo.lock`, and `src/backend/go.sum`. Update the manifest and its lockfile in the same change; grouped Dependabot pull requests cover routine upgrades.
- Bundled desktop helpers follow vendor latest stable releases only in release CI. `scripts/dependencySources.json` stores repositories and asset selectors, never versions or fixed URLs. Local builds reuse a staged copy or continue without the optional tools; [Desktop runtime](docs/desktop.md#bundled-third-party-binaries) documents the contract.
- Keep the bundled FFmpeg license text and its `NOTICE` entry in sync with the pinned build.
- New third-party assets need a compatible license and a notice entry.
- Chart and PEZ round trips must preserve unknown fields, array order, untouched beat strings, and resource references.
- Do not commit build outputs under `dist/`, `src-tauri/target/`, or `release/`.

## Pull requests

Every pull request is squash-merged: one pull request becomes exactly one commit on `main`, and the pull request title becomes that commit's subject. Merge commits and rebase merges are disabled at the repository level, so write the title as an imperative conventional-commit subject such as `feat(editor): add curve handles`, and put the contract and verification details in the body. The **Pull request title** workflow rejects a title that does not read as `type(scope): subject` with one of the documented types, because that string is the permanent commit subject.

Every non-release pull request adds a bilingual `.changeset/*.md` file; [.changeset/README.md](.changeset/README.md) has the format. The next release credits the pull request author automatically. To credit someone else, add a language-neutral `### Contributors` block with one `- @login` per line, or leave the block empty to skip the credit. A login the note already names is not credited again, and bots and maintainers are never credited.

A pull request should answer:

- What user-visible behavior or public contract changed?
- Which module owns the change, and which registry registers it?
- Which checks were run?
- Does the change alter chart serialization, resources, licensing, or compatibility?

Keep the diff focused. Do not include unrelated formatting, generated files, or local experiments. For UI changes, include a screenshot or a short recording of the affected surface.

## License

RPE Redux is distributed under the [PolyForm Noncommercial License 1.0.0](LICENSE). By submitting a contribution, you agree that it may be distributed under the same license. Commercial use requires separate permission from the copyright holder.
