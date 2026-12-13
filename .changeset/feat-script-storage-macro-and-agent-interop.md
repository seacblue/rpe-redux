---
"rpe-redux": minor
---

### 中文

**新增**

- 本地 Go/SQLite 服务新增 `workbench_scripts` 持久化表与版本化 HTTP CRUD/批量导入接口（`GET/PUT/DELETE /api/workbench-scripts`、`POST /api/workbench-scripts/import`），全部写/删/导入接口受内部 Token 鉴权保护；前端首次启动自动无损迁移旧 `localStorage` 工作台脚本（保留只读备份键与迁移标记），无后端 Web 环境自动降级至 IndexedDB，并在不可用时显式上报非持久化内存状态。
- 脚本工作台内置本地脚本实时同步注册到统一 `scriptRegistry`（`workbench-local` 命名空间），在工作台与脚本面板均支持直接运行，并在运行草稿时通过 `programOverride` 真实执行当前编辑中的声明式步骤。
- Go 内置零依赖 MCP 服务器与宿主 `core/api/scripts` 新增工作台脚本互通工具（`workbench_scripts_list`、`workbench_script_get`、`workbench_script_compile`、`workbench_script_save`、`workbench_script_preview`），支持受“允许执行代码”总开关与设置页“允许 AI 保存工作台脚本”独立开关门禁保护的离线读取、真实声明式编译器静态校验、Detached Plan 渲染预览与结构化差异、编译通过校验及保存后跨窗口实时刷新通知。
- 宏录制器升级为结构化可序列化 `MacroActionPayload` 录制引擎，新增主侧栏与工具栏入口、单事务参数化一键回放（支持拍数偏移与目标判定线覆写，可一次 `Ctrl+Z` 完整撤销）、一键转换为声明式工作台脚本并打开、桌面端原生另存为导出与宏 JSON 导入。

**修复**

- 修复宏录制过程中撤销操作时录制列表残留已撤销步骤的问题，以及切换谱面时静默清空未保存录制草稿的问题。
- 修复 Web 端导出宏 JSON 时同步 `URL.revokeObjectURL` 可能触发空下载的竞态问题。

### English

**Added**

- Added SQLite `workbench_scripts` persistence and versioned HTTP CRUD/import endpoints (`GET/PUT/DELETE /api/workbench-scripts`, `POST /api/workbench-scripts/import`) to the local Go service with internal write-token protection. Frontend startup performs a one-time lossless migration from legacy `localStorage` workbench scripts (preserving a read-only backup key and migration marker), falls back to IndexedDB when no backend service is running, and surfaces explicit non-durable memory status if IndexedDB is unavailable.
- Synchronized workbench-authored local scripts into `scriptRegistry` under the `workbench-local` namespace so they can be executed directly from both Script Studio and the Scripts panel, and wired edited workbench drafts through `programOverride` during execution.
- Added controlled Script Workbench <-> Agent/MCP interoperability tools (`workbench_scripts_list`, `workbench_script_get`, `workbench_script_compile`, `workbench_script_save`, `workbench_script_preview`) and the `redux.scripts` host facade gated by the code-execution toggle and a dedicated Settings toggle for AI workbench script writes, with offline SQLite reads, real declarative static compilation, side-effect-free Detached Plan previews, compile-before-save enforcement, and real-time cross-window refresh notifications.
- Upgraded the Macro Recorder with serializable `MacroActionPayload` capture, dedicated sidebar and toolbar entries, single-transaction parameterized replay (beat offset and target judge-line override, undone in one `Ctrl+Z`), one-click conversion to declarative workbench scripts, native desktop save dialogs for export, and macro JSON import.

**Fixes**

- Fixed macro recording keeping stale steps after `Undo` and silently clearing unsaved macro drafts when switching charts.
- Fixed Web macro JSON exports revoking the object URL synchronously before the browser download begins.
