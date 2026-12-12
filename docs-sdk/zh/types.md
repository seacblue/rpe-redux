# 类型与术语

API 页面里会出现一些类型名。本页解释最常见的几个；阅读方法页时卡住，可以先回到这里。

## Handle 与 context

- `context.api.chart` 这样的对象叫 **handle**：它是一组宿主能力的入口，调用是异步的。
- `context` 是扩展自己的运行时上下文：`context.scripts`、`context.ui`、`context.storage` 等不是 API handle。
- `context.api.preview` 和 `context.api.theme` 是只读快照 handle；`context.ui` 是界面辅助，不是 `context.api.ui`。

## ApiResult

大多数宿主读取和写入返回 `ApiResult<T>`：

```ts
interface ApiResult<T> {
  ok: boolean;
  value?: T;
  error?: { code: string; message: string; details?: unknown };
}
```

先看 `ok`，成功读 `value`，失败读 `error`。沙箱中所有调用都是异步的，因此实际拿到的是 `Promise<ApiResult<T>>`。

## ApiAvailability

`availability` 方法返回它，用来判断对应运行时是否已经挂载：

```ts
interface ApiAvailability {
  status: "available" | "unavailable";
  error?: { code: string; message: string };
}
```

## ChartTransactionRequest

谱面写入请求，传给 `transaction.preview` 或 `transaction.apply`：

```ts
interface ChartTransactionRequest {
  expectedGeneration?: number;
  label?: string;
  metadata?: Partial<ChartMeta>;
  timing?: { bpmList: BpmEntry[] };
  lines?: { insert?: LineInsert[]; update?: LineUpdate[]; delete?: ChartObjectId[] };
  lineGroups?: {
    create?: { name: string }[];
    assign?: { group: number | string; lineIds?: ChartObjectId[]; lineIndices?: number[] }[];
  };
  notes?: { insert?: NoteInsert[]; update?: NoteUpdate[]; delete?: ChartObjectId[] };
  events?: { insert?: EventInsert[]; update?: EventUpdate[]; delete?: ChartObjectId[] };
  shaderEvents?: {
    insert?: Record<string, unknown>[];
    update?: { id: string; patch: Record<string, unknown> }[];
    delete?: string[];
  };
  effects?: {
    insert?: Record<string, unknown>[];
    update?: { id: string; patch: Record<string, unknown> }[];
    delete?: string[];
  };
  blockAreas?: {
    insert?: Record<string, unknown>[];
    update?: { id?: string; index?: number; patch: Record<string, unknown> }[];
    delete?: (string | number)[];
  };
  markers?: {
    insert?: { beat: number; name: string; color?: string; id?: string }[];
    update?: { id: string; patch: { beat?: number; name?: string; color?: string } }[];
    delete?: string[];
  };
  curveNotes?: readonly Record<string, unknown>[];
  workspaceShaders?: {
    register?: Record<string, unknown>[];
    enable?: string[];
    disable?: string[];
    unregister?: string[];
  };
}
```

`expectedGeneration` 可在请求内做乐观代数校验（不匹配时返回 `stale_read`）。删除判定线会一并删除线内音符和事件，把子线重挂到根，并重映射 shader 的线引用；至少保留一条线。删除在 `insert`/`update` 之前应用，因此同一请求里的 `lineIndex` 以删除后的线序为准。基础事件层范围为 `0..3`，扩展轨使用 `layer: "extended"`。

## 选区引用

`selection.state()` 返回的音符引用带稳定 `id`、`lineIndex` 和 `index`；事件引用带稳定 `id`、`lineIndex`、`eventType`、`layer` 和 `index`。把 id 传给 `chart.note`/`chart.event`，或用于事务的 update/delete。

## ChartTransactionResult

`ChartTransactionResult` 包含 `status`、`affectedObjectIds`、`issues`、`history` 和 `conflict`。`TransactionIssue` 用 `code` 和可选的 `path` 描述校验问题。`ChartTransactionPreviewResult` 包含 `status`、`affectedObjectIds`、`issues`，在 `previewed` 与 `unchanged` 两种状态下均返回非空 `previewId`，并附带结构化 `diff`（`TransactionDiffSummary`，包含各集合增删改计数、受影响判定线索引、拍子范围和字段级变更）。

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

`chart.read` 接受的集合名：`metadata`、`timing`、`lines`、`notes` 或 `events`。

## Timing

`chart.readAll("timing")` 返回有序速度表 `readonly ChartReadTiming[]`。每一项是带 `bpm` 和 `startTime` 的 `BpmEntry`；把数组传给 `transaction.timing.bpmList` 即可替换速度表。`chart.read("timing")` 像其他集合一样分页。

## ChartReadPage

分页结果携带 `items`、实际生效的 `offset` 和 `limit`、集合的 `total`、`hasMore`，以及不透明的 `nextCursor`。既可以传 `offset` 和 `limit` 直接定位任意一页，也可以传 `cursor` 顺序续读；两种方式不能同时使用。`ChartReadPageOptions` 与 `ChartReadAllOptions` 还支持服务端过滤参数（`lineId`、`lineIndex`、`fromBeat`、`toBeat`、`eventType`、`layer`、`noteType`）。游标绑定读取时的谱面指纹和 generation，谱面变化后必须从头读取。

`invalid_request` 的 `reason` 可能是 `invalid_cursor`、`invalid_limit`、`invalid_offset` 或 `conflicting_paging`。

## 整集合读取与轻量线摘要

`chart.readAll` 返回 `ApiResult<readonly ChartReadItem<Collection>[]>`。`ChartReadAllOptions` 接受 `limit`（内部页大小）、`chartFingerprint`（固定修订）以及上述可选过滤参数。分页在跨桥侧自动完成，结果中没有游标、偏移或 `hasMore`。只需要判定线目录与统计时，优先调用 `chart.lineSummaries()` 读取轻量的 `ChartReadLineSummary`（`id`、`index`、`name`、`group`、`father`、`parentId`、`noteCount`、`eventCount`、`speedEventCount`、`startSeconds`、`endSeconds`、`hasShader`、`isNoise`），避免深克隆每条线的音符和事件。

## ChartReadItem

分页集合中的对象联合类型，实际值由 collection 决定：元数据（`metadata`）、速度表条目（`timing`）、判定线（`lines`）、音符引用（`notes`）或事件引用（`events`）。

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

设置页一行的 schema：key、标签、控件类型、默认值和范围。注册方法见 `context.api.settings`。

## 下一步

- 想改谱面：[谱面操作](place-note.md)
- 想知道 `ui`、`storage`、`scripts` 放在哪：[扩展上下文](context.md)
- 想读具体方法列表：从左侧 **API** 下面选择对应 handle，例如 [chart API](api:chart)。
