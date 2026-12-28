# Changelog

User-visible changes for the current release. Chinese first, English second. The release workflow publishes this section as the GitHub release body, and the desktop changelog shows the section that matches the interface language.

Inside either language section the notes may use inline annotations: `@name` credits a GitHub user (rendered bold and underlined), `<red>text</red>` colours a run of text, and backticks render inline code. Triple-backtick fences render multiline code blocks with an optional language label; code content is shown literally. The colour tag name may be `accent`, `red`, `yellow`, `green`, `blue`, `purple`, or `gray`. Each resolves through the active theme, so write the name rather than a hex value. GitHub drops the unknown colour tag, so the release page still reads as plain words.

Contributor credits are generated from the Changesets. A Changeset names them in a language-neutral `### Contributors` block, and one without that block credits the human author of the pull request that added it; bots, maintainers, and logins the note already names are left out. The release closes the change's last bullet with the names and ends each language section with a contributor category (`贡献者` / `Contributors`).

## 1.0.25

### 中文

**改进**

- 明确 AI 的脚本使用边界：一次性操作优先直接编辑，脚本用于复用或人工审查。
- 谱面内容删除由「允许 AI 删除谱面内容」设置控制；设置、快捷键、已保存脚本、扩展/插件和谱面文件保持在 AI 修改范围之外。
- 更新官方脚本，分离插件与脚本，优化脚本编辑器逻辑，新增基础 i18n 功能。
- 删除遗留的 workspace 分层 shader 注册表、事务写入路径和预览分支；预览现在只由运行时 shader pass 与运行时音符字段驱动。
- 脚本流程中的所有流程（包括主流程和 Procedure）现在都可以折叠，主流程折叠后显示已折叠步数；主流程与 Procedure 复用普通作用域相同的左侧折叠箭头、悬停反馈和可点击区域。
- 脚本拖拽的暖橙短虚线落点现在匹配被拖内容的实际宽度（多选取最宽项，并限制在目标列表内），不再铺满整条可落地区域。
- 脚本作用域错误改为按编译器表达式路径精确标记具体变量 token（例如左值 receiver 或右值子表达式中的变量），只在该变量下显示红色波浪线，不再标记整段表达式。
- 优化脚本编辑体验：脚本国际化名称与多行翻译描述不再截断，支持按语言逐项编辑；表达式引用面板可直接搜索并在扁平结果中选择引用，同时整理了引用区滚动条。
- 统一脚本流程外观：主流程、Procedure 横幅和堆叠节点使用左侧直角；编辑卡片虚线连接会从节点端向卡片端展开与收回。
- 改进脚本拖拽反馈：拖动时源节点保持原位并变为半透明，落点只用暖橙色短虚线标出，并给拖拽阴影加入过渡。
- 重做脚本流程拖拽反馈：目标层会高亮该层全部 sibling 的完整连接段，拖动源节点保留原位占位与真实兄弟连接关系。
- 落点虚线现在对齐目标 step 的层级间距，左端使用短竖线标记，并为根层 `layer 0` 在最左侧预留可命中的空白区域。

**新增**

- 新增扩展运行时着色器 API（`redux.shader` / `preview.shader`）：可注册临时全屏 GLSL pass、动态更新 uniform、启用或停用，并在扩展停用后自动清理。
- 运行时 pass 支持通用语义层遮罩（`chart.note.hold/drag/tap/flick`）与按所有者隔离的运行时音符字段；字段只能由所属扩展写入，不可由用户、谱面事务或其他扩展修改，并在扩展停用时清理。

**修复**

- 选中整个脚本流程时只保留一条四角统一圆角的选中边框，去掉内侧的淡色阴影边线。
- 修正脚本流程选中高亮与连接线归属：`如果`、`否则` 与循环只高亮所属层的连接段，普通节点不再带亮父层或整条竖线。
- 修正嵌套层、根层和最左侧 rail 的拖放命中范围，避免鼠标向左拖动时丢失目标层级。
- 时间轴节拍线和播放头改为按设备像素覆盖率绘制，修复非整数缩放比例下细线在滚动和播放时粗细、亮度闪烁的问题。

### English

**Improvements**

- Clarified AI script boundaries: use direct editing for one-off actions and scripts for reuse or human review.
- Gate chart-content deletion behind the explicit setting; keep Settings, shortcuts, saved scripts, extensions/plugins, and chart files outside the AI editing surface.
- Updated the official scripts, separated plugins from scripts, refined the script editor, and added basic i18n support.
- Removed the legacy workspace layered-shader registry, transaction write path, and preview branches. The preview is now driven only by runtime shader passes and runtime note fields.
- Every script flow, including the main flow and procedures, can now be collapsed. The main flow shows its hidden-step count, and main and procedure banners reuse the same left disclosure control, hover feedback, and hit target as scope headers.
- Amber dashed drag-target hints now match the dragged content width (the widest selected item, capped to the target lane) instead of spanning the whole drop area.
- Script scope errors now underline only the exact offending variable token (such as an lvalue receiver or a variable in a nested rvalue expression) with a red wavy line instead of marking the whole expression.
- Improved script authoring: script i18n names and multiline translated descriptions no longer truncate, languages can be edited individually, and expression references can be searched and inserted from a flat result list with a cleaner scrollbar.
- Unified script flow styling: main-flow and procedure banners and stacked nodes use square left corners, and the editor-card connector draws and retracts from the node end to the card end.
- Improved script drag feedback: the original node stays in place and turns translucent while only a thin amber dashed line marks the destination, and drag shadows now transition smoothly.
- Reworked script-flow drag feedback so the target layer highlights every sibling's complete connector segments while the dragged source keeps its original placeholder and sibling connections.
- Aligned the dashed drop preview with the target step's layer gap, added a short vertical marker at its left edge, and reserved a drop area to the far left of root `layer 0`.

**Added**

- Added the Extension runtime shader API (`redux.shader` / `preview.shader`): transient full-screen GLSL passes with live uniform updates, enables/disables, and automatic cleanup on package deactivation.
- Runtime passes support generic semantic layer masks (`chart.note.hold/drag/tap/flick`) and owner-scoped runtime note fields. Only the owning Extension can write these fields; users, chart transactions, and other packages cannot modify them, and they are cleared on deactivation.

**Fixes**

- Selected script-flow frames now show a single rounded outline on all corners with the faint inner shadow border removed.
- Fixed script-flow selection highlights and connector ownership so `if`, `else`, and loop scopes only highlight their own layer while ordinary nodes no longer light parent rails or full vertical lines.
- Fixed nested, root, and far-left rail hit testing so dragging left no longer loses the intended target layer.
- Draw timeline beat lines and playheads with device-pixel coverage so thin lines keep steady weight and brightness while scrolling or playing at fractional display scales.
