---
"rpe-redux": minor
---

### 中文

**新增**

- 在设置 → 编辑器 → 节拍线的颜色项上方新增「网格颜色预设」，独立提供「经典」与「RPE 经典」两种配色，不再由皮肤或主题决定网格颜色；切换皮肤不会改变已选预设。RPE 经典预设的整拍线为红色 `#c80000`，其余所有细分、默认及备用网格线都是完全相同的绿色 `#00c800`，并使用统一的非整拍透明度，不再出现深浅交替。设置里的颜色字段与时间轴同步显示预设值，单独改过的颜色仍可覆盖预设；切换或重置预设会清除这些单行覆盖。`RPE 经典` 主题调色板中的网格 token 也保留对应的红/绿值。

### English

**Added**

- Add a Grid color preset selector above the color rows under Settings → Editor → Beat lines. Classic and RPE Classic are independent of the skin/theme; switching skin never changes the chosen preset. RPE Classic uses red `#c80000` for whole-beat lines and one identical green `#00c800` with uniform non-beat opacity for every other subdivision, default, and fallback line. Color fields and the timeline show the preset values, individual colors may still override them, and changing or resetting the preset clears those per-row overrides. The RPE Classic theme palette keeps matching red/green grid tokens.
