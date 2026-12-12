---
"rpe-redux": minor
---

### 中文

**新增**

- 本地服务内置标准 MCP（`2025-03-26`）支持：在 AI 回环端口（默认 `127.0.0.1:47822`）提供 `/mcp` Streamable HTTP 接口，同时支持 `redux-service --mcp-stdio` Stdio 桥接与 `runtime-endpoints.json` 端口发现。
- Code Cell 新增状态与窗口列表查询接口（`GET /api/cell/status`、`GET /api/cell/instances`）以及按章节读取的文档接口（`GET /api/cell/guide?section=index|<slug>`）；MCP 同步提供对应资源与工具（`codecell_status`、`codecell_instances`、`codecell_guide`、`codecell_run`、`preview_frame`）。

**修复**

- 支持多编辑器窗口同时连接 Code Cell 桥接，按活跃焦点或指定窗口路由请求，并加入心跳保活与指数退避重连，解决多窗口并行时的反复断连重连问题。
- 补齐请求取消传播：客户端断开、超时、MCP 取消通知或切换/关闭谱面时会精准中止对应正在执行的 Code Cell 或预览截帧任务，避免误杀并发任务、残留占用锁或截出空白预览图。
- 主端口补齐 Code Cell 兼容路由并在健康检查中上报 AI 端口，统一 JSON 错误格式与 HTTP 状态码映射，并将预览截帧上限提高到覆盖 1080p 分辨率。
- 加固本地服务安全边界：校验回环 `Host` 防御 DNS Rebinding，敏感凭证改由请求头与 WebSocket 子协议传输，统一收口主端口写操作与优雅停机的每进程写令牌鉴权，修复修改运行时端口设置影响当前活跃进程以及自定义数据库路径下优雅停机鉴权失败的问题。

### English

**Added**

- Added built-in MCP (`2025-03-26`) support in the local service, exposing Streamable HTTP at `/mcp` on the loopback AI port (default `127.0.0.1:47822`), a `redux-service --mcp-stdio` bridge mode, and `runtime-endpoints.json` endpoint discovery.
- Added Code Cell status and connected-window routes (`GET /api/cell/status`, `GET /api/cell/instances`) plus sectioned guide reads (`GET /api/cell/guide?section=index|<slug>`), alongside matching MCP resources and tools (`codecell_status`, `codecell_instances`, `codecell_guide`, `codecell_run`, `preview_frame`).

**Fixes**

- Added multi-window Code Cell bridge pooling with active-focus and per-window routing, WebSocket ping/pong heartbeats, and exponential reconnect backoff, eliminating reconnect storms when multiple editor windows share one local service.
- Added end-to-end cancellation propagation across client disconnects, timeouts, MCP cancellation notifications, and chart close or switch transitions, aborting only the targeted Code Cell run or frame capture without disturbing concurrent runs or returning blank frames.
- Mounted Code Cell compatibility routes on the main port, exposed `aiPort` in `/api/health`, unified JSON error envelopes and HTTP status mapping, and raised preview frame resolution limits to cover 1080p.
- Hardened local service security with loopback `Host` validation against DNS rebinding, header and WebSocket subprotocol credential delivery, per-process write-token authentication across mutating main-port and shutdown routes, active-port isolation when editing next-launch port settings, and correct token-directory lookup when `REDUX_SERVER_DB` points outside the default data directory.
