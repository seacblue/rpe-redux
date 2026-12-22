---
"rpe-redux": minor
---

### 中文

**新增**

- 新增内置 `rpe-classic` 暗色主题：近黑外壳、浅色输入框、金色强调与青 / 黄 / 粉 / 浅蓝音符色，带有配套的经典布局预设、内嵌背景、程序化主题预览 SVG、字体字段和独立的 `--field-*` 字段 token。按原生 RPE 校准配色，使用更柔和的 `#ffe066` 焦点色，移除内置亮色主题及其图标参考集；内置主题中文名为「经典」与「RPE 经典」，英文名保持 `Dark` 与 `RPE Classic`。
- 扩展主题与外壳系统：`ui.surfaces` 提供 `top` / `left-rail` 工具栏、`right-rail` / `top-bar` 侧栏和 `docked` / `floating` 检查器的宿主 React 表面变体（含单格字段弹层、detached transport、校验与默认回退）；`ui.regions` 支持装饰图层与可拖动 floating 容器；`ui.policies` 与 `part` 覆盖全部七个区域；新增 `ui.layout` 布局预设 API、`ui.theme` 扩展主题贡献、`fonts` 主题字体，以及声明式 UI 的 `statusbar.info` / `statusbar.actions` 槽位、`toolbarAction`、`inspectorHeader`、`badge`、`statusItems` 和 `actionable` / `inert`。
- 在 编辑器 → 时间轴与输入 → 布局与批量编辑 增加默认关闭的「显示进度条波形」，关闭时进度条与拉伸轨道共享高度；在 通用 → 界面 → 版面尺寸 增加「隐藏侧边栏」，隐藏时把右栏轨道让给工作区。
- 在 设置 → 编辑器 → 节拍线 的颜色项上方新增「网格颜色预设」：`经典` 保留逐细分颜色，`RPE 经典` 的整拍线为红色 `#c80000`，其余所有细分、默认及备用线都是完全相同的绿色 `#00c800`，并使用统一的非整拍透明度。预设独立于皮肤，切换皮肤不会改变它；单独修改的颜色仍可覆盖预设，切换或重置预设会清除单行覆盖。
- 首次启动改为三步「快速设置」：基本参数、常用主题、网格颜色；主题与网格颜色都用预览卡片选择并持久化。新增共享 `WizardNav`：左右两个大号矩形按钮，带上一步 / 下一步箭头。
- 更新后的「新版本内容」按有序幻灯片展示：`1.0.23` 第一项是 RPE 经典皮肤，第二项是网格颜色预设，可选卡片放在各自内容页中；底部只保留与首次引导相同的 `WizardNav`（上一步 / 下一步，末页为开始使用），标题栏继续在关闭按钮左侧提供「完整更新日志」。

**改进**

- 设计系统新增 `SplitSelect`：组合 `SplitAction` 与锚定列表框，统一管理键盘选择、关闭保持挂载与淡出、内容缩放和共享弹层动效。工具栏扩展脚本下拉框改为它的薄消费者，删除自写弹层、列表、关闭状态和对应 CSS。
- `Select` 新增 `leading` 与 `popupFooter`；判定线贴图字段改用标准 Select（预览图、`data-preview` 与「添加贴图…」底部操作），删除专用 `TexturePicker`。扩展声明式 `<select>` 同步支持 `attrs.leadingIcon`、`attrs.leadingImage` 与 `data-preview`，图片地址限定为 `data:` 或 `blob:`。
- 所有下拉框（标准 `Select`、`MultiSelect`、`SplitSelect`、扩展脚本选择器）跟随锚点区域的 `--ui-scale` 派生字号、行高、预览与操作区尺寸。所有控制弹层（选择器、颜色、步进等）补上关闭过渡：关闭时保持挂载一个 `--design-dur-overlay` 周期并淡出收缩，展开与收起使用共享缓动；再次打开取消退出，减少动态效果仍禁用动画。
- 设置相关文案与布局精简：移除 AI 接入页中允许 AI 删除判定线 / 修改项目素材的设置、JSON 与提示词预览等入口，只保留「复制 MCP 配置」并直接展示接入卡片；移除 AI 接入标题行，以及界面尺寸、隐藏侧边栏、工具栏尺寸、状态栏/检查器/侧栏尺寸、进度卡宽度、鼠标附近辅助线和多项事件 / 多线 / 颜色 / 打击音效的说明文字。设置路径中的右箭头统一为普通 `>`，键盘右方向键符号保持不变。

**修复**

- 恢复 RPE 经典的主题过渡与弹出动画（`subtle` / `fade`），欢迎页角落展开按钮、下拉框、卡片与面板重新使用共享时长与缓动。
- 判定线属性中的「贴图」选择器跟随主题字段样式，RPE 经典下使用浅色字段与黑色文字。
- 判定线列表切换时，「类型」分段开关的选中滑块在首次绘制前同步测量，不再出现一帧没有填充的闪烁。
- 检查器单栏与上下分栏滚动区域在属性表单因快照刷新而重挂载时保留并恢复原滚动位置，切换「跟随父线旋转」等属性不再跳回顶部。
- 校正网格开关名称与快捷键：纵向网格对应 `gridCount` / `snapX`，横向网格对应 `division` / `snapY`，中英文文案与实际轴行为一致。

### English

**Added**

- Add the built-in `rpe-classic` dark theme: near-black chrome, light fields, gold accents, cyan / yellow / pink / light-blue note colours, paired classic layout preset, embedded background, generated preview SVGs, font theme fields, and independent `--field-*` tokens calibrated against native RPE with the softer `#ffe066` focus tint. Remove the built-in light theme and its reference icon set; the built-in Chinese names are now 经典 and RPE 经典 while English stays Dark and RPE Classic.
- Extend themes and surfaces: `ui.surfaces` host-rendered variants for `top` / `left-rail` toolbars, `right-rail` / `top-bar` sidebars, and `docked` / `floating` inspectors (including single-cell field popovers, detached transport, validation, and default fallback); `ui.regions` decoration layers and draggable floating containers; `ui.policies` + `part` across all seven regions; the `ui.layout` preset API; capability-gated `ui.theme` extension contributions; theme `fonts`; and declarative `statusbar.info` / `statusbar.actions` slots, `toolbarAction`, `inspectorHeader`, `badge`, `statusItems`, and `actionable` / `inert`.
- Add Show progress-bar waveform under Editor → Timeline & input → Layout & batch editing, off by default so the scrubber and stretch track share one height when off; add Hide sidebar under General → Interface → Panel sizes, giving the rail track to the workspace when hidden.
- Add an independent Grid color preset above the colour rows in Settings → Editor → Beat lines: Classic keeps per-subdivision colours; RPE Classic uses red `#c80000` for whole-beat lines and one identical `#00c800` green with uniform non-beat opacity for every other subdivision, default, and fallback line. Switching skin never changes it; individual colours remain overridable, and changing or resetting the preset clears per-row overrides.
- Turn first-run setup into a three-step Quick setup: basic parameters, theme, grid colors; both choice steps use preview cards and persist. Add the shared `WizardNav` with two large Back / Next rectangular buttons.
- Render post-update What's in this version highlights as ordered slides: `1.0.23` shows the RPE Classic skin first and grid color presets second, with selectable cards inside each slide. The footer uses only the same `WizardNav` (Back / Next, then Get started), while Full changelog stays left of Close in the title row.

**Improvements**

- Add the design-system `SplitSelect` combining `SplitAction` with an anchored listbox, keyboard selection, retained closing presence and fade, content scaling, and shared popup motion. Rebuild the toolbar Extension script dropdown on it and remove its custom popup, list, closing state, and CSS.
- Add `leading` and `popupFooter` to `Select`; use standard Select for the judge-line Texture field (previews, `data-preview`, and Add texture… footer) and delete the dedicated `TexturePicker`. Declarative extension `<select>` controls now support `attrs.leadingIcon`, `attrs.leadingImage`, and `data-preview`, with image sources limited to `data:` or `blob:`.
- Make every dropdown (standard `Select`, `MultiSelect`, `SplitSelect`, extension script picker) derive typography, row height, previews, and action geometry from its anchor region's `--ui-scale`. Give control popups (select, colour, stepper) a shared closing pass: stay mounted for an exit fade/scale over `--design-dur-overlay` with shared easing; reopening cancels the exit and reduced-motion still disables animation.
- Simplify settings copy and layout: remove the AI access settings for deleting judge lines / modifying project assets plus JSON and prompt previews, keeping only Copy MCP config and the access card; remove the AI access title row and descriptions for interface sizes, Hide sidebar, toolbar/status bar/inspector/sidebar sizes, progress card width, guides near the cursor, and several event / multiline / colour / hit-sound fields. Use the plain `>` character for navigation in settings paths; the keyboard Right Arrow symbol is unchanged.

**Fixes**

- Restore RPE Classic transitions and popup animations (`subtle` / `fade`), so welcome-page expand buttons, dropdowns, cards, and panels use the shared durations and easing again.
- Make the judge-line Texture selector follow the active field theme tokens, using light fields with black ink under RPE Classic.
- Measure the first selected thumb of the judge-line Type segmented control synchronously before paint, removing the one-frame unfilled flicker when switching lines.
- Retain and restore the scroll offset of single and split inspector regions when a property form remounts for a snapshot revision; toggling Rotate with parent line and other properties no longer jumps back to the top.
- Correct grid toggle names and shortcuts: vertical grid owns `gridCount` / `snapX`, horizontal grid owns `division` / `snapY`, matching icons, axis behaviour, and both localized labels.
