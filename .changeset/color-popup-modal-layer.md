---
"rpe-redux": patch
---

### 中文

**修复**

- 修复在设置等模态对话框中打开颜色选择器时，颜色板被对话框压在下面而无法选择的问题：颜色弹层现在进入所属对话框的顶层，按对话框客户区定位并根据可用宽度收敛，选色、拖动和「应用」都能在对话框内正常操作。

### English

**Fixes**

- Fix the color picker opening underneath modal dialogs such as Settings, where the panel was unclickable. The color popup now enters the owning dialog's top layer, positions itself against the dialog's client box, and fits the available width so picking, dragging, and Apply work inside the dialog.
