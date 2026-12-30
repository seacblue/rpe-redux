# 谱面操作

谱面写入统一叫**事务（transaction）**。先读当前谱面，再组装一个请求，最后通过 `redux.transaction` 提交。宿主会校验请求、只应用一次，并写入撤销历史。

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
const lines = await api.chart.read("lines");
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

| 调用                       | 返回                                                  |
| -------------------------- | ----------------------------------------------------- |
| `chart.state()`            | 当前谱面指纹和修订代数。                              |
| `chart.read("lines")`      | 所有判定线，以及每条线的音符和事件层。                |
| `chart.read("notes")`      | 所有音符引用，带所属判定线 id 和索引。                |
| `chart.read("events")`     | 所有事件引用，带判定线、轨道、层和索引。              |
| `chart.read("blockAreas")` | 所有原生噪域（按 `appearTime..disappearTime` 过滤）。 |
| `chart.blockAreas()`       | 全部原生噪域的冻结快照。                              |
| `chart.blockArea(id)`      | 按 id 读取单个原生噪域。                              |
| `chart.note(id)`           | 按 id 读取一个音符引用。                              |
| `selection.state()`        | 当前选中的音符和事件引用。                            |

## 放一个音符

最短的完整插件：在第一条判定线第 0 拍插入一个 Tap。

```js
export default {
  activate(redux) {
    redux.scripts.register({
      id: "add-tap",
      label: "在第 0 拍放一个 Tap",
      description: "在第一条判定线插入一个单点音符。",
      icon: "plus",

      async run({ api, ui }) {
        const lines = await api.chart.read("lines");
        if (!lines.ok) {
          ui.notice(`读取失败：${lines.error.code}`, { level: "error" });
          return;
        }
        if (lines.value.length === 0) {
          ui.notice("这张谱面还没有判定线。", { level: "warning" });
          return;
        }

        const result = await api.transaction.write.apply({
          request: {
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
  label: "显示在撤销历史里的名字",

  metadata: { name: "曲名", charter: "谱师", offset: 0 },

  timing: {
    bpmList: [{ bpm: 180, startTime: [0, 0, 1] }]
  },

  lines: {
    insert: [{ line: { Name: "主线" } }],
    update: [{ id: "<line-id>", patch: { Name: "改名" } }]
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
      event: { startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 200, easingType: 1 }
    }],
    update: [{ id: "<event-id>", patch: { end: 300 } }],
    delete: ["<event-id>"]
  },

  blockAreas: {
    insert: [{
      area: {
        Name: "Noise 1",
        bottomLeft: { x: -150, y: -150 },
        topRight: { x: 150, y: 150 },
        appearTime: [0, 0, 1],
        disappearTime: [1000000, 0, 1],
        activeIntervals: [{ startTime: [0, 0, 1], endTime: [4, 0, 1], readyFlash: 0.5 }],
        isInvert: false
      }
    }],
    update: [{ id: "<area-id>", patch: { isInvert: true } }],
    delete: ["<area-id>"]
  }
}
```

| 分组 | 能改什么 |
| --- | --- |
| `metadata` | 谱面元数据，例如 `name`、`song`、`composer`、`charter`、`level`、`offset`。 |
| `timing` | 通过 `bpmList` 替换整张速度表。 |
| `lines.insert` | 追加判定线；宿主分配 id 和默认事件层。 |
| `lines.update` | 按 id 修改可编辑的判定线字段。 |
| `notes.insert` | 通过 `lineIndex` 或 `lineId` 在已有判定线上插入音符。 |
| `notes.update` / `notes.delete` | 按 id 修改或删除音符。 |
| `events.insert` | 在已有判定线上按轨道和层插入事件。 |
| `events.update` / `events.delete` | 按 id 修改或删除事件。 |
| `blockAreas.insert` / `update` / `delete` | 操作原生 `chart.blockAreaList`（update/delete 支持 `id` 或 `index`）。 |

需要记住的限制：

- `timing.bpmList` 会替换整张速度表，至少需要一个条目。
- `lines` 没有删除操作。
- 同一次请求里新插入的判定线，用 `lineIndex` 指向时，索引等于旧判定线数量加上插入位置。
- 事件支持基础轨道（`moveXEvents`、`moveYEvents`、`rotateEvents`、`alphaEvents`、`speedEvents`）和扩展轨道（`scaleXEvents`、`scaleYEvents`、`colorEvents`、`paintEvents`、`textEvents`、`inclineEvents`、`gifEvents`）。
- 原生噪域 `blockAreas` 中，`scaleXEvents` / `scaleYEvents` 是相对基础盒宽高的倍率（默认 `1`），并非像素（除非 `1×1` 单位盒）；统一用 `isInvert`（禁 `isSubtract`）；`readyFlash` 单位为秒或布尔值（默认 `0.5s`）；`chart.read("blockAreas")` 的时间窗按 `appearTime..disappearTime` 匹配，默认开放哨兵 `[1000000, 0, 1]` 会命中任意窗。旧 `_reduxNoiseLine` 判定线在打开时会自动迁移为原生 `blockAreas`；AI 写入旧字段仍会被拒绝。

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

  const result = await api.transaction.write.apply({ request: {
    label: "镜像选中音符",
    notes: { update: updates },
  },
  });

  if (result.ok && result.value.status === "committed") {
    ui.notice(`已更新 ${updates.length} 个音符。`, { level: "success" });
  }
}
```

选中数量很大时，用 `chart.read("notes")` 建一次索引表，避免每个音符一次桥接调用。

这个例子除了 `chart.read` 和 `chart.write`，还需要 `selection.read`。

## 预览、应用和结果状态

普通工具只需要调用一次 `apply(request)`。它会完成计划、校验和原子提交，并返回最终状态与问题列表：

```js
const result = await api.transaction.write.apply({ request });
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
const preview = await api.transaction.write.preview(request);
if (!preview.ok) {
  ui.notice(preview.error.message, { level: "error" });
  return;
}
if (preview.value.status !== "previewed" || !preview.value.previewId) {
  ui.notice(`没有可应用的内容：${preview.value.status}`, { level: "warning" });
  return;
}

const applied = await api.transaction.write.apply({ previewId: preview.value.previewId });
```

`preview` 的状态：`previewed`、`unchanged`、`rejected`、`unavailable`。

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

- **直接修改读取结果。** `chart.read("lines")` 和 `chart.read("notes")` 返回冻结的 detached 副本；要用它们的 id 和值组装事务。
- **自己造 id。** id 从 `chart.read("lines")`、`chart.read("notes")` 或 `chart.read("events")` 读取；插入时省略 `id`。
- **把秒当成拍。** 音符和事件时间都是约分后的拍三元组，例如 `[4, 1, 2]`。
- **把 `apply` 当成同步调用。** 它是异步的，返回 `ApiResult`，里面再包一层领域状态。
- **只申请 `chart.read`。** 事务需要 `chart.write`；读选区还需要 `selection.read`。

## 接下来

- [快速开始](getting-started.md)：从最小可安装扩展开始。
- [扩展上下文](context.md)：理解 `context`、`redux` 和脚本生命周期。
- [能力与授权](capabilities.md)：查看完整能力词汇表。
- 左侧 API 树：`chart`、`selection`、`transaction` 的方法页。
