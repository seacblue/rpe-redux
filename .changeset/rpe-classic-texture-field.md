---
"rpe-redux": minor
---

### 中文

**修复**

- 判定线属性里的「贴图」选择器现在跟随主题的字段样式：改用共享的 `--field-surface`、`--field-ink`、`--field-border-*` 和焦点/悬停 token。RPE 经典下它会和其他输入框、下拉框一样显示为浅色输入框和黑色文字，而不是继续使用暗色输入底色。

### English

**Fixes**

- The line-property Texture selector now follows the active theme's field style: it uses the shared `--field-surface`, `--field-ink`, `--field-border-*`, and hover/focus tokens. Under RPE Classic it shows the same light field and black ink as other inputs and selects instead of keeping the dark input surface.
