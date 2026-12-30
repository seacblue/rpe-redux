---
"rpe-redux": minor
---

### 中文

**新增**

- 完成原生噪域编辑链路迁移：让 `blockAreaList` 成为判定线面板、舞台编辑、曲线轨迹和事件时间轴的统一数据来源，并移除旧噪域线转换入口。
- 曲线与噪域共享同一套可拖拽变换框，统一平移、缩放、旋转、控制点编辑、默认吸附、Shift 临时关闭吸附，以及旋转柄的尺寸和颜色契约。
- 更新图表、预览、流式读取、SDK 文档与测试，清理不再使用的旧噪域兼容路径。

### English

**Added**

- Complete the native noise-area authoring migration: make `blockAreaList` the shared source for judge-line panels, stage editing, curve trajectories, and the event timeline, while removing the legacy noise-line conversion entry point.
- Share one draggable transform frame between curve and noise editing for move, resize, rotate, and control-point editing, with default snapping, Shift temporary bypass, and consistent rotate-handle size and colour contracts.
- Update chart, preview, streaming, and SDK documentation and tests while removing obsolete noise compatibility paths.
