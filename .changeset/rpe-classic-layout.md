---
"rpe-redux": minor
---

### 中文

**新增**

- 新增内置 `rpe-classic` 暗色主题：近黑外壳、浅色输入框、金色强调与青 / 黄 / 粉 / 浅蓝音符色，并与配套的经典布局预设一起发布；移除内置亮色主题及其图标参考集。
- 为文本输入框新增 `--field-*` 主题 token，默认沿用现有输入与前景 token，让主题可以独立控制字段外观；带搜索图标的复合搜索框外壳也读取这组 token，在 RPE Classic 中与其它浅色字段一致，默认暗色主题继续跟随输入框配色。
- 按 RPE 原生谱面信息对话框实测校准 RPE Classic：启用输入框 `#cfd5d7`、禁用输入框 `#4f5458`、黑色输入文字、静息透明边框，红 `#c80000`、基色黄 `#ffd700`、绿 `#00c800`；按浅黄偏好把强调色与聚焦色从实测基色调为 `#ffe066`；修正白色下拉箭头为黑色与 MirrorY 的白色字段背景；保持检查器导航项的灰色细边框，并适度加高默认网格项。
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
- `ui.policies` 已接入全部七个区域：titlebar、toolbar、transport、workspace、inspector、sidebar、statusbar；`part` 可直接参与普通行列布局或使用定位属性换位置，不必包成 `floating`，只有需要拖动时才加 `floating`+`handle`；被策略包裹时画布、检查器和 transport 等宿主区域仍填满并持续渲染，切换主题会重新绑定 DOM 表面。
- 新增由宿主 React 组件完整实现的 `ui.surfaces` 表面变体 API：`toolbar` 支持 `top` / `left-rail`（左栏默认单格宽的竖向图标轨，动作、字段触发器和扩展格都是方形图标格；字段折叠为触发器并在正常宽度的锚定对话框打开原有编辑器，支持 Enter/Space 打开与 Escape 返回焦点；`display.cells: "auto"` 恢复宽轨和可见文字；分隔线按方向渲染；`display.transport: "detached"` 把进度卡移出工具栏，挂在工具栏下方独占一行的独立区域，`ui.policies.transport` 仍作用于该卡片）；`sidebar` 支持 `right-rail` / `top-bar`（横向导航渲染全部条目、支持图标/文字/提示模式、溢出「更多」菜单或横向滚动，音量控制是独立按钮和弹层）；`inspector` 支持 `docked` / `floating`（宿主浮动框、拖动手柄、缩放角、视口/工作区限幅与复位，保留帮助、关闭、展开语义）。校验 `display` 的 `labels`/`fields`/`dividers`/`overflow`/`transport`/`cells`、按注册 id 的 `items`（显示字符串或 `{display, cells}` 对象，其中 `cells` 为 1–16 的整数，在 `display.cells: "auto"` 的宽轨中强制该条目宽度，`single` 模式始终把所有条目的宽度保持为一格）和 floating 的 `frame.handle`/`resizable`/`bounds`；按所选变体能力校验，未知或不支持的组合拒绝整个主题包并回退默认布局，省略时默认外壳与 RPE Classic 完全不变。
- 文本输入框（含搜索框与单格工具栏弹层）点击聚焦时保留 `--field-border-focus` 的边缘色和 2px 聚焦光环，不再只限 Tab 导航；RPE Classic 的强调与聚焦黄色调浅为 `#ffe066`，单格左栏的字段/扩展图标格保持透明，扩展菜单以正常宽度（280px）显示而不是匹配窄锚点。

### English

**Added**

- Add the built-in `rpe-classic` dark theme: near-black chrome, light fields, gold accent, and cyan / yellow / pink / light-blue note colours, shipped with its paired classic layout preset. Remove the built-in light theme and its reference icon set.
- Add `--field-*` theme tokens for text-entry fields, defaulting to the existing input and foreground tokens so a theme can control field appearance independently; the composite search-field shell reads the same tokens, matching RPE Classic's light fields while the default dark theme keeps its input palette.
- Calibrate RPE Classic against the native RPE chart-metadata dialog: enabled fields `#cfd5d7`, disabled fields `#4f5458`, black field ink, transparent resting border, red `#c80000`, base yellow `#ffd700`, and green `#00c800`; use the lighter `#ffe066` accent/focus yellow per the requested softer tint, ink-coloured chevrons, a light MirrorY field, the inspector navigation tiles' grey hairline border, and moderately taller default tiles.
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
- `ui.policies` now covers all seven regions: titlebar, toolbar, transport, workspace, inspector, sidebar, and statusbar. A `part` can be reordered in normal row/column layout or positioned directly without a floating wrapper; `floating` + `handle` is optional for draggable surfaces. Wrapped canvas, inspector, and transport regions keep their full size and continue rendering, and changing themes rebinds the host DOM surfaces.
- Add full host React implementations for the `ui.surfaces` variant API: `toolbar` supports `top` / `left-rail` (a single-cell-wide vertical icon rail by default: actions, field triggers and the extension cell are square icon cells; field triggers open their existing editor in a normal-width anchored dialog with Enter/Space and Escape focus return; `display.cells: "auto"` restores the wide rail with visible glyph/name/value content; oriented dividers; `display.transport: "detached"` moves the progress card out of the toolbar into its own full-width row below it while `ui.policies.transport` still arranges that card); `sidebar` supports `right-rail` / `top-bar` (horizontal navigation with every entry, icon/label/tooltip modes, overflow more menu or horizontal scrolling, audio as its own button and popover); `inspector` supports `docked` / `floating` (host-owned frame with drag handle, resize corner, viewport/workspace clamping and reset while keeping help, close, and expand semantics). Validate `display` options `labels`/`fields`/`dividers`/`overflow`/`transport`/`cells`, per-item `items` overrides (display strings or `{display, cells}` objects, where integer `cells` 1–16 forces that entry's width in the `display.cells: "auto"` rail while `single` always keeps every entry at one cell), and floating `frame.handle`/`resizable`/`bounds` against each variant's capability set; unsupported combinations reject the whole package and fail closed to the default layout, while omitted fields keep the default shell and RPE Classic unchanged.
- Text-entry fields, including the search shell and the single-cell rail popover editor, keep their `--field-border-focus` edge and 2px focus ring on click rather than only during Tab navigation. RPE Classic uses the requested lighter accent/focus yellow `#ffe066`, and the single-cell rail keeps field and extension cells transparent as icon cells; the extension menu opens at a normal 280px width instead of matching its narrow anchor.
