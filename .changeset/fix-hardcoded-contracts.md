---
"rpe-redux": patch
---

### 中文

**修复**

- 让协作端口占位值跟随当前运行时端口，统一批量创建数量限制，并移除噪声线迁移中的重复字段访问。
- 清理变换动效中的裸时间值，补充 native noise area 的创建、重命名和舞台变换端到端覆盖。

### English

**Fixes**

- Make the collaboration port placeholder follow the active runtime port, centralize the batch-creation limits, and remove duplicate legacy noise-line field access.
- Replace raw transform timing values with design tokens and add end-to-end coverage for native noise-area creation, renaming, and stage transforms.
