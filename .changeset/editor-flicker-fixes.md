---
"rpe-redux": patch
---

### 中文

**修复**

- 修复从谱面库打开谱面时的「空白一帧再闪出骨架」：加载卡不再在文档刚装好时就被关闭，而是保留到工作区入场动画真正结束（由渲染工作区的组件发布 settled 信号，而不是猜一个固定时长）再收起，透明阶段始终被卡片盖住。
- 修复事件编辑面板切换选中事件时短暂显示上一个对象：事件与着色器检查器的视图模块在面板注册时预加载，之后每次选中都在点击的同一帧发布新内容；模块尚未就绪时先回到空状态，而不是显示别的对象。
- 修复分段控件（例如批量编辑的「编辑 / 克隆」）第一次出现时选中填充从零宽长出来的动画：隐藏状态下测到的零尺寸不再发布，首次落位也不参与过渡，直接按最终尺寸填满。

### English

**Fixes**

- Fixed the blank-then-flash arrival when a chart opens from the library: the loading card no longer closes the moment the document is installed. It stays up until the workspace entrance has actually finished, signalled by the component that renders the workspace instead of a fixed duration, so the transparent phase is always covered.
- Fixed the events pane briefly showing the previously selected object: the event and shader inspector views preload when the pane registers, so a selection publishes in the same frame as the click; while a view is still unavailable the pane falls back to its empty state instead of another object's fields.
- Fixed the segmented control's selected fill growing in from nothing the first time the control appears (for example the 编辑 / 克隆 switch in batch editing): a zero measurement taken while the pane is hidden is ignored, and the first placement paints at its final size without a transition.
