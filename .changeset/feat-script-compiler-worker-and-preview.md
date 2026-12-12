---
"rpe-redux": minor
---

### 中文

**新增**

- 为声明式脚本引入异步非阻塞后台执行引擎，支持运行中取消与超时中止、严格嵌套深度与循环预算防护，以及大数据量谱面的增量实体索引。
- 新增脱离主谱面的脚本与配方计划预览能力，提供按判定线/音符/事件分类的变更统计与代表拍位离屏预览帧（`recipe.previewFrame`）。
- 新增可移植的语义目标引用（按变量绑定、参数、当前选区、判定线索引或名称定位），使脚本在跨谱面复用或导出剥离对象 ID 后仍可稳定运行。
- 新增保留原对象 ID 的跨判定线、跨事件层与跨轨道移动能力（`notes.move` 与 `events.move`），支持跨线批量交换与单次撤销原子恢复。
- 补齐 Phigros 谱面脚本编写原语：支持移动与克隆音符/事件、修改选区与切换活动判定线、编辑 BPM 与判定线分组、管理时间轴标记与 Shader 特效、读写五条判定线控制曲线、集合筛选与映射、全轨道采样、常用数学函数与可复现随机值，以及可选触发器上下文与内置「拆线」模板。
- 为全部脚本编译诊断与运行时错误补齐中英双语提示及精准步骤定位，支持通知消息模板插值，并完善脚本运行历史记录。

**修复**

- 修复脚本作用域克隆、分支诊断排序、事件多态值编辑与多层（0..3 及扩展层）事件读写问题。
- 修复参数遮蔽循环变量、字符串拼接、负数拍号运算、有理数拍号精度转换与扩展表达式注册接线问题。
- 修复内置脚本（水平镜像、上下镜像、转为长按及转为单键/滑键/接键）在节拍分母、原有长按时长保留、事件轨道范围与背面朝向映射上的异常行为。
- 修复只读模式下误拦截纯查询脚本、删除当前判定线后索引越界、批量跨线交换指纹计算与多选区提交问题。

### English

**Added**

- Add an asynchronous non-blocking background execution engine for declarative scripts with cancellable and timed runs, expression-depth and loop-budget safeguards, and an incremental entity index for large charts.
- Add detached script and recipe plan previews with per-family added/updated/deleted delta summaries and offscreen preview frames (`recipe.previewFrame`).
- Add portable semantic target references (by binding, parameter, selection, judge-line index, or line name) so scripts survive cross-chart reuse and export ID stripping.
- Add UUID-preserving cross-line, cross-layer, and cross-track transfers (`notes.move` and `events.move`) with atomic multi-line swaps and single-step undo restoration.
- Expand declarative charting primitives: move and clone notes/events, update selection and active judge line, edit BPM entries and line groups, manage timeline markers and shader effects, read and write all five judge-line control curves, filter/map collections, sample any event track, use built-in math and reproducible seeded random helpers, declare optional trigger contexts, and fork a built-in Split Line template.
- Add bilingual EN/ZH script compiler and runtime diagnostics with exact step locations, notice template interpolation, and complete script run history entries.

**Fixes**

- Fix script scope cloning, branch diagnostic ordering, polymorphic event value editing, and multi-layer (layers 0..3 and extended) event reads and writes.
- Fix parameter shadowing of loop bindings, string concatenation, negative beat arithmetic, rational beat precision conversion, and Extension expression registration wiring.
- Fix built-in scripts (horizontal mirror, vertical mirror, convert to Hold, and convert to Tap/Flick/Drag) for beat division, preserving existing Hold durations, event track filtering, and back-side orientation mapping.
- Fix read-only sessions rejecting pure query scripts, active-line clamping after line deletion, incremental fingerprint updates during cross-line swaps, and explicit multi-line selection commits.
