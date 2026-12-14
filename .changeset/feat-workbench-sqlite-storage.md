---
"rpe-redux": minor
---

### 中文

**新增**

- 脚本工作台改用 `redux-service` 的 SQLite 持久化（schema v8，`workbench_scripts` 表），新增 `GET/PUT/DELETE /api/workbench-scripts` 与 `POST /api/workbench-scripts/import`，并从旧 `localStorage` 做一次性无损迁移。
- 宏录制可回放并可直接转换为可编辑的工作台脚本。

### English

**Added**

- Persist workbench scripts in `redux-service` SQLite (schema v8, `workbench_scripts`) with `GET/PUT/DELETE /api/workbench-scripts` and `POST /api/workbench-scripts/import`, plus a one-time lossless migration from the legacy `localStorage` library.
- Make recorded macros replayable and convertible into editable workbench scripts.
