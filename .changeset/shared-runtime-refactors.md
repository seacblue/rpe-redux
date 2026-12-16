---
"rpe-redux": patch
---

### 中文

**改进**

- 合并图表、媒体校验、流式处理与 SQLite 公共 schema 的重复实现，减少浏览器、桌面和服务端行为分叉。
- 浏览器版本不再提供整库备份历史或恢复入口，既有浏览器备份无法在应用中查看或恢复；SQLite 整库导入/导出仍可用。桌面原生谱面改为整图加载，不再分页；RPE 文件夹分类依赖本地 Go 服务。

### English

**Improvements**

- Consolidate duplicated chart and media validation, streaming, and shared SQLite schema to reduce divergence across browser, desktop, and service implementations.
- Browser builds no longer expose managed backup history or restore, so existing browser backups cannot be viewed or restored in the app; full SQLite export/import remains available. Native desktop charts now load as a whole without paging, and RPE folder classification requires the local Go service.
