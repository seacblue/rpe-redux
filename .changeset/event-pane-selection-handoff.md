---
"rpe-redux": patch
---

### 中文

**修复**

- 修复事件编辑面板在切换选中事件时短暂显示上一个事件内容的问题：事件与着色器检查器的视图模块在面板注册时就预加载，之后每次选中都会在点击的同一帧发布新的内容，不再等模块异步到达；模块尚未就绪时也不会再显示上一个事件的字段，而是先回到空状态。

### English

**Fixes**

- Fixed the events pane briefly showing the previously selected event: the event and shader inspector views now preload when the pane registers, so a selection publishes its content in the same frame as the click instead of waiting for an asynchronous module. While the view is still unavailable the pane falls back to its empty state instead of the previous event's fields.
