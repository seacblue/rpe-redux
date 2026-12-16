---
"rpe-redux": patch
---

### 中文

**改进**

- 合并图表、媒体校验、流式处理与 SQLite 公共 schema 的重复实现，减少浏览器、桌面和服务端行为分叉。
- 浏览器版本明确不提供整库备份；桌面文件打开统一走现有整图路径。

### English

**Improvements**

- Consolidate duplicated chart and media validation, streaming, and shared SQLite schema to reduce divergence across browser, desktop, and service implementations.
- Mark full-library backups unavailable in the browser build and route desktop chart files through the existing whole-chart opener.
