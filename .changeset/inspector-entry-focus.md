---
"rpe-redux": patch
---

### 中文

**修复**

- 修正 Inspector 路由焦点直接进入内部真实控件；页面壳不再成为焦点目标，判定线、素材和 BPM 列表优先聚焦列表表面。
- 修正列表焦点的主题圆角和内容高度，并让 Segmented 控件参与 Inspector 焦点顺序；工具栏判定线选择器改用“判定线 / 噪域”短标签。

### English

**Fixes**

- Enter Inspector routes on their first real inner control; page shells are no longer focus targets, and judge-line, asset, and BPM lists focus their list surface first.
- Use theme radii and content-sized list surfaces for focus feedback, include Segmented controls in Inspector focus order, and shorten the toolbar line picker labels to “Judge lines / Noise”.
