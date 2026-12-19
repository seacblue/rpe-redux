---
"rpe-redux": patch
---

### 中文

**改进**

- 歌曲库 SQLite 架构版本改为 UTC 日期（YYYYMMDD），桌面服务与浏览器歌曲库使用同一个日期标记；旧版 1–9 号架构仍可原地迁移，迁移前备份也按日期命名。

### English

**Improvements**

- Changed the Project SQLite schema marker to the UTC change date (YYYYMMDD) in both the desktop service and the browser document store. Databases from the older 1–9 series still migrate in place, and pre-migration backups now use the date label.

- Removed the top-level plugin `assets` and `services` APIs and moved them under `extension.assets` and `extension.services`.
