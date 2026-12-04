---
"rpe-redux": patch
---

### 中文

**新增**

- 多事件批量编辑新增 `Layer` 数值种类：把选中的事件移动到 0–3 号事件层，只提供 `To`，只读数值下界，应用后编辑器会切到目标层并保持选中。
- 数值种类现在跟随「设置 → 高级编辑」的开关：关掉的音符通道或事件通道不再出现在下拉里。历史记录、草稿或脚本配方里选过的那一项仍然保留在列表中，因此不会被开关吞掉。

**变更**

- 多事件批量编辑的 `Line` 由「复制到线」改为「移动到线」，与音符的 `Line` 一致；需要复制时用克隆页。

### English

**Added**

- Added a `Layer` value field to multi-event batch editing: moves the selected events to event layer 0–3. It offers `To` only, reads the lower bound once, and switches the editor to the target layer with the moved events still selected.
- The value field list now follows the Advanced editing switches: a note or event channel whose switch is off no longer appears in the picker. A history entry, draft, or script recipe that named it keeps that one field listed, so a switch cannot hide the value it is showing.

**Changed**

- Multi-event `Line` now moves the selected events to the target line instead of copying them, matching the note batch field. Use the clone page when copies are wanted.
