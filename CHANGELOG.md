# Changelog

User-visible changes for the current release. Chinese first, English second. The release workflow publishes this section as the GitHub release body, and the desktop changelog shows the section that matches the interface language.

Inside either language section the notes may use inline annotations: `@name` credits a GitHub user (rendered bold and underlined), `<red>text</red>` colours a run of text, and backticks render inline code. Triple-backtick fences render multiline code blocks with an optional language label; code content is shown literally. The colour tag name may be `accent`, `red`, `yellow`, `green`, `blue`, `purple`, or `gray`. Each resolves through the active theme, so write the name rather than a hex value. GitHub drops the unknown colour tag, so the release page still reads as plain words.

Contributor credits are generated from the Changesets. A Changeset names them in a language-neutral `### Contributors` block, and one without that block credits the human author of the pull request that added it; bots, maintainers, and logins the note already names are left out. The release closes the change's last bullet with the names and ends each language section with a contributor category (`贡献者` / `Contributors`).

## 1.0.20

### 中文

**新增**

- 多事件批量编辑新增 `Layer` 数值种类，可将选中事件移动到 0–3 号事件层；编辑器会切换到目标层并保持选中状态。数值种类也会跟随“设置 → 高级编辑”的通道开关。
- 多事件批量编辑新增 `Bezier` 数值种类，可在批量面板中拖动曲线或粘贴四个控制点，将同一组曲线写入所有选中事件。
- 批量编辑支持在同一种值形态内多选事件类型，并自动阻止文字、Shader、RGB 与普通数值等不兼容类型混选；同时新增可复用的设计系统多选控件。
- 新增“快捷曲线生成”快捷键配置，默认未绑定，可在设置中配置。
- 新增脚本工作台系统，测试小版本功能。

**改进**

- 音符批量编辑改用谱面字段名 `positionX`、`startTime`、`endTime`，并使用拍值输入；旧草稿、历史和脚本配方中的旧字段名继续兼容。
- 多事件批量编辑的 `Line` 改为移动到目标判定线，与音符批量编辑保持一致；需要复制时使用克隆页。
- 多选编辑会应用能够落地的对象，并以中性提示报告未执行数量；事件克隆也不再对源线与目标线重合显示无效预警。脚本 `batch` 步骤遇到部分对象无法应用时仍会让整次运行失败。
- 优化鼠标选择语义：点击多选中的对象会收敛为单选，同时保留整组选区拖动和 Ctrl 多选；新增可配置的选择快捷键，并修复快捷键绑定逻辑。
- 调整时间轴滚轮默认快捷键：`Alt+滚轮` 快速跳转，`Alt+Shift+滚轮` 缩放，`Shift+滚轮` 保留给选择操作；时间轴音符缩放基准改为 RPE 的 `175`。
- 统一下拉控件使用 `chevronDown`，并统一播放速度与预览比例控件的图标按钮外观、间距和尺寸；播放速度新增可重新绑定的快捷键入口。
- 数值步进设置采用“内层 / 外层”紧凑双列布局，并保留独立的无障碍名称。

**修复**

- 修复批量编辑单选时错误显示控制手柄，以及无法穿透控制手柄放置音符和事件的问题。
- 修复拍号输入和提交时机相关问题，并修复旧版本谱面更新后版本保存错误的问题。
- 修复重叠音符拖拽的语义冲突，以及使用 Z 键拖动 Hold 时无法更新 `positionX` 的问题。
- 修复多线合并音符编辑中的 Shift 框选、横向拖动延迟，以及多线编辑中的剪贴板粘贴行为。
- 修复浏览器、iPad 和原生文件选择器无法选择 PEZ、PEC 或 JSON 谱面的问题，并统一按内容识别支持的谱面格式。
- 修复谱面导入时 `chartTime` 与 `editTime` 字段未正确保留的问题。
- 修复 Back、Elastic 等越界缓动预览的 Y 轴范围和参考线显示；贝塞尔编辑器的下界参考线现在显示为 `Y=0`。
- 修复预览、时间轴、打击音效/特效、密度扫描、概览、导出、判定线卡片和状态栏之间的音符与事件统计不一致，并修复流式谱面编辑后的统计缓存过期问题。
- 修复时间轴音符 Alpha 可见范围和预览同步问题；预加载谱面引用的自定义音效，允许音乐自然结束时长音符音效播放完成，并优化默认打击音效文字。
- 修复部分颜色设置不支持 Alpha 通道的问题。
- 修复窗口缩放后时间轴音符大小未随编辑区域缩放的问题，覆盖单线、多线和合并横向线布局。
- 修复跨线多选音符在撤销或重建选择时可能重复的问题。
- 修复单选拖拽音符时预览区未及时同步，以及设置项“选择图片”控件未居中的问题。
- 修复欢迎页“写谱总时长”错误计入外部谱面自带时长的问题，并在升级后重置一次受污染的本地时长。

### English

**Added**

- Add a `Layer` value field to multi-event batch editing, moving selected events to layers 0–3 while switching the editor to the target layer and preserving the selection. Value fields now follow the Advanced editing channel switches.
- Add a `Bezier` value field to multi-event batch editing, allowing one curve to be dragged or pasted as four control points and written to every selected event.
- Support selecting multiple event types from the same value family in batch editing, while preventing incompatible mixes such as text, Shader, RGB, and numeric tracks; add a reusable design-system multi-select control.
- Add an unbound-by-default “Quick curve generation” shortcut that can be configured in Settings.
- Add the script workbench system for testing small-version functionality.

**Improvements**

- Use the chart field names `positionX`, `startTime`, and `endTime` in note batch editing with beat-value inputs, while keeping old field names in saved drafts, history, and script recipes compatible.
- Make the multi-event `Line` field move objects to the target judge line, matching note batch editing; use the clone page when copies are wanted.
- Apply the part of a multi-selection the chart can store and report skipped objects in a neutral notice; event cloning no longer warns when source and target lines overlap. A script `batch` step still fails the whole run when part of the selection cannot be applied.
- Improve pointer-selection semantics so clicking one object in a multi-selection collapses it to a single selection while group dragging and Ctrl selection remain available; add configurable selection shortcuts and fix shortcut binding logic.
- Adjust default timeline-wheel shortcuts: `Alt+Wheel` fast-seeks, `Alt+Shift+Wheel` zooms, and `Shift+Wheel` remains available for selection gestures; use RPE's `175` as the timeline note-scale baseline.
- Use the `chevronDown` icon consistently across dropdowns, align playback-speed and preview-ratio icon-button styling, spacing, and sizing, and add a rebindable playback-speed shortcut entry.
- Use a compact Inner/Outer layout for numeric stepper settings while preserving separate accessible names.

**Fixes**

- Fix control handles appearing for a single selection and notes or events not being placeable through control handles.
- Fix beat-input and commit-timing issues, and fix saving the chart version after updating charts from older formats.
- Fix semantic conflicts when dragging overlapping notes and Z-key Hold drags failing to update `positionX`.
- Fix Shift marquee selection and delayed horizontal dragging for merged multi-line notes, as well as clipboard paste behavior in multi-line editing.
- Fix browser, iPad, and native file pickers making PEZ, PEC, or JSON charts unavailable, and classify supported chart formats by their contents.
- Fix chart imports failing to preserve the `chartTime` and `editTime` fields.
- Fix Back and Elastic easing previews fitting overshoot incorrectly, and fix the Bézier editor's lower-bound guide showing `Y=-1` instead of `Y=0`.
- Fix note and event counts drifting between preview, timeline, hit sounds/effects, density scanning, overview, export, judge-line cards, and the status bar, including stale streamed `ChartDocument` summaries.
- Fix timeline note Alpha visibility and preview synchronization, preload referenced custom sounds, let long-note hit sounds finish at natural music end, and improve the default hit-sound label.
- Fix colour settings that did not support the alpha channel.
- Fix timeline notes staying at their old size after window resizing, including single-line, multi-line, and merged horizontal-line layouts.
- Prevent multi-line note batch edits from duplicating notes during undo or selection reconstruction.
- Fix the realtime preview not updating while dragging a single selected note and fix the settings image-picker alignment.
- Fix the welcome page's total charting time including duration carried by imported charts, and reset the polluted local total once after upgrade.
