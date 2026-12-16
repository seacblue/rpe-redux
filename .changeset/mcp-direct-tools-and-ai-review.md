---
"rpe-redux": minor
---

### 中文

**新增**

- 用精简的三个直接 MCP 工具替换 Code Cell：`redux_guide`、`redux_read`、`redux_edit` 由 `tools/list` 直接列出，没有可选工具组；读取统一覆盖 context（服务/文档/编辑器/审阅）与 summary/page/inspect/frame，编辑统一为 apply/undo/accept/reject，并保留窗口谱面标题、精确编辑器上下文、按拍排序的读取过滤器、统一拍数/秒数单位与多判定线过滤。
- 新增可审阅的 AI 提案流程：`redux_edit action="apply"` 自动校验，只读访问时自动改为生成待审提案；`redux_edit action="accept"|"reject"` 处理人工审阅，支持按顶层事务 section 部分接受、保存的接受范围和自动接受；待审提案在 AI 会话面板中审阅，受影响的拍区间显示在时间轴上。
- 新增 AI 会话 Inspector 与侧边栏入口，按 AI 会话文件夹分组展示请求、结构化 diff 与 AI 历史操作，支持单条撤销与整会话撤销；新增 `redux_edit action="undo"` 按 requestId / clientId / entryId 回滚 AI 编辑。

**改进**

- 移除 Workbench 脚本平行体系：删除其 SQLite/IndexedDB 存储、HTTP API、MCP 工具、脚本编辑器、草稿、fork、模板、触发器绑定与宏导出；脚本统一由 Extension 注册和提供，Inspector 仅列出并运行 Extension 脚本。精简后的 MCP 把图片渲染、媒体任务和 Extension 预览留在编辑器 UI，不纳入默认工具面。
- 数据库迁移升至 v9，并删除遗留的 `workbench_scripts` 表。

**修复**

- 修复真实谱面编辑中的读取与上下文缺口：过滤后的 notes/events 按拍排序，line summary 提供拍数范围，支持多线与秒数过滤，editor context 增加视口范围、最近编辑和撤销/重做状态。

### English

**Added**

- Replaced Code Cell with a minimal three-tool direct MCP surface (`redux_guide`, `redux_read`, `redux_edit`) listed directly by `tools/list` with no optional groups; reads cover context (service/document/editor/review) plus summary/page/inspect/frame, and edits cover apply/undo/accept/reject, retaining chart window titles, precise editor context, beat-sorted read filters, consistent beat/second units, and multi-line filtering.
- Added a reviewable AI proposal flow: `redux_edit action="apply"` validates automatically and falls back to queuing a proposal in read-only access; `redux_edit action="accept"|"reject"` handles human review, including partial acceptance by top-level transaction section, saved acceptance scopes, and automatic acceptance; pending proposals are reviewed in the AI sessions inspector and the affected beat span shows on the timeline.
- Added an AI sessions Inspector and sidebar entry that groups requests, structured diffs, and AI history operations into per-session folders, with single-operation and whole-session undo; added `redux_edit action="undo"` to roll back AI edits by requestId, clientId, or entryId.

**Improvements**

- Removed the parallel Workbench script system: deleted its SQLite/IndexedDB storage, HTTP API, MCP tools, script editor, drafts, forks, templates, trigger bindings, and macro export; scripts are now provided solely by Extensions, and the Inspector lists and runs them. Image rendering, media jobs, and Extension previews stay in the editor UI rather than the minimal MCP tool surface.
- Raised the database schema to v9 and dropped the retired `workbench_scripts` table.

**Fixes**

- Closed real-chart editing gaps: filtered notes/events are sorted by beat, line summaries expose beat ranges, multi-line and seconds filters are supported, and editor context now includes viewport range, recent edits, and undo/redo state.
