---
"rpe-redux": minor
---

### 中文

**新增**

- AI 访问策略新增 `off` / `read` / `write` 三档，以及两个默认关闭的高危开关（删除判定线、修改资源），并在事务、协作锁预检、Code Cell 与事件层边界统一执行。
- AI 活动面板与历史面板新增可读的事务差异视图、Code Cell 日志流、AI 来源标记，以及不撤销人工编辑的选择性回滚；标题栏新增运行指示与一键紧急停止。
- 设置页新增三步 AI 接入引导，可直接复制 MCP 配置。
- 核心新增无头帧数据采样器（`redux.preview.frameData`），复用场景适配器与节拍映射，输出世界坐标与归一化视口坐标。

### English

**Added**

- Add `off` / `read` / `write` AI access modes plus two opt-in high-risk gates (line deletion, asset mutation), enforced across transactions, collaboration lock preflight, Code Cell, and event-layer bounds.
- Add readable transaction diffs, Code Cell log streaming, AI origin markers, and selective rollback that leaves human edits intact; add a title-bar running indicator with one-click emergency stop.
- Add a three-step AI onboarding card in Settings with MCP config copying.
- Add the headless frame-data sampler (`redux.preview.frameData`) built on the scene adapter and tempo map, reporting world and normalized viewport coordinates.
