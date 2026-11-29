# Handoff: `forEach` 内部变量被错误标记为无作用域

## 任务状态

请接手并修复脚本工作台的一个真实 UI/作用域分析 bug。当前用户要求我停止继续修改，只留下这份交接文档。

工作区是一个**高度脏的共享工作区**，包含很多与本问题无关的未提交修改和新增文件。接手前先运行 `git status --short`，只触碰脚本编辑器/作用域分析相关文件；不要重置、清理或覆盖其他改动。

## 用户看到的现象（以截图为准）

左侧脚本流程明确显示：

```text
令变量 note 在以下集合内遍历 chart.notes
  将 note 的 positionX 字段设为 0
  将 note 的 isFake 字段设为 0
  将 note 的 color 字段设为 #FFFFFF

令变量 event 在以下集合内遍历 chart.events
  将 event 的 startTime 字段设为 [0, 0, 1]
```

用户点击第一条 `note.positionX` 打开右侧「编辑修改目标」对话框。右侧上方目标摘要显示 `note 的 positionX 字段`，但下面的表达式输入框内容是 `note`，边框为红色，底部「应用」按钮禁用。

关键事实：`note` **确实位于 `forEach note in chart.notes` 的内部**。这不是节点被拖出循环，也不是用户误用了作用域。

## 已经尝试过、但不能视为修复的改动

之前的排查做过两类猜测：

1. 在 `src/core/extensions/steps.ts` 中让 `chart.notes()` / `chart.events()` 等集合方法推断为数组，试图让循环体注入 `note` / `event` 绑定。
2. 在 `src/frontend/screens/editor/inspector/scripts/ExpressionInspector.tsx` 中放宽绑定匹配，试图只按变量名判断，避免 binding object 元数据不同导致误报。

截图证明问题仍然存在。因此不要再重复声称“数组类型推断已修复”或“按名字匹配已修复”。需要沿着实际 UI 数据流继续追踪：流程树节点保存的表达式、进入编辑对话框时传入的 `bindings`、表达式验证器返回的 issue，以及应用按钮禁用条件是否使用了另一份/过期的作用域状态。

## 建议的排查顺序

### 1. 先还原实际验证链路

从截图中的红色输入框开始追踪，不要从运行时执行器开始猜：

- `src/frontend/screens/editor/inspector/scripts/ExpressionInspector.tsx`
- `src/frontend/screens/editor/inspector/scripts/ExpressionEditor.tsx`
- `src/frontend/screens/editor/inspector/scripts/scriptExpressionEditorModel.ts`
- `src/frontend/screens/editor/inspector/scripts/scriptEditorModel.ts`
- `src/frontend/screens/editor/inspector/scripts/scriptEditorOperations.tsx`
- 相关的 `scriptFlow*`、`scriptNodeEditors*` 文件
- `src/core/extensions/steps.ts`
- `src/core/extensions/compiler/`、`expressionRegistry.ts`、`scriptProgram.ts` 等编译/表达式文件

确认以下每一步的值：

```text
flow node / target field
  -> 编辑对话框初始 expression（这里应为 note）
  -> 当前 bindings（必须包含 note，且来自该循环节点）
  -> expression parser / validator
  -> scope issue / isValid
  -> Apply disabled
```

特别检查是否有两个不同的 `note` 来源：一个是左侧流程渲染所用的 bindings，另一个是右侧编辑器从父节点或全局上下文重新计算的 bindings。

### 2. 检查绑定身份，而不是只看名字

目标不是简单地永久放宽成“同名即有效”。正确规则应是：

- 循环体内的 `note` 对当前循环绑定有效；
- 循环体外的 `note` 仍然无效；
- 嵌套循环中同名变量应遵守最近的词法绑定；
- 绑定对象/类型信息缺失时，不能让 UI 使用另一棵树或旧快照误判。

需要查清楚循环变量绑定是否只存在于 flow projection/render model 中，却没有传到 expression editor 的验证上下文；或者 `bindings` 的 `object`/owner 标识在序列化、复制、编辑目标转换过程中发生了变化。

### 3. 用最小复现先写回归测试

至少覆盖：

1. `forEach note in chart.notes` 的循环体内表达式 `note`：有效、不红、Apply 可用；
2. 同一表达式移到循环外：无效、保持红色；
3. `forEach event in chart.events` 的 `event`：有效；
4. 嵌套循环和同名变量：使用最近一层绑定；
5. 通过截图对应的“编辑修改目标”对话框打开已有 `note.positionX` 节点，而不是只测底层类型推断。

测试优先放在现有脚本 UI 测试目录，优先复用：

- `src/test/extensions/ui/scriptControlFlow.test.mjs`
- `src/test/extensions/ui/scriptExpressionEditor.test.mjs`
- `src/test/extensions/ui/scriptBlocks.test.mjs`

不要只增加一个“bindings 数组包含 note”的单元测试；那种测试可能通过，但截图中的实际 editor validator 仍然失败。

## 验收标准

修复完成后必须同时满足：

- 截图场景中，右侧输入框里的 `note` 不再红色；
- 「应用」按钮可用，并能成功提交修改；
- `note.positionX`、`note.isFake`、`note.color` 三个目标都能编辑；
- `event.startTime` 仍能编辑；
- 循环外的 `note` 仍被判为无作用域；
- 不靠删除 scope 校验、不靠全局允许任意变量、不靠永久同名兜底；
- 新增回归测试覆盖真实编辑对话框链路；
- 运行聚焦测试，再运行 `npm run check`；若运行 `npm run verify`，把既有失败与本次失败明确区分。

如果能启动开发页面，必须用真实 UI 验证截图场景；不要只通过内部状态、脚本调用或“模拟点击”宣称完成。需要把修复前后关键输入框和 Apply 状态作为可核验证据。

## 重要边界

- 用户已经明确指出问题是“变量在定义域之后的内部，却被显示为没有作用域”。不要再次把原因归咎于拖拽层级，除非能拿出树结构证据证明截图中的节点不在循环体内。
- 不要继续做与该 bug 无关的功能、构建、粒子效果、设置页或工作台导航改动。
- 不要清理共享工作区中其他 agent 的改动。
- 之前的“已修复”结论不可靠；以当前源码、最小复现和真实 UI 结果为准。

## 最终交接输出

完成后请报告：

1. 根因所在的具体数据流/函数；
2. 修改的文件和为什么修改；
3. 最小回归测试内容与结果；
4. 真实 UI 验证结果；
5. 仍存在的与本问题无关的失败或脏工作区情况。
