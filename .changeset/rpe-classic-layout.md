---
"rpe-redux": minor
---

### 中文

**新增**

- 新增内置 `rpe-classic` 暗色主题：近黑外壳、浅色输入框、金色强调与青 / 黄 / 粉 / 浅蓝音符色，并与配套的经典布局预设一起发布；移除内置亮色主题及其图标参考集。
- 为文本输入框新增 `--field-*` 主题 token，默认沿用现有输入与前景 token，让主题可以独立控制字段外观。
- 修正 RPE Classic 的白色下拉箭头为黑色与 MirrorY 的白色字段背景；保持检查器导航项的灰色细边框，并适度加高默认网格项。
- 新增 `background` 主题字段，RPE Classic 附带从本机 RPE 复制的背景图并复用封面背景层作为编辑器默认背景。
- 新增程序化主题预览 SVG：按解析后的调色板与表面/材质/底纹预设生成缩略图，主题下拉框为每个主题选项显示该预览图。
- 在 编辑器 → 时间轴与输入 → 布局与批量编辑 增加“显示进度条波形”设置项，默认关闭；关闭时进度条与纵向拉伸轨道自动使用同一高度。宿主默认网格项适度加高。
- 在 通用 → 界面 → 版面尺寸 增加“隐藏侧边栏”开关，隐藏时把右侧栏轨道让给工作区并移除其分隔条。
- 新增受 `ui.layout` 能力门控的 `redux.layout` 布局预设 API：Extension 可以注册、列出并应用工具栏与侧栏排序、隐藏条目和有界的区域缩放。
- 主题包可用内联 `layoutPreset` 对象携带自己的布局数据，自动注册为 `theme:<主题id>:<预设id>`；RPE Classic 的布局预设已移入主题包，删除了宿主里的 TS 硬编码。
- 新增 `fonts` 主题字段，可为 `sans` 和 `mono` 提供受校验的 `.woff2`/`.woff`/`.ttf`/`.otf` 字体或对应 base64 data URL，宿主以 FontFace 加载并置于回退字体栈之前。
- 声明式 UI 扩展：新增 `statusbar.info`、`statusbar.actions` 槽位，`toolbarAction`、`inspectorHeader` 组件，`badge` 原语，`statusItems` 重复源，以及 `actionable`/`inert` 条件。
- 新增受 `ui.theme` 能力门控的 Extension 主题贡献：`api.theme.register/apply/list` 可注册、切换、列出主题（含颜色、字体、图标、背景、布局预设和声明式 UI）；主题 id 按 `extension.<owner>.<id>` 隔离，应用后出现在主题选择器并持久化，移除活动主题时回退到 `dark`。
- 新增主题区域图层与定位原语：`ui.regions` 可在 `titlebar`、`toolbar`、`transport`、`workspace`、`inspector`、`sidebar`、`statusbar` 上叠加不拦截指针的装饰层；节点支持有界的 `position`、四向百分比偏移、宽高、旋转、透明度和层级。宿主关键控件保持兜底，区域树不允许 `action`/`repeat`。
- 主题 UI 新增 `floating` 浮动容器与 `handle` 拖动手柄：主题可自行横排、网格或定位子项并拖动自己的浮动表面，拖动范围限制在父区域、只改变视觉偏移，宿主控件和布局保持不动。
- 新增 `ui.policies` 布局策略与 `part` 原语，先接入 `titlebar`（brand/menu/drag/badges）和 `statusbar`（info/actions）：主题可重排、浮动并拖动原有宿主部件；关键部件缺失/重复或未知部件会让整份策略回退到原始布局，默认路径不变。
- `ui.policies` 已接入全部七个区域：titlebar、toolbar、transport、workspace、inspector、sidebar、statusbar；`part` 可直接参与普通行列布局或使用定位属性换位置，不必包成 `floating`，只有需要拖动时才加 `floating`+`handle`。
- 新增 `ui.surfaces` 表面变体 API：`toolbar` 支持 `top` / `left-rail`，`sidebar` 支持 `right-rail` / `top-bar`，`inspector` 支持 `docked` / `floating`；未知变体拒绝主题包，省略时默认外壳完全不变。

### English

**Added**

- Add the built-in `rpe-classic` dark theme: near-black chrome, light fields, gold accent, and cyan / yellow / pink / light-blue note colours, shipped with its paired classic layout preset. Remove the built-in light theme and its reference icon set.
- Add `--field-*` theme tokens for text-entry fields, defaulting to the existing input and foreground tokens so a theme can control field appearance independently.
- Use ink-coloured chevrons and a light MirrorY field in RPE Classic, keep the inspector navigation tiles' grey hairline border, and make the default tiles moderately taller.
- Add a theme `background` field; RPE Classic carries the backdrop copied from the local RPE installation and reuses the cover-background layer as the editor default.
- Add generated theme preview SVGs from the resolved palette and surface/material/pattern presets; the theme dropdown shows a thumbnail for every theme option.
- Add a Show progress-bar waveform setting under Editor → Timeline & input → Layout & batch editing, off by default; while off, the scrubber and vertical stretch track share one height. Make the default inspector grid tiles moderately taller in the host.
- Add a Hide sidebar switch under General → Interface → Panel sizes; hiding it gives the rail track to the workspace and removes its splitter.
- Add the capability-gated `redux.layout` preset API: Extensions can register, list, and apply toolbar and rail ordering, hidden entries, and bounded region scales.
- Theme packages can carry inline `layoutPreset` data, registered as `theme:<theme-id>:<preset-id>`; RPE Classic's layout preset now lives in its theme package instead of a host TS constant.
- Add a `fonts` theme field for bounded `sans` and `mono` `.woff2`/`.woff`/`.ttf`/`.otf` faces or matching base64 data URLs, loaded through FontFace ahead of the fallback stacks.
- Expand the declarative UI with `statusbar.info` and `statusbar.actions` slots, `toolbarAction` and `inspectorHeader` components, a `badge` primitive, `statusItems` repeats, and `actionable`/`inert` conditions.
- Add Extension theme contributions behind the `ui.theme` capability: `api.theme.register/apply/list` register, switch, and list full theme data (colors, fonts, icons, background, layout preset, and declarative UI) under `extension.<owner>.<id>`; applied themes appear in the picker and persist, and removing the active contribution falls back to `dark`.
- Add theme region layers and placement primitives: `ui.regions` layers `titlebar`, `toolbar`, `transport`, `workspace`, `inspector`, `sidebar`, and `statusbar` with pointer-transparent decoration; nodes support bounded `position`, four percentage offsets, size, rotation, opacity, and layer. Host controls remain the interactive fallback, and region trees reject `action`/`repeat`.
- Add a theme `floating` container and `handle` drag grip: themes arrange children as rows, grids, or positioned items, then drag the floating surface within its parent region. Only the visual offset moves; host controls and layout remain unchanged.
- Add `ui.policies` layout policies and a `part` primitive for `titlebar` (`brand`/`menu`/`drag`/`badges`) and `statusbar` (`info`/`actions`): themes can rearrange and float original host parts. Missing/duplicate critical parts or unknown parts fall back to the untouched original layout; the default path is unchanged.
- `ui.policies` now covers all seven regions: titlebar, toolbar, transport, workspace, inspector, sidebar, and statusbar. A `part` can be reordered in normal row/column layout or positioned directly without a floating wrapper; `floating` + `handle` is optional for draggable surfaces.
- Add the `ui.surfaces` surface-variant API: `toolbar` supports `top` / `left-rail`, `sidebar` supports `right-rail` / `top-bar`, and `inspector` supports `docked` / `floating`; unknown variants reject the package and omitted fields keep the default shell.
