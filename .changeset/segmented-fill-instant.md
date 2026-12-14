---
"rpe-redux": patch
---

### 中文

**修复**

- 分段控件（例如批量编辑里的「编辑 / 克隆」）第一次出现时，选中的填充直接按最终尺寸落位，不再从零宽动画填满：尚未可见时测到的零尺寸不再发布，首次落位期间也不参与过渡动画。

### English

**Fixes**

- The segmented control's selected fill now paints at its final size the first time the control appears, instead of animating in from a zero-width measurement: a zero measurement taken while the pane is still hidden is ignored, and the first placement opts out of the transition.
