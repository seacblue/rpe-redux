---
"rpe-redux": minor
---

### 中文

**新增**

- Go 本地服务零新增第三方依赖内置标准 MCP（`2025-03-26`）服务器：在 AI 端口（默认 `127.0.0.1:47822`）挂载 Streamable HTTP 端点 `/mcp`，并提供 `redux-service --mcp-stdio` 透明 Stdio 桥接模式与原子写入的 `runtime-endpoints.json` 端口发现文件。
- Code Cell 新增只读自省、低 Token 文档与结构化帧数据端点：`GET /api/cell/status`、`GET /api/cell/instances`、分段 `GET /api/cell/guide?section=index|<slug>` 与 `POST /api/cell/frame-data`（通过桥接转发 `cell.frameData` 并接入 `CodeCellAdapter` 可选 `frameData` 钩子）；MCP 暴露 `redux://status`、`redux://instances`、`redux://guide/{section}` 资源及 `codecell_status`、`codecell_instances`、`codecell_guide`、`codecell_run`、`preview_frame`、`preview_frame_data` 工具。

**修复**

- 重构 Code Cell 桥接为支持 `instanceId` 与活跃焦点路由的多窗口连接池，加入 RFC 6455 Ping/Pong 心跳与指数退避重连，彻底消除多窗口共用 sidecar 时的 1.5 秒无限互踢风暴。
- 新增 `{ type: "cancel", id }` 取消帧传播：客户端断开、超时、MCP 取消通知或切谱/回到欢迎页均会立即中止前端沙箱与截帧队列，杜绝幽灵写入、持久 `409 busy` 与欢迎页黑屏假图。
- 主端口（默认 `47821`）补挂 `/api/cell/frame`、`/api/cell/frame-data`、`/api/cell/status`、`/api/cell/instances` 并在 `/api/health` 暴露 `aiPort`；统一 Code Cell HTTP 状态码与 JSON 错误信封（脚本执行失败走 200 结构化结果保留顶层 `logs`，超 1 MB 返回 `413 too_large`，修复 `"failed"` 错映 400 与纯文本错误）；放宽截帧像素上限至 `2,100,000` 覆盖 1080p。
- 全线增加回环 `Host` 白名单防 DNS Rebinding，敏感内部 Token 统一改走请求头 / `Sec-WebSocket-Protocol`（拒绝 URL query token），为主端口破坏性写/删与停机接口补齐内部 Token 鉴权并由前端与 Tauri 宿主自动携带；修复 `revisionSnapshot` 持锁查库与修改端口设置时立即污染活跃进程端口的问题，并放通 `npm run dev` 浏览器开发态桥接。

### English

**Added**

- Added a zero-dependency standard MCP (`2025-03-26`) server directly inside the Go local service: Streamable HTTP mounted at `/mcp` on the AI port (default `127.0.0.1:47822`), a `redux-service --mcp-stdio` stdio bridge mode, and atomic `runtime-endpoints.json` discovery metadata beside the database.
- Added read-only introspection, sectioned guide, and structured frame-data routes (`GET /api/cell/status`, `GET /api/cell/instances`, `GET /api/cell/guide?section=index|<slug>`, and `POST /api/cell/frame-data` forwarding `cell.frameData` to the optional `CodeCellAdapter` `frameData` hook) along with MCP resources (`redux://status`, `redux://instances`, `redux://guide/{section}`) and tools (`codecell_status`, `codecell_instances`, `codecell_guide`, `codecell_run`, `preview_frame`, `preview_frame_data`).

**Fixes**

- Refactored the Code Cell WebSocket bridge into a multi-window connection pool keyed by `instanceId` with active-focus routing, RFC 6455 Ping/Pong heartbeats, and exponential reconnect backoff, eliminating the 1.5 s reconnect storm across multiple windows.
- Added `{ type: "cancel", id }` cancellation propagation across HTTP disconnects, timeouts, MCP cancellation notifications, and chart close/switch transitions, preventing ghost writes, lingering `409 busy` locks, and blank welcome-screen frame captures.
- Mounted `/api/cell/frame`, `/api/cell/frame-data`, `/api/cell/status`, and `/api/cell/instances` on the main port for compatibility, exposed `aiPort` in `/api/health`, unified JSON error envelopes and HTTP status mapping (business/script failures stay HTTP 200 with top-level `logs`, >1 MB results map to `413 too_large`, `"failed"` maps to `500` instead of `400`, plain-text errors removed), and raised preview frame area limits to `2,100,000` pixels to cover 1080p.
- Hardened loopback endpoints with `Host` allowlist checks against DNS rebinding, moved internal bridge and preference credentials strictly to headers / `Sec-WebSocket-Protocol` (rejecting query-string tokens), protected destructive main-port write/delete/shutdown routes with the per-process internal token header across frontend and Tauri callers, moved `revisionSnapshot` DB reads outside the mutex, separated active process ports from next-launch port edits, and enabled the bridge in the `npm run dev` browser loop.
