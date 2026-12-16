# Changelog

User-visible changes for the current release. Chinese first, English second. The release workflow publishes this section as the GitHub release body, and the desktop changelog shows the section that matches the interface language.

Inside either language section the notes may use inline annotations: `@name` credits a GitHub user (rendered bold and underlined), `<red>text</red>` colours a run of text, and backticks render inline code. Triple-backtick fences render multiline code blocks with an optional language label; code content is shown literally. The colour tag name may be `accent`, `red`, `yellow`, `green`, `blue`, `purple`, or `gray`. Each resolves through the active theme, so write the name rather than a hex value. GitHub drops the unknown colour tag, so the release page still reads as plain words.

Contributor credits are generated from the Changesets. A Changeset names them in a language-neutral `### Contributors` block, and one without that block credits the human author of the pull request that added it; bots, maintainers, and logins the note already names are left out. The release closes the change's last bullet with the names and ends each language section with a contributor category (`贡献者` / `Contributors`).

## 1.0.21

### 中文

**新增**

- AI 协作者 presence：AI 现在拥有自己的游标、工作集高亮、当前活动标签和“定位 AI”控制；这些信息不会改变人类选区、播放头或文档历史。
- 协作房间中的 AI 禁用：加入房间后拒绝 Code Cell 运行、Workbench 编译/预览/保存和离屏帧捕获，首次拦截只警告一次，并在进房时清除 AI presence。
- 为内置皮肤和插件增加只读状态，避免重命名、编辑或删除内置内容。
- 本地服务内置标准 MCP（`2025-03-26`）支持：在 AI 回环端口（默认 `127.0.0.1:47822`）提供 `/mcp` Streamable HTTP 接口，同时支持 `redux-service --mcp-stdio` Stdio 桥接与 `runtime-endpoints.json` 端口发现。
- Code Cell 新增状态与窗口列表查询接口（`GET /api/cell/status`、`GET /api/cell/instances`）以及按章节读取的文档接口（`GET /api/cell/guide?section=index|<slug>`）；MCP 同步提供对应资源与工具（`codecell_status`、`codecell_instances`、`codecell_guide`、`codecell_run`、`preview_frame`）。
- 本地服务新增结构化帧数据通道 `POST /api/cell/frame-data`，把渲染进程采样的谱面帧数据（判定线、音符、事件、时序）按同一请求边界返回，错误统一走既有 Code Cell 错误信封。
- 内嵌 MCP 服务新增 `preview_frame_data` 工具，支持按秒或按拍指定区间、采样密度与输出内容，并复用同一帧数据通道。
- AI 访问策略新增 `off` / `read` / `write` 三档，以及两个默认关闭的高危开关（删除判定线、修改资源），并在事务、协作锁预检、Code Cell 与事件层边界统一执行。
- AI 活动面板与历史面板新增可读的事务差异视图、Code Cell 日志流、AI 来源标记，以及不撤销人工编辑的选择性回滚；标题栏新增运行指示与一键紧急停止。
- 设置页新增三步 AI 接入引导，可直接复制 MCP 配置。
- 核心新增无头帧数据采样器（`redux.preview.frameData`），复用场景适配器与节拍映射，输出世界坐标与归一化视口坐标。
- 扩展 SDK 的表面类型测试与 Code Cell 示例补齐 AI 策略、帧数据与事务差异能力，用于守护 sdk/index.d.ts 的公开契约。
- 为声明式脚本引入异步非阻塞后台执行引擎，支持运行中取消与超时中止、严格嵌套深度与循环预算防护，以及大数据量谱面的增量实体索引。
- 新增脱离主谱面的脚本与配方计划预览能力，提供按判定线/音符/事件分类的变更统计与代表拍位离屏预览帧（`recipe.previewFrame`）。
- 新增可移植的语义目标引用（按变量绑定、参数、当前选区、判定线索引或名称定位），使脚本在跨谱面复用或导出剥离对象 ID 后仍可稳定运行。
- 新增保留原对象 ID 的跨判定线、跨事件层与跨轨道移动能力（`notes.move` 与 `events.move`），支持跨线批量交换与单次撤销原子恢复。
- 补齐 Phigros 谱面脚本编写原语：支持移动与克隆音符/事件、修改选区与切换活动判定线、编辑 BPM 与判定线分组、管理时间轴标记与 Shader 特效、读写五条判定线控制曲线、集合筛选与映射、全轨道采样、常用数学函数与可复现随机值，以及可选触发器上下文与内置「拆线」模板。
- 为全部脚本编译诊断与运行时错误补齐中英双语提示及精准步骤定位，支持通知消息模板插值，并完善脚本运行历史记录。
- 脚本工作台新增全工作区二级编辑页：侧栏只保留列表，打开/新建/分支时自动展开编辑页，并带未保存草稿离开守卫。
- 新增快捷键绑定与手势触发器配置、全局快速运行与 ScriptSequenceHud。
- 补齐图表原语的可视化编辑器与双视图表达式编辑器。
- 脚本工作台改用 `redux-service` 的 SQLite 持久化（schema v8，`workbench_scripts` 表），新增 `GET/PUT/DELETE /api/workbench-scripts` 与 `POST /api/workbench-scripts/import`，并从旧 `localStorage` 做一次性无损迁移。
- 宏录制可回放并可直接转换为可编辑的工作台脚本。
- 新增 `npm run benchmark:inspector`，在多种选区规模下测量一次选区发布给 Inspector 带来的同步开销。
- 新增 `redux.media` 异步渲染任务：`render` 入队一帧图像或帧数据，`job`/`cancel`/`artifact` 通过 id 读取、取消和获取结果；Code Cell 与 MCP 共用同一套任务和渲染实现。
- `media` 支持 `kind: "clip" | "audio"`，复用桌面录制器输出 mp4/mkv/mov/webm/gif/apng/webp 或 mp3/flac/wav/ogg 文件；结果为 `filePath` artifact，浏览器主机会明确报告不可用。
- MCP 新增 `media` 工具，以 `action: "render" | "job" | "cancel" | "artifact"` 走同一套异步媒体管线。
- 新增 `redux.chart.schema()` 和 MCP 资源 `redux://schema/chart`，无需打开谱面即可读取带版本、示例和说明的 JSON Schema。
- 新增 `redux.chart.inspect()` 与 MCP `chart_inspect`，复用编辑器自带的谱面检测器，返回重叠、非法区间、负拍、密度和缺失资源的定位结果。
- 新增 transaction 和 script 的 JSON Schema，并通过 `redux://schema/transaction`、`redux://schema/script` 提供。
- 新增 `redux.scripts.listExtensions()` / `previewExtension()` 和 MCP `extension_scripts`，让 AI 可以列出并预览内置 Extension 脚本，作为可复用操作。
- AI 的谱面读取保留作者实际写入的数据：非默认值的高级字段（包括 fake note 的 `isFake=1` 和非基础事件层）即使关闭对应 AI 修改开关仍可读；等于格式默认值的可选字段（如默认 RGB、`isFake=0`）不暴露，fake note 本身仍会出现。`chart.schema()` 按当前谱面实际使用的非默认字段裁剪可选属性，避免 AI 对普通谱面主动写高级字段。

**改进**

- AI 活动面板为每个方法显示可读的中英文名称，支持隐藏、显示和定位 AI 游标，并在房间中显示不可用提示。
- `chart.notes`、`chart.events`、`chart.lines`、`chart.metadata` 明确为永久稳定的便捷读取器，并补充实现引导；`redux.recipe` 标记 deprecated，文档改为 `transaction.preview` + `preview.frame({ previewId })` + `transaction.apply(previewId)`。
- 更新 LLM 指南中的 Workbench MCP 工具、只读 playback、资源写入、时间集合和协作房间契约。
- 清理过程总结、研究草稿和中文草稿文档，修正保留文档中的链接。
- 在 `src-tauri/` 发生变更时新增 Windows Rust 持续集成检查，并在 Linux 与 Windows 流水线中统一运行 `cargo fmt --check`、`cargo check` 与 `cargo test`。
- 强化发布说明 Changeset 校验：限制单个拉取请求最多新增一个 `.changeset/*.md` 文件，并对中英文分类标题（`新增`/`改进`/`修复` 与 `Added`/`Improvements`/`Fixes`）实施白名单校验。
- 事件编辑面板的采样首尾值、粘合下一事件、切割事件与首尾交换改为图标按钮，名称改为悬浮提示，并从表单中移到面板底部的浮动工具条内，按钮之间以分隔线区分。
- 浮动工具条新增「粘合上一事件」；两个粘合按钮改用「层叠事件块 + 方向箭头」的新图标，被粘合的一侧显示为虚线框。
- 切割与首尾交换改用事件形状图标：切割是上下两个事件框加中间一条虚线，左侧带一个小剪刀；首尾交换是一根竖向事件条，左右各一个表示交换的半圆箭头。
- 切割倍数提示与工具条内其他控件等高；确认后的倍数会作为本次运行后续切割的倍数，启动时仍取自编辑器设置。
- 协作提交新增可选的 `originKind` 审计标签，随已提交广播下发，长度上限 64 字符。
- 分段控件的选中滑块与输入框的滑轨装饰共用一次布局读取：同一次提交里挂载或更新的控件只触发一次强制布局，而不是每个控件各触发一次。
- `preview.frame` / `preview.frameData` 保留为单次小结果的快捷入口，底层仍复用同一 preview 渲染器。
- 指南补充媒体任务、MCP `media` 工具和谱面 schema 的契约说明。
- 多选编辑的表单与历史分页、应用操作合并为贴底的全宽单行操作栏，使用不透明表面，并在启用编辑器窗口背景图时显示同一背景。
- 同时显示音符区域和事件区域时，收紧两者之间的节拍标尺与列间距，并按可用宽度响应式缩小，明显缩短中间缝隙；独占布局的中间宽度计算同步更新。
- 现在音符的「上方/下方」判定只有一处定义：读取统一按「1 为上方，其余为下方」，写入按音符类型统一为「Hold 用 0，其它用 2」，编辑器、批量编辑、剪贴板与各格式读写共用同一组常量。
- 将单音符或单事件时间线的拍号移到时间线外部左侧，并在音符与事件时间线同时显示时隐藏音符时间线的拍号。

**修复**

- 修复 Steps 脚本编辑器、编译器以及内置脚本快捷键注册相关的问题。
- 修复 Rust 诊断包与本地签名更新单元测试的编译问题，补齐测试用一次性签名公钥夹具，并修复 Linux 下外部绝对路径资源校验与目录保存回滚的跨平台兼容问题，确保桌面端 Rust 单元测试可在 Windows 与 Linux 上完整运行。（由 @pashippercode 贡献）
- 修复音符编辑面板「方向」下拉框的选项顺序：现在「上方」在上、「下方」在下，与画布上的实际方位一致。
- 修复从谱面库打开谱面时的「空白一帧再闪出骨架」：加载卡不再在文档刚装好时就被关闭，而是保留到工作区入场动画真正结束（由渲染工作区的组件发布 settled 信号，而不是猜一个固定时长）再收起，透明阶段始终被卡片盖住。
- 修复事件编辑面板切换选中事件时短暂显示上一个对象：事件与着色器检查器的视图模块在面板注册时预加载，之后每次选中都在点击的同一帧发布新内容；模块尚未就绪时先回到空状态，而不是显示别的对象。
- 修复分段控件（例如批量编辑的「编辑 / 克隆」）第一次出现时选中填充从零宽长出来的动画：隐藏状态下测到的零尺寸不再发布，首次落位也不参与过渡，直接按最终尺寸填满。
- 修复播放谱面时事件层切换不能立即生效的问题：移除播放期间对会话界面更新的延迟，事件层按钮、时间线和检查器现在会随基础层或特殊层切换即时更新。
- 多线编辑中选中其他行的事件后，切割、粘合下一事件、粘合上一事件与首尾交换会按所选行执行，不再因为没有活动行的选中项而没有反应。
- 切割生成的事件片段现在各自拥有独立的事件 id，多线编辑下的选中与撤销不会再指向同一个事件。
- 支持多编辑器窗口同时连接 Code Cell 桥接，按活跃焦点或指定窗口路由请求，并加入心跳保活与指数退避重连，解决多窗口并行时的反复断连重连问题。
- 补齐请求取消传播：客户端断开、超时、MCP 取消通知或切换/关闭谱面时会精准中止对应正在执行的 Code Cell 或预览截帧任务，避免误杀并发任务、残留占用锁或截出空白预览图。
- 主端口补齐 Code Cell 兼容路由并在健康检查中上报 AI 端口，统一 JSON 错误格式与 HTTP 状态码映射，并将预览截帧上限提高到覆盖 1080p 分辨率。
- 加固本地服务安全边界：校验回环 `Host` 防御 DNS Rebinding，敏感凭证改由请求头与 WebSocket 子协议传输，统一收口主端口写操作与优雅停机的每进程写令牌鉴权，修复修改运行时端口设置影响当前活跃进程以及自定义数据库路径下优雅停机鉴权失败的问题。（由 @pashippercode 贡献）
- 修复脚本作用域克隆、分支诊断排序、事件多态值编辑与多层（0..3 及扩展层）事件读写问题。
- 修复参数遮蔽循环变量、字符串拼接、负数拍号运算、有理数拍号精度转换与扩展表达式注册接线问题。
- 修复内置脚本（水平镜像、上下镜像、转为长按及转为单键/滑键/接键）在节拍分母、原有长按时长保留、事件轨道范围与背面朝向映射上的异常行为。
- 修复只读模式下误拦截纯查询脚本、删除当前判定线后索引越界、批量跨线交换指纹计算与多选区提交问题。
- 在核心运行时阻止禁用、失败预算停用或紧急恢复停用已验证内置扩展，启动时自动修复桌面端与浏览器端遗留的内置禁用及移除持久化状态，并补全数字分母 `beatOffset` 往返与聚合方法 `field` 参数转发。
- 修复扩展沙箱入站消息单链串行化导致的模态表单与跨扩展调用死锁并增加入站并发上限与销毁守卫，修复进度条取消转发与早中止泄漏、非复选框输入提交值被误覆写为 `false`，以及激活期间被扩展自行捕获的 RPC 错误强制销毁沙箱的问题。
- 修复 GitHub 子目录扩展携带 `i18n.json` 在桌面端安装路径被拒收、并发轮询导致强制重载提前完成、失败或字节变更扩展无法安全重审重试并守住未审查文件与阻断态启用边界、安全模式缺少会话内退出按钮及无第三方扩展时误触发看门狗的问题。
- 修复无 `ui.notice` 权限脚本报错静默丢失、工具栏扩展选择器过滤掉只读脚本、脚本引导框默认选项提交为空与按键穿透，以及扩展 UI 表单与 ARIA 列表/组合框控件被全局快捷键抢焦或穿透的问题。（由 @pashippercode 贡献）
- 批量编辑的随机扰动现在每次预览和应用都会重新抽样，不再因固定种子在撤销、重复应用或重新打开草稿后重放同一组数值；不同事件轨道（如 X / Y）使用独立随机流，不会再得到相同的扰动序列。
- 修复选中大量音符时 Inspector 与批量编辑的卡顿：面板外壳重绘不再重绘每一个已挂载的面板，批量编辑的计划不再为每个对象做一次深拷贝，来源对象的“是否改变”比较也不再对每个计划对象做 JSON 往返。
- 修复选中 1–4 个物件时的侧边栏卡顿：音符属性表单不再因为选择范围变宽就整表卸载重建，焦点物件与草稿都能保留。
- 框选或按住左键拖动（绿线）改变选区时，批量编辑的虚影不再每个动画帧重算一遍整批计划，而是在手势结束后按最终选区计算一次。
- 修复多选编辑的预览在按行或图层移动音符或事件时仍显示源对象，导致同一内容在预览中重复出现；现在预览会隐藏被移动的源对象。
- 修复时间轴事件数值标签越过顶部列标题的问题：顶部与底部值标签都按标题带裁剪，顶部值在超出可见区域时以绿色停在标题带下方，并随底部值上移而一起上移、被遮挡后消失；单行、多线及选中值芯片行为一致。
- 修复界面缩放后复选框、下拉箭头、颜色输入框、滑块、提示条、紧凑按钮、分栏按钮、扩展选择器、工具栏间距、侧栏徽章和进度与频谱标记不随缩放或发生裁切的问题。
- 修复音符、事件与预览三个区域开关全部关闭后，重新打开谱面或调整设置时兜底预览被误判隐藏导致舞台空白的问题。
- 修复离屏截帧与视频导出绘制叠层时按 DOM 布局尺寸（`0×0` 钳制为 `1×1`）准备画布导致画面被纯色遮盖的问题。
- 修复 `global: true` 着色器跳过游戏 HUD 的问题：现会在首个全局着色器前将游戏界面合入管线，同时让编辑器判定线编号与箭头保持在独立叠层上清晰显示。
- 修复着色器管线上传独立音符叠层 `overlayCanvas` 时未开启预乘 Alpha 导致多押外发光与半透明音符过曝成实心亮块的问题，并在共享缩放中转画布复用前清屏。（由 @pashippercode 贡献）
- RPE/RPER 导出现在直接写入兼容格式所需的默认字段，不再生成 `ReduxExportDefaults` 回滚层；导出投影会统一移除 Redux 运行时对象 UID，同时保留原生 RPE 的 `META.id`。
- 协作快照继续使用编辑器内存中的完整谱面数据，不经过文件导出投影，确保实时变更仍能通过运行时 UID 定位对象。
- `X 轴网格` 的数量现在直接决定网格线条数，输入小数会真实改变间距，不再被向下取整丢掉。
- 网格线以 `x = 0` 为中心等距排列：奇数条时中间那条就是中心线，偶数条时没有中心线，相邻线的间距始终相同；数量小于 1 时按 1 处理。

**贡献者**

- @pashippercode

### English

**Added**

- AI collaborator presence: the AI now has its own cursor, working-set highlight, current-activity label, and a locate-AI control; none of it changes the human selection, transport playhead, or document history.
- AI is disabled in collaboration rooms: Code Cell runs, Workbench compile/preview/save, and offscreen frame capture are refused, the first refusal warns once, and any AI presence is cleared when the room opens.
- Added read-only states for built-in skins and Extensions, preventing built-in content from being renamed, edited, or deleted.
- Added built-in MCP (`2025-03-26`) support in the local service, exposing Streamable HTTP at `/mcp` on the loopback AI port (default `127.0.0.1:47822`), a `redux-service --mcp-stdio` bridge mode, and `runtime-endpoints.json` endpoint discovery.
- Added Code Cell status and connected-window routes (`GET /api/cell/status`, `GET /api/cell/instances`) plus sectioned guide reads (`GET /api/cell/guide?section=index|<slug>`), alongside matching MCP resources and tools (`codecell_status`, `codecell_instances`, `codecell_guide`, `codecell_run`, `preview_frame`).
- Add the structured frame-data route `POST /api/cell/frame-data` to the local service, returning rendered chart frame data (judge lines, notes, events, timing) within the same request envelope and reusing the existing Code Cell error contract.
- Add the `preview_frame_data` MCP tool, which accepts second- or beat-based ranges, sampling density, and output selection, and forwards through the same frame-data route.
- Add `off` / `read` / `write` AI access modes plus two opt-in high-risk gates (line deletion, asset mutation), enforced across transactions, collaboration lock preflight, Code Cell, and event-layer bounds.
- Add readable transaction diffs, Code Cell log streaming, AI origin markers, and selective rollback that leaves human edits intact; add a title-bar running indicator with one-click emergency stop.
- Add a three-step AI onboarding card in Settings with MCP config copying.
- Add the headless frame-data sampler (`redux.preview.frameData`) built on the scene adapter and tempo map, reporting world and normalized viewport coordinates.
- Extend the extension SDK public-surface type tests and the Code Cell example with the AI policy, frame-data, and transaction-diff capabilities to guard the sdk/index.d.ts contract.
- Add an asynchronous non-blocking background execution engine for declarative scripts with cancellable and timed runs, expression-depth and loop-budget safeguards, and an incremental entity index for large charts.
- Add detached script and recipe plan previews with per-family added/updated/deleted delta summaries and offscreen preview frames (`recipe.previewFrame`).
- Add portable semantic target references (by binding, parameter, selection, judge-line index, or line name) so scripts survive cross-chart reuse and export ID stripping.
- Add UUID-preserving cross-line, cross-layer, and cross-track transfers (`notes.move` and `events.move`) with atomic multi-line swaps and single-step undo restoration.
- Expand declarative charting primitives: move and clone notes/events, update selection and active judge line, edit BPM entries and line groups, manage timeline markers and shader effects, read and write all five judge-line control curves, filter/map collections, sample any event track, use built-in math and reproducible seeded random helpers, declare optional trigger contexts, and fork a built-in Split Line template.
- Add bilingual EN/ZH script compiler and runtime diagnostics with exact step locations, notice template interpolation, and complete script run history entries.
- Add a secondary full-workspace Script Workbench page: the sidebar keeps only the list, and opening, creating, or forking expands the editor page with unsaved-draft leave guards.
- Add shared shortcut binding, gesture trigger configuration, global quick-run, and the ScriptSequenceHud.
- Complete visual editors for the charting primitives and the dual-view expression editor.
- Persist workbench scripts in `redux-service` SQLite (schema v8, `workbench_scripts`) with `GET/PUT/DELETE /api/workbench-scripts` and `POST /api/workbench-scripts/import`, plus a one-time lossless migration from the legacy `localStorage` library.
- Make recorded macros replayable and convertible into editable workbench scripts.
- Added `npm run benchmark:inspector`, which measures the synchronous Inspector cost of one selection publication across selection sizes.
- Added `redux.media` asynchronous render jobs: `render` queues one frame image or frame-data render, and `job`/`cancel`/`artifact` address it by id; Code Cells and MCP share the same job and renderer implementation.
- `media` now supports `kind: "clip" | "audio"` through the desktop recorder for mp4/mkv/mov/webm/gif/apng/webp and mp3/flac/wav/ogg files, returning a `filePath` artifact; browser-only hosts report it unavailable.
- Added the MCP `media` tool with `action: "render" | "job" | "cancel" | "artifact"` over the same asynchronous pipeline.
- Added `redux.chart.schema()` and the `redux://schema/chart` MCP resource, returning a versioned JSON Schema with examples and authoring notes without an open document.
- Added `redux.chart.inspect()` and the MCP `chart_inspect` tool, reusing the editor's built-in issue scan for overlap, invalid-range, negative-beat, density, and missing-resource findings with located object ids and beat ranges.
- Added transaction and script JSON Schemas through `redux://schema/transaction` and `redux://schema/script`.
- Added `redux.scripts.listExtensions()` / `previewExtension()` and the MCP `extension_scripts` tool so an agent can list and preview built-in Extension scripts as reusable operations.
- AI chart reads preserve authored data: non-default advanced fields (including fake-note `isFake: 1` and non-base event layers) stay readable when their AI edit switch is off; optional fields equal to format defaults (such as default RGB or `isFake: 0`) are omitted, and fake notes themselves remain. `chart.schema()` trims optional properties to non-default fields the current chart actually uses, so an AI does not add advanced fields to a plain chart.

**Improvements**

- The AI activity panel shows readable English and Chinese method names, supports hiding, showing, and locating the AI cursor, and explains the room restriction.
- `chart.notes`, `chart.events`, `chart.lines`, and `chart.metadata` are documented as permanent convenience readers with implementation guidance; `redux.recipe` is deprecated in favor of `transaction.preview` + `preview.frame({ previewId })` + `transaction.apply(previewId)`.
- Updated the LLM guide for Workbench MCP tools, read-only playback, asset writes, timing collections, and collaboration-room contracts.
- Removed process summaries, research drafts, and Chinese draft documents, and fixed links in the retained docs.
- Add conditional Windows Rust CI checks whenever `src-tauri/` changes, and run `cargo fmt --check`, `cargo check`, and `cargo test` on both Linux and Windows runners.
- Tighten Changeset validation by rejecting pull requests that add more than one `.changeset/*.md` file and enforcing the bilingual category heading whitelist (`新增`/`改进`/`修复` and `Added`/`Improvements`/`Fixes`).
- The event inspector's sampling, stick-to-next, cut, and swap actions are now icon-only buttons that show their names as hover tips, grouped on a floating toolbar docked to the bottom of the panel instead of inside the form, with dividers between the cells.
- The dock gains a stick-to-previous button. Both stick actions use the new stacked-event-cards-with-an-arrow glyphs, with the joined-to side drawn as a dashed card.
- Cut and swap use event-shaped glyphs: cut shows two stacked event cards split by a dashed line with a small scissors mark, and swap shows a vertical event bar with a semicircular exchange arrow on each side.
- The cut multiplier prompt now matches the dock's control height; a confirmed multiplier stays in effect for later cuts in the same run, while the start-up value still comes from Editor settings.
- Accept an optional `originKind` audit tag on collaboration commits and forward it on committed broadcasts, bounded to 64 characters.
- The segmented thumb and the input track decoration now share one layout read, so the controls a commit mounts or updates force a layout once instead of once per control.
- `preview.frame` and `preview.frameData` remain the direct shorthand for one small result and still reuse the same preview renderer.
- The guide now documents media jobs, the MCP `media` tool, and the chart schema contract.
- Consolidated the multi-edit history pager and apply actions into one full-width, bottom-docked single-row footer with an opaque surface and the editor-window backdrop image when enabled.
- Tightened the beat ruler and column gap between the note and event fields when both are visible, made the seam shrink responsively with available width, and updated the exclusive layout's middle-width calculation accordingly.
- Fixed the note direction rule in one place: reads treat `1` as above and everything else as below, writes use `0` for Hold and `2` for other kinds, and the editor, batch edits, clipboard and format readers/writers now share the same constants.
- Move the beat numbers of a notes-only or events-only timeline outside its left edge, and hide the notes timeline's beat numbers when both timelines are visible.

**Fixes**

- Fixed issues in the Steps script editor, compiler, and built-in script shortcut registration.
- Fix compilation errors in the Rust diagnostic bundle and local-update signature unit tests, restore the disposable test public key fixture, and fix Linux compatibility in external absolute resource path validation and directory save rollback so the Rust test suite passes on Windows and Linux. (contributed by @pashippercode)
- Fixed the note inspector's direction menu order: "Above" now appears first and "Below" second, matching the canvas axis.
- Fixed the blank-then-flash arrival when a chart opens from the library: the loading card no longer closes the moment the document is installed. It stays up until the workspace entrance has actually finished, signalled by the component that renders the workspace instead of a fixed duration, so the transparent phase is always covered.
- Fixed the events pane briefly showing the previously selected object: the event and shader inspector views preload when the pane registers, so a selection publishes in the same frame as the click; while a view is still unavailable the pane falls back to its empty state instead of another object's fields.
- Fixed the segmented control's selected fill growing in from nothing the first time the control appears (for example the 编辑 / 克隆 switch in batch editing): a zero measurement taken while the pane is hidden is ignored, and the first placement paints at its final size without a transition.
- Fixed event-layer switches not taking effect immediately during playback: session UI updates are no longer held until playback pauses, so the layer buttons, timeline, and Inspector now update as soon as a base or extended layer is selected.
- Cut, stick-to-next, stick-to-previous, and swap now run on the lines a multi-line selection covers, instead of doing nothing when the selected event lives on a line other than the active one.
- Cut parts now carry their own object ids, so selection and undo in multi-line editing no longer resolve several parts to the same event.
- Added multi-window Code Cell bridge pooling with active-focus and per-window routing, WebSocket ping/pong heartbeats, and exponential reconnect backoff, eliminating reconnect storms when multiple editor windows share one local service.
- Added end-to-end cancellation propagation across client disconnects, timeouts, MCP cancellation notifications, and chart close or switch transitions, aborting only the targeted Code Cell run or frame capture without disturbing concurrent runs or returning blank frames.
- Mounted Code Cell compatibility routes on the main port, exposed `aiPort` in `/api/health`, unified JSON error envelopes and HTTP status mapping, and raised preview frame resolution limits to cover 1080p.
- Hardened local service security with loopback `Host` validation against DNS rebinding, header and WebSocket subprotocol credential delivery, per-process write-token authentication across mutating main-port and shutdown routes, active-port isolation when editing next-launch port settings, and correct token-directory lookup when `REDUX_SERVER_DB` points outside the default data directory. (contributed by @pashippercode)
- Fix script scope cloning, branch diagnostic ordering, polymorphic event value editing, and multi-layer (layers 0..3 and extended) event reads and writes.
- Fix parameter shadowing of loop bindings, string concatenation, negative beat arithmetic, rational beat precision conversion, and Extension expression registration wiring.
- Fix built-in scripts (horizontal mirror, vertical mirror, convert to Hold, and convert to Tap/Flick/Drag) for beat division, preserving existing Hold durations, event track filtering, and back-side orientation mapping.
- Fix read-only sessions rejecting pure query scripts, active-line clamping after line deletion, incremental fingerprint updates during cross-line swaps, and explicit multi-line selection commits.
- Protect verified built-ins at runtime from `disable()`, failure-budget teardown, and emergency `disableAll()`, auto-recover stale persisted disable and removal markers on both desktop and browser startup, and support numeric-denominator `beatOffset` round-trips plus legacy aggregation `field` forwarding.
- Fix Extension sandbox inbound message serialization deadlocks during blocking dialogs or re-entrant calls with bounded inbound request concurrency and disposal guards, fix `ui.progress` cancellation forwarding and early-abort map leaks, prevent non-checkbox modal inputs from overwriting submitted values with `false`, and stop caught `activate()` RPC rejections from tearing down loading.
- Fix GitHub monorepo Extensions with `i18n.json` failing desktop staging due to prefixed paths, keep forced package reloads waiting until their queued refresh pass finishes, restore inline stale-byte review and failure retry controls while keeping unreviewed files and non-failed blocked rows disabled, add in-session safe-mode exit, and scope the native watchdog heartbeat to enabled third-party Extensions.
- Fix host script failure notices silently dropping without package `ui.notice`, toolbar Extension picker hiding read-only scripts, script guide default select values and keyboard handling, and global shortcuts blurring or leaking through Extension UI form, listbox, and combobox controls. (contributed by @pashippercode)
- Batch-edit disturbance now resamples for every preview and apply instead of replaying one fixed seed after an undo, a repeated apply, or a reopened draft. Each event track (such as X and Y) draws from its own stream, so two tracks no longer receive the same disturbance sequence.
- Fixed Inspector and batch-edit stalls when a large selection is active: a frame repaint no longer re-renders every mounted pane, the batch plan no longer deep-clones each object, and the "did it change" pass no longer JSON-round-trips every planned object.
- Fixed the sidebar stall when only one to four objects are selected: the note property form is no longer unmounted and rebuilt just because the selection widened, so its focus and draft survive.
- While a marquee or a left-button sweep changes the selection, the batch preview no longer replans the whole batch every frame; it plans once for the final selection when the gesture ends.
- Fixed multi-edit previews showing the source notes or events again when moving items by line or layer, which duplicated the same content in preview; previews now hide the moved source objects.
- Fixed timeline event value labels crossing the top column headings: top and bottom value labels are both clipped at the header band, the top value stays green beneath the header while its end is out of view, rises with the bottom value, and disappears behind the band; single-line, multi-line, and selected value chips share the behavior.
- Fixed UI scaling for checkboxes, select chevrons, color inputs, range thumbs, toasts, compact and small buttons, split action buttons, the extension picker, toolbar spacing, sidebar badges, and progress and spectrum markers so they scale without clipping.
- Preserved the fallback preview visibility in `applyEditorSettings` when all three stage region toggles (notes, events, and preview) are off, preventing a blank preview after reopening a chart or changing settings.
- Sized detached preview overlay canvases from `frame.width` and `frame.height` instead of collapsed `1×1` DOM layout bounds during offscreen frame capture and video export.
- Composited the game HUD into `ShaderPipeline` right before the first `global: true` shader pass while keeping editor judge-line numbers and arrows crisp on the separate overlay canvas.
- Enabled premultiplied alpha when uploading `overlayCanvas` to `ShaderPipeline`'s premultiplied composite pass and cleared the shared staging canvas before scaled uploads, fixing over-bright multi-press halos and translucent notes under active shaders. (contributed by @pashippercode)
- RPE/RPER exports now write the native compatibility defaults directly instead of creating a `ReduxExportDefaults` rollback layer; the single export projection removes Redux runtime object IDs while preserving the native RPE `META.id`.
- Collaboration snapshots continue to use the complete in-memory chart and bypass file-export projection, so live changes can still address objects by their runtime IDs.
- The X-axis grid count now sets the number of grid lines directly, and a fractional value changes the spacing instead of being floored away.
- Lines are evenly spaced around x = 0: an odd count puts the centre line in the middle, an even count has none, and every neighbouring pair is the same distance apart; values below 1 clamp to 1.

**Contributors**

- @pashippercode
