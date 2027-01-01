# Frontend UI contract

This is the mandatory UI contract for every agent and maintainer changing `src/frontend/**` or `src/design/**`. It defines which shared primitive owns each surface and how settings, Inspector, modals, footers, floating panels, anchored popovers, and floating submenus are composed. The Chinese companion is [frontend-ui-contract-zh.md](frontend-ui-contract-zh.md).

If an existing primitive cannot express a new pattern, extend that primitive and add a test that demonstrates the new case. Do not create a feature-local copy of a modal, footer, floating surface, menu, or page shell.

## Non-negotiable rules

- Reuse a shared primitive before writing a new one. If the primitive lacks a case, add a named prop or variant to the design system first.
- Feature TSX must not contain a raw `<button>`, `<dialog>`, or `<details>/<summary>` pair. Use `Button` / `IconButton`, `Modal`, and `Disclosure` respectively.
- Feature TSX must not hand-write the layout classes owned by shared primitives: `redux-footer-bar`, `redux-footer-bar-compact`, `redux-footer-actions`, `modal-actions`, `redux-floating-panel`, or `redux-setting-group`. `FooterBar`, `FooterActions`, `ModalFooter`, `FloatingPanel`, and `SettingsSection` own those class names.
- Every value that stands in for an unset or missing field uses ASCII parentheses around the localized fallback text, formatted with `fallbackLabel` from `src/design/patterns/fallbackLabel.ts`: `(Not selected)`, `(No image selected)`, `(Unspecified)`. Keep the catalog string plain, never use full-width brackets, and do not wrap generated default names or empty-state sentences.
- A resource card whose adjacent visible label already names the picked value must not repeat that label as a visible tooltip. Keep `aria-label` for the accessible name and set `tooltip={false}` on the `IconButton`; the large metadata image button likewise keeps `aria-label` without `data-tip-title`.
- Wheel gestures belong to the surface under the pointer. Native scroll containers, settings panes, Inspector panes, the sidebar, and the toolbar consume their own wheel input; timeline wheel shortcuts run only inside the stage when no camera/sampling overlay, form control, or nested scroll container owns the event. Never add a bare document-level wheel listener that steals scrolling from chrome.
- Button press feedback follows the stable shared interaction model: the button face stays in place, `:active` uses the shared `--design-fill-pressed` surface, and release returns to hover/rest through the short colour transition. Do not add button-body scale, lift, ripple, or feature-local press transforms. One-shot icon hover motion may animate the glyph, but it must finish at the rest pose and never change button layout.
- Use the design tokens for colour, typography, spacing, radii, edges, and z-index. Resolve cascade conflicts with ownership, component variants, or a more specific owning selector; never use `!important`.
- A feature sheet may style its own content, but it must not repaint the shared surface or restate field-row geometry. The Inspector owns field-row geometry (`--field-row-*`); settings owns its field column through the settings window.
- New user-visible strings go through `src/i18n/` with English and Chinese keys.
- Every new shared pattern needs a component test or source contract test, and the design README or this contract must be updated when its public API changes.
- Bottom-docked surfaces read their vertical spacing from `--design-floating-gap` (surface-to-next-region gap) and `--design-footer-inset` (footer-to-outer-edge inset). Feature sheets do not copy or redefine those gaps.
- `Segmented` marks every selected option with the shared short accent line on the capsule's lower edge. Its selected option is the first keyboard target, and the primitive owns the visible focus ring; do not recreate either treatment in a feature sheet.
- `DropdownChevron` is the one arrow glyph for dropdown controls, and `DropdownTrigger` owns the compact arrow-only hit box for custom dropdowns. A feature may position the trigger inside its field, but it must not choose another arrow size, draw a second chevron, or redefine the trigger dimensions.

`npm run check:style` enforces the raw-button, raw-dialog, raw-details, and raw-pattern-class rules above. Passing the gate is the minimum, not a reason to keep a local visual workaround.

## Choose the right surface

| You need to build | Use | Do not use |
| --- | --- | --- |
| A modal decision or form | `Modal` with `label`, `description`, `children`, and `actions` | A raw `<dialog>`, custom scrim, or a footer div inside `children` |
| A cancel/confirm answer pair | `ConfirmFooter` (or `Confirm` for a whole confirmation) | Duplicating the two button variants in every dialog |
| A footer in a panel, settings group, or Inspector page | `FooterBar` with `FooterActions`; `variant="compact"` in narrow list columns | Hand-written `redux-footer-*` divs |
| A draggable, resizable editor panel | `FloatingPanel` with `title`, `children`, `footer` | A fixed-position `div` with copied drag/resize code |
| A transient anchored popover/panel | `useAnchoredPopover` + `FloatingSurface` | A new fixed shell with custom border/shadow, unless it is an existing legacy surface being migrated |
| A context/dropdown menu | `MenuSurface` + `MenuItem`, inside `ContextMenuPopup` for context menus | A new menu CSS shell or raw `<button role="menuitem">` |
| A submenu attached to a menu | `ContextMenuSubmenu` inside the parent `ContextMenuPopup` | A second portal or a separately positioned floating menu |
| A settings page | `registerSettingsPage` + `SettingsSection` / `SettingsFields` + `FieldRows` / `FieldRow` + `FooterBar` | A second settings dialog, own title/nav/scroll shell, or custom group div |
| An Inspector page | `registerInspectorPanel` + `InspectorPage` or `InspectorPageSplit`; `Section`, `FieldRows` / `FieldRow`, `InspectorEmpty`, `FooterBar` | A custom pane header, scroll region, or footer row |
| A collapsible section | `Disclosure` | Raw `<details>/<summary>` |

## Settings pages

`SettingsWindow` owns the settings window, navigation rail, search field, page title, scroll region, and panel switching. A registered settings page returns only its content; it must not render a second title, window frame, navigation, or scrollbar.

1. Register the page with `registerSettingsPage`.
2. Stack `SettingsSection` components in reading order. Pass `title` and optional `description`; use `headingId` when another element needs `aria-labelledby`.
3. Put schema-driven rows through `SettingsFields` / `SettingControl`, or compose custom forms with `FieldRows` and `FieldRow` (`label`, `description`, `control`, `reset`, `error`). Do not recreate the two-column settings grid in feature Less.
4. Put group actions in `FooterBar` at the end of the section. Use `variant="compact"` only for a narrow list column; a normal settings group uses the default strip. Buttons follow the footer order below.
5. A custom page that owns only a schema page may return `null`; it still registers its search text and keywords.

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

## Inspector pages

`InspectorPanel` owns the pane frame, status bar, title, help/expand/close actions, and pane visibility. A registered pane owns only its body.

1. Register with `registerInspectorPanel`. The default layout is `"scroll"` and is wrapped in `InspectorPage` for you. Use `layout: "split"` for a `InspectorPageSplit`, and `layout: "custom"` only when the pane genuinely owns its scroll/pinned-footer structure.
2. Single-face pages render inside `InspectorPage`. If the page has actions that must stay visible while its body scrolls, pass `footer` to `InspectorPage` and put a `FooterBar` inside it. Do not rebuild `.inspector-page`, `.inspector-page-scroll`, or the content inset.
3. Split pages use `InspectorPageSplit` with `top`, `bottom`, `topLabel`, and `bottomLabel`. The upper face is the list, the lower face is the selected object's properties. The 42/58 split is fixed; do not add a draggable seam.
4. Compose sections with `Section` / `SectionHeading`, controls with `FieldRows` / `FieldRow`, full or inline empty states with `EmptyState`, and pane-level hints with `InspectorEmpty`. Use `TreeFolder` / `ListRow` for trees and lists instead of local row shells; compact folder trees use `TreeFolder variant="list"` so the primitive owns their shared geometry and visual states instead of feature CSS.
5. The Inspector gutter and field-row geometry belong to `inspectorPage.less` and `inspectorDesign.less`. A feature sheet may choose a layout prop but must not redeclare row padding, gap, min-height, or margin.

Inspector pages are layout and scrolling containers, never focus targets. They do not receive `tabIndex=0`, a focus-scope marker, or a focus ring. When a route selects a page, the Inspector field-focus hook focuses the first real inner control in DOM order. Dense list surfaces—`data-redux-listbox="true"` listboxes or focusable `role="tree"` trees—are themselves targets, so their rows do not outrank a preceding Segmented control or field and route entry never jumps directly to a row. After a list surface receives focus, its own Arrow/Home/End and Enter/Space behavior remains in charge; native form Tab order continues from there. The outer page shell must not be used as an intermediate Enter/Space target; if a feature needs a keyboard entry point, expose the actual control or list surface.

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

## Modals and modal footers

`Modal` owns the `<dialog>`, scrim, focus containment, stacking, Escape/scrim dismissal, exit timing, heading, description, content wrapper, and footer.

- Pass `label`, optional `description`, and `children`; use `headerActions` only for title-row utilities such as help or a secondary close action.
- Pass the footer buttons through `actions`. `Modal` renders them in `ModalFooter`; do not add a second footer div inside `children`.
- `footerLayout="inline"` is only for a short fixed set of answers that must stay on one row. The default `"wrap"` layout keeps answers end-aligned and wraps long choices.
- Use `ConfirmFooter` for cancel/confirm pairs. `Confirm` is the complete confirmation dialog built on the same modal primitive.
- Feature CSS may set a deliberate dialog width (`className`) for a content-heavy editor, but must not override the shared padding, surface, border, radius, scrim, or `.modal-actions` layout.
- `Modal.requestClose` owns guarded save/discard paths. `KeyboardCaptureModal` is the recording-only variant and keeps the same modal chrome.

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

## Footer order and variants

One order is used everywhere:

1. Cancel / back / secondary recovery: `Button variant="outlined"`.
2. A destructive answer: `Button variant="danger"` (or `ConfirmFooter` `destructive`), before the primary when both are present.
3. The primary action: `Button variant="solid"`, last.

Use `FooterBar` with `FooterActions` for panel, settings, and Inspector action rows. `FooterBar variant="compact"` is the narrow-column arrangement: the primary is a direct child of `FooterBar` and fills the first row; the secondary and destructive answers live in one `FooterActions` group on the second row. Never place the primary in a heading row.

`FloatingPanel` owns its own `.redux-floating-panel-footer` strip; pass a `FooterActions` group or buttons through its `footer` prop. Do not wrap that footer in another `FooterBar` inside the panel.

## Floating panels and anchored surfaces

Choose by lifetime:

- `Modal`: blocking decision or form; owns modality and background inertness.
- `FloatingPanel`: a compact editor window that can stay open and be dragged or resized. It owns the title bar, drag contract, viewport clamp, resize handle, header/body/footer anatomy, and `--titlebar-height` safe top. The caller owns content and persists the position reported by `onPositionChange`.
- `FloatingSurface`: a transient anchored popover, dropdown panel, or confirmation shell. Use it with `useAnchoredPopover` (or inside `ContextMenuPopup`) so placement, dismissal, Escape, focus return, and anchor tracking stay in one implementation.
- `Popconfirm`: an anchored lightweight confirmation; it deliberately does not create a modal.

`FloatingSurface` variants are `panel` (default body inset), `menu` (vertical row padding; put `MenuSurface` inside), and `confirm` (the 300px confirmation shell). It owns the popover surface, border, radius, shadow, placement, and entrance/exit state. Do not write a new fixed popover shell with copied `--popover-*` declarations. Existing legacy feature popovers are migration debt; do not copy them into new code.

Use `readFloatingHost() ?? document.body` (or the existing overlay host) when portalling an anchored surface. Placement and dismissal belong to `useAnchoredPopover`; do not add per-surface scroll or resize listeners—the shared `floatingAnchor.ts` loop measures open surfaces.

## Menus and floating submenus

`MenuSurface` owns the `role="menu"` surface and `MenuItem` owns the row anatomy (icon, label, detail, check, shortcut, chevron, danger, disabled). Context menus use `ContextMenuPopup` with a store created by `createContextMenuState`; the popup owns the native top-layer popover, viewport clamping, focus return, type-ahead, and wheel containment.

A submenu is a sibling menu rendered inside the parent `ContextMenuPopup`'s popover via `ContextMenuSubmenu`. Mark its trigger with `<MenuItem expandable expanded={open} ... />`. The submenu owns side selection, available-space clamping, scroll containment, focus restore, and the optional preview card. Do not create a second portal, absolute-position CSS, or a raw `role="menu"` element for a feature submenu.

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

The title-bar application menubar keeps its own submenu layout in `MenuBar`; new feature menus must use the context-menu primitives above, not copy the menubar's local selectors.

## Extending the system

When a genuinely new visual pattern is needed:

1. Add or extend the primitive under `src/design/components/**` or `src/design/patterns/**`; keep its stylesheet beside it and import it from `src/design/styles/index.less` when it is a top-level primitive.
2. Use semantic props (`variant`, `layout`, `placement`, `footer`) rather than a feature-specific class name or business `data-*` hook.
3. Use tokens from `src/design/styles/tokens.less` and `src/design/design.less`; follow the three edge roles and the z-index ladder.
4. Add a focused test under `src/test/ui/design/` and update this contract and `src/design/README.md` if the public API changed.
5. Run `npm run check:style`, `npm run check:types`, the focused tests, then `npm run verify`; run `npm run build:web` for layout or styling changes.
