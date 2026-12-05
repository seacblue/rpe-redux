# Phira 导入后事件被忽略：调查结论

调查基于 `origin/main` `b4cb8eac` 的 Redux worktree；本轮没有修改产品代码。

## 结论

这不是一个单一的“Redux 导出 JSON 字段拼错”问题，而是两条格式路径的兼容边界没有被明确提示：

1. **Redux 导出 Phigros official JSON**：目标格式本来只表达四类判定线事件（move、rotate、disappear、speed）。Redux 的 official writer 会把扩展事件明确排除并产生 warning；如果用户继续导出，扩展事件消失是目标格式的能力限制，不是 Phira 解析器漏读。
2. **Redux 导出 RPE/PEZ 再导入 Phira（更符合“在 Redux 写谱后导入 Phira”的常见路径）**：普通五类事件和一部分扩展事件的字段是兼容的，但 Phira 使用的 `prpr` RPE reader 对若干 Redux 合法事件没有对应字段，Serde 默认会忽略未知键，因此会出现“包能打开、某类事件静默消失”。其中最确定的是 `gifEvents`；`textEvents`/`paintEvents` 还存在条件性忽略。

因此责任划分是：**Redux 目前允许导出一个对 RPE 本身合法、但对 Phira/prpr 非完整互操作的文件，而且 PEZ 导出路径没有针对 Phira 的兼容 warning；Phira/prpr 对未知扩展字段静默忽略，属于健壮性不足，但并非普通事件字段写错。**

没有拿到用户实际的谱面文件，不能把“被忽略的具体事件类型”从猜测升级为现场复现；下面的分类可直接用于对该谱面做一次字段计数确认。

## Redux 侧证据

- RPE 模型把普通五类事件与扩展事件分开，并且扩展事件包含 `scaleXEvents`、`scaleYEvents`、`colorEvents`、`paintEvents`、`textEvents`、`inclineEvents`、`gifEvents`：`src/core/global/chart/chart.ts` 的 `LineEventLayer` 定义。
- PEZ/JSON 的导出投影会遍历所有 `EVENT_TRACKS`，只对 `paintEvents` 做特殊跳过；其余扩展事件会被保留并写入文件：`src/core/global/chart/exportProjection.ts` 的 `withLayerDefaults`。
- Redux 的官方 JSON writer 只产生 `speedEvents`、`judgeLineMoveEvents`、`judgeLineRotateEvents`、`judgeLineDisappearEvents` 四个目标字段；对于 `scaleXEvents`、`scaleYEvents`、`colorEvents`、`textEvents`、`inclineEvents`、`paintEvents`、`gifEvents` 会产生“Extended line events are not exported…” warning：`src/core/global/chart/formats/official.ts`。
- 兼容性文档也写明 official JSON 只有线性移动/旋转/消失和每线 BPM；Redux 会采样并烘焙运行时结果，而不是把 RPE 扩展事件原样搬过去：`docs/compatibility.md` “External charts”。

## Phira/prpr 侧源码对照

来源是 prpr 主仓库的 RPE parser： [prpr `parse/rpe.rs`](https://github.com/Mivik/prpr/blob/main/prpr/src/parse/rpe.rs)

其反序列化结构的关键字段：

- `RPEEventLayer` 只声明 `alpha_events`、`move_x_events`、`move_y_events`、`rotate_events`、`speed_events`。
- `RPEExtendedEvents` 声明 `color_events`、`text_events`、`scale_x_events`、`scale_y_events`、`incline_events`、`paint_events`，**没有 `gif_events`**。
- `parse_speed_events` 读取速度事件的 `start`/`end`，不是 official JSON 的 `value`；Redux 原生 RPE 投影写的是 `start`/`end`，所以这部分字段形状是对的。
- 普通事件通过 `event_layers.iter().filter_map(...)` 串联所有非空层，且读取 `start_time`/`end_time`、`start`/`end`、easing/bezier 字段；Redux 普通事件的字段命名与之匹配。
- 扩展事件的行为在 `parse_judge_line`：`scaleX/Y`、`incline`、`color` 会被解析；`paint` 和 `text` 只有在线纹理为 `line.png` 时才转成特殊判定线类型；而且代码先检查 `paint_events`，否则才检查 `text_events`，二者同时存在时 text 会被忽略。对于普通贴图判定线，扩展 text/paint 不会变成可见事件。
- Rust `serde` 结构没有 `deny_unknown_fields`。因此 Redux 写出的 `gifEvents` 不会报错，而是被反序列化时静默丢弃。

官方 Phira 文档也把判定线事件定义限制在官方格式的 move/rotate/disappear/speed 字段，且 formatVersion 3 的 move 使用 `start/end/start2/end2`： [Phira event format](https://teamflos.github.io/phira-docs/en/chart-standard/chart-format/phi/event.html)

prpr 的包入口同样说明 `info.yml` 的 `format` 可为 `rpe`、`pgr`、`pec`，所以“导出 official JSON”与“导出 RPE/PEZ”必须分开判断： [prpr README / chart info](https://github.com/xin456/prpr#chart-information)

## 事件兼容矩阵

| Redux 事件 | RPE/PEZ → Phira/prpr | official JSON → Phira | 结论 |
| --- | --- | --- | --- |
| `moveXEvents`, `moveYEvents` | 读取 | 采样成 `judgeLineMoveEvents` | 兼容（注意时间排序/数值范围） |
| `rotateEvents` | 读取 | 采样成 `judgeLineRotateEvents` | 兼容 |
| `alphaEvents` | 读取 | 采样成 `judgeLineDisappearEvents` | 兼容 |
| `speedEvents` | 读取 `start/end` | 采样成 `speedEvents.value/floorPosition` | 兼容；不能把两条路径字段混用 |
| `scaleXEvents`, `scaleYEvents` | 读取（扩展） | 明确 warning 后丢弃 | RPE 扩展；official 不可表达 |
| `colorEvents` | 读取（扩展） | warning 后丢弃 | RPE/prpr 扩展 |
| `inclineEvents` | 读取（扩展） | warning 后丢弃 | RPE/prpr 扩展 |
| `textEvents` | 仅 `line.png` 且没有 paint 时可见 | warning 后丢弃 | 条件支持 |
| `paintEvents` | 仅 `line.png` 时可见 | warning 后丢弃 | 条件支持 |
| `gifEvents` | **未声明，静默忽略** | warning 后丢弃 | 最确定的“事件被忽略”来源 |

## 修复建议（按优先级）

1. **先复现与提示（低风险）**：在 PEZ/RPE 导出检查中增加目标为 Phira/prpr 的兼容报告，至少报告 `gifEvents`、普通贴图线上的 `textEvents`/`paintEvents`、以及 text+paint 同时存在的冲突。不要把“RPE 能写”误报成“Phira 能完整读”。
2. **导出前静态 lint**：报告事件总数与按类型计数；若目标是 Phira，遇到不支持项要求确认或提供可逆的降级策略。对 official JSON 路径继续保留现有 warning，并把 warning 显示到用户真正确认的导出提示中。
3. **Phira/prpr 侧健壮性**：未知字段至少记录 warning；若要支持 GIF/其它 Redux 扩展，应先定义跨实现契约，再修改 parser/renderer。不能只把未知字段改成硬失败，否则会破坏已有 RPE 扩展包的容错导入。
4. **拿到用户谱面后做最小复现**：统计每条线 `eventLayers` 与 `extended` 各 track；用一个只含单类事件的 RPE/PEZ 对照包，分别在 Redux、Phira/prpr 打开，确认消失类型是否正好落在矩阵中的 `gifEvents` 或 text/paint 条件分支。

## Phira Pro 对照

本轮补充核对了 [Phira-Pro/Phira-Pro](https://github.com/Phira-Pro/Phira-Pro) 的一手源码。其 `prpr/src/parse/rpe.rs` 的 `RPEExtendedEvents` 明确声明 `colorEvents`、`textEvents`、`scaleXEvents`、`scaleYEvents`、`inclineEvents`、`paintEvents` 与 `gifEvents`，而普通 Phira/prpr 版本的同一结构没有 `gifEvents`。因此 Phira Pro 的 RPE 目标可以保留 Redux 的 GIF 事件，普通 Phira 目标必须裁剪；这正是“目标 × 格式”不能只由文件后缀决定的原因。

实现上的目标矩阵为：RPE/PEZ + RPE、Phira Pro 目标保留 RPE 扩展；RPE/PEZ + 普通 Phira 目标裁剪非空 `gifEvents`，并在普通贴图线上的 `textEvents`/`paintEvents`、`paintEvents` 与 `textEvents` 冲突时裁剪；official/JSON 继续使用 Phigros writer 的显式 loss warnings；PEC 使用 PhiEdit writer 的 warnings。裁剪发生在写包之前，因此“继续导出”不会把已声明会丢失的字段写入目标文件。

## 当前调查边界

本轮未修改产品代码、未创建临时产品测试；只新增本调查 Markdown。若用户提供实际 `.pez`/chart JSON，可基于上述矩阵做逐事件计数和最小化复现，把“可能”收敛为确证。
