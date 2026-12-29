# 主题包

主题包是数据，不是代码。它提供一组 CSS 自定义属性、可选的 PNG 图标覆盖、可选的界面字体，以及可选的 **外观配方（chrome recipe）**，用来选择窗口框架的表面和动效预设。窗口布局与尺寸由宿主持有，主题本身不能移动或调整检查器、侧栏、工具栏、进度条和状态栏。主题可以通过 `layoutPreset` 引用已注册的布局预设，也可以直接携带自己的预设对象；布局 API 负责校验、注册并应用它。 `src/core/theme/packages.ts` 负责模式与校验，`src/core/theme/registry.ts` 负责注册， `src/core/theme/applyTheme.ts` 解析当前主题，`src/frontend/app/themeChrome.less` 把预设渲染为样式。宿主只读写文档，从不执行主题包。

拥有 `ui.theme` 的 Extension 可以通过 `api.theme.register` 注册同样的主题字段，并用 `api.theme.apply` 切换。能力门控会把本地 id 规范成 `extension.<owner>.<id>`；主题会带着自动预览出现在外观设置中，激活结束时返回的清理函数会移除它（正在使用的主题被移除时回退到 `dark`）。详见 [Extensions](../../../docs/extensions.md)。

随应用发布的主题是构建期源目录；可分发的主题或拖入的主题是单个 JSON 文档。英文指南见 [README.md](README.md)。

```text
dark/                  随应用发布的参考主题
  package.json
  icons/
    add.png
    folder_open.png
    settings.png
rpe-classic/          随应用发布的 RPE Classic 主题
  package.json
```

## 清单

```json
{
  "schemaVersion": 2,
  "kind": "theme",
  "id": "example-theme",
  "name": { "en": "Example", "zh": "示例" },
  "version": "1.0.0",
  "appearance": "dark",
  "layoutPreset": "rpe-classic",
  "background": "background.png",
  "fonts": { "sans": { "source": "fonts/ui.woff2" } },
  "colors": { "--accent": "#a8c7fa" },
  "icons": {},
  "chrome": {
    "surface": {
      "shape": "round",
      "cornerContinuity": "g2",
      "material": "glass",
      "backdropBlur": 16,
      "pattern": "none",
      "ambient": "aurora"
    },
    "motion": {
      "level": "expressive",
      "speed": "normal",
      "hover": "glow",
      "entrance": "rise"
    }
  }
}
```

| 字段 | 约定 |
| --- | --- |
| `schemaVersion` | `2`。已安装的模式 `1` 主题仍可加载；省略的 `chrome` 成员使用默认值。 |
| `kind` | `"theme"`。带 `kind: "icons"` 且没有调色板的文档会规范化为暗色主题包。 |
| `id` | 稳定 id：小写字母或数字开头，后接小写字母、数字、`.`、`_` 或 `-`。 |
| `name` | 字符串或语言到字符串的映射；取当前语言、英语，最后取第一项。 |
| `version` | 可选版本字符串，默认 `1.0.0`。 |
| `author` | 可选作者字符串。 |
| `appearance` | `dark` 或 `light`。未指定的颜色继承暗色参考调色板；亮色主题必须自行提供控件需要的完整调色板。 |
| `actionForeground` | 可选，把 `resting`、`hover`、`focus`、`pressed`、`disabled`、`emphasized` 映射到 `normal` 或 `inverse`。 |
| `colors` | 已发布的颜色 token 词汇表（`src/core/theme/colorTokens.ts`）；值只能是十六进制、`rgb`/`hsl` 形式或 `transparent`。 |
| `icons` | 可选的图标名到 PNG 映射。随应用发布的源主题使用相对 `.png` 路径；分发文档使用 PNG data URL。 |
| `chrome` | 可选的表面、动效配方与标题栏框架。每个成员都是封闭预设；省略的成员使用下方默认值。已退役的 `layout`、`metrics` 和 `titlebar.density` 会被忽略。 |
| `ui` | 可选的声明式槽位/组件树。树使用宿主原语和绑定字段，不包含 HTML、CSS 或代码。 |
| `layoutPreset` | 可选，已注册布局预设的 id，或内联预设对象（`id`、`name`、可选的 `description`、`arrangement`、`scales`）。内联预设归主题所有，注册为 `theme:<theme-id>:<preset-id>`；排序、隐藏条目、缩放和边界仍由布局 API 负责。 |
| `background` | 可选的编辑器背景 PNG。内置源主题使用相对 `.png` 路径；分发文档使用 PNG data URL。没有打开谱面的曲绘或用户自定义背景时，它作为编辑器的默认背景。 |
| `fonts` | 可选，包含 `sans` 和 `mono` 两项，每项为 `{ source, weight?, style? }`。内置源主题使用 `fonts/` 下相对 `.woff2`、`.woff`、`.ttf` 或 `.otf` 路径；分发文档使用对应的 `data:font/...;base64,...` 地址。 |

未指定的颜色继承暗色参考调色板，因此只改强调色的主题不会破坏其余界面的可读性。动作前景按声明的 normal 或 inverse 选择；对比度低于 4.5:1 时回退到更可读的候选颜色。

可选的 `background` 复用现有的封面背景层：用户自己的封面背景启用、模糊和亮度设置仍然生效；打开谱面的曲绘或用户选择的背景优先，主题图片负责两者都没有时的默认情况。主题包只提供 PNG，不能给远程 URL、SVG 或包外路径。

## 字体

主题可以为 `sans` 和 `mono` 各提供一个界面字体。每项包含 `source`、可选的 `weight`（`normal`、`bold`、`100`–`900`，或 `100 900` 这样的有界范围）和可选的 `style`（`normal` 或 `italic`）。宿主用生成的字体族名把它加载为 `FontFace`，插到内置界面字体栈的最前面；没有覆盖时，界面拉丁文字使用 IBM Plex Sans，中文使用 Source Han Sans CN，其余字形继续使用系统 sans/mono 字体。字体应用于整个界面，加载完成后原位替换；不改变画布上的谱面文本和游戏预览渲染，它们继续使用 Saira 与 Source Han Sans。

内置源主题的字体是 `fonts/` 下包内相对的 `.woff2`、`.woff`、`.ttf` 或 `.otf` 文件；可分发的主题 JSON 必须把同一个字体内联成 base64 `data:font/...` 地址。远程 URL、CSS、SVG、路径穿越、错误 MIME、单个字体源超过 3 MiB，或两项合计超过 4 MiB，都会拒绝整个主题包。

文本输入框读取自己的一组已发布 token：`--field-surface`（含禁用与无效变体）、`--field-border`（含禁用、悬停与聚焦变体）、`--field-ink`（含禁用）和 `--field-placeholder`。它们默认沿用现有的输入与前景 token，所以旧主题的输入框外观不变；主题也可以把浅色输入框配在深色外壳上，而不必重绘仍然读取 `--input-surface` 的滑块、复选框或进度条。带图标的复合搜索框也读取同一组外壳 token，其图标、占位符、输入文字、边框与聚焦状态都会跟随当前主题。RPE Classic 按原生谱面信息对话框实测校准：启用输入框 `#cfd5d7`、禁用输入框 `#4f5458`、两者文字为黑色、静息无边框，红 `#c80000`、基色黄 `#ffd700`、绿 `#00c800`；强调色与聚焦黄色使用按要求调浅的 `#ffe066`。

## 自动生成预览图

每个主题包都会自动获得预览图，无需额外附带图片。`core/theme/previewSvg.ts` 根据解析后的调色板以及表面形状、材质和底纹预设生成一张小 SVG，主题选择器把生成的图片挂到每个选项上。示例只有一张卡片，包含强调色图标、输入框、按钮、色点、圆角和可选的背景底纹，所以新安装的用户主题包也会自动出现预览。

## 外观配方

配方只控制表现。它选择宿主提供的表面与动效，以及标题栏的窗口按钮和应用菜单框架；窗口位置和尺寸不属于主题包契约。不能提供标记、隐藏标题栏、菜单、工具栏或检查器，不能改变窗口行为，也不能注入样式表。渲染器把每个名字映射到宿主自带的 CSS 和 React 槽位。

### 表面

| 字段 | 值 | 默认 | 效果 |
| --- | --- | --- | --- |
| `shape` | `square`、`soft`、`round` | `soft` | 面板与控件圆角。 |
| `cornerContinuity` | `g0`、`g1`、`g2` | `g2` | 圆角几何：直角（`g0`）、普通圆弧（`g1`）或曲率连续的超椭圆（`g2`）。矩形表面跟随该模式，圆形与胶囊控件保留专用几何。`shape` 仍负责半径大小；`g0` 将所有半径置零。宿主不支持 `corner-shape` 时，`g2` 回退为普通 `border-radius` 圆弧。 |
| `material` | `solid`、`raised`、`glass`、`flat` | `solid` | 面板底色与阴影；`glass` 使用 `backdropBlur`，`flat` 去掉面板边框与阴影。 |
| `backdropBlur` | 整数 `0`–`24` | `0` | `glass` 使用的背景模糊半径。 |
| `pattern` | `none`、`grid`、`dots`、`scanlines` | `none` | 工作区背后由主题 token 绘制的底纹。 |
| `ambient` | `none`、`aurora`、`pulse` | `none` | 由主题调色板绘制的装饰环境光。 |

### 动效

| 字段 | 值 | 默认 | 效果 |
| --- | --- | --- | --- |
| `level` | `none`、`subtle`、`expressive` | `subtle` | 动效预算。`none` 移除主题过渡与动画；`expressive` 延长入场并使用弹性缓动。 |
| `speed` | `slow`、`normal`、`fast` | `normal` | 乘到共享时长 token 上。 |
| `hover` | `none`、`lift`、`glow` | `none` | 动作按钮的指针反馈。 |
| `entrance` | `none`、`fade`、`rise`、`slide` | `fade` | 工作区面板与设置页的入场动画。 |

### 标题栏

| 分组 | 值 | 默认 | 效果 |
| --- | --- | --- | --- |
| `titlebar.windowControls` | `system`、`compact`、`capsule` | `system` | 窗口按钮的尺寸与分组；最小化、最大化、关闭仍由宿主执行。 |
| `titlebar.menu` | `hamburger`、`expanded` | `expanded` | 单个应用菜单触发器，或把分区标签展开成经典菜单栏；命令集合相同。 |

`titlebar.density` 原本控制标题行高度，现在会被忽略；标题行高度由宿主持有。

`level: "none"` 的动效配方会把共享时长 token 收缩为零，并关闭 `themeChrome.less` 中的静止主题效果。

## 声明式 UI

主题包可以用宿主原语组成一棵树，替换已经发布的槽位或组件结构。宿主保留外层按钮、无障碍语义和动作；主题只控制内部的排列与内容。

```json
"ui": {
  "slots": {
    "inspector.empty": {
      "kind": "surface",
      "variant": "glass",
      "shape": "round",
      "padding": "lg",
      "gap": "md",
      "children": [
        { "kind": "text", "text": { "en": "Panels", "zh": "面板" }, "size": "heading" },
        { "kind": "repeat", "items": "sidebarItems", "columns": 2, "gap": "sm",
          "template": { "kind": "action", "variant": "plain", "shape": "soft" } }
      ]
    }
  },
  "components": {
    "railItem": {
      "kind": "stack",
      "direction": "row",
      "gap": "sm",
      "align": "center",
      "children": [
        { "kind": "icon", "bind": "icon", "iconSize": "sm" },
        { "kind": "text", "bind": "label", "size": "caption", "when": "expanded" },
        { "kind": "dot", "tone": "accent", "when": "hasStatus" }
      ]
    }
  }
}
```

### 可替换 ID

| ID | 类型 | 约定 |
| --- | --- | --- |
| `inspector.empty` | 槽位 | 没有活动面板时的检查器主体。它可以重复注册的侧栏项。 |
| `statusbar.info` | 槽位 | 状态栏左侧的信息读出。它重复宿主提供的谱面信息 `statusItems`；页脚框架仍由宿主保留。 |
| `statusbar.actions` | 槽位 | 状态栏右侧内容。它重复宿主提供的 `statusItems`，其中包含版本信息和可操作的反馈项。 |
| `railItem` | 组件 | 侧栏按钮的内容结构。宿主保留按钮、动作、标签和无障碍语义。 |
| `toolbarAction` | 组件 | 工具栏按钮的内容结构。宿主保留测量后的单元格、按钮、快捷键提示、动作和无障碍语义。 |
| `inspectorHeader` | 组件 | 检查器标题栏开头的内容结构。宿主保留帮助、展开/收起、关闭按钮和标题栏框架。 |
| `menuTrigger` | 组件 | 应用菜单触发器的内容结构。宿主保留菜单、命令和无障碍语义。 |
| `windowControl` | 组件 | 每个窗口按钮的内容结构。宿主保留最小化、最大化、关闭和窗口动作。 |

`menuTrigger`、`windowControl`、`toolbarAction` 和 `inspectorHeader` 必须保留一个无条件的 `label` 或 `icon` 绑定，避免自定义结构让关键框架变得不可读。组件树不能包含 `action` 或 `repeat`；它们只属于槽位内容。

这些 ID 是宿主契约。主题可以创造新的排列，但不能凭空发明宿主尚未发布的槽位或组件 ID；新增 ID 是宿主在拥有该表面的组件里做的改动。

### 区域图层与定位

`ui.regions` 在稳定的宿主表面之上叠加装饰层，不替换该表面的功能内容。已发布的 id 有 `titlebar`、`toolbar`、`transport`、`workspace`、`inspector`、`sidebar` 和 `statusbar`。每个图层绝对定位在其宿主区域上，不接收指针输入，也从无障碍树中隐藏；宿主自己的按钮、标签、输入框和窗口控件仍保留在下方。区域树不能包含 `action` 或 `repeat`。

在区域内，`floating` 是一个类似 stack 的容器，它重新接收指针输入，默认绝对定位。把 `handle` 子节点放在内容旁边，用户就能拖动这个浮动表面；它的子项仍使用与其他 stack 相同的 `direction`、`gap`、`align`、`justify`、`wrap`、`columns`、`padding` 来排列，每个子项也可单独设置颜色、形状、透明度和定位。拖动只改变浮动表面的视觉偏移，并被限制在父区域内；宿主自己的控件、命中区域和布局都不会移动。偏移只在当前会话内保存，主题或图层替换后消失。

每个原语都接受有界定位属性：`position`（`flow`、`relative`、`absolute`）、`left`、`top`、`right`、`bottom`（整数百分比，−100 到 200）、`width` 和 `height`（整数百分比，1 到 200）、`rotate`（−180 到 180 度）、`opacity`（0 到 100）以及 `layer`（`base`、`raised`、`top`）。百分比坐标相对于最近的有定位祖先——在区域图层里就是宿主表面。例如：

```json
"ui": {
  "regions": {
    "titlebar": {
      "kind": "badge", "text": "BETA", "tone": "accent", "variant": "solid",
      "position": "absolute", "left": 46, "top": 22, "rotate": -4, "layer": "top"
    },
    "statusbar": {
      "kind": "dot", "tone": "accent", "position": "absolute",
      "left": 0, "top": 0, "width": 100, "height": 4, "layer": "base"
    }
  }
}
```

### 表面变体

`ui.surfaces` 选择由宿主自己的 React 组件完整实现的界面表面，不是裸 CSS 改方向，也不允许主题提供标记、选择器或 CSS。未知区域、键、变体或选项值会拒绝整个主题包；省略的字段保持原表面。没有 `ui.surfaces` 或为空对象时，默认外壳的 JSX 与 CSS 完全不变。切换主题会重新解析宿主 DOM 表面，保证工作区画布、transport 与检查器继续绑定当前布局。

- `toolbar.variant`：`top`（默认）或 `left-rail`。
  - `top`：`display.labels`（`show`、`hidden`、`tooltip`；省略时保留每个动作注册时的 `presentation`）、`display.fields: "inline"`、`display.dividers: "vertical"`、`display.overflow: "scroll"`、`display.transport`（默认 `inline`，或 `detached`）。
  - `left-rail`：默认变成单格宽度的左侧竖向工具轨：每个动作和字段触发器都只占一个方形 `--tool-cell`，竖轨宽度为一格加内边距，分隔线为横向。支持的显示选项：`labels`（`show`、`hidden` 或默认 `tooltip`）、`fields`（默认 `popover`；`inline` 仅限 `cells: "auto"`）、`dividers: "horizontal"`、`overflow: "scroll"`、`cells`（默认 `single`，或 `auto`）、`transport`（默认 `detached`；`inline` 或 `separate` 仅限 `cells: "auto"`）。`popover` 模式下字段折叠成触发器；在单格竖轨中它是方形图标格，提示文字包含字段名和实时值。点击或用 Enter/Space 在正常宽度的锚定对话框中打开字段原有编辑器，Escape 关闭并把焦点还给触发器。`cells: "auto"` 恢复较宽竖轨，保留注册/测量的宽度和带图标、名称、值的触发器；`fields: "inline"` 保留原编辑器并撑满竖轨宽度。单格竖轨中的字段触发器和扩展格与动作按钮同样使用透明图标格（激活格使用强调色填充与聚焦光环）；浅色输入框底色只出现在编辑弹层内。动作按钮始终保留无障碍名称；`hidden` 关闭悬停提示，`tooltip` 在悬停/聚焦时显示。
- `sidebar.variant`：`right-rail`（默认）或 `top-bar`。
  - `right-rail`：原有紧凑右侧图标栏。`display.labels` 支持 `tooltip`（默认）或 `hidden`，`display.dividers: "horizontal"`，`display.overflow: "scroll"`。该变体拒绝字段、transport 和 `items`。
  - `top-bar`：水平导航条，渲染每个已注册条目及其真实选中态、状态点、徽标、提示与激活路径；音量控制是独立按钮和锚定弹层。`display.labels` 支持 `show`（默认：图标加文字）、`hidden`（仅图标，无提示）或 `tooltip`（仅图标，带提示）；`display.dividers: "vertical"`；`display.overflow` 支持 `more-menu`（默认）或 `scroll`。`more-menu` 模式下放不下的条目进入尾部「更多」按钮打开的锚定菜单；`scroll` 模式下整条导航横向滚动，并带边缘箭头和滚轮支持。
- 两种工具栏变体上的 `display.transport: "detached"` 都会把进度卡从工具栏中移出，将同一 transport 表面挂在工具栏下方、独占一行宽度的外壳条带中；工具栏不再绘制进度分隔条。`ui.policies.transport` 仍可排版这个独立卡片，而分离后的工具栏策略只需 `rows` 部件（策略中的 `transport` 部件不会渲染内容）。`left-rail` 的 `separate` 与 `inline` 仍只在 `cells: "auto"` 下允许。
- `items`：可选映射，键是已注册的工具栏动作 id 或侧栏导航 id，值为 `icon`、`label`、`icon-label` 或 `auto`（跟随表面标签模式）；最多 64 项。工具栏条目（`top` 与 `left-rail`）和侧栏 `top-bar` 条目支持该映射。`icon` 保留无障碍名称与提示，`label` 只显示文字，`icon-label` 同时显示图标和文字。`left-rail` 的工具栏条目也可写成对象 `{ "display"?: "icon" | "label" | "icon-label" | "auto", "cells"?: 1–16 }`。在 `cells: "auto"` 的宽轨中，`cells` 以工具格为单位强制该项宽度并覆盖条目注册宽度（例如 `"toolbar.extensions": { "cells": 1 }` 把选择器压成一格图标，超过一格的字段会重新显示图标/名称/值）；`display.cells: "single"` 始终优先，把所有条目都保持为一格。侧栏条目仍只接受显示字符串。
- `inspector.variant`：`docked`（默认）或 `floating`。
  - `docked` 不接受 frame 选项。`floating` 把同一检查器包在宿主管理的浮动框内，带动动手柄、缩放手柄和视口限幅；检查器自带的帮助、关闭、焦点和展开/收起语义保持不变。展开的工作区任务使用完整工作区几何，收起后回到保存的浮动矩形。
  - `frame.handle`（布尔，默认 `true`）显示拖动手柄；双击手柄或聚焦时按 Home 复位位置。`frame.resizable`（布尔，默认 `true`）显示左下角缩放手柄，最小 280×220 并限制在边界内。`frame.bounds` 为 `viewport`（默认：工作台视口，扣除顶栏或右侧栏）或 `workspace`（工作区舞台框）。

每个选项都会按所选变体校验。例如 `top` 拒绝 `fields: "popover"`、`dividers: "horizontal"`、`overflow: "more-menu"`、`transport: "separate"`、`display.cells` 和条目 `cells`；`left-rail` 拒绝纵向分隔线、`more-menu`、`cells: "single"` 搭配 `fields: "inline"` 或 `transport: "inline"`/`"separate"`、非整数或越界的条目 `cells`，以及未知的条目键；`top-bar` 拒绝字段与 transport 显示键；`right-rail` 拒绝 `labels: "show"`、字段、transport、items 和 `more-menu`；`docked` 拒绝 `frame`、`display` 和 `items`。校验失败时整份配方 fail closed：整个主题包被拒绝，而不是静默混用选项，默认外壳保持不变。空的 `display`、`items` 或 `frame` 对象是合法无操作。

```json
"ui": {
  "surfaces": {
    "toolbar": {
      "variant": "left-rail",
      "display": {
        "labels": "tooltip",
        "fields": "popover",
        "dividers": "horizontal"
      },
      "items": {
        "stage.notes": "icon-label",
        "toolbar.ratio": { "display": "icon-label", "cells": 3 }
      }
    },
    "sidebar": {
      "variant": "top-bar",
      "display": { "labels": "show", "overflow": "more-menu" },
      "items": { "metadata": "icon" }
    },
    "inspector": {
      "variant": "floating",
      "frame": { "handle": true, "resizable": true, "bounds": "viewport" }
    }
  }
}
```

### 布局策略

`ui.policies` 用来重新安排宿主原有的区域部件，而不是叠加装饰层。每个稳定区域都有策略契约：

- `titlebar`：`brand`、`menu`、`drag`、`badges`（关键：`brand`、`menu`）。桌面窗口控制按钮条仍由宿主固定在窗口边缘。
- `toolbar`：`rows`、`transport`（两者都是关键）。当 `display.transport` 为 `detached` 时，只有 `rows` 是关键部件；`transport` 挂在工具栏下方，策略中的 `transport` 部件为空。工具栏分隔条和溢出滚动按钮仍由宿主固定。
- `transport`：`scrubber`、`readouts`、`stretch`（全部关键）。
- `workspace`：`stage`（关键）。
- `inspector`：`inspector`（关键）。
- `sidebar`：`rail`、`audio`（两者都是关键）。
- `statusbar`：`info`、`actions`（两者都是关键）。

`part` 是正常的布局节点：把它放进 `stack` 就能只靠行列重排换位置，不需要任何浮动包裹；也可以直接给 `part` 设置 `position`、`left`、`top`、`width`、`height` 等属性来移动。`floating` 是可选项，只在需要用户抓住 `handle` 拖动时才使用。部件可以包在 surface、badge 等原语里，每个部件都可单独设置样式和定位。每个部件最多出现一次，每个关键部件必须恰好出现一次，未知部件会让整份策略被拒绝。出现任何违规时，宿主都忽略整份策略并渲染原来的区域内容，所以损坏的主题不会移除任何功能控件。没有 `ui.policies` 时继续走原来的 JSX/CSS 路径，行为完全不变。

```json
"ui": {
  "policies": {
    "titlebar": {
      "kind": "stack", "direction": "row", "align": "center", "gap": "sm",
      "position": "absolute", "left": 0, "top": 0, "width": 100, "height": 100,
      "children": [
        { "kind": "part", "part": "menu" },
        { "kind": "floating", "left": 24, "top": 18, "direction": "row", "gap": "sm", "align": "center", "children": [
          { "kind": "handle" },
          { "kind": "part", "part": "brand" },
          { "kind": "badge", "text": "BETA", "tone": "accent", "variant": "solid" }
        ]},
        { "kind": "spacer" },
        { "kind": "part", "part": "badges" }
      ]
    }
  }
}
```

### 原语

| 类型 | 用途 |
| --- | --- |
| `stack` | 行或列布局。支持 `direction`、`gap`、`align`、`justify`、`columns`、`wrap`、`padding`。 |
| `surface` | 使用 token 绘制的表面。额外支持 `variant`（`plain`、`outlined`、`solid`、`raised`、`glass`）和 `shape`。 |
| `floating` | 类似 stack 的绝对定位浮动表面，会接收指针输入。通过子节点 `handle` 拖动，偏移始终限制在父区域内。 |
| `handle` | 绑定到外层 `floating` 的拖动手柄；不在浮动表面内时只渲染为装饰性握持点。 |
| `part` | 按名字渲染一个宿主提供的区域部件；只能用于 `ui.policies`。 |
| `text` | 文本角色（`caption`、`label`、`body`、`heading`），支持 `tone` 和 `weight`。文本可以是语言映射。 |
| `badge` | 紧凑的描边或实心标签。使用 `text`/绑定的 `label`，支持 `tone`、`variant`、`shape` 和 `size`。 |
| `icon` | 设计系统图标，支持 `iconSize`（`sm`、`md`、`lg`）。 |
| `dot` | 强调色、弱化色或危险色的状态点。 |
| `divider` | 使用 token 的细分隔线。 |
| `spacer` | 行/列中的弹性留白。 |
| `action` | 宿主按钮。在 repeat 中读取条目的标签、图标和激活动作。 |
| `repeat` | 对 `sidebarItems` 或 `statusItems` 重复模板；布局属性作用于外层容器。`statusItems` 只在两个状态栏槽位中有内容。 |

节点可以绑定 `label`、`icon`、`statusDot` 或 `active`，并声明 `when`： `always`、`active`、`inactive`、`expanded`、`collapsed`、`hasStatus`、`noStatus`、`actionable`、`inert`。在组件树中，`text` 和 `badge` 必须绑定宿主的 `label`，`icon` 必须绑定宿主的图标。 `span` 让网格子项跨 1–4 列。

解析器把树限制在 128 个节点、深度 8、每个容器 16 个子项、每个文本值 32 种语言。未知 ID、类型、属性或绑定都会拒绝整个主题包。渲染器从不接受主题包提供的类名、样式、HTML 标签、URL 或事件处理器。

渲染器只接收绑定条目的标签、图标、状态、展开标记和宿主激活动作；它永远拿不到 SDK、谱面、文档、文件句柄、网络客户端或宿主 DOM。主题不能新增槽位或组件 ID；这些始终是宿主契约。

## 内置主题

| 主题          | 用途                                                |
| ------------- | --------------------------------------------------- |
| `dark`        | 参考暗色调色板、完整图标集、默认外观配方。          |
| `rpe-classic` | 近黑 RPE 外壳、浅色输入框、金色强调与配套布局预设。 |

选择 `dark` 也是表面不顺手时的重置路径：标题栏、菜单、工具栏和布局都由宿主持有，不能被主题隐藏，所以设置窗口始终可达。

## 布局预设

排序与区域缩放属于布局 API：拥有 `ui.layout` 的 Extension 通过 `redux.layout.register` 注册命名预设，任何包都可以通过 `redux.layout.presets` 和 `redux.layout.apply` 读取或应用预设。主题的 `layoutPreset` 可以引用已注册的 id，也可以提供内联预设对象。主题解析器使用同一套模式校验内联数据，并以 `theme:<theme-id>:<preset-id>` 自动注册；主题被替换或移除时，注册表会释放它。`applyTheme` 在主题生效时应用一次并记住已应用的 id，用户之后的布局修改会保留。外壳会按实际注册的条目解析预设，遵守自身的区域边界，并写入与交互式布局编辑器相同的那份偏好。没有 `layoutPreset` 的主题不会改动已保存的布局。

## 安全性

主题的权限刻意低于 Extension：

| 能力面                 | 主题                         | Extension                         |
| ---------------------- | ---------------------------- | --------------------------------- |
| SDK、后端、文档、文件  | 无                           | 受能力门控                        |
| 网络、宿主 DOM、计时器 | 无                           | 网络无；宿主 DOM 无；计时器有能力 |
| 可执行入口             | 无                           | opaque iframe 沙箱                |
| UI 范围                | 已发布的前端槽位/组件        | 面板、覆盖层、侧栏、工具栏        |
| 能否创建新动作         | 否；只能重新呈现已有侧栏条目 | 可以，通过受门控的 API            |

主题包遵循与其他包表面相同的不可信输入规则：

- **纯数据，且只作用于前端。** 没有 JavaScript、CSS 文本、HTML、SVG、远程 URL 或包外文件路径。没有可被沙箱执行的代码入口，主题也没有 SDK、后端、数据库、网络、文件系统或宿主 DOM 句柄。它只能改变前端表现。
- **不能发明动作。** 声明式 `action` 只能出现在注册侧栏项或宿主状态栏项的 repeat 模板里；它读取条目的标签、图标和激活动作，主题不能创建自己的回调或调用 API。组件模板完全不能包含 action 或 repeat。
- **边界可见。** 导入带声明式 UI 的主题包时，会列出被替换的表面并要求确认；选择器会标记 `自定义 UI`。
- **封闭词汇表。** 每个生效的外观值都是枚举或有界整数。未知键和非法值会让整个主题包被拒绝，不会被强制转换为默认值；拼写错误不会悄悄应用半个配方。已退役的 `layout`、`metrics` 和 `titlebar.density` 只为兼容已安装主题而接受，取值会被丢弃。
- **封闭颜色通道。** 调色板只能设置已发布颜色 token 列表中的名字。布局、动效、圆角、z-index 和组件局部变量由宿主拥有，因此颜色值不能被塞进网格或过渡。`--on-accent-*` 是动作墨色解析器的受检输入；生成的 `--action-foreground-*` 名字不会被接受。
- **有界集合。** 最多 512 个颜色 token 和 512 个图标覆盖；token 名最多 64 字符，值最多 240 字符，版本和作者字符串最多 200 字符，单个图标源最多 512 KiB，全部图标数据最多 4 MiB，单个字体源最多 3 MiB，两项字体合计最多 4 MiB。桌面宿主还会把主题文档限制在 4 MiB。
- **不提供任意绘制。** 调色板只接受十六进制、数字 `rgb`/`hsl` 或 `transparent`。图标只接受 PNG data URL 或安全的包内相对 `.png` 路径；字体只接受 base64 字体 data URL 或安全的相对 `.woff2`/`.woff`/`.ttf`/`.otf` 路径。远程 URL、SVG 数据、CSS、绝对路径和路径穿越都会被拒绝。排版角色、字号、图标几何和语义 token 词汇表由宿主拥有；主题可以提供字体文件，但不能加载样式表或自选任意字体列表。
- **关键框架保持可见。** 主题不能隐藏标题栏、应用菜单、工具栏或检查器，不能移除宿主控件，也不能改变动作含义。宿主表面变体可以把工具栏呈现为左侧栏、把侧栏呈现为顶部栏，或把检查器放进有界的浮动框；布局策略可以重排宿主部件，但每个控件都必须保留且可用键盘操作。布局预设只能指定已注册的工具栏与侧栏条目以及有界的区域缩放；它不能隐藏标题栏或应用菜单、凭空创建动作，也不能越过外壳边界。
- **目的地不移动。** 检查器空态网格复用注册的侧栏项及其标签；主题不能凭空创建按钮，也不能改变条目激活的行为。宿主表面变体只呈现原有的侧栏、工具栏与进度条条目。定位属性只是有界的百分比，作用在已有定位的表面上。区域图层是装饰层，从不替换宿主的交互控件。
- **没有自由尺寸。** 面板宽高、间距、标题行高度和宿主控件由宿主持有；主题包不能提供选择器、单位或任意 CSS 长度。表面配方只能选择已发布的选项名，浮动框始终被宿主限制在边界内。定位属性只是有界的百分比，作用在已有定位的表面上。
- **无障碍优先。** 动作前景解析强制执行 4.5:1 下限。

## 图标

随应用发布的主题图标是扁平的 `icons/<snake_case>.png` 文件，渲染为 192×192；嵌套目录、kebab-case 名称、SVG 文件和未被引用的文件会被 `npm run icons:check` 拒绝。检查器还会解码每个 PNG，验证签名、尺寸、alpha 通道和引用覆盖。渲染器把每个 PNG 的 alpha 当作遮罩，用当前主题墨色绘制。可分发的主题 JSON 以 PNG data URL 内联同一组图标。远程 URL、SVG 数据、绝对路径和路径穿越都会被拒绝。data URL 必须是带 PNG 签名的 base64，因此载荷无法把引号或 CSS 文本带进图标 URL。

缺失的图标名沿用暗色参考图形。在 `src/assets/themes/dark/icons` 添加 PNG、并在 `src/design/components/icon/iconAssets.ts` 登记路径后，`npm run build:icons` 会同步参考清单并清理多余文件，`npm run icons:export` 会写出内联全部图标的独立主题 JSON。

## 发现

宿主只扫描受管理的 `themes/` 根目录中的外部主题包。应用运行时会轮询该目录，所以把 `<id>.json` 放进去无需重启即可更新选择器。导入主题会把同样的 `<id>.json` 写入该目录。 `src/assets/themes/` 下的内置主题编译进前端，不会被扫描，因此导入的包无法删除随应用发布的主题。

主题包必须使用透明 PNG 图标；不透明图块在 alpha 遮罩下会变成实心方块。
