---
"rpe-redux": patch
---

### 中文

**新增**

- 多事件批量编辑新增 Bezier 数值种类：只提供 To，可直接在批量面板里拖动曲线或粘贴四个控制点，把同一组曲线写入所有选中事件。

**修复**

- 修复多音符批量编辑无法编辑开始与结束拍：数值种类重新提供 Time1/Time2，并改用拍值输入；X、Line、judgeArea 等没有独立开关的通道也恢复显示。

### English

**Added**

- Added a Bezier value field to multi-event batch editing: `To` only, with the shared curve editor in the batch panel, writing one control-point set to every selected event.

**Fixes**

- Fixed multi-note batch editing where start and end beats were unavailable: Time1/Time2 are offered again with beat inputs, and channels without their own switch (X, Line, judgeArea) are visible again.
