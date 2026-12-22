# API 清单与冗余分析

基线：main/origin-main = 812d3891cac37cfc95e89b4c6fd021bdc49f8285；worktree：D:/project/WIP/RPE-Redux-api-audit；分支：api-audit。

## 数量

- Host facade：24 个根 handle，见 src/core/api/index.ts。
- Tauri IPC：93 个已注册 command，见 src-tauri/src/main.rs:123-216。
- Go 主 HTTP：43 个 method+path，见 src/backend/internal/httpapi/api.go:147-189。
- project backup：6 个路径，见 src/backend/internal/httpapi/backup_api.go:14-118。
- Extension registry：118 个 facade 方法 + 50 个 context 方法 + 6 个 MCP extra = 174，见 src/core/extensions/methodRegistry.ts:135-449。
- MCP tools/list：redux_guide、redux_read、redux_edit、redux_script 四个聚合工具。

## Go HTTP 完整路径

GET /api/health；POST /api/intake/classify；GET /api/mcp/endpoint；POST /api/shutdown；GET /api/instances；POST /api/instances/register；POST /api/instances/heartbeat；POST /api/instances/leave；POST /api/instances/clear；POST /api/occupancy/acquire；POST /api/occupancy/release；POST /api/occupancy/clear-backend；POST /api/occupancy/reconcile。
GET/POST /api/projects；GET /api/projects/{id}；GET /api/projects/{id}/summary；PATCH/DELETE /api/projects/{id}；POST /api/projects/{id}/commit；POST /api/projects/{id}/commit/begin；PUT /api/projects/{id}/commit/{sessionId}/chart；POST /api/projects/{id}/commit/{sessionId}/finish；GET /api/projects/{id}/chart/stream；GET /api/projects/{id}/chart/lines；POST /api/projects/{id}/duplicate。
GET /api/assets/{hash}；GET/POST /api/projects/{id}/assets；GET /api/projects/{id}/assets/{name...}；GET/POST /api/projects/{id}/revisions；GET/DELETE /api/revisions/{id}；GET/POST /api/projects/{id}/snapshots；GET/DELETE /api/snapshots/{id}；POST /api/snapshots/{id}/restore；GET /api/preferences；GET /api/preferences/endpoint；PUT /api/preferences；POST /api/maintenance/checkpoint。
Backup：GET /api/project/backups/status；POST /api/project/backups/snapshots；GET /api/project/backups/commits；POST /api/project/backups/restore；POST /api/project/backups/verify；POST /api/project/backups/compact。
MCP：GET /api/mcp/endpoint、GET /api/mcp/calls、WebSocket GET /api/mcp/bridge、/mcp 的 GET/POST/DELETE。协作 listener：GET /health、WebSocket / 与 /rooms...。

## Host facade namespace

settings、shortcuts、toolbar、sidebar、contextMenu、values、playback、project、selection、document、chart、beats、schema、transaction、diagnostics、extensions、hitTest、preview、theme、help、extendFields、scripts。
各 namespace 的方法以对应 src/core/api/*.ts 为准；下面列出当前最常用的深层接口。

## 三层 API 目录

完整逐接口报告（含 capability、风险、写入性、调用示例、Tauri IPC、Go HTTP 和 MCP 清单）见 [`docs/api-audit-report-zh.md`](docs/api-audit-report-zh.md)，可用 `npm run audit:api` 重新生成。

插件可直接使用完整的 `preview` 读取面：`preview.snapshot`、`preview.frame`、`preview.frameData`、`preview.subscribe`，以及 `hitTest.geometry`；它们统一受 `preview.read` 控制，不再是 MCP/cell 专用接口。运行时着色器与临时音符字段通过顶层 `shader` handle 提供，受 `preview.shader` 控制。

`extension.services` 用于插件之间提供、发现、调用和监听服务/数据服务；`extension.assets` 用于读取当前插件 manifest 声明的包内资源（名称、信息、字节和数据 URL）。它们统一属于插件命名空间，不允许绕过 capability 访问任意宿主资源。

三层目录由 `src/core/api/layers.ts` 固定维护，并由启动断言和测试保持严格子集关系：

```text
SCRIPT_API ⊆ PLUGIN_API ⊆ GLOBAL_API
```

- `GLOBAL_API`：完整 `redux` facade，包含 `extensions` 和宿主脚本管理 `scripts`。
- `PLUGIN_API`：`gateExtensionApi` 允许插件看到的 facade，包含谱面、项目、选择、播放、界面、值、预览、帮助和扩展字段入口，不包含宿主管理。
- `SCRIPT_API`：独立脚本入口，只包含 `chart`、`selection`、`transaction`、`beats`、`schema` 和 `version`；脚本可以使用 `ui.notice` 提示，但不能注册插件界面或管理其他插件。

method registry 同时记录每个方法的固定 layer。清单不由 manifest、脚本声明或运行时授权动态生成；capability 只负责在固定入口执行前开关检查。

## 当前公共 facade 速览

- `redux.chart`：`inspect`、`state`、`range`、`read`、`resources`、`lineGroups`、`line`、`parentId`、`note`、`event`。`read(collection, options?)` 返回完整集合；分页、cursor、offset、limit 和 hasMore 都是内部实现细节，`read("lines", { projection: "summary" })` 返回判定线摘要。
- `redux.beats`：`add`、`subtract`、`addFraction`；`redux.schema.get(kind?)` 返回 chart、transaction 或 script schema。
- `redux.transaction`：`preview`、`apply`、`cancel`、`history`、`undo`、`redo`、`undoSelf`。写入统一经过可预览、可取消、可冲突检测的事务契约。
- `redux.document`：`state`、`create`、`openPath`、`openBytes`、`save`、`close`；文件路径、格式和保存策略由 document contract 管理。
- `redux.preview`：预览帧、帧数据、异步媒体 render/job/cancel/artifact；媒体任务复用预览渲染管线。
- `redux.selection`、`redux.playback`、`redux.hitTest`：选区读取与编辑、播放状态/seek/rate、时间线与预览坐标命中测试。
- `redux.project`、`redux.values`、`redux.settings`：显式 id 的 Project 文档列表/资源/修订、ValueHandle 读取与订阅、设置读取/更新/重置/订阅。
- `redux.extensions`、`redux.help`、`redux.diagnostics`、`redux.theme`：Extension 状态与订阅、帮助/指南、诊断、主题状态与 `theme.layout.anchors()`。
- `redux.layout`：只读 `anchors`，以及 `presets`、`register`、`apply`、`active` 驱动的布局预设（`ui.layout` 能力）。
- `redux.extendFields`：`list`、`register`、`unregister`；Extension context 侧使用同一组 owner-scoped 方法。字段定义带 `objectKind: "note" | "event" | "judgeLine"`，并按对象类型隔离同名字段。插件拥有的字段在 note Inspector 和批量编辑标签上显示虚线下划线，悬停/聚焦 tooltip 显示 owner。
- `redux.scripts`：`register`、`run`、`list`、`preview`、`unregister`、`subscribe`；Extension context 侧仍可使用 `scripts.register`。脚本语言与 compiler 位于 `src/core/scripts/`。

顶层还包括 `settings`、`shortcuts`、`toolbar`、`sidebar`、`contextMenu`、`values`、`playback`、`project`、`selection`、`document`、`chart`、`beats`、`transaction`、`diagnostics`、`extensions`、`hitTest`、`preview`、`shader`、`theme`、`layout`、`help`、`extendFields`、`scripts`、`schema`；不存在 `redux.media`、`redux.workspace`、`redux.recipe`、`redux.persistence` 或 `redux.noteFields`。

## 冗余结论

1. 已删除同语义的 GET /api/instances 与 POST /api/instances/prune 重复面；当前只保留 GET /api/instances 查询。
2. 已删除 redux.recipe host facade、SDK/Extension registry 注册、capability gate、弃用表和专属测试；脚本内部的 declarative recipe 词汇仍保留，因为它不是 host API。
3. 有意重叠：单请求 commit 与 streamed commit 是 payload 大小兼容；project full/summary 是投影；chart stream/lines 是不同读取形态；revisions/snapshots/project backups 是不同对象范围；hash/name assets 是不同寻址；chart.metadata、chart.lines、chart.notes、chart.events 是保留的稳定便利读取器，同时由 chart.read 提供统一集合读取；media 是 preview 的 job 包装。
4. `PackageChartApi` 保留 `chart.inspect`，而 `beats` 与 `schema` 作为根 handle 暴露；`capabilityGate` 构造的 `values.getHandle`、`byId.snapshot`、`byId.subscribeAll` 仍属于 host-only，不应误写进 Extension package registry。

## 建议顺序

instances/prune 与 recipe 已移除；旧 workspace shader 与 persistence 公共链及其遗留实现已移除，运行时预览着色器由新的 `redux.shader` / `preview.shader` 提供；noteFields 已泛化为 extendFields；脚本语言与 compiler 已迁入 core/scripts，Extension 只保留适配器与生命周期。字段来源标记由前端共享标签 seam 统一处理。
