# Changelog

User-visible changes for the current release. Chinese first, English second. The release workflow publishes this section as the GitHub release body, and the desktop changelog shows the section that matches the interface language.

Inside either language section the notes may use inline annotations: `@name` credits a GitHub user (rendered bold and underlined), `<red>text</red>` colours a run of text, and backticks render inline code. Triple-backtick fences render multiline code blocks with an optional language label; code content is shown literally. The colour tag name may be `accent`, `red`, `yellow`, `green`, `blue`, `purple`, or `gray`. Each resolves through the active theme, so write the name rather than a hex value. GitHub drops the unknown colour tag, so the release page still reads as plain words.

Contributor credits are generated from the Changesets. A Changeset names them in a language-neutral `### Contributors` block, and one without that block credits the human author of the pull request that added it; bots, maintainers, and logins the note already names are left out. The release closes the change's last bullet with the names and ends each language section with a contributor category (`贡献者` / `Contributors`).

## 1.0.19

### 中文

**改进**

- 下拉控件统一使用 `chevronDown` 箭头，事件类型选择器与普通字段选择器外观一致。
- Back、Elastic 等越界缓动的曲线预览会把超出 0–1 的部分纳入 Y 轴，并用虚线标出 0 和 1 的参考位置。
- 播放速度与预览比例控件的图标按钮外观、间距与尺寸已统一。

**新增**

- 批量编辑支持在同一值形态内多选事件类型，并自动禁用文字、Shader、RGB 与普通数值等不兼容类型的混选；同时新增可复用的设计系统多选控件。
- 工具栏播放速度新增可切换、可重新绑定的快捷键入口。

**修复**

- 修复导出 PEZ 谱面时资源文件名拍平后重名的问题：改用稳定的完整路径哈希命名，并同步更新谱面中的资源引用。
- 修正 PEZ 资源路径处理：项目内部保留真实的嵌套引用，普通项目导出与 PEZ 导出均在导出边界扁平化资源并同步更新引用，避免资源丢失、重复或覆盖源文件。
- 修复浏览器与 iPad 文件选择器只显示 ZIP、无法选择 PEZ、PEC 或 JSON 谱面的问题；现在会保留这些文件并按内容识别 RPE、PhiEdit 与官谱格式。原生文件对话框也会显示 PEC，并统一使用支持的谱面扩展名列表。
- 修复窗口缩放后时间线音符大小不随编辑区域缩放的问题，覆盖单线、多线与合并横向线布局。
- 修复贝塞尔缓动编辑器的下界参考线错误显示为 `Y=-1` 的问题，现在显示为 `Y=0`，并保留控制点原有的上下超界编辑行为。
- 修复慢速播放时“保持音高”设置不能立即生效的问题。
- 优化数值步进设置的紧凑布局，在两列顶部显示“内层”和“外层”，并为成对控件保留独立的无障碍名称。

### English

**Improvements**

- Use the `chevronDown` icon consistently across dropdown controls, so the event-type selector matches regular field selectors.
- Back and Elastic easing previews fit overshoot into the Y axis and mark the 0 and 1 reference levels with dashed guides.
- Align the icon-button styling, spacing, and sizing of the playback-speed and preview-ratio controls.

**Added**

- Batch editing supports selecting multiple event types from the same value family and disables incompatible mixes such as text, Shader, RGB, and numeric tracks; a reusable design-system multi-select control is included.
- A switchable, rebindable toolbar shortcut entry for playback speed.

**Fixes**

- Duplicate resource names when exporting PEZ charts: flattened entries now use stable full-path hashes and chart resource references are updated to match.
- PEZ resource paths keep true nested references inside the project; project and PEZ exports flatten resources only at the export boundary and update chart references, so assets are not lost, duplicated, or overwritten in the source package.
- Browser and iPad file pickers showed only ZIP files, making PEZ, PEC, and JSON charts unavailable; selected files are now classified by content as RPE, PhiEdit, or official charts, and native dialogs list PEC alongside one shared extension list.
- Timeline notes no longer keep their old size after a window resize, in single-line, multi-line, and merged horizontal-line layouts.
- The Bézier easing editor's lower-bound guide shows `Y=0` instead of `Y=-1`, while control points keep their overshoot editing range.
- The preserve-pitch setting applies immediately during slow playback.
- Numeric stepper settings use a compact paired layout labeled Inner and Outer, with separate accessible names for each control.
