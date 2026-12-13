---
"rpe-redux": minor
---

### 中文

**新增**

- 本地服务新增结构化帧数据通道 `POST /api/cell/frame-data`，把渲染进程采样的谱面帧数据（判定线、音符、事件、时序）按同一请求边界返回，错误统一走既有 Code Cell 错误信封。
- 内嵌 MCP 服务新增 `preview_frame_data` 工具，支持按秒或按拍指定区间、采样密度与输出内容，并复用同一帧数据通道。

**改进**

- 协作提交新增可选的 `originKind` 审计标签，随已提交广播下发，长度上限 64 字符。

### English

**Added**

- Add the structured frame-data route `POST /api/cell/frame-data` to the local service, returning rendered chart frame data (judge lines, notes, events, timing) within the same request envelope and reusing the existing Code Cell error contract.
- Add the `preview_frame_data` MCP tool, which accepts second- or beat-based ranges, sampling density, and output selection, and forwards through the same frame-data route.

**Improvements**

- Accept an optional `originKind` audit tag on collaboration commits and forward it on committed broadcasts, bounded to 64 characters.
