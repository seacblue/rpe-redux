---
"rpe-redux": minor
---

### 中文

**新增**

- 重构脚本工作台为窄侧栏列表与全工作区二级编辑页：窄侧栏仅展示可搜索与分组的脚本列表、内置参考模板（含可一键运行与复制修改的“拆线 / Split Line”模板）、单行运行按钮和新建入口；打开、新建或复制任意脚本时自动展开全工作区编辑页，并在返回、收起、关闭、按 `Esc`、切换侧栏面板或外部跳转时统一保护未保存的草稿。
- 在脚本编辑页顶栏提供与“设置 → 快捷键”实时双向同步的快捷键绑定控件、手势触发器配置弹窗（支持按住修饰键输入数字或字母序列并在屏幕顶部显示实时序列气泡，以及按键按下/抬起边沿触发），并新增可重新绑定的“快速运行当前编辑的脚本”快捷键（默认 `Ctrl+Shift+Enter`，支持在主谱面和脚本工作台非输入区域运行并提示受影响数量）。
- 为新增的全谱面制谱步骤（移动、克隆、选区操作、切换判定线、BPM 与拍号、判定线分组、标记、着色器事件与全局特效）提供可视化节点表单，并在表达式编辑器中提供只读触发器上下文及属性候选。
- 升级脚本表达式编辑器为渐进式双视图：步骤与对象字段默认展示直观的表单控件，点击 `fx` 即可展开实时双向公式栏、变量与数学函数引用插入菜单、分层结构检查器、可点击的子表达式导航与表达式局部撤销/重做。
- 新增脚本流程画布视口控制栏（放大、缩小、缩放百分比、适应视口与复位 100%）、内置脚本只读徽标与“复制为我的脚本”操作、双语编译诊断摘要、运行前影响统计预览，以及脚本运行历史面板。
- 在动作库补齐变量定义、计数循环、独立字段赋值、动作搜索与控制块分支插入位置选择，并在参数弹窗的滑块旁补齐精确数值输入框和“恢复默认”操作。

**修复**

- 修复新建节点的默认绑定名拼接异常、返回后立即重开脚本时的面板切换竞态、触发器配置弹窗在矮窗口下被裁剪或被浮动步骤卡片遮挡，以及内置只读脚本显示空白动作栏或重复复制按钮的问题。
- 修复脚本流程拖拽嵌套时误丢步骤（并支持多选整体拖拽）、空循环体与末尾槽位难以落点、折叠分支标题消失、折叠分支内隐藏槽位误触发、系统开启“减弱动画”时编辑卡片无法关闭，以及编辑嵌套更新步骤时误改外层循环数据源的问题。
- 修复浮动步骤卡片随画布缩放变形或越界裁剪、滚轮平移与 `Ctrl+滚轮` 缩放冲突、节点连线反向折返、工作台内快捷键和手势穿透修改后台谱面、在文本输入框内误触发快速运行，以及扩展脚本自定义触发器覆盖时重复执行或丢失其余触发器的问题。
- 修复公式解析破坏引号内文本、误删名为 `field` 的标识符、无法往返保留语义目标、拍值比较与随机函数调用、异构数组字面量以及复合表达式编辑中的撤销状态问题，同时修复数组列表写入无效数值和拍值分母允许为 `0` 的问题。
- 修复对象步骤目标下拉不可选、新建与更新步骤隐藏必要字段、部分字段类型错配、带参本地脚本与模板在编辑器中误报未知参数、参数弹窗取消时误报错误并记录失败、快捷运行漏用扩展本地化文本，以及多判定线分配器无法分配多条线或提前写入撤销历史的问题。

### English

**Added**

- Redesign the script workbench into a list-only narrow sidebar plus a full-workspace secondary editing page: the sidebar shows searchable script folders, forkable built-in reference templates (including "Split Line"), per-row run buttons, and creation controls; opening, creating, or duplicating any script auto-expands the secondary page with unsaved-draft protection across Back, Collapse, Close, `Esc`, sidebar switches, and external navigation.
- Add an inline shortcut binding control in the script header synced bidirectionally with Settings → Shortcuts, a gesture trigger configuration popover (supporting hold-modifier digit or alphanumeric sequences with a live top-center HUD pill, plus key-down and key-up triggers), and a rebindable "Quick-run active editing script" shortcut (default `Ctrl+Shift+Enter`, running live drafts from the main chart or non-text workbench areas with an affected-count notice).
- Add visual step forms for charting primitives including move, clone, selection updates, active-line switching, BPM/timing edits, line groups, markers, shader events, and effects, and expose read-only trigger context candidates in the expression editor.
- Upgrade script expression editing to a progressive dual view: fields start with native schema controls and expand via `fx` into a live bidirectional formula bar, scoped variable and math reference menu, structured node inspector, clickable sub-expression navigation, and local expression undo/redo.
- Add flow-canvas viewport controls (zoom in/out, zoom readout, fit to view, reset to 100%), read-only badges and one-click duplication for built-in scripts, localized diagnostics summaries, pre-run impact previews, and a per-script run history view.
- Add variable definition, counted loops, standalone field assignment, action search, and branch insertion selectors to the action library, plus paired numeric inputs alongside sliders and a "Reset to defaults" button in the parameter dialog.

**Fixes**

- Fix malformed default binding names on newly created nodes, rapid back-to-reopen inspector transition races, trigger configuration popovers clipping in short windows or stacking beneath step cards, and empty palettes or duplicate copy buttons on read-only built-in scripts.
- Fix step loss when dragging nested steps (with multi-select drag support), unreachable drop zones on empty or trailing loop slots, disappearing collapsed branch headers, hidden slots inside collapsed branches capturing drops, step cards getting stuck under reduced-motion settings, and editing a nested update step overwriting its parent loop source.
- Fix floating step cards scaling with canvas zoom or clipping outside the viewport, wheel panning conflicting with `Ctrl+wheel` zooming, reversed node connectors, shortcuts or gestures leaking from the workbench into the chart behind it, quick-run firing inside text inputs, and overridden extension triggers executing twice or dropping additional triggers.
- Fix formula normalization corrupting quoted strings or standalone `field` identifiers, lossy round-trips for semantic targets, beat equality checks, `random()` calls, invalid heterogeneous array literals, and expression undo state updates, along with invalid number-list entries and zero beat denominators.
- Fix disabled target pickers on chart-object steps, missing create/update fields, mismatched field editor types, valid parameters on local and template scripts showing unknown-parameter diagnostics, cancelled parameter dialogs reporting errors or failed runs, missing extension localization in parameter prompts, and multi-line allocation failing past the first line or mutating undo history early.
