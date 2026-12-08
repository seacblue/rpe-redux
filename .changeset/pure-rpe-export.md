---
"rpe-redux": patch
---

### 中文

**修复**

- RPE/RPER 导出现在直接写入兼容格式所需的默认字段，不再生成 `ReduxExportDefaults` 回滚层；导出投影会统一移除 Redux 运行时对象 UID，同时保留原生 RPE 的 `META.id`。
- 协作快照继续使用编辑器内存中的完整谱面数据，不经过文件导出投影，确保实时变更仍能通过运行时 UID 定位对象。

### English

**Fixes**

- RPE/RPER exports now write the native compatibility defaults directly instead of creating a `ReduxExportDefaults` rollback layer; the single export projection removes Redux runtime object IDs while preserving the native RPE `META.id`.
- Collaboration snapshots continue to use the complete in-memory chart and bypass file-export projection, so live changes can still address objects by their runtime IDs.
