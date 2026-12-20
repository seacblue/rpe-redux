---
"rpe-redux": patch
---

### 中文

**改进**

- 将宿主 Chart 读取和时间命中查询统一为异步接口，并通过 revision fencing 和分析 Worker 丢弃过期读取结果。
- 这是破坏性 API 迁移：调用 `chart` 读取方法和 `hitTest.queryAt` 的扩展、脚本及自动化程序必须使用 `await`。

### English

**Improvements**

- Make host Chart reads and temporal hit-test queries consistently asynchronous, with revision fencing and a worker-backed analysis path that discards stale results.
- This is a breaking API migration: Extensions, scripts, and automation calling `chart` reads or `hitTest.queryAt` must use `await`.
