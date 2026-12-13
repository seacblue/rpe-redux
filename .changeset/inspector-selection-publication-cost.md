---
"rpe-redux": patch
---

### 中文

**修复**

- 修复选中大量音符时 Inspector 与批量编辑的卡顿：面板外壳重绘不再重绘每一个已挂载的面板，批量编辑的计划不再为每个对象做一次深拷贝，来源对象的“是否改变”比较也不再对每个计划对象做 JSON 往返。
- 修复选中 1–4 个物件时的侧边栏卡顿：音符属性表单不再因为选择范围变宽就整表卸载重建，焦点物件与草稿都能保留。
- 框选或按住左键拖动（绿线）改变选区时，批量编辑的虚影不再每个动画帧重算一遍整批计划，而是在手势结束后按最终选区计算一次。

**改进**

- 分段控件的选中滑块与输入框的滑轨装饰共用一次布局读取：同一次提交里挂载或更新的控件只触发一次强制布局，而不是每个控件各触发一次。

**新增**

- 新增 `npm run benchmark:inspector`，在多种选区规模下测量一次选区发布给 Inspector 带来的同步开销。

### English

**Fixes**

- Fixed Inspector and batch-edit stalls when a large selection is active: a frame repaint no longer re-renders every mounted pane, the batch plan no longer deep-clones each object, and the "did it change" pass no longer JSON-round-trips every planned object.
- Fixed the sidebar stall when only one to four objects are selected: the note property form is no longer unmounted and rebuilt just because the selection widened, so its focus and draft survive.
- While a marquee or a left-button sweep changes the selection, the batch preview no longer replans the whole batch every frame; it plans once for the final selection when the gesture ends.

**Improvements**

- The segmented thumb and the input track decoration now share one layout read, so the controls a commit mounts or updates force a layout once instead of once per control.

**Added**

- Added `npm run benchmark:inspector`, which measures the synchronous Inspector cost of one selection publication across selection sizes.
