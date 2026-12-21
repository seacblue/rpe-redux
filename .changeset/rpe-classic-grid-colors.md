---
"rpe-redux": minor
---

### 中文

**修复**

- 校正 RPE 经典皮肤的网格横线配色：整拍线（`--grid-major`）改为红色 `#c80000`，其余所有细分、默认及备用网格线（`--grid-minor`、`--grid-subdivision-*`）统一为绿色 `#00c800`，不再沿用默认暗色主题的蓝、紫、橙、粉等逐细分颜色。时间轴在 RPE 经典下默认读取这组主题色，设置 → 编辑器 → 节拍线里的颜色字段也同步显示它们；用户手动改过的颜色仍作为覆盖保留。

### English

**Fixes**

- Correct RPE Classic grid-line colors: full-beat lines (`--grid-major`) are red `#c80000`, while every subdivision, default, and fallback grid line (`--grid-minor`, `--grid-subdivision-*`) uses green `#00c800` instead of inheriting the default dark theme's per-subdivision blue, purple, orange, and pink palette. The timeline uses these themed defaults under RPE Classic, the Editor → Beat lines settings show the same colors, and explicit user color overrides remain authoritative.
