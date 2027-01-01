# 前端界面规范（Agent 必读）

本文是修改 `src/frontend/**` 或 `src/design/**` 时必须遵守的前端界面契约，
定义设置页、Inspector、模态框、底部操作栏、浮动面板、锚定浮层和浮动子菜单
各自由哪个共享组件负责。英文权威版本见
[frontend-ui-contract.md](frontend-ui-contract.md)。

如果现有共享组件无法表达一个新场景，先扩展该组件并补测试，不要在某个功能
目录里重新实现一套模态框、Footer、浮层、菜单或页面骨架。

## 硬性规则

- 先复用共享组件；缺少场景就给设计系统增加明确的 prop 或 variant。
- 功能 TSX 不能直接写 `<button>`、`<dialog>` 或
  `<details>/<summary>`，分别使用 `Button`/`IconButton`、`Modal`、
  `Disclosure`。
- 功能 TSX 不能手写共享组件拥有的布局类名：
  `redux-footer-bar`、`redux-footer-bar-compact`、`redux-footer-actions`、
  `modal-actions`、`redux-floating-panel`、`redux-setting-group`。它们分别属于
  `FooterBar`、`FooterActions`、`ModalFooter`、`FloatingPanel` 和
  `SettingsSection`。
- 所有代表字段未设置/缺失值的兜底文本必须用英文括号包住，并统一通过
  `src/design/patterns/fallbackLabel.ts` 的 `fallbackLabel` 格式化：
  `(未选择)`、`(Not selected)`、`(未指定)`。翻译词条本身保持纯文本，禁止全角
  括号；生成的默认名称和空状态整句不加括号。
- 资源卡片旁边已经有可见字段名时，不再把同一句话作为可见 tooltip 重复显示：
  保留 `aria-label`，`IconButton` 显式设置 `tooltip={false}`；元数据的大图按钮
  保留 `aria-label`，不加 `data-tip-title`。
- 滚轮手势属于指针下方的表面：原生滚动容器、设置页、Inspector、侧栏和工具栏
  各自消费滚轮；时间线滚轮快捷键只允许在 stage 内、且没有镜头/采样浮层、表单
  控件或嵌套滚动容器接管时运行。禁止添加会抢走 chrome 滚轮的全局 wheel 监听。
- 按钮按下反馈遵循共享的稳定交互模型：按钮本体不移动，`:active` 使用共享的
  `--design-fill-pressed` 底色，松开后通过短颜色过渡回到 hover/静止态。禁止新增
  按钮本体缩放、上浮、ripple 或功能目录自己的 press transform。图标可以播放一次性
  hover 动效，但必须回到静止姿态，不能改变按钮布局。
- 颜色、字体、间距、圆角、边缘和 z-index 只能使用设计 token；禁止
  `!important`，需要提高优先级时改归属选择器或组件 variant。
- 功能样式表只能写自己的内容布局，不能重画共享组件表面，也不能重新声明
  `--field-row-*` 几何。Inspector 的文件行几何由 Inspector 层统一所有。
- 新用户可见文字必须同时补英文和中文 i18n key。
- 新增或修改共享界面模式时，补组件/源码测试，并更新
  `src/design/README.md` 或本文档。
- 底部停靠表面的纵向间距由设计系统统一：浮层与下一区域之间读取 `--design-floating-gap`，footer 到外框底边读取 `--design-footer-inset`；功能样式表不要复制或自行重定义这些间距。
- `Segmented` 的所有实例都在选中项的胶囊下缘显示设计库统一的短强调线；选中项也是键盘 Tab 顺序里的第一个目标，焦点环由该组件统一绘制。功能目录不得另写选中或焦点样式。
- 下拉控件统一使用 `DropdownChevron` 的箭头；不能使用原语的自定义下拉使用 `DropdownTrigger`，由它负责紧凑箭头触发区。功能目录可以把触发区定位到自己的字段内，但不能另选箭头尺寸、重画箭头或重新定义触发区几何。

`npm run check:style` 会拒绝功能 TSX 里的原生 `button`、`dialog`、`details`
和上述手写布局类名。门禁通过只是最低要求，不代表可以保留局部视觉特例。

## 先选对组件

| 要做什么 | 用什么 | 不要用什么 |
| --- | --- | --- |
| 模态框决策/表单 | `Modal` 的 `label`、`description`、`children`、`actions` | 原生 `<dialog>`、自建遮罩、在 children 里再塞 footer div |
| 取消/确认按钮对 | `ConfirmFooter`；整个确认框用 `Confirm` | 每个弹窗复制两份按钮 |
| 面板/设置/Inspector 底部操作 | `FooterBar` + `FooterActions`；窄列用 `variant="compact"` | 手写 `redux-footer-*` div |
| 可拖动缩放的编辑器小窗 | `FloatingPanel` 的 `title`、`children`、`footer` | 复制拖拽/缩放逻辑的 fixed div |
| 临时锚定浮层/下拉面板 | `useAnchoredPopover` + `FloatingSurface` | 新的自定义边框/阴影浮层壳（旧实现只作为迁移债） |
| 右键/下拉菜单 | `MenuSurface` + `MenuItem`；右键菜单包在 `ContextMenuPopup` 里 | 新菜单 CSS 壳或原生 `<button role="menuitem">` |
| 菜单附带的浮动子菜单 | 父 `ContextMenuPopup` 内的 `ContextMenuSubmenu` | 第二个 portal、另一套绝对定位浮层 |
| 设置页 | `registerSettingsPage` + `SettingsSection`/`SettingsFields` + `FieldRows`/`FieldRow` + `FooterBar` | 第二个设置窗口、自建标题/导航/滚动壳、手写 group div |
| Inspector 页面 | `registerInspectorPanel` + `InspectorPage` 或 `InspectorPageSplit`；`Section`、`FieldRows`/`FieldRow`、`InspectorEmpty`、`FooterBar` | 自建 pane 标题、滚动区或 footer 行 |
| 折叠区块 | `Disclosure` | 原生 `<details>/<summary>` |

## 设置页

`SettingsWindow` 负责设置窗口、导航栏、搜索框、页面标题、滚动区和页面切换。
注册的设置页只返回内容，不能重复画标题、窗口框架、导航或滚动条。

1. 用 `registerSettingsPage` 注册页面。
2. 按阅读顺序堆叠 `SettingsSection`，传 `title` 和可选 `description`；
   需要 `aria-labelledby` 时传 `headingId`。
3. Schema 驱动行交给 `SettingsFields` / `SettingControl`；自定义表单用
   `FieldRows` 和 `FieldRow`（`label`、`description`、`control`、`reset`、
   `error`）。不要在功能 Less 里重写设置页的两列栅格。
4. 分组动作放在分组末尾的 `FooterBar` 里。只有窄列表列才用
   `variant="compact"`；普通设置组使用默认样式。按钮顺序遵守下面的 Footer
   规范。
5. 只有搜索词、没有自有 DOM 的自定义页可以返回 `null`，仍需注册搜索文本。

```tsx
<SettingsSection title={t("settings.group.backup")} description={t("settings.backup.description")}>
  <FieldRows>
    <FieldRow
      htmlFor="backup-parts"
      label={t("settings.backup.parts")}
      description={t("settings.backup.partsHint")}
      control={<BackupPartsInput id="backup-parts" />}
    />
  </FieldRows>
  <FooterBar>
    <FooterActions>
      <Button variant="outlined" onClick={exportBackup}>
        {t("settings.backup.action")}
      </Button>
      <Button variant="solid" onClick={saveBackup}>
        {t("settings.backup.save")}
      </Button>
    </FooterActions>
  </FooterBar>
</SettingsSection>
```

## Inspector 页面

`InspectorPanel` 负责 pane 框架、状态栏、标题、帮助/展开/关闭按钮和 pane
显隐。注册的面板只负责自己的内容。

1. 用 `registerInspectorPanel` 注册。默认 `"scroll"` 布局会自动套
   `InspectorPage`；`"split"` 用于 `InspectorPageSplit`；只有确实需要自己
   管理滚动区和固定 Footer 时才用 `"custom"`。
2. 单面页面渲染在 `InspectorPage` 内。需要内容滚动时底部保持可见的按钮，就给
   `InspectorPage` 传 `footer`，里面放 `FooterBar`。不要重画
   `.inspector-page`、`.inspector-page-scroll` 或内容 inset。
3. 双面页面用 `InspectorPageSplit` 的 `top`、`bottom`、`topLabel`、
   `bottomLabel`。上面是列表、下面是选中对象属性；42/58 固定分割，不添加
   可拖拽分隔条。
4. 页面内区块用 `Section`/`SectionHeading`，表单用
   `FieldRows`/`FieldRow`，整页或行内空态用 `EmptyState`，pane 级提示用
   `InspectorEmpty`；树和列表用 `TreeFolder`/`ListRow`。紧凑文件夹树统一传
   `TreeFolder variant="list"`，让原语统一拥有几何和视觉状态，不要在功能 CSS
   里覆盖文件夹表面。
5. 内容 gutter 和 FieldRow 几何属于 `inspectorPage.less` 和
   `inspectorDesign.less`。功能样式表可以选 layout，但不能重新声明行内边距、
   间距、最小高度或 margin。

Inspector 页面只是布局和滚动容器，绝不能成为焦点目标。它们不设置
`tabIndex=0`、焦点 scope 标记，也不显示焦点环。路由选择页面时，Inspector
焦点 hook 按 DOM 顺序直接聚焦页面内部第一个真实控件。高密度列表表面——使用
`data-redux-listbox="true"` 的 listbox，或可聚焦的 `role="tree"`——自身就是焦点目标，
因此列表行不会越过前面的 Segmented 或字段，路由也不会直接跳到第一行。列表表面
获得焦点后，由列表自己的方向键/Home/End、Enter/空格行为负责；之后再继续原生表单
Tab 顺序。外层页面壳不能作为中间的 Enter/空格目标；如果功能需要键盘入口，应直接
暴露真实控件或列表表面。

```tsx
<InspectorPage
  footer={
    <FooterBar>
      <FooterActions>
        <Button variant="outlined" onClick={cancel}>
          {t("common.action.cancel")}
        </Button>
        <Button variant="solid" onClick={apply}>
          {t("common.action.apply")}
        </Button>
      </FooterActions>
    </FooterBar>
  }
>
  <Section title={t("editorPanels.trajectory.title")}>
    <FieldRows>
      <FieldRow label={t("enabled")} control={<Input type="checkbox" />} />
    </FieldRows>
  </Section>
</InspectorPage>
```

## 模态框和 Modal Footer

`Modal` 统一负责 `<dialog>`、遮罩、焦点限制、叠加、Escape/遮罩关闭、退出
动画、标题、描述、内容区和 Footer。

- 用 `label`、可选 `description` 和 `children` 组织内容；`headerActions`
  只放帮助、次级关闭等标题行工具，不放主操作。
- 底部按钮交给 `actions`，由 `Modal` 渲染 `ModalFooter`；不要在 `children`
  里再写 footer div。
- `footerLayout="inline"` 只用于很短且必须保持一行的回答按钮；默认
  `"wrap"` 会右对齐并允许长选项换行。
- 取消/确认按钮对用 `ConfirmFooter`；完整确认弹窗直接用 `Confirm`。
- 内容多的编辑器弹窗可以通过 `className` 设置明确宽度，但不能覆盖共享的
  padding、表面、边框、圆角、遮罩或 `.modal-actions` 布局。
- 有保存/放弃守卫的关闭路径用 `Modal.requestClose`；快捷键录制弹窗用
  `KeyboardCaptureModal`，仍共享同一套模态框外壳。

```tsx
<Modal
  open={open}
  onClose={close}
  label={t("dialog.title")}
  description={t("dialog.description")}
  footerLayout="wrap"
  actions={<ConfirmFooter destructive onCancel={close} onConfirm={discard} />}
>
  <InlineAlert>{t("dialog.warning")}</InlineAlert>
</Modal>
```

## Footer 顺序和变体

全应用统一顺序：

1. 取消/返回/次级恢复：`Button variant="outlined"`。
2. 破坏性操作：`Button variant="danger"`，和主操作同时出现时放在主操作前。
3. 主操作：`Button variant="solid"`，永远最后一个。

面板、设置和 Inspector 的底部操作使用 `FooterBar` + `FooterActions`。
`FooterBar variant="compact"` 用于窄列：主操作作为 `FooterBar` 的直接子元素
占第一行并填满宽度，次要和破坏性按钮放在第二行的 `FooterActions` 组内。
不要把主操作放进标题行。

`FloatingPanel` 自带 `.redux-floating-panel-footer` 条带；把 `FooterActions`
组或按钮传给它的 `footer` 即可，不要在面板内再套一层 `FooterBar`。

## 浮动面板与锚定浮层

按生命周期选择：

- `Modal`：阻塞式决策/表单，负责模态语义和背景 inert。
- `FloatingPanel`：可长期停留、可拖动缩放的紧凑编辑器小窗，负责标题栏、拖拽
  规则、视口夹取、缩放手柄、header/body/footer 结构，以及按
  `--titlebar-height` 避开顶栏。调用方只负责内容和保存 `onPositionChange` 返回
  的位置。
- `FloatingSurface`：临时的锚定 popover、下拉面板或确认浮层。配合
  `useAnchoredPopover`（或在 `ContextMenuPopup` 内）使用，让定位、外部关闭、
  Escape、焦点归还和锚点跟踪只有一套实现。
- `Popconfirm`：轻量锚定确认；它有意不创建模态框。

`FloatingSurface` 的 variant 是 `panel`（默认内边距）、`menu`（纵向菜单内边距，
里面放 `MenuSurface`）、`confirm`（300px 确认浮层）。它拥有 popover 的表面、
边框、圆角、阴影、定位和进入/退出状态；不要新建一套复制
`--popover-*` 的 fixed 浮层壳。已有功能自定义 popover 属于迁移债，不要复制到
新代码。

Portal 锚定浮层时使用 `readFloatingHost() ?? document.body` 或既有 overlay host。定位/关闭交给 `useAnchoredPopover`，不要为每个浮层装自己的 scroll 或
resize listener；共享的 `floatingAnchor.ts` 循环负责测量。

## 菜单和浮动子菜单

`MenuSurface` 负责 `role="menu"` 表面，`MenuItem` 负责行结构（图标、文字、
detail、check、快捷键、chevron、danger、disabled）。右键菜单使用
`ContextMenuPopup` 和 `createContextMenuState` 创建的 store；popup 负责原生
top-layer、视口夹取、焦点归还、type-ahead 和滚轮隔离。

子菜单是通过 `ContextMenuSubmenu` 渲染在父 `ContextMenuPopup` 的 popover 内的
兄弟菜单。触发项用 `<MenuItem expandable expanded={open} ... />`。子菜单负责
选侧、可用空间夹取、滚动隔离、焦点归还和可选 preview 卡片。功能子菜单不能
再建第二个 portal、绝对定位 CSS 或原生 `role="menu"` 元素。

```tsx
<ContextMenuPopup
  store={store}
  label={t("menu.label")}
  submenu={
    submenuOpen ? (
      <ContextMenuSubmenu label={t("menu.more")} onClose={() => setSubmenuOpen(false)}>
        <MenuItem label={t("menu.option")} onClick={runOption} />
      </ContextMenuSubmenu>
    ) : undefined
  }
>
  {(snapshot, close) => (
    <MenuItem
      label={t("menu.more")}
      expandable
      expanded={submenuOpen}
      onPointerEnter={() => setSubmenuOpen(true)}
      onClick={() => setSubmenuOpen(true)}
    />
  )}
</ContextMenuPopup>
```

标题栏的应用菜单栏 `MenuBar` 仍保留自己的子菜单布局；新功能菜单必须用上面的
context-menu 原语，不能复制 menubar 的局部选择器。

## 扩展设计系统

确实需要新视觉模式时：

1. 在 `src/design/components/**` 或 `src/design/patterns/**` 新增或扩展原语；
   样式尽量和组件放在一起，顶层原语在 `src/design/styles/index.less` 中导入。
2. 用语义化 props（`variant`、`layout`、`placement`、`footer`），不要绑定
   业务 class 或业务 `data-*`。
3. 使用 `src/design/styles/tokens.less` 和 `src/design/design.less` 的 token；
   遵守三种 edge role 和统一 z-index 阶梯。
4. 在 `src/test/ui/design/` 补聚焦测试；如果公共 API 变了，同步更新本文档和
   `src/design/README.md`。
5. 运行 `npm run check:style`、`npm run check:types`、聚焦测试，再运行
   `npm run verify`；布局/样式改动还要运行 `npm run build:web` 并在浏览器查看。
