---
"rpe-redux": patch
---

### 中文

**修复**

- 修复贝塞尔缓动编辑器的下界参考线错误显示为 `Y=-1` 的问题，现在显示为 `Y=0`，并保留控制点原有的上下超界编辑行为。

### English

**Fixes**

- Fix the Bézier easing editor's lower-bound guide showing `Y=-1` instead of `Y=0` while preserving the existing control-point overshoot behavior.
