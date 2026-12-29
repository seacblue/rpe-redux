---
"rpe-redux": patch
---

### 中文

**修复**

- 修复 NoiseField 上下文在两次绘制之间完成恢复时无法保持 2D 兜底的问题，并让 shader 失败缓存、WebGL 上下文释放和 canvas 可见性归属在恢复生命周期中保持一致。
- 移除未使用的 Radix 原生控件实验页面及其依赖，并将前端内部恢复测试替换为可见的浏览器 smoke 旅程。

### English

**Fixes**

- Fixed the NoiseField recovery window where context loss and restore could both happen between draws, keeping the 2D fallback active until replacement resources are ready; shader failure caches, WebGL context release, and canvas visibility ownership now follow the same lifecycle.
- Removed the unused Radix native-controls spike and dependency, and replaced frontend-internal recovery tests with a visible browser smoke journey.
