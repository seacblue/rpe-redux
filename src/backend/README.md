# Local data service

The Go sidecar provides the desktop app with a loopback-first HTTP API backed by
SQLite. It owns the chart library, immutable revisions, content-addressed assets,
declarative workbench scripts, and durable preferences. The native Tauri host handles file import and export;
a normal save commits the chart and its changed asset blobs here. The service
entry point is `src/backend/cmd/redux-service/`; domain packages live under
`src/backend/internal/`, and the HTTP route table is
`src/backend/internal/httpapi/api.go`. The TypeScript client is
`src/core/global/library/client.ts`.

## Runtime

The service uses `net/http`, `database/sql`, and the pure-Go `modernc.org/sqlite`
driver. The HTTP listener defaults to `127.0.0.1:47821`; the Code Cell bridge
defaults to `127.0.0.1:47822`. `--port`, `--ai-port`, `--host`, and
`--db` override the address and database path. SQLite runs in WAL mode with a
15-second busy timeout. The desktop host starts the sidecar, waits for its
single JSON `listening` event (`event`, `port`, `aiPort`, `db`, `version`, `collabPort`),
and reuses an already healthy service instead of starting a second one. Multiple
editor copies may share the process. `--dev` (or `REDUX_SERVER_DEV=1`) adds the
local Vite origins to the CORS allowlist; a packaged launch leaves them out.

Each frontend registers an instance id and sends a heartbeat. In-memory document
occupancy rejects a second editor opening the same file path or library project.
Instance leases and document locks expire after a missed 30-second heartbeat
window. The SQLite library itself serializes cross-process writes through WAL.

## HTTP surface

The API identity is `rpe-redux-server`, API version `1`. Requests and responses
use JSON, and failures use `{ "error": { "code", "message" } }`. The main route
groups are:

- `/api/health`, `/api/instances/*`, and `/api/occupancy/*` for service and
  editor leases. `/api/health` includes `aiPort` alongside `collabPort` and `db`.
- Loopback requests enforce a loopback `Host` header allowlist (`localhost`,
  `127.0.0.1`, `[::1]`) to block DNS rebinding.
- Mutating and privileged routes on the main port (`POST`/`PATCH`/`DELETE`
  projects, project duplication, `commit` / streamed commit, asset staging,
  revision and snapshot creation/deletion/restore, library backup
  snapshots/restore/compact, `PUT`/`DELETE /api/workbench-scripts/{id}`,
  `POST /api/workbench-scripts/import`, document occupancy acquire/clear,
  instance lock clear, intake classification, `POST /api/maintenance/checkpoint`,
  `POST /api/shutdown`, and `PUT /api/preferences`) require the per-process
  internal write token from `preferences-endpoint.json` via
  `X-Redux-Preference-Token` or `Authorization: Bearer` (query-string tokens are
  rejected; local development origins remain allowed only when `--dev` is set).
- `/api/intake/classify` for the bounded drop inspection that tells the frontend
  whether a local path is an RPE/PEC/official chart, an Extension package, or a
  Phira note-skin package.
- `/api/projects/*` for project summaries, chart commits, assets, duplication,
  and revisions. Streaming reads use `GET /api/projects/{id}/chart/stream`
  (header, index, line, and end frames) and
  `GET /api/projects/{id}/chart/lines?start=N&count=M` (one line-batch frame).
  Large saves use a streamed commit session:
  `POST .../commit/begin`, `PUT .../commit/{sessionId}/chart` for bounded raw
  chunks (512 MiB total), and `POST .../commit/{sessionId}/finish`. The existing
  single-request `POST .../commit` remains unchanged.
- `/api/revisions/*` for revision reads and deletion.
- `/api/preferences` for the durable preference blob. `GET` is a normal read;
  `PUT` requires the per-process token from `preferences-endpoint.json` beside
  the database (`GET /api/preferences/endpoint` reports the path and header
  name), accepts only the known section catalog, and validates each section's
  JSON shape before replacing the document.
- `/api/workbench-scripts` for SQLite-backed declarative workbench scripts
  stored in the `workbench_scripts` table (schema v8): `GET /api/workbench-scripts`
  (optional `?scope=global|project&projectId=...&limit=...&offset=...`),
  `GET /api/workbench-scripts/{id}`, `PUT /api/workbench-scripts/{id}` (with
  optimistic `expectedVersion` locking; `expectedVersion > 0` on a missing row
  returns `409 version_conflict`), `DELETE /api/workbench-scripts/{id}`, and
  `POST /api/workbench-scripts/import` (bounded transactional idempotent
  migration skipping rows when `existingVersion >= incomingVersion`). Each
  script stores `steps`, `parameters` (JSON array or `ExtensionParameterSchema`
  object), `triggers` (JSON array), and `origin` (`"user"` or `"ai"`), subject
  to per-field, per-script, batch, and total-row limits; deleting a project
  cascades its `scope="project"` scripts. Non-mutating `GET` routes follow the
  same loopback, Host allowlist, and CORS read policy as `/api/projects` and
  `/api/preferences`; mutating routes require the internal write token and
  asynchronously broadcast `workbench_scripts.changed` with bounded per-socket
  timeouts to connected editor bridges.
- `/api/maintenance/checkpoint` for a WAL checkpoint before native backup.

Request bodies are capped at 64 MiB; a single staged asset is capped at 256 MiB.
Clients use the TypeScript library client instead of constructing URLs. The
`projects` and `revisions` tables carry an additive `chart_index` cache column;
an empty or stale index is rebuilt from the stored chart and never replaces the
chart payload.

## Collaboration

The same process hosts collaboration rooms on `ws://127.0.0.1:47830` by default
(`collab_*.go`). Rooms and content-addressed assets persist under `--collab-data`
or, by default, `<database directory>/collaboration`. Use `--collab-port 0` for
an ephemeral port, `--collab-host 0.0.0.0` to expose rooms on a LAN, or
`--no-collab` to disable the listener. A non-loopback host serves plaintext
`ws://`; terminate TLS at a reverse proxy outside the process. The developer-only
standalone Node server remains available for LAN and direct-TLS tests.

## Code Cells and Embedded MCP

The AI loopback surface (`127.0.0.1:47822`, with `/api/cell/*` also mounted on
the main port for backward compatibility) exposes:

- `GET /api/cell/status` and `GET /api/cell/instances` for service/window
  introspection.
- `GET /api/cell/guide` (optional `?section=index|<slug>` and `?instanceId=...`)
  for full or section-scoped developer documentation.
- `POST /api/cell/run`, `POST /api/cell/frame`, and `POST /api/cell/frame-data`
  (optional `instanceId`) for one-shot sandbox execution, offscreen preview
  frame capture, and headless structured chart frame-data sampling.
- `POST /mcp` (and `DELETE /mcp`) on the AI listener for the zero-dependency
  MCP `2025-03-26` Streamable HTTP server exposing `redux://status`,
  `redux://instances`, `redux://guide`, `redux://guide/index`,
  `redux://guide/{section}`, and built-in tools (`codecell_status`,
  `codecell_instances`, `codecell_guide`, `codecell_run`, `preview_frame`,
  `preview_frame_data`, `workbench_scripts_list`, `workbench_script_get`,
  `workbench_script_compile`, `workbench_script_save`,
  `workbench_script_preview`).
- `redux-service --mcp-stdio` for transparent stdio-to-HTTP MCP bridging using
  `runtime-endpoints.json` written atomically beside the database.

The private multi-window editor WebSocket is `/api/cell/bridge`; its per-process
token is stored in `codecell-endpoint.json` beside the database, discovered
through `GET /api/cell/endpoint`, and sent via header or
`Sec-WebSocket-Protocol` (never in the URL query string). Each window registers
its own `instanceId`, reports focus/document state, responds to ping/pong
heartbeats, and receives `{ "type": "cancel", "id": ... }` frames when a client
cancels or times out. Code execution is enabled separately in Settings:
offline and forwarded `workbench_scripts_list`, `workbench_script_get`,
`workbench_script_compile`, and `workbench_script_preview` requests require
`code-execution-enabled` to be `true` and `code-cell-access-mode` not `"off"`
(allowing both `"read"` and `"write"`), while `workbench_script_save`
additionally requires `code-cell-access-mode` to be `"write"`,
`code-cell-allow-script-write` to be `true`, and the bridge to return both
`authorized: true` and `canExecute: true` before persisting (`origin: "ai"`).

## Build and run

```sh
npm run dev                  # browser loop: Go service + Vite
npm run dev:server           # this service only, on the product defaults
go run ./cmd/redux-service   # from src/backend
npm run build:server         # compiles the target-specific sidecar for packaging
npm run build                # full desktop build, including the sidecar
```

The build writes `src-tauri/resources/redux-service` (and the Windows `.exe`
copy) from `src/backend/build.ts`, which targets `./cmd/redux-service` and keeps
the linker-injected `main.version` contract.
