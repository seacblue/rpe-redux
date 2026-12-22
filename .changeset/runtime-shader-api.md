---
"rpe-redux": minor
---

### 中文

**新增**

- 新增扩展运行时着色器 API（`redux.shader` / `preview.shader`）：可注册临时全屏 GLSL pass、动态更新 uniform、启用或停用，并在扩展停用后自动清理。
- 运行时 pass 支持通用语义层遮罩（`chart.note.hold/drag/tap/flick`）与按所有者隔离的运行时音符字段；字段只能由所属扩展写入，不可由用户、谱面事务或其他扩展修改，并在扩展停用时清理。

**改进**

- 删除遗留的 workspace 分层 shader 注册表、事务写入路径和预览分支；预览现在只由运行时 shader pass 与运行时音符字段驱动。

### English

**Added**

- Added the Extension runtime shader API (`redux.shader` / `preview.shader`): transient full-screen GLSL passes with live uniform updates, enables/disables, and automatic cleanup on package deactivation.
- Runtime passes support generic semantic layer masks (`chart.note.hold/drag/tap/flick`) and owner-scoped runtime note fields. Only the owning Extension can write these fields; users, chart transactions, and other packages cannot modify them, and they are cleared on deactivation.

**Improvements**

- Removed the legacy workspace layered-shader registry, transaction write path, and preview branches. The preview is now driven only by runtime shader passes and runtime note fields.
