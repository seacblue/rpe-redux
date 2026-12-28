---
"rpe-redux": patch
---

### 中文

**修复**

- 侧边栏的上下滚动箭头现在以整个侧边栏为定位基准，左右铺满并贴合侧边栏的上下边缘，不再被内层滚动区域的留白限制。
- 向下滚动箭头显示时，音量按钮让出底部槽位；滚动到底或没有溢出后，音量按钮恢复显示。

### English

**Fixes**

- Anchor the sidebar's top and bottom scroll affordances to the full rail so they span its width and meet its outer edges instead of sitting inside the padded scroll viewport.
- Yield the audio trigger's bottom slot while the down-scroll affordance is shown, then restore it once the rail reaches its end or no longer overflows.
