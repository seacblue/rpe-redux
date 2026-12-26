---
"rpe-redux": patch
---

### 中文

**改进**

- 重做脚本流程拖拽反馈：目标层会高亮该层全部 sibling 的完整连接段，拖动源节点保留原位占位与真实兄弟连接关系。
- 落点虚线现在对齐目标 step 的层级间距，左端使用短竖线标记，并为根层 `layer 0` 在最左侧预留可命中的空白区域。

**修复**

- 修正嵌套层、根层和最左侧 rail 的拖放命中范围，避免鼠标向左拖动时丢失目标层级。

### English

**Improvements**

- Reworked script-flow drag feedback so the target layer highlights every sibling's complete connector segments while the dragged source keeps its original placeholder and sibling connections.
- Aligned the dashed drop preview with the target step's layer gap, added a short vertical marker at its left edge, and reserved a drop area to the far left of root `layer 0`.

**Fixes**

- Fixed nested, root, and far-left rail hit testing so dragging left no longer loses the intended target layer.
