---
"rpe-redux": minor
---

### 中文

**新增**

- 新增 `redux.media` 异步渲染任务：`render` 入队一帧图像或帧数据，`job`/`cancel`/`artifact` 通过 id 读取、取消和获取结果；Code Cell 与 MCP 共用同一套任务和渲染实现。
- `media` 支持 `kind: "clip" | "audio"`，复用桌面录制器输出 mp4/mkv/mov/webm/gif/apng/webp 或 mp3/flac/wav/ogg 文件；结果为 `filePath` artifact，浏览器主机会明确报告不可用。
- MCP 新增 `media` 工具，以 `action: "render" | "job" | "cancel" | "artifact"` 走同一套异步媒体管线。
- 新增 `redux.chart.schema()` 和 MCP 资源 `redux://schema/chart`，无需打开谱面即可读取带版本、示例和说明的 JSON Schema。
- 新增 `redux.chart.inspect()` 与 MCP `chart_inspect`，复用编辑器自带的谱面检测器，返回重叠、非法区间、负拍、密度和缺失资源的定位结果。
- 新增 transaction 和 script 的 JSON Schema，并通过 `redux://schema/transaction`、`redux://schema/script` 提供。
- 新增 `redux.scripts.listExtensions()` / `previewExtension()` 和 MCP `extension_scripts`，让 AI 可以列出并预览内置 Extension 脚本，作为可复用操作。
- AI 的谱面读取保留作者实际写入的数据：非默认值的高级字段（包括 fake note 的 `isFake=1` 和非基础事件层）即使关闭对应 AI 修改开关仍可读；等于格式默认值的可选字段（如默认 RGB、`isFake=0`）不暴露，fake note 本身仍会出现。`chart.schema()` 按当前谱面实际使用的非默认字段裁剪可选属性，避免 AI 对普通谱面主动写高级字段。

**改进**

- `preview.frame` / `preview.frameData` 保留为单次小结果的快捷入口，底层仍复用同一 preview 渲染器。
- 指南补充媒体任务、MCP `media` 工具和谱面 schema 的契约说明。

### English

**Added**

- Added `redux.media` asynchronous render jobs: `render` queues one frame image or frame-data render, and `job`/`cancel`/`artifact` address it by id; Code Cells and MCP share the same job and renderer implementation.
- `media` now supports `kind: "clip" | "audio"` through the desktop recorder for mp4/mkv/mov/webm/gif/apng/webp and mp3/flac/wav/ogg files, returning a `filePath` artifact; browser-only hosts report it unavailable.
- Added the MCP `media` tool with `action: "render" | "job" | "cancel" | "artifact"` over the same asynchronous pipeline.
- Added `redux.chart.schema()` and the `redux://schema/chart` MCP resource, returning a versioned JSON Schema with examples and authoring notes without an open document.
- Added `redux.chart.inspect()` and the MCP `chart_inspect` tool, reusing the editor's built-in issue scan for overlap, invalid-range, negative-beat, density, and missing-resource findings with located object ids and beat ranges.
- Added transaction and script JSON Schemas through `redux://schema/transaction` and `redux://schema/script`.
- Added `redux.scripts.listExtensions()` / `previewExtension()` and the MCP `extension_scripts` tool so an agent can list and preview built-in Extension scripts as reusable operations.
- AI chart reads preserve authored data: non-default advanced fields (including fake-note `isFake: 1` and non-base event layers) stay readable when their AI edit switch is off; optional fields equal to format defaults (such as default RGB or `isFake: 0`) are omitted, and fake notes themselves remain. `chart.schema()` trims optional properties to non-default fields the current chart actually uses, so an AI does not add advanced fields to a plain chart.

**Improvements**

- `preview.frame` and `preview.frameData` remain the direct shorthand for one small result and still reuse the same preview renderer.
- The guide now documents media jobs, the MCP `media` tool, and the chart schema contract.
