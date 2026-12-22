# Changelog

User-visible changes for the current release. Chinese first, English second. The release workflow publishes this section as the GitHub release body, and the desktop changelog shows the section that matches the interface language.

Inside either language section the notes may use inline annotations: `@name` credits a GitHub user (rendered bold and underlined), `<red>text</red>` colours a run of text, and backticks render inline code. Triple-backtick fences render multiline code blocks with an optional language label; code content is shown literally. The colour tag name may be `accent`, `red`, `yellow`, `green`, `blue`, `purple`, or `gray`. Each resolves through the active theme, so write the name rather than a hex value. GitHub drops the unknown colour tag, so the release page still reads as plain words.

Contributor credits are generated from the Changesets. A Changeset names them in a language-neutral `### Contributors` block, and one without that block credits the human author of the pull request that added it; bots, maintainers, and logins the note already names are left out. The release closes the change's last bullet with the names and ends each language section with a contributor category (`贡献者` / `Contributors`).

## 1.0.24

### 中文

**新增**

- 新增「RPE 经典」暗色主题：近黑外壳、浅色输入框、金色强调，并带有配套的经典布局和背景。主题选择器会显示预览图，主题也可以自带字体和输入框配色；原来的亮色主题已移除，内置主题中文名统一为「经典」和「RPE 经典」。
- 主题现在能调整更多界面布局：可以把工具栏改成左侧导航、侧栏改成顶部横排，让检查器浮动或停靠，或把进度条单独放到工具栏下方。也支持区域装饰、可拖动主题部件、扩展主题和布局预设，以及更多的声明式状态栏、工具栏组件。
- 节拍线设置新增独立的「网格颜色预设」：「经典」保留每个细分的不同颜色；「RPE 经典」的整拍线为红色，其余网格线全部是同一种绿色。网格配色不再跟随皮肤，单独修改某行颜色仍可覆盖预设，切换或重置预设会恢复预设配色。
- 界面设置新增「隐藏侧边栏」和「显示进度条波形」。波形默认关闭，关闭时进度条和纵向拉伸轨道使用同一高度。
- 首次启动改为三步「快速设置」：基本参数、常用主题、网格颜色。主题和网格配色都带预览卡片，选好即可保存。
- 更新后的「新版本内容」分页介绍 RPE 经典主题和网格颜色预设，底部使用和首次引导相同的上一步/下一步按钮，标题栏仍可打开完整更新日志。
- 脚本工作台新增「定义参数」：支持数值、文本、布尔、颜色、选项、表达式语境、判定线和拍数；定义随本地脚本保存，步骤可按参数名引用。
- 支持录制谱面编辑操作生成脚本，并可以逐步查看、导入导出 JSON 和重新回放。
- 扩展可以通过 `audio.play` 播放音效，需要声明相应能力；桌面宠物改用宿主音效反馈。

**改进**

- 工具栏的扩展脚本下拉框改用新的设计组件 `SplitSelect`，删除原先的自定义弹层。标准下拉框和贴图选择器也统一支持前置图标或缩略图、底部操作区和内容缩放；扩展的声明式下拉框同样可以使用图标、图片和选项预览图。
- 下拉框以及颜色、步进弹层现在使用同一套展开和收起动画，关闭时会淡出后再消失。缩小后的工具栏和脚本画布中的下拉框会跟随周围内容缩放，不再显得过大。
- 脚本画布按作用域显示子步骤，参数定义固定在流程开头；拖拽插入更稳定，文件夹整行都能点击展开。
- 步骤和表达式编辑器随画布平移缩放；拖动浮窗更跟手，移动一级浮窗不会再改变表达式窗口的尺寸。表达式面板按功能分组，并提供简洁的悬停说明。
- 脚本作用域的连线高亮会平滑淡出，流动虚线显示在卡片后面。
- 安装扩展时，申请的权限会按顺序列出，点击一次「添加」就能完成安装、启用并批准全部权限。
- **破坏性变更**：谱面读取和 `hitTest.queryAt` 改为异步，调用这些接口的扩展、脚本和自动化需要用 `await`。异步读取会丢弃已过期的结果，避免旧数据覆盖新状态。
- 精简设置页：AI 接入面板只保留接入说明和「复制 MCP 配置」，去掉权限开关、JSON 预览和提示词预览；界面尺寸、事件、多线和其它设置项的长说明也被移除。设置路径中的箭头统一为 `>`。

**修复**

- 恢复 RPE 经典的主题过渡和弹层动画，不再瞬间切换。
- 判定线属性里的「贴图」选择器会跟随主题的输入框样式；在 RPE 经典下显示为浅色输入框和黑色文字。
- 切换判定线时，「类型」开关的选中背景不再闪烁。
- 切换「跟随父线旋转」等属性时，检查器不会跳回顶部；单栏和上下分栏的属性面板都会保留滚动位置。
- 修正横向网格和纵向网格的开关名称及快捷键，使其和实际控制的网格一致。
- 切换编辑器背景图后会立即生效，不再出现黑边；工具栏、检查器、侧栏和底栏的背景描边也一并调整，检查器多余的边线已移除。
- 按住 `Z` 拖动 Hold 时，头部用来调整起点、身体用来整体移动、尾部用来调整终点，细小的端点也更容易抓取。选中单个 Hold 后，在 Hold 外按住 `Z` 点击会把对应的头或尾移到指针所在拍。
- 设置窗口不再记住上一次的分类，也不会再把分类写入 URL；每次打开都从第一个设置页开始，加载时也不会抖动。
- 导入器遇到无法识别的文件时会弹出 Toast 提示文件类型不受支持，不再静默结束；普通 RPE ZIP 仍保留后备导入路径。
- 欢迎页活跃度热力图修正了星期标签，并隐藏了未来日期的格子。
- 修复设置等模态对话框中颜色选择器被盖住、无法选色的问题。颜色板现在显示在对话框上层，并按对话框的可用宽度调整，选色、拖动和应用都能正常使用。
- 修复脚本步骤插入位置不一致、文件夹只能点箭头展开，以及表达式浮窗拖动跳动、层级和宽度异常的问题。
- 官方内置脚本执行完成后会重新显示完成提示，连续执行时也不会再出现计划冲突。
- 修复扩展沙箱在读取已声明的 PNG、WebP 等资源时使用了错误的 RPC 命名空间的问题。

### English

**Added**

- Add the new RPE Classic dark theme: near-black chrome, light input fields, and gold accents, with a matching classic layout and background. The theme picker now shows preview thumbnails, and themes can supply their own fonts and field colors. The old light theme has been removed; the built-in names are now Classic and RPE Classic.
- Themes can arrange more of the interface: use a left-hand toolbar rail, a top sidebar bar, a docked or floating inspector, or a detached progress bar below the toolbar. Region decorations, draggable theme parts, extension themes and layout presets, and more declarative status bar and toolbar pieces are also available.
- Add an independent Grid color preset to beat-line settings. Classic keeps a different color for each subdivision; RPE Classic uses red whole-beat lines and one identical green for every other grid line. The preset no longer follows the skin; per-row color overrides still work, and changing or resetting the preset restores its colors.
- Add Hide sidebar and Show progress-bar waveform to interface settings. The waveform is off by default; when off, the progress bar and the vertical stretch track share one height.
- First-run setup now has three Quick setup steps: basic parameters, theme, and grid colors. Theme and grid choices use preview cards and are saved when picked.
- The post-update What's new dialog presents RPE Classic and grid color presets as pages, using the same Back/Next buttons as first-run setup. The full changelog remains available from the title bar.
- Script workbench adds Define parameter for number, text, boolean, color, options, expression scope, judge line, and beat values. Definitions are stored with the local script, and steps reference them by name.
- Record chart-editing actions into a script, inspect it step by step, import or export it as JSON, and replay it.
- Extensions can play sounds through the capability-gated `audio.play` API; the desktop pet now uses host audio feedback.

**Improvements**

- Rebuilt the toolbar's Extension script dropdown on the new `SplitSelect` component and removed its custom popup. Standard dropdowns and the texture picker now share support for a leading icon or thumbnail, a footer action, and content scaling. Extension-declared selects can also use icons, images, and option previews.
- Dropdowns, color pickers, and stepper popups now use the same open/close motion, fading out before they disappear. Dropdowns in smaller toolbars and the script canvas scale with their surroundings instead of looking oversized.
- The script flow shows child steps by scope and pins parameter definitions at the top. Drag-and-drop insertion is steady, and the whole folder row expands or collapses.
- Step and expression editors move and zoom with the canvas. Floating windows follow the pointer more reliably, and moving a primary editor no longer resizes its expression window. The expression palette is grouped by purpose and has concise hover help.
- Script scope connector highlights fade smoothly, and the moving dashes sit behind the cards.
- Extension installation lists requested permissions in order. One Add click installs, enables, and approves them all.
- **Breaking change**: chart reads and `hitTest.queryAt` are now asynchronous, so extensions, scripts, and automation calling them must use `await`. Async reads discard stale results so old data cannot overwrite newer state.
- Simplified the Settings page: the AI access panel keeps only the setup text and Copy MCP config, without permission switches, JSON previews, or prompt previews. Long descriptions for interface sizes, events, multi-line settings, and more were removed. Settings paths now use `>` for arrows.

**Fixes**

- Restored RPE Classic transitions and popup animations instead of switching instantly.
- The Texture selector in judge-line properties now follows the theme's input style, with a light field and black text under RPE Classic.
- Switching judge lines no longer flashes the selected type toggle.
- Toggling Rotate with parent line and other properties no longer scrolls the inspector back to the top; single and split property panels both keep their scroll position.
- Corrected the horizontal and vertical grid toggle names and shortcuts to match the grid they control.
- Editor background images now update as soon as you switch them and no longer leave black bars. Background-matched borders on the toolbar, inspector, sidebar, and footer were adjusted, and extra inspector edges were removed.
- Holding Z while dragging a Hold now trims the start from the head, moves the whole note from the body, and trims the end from the tail, with thin handles that are easier to grab. With one Hold selected, holding Z and clicking outside a Hold moves its head or tail to the pointer's beat.
- Settings no longer restores the last category from the URL; it always opens on the first page and no longer jitters while loading.
- Importing an unrecognized file now shows a Toast saying the type is unsupported instead of failing silently. The regular RPE ZIP fallback remains available.
- Fixed the weekday labels on the Welcome activity heatmap and hid cells for future dates.
- Fixed the color picker being hidden behind modal dialogs such as Settings. The picker now renders in the dialog's top layer and fits the available width, so choosing, dragging, and applying colors work inside the dialog.
- Fixed inconsistent step drop positions, folders opening only from the arrow, and jumping, layering, and sizing problems when dragging expression windows.
- Official built-in scripts show their completion notice again, and back-to-back runs no longer hit stale plan conflicts.
- Fixed the Extension sandbox using the wrong RPC namespace when reading declared PNG, WebP, and other assets.
