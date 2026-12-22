---
"rpe-redux": minor
---

### 中文

**修复**

- 切换判定线时，判定线「类型」分段开关的选中滑块在首次绘制前同步测量，不再先出现一帧没有填充、随后才跳出的闪烁。
- 检查器滚动区域（单栏页与上下分栏页）在属性表单因快照刷新而重挂载时保留并恢复用户原来的滚动位置，切换「跟随父线旋转」等属性不再把 scrollY 移回顶部；该保护覆盖所有使用这两个检查器页容器的表单。
- 校正网格开关名称：切换纵向网格对应 `gridCount`（`snapX`）及其快捷键，切换横向网格对应 `division`（`snapY`）及其快捷键；图标、实际轴行为与中英文文案保持一致。

### English

**Fixes**

- When switching judge lines, the type segmented control now measures its selected thumb synchronously before first paint, so it no longer flashes one frame without a fill.
- Inspector scroll regions (single-page and split pages) retain and restore the user's scroll offset while a property form remounts for a snapshot revision. Toggling Rotate with parent line and other properties no longer jumps scrollY back to the top; every form using these inspector page containers receives the protection.
- Correct the grid toggle names: Toggle vertical grid owns `gridCount` (`snapX`) and its shortcut, while Toggle horizontal grid owns `division` (`snapY`) and its shortcut. Icons, actual axis behavior, and both localized labels now agree.
