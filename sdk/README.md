# Extension SDK

`sdk/` is the types-only author surface for Extensions. `sdk/index.d.ts` re-exports the curated `src/core/api/sdk.ts` barrel and has no runtime, validator, test host, or npm package. The host contract it describes lives in `src/core/api/`, `src/core/extensions/`, and the owning editor modules.

## Use

Map the SDK entry and import types by name:

```json
{
  "compilerOptions": {
    "strict": true,
    "noEmit": true,
    "moduleResolution": "Bundler",
    "baseUrl": ".",
    "paths": {
      "@rpe-redux/extension-sdk": ["./sdk/index.d.ts"]
    }
  },
  "include": ["sdk/index.d.ts", "sdk/examples/**/*"]
}
```

```ts
import type { TrustedExtensionContext, TrustedExtensionDefinition } from "@rpe-redux/extension-sdk";
```

`sdk/examples/` contains a TypeScript package, a JSDoc JavaScript package, a data-only package, a code-cell example, and `composition.ts`, which type-checks provider/consumer, hook, and design-slot composition against the same public surface. A package registers as many scripts as it needs; data-only packages list them under `scripts` in the manifest.

## First complete package

For a package that adds a native note field or uses a shader, start with the [getting started guide](../docs-sdk/en/getting-started.md) and then open the generated `noteFields`, `shader`, and `persistence` API pages. The host-level reference in [`docs/extensions.md`](../docs/extensions.md) covers their combined rendering and export contract. The shorter notice-only path is still the right first package to build.

The authoring path is intentionally linear:

1. Put package identity and requested capabilities in `manifest.json`.
2. Export one `activate(context)` entry from `index.js`.
3. Register each contribution directly on its handle, such as `context.api.noteFields.register(definition)` or `context.api.shader.register(definition)`.
4. Edit the contributed field in the native inspector or batch editor, then verify the preview and export warning in the application.

Do not invent an extra `api`, `field`, or `shader` wrapper around a definition. The few nested objects in the public shapes have a specific boundary: transaction operations are grouped by chart object kind so one request stays atomic; `mask` is a union of semantic-layer and note-field selectors; `portable` is a separate fallback for standalone export; and translation references are `{ key, params? }` so the host can localize them at render time. A one-field contribution remains a flat definition.

## Chart operations

Chart writes are one atomic `context.api.transaction` request, including UUID-preserving `notes.move` and `events.move` (`TransactionNoteMove`, `TransactionEventMove`) alongside inserts, updates, and deletes. Read with `context.api.chart` or `context.api.selection`, then call `transaction.preview` or `transaction.apply`. For detached recipe previews, `context.api.recipe.plan` reports per-family `RecipePlanDelta` (`EntityDeltaStats`) and representative `sampleBeats`, and `context.api.recipe.previewFrame` (requiring `chart.read` and `preview.read`) renders an offscreen preview frame of the stored plan without exposing internal chart objects; host-internal `preview.frameForChart` stays outside `ReduxApi` and `CodeCellApi`. The current contract has no `chart.placeNote` and no direct mutation of chart snapshots. The task guide with a complete note-insert plugin, selected-note updates, events, and result handling is [`docs-sdk/en/place-note.md`](../docs-sdk/en/place-note.md) (Chinese: [`docs-sdk/zh/place-note.md`](../docs-sdk/zh/place-note.md)).

`context.api.chart.beats` provides exact beat arithmetic for Extensions. Use `add` and `subtract` for two reduced triples, or `addFraction` for a numerator/denominator increment. The asynchronous methods return `ApiResult<Beat>` and require `chart.read`; they preserve exact triples instead of passing through floating-point `Number` values.

Packages that need durable conventions may request `chart.persistence` and project fields onto detached save, recovery, and export copies. Packages that need native note properties may request `chart.note-fields` and register a field schema with `api.noteFields.register`; the field then appears in the native note inspector and batch editor, while arbitrary values remain lossless through chart transactions. Packages that need a workspace-wide render stage may request `workspace.shader` and register ordered GLSL passes; embedded passes are written to `META.ReduxWorkspaceShaderPasses`, while runtime-only passes produce export warnings according to their policy. Advanced editing offers layered export (preserve semantic masks) and standalone export (use a pass's `portable.source` fallback). The generated `noteFields`, `shader`, and `persistence` API pages provide the public method details; the host-level combined contract remains in [`docs/extensions.md`](../docs/extensions.md). Shader passes that target chart objects use the shared semantic render hierarchy through `mask.layers`, or a contributed note field through `mask.kind: "note-field"`; the renderer exposes them through `rpeLayerMask(uv)` and `rpeNoteFieldMask(uv)` without hard-coding package fields.

## Themes and note skins

Themes and note skins are data packages, not Extension code. Use the reference guides in [`src/assets/themes/README.md`](../src/assets/themes/README.md) and [`src/assets/skins/README.md`](../src/assets/skins/README.md) when packaging visual assets:

- A theme is one `package.json` with a palette, optional PNG glyph overrides, and bounded chrome/UI recipes. The shipped reference packages are `dark` and `light`; use `npm run icons:check` to validate every referenced 192×192 PNG.
- A skin is one folder with `manifest.json` and required note textures. Keep audio and particle files package-relative, and validate PNG dimensions, alpha, and manifest paths before copying the package into `skins/`.
- Both surfaces are data-only. They cannot load JavaScript, CSS, HTML, remote URLs, fonts, or arbitrary filesystem paths; the host owns rendering and applies the active theme tokens to every image mask.

## Types

The surface is grouped by handle and contract:

- `ReduxApi`, availability, error, and result types. `ReduxApi` is the asynchronous sandbox facade; the host-only `workspace`, `layout`, and `extensions` handles are intentionally absent from `context.api`. The capability-gated `help` handle (`ui.guide`) exposes `availability()` and `registerTutorial(...)`; `openGuide` and `openChangelog` remain host-only.
- Every fallible runtime operation returns `ApiResult<T>`; chart and transaction domain status stays inside `value`. Subscriptions are the documented exception: every `subscribe` method returns a disposer directly, so the function can cross the sandbox bridge as a handle. A missing runtime yields a no-op disposer; call `availability()` when the caller needs the reason.
- Request/result types for document, chart, selection, playback, hit test, library, toolbar, sidebar, context menu, shortcuts, settings, values, recipe (`RecipePlanDelta`, `EntityDeltaStats`), and transaction (`TransactionNoteMove`, `TransactionEventMove`). Named chart reads (`ChartReadState`, `ChartReadCollection`, `ChartReadItem`), transaction outcomes (`TransactionConflict`, `TransactionPreviewStatus`), revision snapshots (`DocumentRevisions`), and Extension event payloads (`ExtensionEventPayloads`, `ExtensionHookPayloads`) are published alongside the signatures that mention them.
- Extension manifest, capability, context, definition, trust, and provenance types.
- Script, parameter, step, i18n, declarative surface (`SandboxPanelDefinition`, `SandboxOverlayDefinition`, `SandboxSidebarDefinition`), preview snapshot/frame, and layout anchor types.

Add a name in `src/core/api/sdk.ts` to publish it; the entry re-exports that one barrel, so there is no second list to keep in sync. `sdk/type-tests/publicSurface.ts` imports the names that public signatures mention, so `npm run check:sdk` fails when a host type exists but was never published.

## Runtime boundary

An Extension runs in an opaque-origin iframe. Its `context.api` is an asynchronous, capability-gated view of the host handles; every call returns a promise and every result is plain cloned data. `context.api.values.define` returns a bridged handle (`get`, `set`, `update`, `subscribe`, and `subscribeKey` cross the bridge, and `subscribe` resolves to a disposer), while `context.api.values.byId` exposes `has`, `ownerOf`, `get`, `set`, `update`, and `subscribe`. Each bridged request or result is capped at 32 levels, 500,000 nodes, and 16 MB; an over-limit call rejects with `code: "bridge.limit"`. `context.timers` is the only timer surface; global timer functions are blocked, and the host enforces 64 live handles with a 16 ms interval floor. The sandbox has no host DOM, Tauri IPC, network, worker, child-frame, or `window.redux` access, and the host-only `workspace`, `layout`, and `extensions` handles are not part of `context.api`. `context.api` is the package contract; the full host facade used by the development server and automation is an internal implementation surface, not part of the Extension SDK.

Right-click menu rows use `context.api.contextMenu` and require the `ui.contextMenu` capability. The gated handle keeps ids under `extension.<owner>.`, returns only the package's own rows, and strips `shortcutId` so a package can display a key hint without claiming a host binding.

## Code cells

`sdk/llm-guide.md` is the runtime guide served at `GET /api/cell/guide` on the loopback AI port (`47822`, with `/api/cell/*` also forwarded on main port `47821`). It describes the AI access modes (`off | read | write`), high-risk toggles (`allowLineDeletion` and `allowAssetMutation`), chart shapes, beat triples, limits, the transaction and recipe grammar, asset handling, frame rendering, and built-in MCP (`POST /mcp`). The served copy omits passages that the user has disabled for AI in **Settings → General → AI-assisted development** and **Editor → Advanced editing**; the source file keeps the complete reference. `POST /api/cell/run` executes a cell, and `POST /api/cell/frame` renders one chart frame by time, beat, or uncommitted `previewId`. `sdk/examples/code-cell.ts` mirrors the cell shape and is type-checked with the SDK.

A cell receives `redux`, `input`, and `console`, and returns one JSON value. It can read the open document, playback clock, and chart, apply chart transactions, undo only its own AI commits via `transaction.undoSelf()`, and (when `allowAssetMutation` is enabled) add or remove project assets. It cannot save, open, close, create, or delete a document, delete a project, control playback, or access the network or host DOM.

## Check

```sh
npm run check                 # type-checks the application, entry, examples, and guard
npx tsc -p sdk/tsconfig.json  # SDK-only check while iterating
```

## Limits

The only manifest validator is `validateManifest` in `src/core/extensions/extensionRuntimeSupport.ts`. Chart and editor internals are not part of the SDK; use `ReduxApi`. The entry re-exports host source types, so type-check an extension inside the RPE Redux checkout (or ship the `src/` type modules alongside `sdk/`). The SDK is types-only; the host runs packages in the sandbox described by the runtime boundary.
