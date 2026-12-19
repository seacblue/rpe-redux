---
"rpe-redux": patch
---

### 中文

**修复**

- 修复 Welcome 页活跃度热力图使用最大值线性缩放导致离群日期压低其余日期颜色的问题；现在将零活跃单独归为 0 档，并按非零活跃度的 P25、P50、P75 分为 1–4 档。

### English

**Fixes**

- Fixed the Welcome activity heatmap using max-based linear scaling, which made outlier days flatten the remaining colors; zero activity now stays in level 0 and non-zero activity is classified into levels 1–4 using P25, P50, and P75.
