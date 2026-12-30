# 类型与术语

API 页面里会出现一些类型名。本页解释最常见的几个；阅读方法页时卡住，可以先回到这里。

## Handle 与 facade

公共扩展只接收一个扁平、按能力门控的 `redux` facade。`redux.chart` 这类 handle 按领域分组宿主操作；`redux.settings`、`redux.scripts`、`redux.events`、`redux.hooks`、`redux.timers` 和 `redux.styles` 是同一个 facade 上的辅助命名空间。公共 API 没有 `redux.context` 或 `redux.api` 包装层。

## ApiResult

大多数宿主读取和写入返回 `ApiResult<T>`：

```ts
interface ApiResult<T> {
  ok: boolean;
  value?: T;
  error?: ApiError;
}

interface ApiError {
  code: string;
  message: string;
  details?: Readonly<Record<string, unknown>>;
  issues?: readonly string[];
  retryable?: boolean;
}
```

先看 `ok`，成功读 `value`，失败读 `error`。沙箱中所有调用都是异步的，因此实际拿到的是 `Promise<ApiResult<T>>`。

## 错误协议

`ApiError` 的 `code` 和 `message` 是稳定公共字段。核心 code 包括 `invalid_request`、`unavailable`、`unsupported`、`conflict`、`stale_read`、`not_found`、`aborted`、`limit_exceeded`、`capabilityDenied`、`methodNotRegistered` 和 `failed`。扩展领域的 code（例如 `scriptTimeout`）也会原样保留，不会静默改成 `failed`。`details` 只包含可安全跨边界传输的只读诊断数据，不是可变的宿主对象；`retryable` 仅在宿主能明确判断是否适合重试时提供。

格式错误的参数可以在调用边界抛出结构化异常；宿主状态、能力、冲突和资源不可用应通过 `ApiResult.error` 返回。任何读取 `value` 前都必须先判断 `ok`。

## ChartTransactionRequest

谱面写入请求，传给 `transaction.write.preview` 或 `transaction.write.apply`：

```ts
interface ChartTransactionRequest {
  label?: string;
  metadata?: Partial<ChartMeta>;
  timing?: { bpmList: BpmEntry[] };
  lines?: { insert?: LineInsert[]; update?: LineUpdate[]; delete?: ChartObjectId[] };
  notes?: { insert?: NoteInsert[]; update?: NoteUpdate[]; delete?: ChartObjectId[] };
  events?: { insert?: EventInsert[]; update?: EventUpdate[]; delete?: ChartObjectId[] };
  blockAreas?: TransactionBlockAreaOperations;
}
```

删除判定线会一并删除线内音符和事件，把子线重挂到根，并重映射 shader 的线引用；至少保留一条线。删除在 `insert`/`update` 之前应用，因此同一请求里的 `lineIndex` 以删除后的线序为准。

## 选区引用

`selection.state()` 返回的音符引用带稳定 `id`、`lineIndex` 和 `index`；事件引用带稳定 `id`、`lineIndex`、`eventType`、`layer` 和 `index`。把 id 传给 `chart.note`/`chart.event`，或用于事务的 update/delete。

## ChartTransactionResult

`ChartTransactionResult` 包含 `status`、`affectedObjectIds`、`issues`、`history` 和 `conflict`。`TransactionIssue` 用 `code` 和可选的 `path` 描述校验问题。

## ChartObjectId

判定线、音符和事件的稳定字符串 id。读取方法通常用它查找对象；插入新对象时不要自己生成 id。

## Beat

`Beat` 是约分后的拍三元组 `[whole, numerator, denominator]`，例如 `[0, 1, 2]` 表示 `0.5` 拍。音符和事件都使用这种表示，而不是秒。

## 音符字段

`JudgeLineNote` 的关键字段：

| 字段                    | 说明                                                   |
| ----------------------- | ------------------------------------------------------ |
| `type`                  | `1` Tap、`2` Hold、`3` Flick、`4` Drag。               |
| `startTime` / `endTime` | 起止拍三元组；Hold 的 `endTime` 必须晚于 `startTime`。 |
| `positionX`             | 横向谱面坐标，`0` 表示判定线中心。                     |
| `above`                 | `1` 在线上方，`0` 或 `2` 在线下方。                    |
| `isFake`                | `1` 为假音符，`0` 为真实音符。                         |

## ChartReadCollection

`chart.read` 接受的集合名：`metadata`、`timing`、`lines`、`notes`、`events` 或 `blockAreas`。

## Timing

`chart.read("timing")` 返回完整的有序速度表 `readonly ChartReadTiming[]`。每一项是带 `bpm` 和 `startTime` 的 `BpmEntry`；把数组传给 `transaction.timing.bpmList` 即可替换速度表。

## 整集合读取

`chart.read(collection, options?)` 始终返回 `ApiResult<readonly ChartReadItem<Collection>[]>`。宿主在内部透明分页，因此调用者看不到 cursor、offset、limit、total 或 `hasMore`。常用集合仍保留稳定便利方法：`chart.metadata()`、`chart.lines()`、`chart.notes()`、`chart.events()`、`chart.blockAreas()` 和 `chart.blockArea(id)`。`chart.read("lines", { projection: "summary" })` 返回轻量判定线摘要。

## ChartReadBlockArea 与噪域类型

原生噪域存放在根字段 `chart.blockAreaList`，公共类型包含 `ChartReadBlockArea`、`BlockArea`、`BlockAreaPoint`、`BlockAreaInterval`、`BlockAreaEvent`、`BlockAreaEventTrackName` 和 `TransactionBlockAreaOperations`：

- `scaleXEvents` / `scaleYEvents` 是相对基础盒宽高的倍率（默认 `1`），并非像素；只有 `1×1` 单位盒时数值才等价于像素宽高。
- 反相字段统一使用 `isInvert`，禁止使用 `isSubtract`。
- `activeIntervals[].readyFlash` 单位为秒（非负数字）或布尔值（省略或 `true` 默认 `0.5s`，`false` 关闭预闪）。
- `chart.read("blockAreas", options)` 的拍/秒时间窗按 `appearTime..disappearTime` 重叠匹配；默认开放哨兵 `[1000000, 0, 1]` 会命中任意窗口。
- 旧 `_reduxNoiseLine` 判定线在打开时自动迁移为原生 `blockAreas`；AI 写入旧字段会被拒绝，请统一使用 `blockAreas`。

## ChartReadItem

分页集合中的对象联合类型，实际值由 collection 决定：元数据、判定线、音符或事件。

## ChartReadMeta

谱面 `META` 的安全只读投影，常用字段包括 `name`、`song`、`composer`、`charter`、`level` 和 `offset`。

## ChartReadLine

一条判定线的只读快照，包含 id、音符、事件层和基础几何信息。完整字段以类型定义为准。

## ChartReadNote

一个音符的只读快照。要修改它，先读 `note.id`，再走 `notes.update`。

## ChartReadEvent

一个事件的只读快照，包含所属线、事件轨道、层和起止拍。

## ChartReadSnapshot

整张谱面的冻结副本；比逐个调用读取更适合做一次性分析。

## ChartReadState

谱面指纹和修订代数。可以用它判断谱面是否已经变化；事务本身会在提交时校验当前谱面。

## ExtensionThemeTokens

当前主题实际应用的设计 token：主题身份、颜色、圆角、间距、字体、阴影和动效。

## SettingDefinition

设置页一行的 schema：key、标签、控件类型、默认值和范围。注册方法见 `redux.settings`。

## 下一步

- 想改谱面：[谱面操作](place-note.md)
- 想知道 `ui`、`storage`、`scripts` 放在哪：[扩展上下文](context.md)
- 想读具体方法列表：从左侧 **API** 下面选择对应 handle，例如 [chart API](api:chart)。
