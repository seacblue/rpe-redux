---
"rpe-redux": minor
---

### 中文

**新增**

- 脚本列表新增可折叠的本地脚本与文件夹树，并在底部提供“新建脚本”和“新建文件夹”；新建名称会实时检查空值、重名及所属目录。
- 统一全局表单校验反馈：表单不完整时按钮保持灰色但仍可点击，点击后问题字段会闪红并显示红色边框提示，修正内容后即时恢复正常状态。

**改进**

- 判定线、资产与脚本树统一缩放行高、编号与文字基线、折叠箭头、树形边线和贴边滚动条；素材库改为列表与详情互斥显示。
- 调整 Inspector 与侧边栏滚动控制、判定线选择器对齐、浮层锚点和 AI 调用记录空状态，使面板在按钮按压缩放时保持稳定并沿用统一视觉节奏。
- 曲线音符、轨迹、采样、多选编辑、录制、节拍检测、扩展安装、备份、MCP、快捷键与皮肤等表单接入同一套不完整表单呈现规则。

**修复**

- 修复联机协作密码显示按钮按下时下移，以及房间地址、端口、密码、项目与资产名称、脚本树名称等表单错误无法直接定位到对应输入项的问题。
- 修复曲线音符生成预览与提交使用不同校验规则、拖拽时部分提交按钮状态不一致，以及校验闪烁结束时会短暂变成白色背景的问题。

### English

**Added**

- Added a collapsible local Scripts and folders tree with “New script” and “New folder” footer actions; proposed names now validate empty values, duplicates, and target-folder placement live.
- Unified global form-validation feedback: incomplete actions keep a quiet grey appearance while remaining clickable, rejected submissions flash the owning field and show a red-edged tooltip, and corrected forms return to their normal state immediately.

**Improvements**

- Unified scaled row heights, number and text baselines, disclosure arrows, tree guide lines, and edge-aligned scrollbars across the judge-line, asset, and Scripts trees; the asset library now switches between list and detail views instead of showing both.
- Refined Inspector and sidebar scroll controls, judge-line picker alignment, floating-surface anchoring, and the empty AI call-log state so panels stay stable while buttons compress and follow one visual rhythm.
- Connected curve notes, trajectory, sampling, multi-edit, recording, timing detection, Extension installation, backup, MCP, shortcuts, and skin forms to the same incomplete-form presentation.

**Fixes**

- Fixed the collaboration password reveal button dropping on press and routed room address, port, password, project and asset names, and Scripts-tree names to the exact invalid field.
- Fixed curve-note preview and commit validation diverging, inconsistent submit states during dragging, and validation flashes briefly returning fields to a white background instead of their resting surface.
