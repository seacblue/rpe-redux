---
"rpe-redux": patch
---

### 中文

**修复**

- 修复时间轴 Shift 框选会被普通左键提前结算的问题。现在第一次 Shift+左键只记录起点，只有再次 Shift+左键才会结算选区；Inspector、进度条、缩略图等时间轴外区域不会结算选区。

### English

**Fixes**

- Fixed timeline Shift marquee selections being committed by ordinary left clicks. The first Shift+left click now records only the starting point, and only a second Shift+left click commits the range; Inspector, progress-bar, thumbnail, and other non-timeline surfaces cannot commit it.
