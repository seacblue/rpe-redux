---
"rpe-redux": minor
---

### 中文

**新增**

- 设计系统新增 `SplitSelect`：把 `SplitAction` 主操作/下拉切换与设计自有的锚定列表框组合在一起，统一负责键盘选择、关闭时的保持挂载与淡出收缩、`--ui-scale` 字体与行高派生，并回归共享的 `redux-control-in` / `redux-control-out` 弹层动效。

**改进**

- 工具栏扩展脚本下拉框改用 `SplitSelect`，删除自写的弹层、列表、关闭状态和对应样式；工具栏只保留脚本列表、执行与参数交接。
- 所有下拉框的字体与选项尺寸跟随所在区域的内容缩放：标准 `Select` 弹层从锚点读取 `--ui-scale` 并重新派生字号、行高、选项预览与底部操作区；`MultiSelect` 与 `SplitSelect` 同样读取锚点缩放。RPE 经典等缩小工具栏中的下拉框不再显示成相对放大的文字。

### English

**Added**

- Add the design-system `SplitSelect`: it combines `SplitAction`'s run/toggle halves with a design-owned anchored listbox, owning keyboard selection, the closing presence and fade/scale exit, `--ui-scale` typography and row sizing, and the shared `redux-control-in` / `redux-control-out` popup motion.

**Improvements**

- Rebuild the toolbar Extension script dropdown on `SplitSelect` and remove its custom popup, option list, closing state, and CSS; the toolbar now only supplies scripts, execution, and parameter handoff.
- Make every dropdown follow the content scale of its region: standard `Select` popups read `--ui-scale` from the anchor and re-derive typography, option height, previews, and footer geometry; `MultiSelect` and `SplitSelect` capture the anchor scale too. Dropdowns in scaled toolbars such as RPE Classic no longer render with oversized text.
