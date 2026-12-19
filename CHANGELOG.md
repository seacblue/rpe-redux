# Changelog

User-visible changes for the current release. Chinese first, English second. The release workflow publishes this section as the GitHub release body, and the desktop changelog shows the section that matches the interface language.

Inside either language section the notes may use inline annotations: `@name` credits a GitHub user (rendered bold and underlined), `<red>text</red>` colours a run of text, and backticks render inline code. Triple-backtick fences render multiline code blocks with an optional language label; code content is shown literally. The colour tag name may be `accent`, `red`, `yellow`, `green`, `blue`, `purple`, or `gray`. Each resolves through the active theme, so write the name rather than a hex value. GitHub drops the unknown colour tag, so the release page still reads as plain words.

Contributor credits are generated from the Changesets. A Changeset names them in a language-neutral `### Contributors` block, and one without that block credits the human author of the pull request that added it; bots, maintainers, and logins the note already names are left out. The release closes the change's last bullet with the names and ends each language section with a contributor category (`贡献者` / `Contributors`).

## 1.0.23

### 中文

**修复**

- 修复桌面端后端进程在启动健康检查期间被意外终止后只能手动重试的问题；宿主现在会以短暂退避自动尝试最多三次，并立即报告端口冲突、数据库错误和版本不匹配等确定性故障。
- 修复并明确快捷键修饰键必须完全匹配，按住额外修饰键时不会误触发较宽松的快捷键。
- 修复多选编辑只选中一个音符或事件时不显示悬浮球的问题；单选编辑仍保持隐藏。
- 修复 Welcome 页活跃度热力图使用最大值线性缩放导致离群日期压低其余日期颜色的问题；现在将零活跃单独归为 0 档，并按非零活跃度的 P25、P50、P75 分为 1–4 档。
- 修复 Hold、剪贴板、曲线生成预览与 transaction 提交后的音符在 X 轴上出现亚像素错位的问题；所有预览路径现在优先复用与已提交音符相同的 note batch 坐标精度。
- 保留音符位置、事件头尾值及自由镜头数值的完整精度，并在显示和复制时统一四舍五入到小数点后两位；居中自由镜头的缩放、X 轴和 Y 轴输入框。
- 修复暂停播放后滚轮或拖拽滚动时间轴时，播放头起始位置因音频输出延迟而产生偏差的问题。
- 修复播放头与波形的时间对齐问题，确保播放过程中、暂停后和滚动时使用同一时间基准。
- 统一扩展设置页的内容宽度与垂直间距，并修正只读扩展卡片的布局。
- 统一扩展安装审阅弹窗的字体层级。
- 修复时间轴 Shift 框选会被普通左键提前结算的问题。现在第一次 Shift+左键只记录起点，只有再次 Shift+左键才会结算选区；Inspector、进度条、缩略图等时间轴外区域不会结算选区。
- 让按住 Shift 时的鼠标上/下滚轮继续使用时间轴默认滚动动作。
- 修复性能监控窗口及共享浮动面板在拖到视口边缘后继续缩放时反向挤压另一侧的问题；边界到达后会稳定锁定，并将稳定的缩放约束沉淀到 Design 库。
- 修复工具栏下拉框被工具栏拖拽分隔条遮挡并仍可触发拖拽的问题。
- 统一模态框的默认宽度行为，让确认框和短提示根据内容自动收缩，同时遵守最小宽度与视口边距限制，避免弹窗被无谓地撑宽。
- 修复桌面端窗口右上角最小化、最大化和关闭按钮的尺寸与样式不一致问题；三个按钮现在使用 Windows 标准的 46px 逻辑宽度，并统一应用悬停反馈。

**改进**

- 将首次进入应用的提示改为快速偏好设置，使用滑块配置音符大小比例、音乐音量和音效音量，并选择画面宽高比；这些设置之后仍可在设置中修改。
- 修复开发文档入口固定打开默认后端端口的问题，使其跟随当前 worktree 的活动后端端口。
- 降低工具栏、侧边栏、检查器和底部状态栏的可调最小尺寸，让工作区布局可以收得更紧。
- 统一判定线、素材库和脚本树的文件夹间距与标题状态；判定线选择器位置稳定，展开和收起带淡入淡出效果。
- 判定线文件夹标题单击只展开或收起，Ctrl+单击切换整组选择；移除文件夹属性面板中重复的分组标题。
- 修复脚本工作台展开时其他工作区内容透明，以及文件夹标题无法展开的问题。
- 默认关闭后台自动下载更新。发现新版本时仍会显示更新提示，并提供「跳过此版本」「暂不更新」和「现在更新」三个操作；只有选择「现在更新」才会开始下载和安装。
- 改进 Welcome 页的全局谱面编辑活跃度热力图、月份标记、空状态卡片和问候语过渡效果。

### English

**Fixes**

- Fixed desktop startup requiring a manual retry when the backend sidecar is terminated during its health check; the host now retries up to three times with short backoff while reporting deterministic port, database, and version failures immediately.
- Ensure shortcut modifiers match exactly so an extra held modifier cannot trigger a less-specific shortcut.
- Fixed batch control balls staying hidden when multi-edit contains one selected note or event; single-object editing keeps them hidden.
- Fixed the Welcome activity heatmap using max-based linear scaling, which made outlier days flatten the remaining colors; zero activity now stays in level 0 and non-zero activity is classified into levels 1–4 using P25, P50, and P75.
- Fixed sub-pixel X-axis drift between Hold, clipboard, curve-generation previews, and transaction-committed notes by routing preview notes through the same note-batch coordinate precision as committed notes.
- Preserve full precision for note positions, event endpoints, and free-camera values while rounding displayed and copied values to two decimal places; center the free-camera zoom, X, and Y inputs.
- Fixed playhead and waveform timing alignment so playback, pause, and timeline scrolling share one canonical time basis.
- Align the Extension settings content column and tighten its vertical spacing, including the read-only card layout.
- Normalize typography in the Extension install review dialog.
- Fixed timeline Shift marquee selections being committed by ordinary left clicks. The first Shift+left click now records only the starting point, and only a second Shift+left click commits the range; Inspector, progress-bar, thumbnail, and other non-timeline surfaces cannot commit it.
- Keep the timeline's default scroll action available for mouse-wheel up and down while Shift is held.
- Fixed performance HUD and shared floating panels resizing past a viewport edge and pushing the opposite edge back; resizing now freezes at the anchored boundary, with the stable constraint captured in the Design library.
- Fixed toolbar dropdowns being covered by the toolbar resize splitter while still allowing the splitter drag to start.
- Unified modal default sizing so confirmations and short prompts shrink to their content while respecting a minimum width and viewport margins instead of expanding unnecessarily.
- Fixed inconsistent sizing and styling for the desktop minimize, maximize, and close buttons; all three now use the Windows-standard 46px logical width and share the same hover feedback.

**Improvements**

- Replaced the first-launch choice cards with quick preference controls for note size, music volume, hit-sound volume, and preview aspect ratio; the values remain editable in Settings.
- Fixed the development documentation entry to follow the active backend port instead of always opening the default port.
- Lowered the adjustable minimum sizes for the toolbar, sidebar, inspector, and bottom status bar so the workspace chrome can be made substantially more compact.
- Unified folder spacing and title states across judge-line, asset, and Scripts trees; stabilized the judge-line picker placement and added fade transitions.
- Judge-line folder titles now fold on a normal click and toggle the full group on Ctrl-click; removed the redundant heading from folder properties.
- Fixed the Scripts workbench overlay making the rest of the workspace transparent and folder titles failing to expand.
- Disabled background update downloads by default. New releases still open the update prompt with Skip this version, Later, and Update now actions; downloading and installation begin only after choosing Update now.
- Improve the Welcome page with a global chart-editing activity heatmap, month markers, a standardized empty-state card, and greeting transitions.
