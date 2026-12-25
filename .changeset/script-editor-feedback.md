---
"rpe-redux": patch
---

### 中文

**改进**

- 脚本流程中的所有流程（包括主流程和 Procedure）现在都可以折叠，主流程折叠后显示已折叠步数；主流程与 Procedure 复用普通作用域相同的左侧折叠箭头、悬停反馈和可点击区域。
- 脚本拖拽的暖橙短虚线落点现在匹配被拖内容的实际宽度（多选取最宽项，并限制在目标列表内），不再铺满整条可落地区域。
- 脚本作用域错误改为按编译器表达式路径精确标记具体变量 token（例如左值 receiver 或右值子表达式中的变量），只在该变量下显示红色波浪线，不再标记整段表达式。

**修复**

- 选中整个脚本流程时只保留一条四角统一圆角的选中边框，去掉内侧的淡色阴影边线。

### English

**Improvements**

- Every script flow, including the main flow and procedures, can now be collapsed. The main flow shows its hidden-step count, and main and procedure banners reuse the same left disclosure control, hover feedback, and hit target as scope headers.
- Amber dashed drag-target hints now match the dragged content width (the widest selected item, capped to the target lane) instead of spanning the whole drop area.
- Script scope errors now underline only the exact offending variable token (such as an lvalue receiver or a variable in a nested rvalue expression) with a red wavy line instead of marking the whole expression.

**Fixes**

- Selected script-flow frames now show a single rounded outline on all corners with the faint inner shadow border removed.
