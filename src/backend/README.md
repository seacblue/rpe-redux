# Local data service

The Go sidecar provides the desktop app with a loopback-first HTTP API backed by
SQLite. It owns the chart library, immutable revisions, content-addressed assets,
and durable preferences. The native Tauri host handles file import and export;
a normal save commits the chart and its changed asset blobs here. The service
entry point is `src/backend/cmd/redux-service/`; domain packages live under
`src/backend/internal/`, and the HTTP route table is
`src/backend/internal/httpapi/api.go`. The TypeScript client is
`src/core/global/library/client.ts`.

## Runtime

The service uses `net/http`, `database/sql`, and the pure-Go `modernc.org/sqlite`
driver. The HTTP listener defaults to `127.0.0.1:47821`; the MCP bridge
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
  snapshots/restore/compact, document occupancy acquire/clear, instance lock
  clear, intake classification, `POST /api/maintenance/checkpoint`,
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

## MCP server

The embedded MCP server listens on the loopback AI surface (`127.0.0.1:47822`
by default). It serves Streamable HTTP at `POST`/`DELETE /mcp` on the AI
listener and `redux-service --mcp-stdio` bridges newline-delimited JSON-RPC to
that endpoint through `runtime-endpoints.json` beside the database.

Every `/mcp` request must carry `Authorization: Bearer <client token>`.
The sidecar generates that token once in owner-only `mcp-client-token.json`
beside the database and keeps it across restarts (deleting the file while the
service is stopped rotates it); `mcp-endpoint.json` repeats it for Settings
config copying and stdio discovery. Requests without a valid bearer token get
HTTP 401 `unauthorized` with a `WWW-Authenticate: Bearer` challenge; tokens in
URL queries are never read. `redux-service --mcp-stdio` discovers the token
from `mcp-endpoint.json` beside the database and sends the header itself
(`REDUX_MCP_CLIENT_TOKEN` overrides discovery).

The default tool list is `redux_guide`, `redux_read`, and `redux_edit`.
`redux_read` returns context (document, editor, review) and
chart views (summary/page/inspect/frame); `redux_edit` applies with
automatic validation (falling back to a reviewable proposal in read-only
access), undoes edits or cancels a pending proposal, and accepts/rejects
proposals. Image rendering, media jobs, and Extension script preview
remain outside this minimal MCP surface. Full chart and transaction
schemas are read on demand from `redux://schema/chart` and
`redux://schema/transaction`, keeping the default tool catalog compact. `redux_edit action="apply"` commits one atomic chart transaction
to the connected editor; tool calls never execute arbitrary code. MCP resources
include `redux://schema/chart` and `redux://schema/transaction` as the only MCP resources; the guide is read through `redux_guide`.


The private multi-window editor WebSocket is `/api/mcp/bridge`; its per-process
token is stored in `mcp-endpoint.json` beside the database (distinct from the
external `/mcp` client token), discovered through `GET /api/mcp/endpoint`, and
sent via header or `Sec-WebSocket-Protocol` (never in the URL query string).
Each window registers its own `instanceId`, reports
focus/document state, responds to ping/pong heartbeats, and receives
`{ "type": "cancel", "id": ... }` frames when a client cancels or times out.
MCP access is enabled separately in Settings. Each window reports its
`mcpEnabled` state; chart and preview calls route only to windows that report
it enabled, and an explicit `instanceId` whose window has MCP off is rejected
with `disabled`. Discovery and cleanup methods (`mcp.guide`, `chart.schema`,
and `proposal.reject`) remain reachable without consent so a client can read
the guide and discard a pending preview.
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
