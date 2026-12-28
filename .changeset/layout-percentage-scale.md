---
"rpe-redux": patch
---

### 中文

**修复**

- 将工具栏、状态栏、检查器、侧边栏和进度卡的尺寸设置统一为 25%–200%、默认 100%，并直接显示百分比。
- 移除 0.8 可读性下限、进度卡内容下限，以及随窗口、DPI 或宿主放大的隐藏倍率；100% 现在对应更紧凑的作者基准尺寸，拖动与设置读写同一个比例。

### English

**Fixes**

- Use one 25%–200% percentage range with a 100% default for the toolbar, status bar, inspector, sidebar, and transport card.
- Remove the hidden 0.8 readability floor, the transport card's content floor, and the automatic window, DPI, and host multipliers; 100% now paints the smaller authored baseline and drag and settings edit the same scale.
