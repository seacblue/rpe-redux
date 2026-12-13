---
"rpe-redux": patch
---

### 中文

**修复**

- 修复选中大量音符时 Inspector 与批量编辑的卡顿：面板外壳重绘不再重绘每一个已挂载的面板，批量编辑的计划不再为每个对象做一次深拷贝，来源对象的“是否改变”比较也不再对每个计划对象做 JSON 往返。

**新增**

- 新增 `npm run benchmark:inspector`，在多种选区规模下测量一次选区发布给 Inspector 带来的同步开销。

### English

**Fixes**

- Fixed Inspector and batch-edit stalls when a large selection is active: a frame repaint no longer re-renders every mounted pane, the batch plan no longer deep-clones each object, and the "did it change" pass no longer JSON-round-trips every planned object.

**Added**

- Added `npm run benchmark:inspector`, which measures the synchronous Inspector cost of one selection publication across selection sizes.
