# RPE Redux MCP guide

RPE Redux exposes a local Model Context Protocol server for reading and editing the chart that is open in the desktop editor. Tools operate on the live editor session directly; they never open, save, close, or delete documents. The file on disk changes only after the user saves the document.

## Connection

- Streamable HTTP: `http://127.0.0.1:47822/mcp` by default. The port and URL are shown in **Settings → General → AI-assisted development → AI access details**.
- Every `/mcp` request needs `Authorization: Bearer <client token>`. Copy the ready-to-paste MCP JSON from **Settings → General → AI-assisted development**; it includes the header. The token is generated once in the owner-only `mcp-client-token.json` beside `redux.db` and persists across app restarts (delete that file while the app is stopped to rotate it). Missing or invalid tokens return HTTP 401 `unauthorized`; never put the token in the URL query string.
- Stdio-only clients can launch the sidecar with `redux-service --mcp-stdio`. It discovers the running URL through `runtime-endpoints.json` and reads the bearer token from `mcp-endpoint.json` beside the database (`REDUX_MCP_CLIENT_TOKEN` overrides it).
- The server answers JSON-RPC 2.0 over MCP `2025-03-26`. It supports `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/templates/list`, and `resources/read`.
- Loopback peers only. Browser pages with a foreign `Origin` header are rejected.
- Enable **Settings → General → AI-assisted development → Allow MCP access**. `redux_guide` and `redux_read view: "context"` remain available for discovery without consent (when no document is usable, context returns only `documentError`). Edit actions return `disabled` until the switch is on, except `redux_edit action: "reject"`, which stays available so a pending preview can always be discarded.

## Start here

There are exactly four tools: `redux_guide`, `redux_read`, `redux_edit`, and `redux_script`. All registered tools are listed directly by `tools/list`; there is no per-session tool-group switch. Every tool accepts an optional `instanceId` argument. There is no arbitrary code-execution tool: `redux_script` runs declarative standalone scripts or temporary in-memory scripts authored as validated steps, never authored AST programs or `run` callbacks.

1. Call `redux_read` with no arguments (or `view: "context"`) for `{ document, editor, review }` when a document is open. If no document is ready it returns `documentError`. `document` contains identity, revisions (`{ chartFingerprint, diskSnapshot, generation }`), and state; `editor` covers the user's selection, playback, viewport, and recent undo/redo; `review` contains pending proposals and the saved acceptance scope. `redux_read` is always read-only.
2. Call `redux_guide` with no arguments for this document, or `{ "section": "index" }` for the heading list (both `##` and `###` headings), followed by one slug. Detailed field documentation lives here instead of in `tools/list`. For task work, read `### How to work

3. **Orient first.** Call `redux_read` with no arguments (`view: "context"`). Read `document.revisions.chartFingerprint`, `review.pendingProposals`, and `review.acceptance` before deciding anything. If no document is usable, report `documentError`.
4. **Clarify the target.** Restate the requested beat range, lines, success criteria, and whether the user wants a direct commit or a reviewable proposal. Ask for missing taste or scope when a request is style-heavy (see the performance Playbook). If the conversation or system prompt supplies explicit style preferences, follow them. MCP context/review carries no style-profile field, so never invent a stored preference. Never claim to know the user's default taste.
5. **Research with the read gateway.** Use `redux_read view: "summary"` then `view: "page"` for the smallest useful ranges. For repeated pagination and aggregation, write a read-only local script (or use the host's PTC/Programmatic Tool Calling, if it offers one) that calls only `redux_guide` and `redux_read`, keeps raw pages in local variables, and returns a compact candidate table or plan. PTC is an optional host-side capability, not an RPE tool; RPE exposes no code-execution tool. Use `view: "inspect"` for existing-chart scans and `view: "frame"` whenever the question is evaluated alpha, visibility, speed, or transforms. `frame` defaults to `visibleOnly: true` and silently omits hidden lines; pass `visibleOnly: false` when searching for hidden candidates.
6. **Change once.** Assemble one atomic transaction (put the undo-history title in `request.label`), and call `redux_edit action: "apply"` once outside the script. Never loop `apply`, `accept`, or `reject` inside a script/PTC. Inspect the response's `status`, `issues`, `affectedObjectIds`, `diff`, `beforeFingerprint`, `afterFingerprint`, and `history`; the apply result does not include `revisions`, so call `redux_read view: "context"` afterward for current revisions. A read-only access mode returns `fallback: "proposal"`, `applied: false`, and a `proposalId`; tell the user a reviewable proposal is pending and do not blindly retry `apply`. Do not use `accept` or `reject` without the user's decision (or an explicit `review.willAutoAccept` rule already covering it).
7. **Verify and report.** Re-read the affected objects with `redux_read`, inspect revisions, and for visual work compare `view: "frame"` samples at the start and end plus interior points (for fades, also start+quarter and end−quarter). A fade-in at the exact start and fade-out at the exact end are intentionally invisible at those endpoints; confirm visible interior samples. Report what changed, what was verified, and every assumption or unverified visual claim. A successful call is not proof of the intended appearance.

8. **Protect user assets.** Chart-content deletion follows the `Allow AI to delete chart content` setting; when it is enabled, chart deletions are ordinary reversible edits. The MCP surface cannot modify Settings, shortcuts, saved scripts, extensions/plugins, or chart files. If a task asks for one of those user assets, stop and ask the human to perform it.

### Script authoring policy

- Treat `redux_script` as an authoring surface, not as the default way to perform a one-off edit. For a single immediate change, use the host's direct UI/CDP/browser-automation path or one atomic `redux_edit` transaction when that is the appropriate channel; do not register a temporary script just to avoid a direct action.
- Author a standalone script when the operation is meant to be reused, the user wants a human-reviewable artifact, or the user explicitly asks for a script. Script authoring itself does not require a confirmation step.
- Do not call `redux_script action: "run"` as a one-off shortcut. Run a script only when the user explicitly asks for that script to run; creating, previewing, and running are separate decisions.

### Playbook: find an edit window

To find lines that are idle and/or invisible in a beat range, do not trust counts alone: beat windows are overlap tests. Read `notes` and `events` through `redux_read view: "page"` with `fromBeat`/`toBeat` covering the whole range, page until `hasMore` is false, and keep a candidate only when no returned note/event span overlaps the target. A line with no notes omits its `notes` key; treat missing as empty. Paged item wrappers are documented under `redux_read` below (a note lives at `item.note`; an event at `item.event`).

For visibility, sample `view: "frame"` with `include: ["lines"]` and **`visibleOnly: false`** when checking hidden candidates: `visibleOnly` defaults to `true`, which silently omits hidden lines. Inspect each returned row's evaluated `visible`, `alpha`, and transforms instead of inferring them from raw lists. Frame line rows do not carry `attachUI` or `isNoise`; read the line record or summary flags for those before concluding a line is hidden only by alpha. Distinguish a line that is simply at the origin from one hidden by alpha, colour, scale, noise, or `attachUI`. Sample interior points for fades (the exact start/end can be alpha 0 by design). Report the selected lines, the checks used, and any uncertain candidates.

### Playbook: design a performance

"演出" means choreography built from chart data (moves, rotation, scale, alpha, speed, colour, and effects), not a built-in primitive. Before choosing a look, confirm the scope (beats and lines), intensity/amplitude, symmetry or direction, fade in/out, whether timing or notes must stay untouched, and any reference style. Follow explicit preferences supplied in the conversation or system prompt; MCP itself exposes no stored style profile. Otherwise use a restrained, reversible plan and label every assumption. Never claim to know the user's default taste.

Read existing notes/events on the candidate lines first; keep notes and human-authored content unchanged unless asked. Compute the current alpha sum, transforms, and layer occupancy at the target edges. Pick a layer with an open interval for each new track, keep added alpha positive through the whole span if the line must be visible, and add closing transitions that return to the post-span state. Move/rotate/scale/alpha add across layers; speed layers contribute integrated floor distance. Use `view: "frame"` with `visibleOnly: false` to inspect candidates and with `visibleOnly: true` at interior samples to confirm they are actually rendered; exact fade endpoints may legitimately be invisible. For multi-line outward spreads, apply matching `moveXEvents` and `moveYEvents` from the current transform to per-line offsets with an Out preset (for example `8` Cubic Out, `16` Expo Out, or `24` Elastic Out). Permission-gated fields still need the matching Advanced Editing AI permission; lead with a reviewable proposal when the user has not authorized immediate commits.

### Playbook: change speed without creating overlap

Read the line's `speedEvents` through `redux_read view: "page"` with an overlap window that covers the target range plus its neighbors. Remember each beat/seconds window includes any span that overlaps it, so inspect each event's full start/end. Events on one line, layer, and track may not overlap; adjacent endpoints are valid and zero-length events never overlap. If the target is inside an existing event, plan an update that shortens/splits it before inserting new intervals, using the returned object ids; otherwise update any existing id that covers a target boundary or insert into an open interval.

Speed is a time-axis multiplier, not seconds and not the global BPM. `1` is neutral only when the chart's existing speed is 1; many charts run at another baseline (for example 10). Read the current sampled speed at interior points first, and interpret "2×" and "return to 1" relative to that baseline unless the user supplies explicit raw values. Sampling exactly on an event boundary can report the left-limit speed while the integrated floor already follows the new segment; verify just inside both sides of each boundary. Different layers are independent and additive. Build the transaction, call `redux_edit action: "apply"`, then re-read the track and sample `view: "frame"` at interior points to confirm the actual speed and floor.

### Playbook: verify a change

After a commit, call `redux_read` for the changed collections (or `view: "context"` for revisions), then `view: "inspect"` if overlap, invalid-range, or negative-beat issues are plausible. For visual intents, sample `view: "frame"` at the starting point, interior points (for fades, start+quarter and end−quarter), the peak, and the ending point; check `visible`, `alpha`, position/rotation/scale, speed, floor, notes, and timing. Exact animation endpoints can be invisible by design; judge the interior. After an intentional undo, re-read revisions and the affected objects and confirm the fingerprint/values, not just that the call returned success. If `apply` returned a pending proposal, say it is pending and do not describe it as applied.

### Playbook: permissions, review, and recovery

Read `review.acceptance` and `review.pendingProposals` from `view: "context"` before assuming a write commits. A read-only access mode turns `redux_edit action: "apply"` into a pending proposal (`fallback: "proposal"`, `applied: false`); report that outcome and the `review.willAutoAccept` value. Only `accept` or `reject` a proposal after the user's decision (respecting auto-accept rules returned in `review`). With no selector, `action: "undo"` rejects the current pending proposal when one exists; otherwise it rolls back the newest applied AI edit. With `entryId`, `requestId`, or `clientId`, it targets an applied AI edit. A conflict or stale fingerprint means the chart moved: re-read, rebuild, and never blindly replay. A permission/feature rejection (`ai.feature.restricted`, room, or off mode) is final for this request: explain the missing permission instead of trying another route. `reject` stays available while consent is off, access is read-only, or a room is open.

## Tools

### redux_guide

`redux_guide` takes optional `section` (a `##`/`###` heading slug, `index`, or `toc`) and optional `instanceId`. With no `section` it returns this document; with `index` it returns the heading list; with a slug it returns that one section. The machine-readable schemas live at `redux://schema/chart`, `redux://schema/transaction`, and `redux://schema/script`.

### redux_read

`redux_read` is read-only. Optional `view` defaults to `context`; the other views are `summary`, `page`, `inspect`, and `frame`. Remaining fields are flat arguments for that view.

- `context` — `{ document, editor, review }`. `document` carries identity, lifecycle, dirty state, format, and `revisions`. `editor` returns selection (active line, focus, selected note/event IDs), playback (beat, chart seconds, playing, rate, active line index), viewport (visible start/end beat), and recent undo/redo history; it never selects, seeks, plays, undoes, or edits. When no document is usable or access is disabled, the result is `{ documentError }`. `context` is the only orientation view and always merges those parts; there are no separate status/document/editor views.
- `summary` — compact overview: metadata, content range, line groups, lightweight line summaries (IDs, counts, start/end beats and seconds, flags), `blockAreaCount`, resource references, and revisions. `startSeconds`/`endSeconds` may be `null` for a line with no timed content.
- `page` — one page of chart data. Arguments: `collection` (`metadata`, `timing`, `lines`, `notes`, `events`, `blockAreas`), optional `limit` (default 50, maximum 100), optional `cursor` from the previous page's `nextCursor`, optional `chartFingerprint`, and optional `instanceId`. `lines` returns judge lines with their current notes and event layers; `timing` returns the complete `BPMList`; `notes` and `events` return paged items with the owning line and index; `blockAreas` returns native noise block areas from `chart.blockAreaList`. **Item envelopes:** a `notes` item is `{ id, index, lineId, lineIndex, note }` (the note fields live at `item.note.startTime` etc.), and an `events` item is `{ id, index, lineId, lineIndex, eventType, layer, event }` (fields live at `item.event.startTime` etc.). A page also carries `items`, `limit`, `offset`, `total`, `hasMore`, `nextCursor`, `chartFingerprint`, `generation`, and `status`. Optional filters: `lineId` or `lineIndex`, `lineIds` or `lineIndices` for multiple lines, `fromBeat`/`toBeat` (number or beat triple), `fromSeconds`/`toSeconds` (converted to beats; do not combine with beat bounds), `eventType`, `layer` (base layer index or `"extended"`), and `noteType` (`1` tap, `2` hold, `3` flick, `4` drag). Filtered notes and events are sorted by authored beat. For `blockAreas`, beat/seconds windows overlap `appearTime..disappearTime`; the default open-ended sentinel `[1000000, 0, 1]` hits every window.
- `inspect` — fixed read-only diagnostic scan of the existing chart for overlap, invalid-range, negative-beat, and missing-resource issues. It takes no tuning options (`checks` and `density` are not part of MCP). Returns `chartFingerprint`, located `issues` with line/object ids and beat ranges, and `counts` for those structural kinds. It never runs the density heuristic. For an exact densest-window answer, paginate `notes` with `view: "page"` and aggregate locally.
- `frame` — evaluate structured frame data for one instant or a range: `seconds`, `beat`, `fromSeconds`/`toSeconds`, `fromBeat`/`toBeat`, `fps`, `stepSeconds`, `stepBeats`, `include`, `lineIds`, `lineIndices`, `visibleOnly`, `maxFrames`, and `previewId`. Each frame carries evaluated line state (`alpha`, `visible`, `speed`, `floor`, position, rotation, scale, color), notes, events, and timing. **`visibleOnly` defaults to `true` and omits hidden lines; pass `visibleOnly: false` to inspect hidden candidates.** Frame line rows do not contain `attachUI` or `isNoise`; read those from line records/summary flags. Speed at an exact event boundary may report the left-limit value; sample interior points on both sides.

`review.acceptance` is `{ scope, trustedSession, trustedChart }`, where `scope` is `once`, `session`, `chart`, or `global`. `review.pendingProposals` lists `{ id, label, sessionId, createdAt, affectedLineIndices, willAutoAccept }`. Check this before proposing again when auto acceptance matters.

### redux_read page and window semantics

**Beat/seconds windows are overlap tests, not containment tests.** An item whose span intersects the closed window is included even when it starts before `fromBeat` or ends after `toBeat`; zero-length items match when their instant is inside. To prove a range is idle, inspect the returned spans. Paged results carry `total`, `hasMore`, and `nextCursor`. A line with nothing to list omits optional keys such as `notes` on that line (treat missing and empty as equivalent).

### redux_edit

`redux_edit` requires `action`: `apply`, `undo`, `accept`, or `reject`; remaining fields are flat arguments for that action. There is no separate validate or propose action: `apply` validates automatically before commit, and validation failure/conflict never converts into a proposal.

- `apply` — arguments: `request` (atomic transaction; put the undo-history title at `request.label`), required `expectedChartFingerprint` from `redux_read view: "context"` document revisions, and optional audit `origin` (`{ clientId, requestId }`). It runs transaction validation before committing and then commits atomically. On success it returns `status`, `issues`, `affectedObjectIds`, `diff`, `beforeFingerprint`, `afterFingerprint`, and `history`; it does not return `revisions`, so call `redux_read view: "context"` afterward for current revisions. A stale fingerprint or invalid transaction returns `conflict`/`rejected` with details; it does not save the file. Chart-content deletion follows the `Allow AI to delete chart content` setting. In read-only access mode, the commit is refused and the server automatically queues the identical request as a reviewable proposal, returning `fallback: "proposal"`, `applied: false`, `proposalId`, and `review`. Collaboration-room and AI feature-permission restrictions still fail and are never silently queued.
- `undo` — arguments: optional `entryId`, `requestId`, `clientId`, or `instanceId`. With no selector, if the document has a pending proposal, that newest proposal is rejected (`undoTarget: "proposal"`, `rejected: true`) instead of undoing an earlier edit; otherwise the newest applied AI edit is rolled back (`undoTarget: "edit"`, `changed`, `status`, `entryId`, and current reminders). With an explicit selector, the matching applied AI edit is rolled back without touching human edits. Requires write access for applied edits; a pending proposal can be rejected in read-only mode.
- `accept` — commit the pending proposal after human acceptance (or when its `review.willAutoAccept` is true). Arguments: `proposalId`, optional `expectedChartFingerprint` recheck, optional `sections` array naming a subset of top-level transaction sections to accept partially, optional `origin`, and `instanceId`. Commits atomically through the MCP history origin and does not save the file. Requires write access and is refused while a collaboration room is open.
- `reject` — discard the pending proposal without changing the chart. Arguments: `proposalId` and optional `instanceId`. Remains available while MCP consent is off, access is read-only, or a collaboration room is open.

When `apply` returns a proposal (read-only fallback), the editor lists it in the AI sessions inspector and shows the affected beat span on the timeline. If `review.willAutoAccept` is `true`, the chart will commit automatically once write access allows it; accepted proposals leave the review list.

`request` is a transaction object; `request.label` sets the undo-history title. `expectedGeneration` inside `request` is an optional guard; the tool-level `expectedChartFingerprint` is an independent guard. When both are supplied, both must match or the call is rejected. Use only the documented top-level sections. The full grammar and limits are served at `redux://schema/transaction`; they are not embedded in `tools/list`.

### redux_script

`redux_script` requires `action`: `list`, `preview`, `run`, `register`, or `clear`, with optional `instanceId`. Read `redux://schema/script` before authoring steps. Follow the Script authoring policy above: do not use this tool for a one-off action, and never run a generated script without an explicit human instruction.

- `list` — return registered standalone scripts as `{ key, owner, id, label, description?, parameters?, steps? }`; use `key` for preview/run.
- `preview` — arguments `key` and optional `values` object; compile and simulate the script against a detached chart plan and return impact summaries/diagnostics without mutating the chart. This is a review check, not a live execution. It works in read-only access mode and is refused in a collaboration room.
- `register` — register an in-memory temporary declarative script accepted only as `{ "definition": { "id"?, "label", "description"?, "parameters"?, "steps": [...] } }`. `program` and `run` are rejected. Up to eight temporary scripts are retained and replace same-id entries. Available to the local editor session only.
- `clear` — dispose one temporary script by `key` or all of them when `key` is omitted.
- `run` — arguments `key` and optional `values`; runs the script with explicit parameter values (no interactive prompts) and returns affected counts. Requires MCP write access, no collaboration room, and an open chart. This is never an automatic follow-up to `register` or `preview`; call it only after an explicit human instruction.

## Events, times, and styles

Note/event entries use beat triples. Times and positions are reduced rational beat triples `[whole, numerator, denominator]`, for example `[3, 1, 2]` for 3.5 beats. Seconds are never used for chart edits. Note `type` is `1` tap, `2` hold, `3` flick, or `4` drag. `positionX` uses chart units from `-675` (left) to `675` (right). Structural fields such as note/event ids, note ownership, event layers, and judge-line `extended`/`notes` arrays are owned by the editor and are not patchable.

`request` groups operations by family: `metadata`, `timing`, `lines`, `lineGroups`, `notes`, `events`, `shaderEvents`, `effects`, `blockAreas`, `markers`, `curveNotes`. `notes.insert` entries are `{ lineId | lineIndex, note }`; `events.insert` entries are `{ lineId | lineIndex, eventType, layer?, event }`; `notes.update`, `events.update`, and `lines.update` entries are `{ id, patch }`; `blockAreas.insert` entries are `{ area }`, `blockAreas.update` entries are `{ id | index, patch }`, and `blockAreas.delete` accepts ids or zero-based indices; `*.delete` arrays hold object ids.

For native `blockAreas`: `scaleXEvents` / `scaleYEvents` are multipliers relative to the base box width/height (default `1`), not pixels unless using a `1×1` unit box; always use `isInvert` (never `isSubtract`); `activeIntervals[].readyFlash` is a non-negative number in seconds or a boolean (default `0.5s` when omitted or `true`; `false` disables); `chart.read("blockAreas")` windows overlap `appearTime..disappearTime`, so the default open-ended sentinel `[1000000, 0, 1]` matches any window. Legacy `_reduxNoiseLine` lines are migrated to native `blockAreas` when charts open; use `blockAreas` for all writes because AI writes to `_reduxNoiseLine` are rejected.

Event tracks are keys on a line's `eventLayers` or `extended` objects. `moveXEvents`, `moveYEvents`, `rotateEvents`, `alphaEvents`, and `speedEvents` use base layers `0`–`3` (default `0`). Extended tracks live under `line.extended`: omit `layer` or pass `"extended"`, never a number. Each `events.insert` entry is `{ "lineId" or "lineIndex", "eventType", "layer"?, "event": { "startTime", "endTime", "start", "end", "easingType" } }`. `start` and `end` are track values (rotation degrees, alpha, speed, scale factor); `easingType` is one of the 29 RPE presets: `1 Linear`; `2 Sine Out`; `3 Sine In`; `4 Quad Out`; `5 Quad In`; `6 Sine InOut`; `7 Quad InOut`; `8 Cubic Out`; `9 Cubic In`; `10 Quart Out`; `11 Quart In`; `12 Cubic InOut`; `13 Quart InOut`; `14 Quint Out`; `15 Quint In`; `16 Expo Out`; `17 Expo In`; `18 Circ Out`; `19 Circ In`; `20 Back Out`; `21 Back In`; `22 Circ InOut`; `23 Back InOut`; `24 Elastic Out`; `25 Elastic In`; `26 Bounce Out`; `27 Bounce In`; `28 Bounce InOut`; `29 Elastic InOut`. `Out` presets start fast and settle; `In` presets start slow; `InOut` presets blend both. When the user asks for an "out" feel, use an Out preset (for example `8` Cubic Out, `16` Expo Out, or `24` Elastic Out). Ids outside `1`–`29` render as Linear (`1`).

```json
{
  "label": "Line 0 rotation pulse",
  "events": {
    "insert": [
      {
        "lineIndex": 0,
        "eventType": "rotateEvents",
        "event": {
          "startTime": [400, 0, 1],
          "endTime": [401, 0, 1],
          "start": 0,
          "end": 8,
          "easingType": 1
        }
      },
      {
        "lineIndex": 0,
        "eventType": "rotateEvents",
        "event": {
          "startTime": [401, 0, 1],
          "endTime": [402, 0, 1],
          "start": 8,
          "end": -8,
          "easingType": 1
        }
      },
      {
        "lineIndex": 0,
        "eventType": "rotateEvents",
        "event": {
          "startTime": [402, 0, 1],
          "endTime": [403, 0, 1],
          "start": -8,
          "end": 0,
          "easingType": 1
        }
      }
    ]
  }
}
```

To scale instead, use `"eventType": "scaleXEvents"` or `"scaleYEvents"` with `"layer": "extended"` and values such as `1` to `1.12`. Validate by reading the apply response's `issues`; correct the reported `path` and re-read the document state if its fingerprint changed. <!-- ai-line:extendedEvents -->

### Event windows and line visibility

`redux_read view: "page"` notes/events windows are overlap tests, not containment tests: `fromBeat`/`toBeat` (or seconds) include a note/event when its start–end span intersects the closed window `[fromBeat, toBeat]`. An event from beat 393 to 405 is returned for `fromBeat: 400, toBeat: 408`. Zero-length items match when their instant is inside the window. To prove a line is idle, inspect the returned spans rather than only the count or total; no returned items means no overlap.

Line opacity is derived from events, not `alphaControl`. Each base layer's `alphaEvents` is an independent track in RPE's 0–255 alpha units; a missing track contributes 0, a track holds its last end value after its final event, and RPE extends its first curve before its first event. The rendered line alpha is the **sum of all base layers' sampled alphaEvents** values, clamped to 0–255; values ≤ 0 hide the line and values > 255 saturate. `alphaControl` is a separate note property multiplier keyed by note floor distance (neutral 1); it never makes a line visible. `view: "frame"` returns the evaluated `visible` and `alpha` plus transforms, so verify the intended span there.

To reveal an idle line, read its full event layers first and compute the current sum at the start and end of the target span. Add an `alphaEvents` transition on a layer that has no overlapping event in that interval (a previous event ending before the interval is fine) so the sum is positive through the whole span, and add a closing transition returning to the post-span value. For example an alphaEvents event `{startTime:[400,0,1], endTime:[401,0,1], start:0, end:255}` on such a layer fades the line up; a `255 → 0` event at the end fades it out. Do not assume "unused base layer": all four base layers are summed, and several may already carry alpha events ending at 0. Using base layers 1–3 requires the Advanced Editing → Event layers AI permission; layer 0 is the default. <!-- ai-line:eventLayers -->

### Speed and overlap rules

All 12 event tracks apply the same overlap rule **on one line, layer, and track**: intervals must not overlap; adjacent events may share an endpoint; zero-length events never overlap; negative or reversed ranges are reported as invalid. Different layers and different tracks are independent and **add where sampled** (move/rotate/alpha sum; speed tracks each contribute an integrated floor distance; extended tracks use their own `line.extended` layer). Editing a speed event on one layer therefore does not replace another layer's speed. For a 300–320 beat speed change, read the existing `speedEvents` with an overlap window covering the surrounding neighbors, update existing ids or insert into an open interval, then apply with `redux_edit action: "apply"`; it validates automatically and returns `issues` before committing. `redux_read view: "inspect"` scans the existing chart for overlap, invalid-range, negative-beat, and missing-resource issues; its result lists located issues with ids and beat ranges. It is read-only. Extended tracks (`scaleXEvents`, `scaleYEvents`, `colorEvents`, `paintEvents`, `textEvents`, `inclineEvents`, `gifEvents`) live on `line.extended` and require the Advanced Editing → Extended events AI permission. <!-- ai-line:extendedEvents -->

Line numbers are always zero-based `lineIndex` values (for example `0`–`47` in a 48-line chart); there is no one-based form. To choose lines that are idle in one beat range, read `events` and `notes` through `redux_read view: "page"` for each candidate `lineIndex` with `fromBeat`/`toBeat` and keep the lines with no returned items. Idle lines may hold alpha 0 or sit at the origin; use the facts above before adding an alpha fade, and read nearby move/rotate values before starting a transform. To make several lines spread outward from the center together, insert matching `moveXEvents` and `moveYEvents` on any layer with an open interval, moving from the current transform to per-line `dx`/`dy` offsets over the same beat span with an Out preset such as `8` (Cubic Out); transforms add across layers.

Judge-line deletion (`lines.delete`) <!-- ai-line:allowLineDeletion --> is available only while the user has enabled **Allow AI to delete judge lines**; otherwise it is rejected. Advanced field writes follow the user's Advanced Editing AI permissions. The full tool schema is always authoritative.

## Preview, media, and extensions

Image rendering and the asynchronous media job pipeline are not part of this MCP surface; use the editor UI for them. Declarative standalone scripts can be previewed and run through `redux_script`; script editing and Extension package installation stay in the editor UI. Structured frame evaluation remains available as `redux_read view: "frame"`, which returns evaluated line state including `visible` and `alpha`, notes, events, and timing.

## Access and safety

The master switch and access mode (`off`, `read`, or `write`) bound every tool. `redux_read` remains available without consent only to report a disabled/error state (`context` returns `documentError` when blocked); other read views and edit actions return `disabled` without consent. Read-only mode refuses applied writes: `redux_edit action: "apply"` never commits, but automatically turns into a reviewable proposal (`fallback: "proposal"`, `applied: false`); `accept` and applied-edit `undo` return `disabled`; `reject` and proposal-cancelling `undo` remain available. Collaboration rooms refuse AI chart writes, proposal creation, and preview frame capture; a room viewer role is also refused chart writes. AI edits are recorded with an `mcp` history origin and can be undone with the normal undo controls. `redux_read view: "context"` exposes only the public selection, playback, viewport, and history results and has no select, seek, pause, play, undo, redo, delete, or paste operations. The MCP server never exposes document lifecycle operations, arbitrary code execution, file paths outside the active editor, or network access.

## Resources

The only MCP resources are `redux://schema/chart`, `redux://schema/transaction`, and `redux://schema/script`, the machine-readable schemas; use `redux_guide` for this guide and `redux_read view: "context"` for document/review state. Read the schemas only when needed instead of embedding them in tool calls.
