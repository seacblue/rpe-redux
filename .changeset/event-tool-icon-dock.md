---
"rpe-redux": patch
---

### 中文

**改进**

- 事件编辑面板的采样首尾值、粘合下一事件、切割事件与首尾交换改为图标按钮，名称改为悬浮提示，并从表单中移到面板底部的浮动工具条内，按钮之间以分隔线区分。
- 浮动工具条新增「粘合上一事件」，两个粘合按钮改用「两个事件框 + 方向箭头」的新图标。
- 切割倍数提示与工具条内其他控件等高；确认后的倍数会作为本次运行后续切割的倍数，启动时仍取自编辑器设置。

**修复**

- 多线编辑中选中其他行的事件后，切割、粘合下一事件与首尾交换会按所选行执行，不再因为没有活动行的选中项而没有反应。

### English

**Improvements**

- The event inspector's sampling, stick-to-next, cut, and swap actions are now icon-only buttons that show their names as hover tips, grouped on a floating toolbar docked to the bottom of the panel instead of inside the form, with dividers between the cells.
- The dock gains a stick-to-previous button, and both stick actions use the new two-event-bars-with-an-arrow glyphs.
- The cut multiplier prompt now matches the dock's control height; a confirmed multiplier stays in effect for later cuts in the same run, while the start-up value still comes from Editor settings.

**Fixes**

- Cut, stick-to-next, and swap now run on the lines a multi-line selection covers, instead of doing nothing when the selected event lives on a line other than the active one.
