---
"rpe-redux": minor
---

### 中文

**改进**

- 将内置暗色主题的中文名改为「经典」，将 `rpe-classic` 的中文名改为「RPE 经典」；英文名保持 `Dark` 与 `RPE Classic`。
- 精简「AI 接入信息」面板：移除「允许 AI 删除判定线」和「允许 AI 修改项目素材」设置项；接入说明改为面向外部 AI Agent（如 Claude Code、Codex 等）的本地接口说明；仅保留「复制 MCP 配置」按钮，去掉 JSON 预览、完整提示词与自定义提示词、高级手动地址和高级编辑 AI 权限入口。
- 去掉「AI 接入信息」标题行及其右侧的本机地址显示，面板直接从接入卡片开始。
- 移除「通用 → 界面」中隐藏侧边栏、工具栏尺寸、状态栏尺寸、检查器尺寸、侧栏尺寸和进度卡宽度的说明文字，只保留标签与控件。
- 去掉「仅显示鼠标附近辅助线」的说明文字，只保留标签与开关。
- 事件切割密度说明只保留分号前的句子（以句号结尾）；去掉事件数值最小宽度、事件曲线最小宽度、显示事件曲线、多线窗口宽度、颜色和打击音效的说明文字。

### English

**Improvements**

- Rename the built-in dark theme's Chinese label to “经典” and the `rpe-classic` Chinese label to “RPE 经典”; keep the English names `Dark` and `RPE Classic`.
- Simplify the AI access details panel: remove the Allow AI to delete judge lines and Allow AI to modify project assets settings; describe the local bridge as an external AI Agent endpoint (Claude Code, Codex, etc.); keep only the Copy MCP config button and remove the JSON preview, full/custom prompt actions, advanced manual endpoints, and advanced editing AI permissions entry.
- Remove the AI access details heading row and its trailing local-address readout so the panel starts directly with the onboarding card.
- Remove the explanatory descriptions under Hide sidebar, toolbar size, status bar size, inspector size, sidebar size, and progress card width in General → Interface, keeping only labels and controls.
- Remove the explanatory description under Only show guides near the cursor, keeping only its label and toggle.
- Keep only the first sentence of Event cut density; remove the descriptions under Minimum width for event values, Minimum width for event curves, Show event curves, Multi-line window width, Colour, and Hit sound.
