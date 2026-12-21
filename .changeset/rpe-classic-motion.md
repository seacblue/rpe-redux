---
"rpe-redux": minor
---

### 中文

**修复**

- 恢复 RPE 经典主题的过渡与弹出动画：主题配方从 `motion.level: "none"` / `entrance: "none"` 改为 `subtle` / `fade`。欢迎页左右下角的展开按钮、下拉框、浮层、卡片与面板重新使用共享时长与缓动，不再全部瞬间切换；系统「减少动态效果」偏好仍然优先。

### English

**Fixes**

- Restore transitions and popup animations in RPE Classic: change the theme recipe from `motion.level: "none"` / `entrance: "none"` to `subtle` / `fade`. The welcome-page corner expand buttons, dropdowns, popovers, cards, and panel entrances use the shared durations and easing again instead of switching instantly; the system reduced-motion preference still wins.
