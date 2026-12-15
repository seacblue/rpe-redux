---
"rpe-redux": minor
---

### 中文

**新增**

- AI 协作者 presence：AI 现在拥有自己的游标、工作集高亮、当前活动标签和“定位 AI”控制；这些信息不会改变人类选区、播放头或文档历史。
- 协作房间中的 AI 禁用：加入房间后拒绝 Code Cell 运行、Workbench 编译/预览/保存和离屏帧捕获，首次拦截只警告一次，并在进房时清除 AI presence。

**改进**

- AI 活动面板为每个方法显示可读的中英文名称，支持隐藏、显示和定位 AI 游标，并在房间中显示不可用提示。
- `chart.notes`、`chart.events`、`chart.lines`、`chart.metadata` 明确为永久稳定的便捷读取器，并补充实现引导；`redux.recipe` 标记 deprecated，文档改为 `transaction.preview` + `preview.frame({ previewId })` + `transaction.apply(previewId)`。
- 更新 LLM 指南中的 Workbench MCP 工具、只读 playback、资源写入、时间集合和协作房间契约。
- 清理过程总结、研究草稿和中文草稿文档，修正保留文档中的链接。

### English

**Added**

- AI collaborator presence: the AI now has its own cursor, working-set highlight, current-activity label, and a locate-AI control; none of it changes the human selection, transport playhead, or document history.
- AI is disabled in collaboration rooms: Code Cell runs, Workbench compile/preview/save, and offscreen frame capture are refused, the first refusal warns once, and any AI presence is cleared when the room opens.

**Improvements**

- The AI activity panel shows readable English and Chinese method names, supports hiding, showing, and locating the AI cursor, and explains the room restriction.
- `chart.notes`, `chart.events`, `chart.lines`, and `chart.metadata` are documented as permanent convenience readers with implementation guidance; `redux.recipe` is deprecated in favor of `transaction.preview` + `preview.frame({ previewId })` + `transaction.apply(previewId)`.
- Updated the LLM guide for Workbench MCP tools, read-only playback, asset writes, timing collections, and collaboration-room contracts.
- Removed process summaries, research drafts, and Chinese draft documents, and fixed links in the retained docs.
