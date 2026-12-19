---
"rpe-redux": patch
---

### 中文

**修复**

- 修复性能监控窗口及共享浮动面板在拖到视口边缘后继续缩放时反向挤压另一侧的问题；边界到达后会稳定锁定，并将稳定的缩放约束沉淀到 Design 库。

### English

**Fixes**

- Fixed performance HUD and shared floating panels resizing past a viewport edge and pushing the opposite edge back; resizing now freezes at the anchored boundary, with the stable constraint captured in the Design library.
