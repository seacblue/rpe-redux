# 脚本表达式编辑器信息架构方案

> 状态：设计讨论稿
>
> 目标：先统一表达式编辑器的文字信息和层级导航规则，再决定 UI 实现。本文只提出方案，不代表已经修改产品界面。

## 1. 问题概述

当前表达式编辑器已经可以把表达式拆成可选的 AST 节点，也支持通过上下箭头在父子节点之间移动。但界面仍然有两个明显的信息缺口：

1. 选择叶子节点后，右侧通常只出现一个输入框或下拉框。用户看不到当前节点的 AST 类型、它代表什么、这个控件可以修改哪些内容。
2. 选择非叶子节点后，底部常驻一句类似“选择子节点”的提示。这句话没有说明当前节点有哪些可编辑部分，也不会随着当前节点、可进入的分支和已经选中的路径实时变化。

因此，编辑器现在更像“能操作的控件集合”，还不像“带结构说明的 AST 编辑器”。

## 2. 设计目标

### 2.1 每个选中节点都回答三个问题

选中任意节点后，界面必须让用户知道：

- 这是什么节点：例如 Member、Literal、Method Call、Binary Expression；
- 它在表达式中的作用是什么：例如“访问对象的一个属性”“一个数字常量”“对数组求和”；
- 当前可以改什么：例如 receiver、属性名、运算符、左右操作数或方法参数。

### 2.2 控件采用“左侧 label，右侧 field”

编辑区域统一采用属性表形式，而不是把多个没有标题的控件横向堆在一起：

```text
节点类型       Member
访问对象       note
属性名         positionX
结果类型       number
```

对于暂时不能编辑的值，也要显示为只读 field，并在必要时附带说明，而不是完全隐藏。

### 2.3 底部区域解释语义，复合节点提供可重组槽位

底部区域不应固定写成“选择子节点”。它首先要告诉用户当前 AST 表达式“是什么意思”；当节点有多个结构槽位时，再告诉用户这些槽位如何被拖动、替换和重组。

例如 `chart.notes` 底部应直接显示：

```text
从当前谱面读取 notes 字段，结果是 Note 数组
```

而 `x + y` 这类复合节点底部应显示它的可重组结构：

```text
这是一个二元表达式：左值 + 右值
拖动左值或右值，可替换或重组这个表达式
```

因此底部信息由两部分组成：

- 语义说明：当前表达式代表什么、结果是什么；
- 重组提示：当前节点有哪些可拖拽槽位、每个槽位接受什么类型的表达式。

它不把“AST 子节点”当成用户必须主动理解的术语。

### 2.4 保留 AST 结构，不把界面做成另一套语言

用户看到的是 AST 的可理解投影，而不是内部 `field` 推导结果。表达式仍然以 `member`、`method`、`binary` 等用户可编辑节点为基础；类型、可写性和解析结果作为分析信息展示。

## 3. 建议的整体布局

表达式编辑器建议稳定为四层：

```text
┌──────────────────────────────────────────────┐
│ 表达式预览：chart.notes                       │
├──────────────────────────────────────────────┤
│ 当前节点：Member                              │
│ 说明：访问 receiver 的一个属性                │
├──────────────────────────────────────────────┤
│ 节点属性                                      │
│   Receiver       [chart                ]      │
│   Member name    [notes                ]      │
│   Result type    [Array<Note>       只读]     │
├──────────────────────────────────────────────┤
│ 语义说明：从当前谱面读取 notes 字段，结果是 Note 数组 │
│ 可重组槽位：Receiver [chart] · 属性 [notes]      │
└──────────────────────────────────────────────┘
```

其中：

- 顶部表达式预览继续承担 AST 路径选择；
- 中间标题和说明解释当前节点；
- 属性表展示当前节点的所有字段；
- 底部显示当前语义说明，以及可拖拽、可替换的结构槽位，并随表达式实时更新。

父节点选中后，子节点仍然不单独高亮、不响应 hover；底部导航可以显示子节点入口，但不能与“当前高亮”混为一谈。

## 4. 节点说明模型

不要在每个 React 分支里手写标题和说明。建议建立一个面向 UI 的节点描述表：

```ts
interface ExpressionNodeDescriptor {
  kind: ExpressionValueKind;
  title: string;
  description: string;
  role: "leaf" | "composite";
  parts: readonly ExpressionPartDescriptor[];
}

interface ExpressionPartDescriptor {
  key: ExpressionPathPart;
  label: string;
  description?: string;
  editable: boolean;
  childPath?: ExpressionPath;
}
```

这个描述表只负责用户界面语义，不替代 compiler 的类型推导。每个实际 field 仍然由当前表达式和分析结果决定。

建议至少覆盖以下节点：

| AST 节点          | 标题                           | 说明                           |
| ----------------- | ------------------------------ | ------------------------------ |
| `member`          | Member / 成员访问              | 从一个对象上读取或写入一个属性 |
| `method`          | Method Call / 方法调用         | 对 receiver 调用一个方法       |
| `binding`         | Loop Binding / 循环变量        | 当前作用域中的循环变量         |
| `variable`        | Variable / 变量                | 当前脚本作用域中的变量         |
| `selection`       | Selection / 当前选择           | 当前编辑器选择的对象集合       |
| `chart`           | Chart / 当前谱面               | 当前打开的谱面                 |
| `literal-number`  | Number / 数字                  | 一个数字常量                   |
| `literal-string`  | String / 文本                  | 一个字符串常量                 |
| `literal-boolean` | Boolean / 布尔值               | true 或 false                  |
| `literal-beat`    | Beat / 节拍值                  | 以拍、分子和分母表示的时间值   |
| `unary`           | Unary Expression / 一元表达式  | 对一个值应用一元运算           |
| `binary`          | Binary Expression / 二元表达式 | 使用运算符组合两个值           |
| `conditional`     | Conditional / 条件表达式       | 根据条件在两个值之间选择       |
| `index`           | Index Access / 下标访问        | 从数组或可索引值中读取一个元素 |
| `array`           | Array / 数组                   | 一组有顺序的表达式值           |

标题建议同时提供中英文短名：短名用于紧凑标题，说明使用中文完整句子。这样既能保留 AST 术语，又不会要求用户先理解编译器术语。

## 5. 叶子节点：左 label，右 field

### 5.1 Member

当前 `member` 不应该只显示一个“字段下拉框”。建议显示：

```text
节点类型       Member
说明           访问 receiver 的一个属性
Receiver       [note                 ]
属性名         [positionX            ]
结果类型       [number          只读]
可写           [是              只读]
```

对于 `chart.notes`：

```text
节点类型       Member
说明           从当前谱面读取 notes 集合
Receiver       chart（只读）
属性名         notes（可选属性）
结果类型       Array<Note>（只读）
```

如果 receiver 不能继续编辑，例如 `chart`、`selection` 这类上下文常量，应显示为只读 field，并注明“上下文值”。不要让用户误以为整个 receiver 消失了。

### 5.2 Binding

```text
节点类型       Loop Binding
说明           当前循环作用域提供的对象
变量名         [note                 ]
对象集合       [notes           只读]
作用域         当前 forEach 代码块（只读）
```

如果绑定已经失效：

```text
变量名         [note                 ]  无法解析
状态           当前作用域中找不到该变量
建议           返回循环体或选择一个可用变量
```

### 5.3 Variable / Inline Variable

```text
节点类型       Variable
说明           读取当前脚本作用域中的变量
变量名         [selectedNotes         ]
类型           [Array<Note>      只读]
来源           当前脚本（只读）
```

扩展注册的 inline variable 还应显示扩展来源：

```text
来源           Extension: xxx（只读）
```

### 5.4 Literal

数字、文本、布尔值和节拍值也需要解释，不应只显示裸输入框：

```text
节点类型       Number
说明           一个数字常量
值             [0                    ]
结果类型       number（只读）
```

节拍值可以使用三行属性表：

```text
节点类型       Beat
说明           一个精确的节拍时间
整拍           [0]
分子           [1]
分母           [4]
```

### 5.5 Method Call

```text
节点类型       Method Call
说明           对 receiver 调用一个方法
Receiver       [chart.notes          ]
方法           [count                ]
参数           无
结果类型       number（只读）
```

如果是聚合方法：

```text
Receiver       [chart.notes          ]
方法           [aggregate            ]
聚合操作       [sum                  ]
字段           [positionX            ]
结果类型       number（只读）
```

方法参数应作为独立的结构部分显示，而不是仅在底部写一句“方法需要参数”。

## 6. 非叶子节点：动态结构槽位与重组提示

### 6.1 不再使用静态底部提示

当前的“选择子节点”太宽泛，也不准确。底部应优先解释当前表达式的语义；对于复合节点，再显示动态的结构槽位和重组操作：

```text
本节点包含 2 个可编辑部分：Receiver、属性名
```

当用户已经进入 receiver：

```text
当前路径：Receiver
Receiver 仍有 1 个可编辑部分：Member name
```

当节点下有多个分支：

```text
本节点包含 3 个可编辑部分：Condition、When true、When false
```

如果当前路径已经是最深层：

```text
当前已是最深层节点：Number
```

如果节点有子节点但某些分支不可进入：

```text
可进入 2 个部分；Operator 是结构标记，不可单独编辑
```

### 6.2 结构导航应显示“可编辑部分”，而不只是“子节点”

建议底部使用可点击的路径入口或 chip：

```text
可编辑部分   [Condition] [When true] [When false]
```

当前已选中 `Condition` 时：

```text
当前部分：Condition · 还可进入 When true、When false
```

这些入口只负责切换 AST 选中路径。它们不改变父节点整体高亮规则，也不让被父节点锁定的子树在鼠标 hover 时产生额外视觉反馈。

### 6.3 各复合节点的结构说明

| 节点          | 可编辑部分                       | 底部动态文案示例                            |
| ------------- | -------------------------------- | ------------------------------------------- |
| `member`      | Receiver、属性名                 | 本节点包含 2 个可编辑部分：Receiver、属性名 |
| `method`      | Receiver、方法、参数             | 本节点包含 3 个部分：Receiver、方法、参数   |
| `unary`       | Operand                          | 本节点包含 1 个可编辑部分：Operand          |
| `binary`      | Left、Right、Operator            | 本节点包含 2 个操作数和 1 个运算符          |
| `conditional` | Condition、When true、When false | 本节点包含 3 个分支：条件、成立时、否则     |
| `index`       | Receiver、Index                  | 本节点包含 2 个可编辑部分：集合、下标       |
| `array`       | Item 0…Item N                    | 本数组包含 N 个元素，可进入任一元素         |
| `beatOffset`  | Base、Offset                     | 本节点包含基础节拍和偏移量                  |

运算符本身如果当前不能独立修改，不要伪装成可选节点；可以在属性表中作为只读 field 展示：

```text
运算符         +（只读结构标记）
```

如果未来支持修改运算符，再把它提升为真正可编辑部分。

## 7. 不直接使用 Blockly，但采用 Blockly 式的可重组交互

把 AST 编辑器完全变成 Blockly，我认为不是最合适的实现：Blockly 自带的是一套通用的积木数据模型、连接规则、序列化格式和渲染约束，而我们的表达式已经有自己的 canonical AST、compiler projection、类型推导和路径选中模型。引入 Blockly 会形成第二套语言模型，长期会让“积木结构”和“真正 AST”之间出现同步成本。

但交互方向非常值得借鉴。建议做一个**面向 AST 的自定义 Block Editor**：不用 Blockly 的运行时和数据模型，只借鉴它的四个原则：

1. **槽位可见**：每个复合 AST 都把 receiver、operand、left、right、condition、argument 等结构槽位显示出来；
2. **拖拽重组**：拖动一个表达式块到兼容槽位，会执行纯函数式的 AST 替换，而不是直接修改 DOM；
3. **类型约束**：槽位显示接受的表达式类型，拖入不兼容节点时明确拒绝并给出原因；
4. **结构与语义同步**：每次重组后立即重新生成预览、语义说明、结果类型和诊断。

### 7.1 推荐的三层模型

```text
Canonical AST
    ↓ 生成
AST Block Projection（可拖拽的块投影）
    ↓ 渲染
Block Surface（视觉块、连接线、拖拽手柄、空槽位）
```

Block Projection 不是第二份 AST。它只保存：

- AST path；
- 槽位 key；
- 当前节点的 label、说明和类型摘要；
- 拖拽时的接受类型和替换动作。

真正的写入入口应当是一个小而深的编辑器模块，例如：

```ts
recomposeExpression({
  expression,
  sourcePath,
  targetPath,
  operation: "move" | "replace" | "wrap",
}): RecomposeResult
```

这个模块负责路径校验、槽位兼容性、移动后的 AST 重建和诊断刷新；React 只负责把结果渲染出来。这样拖拽、点击编辑、键盘移动和测试都共享同一个 seam，不会各自实现一套重组逻辑。

### 7.2 `chart.notes` 的具体呈现

`chart.notes` 不是“选择子节点”的场景，而是一个有明确语义的 Member：

```text
节点类型       Member
说明           从当前谱面读取一个属性
Receiver       [chart                  ]  上下文值
属性名         [notes                 ]  谱面中的 Note 集合
结果类型       [Array<Note>       只读]

从当前谱面读取 notes 字段，结果是 Note 数组。
```

如果它作为别的表达式的槽位，还应显示：

```text
可放入：数组来源、循环来源、可查询集合
拖动其它表达式到此处，可替换 chart.notes
```

这里的 Receiver 和属性名可以是两个可拖拽/可编辑槽位，但它们不是让用户去“选子节点”；它们只是这个 Member 结构的两个组成部分。

### 7.3 复合表达式的底部文案

复合节点的底部应同时解释结构和可操作性：

```text
当前节点：Binary Expression
说明：使用运算符组合两个值
结构：左值 [x]  +  右值 [y]
操作：拖动左值或右值，可替换对应表达式
```

条件表达式：

```text
当前节点：Conditional
说明：根据条件在两个值之间选择
结构：条件 [condition] · 成立时 [when true] · 否则 [when false]
操作：拖动表达式到任一槽位，可重组条件表达式
```

如果节点只是叶子：

```text
当前节点：Number
说明：一个数字常量
操作：编辑右侧的值；当前没有可重组槽位
```

### 7.4 拖拽状态必须是结构化状态

不要根据底部中文文案判断拖拽是否可用。编辑器模型应返回：

```ts
interface ExpressionBlockProjection {
  path: ExpressionPath;
  kind: ExpressionValueKind;
  title: string;
  description: string;
  resultType: TypeSummary;
  slots: readonly ExpressionSlotProjection[];
}

interface ExpressionSlotProjection {
  key: string;
  label: string;
  accepts: readonly TypeSummary[];
  valuePath?: ExpressionPath;
  canDrop: boolean;
  dropReason?: string;
}
```

中文只是这个结构化状态的一个渲染结果；同一份状态还要用于 aria-label、键盘操作、拖拽预览和单元测试。

## 8. 文案状态机

底部文案应由当前表达式、当前路径和可进入部分共同计算，而不是固定翻译 key。建议使用以下状态优先级：

1. 空表达式：`这是一个空槽位，选择一个表达式类型开始编辑`；
2. 当前节点无可编辑部分：`当前已是最深层节点`；
3. 当前节点有一个可编辑部分：`可编辑部分：Operand`；
4. 当前节点有多个可编辑部分：`本节点包含 3 个可编辑部分：Condition、When true、When false`；
5. 当前节点存在无效路径：`当前部分无法解析，请返回上一级或重新选择`；
6. 当前节点只读：`这是一个只读上下文值，不能在此处修改`。

建议把状态数据设计为结构化对象，再交给 i18n 格式化：

```ts
interface ExpressionNavigationSummary {
  state: "empty" | "leaf" | "composite" | "invalid" | "readonly";
  currentLabel?: string;
  availableParts: readonly ExpressionPartSummary[];
  depth: number;
  totalEditableParts: number;
}
```

这样未来可以同时支持中文、英文和无障碍 aria-label，而不需要从最终中文句子里反向解析状态。

## 9. 与当前实现的对应关系

方案可以落在现有的几个边界上：

- `ExpressionTree.tsx`：继续负责 AST 预览、路径和高亮，不在这里拼完整说明文案；
- `ExpressionEditor.tsx`：负责当前路径、父子导航和动态导航摘要；
- `ExpressionInspector.tsx`：负责当前节点的标题、说明和左 label / 右 field 属性表；
- `scriptExpressionEditorModel.ts`：新增纯函数，计算节点描述、可编辑部分和导航摘要；
- `src/i18n/`：新增节点标题、节点说明、属性 label 和动态状态文案；
- `scriptFlow.less`：只负责布局，不把节点语义写进 CSS。

建议先不要把节点描述直接塞进 `steps.ts`。`steps.ts` 负责语言数据和兼容类型；面向编辑器的标题、说明和可编辑部分属于 frontend expression editor 的 presentation model。

## 10. 分阶段实施建议

### P0：统一信息模型，不改视觉大结构

- 建立 `ExpressionNodeDescriptor` 和 `ExpressionNavigationSummary`；
- 覆盖 `member`、`method`、literal、binding、variable、binary、conditional；
- 让底部提示从结构化摘要生成；
- 加纯函数测试，验证每种 AST 的可编辑部分和文案状态。

### P1：把 Inspector 改成属性表

- 当前节点标题和说明放到 Inspector 顶部；
- 所有输入控件改成 label + field；
- 只读类型、来源、可写性作为辅助行；
- 先迁移 `member`、`binding`、`method`，再迁移其它节点。

### P2：完善复合节点导航

- 底部显示可进入部分的 chip；
- 支持从摘要直接切换路径；
- 对数组元素和 conditional 分支显示真实数量与名称；
- 保持“选中父节点时子节点不高亮、不 hover”的现有规则。

### P3：统一 compiler projection 信息

- Inspector 中的 `结果类型`、`可写`、`字段来源`使用 compiler projection；
- UI 不再自己猜 receiver 类型；
- 当静态分析失败时，显示结构化 diagnostic，而不是只显示红色控件。

## 11. 验收标准

### 文字信息

- 选择任意 AST 节点，都能看到节点类型和一句人话说明；
- 所有编辑控件都有明确左侧 label；
- 只读值、结果类型、作用域和可写性不会与可编辑 field 混淆。

### 动态导航

- 选择 `member` 时能看到 Receiver 和属性名；
- 选择 `conditional` 时能看到三个分支，而不是笼统的“选择子节点”；
- 选择最深层叶子时提示变为“当前已是最深层节点”；
- 切换父子路径后，底部摘要立即更新；
- 父节点选中时，子节点仍不单独高亮，也不响应 hover。

### 一致性

- 同一 AST 节点的标题、说明、属性列表和导航部分来自同一个描述模型；
- 中英文 i18n key 保持对齐；
- 不新增第二套 AST 语义，不把 compiler 内部 `field` 重新暴露成用户表达式。

## 12. 推荐的第一版界面文案

先用以下几类短文案验证信息架构：

```text
当前节点：Member
访问 receiver 的一个属性

当前节点：Method Call
对 receiver 调用一个方法

当前节点：Binary Expression
使用运算符组合两个值

本节点包含 2 个可编辑部分：Receiver、属性名
当前已是最深层节点
这是一个只读上下文值，不能在此处修改
```

第一版不需要一次性解释所有 compiler 术语。重点是让用户在每一次点击后都知道“我现在选中了什么、下面能改什么、还能往哪一层走”。

## 13. 结论

这次改动的重点不应只是给 `member` 增加一个 label，而是建立一套统一的“表达式节点说明 + 属性表 + 可重组结构槽位”模型：

```text
AST 预览
  ↓
当前节点标题与说明
  ↓
左 label / 右 field 的属性表
  ↓
根据当前节点实时生成的语义说明与重组槽位摘要
```

这样 `member`、`method`、条件表达式、二元表达式、数组和字面量都能使用同一套信息架构。用户不需要记住 AST 的内部实现，也不会在复杂表达式中迷失在一句静态的“选择子节点”里。

建议下一步先按 P0 做描述模型和纯函数测试，等文案与节点分组确认后，再改 Inspector 的视觉布局。
