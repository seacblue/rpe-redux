---
"rpe-redux": minor
---

### 中文

**新增**

- 为脚本编译器、步骤模型与工作台补齐原生噪域（`blockArea`）完整 authoring 能力，包括 `blockArea` 步骤操作（创建、修改、删除、添加区间、写入事件）、`blockArea` 脚本参数（支持 `#` 索引选择与自动当前选中）、5 套内置噪域模板（节拍频闪、反相聚光灯、节拍弹跳缩放、横扫转场、判定线烘焙），以及带 4 项紧凑统计与风险提示的试运行预览。
- 强化 AI 编辑安全护栏与 MCP 噪域协议：硬拦截旧版 `_reduxNoiseLine` 写入，收紧 `timing.bpmList` / `metadata.effects` / `blockAreas.update` 删除与收缩保护，脚本执行同步遵循协作锁与 AI 策略校验，`marker()`/`shaderEffect()` 纳入事务管线，`batchEdit()`/`cloneEvents()` 接入批量策略检查；补齐 Go MCP 端 `blockAreas` 读取/事务 Schema、`schema.get`/`chart.schema` 发现通道与临时脚本严格校验。
- 在公有 SDK 与类型测试中导出 `BlockAreaStep`、`ScriptPreviewWarningCode` 及 `blockArea` 参数类型，并同步更新 SDK 文档与 LLM 指南。

### English

**Added**

- Add native noise-area (`blockArea`) authoring across the script compiler, step program, and workbench UI, including `blockArea` step actions (`create`, `update`, `delete`, `addInterval`, `setEvents`), `blockArea` script parameters with `#` index selection and auto-selected mode, five built-in noise-area templates, and a compact dry-run preview with 4-chip delta summaries and risk warnings.
- Harden AI editing policy and MCP noise-area contracts: hard-reject legacy `_reduxNoiseLine` writes, guard `timing.bpmList`, `metadata.effects`, and `blockAreas.update` against silent deletion or shrinking, enforce collaboration locks and AI policy checks on script runs (including transactional `marker()`/`shaderEffect()` and `validateBatchPolicy` for `batchEdit()`/`cloneEvents()`), and update the Go MCP server with `blockAreas` read/transaction schemas, `schema.get`/`chart.schema` discovery parity, and strict temporary-script validation.
- Export `BlockAreaStep`, `ScriptPreviewWarningCode`, and `blockArea` parameter types through the public SDK surface with updated type tests, SDK README, and LLM guide.
