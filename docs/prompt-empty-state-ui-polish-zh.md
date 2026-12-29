# 交接 Prompt：RPE Redux 滚动箭头删除与 Toast 关闭按钮热区修复

> 状态：本 prompt 对应的两项任务已在提交 `71062687` 完成；再次接手时请先核对最新分支状态，不要重复实现。

你接手的是 RPE Redux 仓库（`D:\project\WIP\RPE-Redux`）的 UI 收尾工作。当前分支是 `feat/empty-state-ui-polish`，代码基线提交为 `61eed563720b5c501863b422ee895451fca58747`（`feat(ui): unify empty states and polish tab indicators`）。请先读 `AGENTS.md` 和 `docs/handoff-empty-state-ui-polish-zh.md`，再开始修改。

## 最重要的协作前提：可能有多位 AI 在同一个工作树里工作

这个仓库和其他会话共享工作树，**其他 AI 或开发者可能正在同时修改同一批文件**。当前 `git status` 仍然很脏，这是正常的并行工作状态，不是让你清理的对象。严格遵守：

- 不要执行 `git reset --hard`、`git checkout -- .`、`git restore .`、`git clean`、`git stash -u` 或 `git add -A`。
- 修改前先看 `git status --short --branch` 和目标文件的 `git diff`；修改后只暂存自己的文件或 hunk。
- 对共享文件使用部分暂存（`git add -p` 或按 hunk patch），不要因为自己改了一个小处就整文件提交别人的修改。
- 如果发现目标文件有你不认识的并行修改，保留它们；必要时先读取最新文件再编辑。发生冲突时优先保留现有用户实现，不要擅自混合成第三种实现。
- 已知混合文件：`src/frontend/screens/global/sections/lines/linePanel.less`、`src/i18n/messages/en/chrome.ts`、`src/i18n/messages/zh/chrome.ts`、`src/i18n/messages/en/workspace.ts`、`src/i18n/messages/zh/workspace.ts`。它们有本分支已提交的 hunk，也有尚未提交的其他并行 hunk。
- 新分支是从当前脏工作树的 HEAD 切出的，不是最新 `origin/main`；未经确认不要 rebase、force-push 或重写历史。
- 如果多人同时处理同一文件，先按文件协调分工；共享文件（`sidebar.less`、`toast.less`、`ToastHost.tsx`、i18n catalog、工具栏样式）必须重新读取最新内容后再改。

## 当前分支已经完成的内容（不要重复实现）

1. 共享 `src/design/components/empty-state/EmptyState.tsx` 与 `emptyState.less` 已统一：
   - 图标、标题、说明和操作作为一个整体居中；
   - full 向上偏移 `var(--space-3)`，inline 向上偏移 `var(--space-1)`；
   - 支持可选 `hidden` 属性。
2. AI 面板顶部 Tab 选中强调线已缩短 50%（`aiSessions.less` 中 `scaleX(0.5)`）。
3. 项目库、分组筛选、Lines 空分组、MarkerManager、LayoutEditor、LineSwitcher、Inspector fallback、DevDetector、RestoreBackup、RPE 导入审查、脚本动作/表达式搜索和协作成员列表已迁移到共享 EmptyState；loading、error、控件占位和 Inspector 单句 hint 保留专用实现。
4. 设置页清理已完成：隐藏 project backup 设置入口但保留持久化；Web 开发窗口隐藏不可用的 web storage 和数据目录动作；7 个时间轴设置去掉 description；移除设置页 number spinner 的 CSS 覆盖。

## 本轮需要实现的两个用户反馈

### 任务 1：彻底移除侧边栏上下箭头和工具栏左右滚动箭头

用户不喜欢滚动边缘的箭头按钮，认为它们没有实用性、没人会点，而且影响视觉观感。鼠标滚轮、拖动或触摸滚动已经足够。用户接受边缘用颜色/渐隐遮罩提示，但不要箭头按钮、不要可点击的滚动控件。

当前代码位置：

- `src/frontend/chrome/sidebar/SidebarScrollArea.tsx` 第 118–144 行：通过 portal 渲染顶部和底部的两个 `IconButton`（`chevronUp` / `chevronDown`，类名 `redux-sidebar-scroll-affordance`），点击调用 `step()`。
- `src/frontend/chrome/sidebar/sidebar.less`：
  - 第 149–234 行是 `.redux-sidebar-scroll-affordance` 及 hover/focus/渐变规则；
  - `.redux-app-root .sidebar:has(> .redux-sidebar-scroll-affordance.is-end.is-visible) .sidebar-audio-volume { visibility: hidden; }` 是为了让底部箭头让位；
  - 第 101–147 行已有基于 `.sidebar-scroll-area[data-sidebar-scroll-start/end]` 对 `.sidebar-content` 的 `mask-image` 边缘渐隐逻辑。
- 工具栏左右箭头：当前 TSX 中没有发现 `chrome.toolbar.scrollStart` / `chrome.toolbar.scrollEnd` 的引用，之前的代码变更可能已经移除了工具栏箭头；请在浏览器中确认，并只清理确认无引用的 i18n key。`SidebarTopBar.tsx` 的 `chrome.sidebar.scrollLeft` / `scrollRight` 是横向顶部栏滚动控件，不是用户要删的垂直侧栏上下箭头，不要误删。

实现要求：

1. 删除 `SidebarScrollArea.tsx` 中顶部/底部 `IconButton` 的 portal 及点击 `step()` 行为。是否保留 `overflow` 状态只取决于你是否还需要用它驱动边缘渐隐；不要留下无用的按钮状态、DOM 或事件。
2. 保留或重做纯视觉的边缘 fade/mask：可以用 `mask-image` 或渐变，但不要渲染任何箭头、按钮或可点击热区。边缘渐隐应正确处理仅在顶部/仅在底部/两端都有溢出的情况。
3. 删除 `sidebar.less` 中 `.redux-sidebar-scroll-affordance` 相关样式和音频 footer 的 `:has()` 隐藏规则。
4. 清理确实已无引用的 `chrome.toolbar.scrollStart` / `scrollEnd`、`chrome.sidebar.scrollStart` / `scrollEnd` 中英文 i18n key；因为 i18n 文件有并行改动，只能用增量编辑，不能覆盖其他 key。
5. 浏览器回归侧栏的顶部、中部、底部和内容不足一屏的情况，确认：
   - 页面中不存在垂直侧栏箭头按钮或 `.redux-sidebar-scroll-affordance` 元素；
   - 鼠标滚轮、触控板/触摸拖动、键盘焦点滚动仍然可用；
   - 如果有边缘渐隐，滚动时表现自然；
   - 音频音量 footer 不再因滚动状态被隐藏；
   - 窄窗口工具栏没有左右箭头按钮。

### 任务 2：放大 Toast 关闭按钮的可点击区域

用户截图反馈“喜欢 RPE Redux 吗？”提示条右上角的关闭按钮太小，鼠标都不好点，更不适合触摸。要求按钮本身变大；不要求把图标同步放大，可以只扩大按钮的可点击盒子。

当前代码位置：

- `src/design/patterns/ToastHost.tsx` 第 602–612 行：Toast 关闭按钮是 `<IconButton icon="close" size="small" label={...} ... />`。
- `src/design/components/button/IconButton.tsx`：`small` 为 24px box；默认/`md` 为 32px box；`IconButton` 的文档说明 glyph 尺寸与 box 尺寸分离。
- `src/design/components/modal/Modal.tsx` 第 666–670 行：Modal 关闭按钮使用默认 `IconButton`（32px），这是现有同类关闭按钮的参照。
- `src/design/patterns/toast.less` 第 94–127 行：`.toast` 是 `display: grid`、`overflow: hidden`，`.toast-close` 目前只设置对齐。

实现要求：

1. 将 Toast 关闭按钮的可点击面积至少提升到与其他关闭按钮一致（32×32px；如设计系统和触控需求允许，可做到 36–44px 热区），图标保持紧凑，不要为了放大按钮而把图标搞得突兀。
2. 可以优先评估把 `ToastHost.tsx` 中的 `size="small"` 改为默认/`md`；如果现有布局/裁剪导致 32px 不足，再用 `.toast-close` 的 padding、宽高或伪元素扩大透明热区。保留无障碍 label 和 tooltip 行为。
3. 检查 `.toast` 的 `overflow: hidden`、padding 和 grid 列宽，保证放大后的按钮不被裁切、不挤压消息文本或操作按钮；在 `--ui-scale` 缩放、长文案、有 actions 和无 actions 的 Toast 中都要正常。
4. 浏览器回归：中文和英文提示条、右上角关闭按钮可点击且不触发父级/操作点击、hover/focus-visible/tooltip 正常；用 computed `width`/`height` 或 `getBoundingClientRect()` 记录实际热区。

## 必须遵守的项目规则

- 所有用户可见文案走 `src/i18n/`，中英文 key 成对维护；本任务如只清理无引用 key，要先用 grep 确认没有调用方。
- 注释用英文，代码遵守仓库的类型、样式 token 和控件规则；不要使用 `!important`，不要引入裸字体、裸颜色或未使用 token 的像素值。
- 不修改无关文件，不提交其他会话的改动。
- 使用真实浏览器循环验证（`npm run dev` 一次/worktree，读取当前 URL；遵循 `.scratch/dev/ports.json`），不要只做静态改动。
- 完成后运行：`npm run verify`、`git diff --check`。如果 `verify` 被并行改动阻塞，记录具体文件和错误，不要擅自修复或覆盖别人的工作。
- 提交时使用清晰的 commit message，并在最终回复中列出改动文件、浏览器测量结果和任何被并行改动阻塞的验证项。
