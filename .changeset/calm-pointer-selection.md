---
"rpe-redux": patch
---

### 中文

**修复**

- 修复多选音符或事件后，普通点击其中一个对象无法收敛为单选的问题；同时保留拖动整组选区和 Ctrl 多选行为。
- 简化批量 Bézier 字段的统一处理，减少交互层对具体字段的硬编码耦合。

### English

**Fixes**

- Fix plain clicks on selected notes or events so a multi-selection collapses to the clicked object, while group dragging and Ctrl selection remain intact.
- Simplify the shared batch Bézier field handling to reduce hard-coded coupling in the interaction layer.
