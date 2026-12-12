# RPE Redux code-cell guide

This is the runtime guide for one-shot code cells. A cell is an async JavaScript function body that reads the open document, can apply atomic chart transactions, and returns one JSON value. The runtime and profiles are part of the desktop application, while the HTTP routes live in the local service. Read this guide once, then write short cells instead of a long sequence of transport calls.

## Before you start

- The RPE Redux desktop application must be running.
- A chart must already be open. Cells can edit the open chart, but they cannot create, open, save, close, or delete a document or project. If the user wants a new chart, ask them to create it in the application first.
- Enable **Settings → General → AI-assisted development → Allow AI code cells** and choose an access mode ceiling:
  - `off` — disables `POST /api/cell/run`, `POST /api/cell/frame`, and `POST /api/cell/frame-data` (`403 disabled`). `GET /api/cell/guide` stays readable.
  - `read` — allows read-only inspection only; omitted `profile` defaults to `"read"` and explicit `profile: "write"` is rejected with `capabilityDenied`.
  - `write` — allows both `"read"` and `"write"` profiles; omitted `profile` defaults to `"write"`.
- Two independent high-risk toggles default to **off** even in `write` mode:
  - `allowLineDeletion` — required for `lines.delete` in chart transactions and recipes (otherwise rejected with `ai.feature.restricted` at `lines.delete`).
  - `allowAssetMutation` — required for `assets.write` (`library.current.addAsset/removeAsset` and `addAsset/removeAsset` on `library.scope(id)`); when off, `assets.write` is omitted from the capability list.
- Use `{ "profile": "read" }` when the task only inspects the document, chart, preview, or playback state; read cells cannot reach transactions, recipes, library, or any write handle.

<!-- ai-block:allowAssetMutation -->

- Asset writes update the stored library copy and sync with the open session. Ask the user to save the open document before changing assets, then patch any metadata or texture path that points at them.

<!-- /ai-block:allowAssetMutation -->

## HTTP access and MCP

The local service exposes two loopback ports with clear roles:

- **AI port `47822` (default for AI clients and MCP)** — dedicated loopback-only AI/MCP server requiring no token header on loopback (protected by loopback binding, `Host` allowlist, `Origin` checks, and Settings consent):
  - `GET {base}/api/cell/guide` returns this document. Pass `?section=index`, `?section=toc`, or `?section=<slug>` to fetch a table of contents or a single section (unknown slugs return `404 not_found` with the available sections).
  - `GET {base}/api/cell/status` reports bridge connection status and active instance summary.
  - `GET {base}/api/cell/instances` lists connected editor windows and their `instanceId` values.
  - `POST {base}/api/cell/run` accepts `{ "source": "...", "profile"?: "read" | "write", "args"?: {...}, "expected"?: {...}, "timeoutMs"?: 10000, "instanceId"?: "..." }` with `Content-Type: application/json`. When `profile` is omitted, the runtime applies the user's configured mode ceiling (`read` or `write`).
  - `POST {base}/api/cell/frame` accepts a frame request (`seconds` or `beat`, optional `previewId`, `width`, `height`, `format`, `quality`, `instanceId`) and returns the encoded image bytes. Add `Accept: application/json` to receive `{ "ok": true, "value": PreviewFrameImage }` with a `dataUrl` instead of raw bytes.
  - `POST {base}/api/cell/frame-data` accepts a structured frame-data request (`seconds`/`beat` or `fromSeconds`/`toSeconds` or `fromBeat`/`toBeat`, optional `fps`/`stepSeconds`/`stepBeats`, `maxFrames`, `visibleOnly`, `lineIndices`, `lineIds`, `include`, `previewId`, `instanceId`) and returns `{ "ok": true, "value": PreviewFrameDataResult }` with world coordinates, normalized 1350×900 screen coordinates, time-to-judgement deltas, and optional active events.
  - `POST {base}/mcp` serves the built-in MCP (`2025-03-26`) Streamable HTTP endpoint (tools `codecell_status`, `codecell_instances`, `codecell_guide`, `codecell_run`, `preview_frame`, `preview_frame_data`, and resources `redux://status`, `redux://instances`, `redux://guide/{section}`). For stdio MCP clients, launch `redux-service --mcp-stdio`, which discovers the active `mcpUrl` from `runtime-endpoints.json` and forwards JSON-RPC over stdin/stdout.
- **Main service port `47821`** — owns the local library REST API (whose destructive endpoints require the internal token header) and also forwards `/api/cell/guide`, `/api/cell/status`, `/api/cell/instances`, `/api/cell/run`, `/api/cell/frame`, and `/api/cell/frame-data` on loopback for backwards compatibility. Bare `POST /` belongs to the library API and rejects with `403 client_header_required`.

`{base}` is the origin of the guide URL you fetched (typically `http://127.0.0.1:47822`). The routes require the service listener and client peer to be loopback and the `Host` header to be `127.0.0.1`, `localhost`, or `[::1]`.

```sh
curl "http://127.0.0.1:47822/api/cell/guide"
curl -X POST "http://127.0.0.1:47822/api/cell/run" \
  -H "Content-Type: application/json" \
  -d '{"source":"const s = await redux.document.state(); return { name: s.name };"}'
curl -X POST "http://127.0.0.1:47822/api/cell/frame" \
  -H "Content-Type: application/json" \
  -d '{"beat":[32,0,1],"width":960,"height":540}' \
  --output frame-32.png
```

On Windows PowerShell:

```powershell
$base = "http://127.0.0.1:47822"
$body = @{ source = 'return (await redux.document.state()).name;' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$base/api/cell/run" `
  -ContentType 'application/json' -Body $body
```

### HTTP status codes and error envelopes

- **HTTP `200`** returns the `CodeCellResult` JSON payload directly (`{ id, ok, value?, logs, error?, durationMs, startRevisions, endRevisions, capabilities, truncated }`). Always inspect `ok`: script and execution outcomes (`syntax`, `exception`, `capabilityDenied`, `timeout`, `cancelled`, `runtime`) return `200` with `ok: false`, top-level `logs`, and `error`.
- **Non-2xx HTTP responses** always use a structured JSON error envelope `{ "ok": false, "error": { "code", "message", "details"? }, "revisions"? }`:
  - `400` (`invalid_request`) — malformed JSON, non-object body, empty/oversized source, or invalid `profile`/`args`/`expected`/`timeoutMs`.
  - `403` (`disabled` | `loopback_required` | `host_denied`) — code cells are off (`mode: "off"`), listener/peer is not loopback, or `Host`/`Origin` is rejected.
  - `404` (`unknown_instance` | `not_found`) — requested `instanceId` is not connected, or `?section=` slug does not exist.
  - `409` (`busy` | `stale_read` | `cancelled`) — another cell is already running, `expected` / base revisions are stale, or a transport-level request was cancelled before settling.
  - `413` (`too_large` | `invalid_request`) — request body exceeds 4 MiB or the serialized result exceeds 1,000,000 bytes.
  - `503` (`unavailable`) — no editor bridge is connected or no chart document is open.
  - `504` (`timeout`) — the local bridge timed out waiting for the editor to answer.
  - `500` (`failed`) — unexpected internal error.
- When a transport-level failure (`409 busy|stale_read`, `413 too_large`, `503 unavailable`, or `504 timeout`) occurs after a cell started, any partial `CodeCellResult` (including streamed `logs`) may be attached under `error.details`. Clients such as PowerShell `Invoke-RestMethod` throw on non-2xx responses; read the JSON error response body so `logs` and `error.details` are not lost.
- `POST /api/cell/frame` uses the same status mapping and returns encoded image bytes on `200`, or `{ "ok": true, "value": PreviewFrameImage }` when `Accept: application/json` is sent.
- `POST /api/cell/frame-data` uses the same status mapping and returns `{ "ok": true, "value": PreviewFrameDataResult }` JSON on `200`.

`expected` may pin `chartFingerprint`, `diskSnapshot`, or `generation`; a mismatch returns `stale_read` before the sandbox starts. Inside a running cell, the runtime checks its current baseline revisions before every `transaction.preview`, `transaction.apply`, `recipe.plan`, and `recipe.apply`. When a cell commits its own `transaction.apply`, `recipe.apply`, or `transaction.undoSelf`, the cell's internal baseline advances to the new committed revisions automatically, so serial multi-transaction workflows inside one cell succeed without self-triggering `stale_read`. External concurrent edits (user edits, collaboration commits, document switches, or disk changes) still cause a mismatch and reject the write with `stale_read` without committing. The request may also set `timeoutMs` within the limit below.

## What a cell is

```js
// receives: redux, input, console
// returns: one JSON value
const state = await redux.document.state();
return { summary: state.name || "untitled" };
```

- `redux` is the asynchronous editor facade. Every call crosses the sandbox bridge and returns a promise; always `await` it, even for synchronous host methods such as `redux.document.state()`.
- `input` is the request's `args` value (normally an object or array), or `undefined` when omitted. The HTTP adapter accepts `null` and objects; primitives are rejected with `invalid_request`.
- `console.log/info/warn/error` is captured and returned in `logs` (bounded); `console.debug` is captured at level `log`. `atMs` is milliseconds since the cell started.
- `return` a JSON-safe value. `BigInt` becomes a string with an `n` suffix (`1n` becomes `"1n"`); `Uint8Array` becomes a number array; functions and symbols are omitted.
- The request `profile` is `"read"` or `"write"` (omitting it applies the user's configured mode ceiling: `"write"` in `write` mode, `"read"` in `read` mode); any other value is rejected with `invalid_request`, and requesting `"write"` while the user's mode is `"read"` returns `capabilityDenied`. `read` grants `document.read`, `chart.read`, `selection.read`, `hitTest.read`, `preview.read`, and `playback.read` (read-only playback clock and audio duration; no `playback.control`); it cannot reach transactions, recipes, library, or any write handle.
- `await redux.capabilities()` returns the exact capability list for the run. The same list is in `result.capabilities`. Use it instead of probing write methods to discover permissions.
- The `write` profile adds `chart.write` and `library.read`, plus `assets.write` only when **Allow AI asset mutation** (`allowAssetMutation`) is enabled in Settings. It still cannot save, open, close, create, or delete documents, mutate projects via `library.write`, control playback, use the network, access the host DOM, start nested workers, or read the host window.
- Do not use `import`, `require`, `fetch`, `XMLHttpRequest`, `WebSocket`, `Worker`, `document`, `window`, `localStorage`, `setTimeout`, or `setInterval`; they are outside the cell profile or blocked by the sandbox policy.

## Execution model and timeout

Each cell runs in a fresh dedicated Web Worker owned by the opaque-origin sandbox iframe. The iframe never executes submitted code; it only relays bridge calls to the capability-gated host facade and enforces the deadline. The worker has no host DOM, Tauri IPC, or network. The submitted body is wrapped as an async function and receives the gated `redux` facade, `input`, and the captured `console`.

`timeoutMs` is `1000`–`20000` milliseconds and defaults to `10000`. At the deadline the iframe calls `worker.terminate()`. The runtime produces an `ok: false` `CodeCellResult` (returned on HTTP `200` with top-level `logs`; only a bridge-level deadline without an editor reply returns `504 timeout`):

```json
{
  "id": "a1b2c3d4e5f60789",
  "ok": false,
  "logs": [{ "level": "log", "text": "before-hang", "atMs": 2 }],
  "error": {
    "code": "timeout",
    "name": "TimeoutError",
    "message": "Code cell execution timed out after 10000 ms"
  },
  "durationMs": 10000,
  "truncated": true
}
```

Termination is real: an infinite loop, an endless microtask chain, or a cell that never resolves cannot continue after the deadline. The same shape applies to every budget; with `timeoutMs: 20000` the message ends in `20000 ms` and `durationMs` is `20000`. Logs are streamed back as they are written, so entries emitted before termination are included in `logs`. A log produced after termination begins may be lost; write the final state you need into the returned value, or finish before the budget. After every run the host disposes the sandbox, so the next cell starts with a fresh iframe and worker.

Inside the worker, cell code cannot use `window`, `document`, `Worker`, `SharedWorker`, `importScripts`, `postMessage`, `setTimeout`, `setInterval`, `requestAnimationFrame`, `fetch`, `XMLHttpRequest`, or `WebSocket`. Use `redux` for editor reads and writes and `console` for logs. The loop back into the editor is asynchronous: `redux` values are promises and no host object is exposed directly.

Only one cell runs at a time. A second request while a cell is running returns `error.code: "busy"` immediately; it is not queued. Wait for the first result before submitting another cell.

## Result envelope

A successful HTTP run returns the cell result:

```json
{
  "id": "a1b2c3d4e5f60789",
  "ok": true,
  "value": { "status": "committed", "issues": [] },
  "logs": [],
  "durationMs": 12,
  "startRevisions": { "chartFingerprint": "…", "diskSnapshot": null, "generation": 1 },
  "endRevisions": { "chartFingerprint": "…", "diskSnapshot": null, "generation": 2 },
  "capabilities": [
    "document.read",
    "chart.read",
    "selection.read",
    "hitTest.read",
    "preview.read",
    "playback.read",
    "chart.write",
    "library.read"
  ],
  "truncated": false
}
```

`id` is present when the cell reached the sandbox and returned an outcome, including code errors and timeouts. Preflight failures may omit it. On success `value` is the returned JSON value; a cell that returns `undefined` produces `value: null` (the worker encodes it as `null`), not an omitted field.

A failed cell has this shape:

```json
{
  "id": "a1b2c3d4e5f60789",
  "ok": false,
  "logs": [],
  "error": {
    "code": "capabilityDenied",
    "name": "Error",
    "message": "Extension capability is not granted: chart.write (transaction.undo)",
    "stack": "…",
    "line": 4,
    "column": 9
  },
  "durationMs": 3,
  "startRevisions": { "chartFingerprint": "…", "diskSnapshot": null, "generation": 1 },
  "endRevisions": { "chartFingerprint": "…", "diskSnapshot": null, "generation": 1 },
  "capabilities": [
    "document.read",
    "chart.read",
    "selection.read",
    "hitTest.read",
    "preview.read",
    "playback.read"
  ],
  "truncated": false
}
```

`ok: false` means the cell itself failed; read `error.code`, `error.message`, and `logs`. This is different from a transaction that ran but was rejected: that still has cell `ok: true`, and its `value.status` is `rejected`, `conflict`, or `unchanged`.

Use `unwrap` for the `ApiResult` handles returned by chart, transaction, selection, and library calls:

```js
const unwrap = (result) => {
  if (!result || typeof result !== "object" || !("ok" in result)) return result;
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
};
```

`ApiResult<T>` is exactly one of:

```ts
{ ok: true; value: T } | { ok: false; error: ApiError }

interface ApiError {
  code:
    | "unavailable"
    | "invalid_request"
    | "unsupported"
    | "unchanged"
    | "rejected"
    | "conflict"
    | "stale_read"
    | "unsaved_changes"
    | "multiple_candidates"
    | "save_conflict"
    | "failed";
  message?: string;
  issues?: readonly string[];
}
```

`ok: true` only means the call completed. For `chart.read` and transaction calls, also inspect `value.status`. Only `redux.document.state()` and `redux.capabilities()` resolve to their values directly through the bridge; `redux.chart.snapshot()` returns `ApiResult<Chart | null>` and must be unwrapped with `unwrap(...)`.

The request and result types are exported by the SDK as `CodeCellRequest`, `CodeCellResult`, `CodeCellError`, `CodeCellErrorCode`, `CodeCellLog`, `CodeCellProfile`, and `CodeCellRevisions`:

```ts
type CodeCellProfile = "read" | "write";

interface CodeCellRequest {
  readonly source: string;
  readonly profile?: CodeCellProfile; // defaults to user access mode ceiling ("read" or "write")
  readonly args?: unknown; // exposed as input
  readonly expected?: Partial<CodeCellRevisions>; // checked before the cell starts
  readonly timeoutMs?: number; // default 10000; runtime clamps to 1000..20000
}

interface CodeCellRevisions {
  readonly chartFingerprint: string | null;
  readonly diskSnapshot: string | null;
  readonly generation: number;
}

interface CodeCellLog {
  readonly level: "log" | "info" | "warn" | "error";
  readonly text: string;
  readonly atMs: number;
}

type CodeCellErrorCode =
  | "disabled"
  | "busy"
  | "stale_read"
  | "invalid_request"
  | "timeout"
  | "cancelled"
  | "syntax"
  | "exception"
  | "capabilityDenied"
  | "runtime";

interface CodeCellError {
  readonly code: CodeCellErrorCode;
  readonly name?: string;
  readonly message: string;
  readonly stack?: string;
  readonly line?: number;
  readonly column?: number;
}

interface CodeCellResult {
  readonly id?: string;
  readonly ok: boolean;
  readonly value?: unknown;
  readonly logs: readonly CodeCellLog[];
  readonly error?: CodeCellError;
  readonly durationMs: number;
  readonly startRevisions: CodeCellRevisions;
  readonly endRevisions: CodeCellRevisions;
  readonly capabilities: readonly ExtensionCapability[];
  readonly truncated: boolean;
}
```

`id` is present once the cell reached the sandbox and returned an outcome, including code errors and timeouts. Preflight failures may omit it.

## Profiles, capabilities, and exact handles

`redux.version` is always available as a synchronous string. `await redux.capabilities()` returns the exact grant list for the run. It works on every profile, does not read or change the chart, and returns the same array as `result.capabilities`. Do not discover permissions by calling write methods and catching errors.

| profile | exact capabilities |
| --- | --- |
| `read` | `document.read`, `chart.read`, `selection.read`, `hitTest.read`, `preview.read`, `playback.read` |
| `write` (when mode is `write`) | `document.read`, `chart.read`, `selection.read`, `hitTest.read`, `preview.read`, `playback.read`, `chart.write`, `library.read` (+ `assets.write` only when `allowAssetMutation` is enabled) |

`read` can call:

- `redux.document.availability/state`
- `redux.chart.availability/state/range/read/readAll/snapshot/metadata/resources/lines/lineGroups/lineSummaries/line/parentId/notes/note/events/event/beats.{add,addFraction,subtract}`
- `redux.selection.availability/state/subscribe`
- `redux.hitTest.availability/queryAt` (temporal queries), plus `pick/geometry` through `preview.read`
- `redux.preview.availability/snapshot/frame/frameData`
- `redux.playback.availability/state` (read-only playhead position and audio duration via `playback.read`; `playback.control` is never granted to code cells)
- `redux.capabilities()`

`read` cannot call or even access `redux.transaction`, `redux.recipe`, `redux.library`, `redux.layout`, `redux.settings`, `redux.values`, `redux.toolbar`, `redux.sidebar`, `redux.help`, playback transport controls (`play`, `pause`, `stop`, `seek`, `seekBeat`, `setRate`), or any document write method. Those accesses return `capabilityDenied` and never partially write.

`write` adds:

- `redux.transaction.availability/preview/apply/cancel/history/undoSelf` (`undoSelf` reverts only AI-authored `code-cell` history entries)
- `redux.recipe.availability/plan/apply/cancel` (subject to the same 17 AI editing feature switches, `allowLineDeletion`, revision lock, collaboration lock checks, and `code-cell` audit origin as `redux.transaction`)
- `redux.library.availability/list/scope/current`
- `redux.library.current.get/assets/asset/revisions/revisionsAll/revision` (and the same read methods on `await redux.library.scope(id)`)

<!-- ai-block:allowAssetMutation -->

- `redux.library.current.addAsset/removeAsset` and `addAsset/removeAsset` on `await redux.library.scope(id)` (`assets.write`, enabled only when `allowAssetMutation` is turned on in Settings)

<!-- /ai-block:allowAssetMutation -->

`write` still cannot use `redux.transaction.undo`, `redux.transaction.redo`, document writes, `playback.control` methods (`play`/`pause`/`stop`/`seek`/`seekBeat`/`setRate`), `library.write` methods (`redux.library.create/createRaw` or `update/remove/duplicate/createRevision/removeRevision` on `library.current` / `library.scope(id)`), layout, settings, values, toolbar, sidebar, help, or extensions. Use `redux.transaction.apply` (or `redux.recipe`) for every chart edit.

The types below describe the full chart and transaction format. They do not grant permission: a field present in a type can still be rejected with `ai.feature.restricted` when its AI switch is off. The rejecting transaction returns `status: "rejected"`, `issues[].code: "ai.feature.restricted"`, and `issues[].path` naming the field.

A capability denial is a normal cell error:

```json
{
  "code": "capabilityDenied",
  "name": "Error",
  "message": "Extension capability is not granted: chart.write (transaction.undo)"
}
```

The host raises `ExtensionCapabilityError`, but the cell result usually reports `name: "Error"` because the bridge carries the message and code rather than the host class. A bridged call can also prefix the message with its path, for example `document.save: Extension capability is not granted: document.write (document.save)`. Always test `error.code === "capabilityDenied"`; never match the full message or the name.

The source receives exactly `redux`, `input`, and `console`. There is no `ui`, `timers`, `values`, `settings`, `storage`, `events`, `scripts`, `styles`, `context`, `window`, or `document`. `redux.diagnostics`, `redux.help`, and `redux.extensions` throw `capabilityDenied` on property access in both profiles. `redux.hitTest` is available because both profiles hold `hitTest.read`; its geometric `pick` and `geometry` methods additionally use `preview.read`. `redux.preview` is available because both profiles hold `preview.read`; use it to inspect visible objects, render a frame image, or sample structured frame data.

### Exact signatures

All methods cross the asynchronous bridge, so `await` every call except the synchronous `redux.version` string. `capabilities()` is cell-only; the SDK exports the `CodeCellApi` type, and the host implementation is the restricted Code Cell host implementation.

Chart object ids are `ChartObjectId` (`string & { readonly __chartObjectId: unique symbol }`) in the SDK; runtime values are UUID-shaped strings. Read ids from `chart.lines()`, `chart.notes()`, and `chart.events()` and pass them back; do not synthesize them. `redux.chart.snapshot()` returns a recursively frozen detached chart. `redux.chart.read()` pages and the `redux.chart.lines()/notes()/events()` arrays are detached read-only views; do not mutate them.

```ts
redux.version: string; // synchronous, not a promise
redux.capabilities(): Promise<readonly ExtensionCapability[]>;

// Document reads.
redux.document.availability(): Promise<ApiAvailability>;
redux.document.state(): Promise<DocumentState>;

interface DocumentState {
  status: "empty" | "open";
  path: string | null;
  name: string;
  format: "memory" | "json" | "pez";
  dirty: boolean;
  fingerprint: string | null;
}

interface ApiAvailability {
  status: "available" | "unavailable";
  error?: ApiError;
}

// Chart reads.
type ChartReadCollection = "metadata" | "timing" | "lines" | "notes" | "events";
type ChartReadItem<C extends ChartReadCollection> = C extends "metadata"
  ? ChartMeta
  : C extends "timing"
    ? BpmEntry
    : C extends "lines"
      ? JudgeLine
      : C extends "notes"
        ? ChartNoteReadRef
        : ChartEventReadRef;

interface ChartReadFilterOptions {
  lineId?: string;
  lineIndex?: number;
  fromBeat?: number | Beat;
  toBeat?: number | Beat;
  eventType?: string;
  layer?: number | "extended";
  noteType?: number;
}

interface ChartReadLineGroup {
  index: number;
  name: string;
  lineIndices: readonly number[];
}

interface ChartReadLineSummary {
  id: string;
  index: number;
  name: string;
  group: number | string;
  father: number | string | null;
  parentId: string | null;
  noteCount: number;
  eventCount: number;
  speedEventCount: number;
  startSeconds: number | null;
  endSeconds: number | null;
  hasShader: boolean;
  isNoise: boolean;
}

redux.chart.availability(): Promise<ApiAvailability>;
redux.chart.state(): Promise<ApiResult<{ chartFingerprint: string | null; generation: number }>>;
redux.chart.range(): Promise<ApiResult<{
  startBeat: number | null;
  endBeat: number | null;
  startSeconds: number | null;
  endSeconds: number | null;
  audioDuration: number | null; // loaded audio duration in seconds, or null
}>>;
redux.chart.read<C extends ChartReadCollection>(
  collection: C,
  options?: ChartReadFilterOptions & {
    chartFingerprint?: string | null;
    cursor?: string | null;
    offset?: number; // default 0; must be a non-negative integer
    limit?: number; // default 50, maximum 100; non-positive/non-integer is invalid
  },
): Promise<ApiResult<ChartReadPage<ChartReadItem<C>>>>;
redux.chart.readAll<C extends ChartReadCollection>(
  collection: C,
  options?: ChartReadFilterOptions & { chartFingerprint?: string | null; limit?: number },
): Promise<ApiResult<readonly ChartReadItem<C>[]>>; // client-side auto-paginated across bridge
redux.chart.snapshot(): Promise<ApiResult<Chart | null>>;
redux.chart.metadata(): Promise<ApiResult<ChartMeta | null>>;
redux.chart.resources(): Promise<ApiResult<readonly ChartResourceReference[]>>;
redux.chart.lines(): Promise<ApiResult<readonly JudgeLine[]>>;
redux.chart.lineGroups(): Promise<ApiResult<readonly ChartReadLineGroup[]>>;
redux.chart.lineSummaries(): Promise<ApiResult<readonly ChartReadLineSummary[]>>;
redux.chart.line(id: string): Promise<ApiResult<JudgeLine | null>>;
redux.chart.parentId(id: string): Promise<ApiResult<string | null>>;
redux.chart.notes(): Promise<ApiResult<readonly ChartNoteReadRef[]>>; // deprecated; prefer readAll("notes")
redux.chart.note(id: string): Promise<ApiResult<ChartNoteReadRef | null>>;
redux.chart.events(): Promise<ApiResult<readonly ChartEventReadRef[]>>; // deprecated; prefer readAll("events")
redux.chart.event(id: string): Promise<ApiResult<ChartEventReadRef | null>>;
redux.chart.beats.add(left: readonly number[], right: readonly number[]): Promise<ApiResult<Beat>>;
redux.chart.beats.addFraction(
  beat: readonly number[],
  numerator: number,
  denominator: number,
): Promise<ApiResult<Beat>>;
redux.chart.beats.subtract(
  left: readonly number[],
  right: readonly number[],
): Promise<ApiResult<Beat>>;

type ChartReadPage<T> =
  | {
      status: "ok";
      chartFingerprint: string | null;
      generation: number;
      items: readonly T[];
      offset: number;
      limit: number;
      total: number;
      hasMore: boolean;
      nextCursor: string | null;
    }
  | {
      status: "stale_read";
      requestedFingerprint: string | null;
      currentFingerprint: string | null;
      requestedGeneration: number | null;
      currentGeneration: number;
    }
  | {
      status: "invalid_request";
      reason: "invalid_cursor" | "invalid_limit" | "invalid_offset" | "conflicting_paging";
    };

interface ChartNoteReadRef {
  id: string;
  lineId: string;
  lineIndex: number;
  index: number;
  note: JudgeLineNote;
}

interface ChartEventReadRef {
  id: string;
  lineId: string;
  lineIndex: number;
  eventType: string;
  layer: number | "extended";
  index: number;
  event: JudgeLineEvent;
}

interface ChartResourceReference {
  kind: "song" | "background" | "lineTexture" | "attachUI";
  name: string;
}

// Selection reads.
redux.selection.availability(): Promise<ApiAvailability>;
redux.selection.state(): Promise<ApiResult<SelectionApiSnapshot>>;
redux.selection.subscribe(
  listener: (snapshot: SelectionApiSnapshot) => void,
): Promise<() => void>;

interface SelectionApiSnapshot {
  lineIndex: number;
  eventLayer: number;
  focus: "notes" | "events";
  notes: readonly { id: ChartObjectId; lineIndex: number; index: number }[];
  events: readonly {
    id: ChartObjectId;
    lineIndex: number;
    eventType: string;
    layer: number | "extended";
    index: number;
  }[];
}

// Preview reads, rendered frame images, and structured frame data (both profiles).
redux.preview.availability(): Promise<ApiAvailability>;
redux.preview.snapshot(): Promise<ApiResult<PreviewSnapshot>>;
redux.preview.frame(
  request: {
    seconds?: number;
    beat?: number | readonly number[];
    previewId?: string; // optional uncommitted transaction preview id to render offscreen
    width?: number;
    height?: number;
    format?: "png" | "jpeg" | "webp";
    quality?: number;
  },
): Promise<ApiResult<PreviewFrameImage>>;
redux.preview.frameData(
  request: PreviewFrameDataRequest,
): Promise<ApiResult<PreviewFrameDataResult>>;

interface PreviewFrameImage {
  seconds: number;
  beat: readonly [number, number, number];
  beatValue: number;
  width: number;
  height: number;
  format: "png" | "jpeg" | "webp";
  mimeType: string;
  quality: number;
  dataUrl: string;
  byteLength: number;
  chartFingerprint: string;
}

interface PreviewFrameDataRequest {
  seconds?: number;
  beat?: number | readonly number[];
  fromSeconds?: number;
  toSeconds?: number;
  fromBeat?: number | readonly number[];
  toBeat?: number | readonly number[];
  fps?: number; // default 10, clamped to 1..60
  stepSeconds?: number;
  stepBeats?: number | readonly number[];
  maxFrames?: number; // default 60, capped at 240
  visibleOnly?: boolean; // default true
  lineIndices?: readonly number[];
  lineIds?: readonly string[];
  include?: readonly ("lines" | "notes" | "events" | "timing")[]; // default ["lines", "notes", "timing"]
  previewId?: string; // optional uncommitted transaction preview id
}

interface PreviewFrameDataResult {
  chartFingerprint: string;
  viewport: { width: 1350; height: 900 };
  mode: "single" | "range";
  sampling: {
    fromSeconds: number;
    toSeconds: number;
    fps: number | null;
    stepSeconds: number | null;
    stepBeats: number | null;
    maxFrames: number;
    requestedFrames: number;
  };
  truncated: boolean;
  visibleOnly: boolean;
  include: readonly ("lines" | "notes" | "events" | "timing")[];
  frames: readonly {
    seconds: number;
    beat?: readonly [number, number, number];
    beatValue?: number;
    bpm?: number;
    lines?: readonly {
      id: string;
      lineIndex: number;
      name: string;
      parentId: string | null;
      x: number;
      y: number;
      screenX: number; // normalized to 1350x900 stage: 0 left, 0.5 center, 1 right
      screenY: number; // normalized to 1350x900 stage: 0 top, 0.5 center, 1 bottom
      rotation: number;
      alpha: number;
      speed: number;
      scaleX: number;
      scaleY: number;
      color: readonly number[];
      text: string;
      floor: number;
      visible: boolean;
    }[];
    notes?: readonly {
      id: string;
      lineId: string;
      lineIndex: number;
      noteIndex: number;
      type: number;
      above: boolean;
      isFake: boolean;
      startSeconds: number;
      endSeconds: number;
      deltaSeconds: number; // startSeconds - frame.seconds
      positionX: number;
      worldHead: { x: number; y: number };
      worldTail: { x: number; y: number };
      screenHead: { x: number; y: number };
      screenTail: { x: number; y: number };
      alpha: number;
      size: number;
      visible: boolean;
    }[];
    events?: readonly {
      id: string;
      lineId: string;
      lineIndex: number;
      eventLayer: number | "extended";
      eventType: string;
      eventIndex: number;
      startSeconds: number;
      endSeconds: number;
      startTime: readonly [number, number, number];
      endTime: readonly [number, number, number];
      start: number | readonly number[] | string | null;
      end: number | readonly number[] | string | null;
      value: number | readonly number[] | string | null;
      easingType: number;
      easingLeft: number;
      easingRight: number;
    }[];
  }[];
}

// Read-only temporal and geometric hit tests (both profiles).
// `queryAt` allows omitting `eventLayer` even when `include` contains `"event"`
// (queries all base layers `0..3` plus `"extended"`).
redux.hitTest.availability(): Promise<ApiAvailability>;
redux.hitTest.pick(
  request: HitTestRequest,
): Promise<ApiResult<readonly HitTestResult[]>>;
redux.hitTest.queryAt(
  request: HitTestAtRequest,
): Promise<ApiResult<HitTestAtSnapshot>>;
redux.hitTest.geometry(): Promise<ApiResult<HitTestPreviewGeometry>>;

// Transactions (write profile only). `undo` and `redo` are never granted to cells;
// `undoSelf` reverts only AI-authored `code-cell` history entries.
redux.transaction.availability(): Promise<ApiAvailability>;
redux.transaction.preview(
  request: ChartTransactionRequest,
): Promise<ApiResult<ChartTransactionPreviewResult>>;
redux.transaction.apply(
  requestOrPreviewId?: ChartTransactionRequest | string,
  previewId?: string,
): Promise<ApiResult<ChartTransactionResult>>;
redux.transaction.cancel(previewId: string): Promise<ApiResult<boolean>>;
redux.transaction.history(): Promise<ApiResult<TransactionHistoryState>>;
redux.transaction.undoSelf(options?: {
  entryId?: number;
  requestId?: string;
}): Promise<ApiResult<TransactionHistoryResult>>;

// Recipe planning (write profile only). A plan wraps one ChartTransactionRequest
// with optional parameter substitution, is consumed once by apply, and enforces
// the exact same AI feature policy, allowLineDeletion, revision lock, and
// `code-cell` audit origin as `redux.transaction`.
redux.recipe.availability(): Promise<ApiAvailability>;
redux.recipe.plan(request: {
  request: ChartTransactionRequest;
  params?: Readonly<Record<string, string | number | boolean | readonly number[]>>;
  chartFingerprint?: string | null;
  label?: string;
}): Promise<ApiResult<RecipePlanSummary>>;
redux.recipe.apply(planId: string): Promise<ApiResult<RecipeApplyResult>>;
redux.recipe.cancel(planId: string): Promise<ApiResult<boolean>>;

interface RecipePlanSummary {
  planId: string | null;
  status: "planned" | "unchanged" | "rejected";
  affectedObjectIds: readonly ChartObjectId[];
  changedObjectIds: readonly ChartObjectId[];
  issues: readonly TransactionIssue[];
  counts: { lines: number; notes: number; events: number };
}

interface RecipeApplyResult {
  status: "committed" | "unchanged";
  affectedObjectIds: readonly ChartObjectId[];
}

// Read-only playback clock and audio duration (both profiles via `playback.read`).
// `playback.control` (`play`, `pause`, `stop`, `seek`, `seekBeat`, `setRate`) is NOT granted.
redux.playback.availability(): Promise<ApiAvailability>;
redux.playback.state(): Promise<ApiResult<PlaybackState>>;

interface PlaybackState {
  loaded: boolean;
  playing: boolean;
  pending: boolean;
  audioSeconds: number;
  chartSeconds: number;
  beat?: number;
  duration: number;
  rate: number;
  offsetSeconds: number;
  lineIndex: number;
}

// Library reads and optional asset mutations (write profile only).
// `library.write` methods (`create`, `createRaw`, `update`, `remove`, `duplicate`,
// `createRevision`, `removeRevision`) are NOT granted to code cells and fail with `capabilityDenied`.
type RequestOptions = { timeoutMs?: number };

redux.library.availability(): Promise<ApiAvailability>;
redux.library.list(
  query?: {
    search?: string;
    group?: string;
    archived?: boolean | string;
    sort?: "created" | "updated" | "name" | "composer" | "charter";
    direction?: "asc" | "desc";
    limit?: number;
    offset?: number;
  },
  options?: RequestOptions,
): Promise<ApiResult<{ projects: LibraryProjectSummary[]; total: number }>>;
redux.library.scope(id: string): Promise<CodeCellLibraryProjectHandle>;
redux.library.current: Omit<CodeCellLibraryProjectHandle, "id">;

interface CodeCellLibraryProjectHandle {
  readonly id: string;
  get(options?: RequestOptions): Promise<ApiResult<{ project: LibraryProject }>>;
  assets(options?: RequestOptions): Promise<ApiResult<{ assets: LibraryAssetSummary[] }>>;
  asset(name: string, options?: RequestOptions): Promise<ApiResult<Uint8Array>>;
  addAsset(name: string, bytes: Uint8Array, options?: RequestOptions): Promise<ApiResult<{ asset: LibraryAssetSummary; project: LibraryProjectSummary }>>; // requires allowAssetMutation <!-- ai-line:allowAssetMutation -->
  removeAsset(name: string, options?: RequestOptions): Promise<ApiResult<{ removed: boolean; project: LibraryProjectSummary }>>; // requires allowAssetMutation <!-- ai-line:allowAssetMutation -->
  revisions(
    query?: { limit?: number; offset?: number; snapshotToken?: string },
    options?: RequestOptions,
  ): Promise<ApiResult<{ revisions: LibraryRevisionSummary[]; total: number; snapshotToken: string }>>;
  revisionsAll(
    query?: object,
    options?: RequestOptions,
  ): Promise<
    ApiResult<{ revisions: LibraryRevisionSummary[]; total: number; snapshotToken: string }>
  >;
  revision(
    revisionId: string,
    options?: RequestOptions,
  ): Promise<ApiResult<{ revision: LibraryRevision }>>;
}
```

The stable library shapes are:

```ts
interface LibraryAssetSummary {
  name: string;
  hash: string;
  size: number;
}

interface LibraryProjectSummary {
  id: string;
  name: string;
  group: string;
  archived: boolean;
  charter: string;
  composer: string;
  level: string;
  background?: string;
  song?: string;
  noteCount: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
  size: number;
  viewState?: unknown;
  assetFolders?: string[];
}

interface LibraryProject extends LibraryProjectSummary {
  chart: unknown;
}

interface LibraryRevisionSummary {
  id: number;
  projectId: string;
  label: string;
  createdAt: string;
  size: number;
}

interface LibraryRevision extends LibraryRevisionSummary {
  chart: unknown;
}
```

### Quick self-check

Run this before a nontrivial cell when you need to confirm the profile, the open document, and the SDK version. `redux.version` is a synchronous string; the two handle calls are promises.

```js
const [capabilities, state] = await Promise.all([redux.capabilities(), redux.document.state()]);
return {
  version: redux.version,
  capabilities,
  open: state.status === "open",
  name: state.name,
  fingerprint: state.fingerprint,
};
```

### Minimal read-profile cell

This completes without touching any write handle. The result also echoes the same `capabilities` array outside the cell.

```js
// request: { "profile": "read", "source": "..." }
const capabilities = await redux.capabilities();
const state = await redux.document.state();
if (!state.fingerprint) {
  return { capabilities, summary: "no chart is open" };
}
const lines = unwrap(await redux.chart.lines());
return {
  capabilities,
  summary: `${lines.length} lines`,
  name: state.name,
  fingerprint: state.fingerprint,
};
```

`read` cannot access `redux.transaction` at all. Do not probe it with `try/catch`; call `redux.capabilities()` or read the profile table above.

## Reading the chart

`redux.document.state()` returns the document descriptor, including `name`, `path`, `format`, `dirty`, and `fingerprint`. Use the fingerprint when you want a read or a later write to be checked against the exact revision you inspected.

`redux.chart.snapshot()` resolves to a detached chart:

```js
const chart = unwrap(await redux.chart.snapshot());
// chart.META              header fields: name, song, offset, ...
// chart.BPMList           [{ bpm, startTime }]
// chart.judgeLineList     [{ id, Name, notes, eventLayers, extended, ... }]
```

`META` fields use the file format's lower-case names (`name`, `song`, `offset`, `composer`, `charter`, `level`, `background`, `illustration`). Judge-line fields keep their RPE spelling, notably `Name` and `Texture`.

<!-- ai-block:lineBpmFactor -->

`bpmfactor` is a line's Hold hit-effect rate, not a time scale.
<!-- /ai-block:lineBpmFactor -->

<!-- ai-block:lineExtended -->

`zOrder`, `isCover`, and `attachUI` are extended line fields.
<!-- /ai-block:lineExtended -->

`redux.chart.lines()` resolves to an `ApiResult` whose value is the judge lines. `redux.chart.notes()` resolves to refs:

```js
// { id, lineId, lineIndex, index, note }
const notes = unwrap(await redux.chart.notes());
```

`redux.chart.events()` resolves to refs:

```js
// { id, lineId, lineIndex, eventType, layer, index, event }
const events = unwrap(await redux.chart.events());
```

For a large chart, start with `redux.chart.lineSummaries()` (returns lightweight per-line metadata and counts without deep-cloning every note and event) and use `redux.chart.readAll` with filters (`lineId`, `lineIndex`, `fromBeat`, `toBeat`, `eventType`, `layer`, `noteType`) instead of copying the whole chart. In both Extensions and Code Cells, `chart.readAll` automatically paginates across the sandbox bridge so large collections do not exceed the single-message bridge budget:

```js
const notes = unwrap(await redux.chart.readAll("notes"));
return { summary: `${notes.length} notes` };
```

A chart edit during the read returns `stale_read` and no partial array; retry against the new revision. `readAll` accepts `limit` as the internal page size, `chartFingerprint` to pin a revision, and server-side filters (`lineId`, `lineIndex`, `fromBeat`, `toBeat`, `eventType`, `layer`, `noteType`). Prefer `readAll("notes")` and `readAll("events")` over the deprecated `chart.notes()` and `chart.events()` helpers.

When you need explicit page boundaries, `redux.chart.read` returns pages (and accepts the same filter options):

```js
let cursor;
let count = 0;
do {
  const page = unwrap(await redux.chart.read("notes", { cursor, limit: 100 }));
  if (page.status === "stale_read") throw new Error("chart changed; read again");
  if (page.status !== "ok") throw new Error(`chart read: ${page.status}`);
  count += page.items.length;
  cursor = page.nextCursor;
} while (cursor);
return { summary: `${count} notes` };
```

The readable collections are `metadata`, `timing`, `lines`, `notes`, and `events`. `limit` defaults to `50` and is clamped to `100`; a non-positive or non-integer value is `invalid_request` with `reason: "invalid_limit"`. `offset` defaults to `0` and must be a non-negative integer; otherwise the page reports `reason: "invalid_offset"`. Do not send `cursor` and `offset` together: that reports `reason: "conflicting_paging"`. Every successful page echoes the applied `offset` and `limit` and returns `total` and `hasMore`, so any page can be addressed directly and the last page is unambiguous.

A chart cursor pins the fingerprint and generation, so an edit invalidates it. When the result must match an earlier read, pass `chartFingerprint` and treat a `stale_read` result as a request to read the chart again. Ordering is the chart's own order: line order for `lines`, line-then-array order for `notes`, and line-then-layer-then-array order for `events`.

The `cursor` is an opaque token. Only pass back a `nextCursor` you received; never parse, construct, or reuse it across fingerprints. If a cursor is malformed, the page status is `invalid_request` with `reason: "invalid_cursor"`.

`chart.range()` reports the authored note/event/shader content boundary (`startBeat`, `endBeat`, `startSeconds`, `endSeconds`) together with `audioDuration` (loaded audio duration in seconds, or `null` when unavailable). Pair it with `redux.playback.state()` to inspect the current playhead (`chartSeconds`, `beat`, `duration`, `playing`) without modifying playback. `chart.snapshot()` materializes the whole chart in one result and can exceed the bridge limit; prefer `chart.lineSummaries()`, `chart.lineGroups()`, and filtered `chart.readAll(...)` for large charts. `chart.lineGroups()` returns `{ index, name, lineIndices }[]`; prefer its stable `name` when building a later `lineGroups.assign` request. Use `chart.beats.{add, addFraction, subtract}` for exact reduced beat arithmetic without floating-point drift.

`redux.chart.resources()` lists resource names referenced by the chart. Use it before replacing a song, background, line texture, or attached UI. `META.illustration` is the illustrator credit text, not an asset name.

### Chart shapes

The authoritative TypeScript definitions live in the public chart and transaction types. The stable cell-facing shape is:

```ts
type Beat = [number, number, number]; // [whole, numerator, denominator]

interface Chart {
  META: ChartMeta;
  BPMList: BpmEntry[];
  judgeLineGroup?: string[];
  judgeLineList?: JudgeLine[];
  blockAreaList?: unknown[];
  [extra: string]: unknown;
}

interface ChartMeta {
  RPEVersion?: number;
  ReduxVersion?: string;
  id?: string;
  name?: string;
  composer?: string;
  charter?: string;
  illustration?: string;
  level?: string;
  song?: string;
  background?: string;
  offset?: number;
  numOfNotes?: number;
  [extra: string]: unknown;
}

interface BpmEntry {
  bpm: number;
  startTime: Beat;
  [extra: string]: unknown;
}

interface ControlPoint {
  x?: number; // note distance along the line's travel axis
  alpha?: number; // used in alphaControl
  pos?: number; // used in posControl
  size?: number; // used in sizeControl
  skew?: number; // used in skewControl
  y?: number; // used in yControl
  easing?: number; // RPE easing id (1 = linear)
  [extra: string]: unknown;
}

interface JudgeLine {
  id?: string;
  Name?: string;
  Group?: number | string;
  Texture?: string;
  bpmfactor?: number; // <!-- ai-line:lineBpmFactor -->
  father?: number | string | null; // <!-- ai-line:parentLines -->
  rotateWithFather?: boolean; // <!-- ai-line:parentLines -->
  isCover?: number; // <!-- ai-line:lineExtended -->
  zOrder?: number; // <!-- ai-line:lineExtended -->
  anchor?: number[]; // <!-- ai-line:lineAnchor -->
  isGif?: boolean; // <!-- ai-line:lineExtended -->
  attachUI?: string; // <!-- ai-line:lineExtended -->
  eventLayers?: (LineEventLayer | null)[];
  extended?: LineEventLayer; // <!-- ai-line:extendedEvents -->
  notes?: JudgeLineNote[];
  numOfNotes?: number;
  alphaControl?: ControlPoint[];
  posControl?: ControlPoint[];
  sizeControl?: ControlPoint[];
  skewControl?: ControlPoint[];
  yControl?: ControlPoint[];
  [extra: string]: unknown;
}

interface JudgeLineNote {
  id?: string;
  type: number; // 1 tap, 2 hold, 3 flick, 4 drag
  startTime: Beat;
  endTime: Beat;
  positionX?: number;
  above?: number | string | null;
  isFake?: number; // <!-- ai-line:fakeNotes -->
  speed?: number; // <!-- ai-line:noteSpeed -->
  size?: number; // <!-- ai-line:noteSize -->
  yOffset?: number; // <!-- ai-line:noteYOffset -->
  visibleTime?: number; // <!-- ai-line:noteVisibleTime -->
  alpha?: number; // <!-- ai-line:noteAlpha -->
  color?: number[]; // <!-- ai-line:noteColor -->
  hitSound?: string; // <!-- ai-line:noteHitSound -->
  [extra: string]: unknown;
}

interface JudgeLineEvent {
  id?: string;
  startTime: Beat;
  endTime: Beat;
  start: number | number[] | string | null;
  end: number | number[] | string | null;
  easingType?: number;
  easingLeft?: number; // <!-- ai-line:easingRange -->
  easingRight?: number; // <!-- ai-line:easingRange -->
  bezier?: number | boolean; // <!-- ai-line:bezier -->
  bezierPoints?: number[]; // <!-- ai-line:bezier -->
  linkgroup?: number; // <!-- ai-line:linkgroup -->
  font?: string; // <!-- ai-line:extendedEvents -->
  [extra: string]: unknown;
}
```

`paintEvents` values are shader-defined opaque objects. Reuse existing values instead of constructing an unknown paint payload.

## Authoring workflow

1. Call `redux.document.state()` and check that a chart is open. Save the fingerprint for the revision you are about to inspect.
2. Read `chart.readAll("timing")`, `chart.metadata()`, `chart.range()` (including `audioDuration`), `playback.state()`, and `chart.lineSummaries()` to orient quickly without copying the entire chart. Then drill into specific lines or beat ranges with filtered `chart.readAll("notes", ...)` / `chart.readAll("events", ...)`. Reuse existing beat triples when possible.
3. Build a transaction that expresses the change. Prefer one atomic transaction per cell so it appears as one undo entry; when a multi-step flow needs serial commits in the same cell (for example, inserting a line, reading its assigned id, and then writing notes), each successful commit automatically advances that cell's baseline revisions.
4. Preview with `redux.transaction.preview(request)` to inspect `value.diff`, `value.issues`, and optionally inspect the uncommitted plan with `redux.preview.frame({ beat, previewId: preview.previewId })` or `redux.preview.frameData({ beat, previewId: preview.previewId })`, then commit with `redux.transaction.apply(preview.previewId)` (or `apply(request)` directly).
5. Read the changed objects back and summarize the result. If a commit needs to be reverted by the agent, call `redux.transaction.undoSelf()` (reverts only AI `code-cell` entries). If the status is `conflict` or `stale_read`, read the document again and rebuild the request; do not retry the same stale write.

## Beats, tempo, and time

Beats are reduced `[whole, numerator, denominator]` triples, not floats:

- `[3, 1, 2]` is 3.5
- `[4, 0, 1]` is 4
- `[0, 1, 4]` is 0.25

Copy existing triples when possible. For a new position, write the exact fraction; the editor reduces it. Notes and events are always authored in beats, never seconds.

`timing.bpmList` replaces the complete tempo map. It must contain at least one entry, and each entry is `{ "bpm": 180, "startTime": [0, 0, 1] }`. The editor sorts entries by `startTime`. For a constant-tempo chart one entry is enough; the first point normally starts at beat zero. `META.offset` is the audio offset in milliseconds.

<!-- ai-block:lineBpmFactor -->

A line's `bpmfactor` only scales how often its Holds emit hit-effect pulses. Notes, events and shader effects always use the chart's global `BPMList`, so set it to `1` unless that Hold pulse rate should differ.
<!-- /ai-block:lineBpmFactor -->

For a constant tempo, `seconds = beat * 60 / bpm`. If you start from a target audio time, convert it to beats that way and then write the reduced triple. Do not put BPM values in `metadata`; use `timing.bpmList`. Changing the tempo re-times every beat-based note and event but does not move its beat position, so set the tempo and offset before authoring the detailed note placement.

## Notes

A note requires `type`, `startTime`, `endTime`, and `positionX`. Note types are:

- `1` tap
- `2` hold
- `3` flick
- `4` drag

`positionX` spans `-675..675`, where 0 is centre. `above` is `1` above the line and `0` or `2` below. Hold notes use `startTime` and `endTime`; set `endTime` later than `startTime`. Other note types normally keep them equal.

Useful optional fields:

| Field         | Meaning                                                                      |
| ------------- | ---------------------------------------------------------------------------- |
| `isFake`      | `1` keeps the note unjudged. <!-- ai-line:fakeNotes -->                      |
| `speed`       | Note speed factor; `0` makes a static note. <!-- ai-line:noteSpeed -->       |
| `size`        | Note size factor. <!-- ai-line:noteSize -->                                  |
| `yOffset`     | Vertical offset of an active hold head. <!-- ai-line:noteYOffset -->         |
| `visibleTime` | Seconds the note stays visible. <!-- ai-line:noteVisibleTime -->             |
| `alpha`       | Opacity, `0..255`. <!-- ai-line:noteAlpha -->                                |
| `color`       | RGB blend triple, for example `[255, 120, 200]`. <!-- ai-line:noteColor -->  |
| `hitSound`    | Custom hit-sound name; empty uses the default. <!-- ai-line:noteHitSound --> |

Write the fields the chart needs. Omitted optional fields fall back to the editor defaults.

## Events

An event requires `startTime` and `endTime`; insert entries also require `eventType`. Base tracks live in `eventLayers[0]` by default.

<!-- ai-block:eventLayers -->

Values across base layers are summed, so leave `layer` at `0` unless you are intentionally building a multi-layer effect.
<!-- /ai-block:eventLayers -->

<!-- ai-block:extendedEvents -->

Extended tracks use `layer: "extended"`.
<!-- /ai-block:extendedEvents -->

| Track | Value shape | Meaning |
| --- | --- | --- |
| `moveXEvents` | number | Absolute horizontal offset in chart units; positive is right. |
| `moveYEvents` | number | Absolute vertical offset in chart units; positive is up. |
| `rotateEvents` | number | Rotation in degrees. |
| `alphaEvents` | number | Line opacity, `0..255`. |
| `speedEvents` | number | Scroll speed; the default line uses `10`. `0` freezes its notes. |
| `scaleXEvents` | number | Horizontal scale factor. <!-- ai-line:extendedEvents --> |
| `scaleYEvents` | number | Vertical scale factor. <!-- ai-line:extendedEvents --> |
| `colorEvents` | `[r, g, b]` | Line colour, channels `0..255`. <!-- ai-line:extendedEvents --> |
| `textEvents` | string | Text event value; can carry `font`. <!-- ai-line:extendedEvents --> |
| `inclineEvents` | number | Incline angle in degrees. <!-- ai-line:extendedEvents --> |
| `paintEvents` | object | Shader paint payload. <!-- ai-line:extendedEvents --> |
| `gifEvents` | number | GIF frame value stored by the format. <!-- ai-line:extendedEvents --> |

<!-- ai-block:linkgroup -->

Events on the same line can share a non-zero `linkgroup`. The editor uses it to select and edit related events together; leave it at `0` or omit it otherwise.
<!-- /ai-block:linkgroup -->

A track interpolates from the active event's `start` to `end` over its beat range, then holds the final value until the next event. Keep events on one track in time order and avoid overlapping ranges when the intent is a keyframe sequence. `easingType: 1` is linear. Common easing ids are `2` sine-out, `3` sine-in, `4` quadratic-out, `5` quadratic-in, `6` sine-in-out, `7` quadratic-in-out, `8` cubic-out, `9` cubic-in, `16` exponential-out, `17` exponential-in, `20` back-out, `21` back-in, `24` elastic-out, `25` elastic-in, `26` bounce-out, `27` bounce-in, and `29` elastic-in-out.

<!-- ai-block:bezier -->

Set `bezier: true` and `bezierPoints: [x1, y1, x2, y2]` to use a Bézier instead of an easing id.
<!-- /ai-block:bezier -->

<!-- ai-block:easingRange -->

`easingLeft` and `easingRight` select a sub-range of the easing curve, normally `0` and `1`.
<!-- /ai-block:easingRange -->

Line control curves are separate from events. `alphaControl`, `posControl`, `sizeControl`, `skewControl`, and `yControl` are arrays of `ControlPoint` objects (`{ x, alpha | pos | size | skew | y, easing }`). Each point's `x` is the note distance along the travel axis and `easing` is an RPE easing id (`1` for linear); curves sample by note distance from the line rather than by time. Leave them out unless the effect needs them.

## Frame images

`redux.preview.frame(request)` renders the chart at one position and returns an encoded image. Use it when a numeric chart read is not enough and you need to see the stage, judge-line layout, note placement, or a shader result. Pass `previewId` from `redux.transaction.preview(request)` to inspect an uncommitted transaction offscreen before deciding whether to commit it. The renderer uses its own offscreen preview: it does not seek playback, change the live preview, or modify the chart.

Select the frame with exactly one of:

| field     | meaning                                                              |
| --------- | -------------------------------------------------------------------- |
| `seconds` | Chart seconds on the tempo map.                                      |
| `beat`    | A beat number or a reduced `[whole, numerator, denominator]` triple. |

Optional fields:

| field | meaning |
| --- | --- |
| `previewId` | Optional uncommitted preview id returned by `redux.transaction.preview(request)`. Renders the previewed chart state offscreen without committing. Unknown or expired ids fail with an error. |
| `width`, `height` | Pixel output. Defaults to `960 × 540`; naming one edge derives the other at 16:9. Each edge is 16–1920 and the area covers up to 1080p (`2,100,000` pixels on the HTTP route). |
| `format` | `"png"` (default), `"jpeg"`, or `"webp"`. PNG preserves transparency; JPEG and WebP are smaller for visual checks. |
| `quality` | Lossy encoder quality from `0` to `1`; defaults to `0.92`. Ignored for PNG. |

The result carries `seconds`, the reduced `beat` triple, `beatValue`, `width`, `height`, `format`, `mimeType`, `dataUrl`, `byteLength`, and `chartFingerprint`. The `dataUrl` is a standard `data:image/...;base64,...` URL.

```js
const frame = unwrap(await redux.preview.frame({ beat: [32, 0, 1], width: 960, height: 540 }));
return {
  beat: frame.beat,
  seconds: frame.seconds,
  bytes: frame.byteLength,
  image: frame.dataUrl,
};
```

The cell result is capped at 1,000,000 bytes, so a large PNG can fail the whole result. For visual checks prefer a smaller frame such as `640 × 360`, or use `jpeg`/`webp`. When the caller needs a full-size image or a saved file, use the `POST /api/cell/frame` HTTP route instead: it returns the encoded bytes directly and adds `X-Redux-Frame-Seconds`, `X-Redux-Frame-Beat`, `X-Redux-Frame-Width`, `X-Redux-Frame-Height`, `X-Redux-Frame-Format`, and `X-Redux-Chart-Fingerprint` headers.

## Structured frame data

`redux.preview.frameData(request)` evaluates the chart headlessly at a single timestamp or across a sampled range and returns structured judge-line, note, timing, and active-event state without rendering pixels or moving the live preview. Use it when aligning chart geometry with audio/video analysis, verifying note approach trajectories, checking screen coverage, or inspecting an uncommitted `previewId` numerically.

Time selector (supply exactly one mode):

| mode | fields | meaning |
| --- | --- | --- |
| single point | `seconds` or `beat` | Sample one exact timestamp (seconds on the tempo map, or beat number / reduced triple). |
| range | `fromSeconds` + `toSeconds`, or `fromBeat` + `toBeat` | Sample inclusively across a window in chronological order. |

Range sampling and filtering options:

| field | default | meaning |
| --- | --- | --- |
| `fps` | `10` | Frames per second for range sampling (clamped to `1..60`). Mutually exclusive with `stepSeconds` and `stepBeats`. |
| `stepSeconds` | — | Explicit fixed time step in seconds (`> 0`). |
| `stepBeats` | — | Explicit fixed musical step in beats (number or positive beat triple); stays beat-aligned across BPM changes. |
| `maxFrames` | `60` | Maximum frames returned (hard cap `240`). When the window produces more samples, `truncated` is `true` and `sampling.requestedFrames` reports the uncapped count. |
| `visibleOnly` | `true` | Filter `lines` and `notes` to visible objects at each frame. Notes on an `alpha === 0` line still appear when visible; lines with negative `alpha` hide both the line and its notes. |
| `lineIndices`, `lineIds` | all lines | Restrict sampling to specific judge lines (applied conjunctively when both are provided). |
| `include` | `["lines", "notes", "timing"]` | Choose any non-empty subset of `"lines"`, `"notes"`, `"events"`, and `"timing"`. `"events"` emits active events across base layers `0..3` plus `"extended"` with their evaluated `value` at each frame. |
| `previewId` | — | Optional uncommitted preview id returned by `redux.transaction.preview(request)`. Evaluates the previewed chart state without committing. |

Coordinate conventions:

- World coordinates (`x`, `y`, `worldHead`, `worldTail`) use RPE stage space (`-675` to `675` horizontally, `-450` to `450` vertically with `+y` up and `(0, 0)` at center).
- Normalized screen coordinates (`screenX`, `screenY`, `screenHead`, `screenTail`) map the canonical 1350×900 RPE stage onto `[0, 1]` with `(0, 0)` at top-left, `(0.5, 0.5)` at center, and `(1, 1)` at bottom-right; off-stage objects report unclamped values outside `[0, 1]`.
- `deltaSeconds` on every note is `startSeconds - frame.seconds` (positive while approaching judgement, `0` at hit time, negative while an active Hold continues past its head).

```js
const data = unwrap(
  await redux.preview.frameData({
    fromBeat: [16, 0, 1],
    toBeat: [18, 0, 1],
    fps: 10,
    visibleOnly: true,
    include: ["lines", "notes", "events", "timing"],
  }),
);
return {
  fingerprint: data.chartFingerprint,
  count: data.frames.length,
  truncated: data.truncated,
  firstFrame: data.frames[0]
    ? {
        seconds: data.frames[0].seconds,
        bpm: data.frames[0].bpm,
        visibleLines: data.frames[0].lines?.length ?? 0,
        visibleNotes: data.frames[0].notes?.length ?? 0,
        activeEvents: data.frames[0].events?.length ?? 0,
      }
    : null,
};
```

Outside a code cell, the same request shape is accepted by `POST /api/cell/frame-data` and the MCP `preview_frame_data` tool.

## Transactions

`redux.transaction.apply(request)` commits one transaction to the open chart. `redux.transaction.preview(request)` validates it without committing, returns a structured `diff` summary (`TransactionDiffSummary`) and a `previewId`; you can inspect that uncommitted plan visually with `redux.preview.frame({ beat, previewId })` or numerically with `redux.preview.frameData({ beat, previewId })` and then pass `previewId` to `apply(previewId)` when ready to commit. A preview id belongs to the cell that created it; a later cell cannot apply or cancel it.

`redux.transaction.undo` and `redux.transaction.redo` remain withheld (`capabilityDenied`) so AI cells cannot revert human editing history. To roll back an AI-authored commit, call `redux.transaction.undoSelf({ entryId?, requestId? })`, which selectively reverts only history entries stamped with `origin.kind === "code-cell"` and refuses human history entries.

The exact result contracts are:

```ts
interface TransactionIssue {
  code: string; // e.g. ai.feature.restricted, note.insert.note.required
  path?: string; // e.g. notes.insert[0].note.speed
  objectId?: string;
  message?: string;
}

interface TransactionCollectionCounts {
  inserted: number;
  updated: number;
  deleted: number;
}

interface TransactionFieldChange {
  objectId?: string;
  kind:
    | "metadata"
    | "timing"
    | "line"
    | "lineGroup"
    | "note"
    | "event"
    | "shaderEvent"
    | "blockArea"
    | "marker";
  action: "insert" | "update" | "delete";
  lineIndex?: number;
  fields?: readonly string[];
}

interface TransactionDiffSummary {
  lines: TransactionCollectionCounts;
  notes: TransactionCollectionCounts;
  events: TransactionCollectionCounts;
  shaderEvents?: TransactionCollectionCounts;
  blockAreas?: TransactionCollectionCounts;
  markers?: TransactionCollectionCounts;
  metadataFields: readonly string[];
  timingChanged: boolean;
  lineGroupsChanged: boolean;
  affectedLineIndices: readonly number[];
  beatRange: { start: number; end: number } | null;
  changes: readonly TransactionFieldChange[];
}

interface ChartTransactionPreviewResult {
  status: "previewed" | "unchanged" | "rejected" | "unavailable";
  affectedObjectIds: readonly string[];
  issues: readonly TransactionIssue[];
  previewId: string | null; // non-null for previewed and unchanged; null otherwise
  diff?: TransactionDiffSummary; // structured entity/field diff summary when planned
}

interface ChartTransactionResult {
  status: "committed" | "unchanged" | "rejected" | "conflict" | "unavailable";
  beforeFingerprint: string | null;
  afterFingerprint: string | null;
  affectedObjectIds: readonly string[];
  issues: readonly TransactionIssue[];
  history: TransactionHistorySummary | null;
  conflict: {
    code: "chartFingerprint";
    expectedFingerprint: string;
    currentFingerprint: string;
  } | null;
}

interface TransactionHistorySummary {
  label: string;
  beforeFingerprint: string;
  afterFingerprint: string;
  affectedObjectIds: readonly string[];
  issues: readonly TransactionIssue[];
  origin: {
    kind: string;
    clientId?: string;
    requestId?: string;
    undoOf?: string;
  } | null;
}

interface TransactionHistoryState {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
}

interface TransactionHistoryResult {
  changed: boolean;
  beforeFingerprint: string;
  afterFingerprint: string;
  history: TransactionHistoryState;
}
```

A committed cell transaction (or `recipe.apply`) records `origin: { kind: "code-cell", requestId: result.id }`; the runtime stamps it and the cell cannot supply a different origin. `cancel(previewId)` returns `{ ok: true, value: boolean }`; an unknown or other-cell id returns `value: false`. Any preview left unconsumed is cancelled when the cell ends, times out, or is cancelled.

Preview lifecycle:

- `preview(request)` returns `status: "previewed"` with an id and `diff` when the request changes the chart, and `status: "unchanged"` with an id when it does not. `rejected` and `unavailable` return `previewId: null`.
- The editor keeps at most one unused preview per editor session. A newer `preview` replaces the older one; applying the older id then returns `status: "rejected"` with `preview.notFound` (it was still created by this cell, so it is not `ai.preview.unknown`). `cancel` on the replaced id returns `{ ok: true, value: false }`.
- A preview id is valid only inside the cell that created it and only for that run. It is not persisted and cannot be sent from a later cell.
- `preview`, `apply`, `recipe.plan`, and `recipe.apply` compare the document against the cell's current baseline revisions. Each successful commit made by this cell (`transaction.apply`, `recipe.apply`, or `transaction.undoSelf`) advances the cell's baseline automatically, so serial transactions in one cell do not self-reject. After an external edit (user edit, collaboration commit, document switch, or disk change), the baseline is stale: `preview` and `apply` return `rejected` with `stale_read` and do not write.
- `apply(previewId)` consumes the preview exactly once. A second apply of the same id from the same cell returns `rejected` with `ai.preview.unknown` because the cell no longer owns an unconsumed preview. If the chart changed externally before the first apply, the result is `rejected` with `preview.stale` or `stale_read`.
- Use either `apply(request)` or `apply(previewId)`, not both. The implementation treats the first argument as an id when it is a string; a second `previewId` argument has no effect.
- `apply()` with no argument is rejected with `ai.preview.unknown`; it does not apply the most recent preview implicitly.
- `preview` checks the AI field policy (including `allowLineDeletion`) before planning. `apply(previewId)` re-checks the current policy before committing; if a field was disabled since the preview, the preview is cancelled and the result is `rejected` with `ai.feature.restricted`.
- In a read-only document, planning returns `rejected` with `editor.readOnly`. In a collaboration room, if another peer holds a lock on any target line or object, planning rejects up front with `collaboration.locked` instead of committing locally; a collaboration viewer is blocked from committing with `commit.rejected`.

Common issue codes (not exhaustive; new validation codes may be added):

| issue code | meaning |
| --- | --- |
| `ai.feature.restricted` | a field or high-risk action (`lines.delete`) disabled in the user's AI settings; inspect `path` |
| `ai.preview.unknown` | apply used an id this cell does not currently own (another cell, consumed, or never created) |
| `stale_read` | the baseline revision changed externally (user edit, document switch, or disk snapshot), or `expectedGeneration` mismatched; no write occurs |
| `collaboration.locked` | another collaboration room member holds a lock on the targeted chart region |
| `editor.readOnly` | the open document is read-only |
| `preview.notFound` / `preview.stale` | the preview was replaced/cleared, or the chart changed |
| `request.object.required` / `request.unserializable` | the request is not a JSON object |
| `object.id.invalid` / `object.id.duplicate` | an object id is invalid or repeated |
| `object.operation.conflict` | the same object is changed by conflicting operations |
| `line.target.required` / `line.target.mismatch` | a note/event target line is missing or mismatched |
| `line.index.invalid` / `line.id.invalid` | a line index or id is invalid |
| `event.type.required` / `event.type.unsupported` / `event.layer.invalid` | an event type or layer (must be integer `0..3` or `"extended"`) is invalid |
| `timing.*` / `notes.*` / `events.*` / `lines.*` | that section failed shape validation |
| `commit.rejected` / `history.record.missing` | a commit hook rejected the write or history was not recorded |

The request shape is:

```ts
interface ChartTransactionRequest {
  expectedGeneration?: number; // reject with stale_read if chart generation changed
  label?: string;
  metadata?: Partial<ChartMeta> & Record<string, unknown>;
  timing?: { bpmList: readonly BpmEntry[] };
  lines?: {
    insert?: readonly { line: Partial<JudgeLine> & { id?: string } }[];
    update?: readonly { id: string; patch: JudgeLinePatch }[];
    delete?: readonly string[]; // requires allowLineDeletion <!-- ai-line:allowLineDeletion -->
  };
  lineGroups?: {
    create?: readonly { name: string }[];
    assign?: readonly {
      group: number | string;
      lineIds?: readonly string[];
      lineIndices?: readonly number[];
    }[];
  };
  notes?: {
    insert?: readonly {
      lineId?: string;
      lineIndex?: number;
      note: Partial<JudgeLineNote> &
        Pick<JudgeLineNote, "type" | "startTime" | "endTime" | "positionX">;
    }[];
    update?: readonly { id: string; patch: Partial<JudgeLineNote> & Record<string, unknown> }[];
    delete?: readonly string[];
  };
  events?: {
    insert?: readonly {
      lineId?: string;
      lineIndex?: number;
      eventType: string;
      layer?: number | "extended"; // base layers are 0..3; extended tracks use "extended"
      event: Partial<JudgeLineEvent> & Pick<JudgeLineEvent, "startTime" | "endTime">;
    }[];
    update?: readonly { id: string; patch: Partial<JudgeLineEvent> & Record<string, unknown> }[];
    delete?: readonly string[];
  };
  shaderEvents?: {
    insert?: readonly Record<string, unknown>[];
    update?: readonly { id: string; patch: Record<string, unknown> }[];
    delete?: readonly string[];
  };
  effects?: {
    insert?: readonly Record<string, unknown>[];
    update?: readonly { id: string; patch: Record<string, unknown> }[];
    delete?: readonly string[];
  };
  blockAreas?: {
    insert?: readonly Record<string, unknown>[];
    update?: readonly { id?: string; index?: number; patch: Record<string, unknown> }[];
    delete?: readonly (string | number)[];
  };
  markers?: {
    insert?: readonly { beat: number; name: string; color?: string; id?: string }[];
    update?: readonly { id: string; patch: { beat?: number; name?: string; color?: string } }[];
    delete?: readonly string[];
  };
  curveNotes?: readonly {
    lineId?: string;
    lineIndex?: number;
    startTime: Beat;
    endTime: Beat;
    startX: number;
    endX: number;
    type?: number;
    division?: number;
    density?: number;
    easingType?: number;
    above?: number;
    isFake?: number; // <!-- ai-line:fakeNotes -->
    speed?: number; // <!-- ai-line:noteSpeed -->
    size?: number; // <!-- ai-line:noteSize -->
    yOffset?: number; // <!-- ai-line:noteYOffset -->
    visibleTime?: number; // <!-- ai-line:noteVisibleTime -->
    alpha?: number; // <!-- ai-line:noteAlpha -->
    color?: number[]; // <!-- ai-line:noteColor -->
    hitSound?: string; // <!-- ai-line:noteHitSound -->
  }[];
  workspaceShaders?: {
    register?: readonly Record<string, unknown>[];
    enable?: readonly string[];
    disable?: readonly string[];
    unregister?: readonly string[];
  };
}

type JudgeLinePatch = Partial<
  Pick<
    JudgeLine,
    | "Name"
    | "Group"
    | "Texture"
    | "bpmfactor" // <!-- ai-line:lineBpmFactor -->
    | "father" // <!-- ai-line:parentLines -->
    | "rotateWithFather" // <!-- ai-line:parentLines -->
    | "isCover" // <!-- ai-line:lineExtended -->
    | "zOrder" // <!-- ai-line:lineExtended -->
    | "anchor" // <!-- ai-line:lineAnchor -->
    | "isGif" // <!-- ai-line:lineExtended -->
    | "attachUI" // <!-- ai-line:lineExtended -->
    | "alphaControl"
    | "posControl"
    | "sizeControl"
    | "skewControl"
    | "yControl"
  >
> & {
  parentId?: string | null; // <!-- ai-line:parentLines -->
} & Record<string, unknown>;
```

```json
{
  "label": "write the opening section",
  "timing": {
    "bpmList": [{ "bpm": 180, "startTime": [0, 0, 1] }]
  },
  "metadata": {
    "name": "Opening",
    "charter": "AI",
    "offset": 0
  },
  "lines": {
    "insert": [{ "line": { "Name": "Main" } }],
    "update": [{ "id": "<line-id>", "patch": { "Name": "Main line" } }]
  },
  "notes": {
    "insert": [
      {
        "lineIndex": 1,
        "note": {
          "type": 1,
          "startTime": [0, 1, 1],
          "endTime": [0, 1, 1],
          "positionX": 0,
          "above": 1
        }
      }
    ],
    "update": [{ "id": "<note-id>", "patch": { "positionX": 100 } }],
    "delete": ["<note-id>"]
  },
  "events": {
    "insert": [
      {
        "lineId": "<line-id>",
        "eventType": "moveXEvents",
        "layer": 0,
        "event": {
          "startTime": [0, 0, 1],
          "endTime": [0, 2, 1],
          "start": 0,
          "end": 200,
          "easingType": 1
        }
      }
    ],
    "update": [{ "id": "<event-id>", "patch": { "end": 300 } }],
    "delete": ["<event-id>"]
  }
}
```

Read, preview, then apply one plan. `preview` is the cell-side validation step; it returns `issues` without writing when the plan is invalid.

```js
const state = await redux.document.state();
if (!state.fingerprint) return { summary: "open a chart first" };
const lines = unwrap(await redux.chart.lines());
const line = lines[0];
if (!line?.id) return { summary: "no judge line" };

const preview = unwrap(
  await redux.transaction.preview({
    label: "preview then apply",
    notes: {
      insert: [
        {
          lineId: line.id,
          note: {
            type: 1,
            startTime: [0, 0, 1],
            endTime: [0, 0, 1],
            positionX: 0,
            above: 1,
          },
        },
      ],
    },
  }),
);
if (preview.status === "rejected" || preview.status === "unavailable" || !preview.previewId) {
  return { summary: preview.status, issues: preview.issues };
}
const applied = unwrap(await redux.transaction.apply(preview.previewId));
return { summary: applied.status, status: applied.status, issues: applied.issues };
```

Preview a metadata-only plan:

```js
const preview = unwrap(
  await redux.transaction.preview({
    label: "rename chart",
    metadata: { name: input?.name ?? "Untitled" },
  }),
);
if (preview.status !== "previewed" || !preview.previewId) {
  return { summary: preview.status, issues: preview.issues };
}
const applied = unwrap(await redux.transaction.apply(preview.previewId));
return { summary: applied.status, issues: applied.issues };
```

Cancel a preview you do not want to commit:

```js
const preview = unwrap(await redux.transaction.preview(request));
if (preview.previewId) {
  const cancelled = unwrap(await redux.transaction.cancel(preview.previewId));
  return { summary: cancelled ? "cancelled" : "not found" };
}
return { summary: preview.status, issues: preview.issues };
```

Rules:

- Every section is optional; omitted sections leave the chart unchanged.
- `metadata` is a partial `META` patch. It accepts `name`, `composer`, `charter`, `illustration`, `level`, `song`, `background`, `offset`, `RPEVersion`, `ReduxVersion`, and extra format fields. Do not use `BPMList` here; use `timing`.
- `timing.bpmList` replaces the whole tempo map. It must be non-empty; entries are sorted by `startTime` on apply.
- `lines.insert` appends a judge line. `line` accepts the same editable fields as `lines.update`; the editor assigns the id and a default event layer. The new line's index is the previous line count plus its position in `insert`, so later notes/events in the same transaction can target it with `lineIndex`.
  <!-- ai-block:allowLineDeletion -->
  `lines.delete` removes lines by id (requires the independent `allowLineDeletion` setting in Settings; otherwise rejected with `ai.feature.restricted` at `lines.delete`). Line-owned notes and events go with deleted lines, child lines are re-parented to the root, shader line references are remapped, and at least one line must remain. Deletion runs before inserts and updates, so later `lineIndex` targets use the post-delete order.
  <!-- /ai-block:allowLineDeletion -->
  Line patches accept `Name`, `Group`, `Texture`, and the `alphaControl`, `posControl`, `sizeControl`, `skewControl`, and `yControl` point arrays.
- `lineGroups.create` appends named judge-line folders. `lineGroups.assign` switches lines to a folder by name or index, using `lineIndices` and/or `lineIds`. Creation happens before assignment, so a single transaction can create a folder and move lines into it. Names are trimmed and commas/parentheses are removed so the result can be used as a line-selection token; assigning one line twice in the same request is rejected as ambiguous.
  <!-- ai-block:lineBpmFactor -->
  Add `bpmfactor` to change how often a line's Holds emit hit-effect pulses; it does not move notes or events.
  <!-- /ai-block:lineBpmFactor -->
  <!-- ai-block:parentLines -->
  Add `father` / `parentId` and `rotateWithFather` for a parent-child relation. Prefer `parentId` over the format's numeric `father`; do not send both.
  <!-- /ai-block:parentLines -->
  <!-- ai-block:lineExtended -->
  Add `zOrder`, `isCover`, `isGif`, or `attachUI` for extended line rendering.
  <!-- /ai-block:lineExtended -->
  <!-- ai-block:lineAnchor -->
  Add `anchor` as an `[x, y]` pair for a custom line pivot.
  <!-- /ai-block:lineAnchor -->
  `id`, `notes`, `eventLayers`, `extended`, and `numOfNotes` are structural and cannot be patched.
- `notes.insert` targets an existing line with `lineId` or `lineIndex`. Omit `id` to let the editor assign one. `notes.update` and `notes.delete` address existing notes by id; a note's id is immutable.
- `events.insert` targets an existing line with `lineId` or `lineIndex`. `eventType` is one of `moveXEvents`, `moveYEvents`, `rotateEvents`, `alphaEvents`, or `speedEvents`.
  <!-- ai-block:extendedEvents -->
  The extended tracks are `scaleXEvents`, `scaleYEvents`, `colorEvents`, `paintEvents`, `textEvents`, `inclineEvents`, and `gifEvents`.
  <!-- /ai-block:extendedEvents -->
  Base tracks default to `layer: 0`.
  <!-- ai-block:eventLayers -->
  Base layers are `0..3` (`MAX_BASE_EVENT_LAYERS = 4`); set `layer` to `1`, `2`, or `3` to author another base layer. Any integer outside `0..3` is rejected with `event.layer.invalid`.
  <!-- /ai-block:eventLayers -->
  <!-- ai-block:extendedEvents -->
  Extended tracks use `layer: "extended"`.
  <!-- /ai-block:extendedEvents -->
  `events.update` and `events.delete` address existing events by id; the id, owning line, `eventType`, and layer are immutable on an update.
- Advanced chart collections are also writable through `ChartTransactionRequest`:
  - `shaderEvents` and `effects` insert, update, or delete root-level chart shader events and effects.
  - `blockAreas` inserts, updates, or deletes noise block areas (`chart.blockAreaList`).
  - `markers` inserts, updates, or deletes timeline markers (`{ id?, beat, name, color? }` in `chart.markers`).
  - `curveNotes` generates and inserts curved note runs on a target line (`lineId` or `lineIndex`, `startTime`, `endTime`, `startX`, `endX`, optional `type`, `division`, `density`, `easingType`, plus gated optional note fields checked by the AI editing policy).
  - `workspaceShaders` registers, enables, disables, or unregisters workspace shader passes.
- `expectedGeneration` pins the chart generation inside the request itself and rejects with `stale_read` if the chart changed.
- A transaction request is a patch, not a replacement. Every operation is applied to a copy of the current chart; unknown fields are preserved, and unknown top-level sections are ignored. A request containing only unknown keys can report `unchanged`; always inspect `status` and `issues`.
- `numOfNotes` is derived from the note list and excludes Holds (type `2`), so it is not the length of the notes array. Do not try to patch it.
- `redux.transaction.preview(request)` validates without committing and returns `diff` + `previewId`. `redux.transaction.apply(request)` commits; `apply(previewId)` commits a previewed plan. Both return `{ ok, value }`; check `value.status` and `value.issues`. `value.status` is `committed`, `unchanged`, `rejected`, `conflict`, or `unavailable`. A committed result also has `value.history` with the cell audit origin; the runtime owns that field.
- A `conflict` means the chart changed after the request was planned. Read the document again and rebuild the request. A `rejected` result is not a conflict; inspect `issues` and correct the request.

## Worked example: write a short opening section

This assumes a chart is already open. It reads the existing line count first (so it never overwrites an existing line on multi-line charts), replaces the tempo map, sets the header, appends a new line, and puts four taps and a moving event on that newly appended line.

```js
const state = await redux.document.state();
if (!state.fingerprint) return { summary: "open a chart first" };
const existingLines = unwrap(await redux.chart.lines());
const newLineIndex = existingLines.length;

const result = unwrap(
  await redux.transaction.apply({
    label: "write the opening section",
    timing: { bpmList: [{ bpm: 180, startTime: [0, 0, 1] }] },
    metadata: { name: "Opening", charter: "AI", offset: 0 },
    lines: { insert: [{ line: { Name: "Main" } }] },
    notes: {
      insert: [
        {
          lineIndex: newLineIndex,
          note: { type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1], positionX: -300, above: 1 },
        },
        {
          lineIndex: newLineIndex,
          note: { type: 1, startTime: [0, 1, 2], endTime: [0, 1, 2], positionX: -100, above: 1 },
        },
        {
          lineIndex: newLineIndex,
          note: { type: 1, startTime: [0, 1, 1], endTime: [0, 1, 1], positionX: 100, above: 1 },
        },
        {
          lineIndex: newLineIndex,
          note: { type: 1, startTime: [0, 3, 2], endTime: [0, 3, 2], positionX: 300, above: 1 },
        },
      ],
    },
    events: {
      insert: [
        {
          lineIndex: newLineIndex,
          eventType: "moveXEvents",
          layer: 0,
          event: { startTime: [2, 0, 1], endTime: [4, 0, 1], start: -200, end: 200, easingType: 6 },
        },
      ],
    },
  }),
);
return { summary: result.status, status: result.status, issues: result.issues };
```

`newLineIndex` equals `existingLines.length` because `lines.insert` appends after the current lines (or after any `lines.delete` in the same request). You can also split line creation and follow-up edits across serial `transaction.apply` calls in the same cell: after the first commit succeeds, the cell's baseline revisions advance automatically so you can read the new line's assigned `id` and submit the next transaction.

## Worked example: add notes from input

Pass the note list as `args`; the cell keeps the request small:

```js
const state = await redux.document.state();
if (!state.fingerprint) return { summary: "open a chart first" };
const lines = unwrap(await redux.chart.lines());
const line = lines[input?.lineIndex ?? 0];
if (!line?.id) return { summary: "line not found" };

const notes = (input?.notes ?? []).map((note) => ({
  lineId: line.id,
  note: {
    type: note.type ?? 1,
    startTime: note.startTime,
    endTime: note.endTime ?? note.startTime,
    positionX: note.positionX ?? 0,
    above: note.above ?? 1,
  },
}));
const result = unwrap(
  await redux.transaction.apply({ label: "add notes", notes: { insert: notes } }),
);
return { summary: result.status, status: result.status, issues: result.issues };
```

Run it with:

```json
{
  "source": "...",
  "args": {
    "lineIndex": 0,
    "notes": [
      { "startTime": [0, 0, 1], "positionX": -200 },
      { "startTime": [0, 1, 2], "positionX": 200 }
    ]
  }
}
```

## Assets

Asset bytes live in the local library, not in the chart transaction. In the `write` profile, `redux.library.current` and `await redux.library.scope(id)` both expose bridged `LibraryProjectHandle` read methods (`get`, `assets`, `asset`, `revisions`, `revisionsAll`, `revision`). Binary asset payloads (`Uint8Array`) are chunked across the sandbox bridge so assets larger than 2 MB transfer without hitting the ordinary array-length cap.

<!-- ai-block:allowAssetMutation -->

Adding or removing assets (`addAsset` / `removeAsset`) requires `assets.write`, which is only granted when the user enables **Allow AI asset mutation** (`allowAssetMutation`) in Settings. Without that switch, both methods fail with `capabilityDenied`.

```js
const listed = unwrap(await redux.library.list({ search: input?.project ?? "" }));
const project = listed.projects[0];
if (!project) return { summary: "project not found" };
const bytes = new TextEncoder().encode(input?.text ?? "");
const projectHandle = await redux.library.scope(project.id);
const added = unwrap(await projectHandle.addAsset("notes.txt", bytes));
const removed = unwrap(await projectHandle.removeAsset("old.png"));
return { summary: "assets updated", added: added.asset.name, removed };
```

`addAsset` and `removeAsset` commit the project's stored library copy and synchronize with the active session. Ask the user to save open editor changes before using them, and update metadata or line texture references with a transaction when an asset is renamed or removed. To attach a song, background, or line texture, upload the asset and then patch `metadata.song`, `metadata.background`, or the line's `Texture` to the exact asset name. Patch `metadata.illustration` only to change the illustrator credit. Project creation, update, and deletion (`library.write`) are not available to cells.
<!-- /ai-block:allowAssetMutation -->

## Limits and errors

### Limits

| item | exact value | notes |
| --- | --- | --- |
| source | 100,000 UTF-8 bytes | empty or non-string returns `invalid_request`; the HTTP body limit is 4 MiB |
| result | 1,000,000 bytes/chars | see the serialization rules below |
| logs | 200 entries, 64 KiB total, 4,096 chars each | exceeding any cap sets `truncated: true` |
| timeout | 10,000 ms default, 1,000 min, 20,000 max | at the deadline the iframe terminates the worker; host guard is +1 s, max 20 s |
| concurrency | 1 active cell | a concurrent request returns `busy` and is not queued |
| preview | owned by the creating cell | leftover previews are cancelled when the cell ends |
| iframe + worker | new per run | global state is not reused; timeout terminates the worker |
| network / child frames | blocked by CSP | `connect-src 'none'`, `child-src 'none'`, `frame-src 'none'` |
| nested workers | blocked inside the cell worker | `Worker`, `SharedWorker`, `importScripts`, and `postMessage` throw |
| persistence | none | results and logs live only in memory |

### Result serialization

- `BigInt` becomes a string with an `n` suffix (`1n` becomes `"1n"`); `Uint8Array` becomes a number array; functions and symbols are dropped by the replacer (object keys disappear, array entries become `null` per `JSON.stringify`).
- If `JSON.stringify` returns `undefined`, `value` is `null` and `truncated: false`.
- If the worker serialization exceeds 1,000,000 characters, `value` is `null` and `truncated: true`. The host also checks UTF-8 bytes and returns `error.code: "runtime"` if the encoded value still exceeds 1,000,000 bytes.
- Logs stop at 200 entries or 64 KiB; a single entry longer than 4,096 chars is cut and suffixed with `…`.

### Cell error codes

| `error.code` | when | message example |
| --- | --- | --- |
| `disabled` | code execution is off, or the Code Cell host is absent | `Code execution is disabled` |
| `busy` | another cell is running; not queued | `A code cell is already running` |
| `stale_read` | an `expected` field no longer matches the start revision, or an external edit moved the baseline before preview/apply/recipe | `Code cell base revision is stale: chartFingerprint` |
| `invalid_request` | source empty/whitespace/non-string or over 100,000 UTF-8 bytes; unknown profile; invalid args/timeout at the adapter | `Unknown code cell profile: admin` |
| `timeout` | execution budget exceeded; the worker is terminated | `Code cell execution timed out after 10000 ms` |
| `cancelled` | user cancel or sandbox disposal | `Code cell was cancelled` / `Code cell sandbox was disposed` |
| `syntax` | module parse failure | `Unexpected token ...` |
| `exception` | cell code threw | the thrown message |
| `capabilityDenied` | handle or method outside the profile | `Extension capability is not granted: chart.write (transaction.undo)` |
| `runtime` | no mounted document, no sandbox factory, bridge result channel missing, or the host UTF-8 result check failed | `Code cell sandbox is unavailable` |

`error.name` is the name carried by the thrown error. Syntax, timeout, and abort paths keep `SyntaxError`, `TimeoutError`, and `AbortError`; a normal cell exception keeps its own name. A capability denial raised on the host is an `ExtensionCapabilityError`, but after crossing the bridge the cell result usually reports `name: "Error"`. Branch on `error.code`, not `error.name`. `error.line` and `error.column` are adjusted to the submitted source, and `error.stack` names the source as `redux-cell.js`. `id` is present once the cell reached the sandbox and returned an outcome, including code errors and timeouts; preflight failures may omit it.

`capabilityDenied` means the cell called a handle outside its profile. Do not retry it; inspect `redux.capabilities()` or the profile table. `stale_read` means the document changed after your pin; re-read and rebuild. `disabled` means the user has not enabled code cells; do not retry until they do. `timeout` and `cancelled` dispose that sandbox; a timed-out worker is terminated, so it cannot keep running in the background. Wait for the result before submitting another cell. Never retry in a loop against `busy`.

A cell can return its own failure value instead of letting the run fail:

```js
try {
  const result = unwrap(await redux.transaction.apply(request));
  return { ok: true, status: result.status, issues: result.issues };
} catch (error) {
  return {
    ok: false,
    message: error instanceof Error ? error.message : String(error),
    code: error && typeof error === "object" && "code" in error ? error.code : "exception",
  };
}
```

### Format-defined or opaque behavior

- `chart.read` cursors are opaque. Only pass back a `nextCursor`; never parse, construct, or reuse it across fingerprints. Re-read `chart.state()` for a new cursor.
- `paintEvents` and unknown extension fields are defined by the chart format. This guide guarantees they are preserved, not that an unknown paint payload is constructible. Reuse an existing value or ask the user to edit it in the application. Root-level `shaderEvents`, `effects`, `blockAreas`, `markers`, `curveNotes`, and `workspaceShaders` can be authored through `ChartTransactionRequest`.
- Transaction `issues[].code` is an open set. Inspect `status`, `issues[].path`, and `issues[].message`; do not enumerate a fixed list.
- Full chart and library objects can gain fields. The stable fields and TypeScript types are defined in this guide and the public SDK declarations.
- `redux.capabilities()` and `result.capabilities` are the only dynamic capability source. Do not test permissions by calling write methods.
- Only one unused preview exists per editor session. A second `preview` replaces the first; applying the replaced id returns `preview.notFound` rather than `ai.preview.unknown`. Keep one preview at a time or apply the request directly.
- `apply()` with no argument is rejected with `ai.preview.unknown`; it never applies the most recent preview implicitly.
- `preview` can return `status: "unchanged"` with a non-null `previewId`. `previewId` being non-null does not guarantee a write; inspect `status`.
- A capability denial usually carries `name: "Error"` after the bridge. Only `error.code` is stable; do not branch on the name.
- A collaboration viewer can plan a preview but its commit is rejected with `commit.rejected`, not `editor.readOnly`. Check the room role before treating a successful preview as permission to apply.
- A timeout returns the logs streamed before termination and `truncated: true`; the returned value is unavailable. A log produced after termination begins may be lost. Put anything you must keep in the returned value, or finish before the budget.

## Authoring checklist

- A chart is open; `redux.document.state()` has a non-null `fingerprint`.
- BPM is set through `timing.bpmList`, not `metadata`.
- Metadata keys are lower-case; line fields use `Name` and `Texture`.

<!-- ai-block:lineBpmFactor -->

- A line's `bpmfactor` only scales its Hold hit-effect pulse rate; all timing uses the global BPM list.

<!-- /ai-block:lineBpmFactor -->

- Every note has `type`, `startTime`, `endTime`, and `positionX`; holds have a later `endTime`.
- Every event has `startTime`, `endTime`, `start`, and `end`; value shapes match the track.
- Inserts omit `id`; updates and deletes use ids read from the chart.
- A new line inserted earlier in the same transaction is targeted by `lineIndex` equal to the old line count plus its insert position.
- Inspect `status`, `issues`, and the changed objects before reporting success.
