---
"rpe-redux": patch
---

### 中文

**改进**

- 音符多选编辑的数值种类改用谱面字段名：`positionX`、`startTime`、`endTime`（原先的 `X`、`Time1`、`Time2`），其中 `positionX` 排在列表最前，`startTime`、`endTime` 紧随其后并位于 `Line` 之上；这三项的数值下界与上界都以拍位三分格输入。旧的草稿、历史与脚本配方里的 `x`、`t1`、`t2` 会继续按同一字段生效。

### English

**Changed**

- Note multi-edit channels now use the chart's own field names: `positionX`, `startTime`, and `endTime` (formerly `X`, `Time1`, and `Time2`). `positionX` leads the field list, and `startTime`/`endTime` sit directly above `Line`; both of their bounds are entered as three-part beats. A saved draft, history entry, or script recipe that still names `x`, `t1`, or `t2` keeps editing the same field.
