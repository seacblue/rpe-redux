---
"rpe-redux": patch
---

### 中文

**变更**

- 多选编辑的数值种类按首字母大写显示：`PositionX`、`StartTime`、`EndTime`、`JudgeArea`，与其它通道一致。
- 批量编辑不再因为个别物件无法应用而拒绝整批：能在谱面上落地的物件照常执行，落不了地的（例如要移动到不存在的判定线、轨道没有事件层）保持原样，应用后在左下角提示「应用修改失败：有 X 个物件未执行」。原先那条「目标线 N 不存在」的预警告不再出现。

**修复**

- 脚本的 `batch` 步骤在部分物件无法应用时让整次运行失败，不再静默少改一部分。

### English

**Changed**

- Multi-edit value fields now start with a capital letter: `PositionX`, `StartTime`, `EndTime`, and `JudgeArea`, matching the other channels.
- A batch edit no longer refuses the whole selection because one object cannot store the result. Objects the chart accepts are applied, the rest are left untouched, and the lower-left notice reports "Apply failed: {count} objects were not applied". The earlier "Target line N does not exist" warning is gone.

**Fixed**

- The script `batch` step fails the run when part of the selection cannot take the result instead of silently editing less.
