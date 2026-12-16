# RPE Redux MCP guide

RPE Redux exposes a local Model Context Protocol server for reading and editing the chart that is open in the desktop editor. Tools operate on the live editor session directly; they never open, save, close, or delete documents. The file on disk changes only after the user saves the document.

## Connection

- Streamable HTTP: `http://127.0.0.1:47822/mcp` by default. The port and URL are shown in **Settings → General → AI-assisted development → AI access details**.
- Stdio-only clients can launch the sidecar with `redux-service --mcp-stdio`. It discovers the running service through `runtime-endpoints.json`.
- The server answers JSON-RPC 2.0 over MCP `2025-03-26`. It supports `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/templates/list`, and `resources/read`.
- Loopback peers only. Browser pages with a foreign `Origin` header are rejected.
- Enable **Settings → General → AI-assisted development → Allow MCP access**. `redux_guide` is readable without consent; every other tool returns `disabled` until the switch is on.

## Start here

1. Call `redux_status` to confirm the service and see connected windows with the active instance ID. Every tool accepts an optional `instanceId` argument.
2. Call `redux_guide` with no arguments for this document, or with `{ "section": "index" }` for the heading list, followed by a single section slug. Optional tool groups are hidden from `tools/list` by default; call `redux_tools` with `action: "list"` only when you need preview/media, chart inspection, Extension scripts, or Workbench scripts, then enable one with `action: "enable"` and `group`.
3. Call `redux_document_state` for the active document's identity and its `revisions`: `{ chartFingerprint, diskSnapshot, generation }`. Call `redux_editor_context` for the user's current selection (active line, selected note/event ids, focus), playback position (beat, chart seconds, playing, rate, active line index), visible viewport beat range, recent undo/redo edits, and last edit beat range.
4. Call `redux_chart_summary` for a compact overview of the chart, then use targeted `redux_chart_read` calls. Line summaries include both `startBeat`/`endBeat` and `startSeconds`/`endSeconds`; use beat bounds with beat filters. `notes` and `events` accept `lineId`/`lineIndex` or `lineIds`/`lineIndices`, `fromBeat`/`toBeat` (number or beat triple) or `fromSeconds`/`toSeconds`, `eventType`, `layer`, and `noteType` filters. Filtered notes/events are sorted by authored beat.
5. For multi-step or risky edits, call `redux_chart_validate` with the same `request`. Then call `redux_chart_propose` with the transaction `request` and the current `expectedChartFingerprint`. The editor shows the pending proposal with Accept and Reject controls in the top-right progress bar and in the AI sessions inspector. The inspector groups requests and AI history operations into one folder per `clientId` session. If the user accepts, call `redux_proposal_accept` with the `proposalId`; if they accept only some top-level transaction sections, pass those section names as `sections`; if they reject, call `redux_proposal_reject`.
6. `redux_chart_apply` applies a transaction immediately and skips the review bar; use it only when the user explicitly asks for unreviewed immediate application. Inspect `status`, `affectedObjectIds`, and `issues`, then re-read and summarize. Use `redux_undo_ai` with `requestId`, `clientId`, or `entryId` to roll back AI-authored history entries without touching human edits.

A stale fingerprint or generation is rejected as `conflict` or `stale_read`. The chart may have changed: re-read it, rebuild the request, and retry. Never blindly replay a request after a conflict.

## Tools

### Service and discovery

- `redux_status` — service ports, MCP URL, and connected editor count.
- `redux_guide` — this reference. Arguments: `section` (optional heading slug or `index`/`toc`) and `instanceId` (optional).
- `redux_tools` — manage optional tool groups for this session. Arguments: `action` (`list`, `enable`, or `disable`) and the `group` to enable/disable. Core chart tools are always listed; optional groups are described below.
- `redux_document_state` — identity, lifecycle, dirty state, format, and `revisions`. Arguments: `instanceId` (optional).
- `redux_editor_context` — **read-only** user context. Returns `selection` (`lineIndex`, `eventLayer`, `focus`, `notes`, `events`), `playback` (`loaded`, `playing`, `pending`, `beat`, `chartSeconds`, `audioSeconds`, `duration`, `rate`, `offsetSeconds`, `lineIndex`), `viewport` (`startBeat`, `endBeat`), and `history` (`canUndo`, `canRedo`, `undoLabel`, `redoLabel`, `undoEntries`, `redoEntries`, `lastEditBeatRange`). Recent entries carry id, label, timestamp, affected count, optional origin, and optional `beatRange`; up to five newest entries are returned per stack. After an undo, `redoLabel` names the action that was just undone. Use it before resolving "here", "the selected notes", or "at the playhead". It never selects, seeks, undoes, redoes, or edits anything.
- `redux_chart_summary` — a compact overview without cloning the full document: `metadata`, `range` (start/end beat and seconds), `lineGroups`, `lineSummaries` (id, index, name, group, parent, note/event/speed counts, start/end beat and seconds, shader/noise flags), `resources`, and `revisions`.
- `redux_chart_read` — one page of chart data. Arguments: `collection` (`metadata`, `timing`, `lines`, `notes`, or `events`), optional `limit` (default 50, maximum 100), optional `cursor` from the previous page's `nextCursor`, optional `chartFingerprint`, and optional `instanceId`. `lines` returns judge lines with their current notes and event layers; `timing` returns the complete `BPMList`; `notes` and `events` return paged items with the owning line and index. Optional filters: `lineId` or `lineIndex`, `lineIds` or `lineIndices` for multiple lines, `fromBeat`/`toBeat` (number or beat triple), `fromSeconds`/`toSeconds` (converted to beats; do not combine with beat bounds), `eventType`, `layer` (base layer index or `"extended"`), and `noteType` (`1` tap, `2` hold, `3` flick, `4` drag). Filtered notes and events are sorted by authored beat. For example: `{ "collection": "notes", "lineIds": ["line-a", "line-b"], "fromBeat": [64, 0, 1], "toBeat": [80, 0, 1], "limit": 100 }`.

### Charts and transactions

- `redux_chart_validate` — dry-run a transaction. Arguments: `request` and optional `expected` revision pins (`chartFingerprint`, `diskSnapshot`, `generation`). Returns `status` (`previewed`, `unchanged`, `rejected`, or `unavailable`), `affectedObjectIds`, and `issues`. Read the full request schema from `redux://schema/transaction`.
- `redux_chart_propose` — validate and retain one reviewable transaction proposal without changing the chart. Arguments: `request`, required `expectedChartFingerprint`, optional `label`, optional audit `origin`, and optional `instanceId`. Returns `proposalId`, `status`, `affectedObjectIds`, `issues`, and a structured `diff`. The editor shows the pending proposal inside the top-right transport progress bar with an AI badge, Accept/Reject controls, and pale-yellow timeline bands over its affected beats; the live human-authored chart stays unchanged until acceptance.
- `redux_chart_transform` — build a reviewable proposal for a high-level chart operation without committing it. Arguments: `action` (`mirror`, `quantize`, `shift`, or `repeat`), required `expectedChartFingerprint`, required `fromBeat`/`toBeat`, optional `grid` (quantize), `deltaBeat` (shift/repeat), `count` (repeat, 1–64), `lineIndices`, `label`, `origin`, and `instanceId`. Mirror reflects note `positionX` around 0; quantize snaps note/event times; shift moves note/event times; repeat inserts shifted copies. The generated transaction goes through the same validation, AI policy, preview, progress bar, AI sessions panel, and partial acceptance flow as `redux_chart_propose`.
- `redux_proposal_accept` — commit the pending proposal after user acceptance. Arguments: `proposalId`, optional `expectedChartFingerprint` recheck, optional `sections` subset of top-level sections to accept partially (`metadata`, `timing`, `lines`, `lineGroups`, `notes`, `events`, `shaderEvents`, `effects`, `blockAreas`, `markers`, `curveNotes`, `workspaceShaders`), optional `origin`, and optional `instanceId`. Commits atomically through the MCP history origin and does not save the file.
- `redux_proposal_reject` — discard the pending proposal without changing the chart. Arguments: `proposalId` and optional `instanceId`.
- `redux_chart_apply` — commit one atomic transaction. Arguments: `request`, required `expectedChartFingerprint`, optional `origin` (`{ clientId, requestId }`) for the audit history, and optional `instanceId`. Returns the committed result (or `unchanged`), the new revisions, and the affected objects. It does not save the file.
- `redux_undo_ai` — undo AI/MCP-authored history entries without touching human edits. Arguments: optional `entryId`, `requestId` (one AI transaction), or `clientId` (newest AI edit from that client/session); omit all to undo the newest AI edit. Returns `changed`, `status`, `entryId`, and current history revisions.

A transaction `request` is an object with optional sections:

- `metadata` — partial `META` fields to patch. Unknown format fields are kept.
- `timing.bpmList` — the complete replacement tempo map, in beats.
- `lines.insert` / `lines.update` — append a judge line or patch editable line fields by `id`. Editable fields include `Name`, `Texture`, `posControl`, `sizeControl`, `rotateControl`, `alphaControl`, `skewControl`, `yControl`, `anchor`, `bpmfactor`, `isCover`, `isGif`, `zOrder`, `Group`, and `father`.
- `notes.insert` / `notes.update` / `notes.delete` — insert a note on a line (`lineId` or `lineIndex` plus `note`), patch a note by `id`, or delete ids.
- `events.insert` / `events.update` / `events.delete` — insert an event (`eventType`, optional `layer`, `lineId` or `lineIndex`, plus `event`), patch an event by `id`, or delete ids.
- `label` — optional undo-history label.

Times and positions are reduced rational beat triples `[whole, numerator, denominator]`, for example `[3, 1, 2]` for 3.5 beats. Seconds are never used for chart edits. Note `type` is `1` tap, `2` hold, `3` flick, or `4` drag. `positionX` uses chart units from `-675` (left) to `675` (right). Structural fields such as note/event ids, note ownership, event layers, and judge-line `extended`/`notes` arrays are owned by the editor and are not patchable. Read the complete request schema and its limits at `redux://schema/transaction`; it is served on demand instead of being embedded in the tool list.

Judge-line deletion (`lines.delete`) <!-- ai-line:allowLineDeletion --> is available only while the user has enabled **Allow AI to delete judge lines**; otherwise it is rejected. Advanced field writes follow the user's Advanced Editing AI permissions. The full tool schema is always authoritative.

### Optional tool groups

The default `tools/list` contains only the core chart workflow plus `redux_tools` and `redux_guide`. The following groups are discoverable through `redux_tools action="list"` and stay out of the listed tools until enabled for the session:

- `preview` — `preview_frame`, `preview_frame_data`, and `media`.
- `inspect` — `chart_inspect`.
- `extensions` — `extension_scripts`.
- `workbench` — `workbench_scripts_list`, `workbench_script_get`, `workbench_script_compile`, `workbench_script_save`, and `workbench_script_preview`.

Call `redux_tools` with `{ "action": "enable", "group": "preview" }` (or another group name). Servers supporting `notifications/tools/list_changed` push the change; otherwise refresh `tools/list` to see the optional tools. Use `{ "action": "disable", "group": "preview" }` to hide them again.

### Preview, inspection, and extensions

- `preview_frame` — render one chart frame at `seconds` or a `beat` triple; returns the encoded image and frame metadata. Options include `format` (`png`, `jpeg`, `webp`), `width`, `height`, `quality`, and `instanceId`.
- `preview_frame_data` — evaluate structured frame data for one instant or a range: `seconds`, `beat`, `fromSeconds`/`toSeconds`, `fromBeat`/`toBeat`, `fps`, `stepSeconds`, `stepBeats`, `include`, `lineIds`, `lineIndices`, `visibleOnly`, `maxFrames`, and `previewId`. Returns frame-aligned lines, notes, events, and timing.
- `media` — asynchronous pipeline for frames, frame data, video clips, and audio files. Use `action: "render"` with `kind` and `request` to queue a job, then `action: "job"`, `"cancel"`, or `"artifact"` with the returned ids.
- `chart_inspect` — scan for overlaps, invalid ranges, negative beats, density problems, and missing resources. Returns located issues with ids and beat ranges. Optional `checks` and `density` tune the scan.
- `extension_scripts` — `action: "list"` lists enabled Extension declarative scripts; `action: "preview"` with `key` and optional `values` runs one in a detached, read-only preview that never writes the chart.
- `workbench_script_compile`, `workbench_script_preview`, and `workbench_script_save` compile, preview, or save declarative workbench scripts. `workbench_scripts_list` and `workbench_script_get` read the stored library directly. Saving requires write access mode plus the separate **Allow AI to save workbench scripts** permission.

## Access and safety

The master switch and access mode (`off`, `read`, or `write`) bound every tool. Read-only mode rejects `redux_chart_apply` and script saves. Selection, playback, and undo/redo state are **read-only context**: `redux_editor_context` exposes only the public `selection.state()`, `playback.state()`, and `transaction.history()` results and has no select, seek, pause, play, undo, redo, delete, or paste operations. AI edits are recorded with an `mcp` history origin and can be undone with the normal undo controls. A collaboration room with a read-only role refuses chart writes. The MCP server never exposes document lifecycle operations, arbitrary code execution, file paths outside the active editor, or network access.

## Resources

`redux://status` and `redux://instances` expose service and window state. `redux://guide` and `redux://guide/index` provide this reference, and `redux://guide/{section}` returns one section. The full machine-readable schemas live at `redux://schema/chart`, `redux://schema/transaction`, and `redux://schema/script`; read them only when needed instead of embedding them in tool calls.
