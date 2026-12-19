# Changelog

User-visible changes for the current release. Chinese first, English second. The release workflow publishes this section as the GitHub release body, and the desktop changelog shows the section that matches the interface language.

Inside either language section the notes may use inline annotations: `@name` credits a GitHub user (rendered bold and underlined), `<red>text</red>` colours a run of text, and backticks render inline code. Triple-backtick fences render multiline code blocks with an optional language label; code content is shown literally. The colour tag name may be `accent`, `red`, `yellow`, `green`, `blue`, `purple`, or `gray`. Each resolves through the active theme, so write the name rather than a hex value. GitHub drops the unknown colour tag, so the release page still reads as plain words.

Contributor credits are generated from the Changesets. A Changeset names them in a language-neutral `### Contributors` block, and one without that block credits the human author of the pull request that added it; bots, maintainers, and logins the note already names are left out. The release closes the change's last bullet with the names and ends each language section with a contributor category (`贡献者` / `Contributors`).

## 1.0.23

### 中文

**改进**

- 精简 AI 会话审阅记录：每条待审提案只显示标题、判定线数量与拍号范围、音符/事件/判定线增删改三行，拒绝与接受按钮同第三行横排；接受范围下拉框移入接受按钮右侧箭头展开的菜单，按钮主体仍直接批准当前范围的提案，箭头跟随实心按钮的动作前景色。
- 将 AI 会话的「修改记录」并入「调用记录」：保留可撤销的 AI 修改分组，并在同一视图下方显示耗时图表和调用明细，不再提供独立的「修改记录」页签。
- 歌曲库 SQLite 架构版本改为 UTC 日期（YYYYMMDD），桌面服务与浏览器歌曲库使用同一个日期标记；旧版 1–9 号架构仍可原地迁移，迁移前备份也按日期命名。
- 判定线、资产与脚本树统一缩放行高、编号与文字基线、折叠箭头、树形边线和贴边滚动条；素材库改为列表与详情互斥显示。
- 调整 Inspector 与侧边栏滚动控制、判定线选择器对齐、浮层锚点和 AI 调用记录空状态，使面板在按钮按压缩放时保持稳定并沿用统一视觉节奏。
- 曲线音符、轨迹、采样、多选编辑、录制、节拍检测、扩展安装、备份、MCP、快捷键与皮肤等表单接入同一套不完整表单呈现规则。
- 恢复扩展脚本工作台入口：脚本列表按所属扩展分组，使用单行脚本名和折叠箭头；点击脚本行会展开并打开只读工作台，显示所属扩展、描述、参数、由原有流程画布渲染的可视化步骤以及最近运行记录，不在这里提供执行按钮。侧边栏和工具菜单重新提供「脚本工作台」入口。
- 移除脚本手势触发器配置、触发器运行时与分发器、表达式 `trigger` 上下文，以及扩展沙盒、SDK 和类型中的相关字段；普通快捷键绑定与判定线跳转前缀快捷输入保持可用。
- 移除独立的宏录制器侧栏与面板入口，以及对应样式和文案。
- 侧栏条目恢复稳定的间距与滚动区域，滚动条不再挤压按钮，并在上下溢出时显示边缘渐隐与上下滚动箭头。
- 将首次进入应用的提示改为快速偏好设置，使用滑块配置音符大小比例、音乐音量和音效音量，并选择画面宽高比；这些设置之后仍可在设置中修改。
- 修复开发文档入口固定打开默认后端端口的问题，使其跟随当前 worktree 的活动后端端口。
- 降低工具栏、侧边栏、检查器和底部状态栏的可调最小尺寸，让工作区布局可以收得更紧。
- 临时脚本在注册前校验步骤结构、作用域和类型，并按步骤需要授予最小能力集；MCP 的预览、注册和执行继续受访问模式、权限与协作房间门禁约束。
- 移除 Workbench 脚本平行体系：删除其 SQLite/IndexedDB 存储、HTTP API、MCP 工具、脚本编辑器、草稿、fork、模板、触发器绑定与宏导出；脚本统一由 Extension 注册和提供，Inspector 仅列出并运行 Extension 脚本。精简后的 MCP 把图片渲染、媒体任务和 Extension 预览留在编辑器 UI，不纳入默认工具面。
- 数据库迁移升至 v9，并删除遗留的 `workbench_scripts` 表。
- 统一判定线、素材库和脚本树的文件夹间距与标题状态；判定线选择器位置稳定，展开和收起带淡入淡出效果。
- 判定线文件夹标题单击只展开或收起，Ctrl+单击切换整组选择；移除文件夹属性面板中重复的分组标题。
- 修复脚本工作台展开时其他工作区内容透明，以及文件夹标题无法展开的问题。
- 默认关闭后台自动下载更新。发现新版本时仍会显示更新提示，并提供「跳过此版本」「暂不更新」和「现在更新」三个操作；只有选择「现在更新」才会开始下载和安装。
- 将脚本列表行改为原生按钮，整行可点击并显示手型光标，内置只读脚本可直接点开；同时把行高调至 32px，让每项之间的间距比之前更宽松。
- 脚本页不再在检查器标题栏提供手动展开/收起按钮；从脚本列表中选择脚本时仍会自动展开其只读工作台，「返回脚本库」会收回到紧凑的脚本列表。
- 检查器进入展开模式时保持标题栏右侧内边距不变，帮助、展开和关闭按钮不再向左偏移（影响所有可展开的检查器页面）。
- 脚本流程画布保持只读，但步骤节点现在可以点开；检视卡片中的字段、选择和分段按钮不再被禁用，可点入查看、聚焦和选择文本，改动只保留在卡片本地草稿中，不会写入或应用脚本。
- 脚本文件夹默认全部收起；展开或收起状态写入本地用户偏好并在重启后恢复，搜索时自动展开匹配分组。
- 缩紧脚本列表行间距，连续脚本项之间的垂直距离更紧凑。
- 合并图表、媒体校验、流式处理与 SQLite 公共 schema 的重复实现，减少浏览器、桌面和服务端行为分叉。
- 浏览器版本不再提供整库备份历史或恢复入口，既有浏览器备份无法在应用中查看或恢复；SQLite 整库导入/导出仍可用。桌面原生谱面改为整图加载，不再分页；RPE 文件夹分类依赖本地 Go 服务。
- 将右侧侧边栏图标按钮的点击区域和方形底色等比放大 15%（35px → 40.25px，按界面缩放计算），行间 gap 保持原样，更容易点中且不改变侧栏节奏。
- 简化遍历（forEach）步骤的编辑卡片：只提供六个内置数组集合（当前选择 / 整张谱面的判定线、音符、事件），移除「自定义列表或子集合」模式、变量来源与集合子项选项，选择集合后自动派生循环变量名；旧的自定义来源若无法匹配会提示重新选择常用集合。
- 修正判定线选择框内部布局：输入框与右侧箭头共享同一右边界，箭头距边框只保留 2px 内缩，不再在右边留下多余空白；删除箭头按钮展开/悬停时的暗色方形底色，并保留该控件右侧的竖向分隔条。
- 将「脚本」与「脚本工作台」合并为同一个「脚本」页面：侧边栏、工具和页面只保留一个入口；紧凑列表与展开后的列表共用同一份数据。点击脚本后在同一页面内展开只读流程画布，返回按钮回到共享列表，不再显示独立的「脚本工作台」入口。
- 改进 Welcome 页的全局谱面编辑活跃度热力图、月份标记、空状态卡片和问候语过渡效果。

**修复**

- 修复桌面端后端进程在启动健康检查期间被意外终止后只能手动重试的问题；宿主现在会以短暂退避自动尝试最多三次，并立即报告端口冲突、数据库错误和版本不匹配等确定性故障。
- 修复联机协作密码显示按钮按下时下移，以及房间地址、端口、密码、项目与资产名称、脚本树名称等表单错误无法直接定位到对应输入项的问题。
- 修复曲线音符生成预览与提交使用不同校验规则、拖拽时部分提交按钮状态不一致，以及校验闪烁结束时会短暂变成白色背景的问题。
- 修复并明确快捷键修饰键必须完全匹配，按住额外修饰键时不会误触发较宽松的快捷键。
- 修复侧栏滚动区的可视交互，并清理旧的快捷键弹层锁及相关提示状态。
- 修复多选编辑只选中一个音符或事件时不显示悬浮球的问题；单选编辑仍保持隐藏。
- 修复 Welcome 页活跃度热力图使用最大值线性缩放导致离群日期压低其余日期颜色的问题；现在将零活跃单独归为 0 档，并按非零活跃度的 P25、P50、P75 分为 1–4 档。
- 修复 Hold、剪贴板、曲线生成预览与 transaction 提交后的音符在 X 轴上出现亚像素错位的问题；所有预览路径现在优先复用与已提交音符相同的 note batch 坐标精度。
- 让 MCP 权限档位真正约束运行时：`read` 模式不再直接写入，`apply` 转为待审提案，提案接受与已应用编辑撤销返回 `disabled`；关闭 MCP 后不再允许 AI 撤销修改当前谱面。
- 协作房间打开时拒绝 AI 写入、提案创建与接受、Extension 预览、媒体渲染和离屏帧捕获，同时保留读取与放弃待审提案；房间只读角色仍然拒绝写入。
- sidecar 只把图表和预览调用路由到已上报 `mcpEnabled` 的编辑器窗口，显式指定已关闭 MCP 的窗口时返回 `disabled`；guide、schema 与提案拒绝仍可到达窗口。
- 拒绝非法的 `undo` 选择器，避免 `requestId`/`clientId`/`entryId` 类型错误时回退为“撤销最新 AI 编辑”；提案接口也校验收到的 fingerprint 类型。
- 补全 `redux://schema/transaction` 与 MCP guide 的事件编辑说明：列出事件轨道、基础/扩展层规则、插入格式和合法示例，并为事件层/类型校验补充可读消息，使无源码上下文的 AI 能依据返回内容完成改谱。
- 将 MCP 审阅入口收进 Inspector 的 AI 会话面板：移除进度卡上方带边框的浮动审阅条，待审请求以无外圈的嵌入样式显示在所属 AI 会话中；新提案出现时在左下角弹出 toast 提醒。
- 补全 `easingType` 缓动预设文档：schema、MCP guide 与类型注释完整列出 1–29 的 In/Out/InOut 名称与方向，并说明“用 out”该选哪些编号。
- 为 `/mcp` 增加客户端鉴权：内部编辑器桥令牌之外，另生成持久的客户端令牌（`mcp-client-token.json`），缺失或错误令牌返回 401 `unauthorized`；设置页复制的 MCP JSON 配置自带 `Authorization: Bearer` 请求头，`--mcp-stdio` 自动读取令牌并随请求发送。
- 重做 AI 会话 Inspector：会话标题与分组（待审阅 / 审阅记录 / 修改记录），请求与操作改为无背景的紧凑分隔行，`+` / `~` / `-` 分色显示，去掉分节蓝框，按钮改为「接受」，标出受影响判定线与数量并支持一键跳转；新增可持久化的 AI 提案接受范围（单次、本 AI 上下文、整张谱面、全局），可在设置和请求行中调整并支持自动接受。
- 在 AI 会话面板中新增调用记录视图：显示每次 MCP 调用的耗时、请求与返回摘要、进行中/成功/错误状态，可在时间轴上拖动选择子时间窗口并只查看窗口内调用，支持分页与还原；侧边车保留最近 160 条有界调用日志。
- 将 MCP 工具面精简为 `redux_guide`、`redux_read`、`redux_edit` 三个直接工具，不保留旧别名或可选工具组；提案的待审数据并入 `redux_read view="context"` 的 `review`，`apply` 自动校验并在只读模式下转为待审提案，`undo` 无选择器时优先取消待审提案、否则撤销最新 AI 修改；guide 改为按 `##`/`###` 分节，说明窗口重叠、alpha 可见性、速度/重叠与 `frame` 视图等通用语义。
- 继续删去重复的对外 MCP API：`redux_read view="context"` 不再返回服务/窗口 `status`，`inspect` 固定为结构诊断并删除 `checks`/`density` 调参与密度启发式，移除重复的 `redux://status`、`redux://instances` 与 guide resources，只保留 chart/transaction schema resources。
- 修复真实谱面编辑中的读取与上下文缺口：过滤后的 notes/events 按拍排序，line summary 提供拍数范围，支持多线与秒数过滤，editor context 增加视口范围、最近编辑和撤销/重做状态。
- 保留音符位置、事件头尾值及自由镜头数值的完整精度，并在显示和复制时统一四舍五入到小数点后两位；居中自由镜头的缩放、X 轴和 Y 轴输入框。
- 修复暂停播放后滚轮或拖拽滚动时间轴时，播放头起始位置因音频输出延迟而产生偏差的问题。
- 修复播放头与波形的时间对齐问题，确保播放过程中、暂停后和滚动时使用同一时间基准。
- 统一扩展设置页的内容宽度与垂直间距，并修正只读扩展卡片的布局。
- 统一扩展安装审阅弹窗的字体层级。
- 修复时间轴 Shift 框选会被普通左键提前结算的问题。现在第一次 Shift+左键只记录起点，只有再次 Shift+左键才会结算选区；Inspector、进度条、缩略图等时间轴外区域不会结算选区。
- 让按住 Shift 时的鼠标上/下滚轮继续使用时间轴默认滚动动作。
- 右侧导航栏不再因滚动条预留空间而偏向一侧：隐藏占用布局宽度的原生滚动条，改用紧贴栏外缘、可拖动的叠加滑块；图标按钮适当收窄并同步收紧行高，保持宽高相等的正方形背景，在栏的左右保留相同留白；底部滚动箭头对齐同一中心线，纵向按钮间距也收紧。
- 修复性能监控窗口及共享浮动面板在拖到视口边缘后继续缩放时反向挤压另一侧的问题；边界到达后会稳定锁定，并将稳定的缩放约束沉淀到 Design 库。
- 修复工具栏下拉框被工具栏拖拽分隔条遮挡并仍可触发拖拽的问题。
- 统一模态框的默认宽度行为，让确认框和短提示根据内容自动收缩，同时遵守最小宽度与视口边距限制，避免弹窗被无谓地撑宽。
- 修复桌面端窗口右上角最小化、最大化和关闭按钮的尺寸与样式不一致问题；三个按钮现在使用 Windows 标准的 46px 逻辑宽度，并统一应用悬停反馈。

**新增**

- 脚本列表新增可折叠的本地脚本与文件夹树，并在底部提供“新建脚本”和“新建文件夹”；新建名称会实时检查空值、重名及所属目录。
- 统一全局表单校验反馈：表单不完整时按钮保持灰色但仍可点击，点击后问题字段会闪红并显示红色边框提示，修正内容后即时恢复正常状态。
- 脚本参数面板的判定线选择新增“空闲判定线”模式：自动分配所需空闲线，没有空闲线时暂存新判定线并在脚本运行时提交。
- 判定线跳转的输入序列现在由独立的前缀快捷键 HUD 显示：按住修饰键并输入数字时即时更新，松开执行、Esc 取消。
- MCP 新增 `redux_script` 工具与 `redux://schema/script` 资源：支持列出和预览 Extension 脚本、在写入权限下运行脚本、注册并清理会话内的声明式临时脚本。临时脚本只接受经校验的 `steps`，不接受作者提供 `program`、AST 或 `run` 代码。
- 拓宽 Extension SDK 的脚本步骤与表达式类型导出；移除 `ExtensionScriptDefinition` 的作者侧 `program` 字段，宿主编译后的程序仅保留为内部状态，脚本快照不再暴露 AST。
- 用精简的三个直接 MCP 工具替换 Code Cell：`redux_guide`、`redux_read`、`redux_edit` 由 `tools/list` 直接列出，没有可选工具组；读取统一覆盖 context（服务/文档/编辑器/审阅）与 summary/page/inspect/frame，编辑统一为 apply/undo/accept/reject，并保留窗口谱面标题、精确编辑器上下文、按拍排序的读取过滤器、统一拍数/秒数单位与多判定线过滤。
- 新增可审阅的 AI 提案流程：`redux_edit action="apply"` 自动校验，只读访问时自动改为生成待审提案；`redux_edit action="accept"|"reject"` 处理人工审阅，支持按顶层事务 section 部分接受、保存的接受范围和自动接受；待审提案在 AI 会话面板中审阅，受影响的拍区间显示在时间轴上。
- 新增 AI 会话 Inspector 与侧边栏入口，按 AI 会话文件夹分组展示请求、结构化 diff 与 AI 历史操作，支持单条撤销与整会话撤销；新增 `redux_edit action="undo"` 按 requestId / clientId / entryId 回滚 AI 编辑。
- 设置项与快捷键支持仅在搜索中生效的隐藏别名，不改变界面文字；例如搜索“时间轴缩放”“时间轴拉伸”现在可以找到“时间轴放大/缩小”快捷键，以及相关的时间轴缩放、面板尺寸、播放与音频设置。

### English

**Improvements**

- Compacted each pending AI proposal in the sessions review list to three lines: its title, affected judge-line count with beat range, and note/event/line change counts, with the reject and accept actions inline on the third row. The acceptance scope selector moved into an arrow menu on the split Accept button, whose chevron now follows the solid action foreground ink, while the main button still accepts under the current scope.
- Merged the AI sessions edit history into the call activity view: the undoable AI edit groups now sit above the duration chart and call details, and the separate edit history tab is gone.
- Changed the Project SQLite schema marker to the UTC change date (YYYYMMDD) in both the desktop service and the browser document store. Databases from the older 1–9 series still migrate in place, and pre-migration backups now use the date label.
- Removed the top-level plugin `assets` and `services` APIs and moved them under `extension.assets` and `extension.services`.
- Unified scaled row heights, number and text baselines, disclosure arrows, tree guide lines, and edge-aligned scrollbars across the judge-line, asset, and Scripts trees; the asset library now switches between list and detail views instead of showing both.
- Refined Inspector and sidebar scroll controls, judge-line picker alignment, floating-surface anchoring, and the empty AI call-log state so panels stay stable while buttons compress and follow one visual rhythm.
- Connected curve notes, trajectory, sampling, multi-edit, recording, timing detection, Extension installation, backup, MCP, shortcuts, and skin forms to the same incomplete-form presentation.
- Restored the Extension script workbench entry. The Scripts inspector now groups scripts by owning Extension with collapsible, single-line name rows; opening a row expands a read-only workbench with the owner, description, parameters, a visual flow canvas rendered by the original workbench renderer, and recent runs, without execution buttons in this preview. The sidebar and tool menu again include a Script workbench entry.
- Removed script gesture trigger configuration, the trigger runtime and dispatcher, the expression `trigger` context, and related sandbox, SDK, and type fields while keeping ordinary shortcut binding and prefix line-jump input available.
- Removed the standalone macro recorder sidebar and panel entry together with its styles and copy.
- Restored consistent spacing and a dedicated scroll region for sidebar entries, kept the scrollbar from squeezing buttons, and added edge fades with up/down chevron controls when the rail overflows.
- Replaced the first-launch choice cards with quick preference controls for note size, music volume, hit-sound volume, and preview aspect ratio; the values remain editable in Settings.
- Fixed the development documentation entry to follow the active backend port instead of always opening the default port.
- Lowered the adjustable minimum sizes for the toolbar, sidebar, inspector, and bottom status bar so the workspace chrome can be made substantially more compact.
- Temporary scripts validate structure, scope, and types before registration and receive only the capabilities required by their steps. MCP preview, registration, and execution remain gated by access mode, permissions, and collaboration rooms.
- Removed the parallel Workbench script system: deleted its SQLite/IndexedDB storage, HTTP API, MCP tools, script editor, drafts, forks, templates, trigger bindings, and macro export; scripts are now provided solely by Extensions, and the Inspector lists and runs them. Image rendering, media jobs, and Extension previews stay in the editor UI rather than the minimal MCP tool surface.
- Raised the database schema to v9 and dropped the retired `workbench_scripts` table.
- Unified folder spacing and title states across judge-line, asset, and Scripts trees; stabilized the judge-line picker placement and added fade transitions.
- Judge-line folder titles now fold on a normal click and toggle the full group on Ctrl-click; removed the redundant heading from folder properties.
- Fixed the Scripts workbench overlay making the rest of the workspace transparent and folder titles failing to expand.
- Disabled background update downloads by default. New releases still open the update prompt with Skip this version, Later, and Update now actions; downloading and installation begin only after choosing Update now.
- Turned script list rows into native buttons with a pointer cursor across the full row, so built-in read-only scripts open reliably on click. Increased row height to 32px for more breathing room between items.
- Removed the manual expand/collapse button from the Scripts inspector header. Selecting a script from the list still opens its read-only workbench automatically, and Back returns to the compact Scripts list.
- Kept the inspector header's trailing inset fixed while a page expands, so help, expand, and close controls no longer shift left (applies to every expandable inspector page).
- The read-only script flow canvas now opens step details with inspectable controls: fields, selects, and segmented choices stay clickable and focusable instead of greyed out. Changes remain in the card's local draft and never write or apply to the script.
- Script folders start fully collapsed by default; expanded/collapsed state is saved in local user preferences and restored across restarts, while search temporarily reveals matching folders.
- Tightened script list row spacing for a more compact vertical rhythm.
- Consolidate duplicated chart and media validation, streaming, and shared SQLite schema to reduce divergence across browser, desktop, and service implementations.
- Browser builds no longer expose managed backup history or restore, so existing browser backups cannot be viewed or restored in the app; full SQLite export/import remains available. Native desktop charts now load as a whole without paging, and RPE folder classification requires the local Go service.
- Scaled each right sidebar icon button's hit target and square backing 15% larger (35px → 40.25px, still multiplied by UI scale) while leaving the inter-item gap unchanged for easier tapping without changing rail rhythm.
- Simplified the forEach step card to the six built-in array collections (selection or whole-chart lines, notes, and events). Removed the custom/variable/sub-collection mode and manual loop binding input; choosing a collection now derives the loop variable automatically, and unmatched legacy sources prompt for a common collection.
- Corrected the judge-line selector's internal layout so the input and dropdown chevron share the trailing border edge with only the 2px inset, removing the extra gap on the right. Removed the dark square fill behind the chevron while hovered or expanded, and kept the vertical divider immediately after the control.
- Merged Scripts and Script workbench into one Scripts page with a single sidebar/tool/page entry and one shared script list across compact and expanded views. Selecting a script opens its read-only flow canvas in place, Back returns to the shared list, and the separate Script workbench entry is gone.
- Improve the Welcome page with a global chart-editing activity heatmap, month markers, a standardized empty-state card, and greeting transitions.

**Fixes**

- Fixed desktop startup requiring a manual retry when the backend sidecar is terminated during its health check; the host now retries up to three times with short backoff while reporting deterministic port, database, and version failures immediately.
- Fixed the collaboration password reveal button dropping on press and routed room address, port, password, project and asset names, and Scripts-tree names to the exact invalid field.
- Fixed curve-note preview and commit validation diverging, inconsistent submit states during dragging, and validation flashes briefly returning fields to a white background instead of their resting surface.
- Ensure shortcut modifiers match exactly so an extra held modifier cannot trigger a less-specific shortcut.
- Fixed the sidebar scroll-region presentation and removed the obsolete shortcut-popover lock and related notice state.
- Fixed batch control balls staying hidden when multi-edit contains one selected note or event; single-object editing keeps them hidden.
- Fixed the Welcome activity heatmap using max-based linear scaling, which made outlier days flatten the remaining colors; zero activity now stays in level 0 and non-zero activity is classified into levels 1–4 using P25, P50, and P75.
- Fixed sub-pixel X-axis drift between Hold, clipboard, curve-generation previews, and transaction-committed notes by routing preview notes through the same note-batch coordinate precision as committed notes.
- Enforced the MCP access-mode tier at runtime: `read` no longer applies edits directly, `apply` queues a proposal instead, and proposal acceptance/applied-edit undo return `disabled`; turning MCP off no longer leaves AI undo able to mutate the open chart.
- Refused AI writes, proposal create/accept, Extension previews, media rendering, and offscreen frame capture while a collaboration room is open, while keeping reads and pending-proposal rejection available; a room viewer role still cannot write.
- Routed chart and preview calls only to editor windows that report `mcpEnabled`, returned `disabled` for an explicit instance whose MCP access is off, and kept guide, schema, and proposal rejection reachable without consent.
- Rejected malformed `undo` selectors so a mistyped `requestId`/`clientId`/`entryId` cannot fall back to “undo the newest AI edit”, and validated the fingerprint type accepted by the proposal endpoints.
- Expanded `redux://schema/transaction` and the MCP guide with event-editing details: event track names, base/extended layer rules, insert shape, and valid examples, plus readable validation messages for layer and track errors so an AI without source context can complete chart edits from MCP output alone.
- Moved MCP proposal review into the Inspector's AI sessions pane: removed the bordered floating bar over the transport card, embedded pending review controls without an outer ring in their AI session, and added a lower-left toast when a new proposal arrives.
- Documented the full `easingType` preset table across the schemas, MCP guide, and type comments: all 29 In/Out/InOut names and directions, plus which presets to pick for an “out” feel.
- Added MCP client authentication: alongside the internal editor-bridge token, `/mcp` now requires a persistent client token stored in `mcp-client-token.json` and returns HTTP 401 `unauthorized` when it is missing or wrong. The Settings MCP JSON config includes the `Authorization: Bearer` header, and `--mcp-stdio` discovers and sends the token automatically.
- Rebuilt the AI sessions inspector with clear session headings and pending/review/edit groups, background-free compact divided rows, colored diff counts, no blue section box, an Accept label, affected judge-line summaries, and one-click jump; added persisted acceptance scopes (once, this AI context, this chart, global) adjustable in Settings and rows with automatic acceptance for trusted scopes.
- Added an AI call activity view to the AI sessions panel with per-call duration, request/response previews, in-flight/ok/error states, a draggable time-window filter with reset and pagination; the sidecar keeps a bounded log of the latest 160 calls.
- Reduced the MCP surface to three direct tools (`redux_guide`, `redux_read`, `redux_edit`) with no legacy aliases or optional tool groups; pending-proposal data is in `redux_read view="context"`'s `review`, `apply` validates automatically and falls back to a reviewable proposal in read-only access, and selector-less `undo` cancels a pending proposal before rolling back the newest applied AI edit; split the guide into `##`/`###` sections and documented generic overlap, alpha visibility, speed/overlap, and `frame` view semantics.
- Removed duplicate public MCP API: `redux_read view="context"` no longer returns service/window `status`, `inspect` is a fixed structural diagnostic with no `checks`/`density` tuning or density heuristic, and the duplicate `redux://status`/`instances`/guide resources are gone, leaving only the chart and transaction schema resources.
- Closed real-chart editing gaps: filtered notes/events are sorted by beat, line summaries expose beat ranges, multi-line and seconds filters are supported, and editor context now includes viewport range, recent edits, and undo/redo state.
- Preserve full precision for note positions, event endpoints, and free-camera values while rounding displayed and copied values to two decimal places; center the free-camera zoom, X, and Y inputs.
- Fixed playhead and waveform timing alignment so playback, pause, and timeline scrolling share one canonical time basis.
- Align the Extension settings content column and tighten its vertical spacing, including the read-only card layout.
- Normalize typography in the Extension install review dialog.
- Fixed timeline Shift marquee selections being committed by ordinary left clicks. The first Shift+left click now records only the starting point, and only a second Shift+left click commits the range; Inspector, progress-bar, thumbnail, and other non-timeline surfaces cannot commit it.
- Keep the timeline's default scroll action available for mouse-wheel up and down while Shift is held.
- Fixed the right navigation rail drifting off-centre when its scrollbar reserved space. The native track is hidden and replaced by a draggable overlay thumb hugging the rail's outer edge; icon buttons are narrower with matching row height for a square background and equal side insets, the bottom scroll chevron shares the same centre line, and the vertical gap between buttons is tighter.
- Fixed performance HUD and shared floating panels resizing past a viewport edge and pushing the opposite edge back; resizing now freezes at the anchored boundary, with the stable constraint captured in the Design library.
- Fixed toolbar dropdowns being covered by the toolbar resize splitter while still allowing the splitter drag to start.
- Unified modal default sizing so confirmations and short prompts shrink to their content while respecting a minimum width and viewport margins instead of expanding unnecessarily.
- Fixed inconsistent sizing and styling for the desktop minimize, maximize, and close buttons; all three now use the Windows-standard 46px logical width and share the same hover feedback.

**Added**

- Added a collapsible local Scripts and folders tree with “New script” and “New folder” footer actions; proposed names now validate empty values, duplicates, and target-folder placement live.
- Unified global form-validation feedback: incomplete actions keep a quiet grey appearance while remaining clickable, rejected submissions flash the owning field and show a red-edged tooltip, and corrected forms return to their normal state immediately.
- Added an idle judge-line mode to script parameter dialogs: it allocates the required free lines automatically and stages new lines at run time when none are free.
- Judge-line jump input sequences now use a dedicated prefix-shortcut HUD that updates live while a modifier and digits are held, submits on release, and cancels on Esc.
- Added the `redux_script` MCP tool and `redux://schema/script` resource: list and preview Extension scripts, run them under write access, and register or clear session-local declarative temporary scripts. Temporary scripts accept only validated `steps`, never author-provided `program` ASTs or `run` callbacks.
- Widened the Extension SDK's exported script step and expression types. Removed the author-facing `program` field from `ExtensionScriptDefinition`; host-compiled programs stay internal and script snapshots no longer expose an AST.
- Replaced Code Cell with a minimal three-tool direct MCP surface (`redux_guide`, `redux_read`, `redux_edit`) listed directly by `tools/list` with no optional groups; reads cover context (service/document/editor/review) plus summary/page/inspect/frame, and edits cover apply/undo/accept/reject, retaining chart window titles, precise editor context, beat-sorted read filters, consistent beat/second units, and multi-line filtering.
- Added a reviewable AI proposal flow: `redux_edit action="apply"` validates automatically and falls back to queuing a proposal in read-only access; `redux_edit action="accept"|"reject"` handles human review, including partial acceptance by top-level transaction section, saved acceptance scopes, and automatic acceptance; pending proposals are reviewed in the AI sessions inspector and the affected beat span shows on the timeline.
- Added an AI sessions Inspector and sidebar entry that groups requests, structured diffs, and AI history operations into per-session folders, with single-operation and whole-session undo; added `redux_edit action="undo"` to roll back AI edits by requestId, clientId, or entryId.
- Settings rows and shortcuts now support hidden, search-only aliases without changing visible text; for example, searching “时间轴缩放” or “时间轴拉伸” finds the timeline zoom in/out shortcuts plus related timeline scale, panel size, playback, and audio settings.
