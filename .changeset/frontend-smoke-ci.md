---
"rpe-redux": patch
---

### 中文

**改进**

- 前端与设计层不再维护单元测试，改由浏览器开发循环和端到端桌面 smoke 套件验证；`npm run check` 新增测试边界检查，CI 在每次推送和 PR 时都会于 Windows 上构建 debug 桌面端并运行完整 smoke 套件。
- 新增 `npm run smoke:browser`，用真实 Chrome 在浏览器开发循环中运行同一组体验 journey；体验套件新增完整谱面编辑闭环，覆盖判定线、音符、事件、层级、选择与框选、多线编辑、批量编辑、克隆、曲线音符和曲线轨迹。

**修复**

- 并发读取谱面的不同集合（判定线、音符、事件）不再因匿名请求共用标识而误报过期读取。
- 多选批量编辑的克隆面板不再被下方通道区块遮挡，目标判定线与增量字段可以正常点击和输入。
- 关闭设置窗口后重新打开会保留当前搜索文本与结果集。

### English

**Improvements**

- Frontend and design modules no longer carry unit tests and are verified in the browser loop and the end-to-end desktop smoke suite; `npm run check` adds a test boundary check, and CI builds the debug desktop app and runs the full smoke suite on Windows for every push and pull request.
- `npm run smoke:browser` runs the same experience journeys against the browser development loop in real Chrome; the experience suite adds a complete chart editing workflow covering judge lines, notes, events, layers, selection and marquees, multi-line editing, batch editing, cloning, curve notes, and curve trajectories.

**Fixes**

- Concurrent chart reads of different collections (judge lines, notes, and events) no longer report stale reads because anonymous requests shared one identifier.
- The clone panel in the multi-select batch editor is no longer covered by the channel sections below it, so the target lines and increment fields can be clicked and typed into.
- Closing and reopening the settings window keeps the current search text and result set.
