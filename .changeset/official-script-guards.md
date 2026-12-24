---
"rpe-redux": patch
---

### 中文

**改进**

- 官方内置脚本现在会区分实际更新与无需修改的对象数量，并在未选中任何对象时给出明确提示。
- MirrorY 直接遍历选中的全部事件，按值类型统一更新数值事件，不再写死 `moveXEvents`，并报告跳过和未变化的数量。
- 脚本画布的滚轮平移改为与其他画布操作一致的平滑过渡，`如果` 与配对的 `否则` 块保持同一缩进。
- 新 `如果` 默认不包含 `否则`，在 `如果` 编辑器里通过标准左右字段行（左侧文字、右侧无底色 checkbox）勾选“启用否则块”后才创建并显示配对 `否则`；两者使用同一块表面，选择任一都会同步选中两块，删除也同步，根层 `如果` 的 `否则` 自然没有左侧连接线。
- 选中任意带嵌套步骤的作用域时，只点亮该作用域自身及其直接子步骤、配对分支块所在这一层的连接线，不继续深入更深的作用域；高亮直接改原连接线的边框颜色，不再叠加会拉伸圆角的 SVG 描边。
- `如果` 启用配对 `否则` 后，左侧竖线按块段交接：保留 `如果` 标题中心向下的弯头，再接到 `否则` 的弯头，并从弯头继续向下，不再由 `如果` 的整段竖线穿过弯头。
- 脚本画布新增红色“主流程”入口和可拖拽的黄色 `过程` 块：主流程是实际运行入口，每个过程有稳定标识符、可改名的随机默认名和独立步骤列表；录制结果先生成黄色过程草稿，不再直接插入主流程，主流程与过程之间可拖入拖出步骤。
- 红色主流程标与每个黄色过程标紧贴自己的步骤列表，没有额外留白；拖动任一顶标可把整套步骤移到画布上的任意位置，位置按脚本持久化，`goto` 箭头会跟随移动后的目标。
- “添加节点”菜单收纳“新建过程”，并按“选择 / 音符 / 事件 / 控制”折叠分类减少一次展示的长列表；新过程会在与所有已有流程保持最小间距的空位中自动落座，并让所有黄色过程组成的包围矩形尽量接近正方形，双击黄色顶标文字可改名，拖动顶标任意位置（包括名称）即可移动整套步骤。
- 修正画布层级：编辑器虚线连接落到步骤与流程组之下，不再盖住节点；选中步骤使用强调色边框与紧贴边缘的内嵌描边，不填充实心底色。添加菜单内“新建过程”和“新建参数”并排放在顶部主操作组，全部菜单项严格左对齐；鼠标悬停黄色过程标会给整个过程（含所有步骤）描边，并可通过标上的折叠按钮收起/展开步骤。
- 修复录制停止后无步骤的问题：录制器改为跟随当前编辑器 Session，不再绑定进入页面时的旧 Session；录制结果会提示生成的过程草稿步骤数、跳过数或失败原因。录制的 `insertedCount` 改为真实转换步骤数，零转换不再误报成功；有未应用步骤编辑时会先阻止开始录制，避免草稿丢失。
- 录制停止时按脚本当前的实时步骤状态追加过程，不再使用开始录制时的快照；同一批录制里新建音符/事件后再移动、改字段或删除，会合并回创建步骤（删除则相互抵消），不留下依赖 selection 的后续修改步骤。BPM 列表替换已从录制载荷、推断、重放、校验和步骤转换中彻底移除，录制过程中只改 BPM 会被忽略，不会产生脚本步骤。
- 录制步骤转换补齐多判定线与事件编辑：批量音符跨判定线移动会同时更新 `lineIndex`（相对当前线移动同一 `targetLineDelta`）；文本事件创建、颜色/数值事件的开始结束值更新、贝塞尔/贝塞尔控制点与缓动字段会生成对应赋值；删除判定线按录制时的线索引直接删除，不再依赖删除瞬间的线选择。
- 脚本音符字段补齐 `hitSound`，事件字段补齐 `inst`、`font`，录制与转换补齐判定线 `alphaControl` / `posControl` / `sizeControl` / `skewControl` / `yControl` 控制曲线；`extendFields` API 注册的合法标识符字段（`note` / `event` / `judgeLine`）会实时成为脚本可读可写字段，进入赋值字段选择器、公式点号补全、编译器校验与类型检查，并随录制快照、补丁、推断、重放和宏转脚本一起保留。卸载扩展后引用立即失效。
- 插件设置卡片的拖拽握柄调整为 10×15 的对称圆点网格，圆点在按钮内水平、垂直居中。
- `goto` 只能进入黄色过程，画布用黄色实线箭头把它连到目标过程顶部的黄色标；执行到 goto 时进入过程、跑到过程末尾后回到下一条 step，支持嵌套；运行时用控制流深度上限拦截递归回环，缺失/指向主流程的目标产生明确诊断。
- 录制后的步骤提供审阅建议：识别按当前 selection 批量操作的循环、硬编码的判定线索引以及批量数值（建议提取为参数）；单次普通数值字段不弹参数建议。
- 提示消息新增独立浮层的 `fx` 引用选择器，可在光标处插入当前作用域的变量、参数、对象字段和集合计数；如果编辑器只保留统一的表达式条件，并新增 `value.isNumber()` 类型谓词。
- 表达式编辑器和引用面板共用嵌套引用面板：数值（三角、取整、运算、随机）、集合与文本（集合、字符串、类型判断）、节拍、变量与参数、上下文常量都折叠为层级分类，最近使用是普通样式的独立可折叠组；`count`、`sum`、`filter`、`map` 与 `isNumber` 都可直接点选，并按光标位置生成方法调用。
- 浮动的表达式编辑器改为左侧公式编辑（最近使用位于左栏底部）、右侧嵌套引用面板的左右栏布局，窄视口下再上下堆叠。
- 表达式输入框支持上下文补全：点号后按接收值类型列出字段与可用方法，普通输入达到 3 个字符后也会建议作用域变量、参数、循环变量、常量和函数；候选项用紧凑的图标区分类型（悬停与辅助技术可读），当前项详情展示签名或类型和说明，方向键与 Enter/Tab 可选用，Escape 关闭。
- 批量编辑与事件克隆现在录制为一个原生 `batch` 步骤：完整保留面板 recipe 与克隆 division，执行时复用同一套批量 planner；随机 seed 不写入脚本，每次运行独立生成。
- 脚本已从 Extension 包体系独立出来：每个脚本保存为自己的文件夹（`user-data/scripts/<id>/`，内置脚本位于 `src/assets/scripts/<id>/`），注册时自动创建 `scripts.<id>` 快捷键命令，触发即执行整段脚本；插件不再声明或注册脚本，脚本编辑不再区分 Step 与外部代码块。
- 脚本文案统一进入脚本自己的 i18n 目录：名称、描述和提示文案由系统自动保存或生成隐式键，编辑界面不暴露键名；脚本详情右上角的“流程 / 文本”切换可进入文本页，以左侧标签、右侧固定高度输入的简洁表格编辑名称与描述，并按“源语言 → 目标语言”两列编辑提示文案。目标语言可添加并设为新的源语言，旧源语言内容会保留并在新源语言缺失时兜底；留空时自然回退源语言，不显示完成度或缺失警告，也不影响保存与运行。切换界面语言会立即更新脚本名称、描述、流程摘要、提示以及快捷键标题。
- 官方内置脚本继续保留原有的显式语义化键；脚本文件夹新增可选的 `i18n.json`，桌面端与 Web 偏好镜像都会保存、迁移并读取这些文案目录。

### English

**Improvements**

- Official built-in scripts now report updated and unchanged object counts and explain when nothing is selected.
- MirrorY walks every selected event directly, updates numeric events by value type without hard-coding `moveXEvents`, and reports skipped and unchanged counts.
- Wheel panning on the script canvas uses the same smooth transition as the other canvas operations, and the `if` and `else` branch labels share one inset.
- A new If has no Else; toggling “Enable else block” in a standard label-left/control-right field row (with a plain checkbox and no chip background) creates and shows the paired Else. Both use the same block surface, selecting either selects both, and deleting either removes the pair, so a root-level Else naturally has no left connector.
- Selecting a scope with nested steps lights only its own connector and those of its direct child steps and paired branch block, without descending into deeper scopes; highlighting recolors the original connector borders instead of layering an SVG stroke that stretches the rounded corner.
- With the paired Else enabled, the If/Else rail keeps the If header's downward bend, hands off at the Else elbow, and continues below it instead of drawing a single If-wide vertical line behind the elbow.
- The script canvas now has a red Main Flow entry and draggable yellow Procedure blocks. Main Flow is the executed entry; each Procedure has a stable id, an editable random default name, and its own step list. Recording creates a yellow procedure draft instead of changing Main Flow, and steps can be dragged between Main Flow and any Procedure.
- Each red Main Flow badge and yellow Procedure badge sits flush against its own steps; dragging a badge moves that whole stack to any canvas position, offsets persist per script, and goto arrows follow the moved target.
- The Add Node menu now contains New Procedure and groups its entries into collapsible Selection, Notes, Events, and Control sections to shorten the initial list. A new Procedure is auto-placed in a free spot with minimum clearance from every existing flow, choosing positions that keep the combined yellow Procedure bounds close to square; double-clicking the yellow badge name renames it, and dragging anywhere on the badge moves the whole stack.
- Canvas layering is corrected so the editor's dashed connector renders beneath steps and flow groups instead of covering nodes; selected steps use an accent border and an inset edge-only halo without a solid background fill. New Procedure and New Parameter share the top primary-action group in the Add menu and every entry is strictly left-aligned. Hovering a yellow Procedure badge outlines the whole Procedure including all its steps, and a collapse control on the badge hides or restores its steps.
- Recording now follows the current editor Session instead of a stale Session captured at startup, fixing empty takes after stopping. Completion toasts report the generated Procedure draft step count, skipped count, or failure; `insertedCount` is the actual converted step count so zero-conversion takes fail instead of reporting success; unsaved step-editor changes block starting a take to prevent draft loss.
- Stopping a take appends the Procedure to the script's current live steps instead of a start-of-recording snapshot. Moving, patching, transforming, or deleting a note/event created earlier in the same take folds into that create step (create then delete cancels out), so no selection-dependent follow-up modification remains. BPM-list replacement is removed entirely from recorded payloads, inference, replay, validation, and step conversion; BPM-only edits during recording are ignored and never produce script steps.
- Macro-to-script conversion now includes multi-line and event edits: batch note moves across judge lines also advance `lineIndex` by the recorded `targetLineDelta`, text event creation and numeric/color event start/end updates plus bezier/bezier-point/easing fields emit matching assignments, and judge-line deletion addresses the recorded line index directly instead of relying on the line selection at stop time.
- Script note fields now include `hitSound`, event fields include `inst` and `font`, and recording/conversion now preserve judge-line `alphaControl`, `posControl`, `sizeControl`, `skewControl`, and `yControl` curves. Valid identifier fields registered through the `extendFields` API on notes, events, and judge lines are live script read/write fields: they appear in the assignment field picker and dot completion, pass compiler validation and typing, and survive macro snapshots, patches, inference, replay, and macro-to-script conversion. Unloading the owner immediately invalidates references.
- The drag grip on Extension settings cards uses a symmetric 10×15 dot grid, keeping the dots centered inside the button.
- A `goto` step can enter only a yellow Procedure and is drawn as a solid yellow arrow to that Procedure's yellow top badge. Calling a Procedure runs it to its final step and returns to the next statement after the goto; nested calls work, while the runtime control-flow depth limit stops recursive cycles and missing or main-targeting references produce explicit diagnostics.
- Recorded steps carry review advice for selection-scoped loops, hard-coded judge-line indices, and batch numeric values (suggesting extraction to parameters); ordinary single numeric fields do not prompt.
- Notice messages gain a separate floating `fx` reference picker that inserts scoped variables, parameters, object fields, and collection counts at the caret; the if editor keeps one expression condition, and `value.isNumber()` is available as a typed predicate.
- The expression editor and reference bar share a nested palette: methods live under collapsible numeric, collections-and-text, and beat families with their smaller groups inside; variables/parameters and context constants are separate sections; and recently used insertions form an ordinary collapsible group. `count`, `sum`, `filter`, `map`, string methods, and `isNumber` insert callable syntax at the caret.
- The floating expression editor lays its formula pane, with the recent group at its bottom, beside the nested reference palette and stacks them only on narrow viewports.
- Expression inputs offer context-aware completion: a dot suggests the receiver's fields and methods, and any bare word of three characters suggests in-scope variables, parameters, loop bindings, constants, and callable helpers. Candidates use compact kind icons (with hover and assistive labels), while the active candidate detail shows its signature or type and description; arrow keys and Enter/Tab choose, and Escape closes.
- Multi-edit and event cloning now record as one native `batch` step: the panel recipe and clone division are preserved, execution reuses the same batch planner, and random seeds stay out of scripts so each run generates its own seed.
- Standalone scripts are now independent of Extension packages: each script lives in its own folder (`user-data/scripts/<id>/` for user scripts and `src/assets/scripts/<id>/` for shipped scripts), registration automatically creates a `scripts.<id>` shortcut command that runs the whole script, and Extensions no longer declare or register scripts or script shortcuts. Script editing no longer distinguishes between Steps and external code blocks.
- Script text now lives in each script's own i18n catalog: names, descriptions, and Notice texts either keep explicit keys or receive generated hidden keys, and the Flow / Text switch at the top right opens a fixed-height text sheet where name and description use left label / right input rows and Notice copy is a source → target column table without exposing key names. Target languages can be added and promoted to the new source language while the old source copy stays available as fallback; empty fields quietly fall back to the source language, with no completion meter, missing-translation warning, or save/run blocker. Switching the UI language updates script names, descriptions, flow summaries, notices, and shortcut titles immediately.
- Shipped scripts retain their existing explicit semantic keys; script folders gain an optional `i18n.json`, and both the desktop host and the Web preference mirror store, migrate, and read these catalogs.
