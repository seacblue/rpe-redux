---
"rpe-redux": patch
---

### 中文

**修复**

- `X 轴网格` 的数量现在直接决定网格线条数，输入小数会真实改变间距，不再被向下取整丢掉。
- 网格线以 `x = 0` 为中心等距排列：奇数条时中间那条就是中心线，偶数条时没有中心线，相邻线的间距始终相同；数量小于 1 时按 1 处理。

### English

**Fixes**

- The X-axis grid count now sets the number of grid lines directly, and a fractional value changes the spacing instead of being floored away.
- Lines are evenly spaced around x = 0: an odd count puts the centre line in the middle, an even count has none, and every neighbouring pair is the same distance apart; values below 1 clamp to 1.
