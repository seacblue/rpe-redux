---
"rpe-redux": patch
---

### 中文

**改进**

- 精简 AI 会话审阅记录：每条待审提案只显示标题、判定线数量与拍号范围、音符/事件/判定线增删改三行，拒绝与接受按钮同第三行横排；接受范围下拉框移入接受按钮右侧箭头展开的菜单，按钮主体仍直接批准当前范围的提案，箭头跟随实心按钮的动作前景色。
- 将 AI 会话的「修改记录」并入「调用记录」：保留可撤销的 AI 修改分组，并在同一视图下方显示耗时图表和调用明细，不再提供独立的「修改记录」页签。

### English

**Improvements**

- Compacted each pending AI proposal in the sessions review list to three lines: its title, affected judge-line count with beat range, and note/event/line change counts, with the reject and accept actions inline on the third row. The acceptance scope selector moved into an arrow menu on the split Accept button, whose chevron now follows the solid action foreground ink, while the main button still accepts under the current scope.
- Merged the AI sessions edit history into the call activity view: the undoable AI edit groups now sit above the duration chart and call details, and the separate edit history tab is gone.
