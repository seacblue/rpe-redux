---
"rpe-redux": minor
---

### 中文

**新增**

- 脚本参数面板的判定线选择新增“空闲判定线”模式：自动分配所需空闲线，没有空闲线时暂存新判定线并在脚本运行时提交。
- 判定线跳转的输入序列现在由独立的前缀快捷键 HUD 显示：按住修饰键并输入数字时即时更新，松开执行、Esc 取消。

**改进**

- 移除脚本手势触发器配置、触发器运行时与分发器、表达式 `trigger` 上下文，以及扩展沙盒、SDK 和类型中的相关字段；普通快捷键绑定与判定线跳转前缀快捷输入保持可用。
- 移除独立的宏录制器侧栏与面板入口，以及对应样式和文案。
- 侧栏条目恢复稳定的间距与滚动区域，滚动条不再挤压按钮，并在上下溢出时显示边缘渐隐与上下滚动箭头。

**修复**

- 修复侧栏滚动区的可视交互，并清理旧的快捷键弹层锁及相关提示状态。

### English

**Added**

- Added an idle judge-line mode to script parameter dialogs: it allocates the required free lines automatically and stages new lines at run time when none are free.
- Judge-line jump input sequences now use a dedicated prefix-shortcut HUD that updates live while a modifier and digits are held, submits on release, and cancels on Esc.

**Improvements**

- Removed script gesture trigger configuration, the trigger runtime and dispatcher, the expression `trigger` context, and related sandbox, SDK, and type fields while keeping ordinary shortcut binding and prefix line-jump input available.
- Removed the standalone macro recorder sidebar and panel entry together with its styles and copy.
- Restored consistent spacing and a dedicated scroll region for sidebar entries, kept the scrollbar from squeezing buttons, and added edge fades with up/down chevron controls when the rail overflows.

**Fixes**

- Fixed the sidebar scroll-region presentation and removed the obsolete shortcut-popover lock and related notice state.
