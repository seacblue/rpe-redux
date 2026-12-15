---
"rpe-redux": patch
---

### 中文

**修复**

- 修复播放谱面时事件层切换不能立即生效的问题：移除播放期间对会话界面更新的延迟，事件层按钮、时间线和检查器现在会随基础层或特殊层切换即时更新。

### English

**Fixes**

- Fixed event-layer switches not taking effect immediately during playback: session UI updates are no longer held until playback pauses, so the layer buttons, timeline, and Inspector now update as soon as a base or extended layer is selected.
