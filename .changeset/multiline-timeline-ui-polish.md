---
"rpe-redux": patch
---

### 中文

**修复**

- 修复多选编辑的预览在按行或图层移动音符或事件时仍显示源对象，导致同一内容在预览中重复出现；现在预览会隐藏被移动的源对象。
- 修复时间轴事件数值标签越过顶部列标题的问题：顶部与底部值标签都按标题带裁剪，顶部值在超出可见区域时以绿色停在标题带下方，并随底部值上移而一起上移、被遮挡后消失；单行、多线及选中值芯片行为一致。
- 修复界面缩放后复选框、下拉箭头、颜色输入框、滑块、提示条、紧凑按钮、分栏按钮、扩展选择器、工具栏间距、侧栏徽章和进度与频谱标记不随缩放或发生裁切的问题。

**改进**

- 多选编辑的表单与历史分页、应用操作合并为贴底的全宽单行操作栏，使用不透明表面，并在启用编辑器窗口背景图时显示同一背景。
- 同时显示音符区域和事件区域时，收紧两者之间的节拍标尺与列间距，并按可用宽度响应式缩小，明显缩短中间缝隙；独占布局的中间宽度计算同步更新。

### English

**Fixes**

- Fixed multi-edit previews showing the source notes or events again when moving items by line or layer, which duplicated the same content in preview; previews now hide the moved source objects.
- Fixed timeline event value labels crossing the top column headings: top and bottom value labels are both clipped at the header band, the top value stays green beneath the header while its end is out of view, rises with the bottom value, and disappears behind the band; single-line, multi-line, and selected value chips share the behavior.
- Fixed UI scaling for checkboxes, select chevrons, color inputs, range thumbs, toasts, compact and small buttons, split action buttons, the extension picker, toolbar spacing, sidebar badges, and progress and spectrum markers so they scale without clipping.

**Improvements**

- Consolidated the multi-edit history pager and apply actions into one full-width, bottom-docked single-row footer with an opaque surface and the editor-window backdrop image when enabled.
- Tightened the beat ruler and column gap between the note and event fields when both are visible, made the seam shrink responsively with available width, and updated the exclusive layout's middle-width calculation accordingly.
