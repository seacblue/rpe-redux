---
"rpe-redux": patch
---

### 中文

**修复**

- 批量编辑的随机扰动现在每次预览和应用都会重新抽样，不再因固定种子在撤销、重复应用或重新打开草稿后重放同一组数值；不同事件轨道（如 X / Y）使用独立随机流，不会再得到相同的扰动序列。

### English

**Fixes**

- Batch-edit disturbance now resamples for every preview and apply instead of replaying one fixed seed after an undo, a repeated apply, or a reopened draft. Each event track (such as X and Y) draws from its own stream, so two tracks no longer receive the same disturbance sequence.
