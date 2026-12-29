---
"rpe-redux": patch
---

### 中文

**修复**

- 修复项目备份偏好过滤与历史恢复兼容问题：补充过滤 `extension:` 与 `mod:` 键，项目变更键纳入缩略图与修订版本摘要，且恢复表复制改为显式列映射以兼容旧迁移库。
- 加固 Go 端与浏览器端 SQLite 迁移版本与元数据校验：拒绝负 `user_version`，按时间戳与修改时间清理迁移前备份，幂等迁移旧 `library_meta` 元数据，并将浏览器迁移置于原子事务内。
- 为协作网络解压与分片传输增加大小与分片上限检查，并在服务端读取房间设置、成员角色及分片快照时统一加锁。
- 保持流式文档占位行的稳定数据源索引，避免插入、删除或撤销重做后丢失指纹回填与按需加载位置；同时隔离时序分析 Worker 并发请求命名空间并在失败或销毁时重置索引缓存。

### English

**Fixes**

- Harden project backup preference filtering and restore compatibility: exclude `extension:` and `mod:` keys, include thumbnails and revision summaries in project change keys, and use explicit column mappings when copying restored tables from legacy migrated databases.
- Strengthen Go and browser SQLite schema migration guards: reject negative `user_version` values, prune pre-migration backups by timestamp and mtime, idempotently carry forward `library_meta`, and wrap browser schema migration in an atomic transaction.
- Enforce streaming decompression and chunked transfer limits across collaboration payloads and lock room settings, member roles, and chart snapshot reads on the server.
- Track stable provider source indices on streaming chart placeholders across shifts and undo/redo, isolate temporal analysis worker request namespaces, and clear cached index state on error or disposal.
