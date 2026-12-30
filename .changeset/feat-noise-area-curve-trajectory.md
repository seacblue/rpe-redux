---
"rpe-redux": minor
---

### 中文

**新增**

- 为曲线轨迹生成器接入原生噪域（`blockAreaList`）支持，使用共享核心轨迹分段与精确有理拍边界裁剪器向选中噪域批量生成 2D `moveX`/`moveY` 曲线事件（单步原子撤销、16,000 事件上限、±100,000 坐标范围与协作锁校验；裁剪遇到无法安全分割的贝塞尔、轨迹或锚定事件时拒绝提交）。
- 在曲线面板新增目标自动跟随与 `#0`、`#1-3`、`#all` 显式语法输入（拒绝越界目标，含多线空选保护、精简快捷下拉、方程弹窗噪域坐标标题与只读可见性时段提示），并与噪域舞台变换覆盖层共享自由相机互斥。
- 扩展实时预览隔离（`soloNoiseIndices`），在勾选「只显示目标噪域」时隐藏判定线并保留目标噪域在生命周期外以禁用斜纹样式预览。

### English

**Added**

- Support native noise areas (`blockAreaList`) in the curve trajectory generator, batch-committing 2D `moveX`/`moveY` curve events via shared BigInt rational beat slicing and boundary-trimming splices with atomic single-step undo, a 16,000-event safety cap, a ±100,000 coordinate bound, and collaboration lock checks; trims reject crossing Bezier, trajectory, or anchored events that cannot be split safely.
- Add target auto-follow and explicit `0` / `#0` / `#1-3` / `#all` syntax controls in the curve inspector (rejecting out-of-range targets, with empty multi-line noise selection guard, compact preset dropdown, noise coordinate modal titles, and read-only visibility notices), plus mutual exclusion with the on-stage noise transform overlay's free camera.
- Extend live preview isolation (`soloNoiseIndices`) so isolating target noise areas hides judge lines without blackout and keeps out-of-lifetime targets visible in the hatched disabled preview style.
