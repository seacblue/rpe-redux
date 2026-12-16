---
"rpe-redux": patch
---

### 中文

**修复**

- 让 MCP 权限档位真正约束运行时：`read` 模式不再直接写入，`apply` 转为待审提案，提案接受与已应用编辑撤销返回 `disabled`；关闭 MCP 后不再允许 AI 撤销修改当前谱面。
- 协作房间打开时拒绝 AI 写入、提案创建与接受、Extension 预览、媒体渲染和离屏帧捕获，同时保留读取与放弃待审提案；房间只读角色仍然拒绝写入。
- sidecar 只把图表和预览调用路由到已上报 `mcpEnabled` 的编辑器窗口，显式指定已关闭 MCP 的窗口时返回 `disabled`；guide、schema 与提案拒绝仍可到达窗口。
- 拒绝非法的 `undo` 选择器，避免 `requestId`/`clientId`/`entryId` 类型错误时回退为“撤销最新 AI 编辑”；提案接口也校验收到的 fingerprint 类型。
- 补全 `redux://schema/transaction` 与 MCP guide 的事件编辑说明：列出事件轨道、基础/扩展层规则、插入格式和合法示例，并为事件层/类型校验补充可读消息，使无源码上下文的 AI 能依据返回内容完成改谱。
- 将 MCP 审阅入口收进 Inspector 的 AI 会话面板：移除进度卡上方带边框的浮动审阅条，待审请求以无外圈的嵌入样式显示在所属 AI 会话中；新提案出现时在左下角弹出 toast 提醒。
- 补全 `easingType` 缓动预设文档：schema、MCP guide 与类型注释完整列出 1–29 的 In/Out/InOut 名称与方向，并说明“用 out”该选哪些编号。
- 为 `/mcp` 增加客户端鉴权：内部编辑器桥令牌之外，另生成持久的客户端令牌（`mcp-client-token.json`），缺失或错误令牌返回 401 `unauthorized`；设置页复制的 MCP JSON 配置自带 `Authorization: Bearer` 请求头，`--mcp-stdio` 自动读取令牌并随请求发送。
- 重做 AI 会话 Inspector：会话标题与分组（待审阅 / 审阅记录 / 修改记录），请求与操作改为无背景的紧凑分隔行，`+` / `~` / `-` 分色显示，去掉分节蓝框，按钮改为「接受」，标出受影响判定线与数量并支持一键跳转；新增可持久化的 AI 提案接受范围（单次、本 AI 上下文、整张谱面、全局），可在设置和请求行中调整并支持自动接受。
- 在 AI 会话面板中新增调用记录视图：显示每次 MCP 调用的耗时、请求与返回摘要、进行中/成功/错误状态，可在时间轴上拖动选择子时间窗口并只查看窗口内调用，支持分页与还原；侧边车保留最近 160 条有界调用日志。
- 将 MCP 工具面精简为 `redux_guide`、`redux_read`、`redux_edit` 三个直接工具，不保留旧别名或可选工具组；提案的待审数据并入 `redux_read view="context"` 的 `review`，`apply` 自动校验并在只读模式下转为待审提案，`undo` 无选择器时优先取消待审提案、否则撤销最新 AI 修改；guide 改为按 `##`/`###` 分节，说明窗口重叠、alpha 可见性、速度/重叠与 `frame` 视图等通用语义。
- 继续删去重复的对外 MCP API：`redux_read view="context"` 不再返回服务/窗口 `status`，`inspect` 固定为结构诊断并删除 `checks`/`density` 调参与密度启发式，移除重复的 `redux://status`、`redux://instances` 与 guide resources，只保留 chart/transaction schema resources。

### English

**Fixes**

- Enforced the MCP access-mode tier at runtime: `read` no longer applies edits directly, `apply` queues a proposal instead, and proposal acceptance/applied-edit undo return `disabled`; turning MCP off no longer leaves AI undo able to mutate the open chart.
- Refused AI writes, proposal create/accept, Extension previews, media rendering, and offscreen frame capture while a collaboration room is open, while keeping reads and pending-proposal rejection available; a room viewer role still cannot write.
- Routed chart and preview calls only to editor windows that report `mcpEnabled`, returned `disabled` for an explicit instance whose MCP access is off, and kept guide, schema, and proposal rejection reachable without consent.
- Rejected malformed `undo` selectors so a mistyped `requestId`/`clientId`/`entryId` cannot fall back to “undo the newest AI edit”, and validated the fingerprint type accepted by the proposal endpoints.
- Expanded `redux://schema/transaction` and the MCP guide with event-editing details: event track names, base/extended layer rules, insert shape, and valid examples, plus readable validation messages for layer and track errors so an AI without source context can complete chart edits from MCP output alone.
- Moved MCP proposal review into the Inspector's AI sessions pane: removed the bordered floating bar over the transport card, embedded pending review controls without an outer ring in their AI session, and added a lower-left toast when a new proposal arrives.
- Documented the full `easingType` preset table across the schemas, MCP guide, and type comments: all 29 In/Out/InOut names and directions, plus which presets to pick for an “out” feel.
- Added MCP client authentication: alongside the internal editor-bridge token, `/mcp` now requires a persistent client token stored in `mcp-client-token.json` and returns HTTP 401 `unauthorized` when it is missing or wrong. The Settings MCP JSON config includes the `Authorization: Bearer` header, and `--mcp-stdio` discovers and sends the token automatically.
- Rebuilt the AI sessions inspector with clear session headings and pending/review/edit groups, background-free compact divided rows, colored diff counts, no blue section box, an Accept label, affected judge-line summaries, and one-click jump; added persisted acceptance scopes (once, this AI context, this chart, global) adjustable in Settings and rows with automatic acceptance for trusted scopes.
- Added an AI call activity view to the AI sessions panel with per-call duration, request/response previews, in-flight/ok/error states, a draggable time-window filter with reset and pagination; the sidecar keeps a bounded log of the latest 160 calls.
- Reduced the MCP surface to three direct tools (`redux_guide`, `redux_read`, `redux_edit`) with no legacy aliases or optional tool groups; pending-proposal data is in `redux_read view="context"`'s `review`, `apply` validates automatically and falls back to a reviewable proposal in read-only access, and selector-less `undo` cancels a pending proposal before rolling back the newest applied AI edit; split the guide into `##`/`###` sections and documented generic overlap, alpha visibility, speed/overlap, and `frame` view semantics.
- Removed duplicate public MCP API: `redux_read view="context"` no longer returns service/window `status`, `inspect` is a fixed structural diagnostic with no `checks`/`density` tuning or density heuristic, and the duplicate `redux://status`/`instances`/guide resources are gone, leaving only the chart and transaction schema resources.
