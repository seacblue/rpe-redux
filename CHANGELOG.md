# Changelog

User-visible changes for the current release. Chinese first, English second. The release workflow publishes this section as the GitHub release body, and the desktop changelog shows the section that matches the interface language.

Inside either language section the notes may use inline annotations: `@name` credits a GitHub user (rendered bold and underlined), `<red>text</red>` colours a run of text, and backticks render inline code. Triple-backtick fences render multiline code blocks with an optional language label; code content is shown literally. The colour tag name may be `accent`, `red`, `yellow`, `green`, `blue`, `purple`, or `gray`. Each resolves through the active theme, so write the name rather than a hex value. GitHub drops the unknown colour tag, so the release page still reads as plain words.

Contributor credits are generated from the Changesets. A Changeset names them in a language-neutral `### Contributors` block, and one without that block credits the human author of the pull request that added it; bots, maintainers, and logins the note already names are left out. The release closes the change's last bullet with the names and ends each language section with a contributor category (`贡献者` / `Contributors`).

## 1.0.22

### 中文

**新增**

- 脚本页新增本地脚本与文件夹树、实时命名校验、只读工作台入口，以及脚本参数的空闲判定线模式和判定线跳转 HUD。
- MCP 统一为 `redux_guide`、`redux_read`、`redux_edit` 三个直接工具，新增可审阅的 AI 提案、AI 会话 Inspector、按请求回滚和脚本声明式桥接能力。
- Extension 脚本工作台恢复按扩展分组的只读预览、参数和运行记录；脚本步骤与表达式的公开 SDK 类型同步完善。

**改进**

- 合并脚本列表与工作台，统一脚本页面、文件夹展开状态、行间距、点击目标和 Inspector 标题栏行为。
- 统一表单不完整状态和错误定位反馈，覆盖编辑器、扩展安装、备份、MCP、快捷键、皮肤和脚本表单。
- 统一判定线、素材、脚本树、Inspector、侧栏和工具栏的行高、对齐、滚动条、按钮命中区与缩放表现。
- 简化 `forEach` 脚本步骤，只保留选择区和整张谱面的判定线、音符、事件六类内置集合，并自动生成循环变量。
- 设置和快捷键支持搜索别名；共享图表、媒体校验、流式处理和 SQLite schema 实现，减少浏览器、桌面与服务端分叉。
- 项目 SQLite schema 标记统一改为 UTC 日期格式，旧版 1–9 schema 继续原地迁移；下一版仍按 patch 版本发布。
- 删除插件顶层 `assets`、`services` API，统一收拢到 `extension.assets` 和 `extension.services`；`preview.frame`、`preview.frameData`、`hitTest.geometry` 对插件开放并继续受 capability gate 保护。
- MCP 访问策略、客户端鉴权、协作房间门禁、提案审阅、调用记录、schema/guide 文档和 `easingType` 预设表全面统一。
- MCP、Workbench、宏录制器、脚本触发器和旧脚本存储的重复体系收拢或移除，脚本统一由 Extension 提供。

**修复**

- 修复侧栏滚动与居中、按钮按压位移、判定线选择器布局、表单校验闪烁和无效字段定位问题。
- 修复 MCP 写入、提案接受/撤销、非法 undo selector、协作房间写入和关闭 MCP 后仍可撤销的问题。
- 修复真实谱面读取过滤、事件/音符排序、编辑器上下文、脚本运行和扩展预览相关边界问题。

### English

**Added**

- Added a local Scripts and folders tree with live name validation, a read-only workbench entry, idle judge-line allocation, and a judge-line jump HUD.
- Replaced the MCP surface with three direct tools (`redux_guide`, `redux_read`, and `redux_edit`), adding reviewable AI proposals, the AI sessions Inspector, request-scoped undo, and a declarative script bridge.
- Restored the Extension script workbench with per-Extension grouping, read-only previews, parameters, and recent runs, and completed the public SDK types for script steps and expressions.

**Improvements**

- Merged the Scripts list and workbench into one page, and unified folder persistence, row spacing, click targets, and Inspector header behavior.
- Unified incomplete-form states and invalid-field feedback across editor, Extension installation, backup, MCP, shortcut, skin, and script forms.
- Unified row heights, alignment, scrollbars, hit targets, and scaled presentation across judge-line, asset, Scripts, Inspector, sidebar, and toolbar surfaces.
- Simplified `forEach` steps to six built-in selection or whole-chart collections for lines, notes, and events, with automatic loop-variable derivation.
- Added search-only aliases for settings and shortcuts, and consolidated shared chart/media validation, streaming, and SQLite schema code across browser, desktop, and service implementations.
- Changed the Project SQLite schema marker to the UTC date format while preserving in-place migration from schema versions 1–9; the next release remains a patch release.
- Removed top-level plugin `assets` and `services` APIs in favor of `extension.assets` and `extension.services`; exposed `preview.frame`, `preview.frameData`, and `hitTest.geometry` to plugins under the existing capability gate.
- Unified MCP access policy, client authentication, collaboration-room gates, proposal review, call activity, schema/guide documentation, and the full `easingType` preset table.
- Removed or consolidated duplicate Workbench, macro-recorder, script-trigger, and legacy script-storage systems so scripts are provided by Extensions.

**Fixes**

- Fixed sidebar scrolling and centering, button press shifts, judge-line selector layout, validation flashes, and invalid-field targeting.
- Fixed MCP writes, proposal accept/undo behavior, malformed undo selectors, collaboration-room writes, and edits remaining available after MCP is disabled.
- Fixed filtered chart reads, event/note ordering, editor context, script execution, and Extension preview boundary cases.
