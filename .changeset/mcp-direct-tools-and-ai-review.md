---
"rpe-redux": minor
---

### 中文

**新增**

- 用直接 MCP 工具面替换 Code Cell：默认只暴露精简核心工具与 `redux_tools`，可按需启用 preview、inspect、extensions 工具组；支持流式工具列表通知、窗口谱面标题、精确的编辑器上下文与按拍排序的谱面读取过滤器，并统一拍数/秒数单位与多判定线过滤。
- 新增可审阅的 AI 提案流程：`redux_chart_propose`、`redux_proposal_accept`、`redux_proposal_reject`，支持按顶层事务 section 部分接受；提案在右上角进度条以 AI 徽标和浅黄色区间显示，对应 timeline beat 以浅黄色高亮。
- 新增 AI 会话 Inspector 与侧边栏入口，按 AI 会话文件夹分组展示请求、结构化 diff 与 AI 历史操作，支持单条撤销与整会话撤销；新增 `redux_undo_ai` 按 requestId / clientId / entryId 回滚 AI 编辑。

**改进**

- 移除 Workbench 脚本平行体系：删除其 SQLite/IndexedDB 存储、HTTP API、MCP 工具与可选工具组、脚本编辑器、草稿、fork、模板、触发器绑定与宏导出；脚本统一由 Extension 注册和提供，Inspector 仅列出并运行 Extension 脚本，MCP 保留 `extension_scripts` 列表与 detached 预览。
- 数据库迁移升至 v9，并删除遗留的 `workbench_scripts` 表。

**修复**

- 修复真实谱面编辑中的读取与上下文缺口：过滤后的 notes/events 按拍排序，line summary 提供拍数范围，支持多线与秒数过滤，editor context 增加视口范围、最近编辑和撤销/重做状态。

### English

**Added**

- Replaced Code Cell with a direct MCP tool surface: the default list keeps only slim core tools plus `redux_tools`, with opt-in preview, inspect, and extensions groups; added streamed tool-list notifications, chart window titles, precise editor context, beat-sorted chart read filters, and consistent beat/second units with multi-line filtering.
- Added a reviewable AI proposal flow with `redux_chart_propose`, `redux_proposal_accept`, and `redux_proposal_reject`, including partial acceptance by top-level transaction section; pending proposals appear in the top-right progress bar with an AI badge and pale-yellow span, while matching timeline beats are highlighted in pale yellow.
- Added an AI sessions Inspector and sidebar entry that groups requests, structured diffs, and AI history operations into per-session folders, with single-operation and whole-session undo; added `redux_undo_ai` to roll back AI edits by requestId, clientId, or entryId.

**Improvements**

- Removed the parallel Workbench script system: deleted its SQLite/IndexedDB storage, HTTP API, MCP tools and optional group, script editor, drafts, forks, templates, trigger bindings, and macro export; scripts are now provided solely by Extensions, the Inspector lists and runs Extension scripts only, and MCP keeps `extension_scripts` listing and detached previews.
- Raised the database schema to v9 and dropped the retired `workbench_scripts` table.

**Fixes**

- Closed real-chart editing gaps: filtered notes/events are sorted by beat, line summaries expose beat ranges, multi-line and seconds filters are supported, and editor context now includes viewport range, recent edits, and undo/redo state.
