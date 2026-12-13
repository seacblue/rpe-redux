# 谱面操作

谱面写入统一叫**事务（transaction）**。先读当前谱面，再组装一个请求，最后通过 `context.api.transaction` 提交。宿主会校验请求、只应用一次，并写入撤销历史。

本页是任务指南。每个自动生成的方法页都会说明自己的返回值和错误模型；精确签名以左侧 API 树为准。

## 清单

脚本入口需要 `scripts`，读谱面需要 `chart.read`，写谱面需要 `chart.write`，反馈提示需要 `ui.notice`：

```json
{
  "kind": "extension",
  "id": "example.chart-ops",
  "name": "Chart Ops",
  "version": "1.0.0",
  "engines": { "rpe-redux": 1 },
  "entry": "index.js",
  "capabilities": ["scripts", "chart.read", "chart.write", "ui.notice"]
}
```

用户会在安装确认框里看到这些能力。只读插件不要申请 `chart.write`。

## 先读，再写

`chart` 返回的是 detached 快照，不能直接改。读取 id、索引和位置，用它们组装事务。

```js
const lines = await api.chart.readAll("lines");
if (!lines.ok) {
  ui.notice(lines.error.message, { level: "error" });
  return;
}

const firstLine = lines.value[0];
if (!firstLine) {
  ui.notice("这张谱面还没有判定线。", { level: "warning" });
  return;
}
```

常用读取：

| 调用 | 返回 |
| --- | --- |
| `chart.state()` | 当前谱面指纹和修订代数。 |
| `chart.range()` | 谱面内容起止拍/秒，以及已加载音频时的 `audioDuration`。 |
| `chart.lineSummaries()` | 轻量判定线摘要与计数，无需深克隆全部音符与事件。 |
| `chart.lineGroups()` | 判定线分组列表（`{ index, name, lineIndices }`）。 |
| `chart.readAll("timing")` | 完整有序速度表（`BpmEntry[]`）。 |
| `chart.readAll("lines")` | 所有判定线，以及每条线的音符和事件层。 |
| `chart.readAll("notes", filter?)` | 音符引用（支持按 `lineId`、`lineIndex`、`fromBeat`、`toBeat`、`noteType` 过滤）。 |
| `chart.readAll("events", filter?)` | 事件引用（支持按 `lineId`、`lineIndex`、`fromBeat`、`toBeat`、`eventType`、`layer` 过滤）。 |
| `chart.note(id)` | 按 id 读取一个音符引用。 |
| `chart.beats.{add,addFraction,subtract}` | 约分拍三元组的精确算术运算。 |
| `selection.state()` | 当前选中的音符和事件引用。 |

## 放一个音符

最短的完整插件：在第一条判定线第 0 拍插入一个 Tap。

```js
export default {
  activate(context) {
    context.scripts.register({
      id: "add-tap",
      label: "在第 0 拍放一个 Tap",
      description: "在第一条判定线插入一个单点音符。",
      icon: "plus",

      async run({ api, ui }) {
        const lines = await api.chart.readAll("lines");
        if (!lines.ok) {
          ui.notice(`读取失败：${lines.error.code}`, { level: "error" });
          return;
        }
        if (lines.value.length === 0) {
          ui.notice("这张谱面还没有判定线。", { level: "warning" });
          return;
        }

        const result = await api.transaction.apply({
          label: "在第 0 拍放一个 Tap",
          notes: {
            insert: [
              {
                lineIndex: 0,
                note: {
                  type: 1,
                  startTime: [0, 0, 1],
                  endTime: [0, 0, 1],
                  positionX: 0,
                  above: 1,
                },
              },
            ],
          },
        });

        if (!result.ok) {
          ui.notice(`事务失败：${result.error.code}`, { level: "error" });
          return;
        }
        if (result.value.status === "committed") {
          ui.notice("Tap 已插入。", { level: "success" });
        } else {
          ui.notice(`事务状态：${result.value.status}`, { level: "warning" });
        }
      },
    });
  },
};
```

`startTime` 和 `endTime` 是**约分后的拍三元组**，不是秒。`[0, 1, 2]` 表示 `0.5` 拍，`[3, 0, 1]` 表示 `3` 拍。插入时不要自己造 `id`，宿主会分配。

## 请求结构

```js
{
  expectedGeneration: 3, // 可选乐观修订守卫
  label: "显示在撤销历史里的名字",

  metadata: { name: "曲名", charter: "谱师", offset: 0 },

  timing: {
    bpmList: [{ bpm: 180, startTime: [0, 0, 1] }]
  },

  lines: {
    insert: [{ line: { Name: "主线" } }],
    update: [{ id: "<line-id>", patch: { Name: "改名" } }],
    delete: ["<removable-line-id>"]
  },

  lineGroups: {
    create: [{ name: "FX" }],
    assign: [{ group: "FX", lineIds: ["<line-id>"] }]
  },

  notes: {
    insert: [{
      lineIndex: 0,
      note: { type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1], positionX: 0, above: 1 }
    }],
    update: [{ id: "<note-id>", patch: { positionX: 120 } }],
    delete: ["<note-id>"]
  },

  events: {
    insert: [{
      lineIndex: 0,
      eventType: "moveXEvents",
      layer: 0,
      event: { startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 200, easingType: 1 }
    }],
    update: [{ id: "<event-id>", patch: { end: 300 } }],
    delete: ["<event-id>"]
  }
}
```

| 分组 | 能改什么 |
| --- | --- |
| `expectedGeneration` | 当谱面代数变化时以 `stale_read` 拒绝提交。 |
| `metadata` | 谱面元数据，例如 `name`、`song`、`composer`、`charter`、`level`、`offset`。 |
| `timing` | 通过 `bpmList` 替换整张速度表。 |
| `lines.insert` | 追加判定线；宿主分配 id 和默认事件层。 |
| `lines.update` | 按 id 修改可编辑的判定线字段。 |
| `lines.delete` | 按 id 删除判定线（至少保留一条判定线）。 |
| `lineGroups` | 创建命名判定线分组（`create`）并按 id 或索引分配判定线（`assign`）。 |
| `notes.insert` | 通过 `lineIndex` 或 `lineId` 在已有判定线上插入音符。 |
| `notes.update` / `notes.delete` | 按 id 修改或删除音符。 |
| `events.insert` | 在已有判定线上按轨道和层插入事件（基础层为 `0..3`，扩展轨为 `"extended"`）。 |
| `events.update` / `events.delete` | 按 id 修改或删除事件。 |
| `shaderEvents` / `effects` | 插入、修改或删除谱面根级着色器事件与特效。 |
| `blockAreas` | 插入、修改或删除噪点阻挡区（`blockAreaList`）。 |
| `markers` | 插入、修改或删除时间轴标记（`beat`、`name`、可选 `color`）。 |
| `curveNotes` | 在目标判定线上按曲线参数生成并插入音符序列。 |
| `workspaceShaders` | 注册、启用、停用或注销工作区 Shader Pass。 |

需要记住的限制：

- `timing.bpmList` 会替换整张速度表，至少需要一个条目。
- `lines.delete` 会一并删除线内音符和事件，把子线重挂到根，并重映射 shader 的线引用；至少保留一条判定线。删除会在 `insert` 和 `update` 之前执行，因此同一请求里的 `lineIndex` 以删除后的线序为准。
- 同一次请求里新插入的判定线，用 `lineIndex` 指向时，索引等于删除后判定线数量加上插入位置。
- 事件支持基础轨道（`moveXEvents`、`moveYEvents`、`rotateEvents`、`alphaEvents`、`speedEvents`，基础层 `0..3`）和扩展轨道（`scaleXEvents`、`scaleYEvents`、`colorEvents`、`paintEvents`、`textEvents`、`inclineEvents`、`gifEvents`，使用 `layer: "extended"`）。

## 更新选中音符

每个 `SelectedNoteRef` 除了行号和数组下标，还带有稳定的音符 `id`。按 id 读取音符，再提交按 id 定位的更新：

```js
async run({ api, ui }) {
  const selection = await api.selection.state();
  if (!selection.ok || selection.value.notes.length === 0) {
    ui.notice("先选中一些音符。", { level: "warning" });
    return;
  }

  const updates = [];
  for (const ref of selection.value.notes) {
    const read = await api.chart.note(ref.id);
    if (!read.ok || !read.value) continue;
    updates.push({
      id: ref.id,
      patch: { positionX: -(read.value.note.positionX ?? 0) },
    });
  }

  const result = await api.transaction.apply({
    label: "镜像选中音符",
    notes: { update: updates },
  });

  if (result.ok && result.value.status === "committed") {
    ui.notice(`已更新 ${updates.length} 个音符。`, { level: "success" });
  }
}
```

选中数量很大时，用 `chart.readAll("notes")` 建一次索引表，避免每个音符一次桥接调用。

这个例子除了 `chart.read` 和 `chart.write`，还需要 `selection.read`。

## 预览、应用和结果状态

普通工具只需要调用一次 `apply(request)`。它会完成计划、校验和原子提交，并返回最终状态与问题列表：

```js
const result = await api.transaction.apply(request);
if (!result.ok) {
  ui.notice(result.error.message ?? "提交失败。", { level: "error" });
  return;
}
if (result.value.status !== "committed") {
  const issue = result.value.issues[0]?.message ?? result.value.status;
  ui.notice(`未提交：${issue}`, { level: "error" });
  return;
}
```

只有需要让用户先确认影响数量或查看差异时，才用 `preview`，然后再应用返回的 preview id：

```js
const preview = await api.transaction.preview(request);
if (!preview.ok) {
  ui.notice(preview.error.message, { level: "error" });
  return;
}
if (preview.value.status !== "previewed" || !preview.value.previewId) {
  ui.notice(`没有可应用的内容：${preview.value.status}`, { level: "warning" });
  return;
}

const applied = await api.transaction.apply(preview.value.previewId);
```

`preview` 的状态：`previewed`、`unchanged`、`rejected`、`unavailable`。`previewed` 与 `unchanged` 都会返回非空 `previewId` 以及结构化 `diff` 摘要（`TransactionDiffSummary`）；`rejected` 与 `unavailable` 返回 `previewId: null`。

`apply` 的状态：

| 状态          | 含义                         |
| ------------- | ---------------------------- |
| `committed`   | 谱面已改变，并写入撤销历史。 |
| `unchanged`   | 请求没有产生实际变化。       |
| `rejected`    | 校验或编辑规则拒绝了请求。   |
| `conflict`    | 提交前谱面已经变化。         |
| `unavailable` | 没有连接编辑器会话。         |

`apply` 返回 `rejected` 或 `conflict` 时，给出简短提示即可，不要盲目重试。`value.issues` 里有路径和错误码，`value.history` 是本次提交的撤销记录。

## 常见错误

- **直接修改读取结果。** `chart.readAll("lines")` 和 `chart.readAll("notes")` 返回冻结的 detached 副本；要用它们的 id 和值组装事务。
- **自己造 id。** id 从 `chart.readAll("lines")`、`chart.readAll("notes")` 或 `chart.readAll("events")` 读取；插入时省略 `id`。
- **把秒当成拍。** 音符和事件时间都是约分后的拍三元组，例如 `[4, 1, 2]`。
- **把 `apply` 当成同步调用。** 它是异步的，返回 `ApiResult`，里面再包一层领域状态。
- **只申请 `chart.read`。** 事务需要 `chart.write`；读选区还需要 `selection.read`。

## 接下来

- [快速开始](getting-started.md)：从最小可安装扩展开始。
- [扩展上下文](context.md)：理解 `context`、`context.api` 和脚本生命周期。
- [能力与授权](capabilities.md)：查看完整能力词汇表。
- 左侧 API 树：`chart`、`selection`、`transaction` 的方法页。
