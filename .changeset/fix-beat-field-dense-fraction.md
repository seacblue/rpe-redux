---
"rpe-redux": patch
---

### 中文

**修复**

- 修复拍号输入控件在 5 位及以上高分母或高分子时列宽拥挤截断的问题，自适应收窄整数位、加宽分数位并启用等宽数字与悬停完整值提示。

### English

**Fixes**

- Adapt `BeatField` grid proportions, compact padding, tabular numerals, and full-value tooltips when the numerator or denominator reaches 5+ digits so high-precision fractional beats stay legible in place.
