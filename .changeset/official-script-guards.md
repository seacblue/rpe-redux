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
- 提示消息新增独立浮层的 `fx` 引用选择器，可在光标处插入当前作用域的变量、参数、对象字段和集合计数；如果编辑器只保留统一的表达式条件，并新增 `value.isNumber()` 类型谓词。
- 表达式编辑器和引用面板共用嵌套引用面板：数值（三角、取整、运算、随机）、集合与文本（集合、字符串、类型判断）、节拍、变量与参数、上下文常量都折叠为层级分类，最近使用是普通样式的独立可折叠组；`count`、`sum`、`filter`、`map` 与 `isNumber` 都可直接点选，并按光标位置生成方法调用。
- 浮动的表达式编辑器改为左侧公式编辑（最近使用位于左栏底部）、右侧嵌套引用面板的左右栏布局，窄视口下再上下堆叠。
- 表达式输入框支持上下文补全：点号后按接收值类型列出字段与可用方法，普通输入达到 3 个字符后也会建议作用域变量、参数、循环变量、常量和函数；候选项用紧凑的图标区分类型（悬停与辅助技术可读），当前项详情展示签名或类型和说明，方向键与 Enter/Tab 可选用，Escape 关闭。

### English

**Improvements**

- Official built-in scripts now report updated and unchanged object counts and explain when nothing is selected.
- MirrorY walks every selected event directly, updates numeric events by value type without hard-coding `moveXEvents`, and reports skipped and unchanged counts.
- Wheel panning on the script canvas uses the same smooth transition as the other canvas operations, and the `if` and `else` branch labels share one inset.
- A new If has no Else; toggling “Enable else block” in a standard label-left/control-right field row (with a plain checkbox and no chip background) creates and shows the paired Else. Both use the same block surface, selecting either selects both, and deleting either removes the pair, so a root-level Else naturally has no left connector.
- Selecting a scope with nested steps lights only its own connector and those of its direct child steps and paired branch block, without descending into deeper scopes; highlighting recolors the original connector borders instead of layering an SVG stroke that stretches the rounded corner.
- With the paired Else enabled, the If/Else rail keeps the If header's downward bend, hands off at the Else elbow, and continues below it instead of drawing a single If-wide vertical line behind the elbow.
- Notice messages gain a separate floating `fx` reference picker that inserts scoped variables, parameters, object fields, and collection counts at the caret; the if editor keeps one expression condition, and `value.isNumber()` is available as a typed predicate.
- The expression editor and reference bar share a nested palette: methods live under collapsible numeric, collections-and-text, and beat families with their smaller groups inside; variables/parameters and context constants are separate sections; and recently used insertions form an ordinary collapsible group. `count`, `sum`, `filter`, `map`, string methods, and `isNumber` insert callable syntax at the caret.
- The floating expression editor lays its formula pane, with the recent group at its bottom, beside the nested reference palette and stacks them only on narrow viewports.
- Expression inputs offer context-aware completion: a dot suggests the receiver's fields and methods, and any bare word of three characters suggests in-scope variables, parameters, loop bindings, constants, and callable helpers. Candidates use compact kind icons (with hover and assistive labels), while the active candidate detail shows its signature or type and description; arrow keys and Enter/Tab choose, and Escape closes.
