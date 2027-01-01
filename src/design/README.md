# Design system

`src/design/` contains shared visual and interaction primitives: tokens, buttons, inputs, selects, sliders, modal surfaces, labelled field rows, menus, rail navigation, anchored popovers, toasts, keyboard hints, tooltips, and the PNG icon catalog. Styles enter through `src/design/styles/index.less` and the feature style manifests. The design system owns visual rules; product layout and product text stay in `src/frontend/`.

Before composing a settings page, Inspector page, modal, footer, floating panel, anchored surface, or menu, follow the mandatory [frontend UI contract](../../docs/frontend-ui-contract.md) (中文：[前端界面规范](../../docs/frontend-ui-contract-zh.md)). The sections below describe the primitives that back that contract.

## Tokens and styles

- `src/design/styles/tokens.less` owns colours, font families, spacing, surface radii, line heights, and type roles.
- `src/design/styles/tokens.less` also owns the ordered `--z-*` paint ladder. A floating surface names its rung; only children inside one component's own stacking context may use a local integer in -1…9. The style gate rejects any other raw z-index value, undefined `--z-*` names, and inline `zIndex` styles.
- `scripts/checkStyleRules.mjs` rejects raw colours, raw font families, raw surface radii, common raw spacing steps, and raw CSS font sizes. The colour picker's hue model and the colour field's computed contrast ink are the documented raw-colour exceptions.
- Every app sheet names one of three edge roles: `--edge-control` for an interactive control's edge, `--edge-divider` for a structural line between regions or rows, and `--edge-emphasis` for a floating surface, alert, or selected state. The legacy hairline names stay in the token sheet and theme packages; `check:style` rejects them under `src/design/` and `src/frontend/`.
- Use a token for every surface, border, focus ring, warning state, and text role. A component may keep a local layout value when no token owns it.
- Maintain dark and light appearances only.
- A theme package may choose layout, surface, and motion presets from the closed `chrome` vocabulary; it cannot supply CSS or free-form values. The preset styles are authored in `src/frontend/app/themeChrome.less`; placement slots that move the rail, toolbar, or transport are owned by `Workbench`, `Sidebar`, and `TransportHost`. Declarative theme UI uses the host primitives rendered by `frontend/platform/themeUi.tsx`; a package tree cannot supply classes, styles, tags, or handlers.
- Resolve cascade conflicts with the owning selector, source order, or a more specific component selector. The style gate rejects `!important`.

## Typography

Pick the role by what the text does, not by how large it looks.

| Role             | Size | Used for                                               |
| ---------------- | ---- | ------------------------------------------------------ |
| `--type-micro`   | 11   | Keycaps, counts, axis ticks, chrome eyebrows.          |
| `--type-caption` | 13   | Hints, metadata, descriptions, code, status lines.     |
| `--type-label`   | 13   | Control and field labels, menu rows, dense list names. |
| `--type-body`    | 14   | Default copy, inputs, primary list rows.               |
| `--type-heading` | 16   | Section heading inside a surface.                      |
| `--type-title`   | 20   | Panel, dialog, and welcome-section title.              |
| `--type-hero`    | 28   | Settings page title.                                   |
| `--type-display` | 34   | Startup splash.                                        |

`--type-caption` and `--type-label` share one size; colour and weight separate them. `--line-body` (1.5) and `--line-label` (1.25) are the shared line heights; a fixed-height control may keep its own. Text glyphs standing in for icons use `--glyph-size-sm` (20) or `--glyph-size-lg` (40), not a type role.

Canvas surfaces resolve the same roles through `canvasFont(role)` and `canvasTypePx(role)` in `src/frontend/screens/editor/canvas/text.ts`. Chart text that scales with the preview, and text that shrinks to fit a narrow column, stays a drawing parameter instead of a role.

## Fields and navigation

- `FieldRow` is the one label/description/control/reset row. Settings, script parameters, inspector forms, and prompt fields use its `inline` or `split` layout instead of rebuilding the grid. A function `control` receives the control id and the generated description id.
- `Slider` and `SliderField` draw the filled readout bar; `LineSlider` is the rail with a full-height position rule as its thumb, using `--playing-indicator` for the rule and keeping the native range as the pointer, keyboard, and accessibility surface. Use it for spatial markers such as the transport vertical stretch rail instead of building a circular thumb.
- `FieldRows` owns the vertical rhythm of consecutive field rows. Pass `gap="none" | "compact" | "normal" | "roomy"` and optionally `divided`; a row inside the container carries no block margin, so a surface never re-derives spacing or patches it per screen.
- `fallbackLabel` (`patterns/fallbackLabel.ts`) formats an unset or missing field value with the shared ASCII parentheses: `(未选择)` / `(Not selected)`. Localized catalogs stay plain; generated default names and empty-state sentences are not fallback values.
- `Segmented` marks every selected option with the shared short accent line on the capsule's lower edge. The selected option keeps only its ink, is the first keyboard target, and receives the shared focus ring; do not add feature-local selected or focus styles.
- `FieldRow` exposes its row geometry through `--field-row-*` variables. The inspector sets one default for every pane in `inspectorDesign.less`; a pane may choose a layout but must not redeclare the padding, gap, min-height, or margin. `check:style` rejects a feature-sheet declaration.
- `SchemaControl` dispatches the shared value kinds: text, number, range, toggle, select, and colour. `CheckboxChip` is the compact labelled checkbox for one on/off companion permission. `Textarea` owns the multiline field surface; do not open-code `redux-input redux-field-textarea`.
- `BeatField` draws a beat as its three stored parts and takes the box rules through `rules`; the chart's rules live in `core/global/chart/timing/beatParts.ts` and are wired by `frontend/screens/editor/inspector/beat/BeatField.tsx`. A product surface imports the wired field, not the primitive.
- `Input` accepts `stepper` for a centered numeric field with two step buttons on each edge. The increment appears on hover; right-click opens the shared design control popup, and the owner decides where a committed increment is persisted.
- `DropdownChevron` owns the shared 14px dropdown arrow and its expanded rotation. Custom dropdowns use `DropdownTrigger` for the compact design-owned hit box; feature sheets may position that trigger inside their field, but they do not size or redraw its arrow.
- `EasingField` treats its first box as the one keyboard entry point: it accepts an easing id or a normalized name query such as `linear`, `out expo`, `expo out`, or `outexpo`; `i`, `o`, and `io` abbreviate the direction, family names match by prefix, and ties use the earliest chart id. A single direction or family query updates only that component and preserves the other one when the pair exists. The derived direction and family selects remain pointer controls and stay out of sequential Tab order.
- A numeric `Input` selects its whole value when a press releases where it landed. A press that travels is a range selection and keeps the selection it drew, and a `Shift`-click extends instead of replacing; the rule lives in `input/selectGesture.ts` and `input/useSelectAllOnClick.ts`. A text `Input` that holds one value instead of prose declares `holdsValue` to receive the same gesture.
- `Input` and `FieldRow` map `tipDescription` to `data-tip-desc` for content-only guidance; `title` maps to the short `data-tip-title` label.
- `SearchField` owns the search shell, the leading glyph, the clear action, and the native search-cancel suppression.
- `Disclosure` owns the native `<details>/<summary>` pattern; features supply the summary content and an `onOpenChange` callback.
- `MenuSurface` / `MenuItem` own menu row anatomy; `RailNavItem` owns the right-hand navigation row. Feature menus and rails supply actions only. A menu row fills the popup edge to edge — the inset lives in the row's own padding, never in the surface — so its hover and focus fill reach both borders, exactly like a select option.
- `ContextMenuPopup` + `ContextMenuSubmenu` own the top-layer context menu and its floating submenu (side selection, viewport clamping, focus return, scroll containment, optional preview). Feature menus supply actions and use `MenuItem expandable`; they do not create a second portal or local submenu shell.
- `useAnchoredPopover` owns placement, outside dismissal, Escape, focus return, and frame-tracked anchor following for pickers and floating panels. Its `align: "start" | "center" | "end"` field defines the horizontal baseline: `end` puts the measured panel's right edge on the anchor's right edge. Menus that share the context-menu popup accept the same field on their anchor snapshot instead of a caller-computed left offset.
- `FloatingPanel` owns the shared draggable title bar, anchored lower-right resize, viewport clamping, and header/body/footer anatomy for compact floating editor panels. Its resize contract freezes at the anchored viewport edge instead of moving the opposite edge; it reads `--titlebar-height` by default so every draggable surface stays below the host status bar. Feature surfaces supply content and persist the position reported by `onPositionChange`.
- `floatingAnchor.ts` is the one measurement loop for open floating surfaces. A control, menu, or picker registers the elements it depends on; the loop reports a changed box once per frame and `null` when the element leaves the document. Do not add a per-surface scroll listener, resize observer, or presence poll.
- A floating surface acquires `useHoldFloatingSurface` while it is open. `floatingSurface.ts` publishes that activity for chrome that opts into it; the document drawer deliberately follows only pointer dwells, so leaving it collapses the list even when one of its pickers is still open.
- `TreeFolder` owns the folder header, reorder grip slot, disclosure, icon, name slot, count, hover actions, drop-target states, grid-row fold animation, and the inset keyboard ring on its disclosure. The asset tree and judge-line tree pass data and row content only; compact trees use the shared `variant="list"` arrangement (which also owns its icon size and row geometry) instead of feature CSS overrides.
- `ListRow` owns hover, selected, current, dragging, and focus feedback for list, tree, and picker rows; `useListbox` adds roving focus, arrow/Home/End movement, and `aria-activedescendant` to a single-select listbox.
- `InlineAlert` is the one inline error/warning/note surface; `Section` and `SectionHeading` own the titled-section rhythm and divider; `Card` owns the shared card border, radius, fill, and padding.
- `SettingsSection` owns the settings-group shell, compact heading, optional description, and `aria-labelledby` wiring. Settings pages compose it instead of hand-writing `redux-setting-group`; rows still come from `FieldRows` / `FieldRow` and schema-driven pages from `SettingsFields` / `SettingControl`.
- `FooterBar` and `FooterActions` own the panel, settings, and Inspector action strip. Use `variant="compact"` for narrow list columns; the primary is a direct child and fills the first row while secondary and destructive actions share the `FooterActions` row. Never copy the `redux-footer-*` class names into feature TSX.
- Bottom-docked surfaces use the design spacing tokens instead of local gutter math: `--design-floating-gap` separates a floating dock or page content from the next region, and `--design-footer-inset` is the trailing inset from a footer or floating-panel footer to its outer surface edge.
- `ModalFooter` owns the modal action row and its `wrap` / `inline` layouts; `Modal.actions` and `Modal.footerLayout` are the public entry points. `ConfirmFooter` owns the shared cancel/confirm pair and is reused by `Confirm` and the imperative prompts. Feature sheets must not restyle `.modal-actions`.
- `FloatingSurface` owns the anchored popover chrome (`panel`, `menu`, `confirm` variants, popover surface/border/shadow/radius, entrance/exit state). Pair it with `useAnchoredPopover` or `ContextMenuPopup`; `FloatingPanel` remains the separate draggable/resizable editor window.
- `InspectorPage` accepts a `footer` slot for pinned actions below its scroll region (use `FooterBar` inside it). `InspectorPageSplit` remains the fixed list/properties split; ordinary panes are already wrapped in `InspectorPage` by `InspectorPanel`.
- `InspectorPage` and `InspectorPageSplit` own layout, scrolling, and content insets only; their page shells are never keyboard focus targets. Route focus enters the first real control in DOM order. `data-redux-listbox="true"` listboxes and `role="tree"` surfaces are targets themselves, so their rows never outrank a preceding Segmented control or field. `useListbox` owns the list surface's Arrow/Home/End and Enter/Space behavior plus its shared focus ring.
- `Disclosure` owns native `<details>/<summary>` anatomy and open-state callbacks; feature TSX uses it instead of raw details.
- `EmptyState` has a `full` and an `inline` variant. A blank workspace uses the full surface; an empty folder, search result, or picker uses the inline one. Full states may also provide an action row for the next recovery step. Center full states in the available content area and use a restrained icon. Let the title name the state and the description explain the next step or what will appear, without repeating the title. Inline states stay compact. An optional illustration replaces the full variant's icon.

## Toasts

There is one notice host, mounted as a document-level peer of the app shell so modal scrims cannot blur or disable it. `showToast` handles ordinary notices; `showStickyToast` returns a handle for long tasks, Mod notices, and progress rows. A notice may carry `source`, `step`, and `actions`, and its producer can release state through `onDismiss`.

`showToast` accepts an object when a notice needs a compact still or muted clip:

```ts
showToast({ message, media: { kind: "image", src, alt } });
showToast({ message, media: { kind: "video", src, label } });
```

The media column is fixed at 56×36 CSS pixels; clips loop, stay muted, and use no native controls. A failed source leaves an empty placeholder so rows keep their height.

## Images

`AsyncImage` owns the shared decode handshake: the skeleton while a source loads, the fallback when it is missing or fails, and the loaded class. Callers keep the sized surface around it.

`redux-image-skeleton` shimmers while a decode is pending. An empty image slot that is not loading uses `redux-image-skeleton is-plain`, which keeps the same footprint without the loading animation.

## Media

`VideoPlayer` and `AudioPlayer` share one transport through `useClipTransport` in `components/media/useClipTransport.ts`: the hook owns the clip range, loop and end state, rail pointer capture, and keyboard stepping. The play button, seek rail, and time readout live in `components/media/mediaTransport.less` with the `mediaTime` helpers. Each player owns its native element and surface-specific controls. `VideoPlayer` is deliberately silent; `AudioPlayer` is audible and previews an asset. Neither renders native media controls.

## Progress

`Progress` is the one bar for chart loading, long tasks, and update downloads. `value` and `max` draw a determinate fill; omitting `value` draws the indeterminate animation. Callers supply the accessible label and may supply a visible `valueText`.

## Tooltips

`TooltipHost` installs one document-level capture layer and reads `data-tip-title` / `data-tip-desc` / `data-tip-video` / `data-tip-key` from the hovered control. It allows tips inside the topmost open dialog and refuses anchors outside it. Canvas surfaces publish a label under the pointer through `setTransientTooltip` instead of setting a native `title` attribute.

A tooltip title is a short label with no trailing punctuation. Content is optional: omit it when the title already says everything, never repeat the title, and keep one short line (at most 35 Chinese characters or roughly 20 English words). A visible label that is already clear gets no tooltip; an ambiguous text label may use `data-tip-desc` alone. Every icon-only control carries a title, except sidebar rail items, which reveal their labels instead, and resource-card pickers whose adjacent visible label names the field (keep `aria-label` and set `tooltip={false}`). Keep requirements, consequences, and input formats visible as field descriptions or validation messages, and associate them with their controls. Tooltip-only details must also be reachable from keyboard focus; tooltips do not replace visible instructions or accessible names.

An engaged trigger does not show a tip. `aria-expanded="true"` or a live `aria-controls` target suppresses it, and a tip already on screen is dismissed when its anchor expands. This keeps a tip from covering the panel the control just opened.

Tips inside a dialog stay in the browser top layer above the modal stack. The modal stack broadcasts `MODAL_STACK_EVENT`, so a layer change dismisses the tip that belonged to the previous surface; anchors inside an inert subtree cannot publish a tip at all.

## Accessibility

- A meaningful canvas carries `aria-label` (with `role="region"` when it is an editing surface or `role="img"` when it is a preview); a rendering-only canvas carries `aria-hidden="true"`.
- An action with a registered binding exposes `aria-keyshortcuts` in the ARIA grammar (`Control+Shift+S`, `Space`), not the visible chip spelling.
- The home page, workspace, and global workspace are `main` landmarks; the inspector is a named complementary landmark.
- Pointer-only drag handles may stay out of sequential tab order, but still need an accessible name and a keyboard path elsewhere on the same surface.

## Buttons and action rows

`Button` variants are semantic, not decorative:

- `solid` is the single primary action on a surface and comes last in its row.
- `outlined` is a standalone secondary, cancel, back, or recovery action with a visible resting border.
- `danger` marks a destructive answer before the pointer arrives.
- `ghost` is for dense toolbar and row actions; it is borderless at rest by design. A standalone action in page content must not use the bare default.
- `plain` is a transparent reset for menu, list, card, and window-chrome rows that paint their own hover surface. It is not a footer link or a page action.
- `link` is the true text action: accent ink, no surface, and an underline on hover/focus. Use it for release links and inline help.
- `size="sm" | "md"`, `density="compact"`, `block`, and `iconText` own the common height, padding, width, and icon-gap overrides. A page should not restyle a button to fit a card or toolbar cell when one of these presets already says it.
- `SplitAction` joins a primary button to a chevron menu trigger that shares its frame. It accepts the `outlined` and `solid` button variants plus the `sm` and `md` sizes; the caller owns the anchored popup and option behavior, while the action half stays independently clickable.
- `IconButton` owns icon-only controls; `compact` is the in-field 18px box, and the string sizes are `small` 24, `md` 32, and `caption` 46 (window chrome).
- Product code renders actions through `Button` or `IconButton`. `check:style` rejects a raw `<button>` under `src/frontend/`; a new control belongs in the design system first.
- A page or section primary action belongs in the section footer or a list toolbar, never in the heading row. Destructive actions use `danger` and ask for confirmation unless the same surface offers a reliable undo.

Every design button shares one box: a centred label at weight 500 (`size="lg"` uses 600), one icon gap, and one disabled answer. A disabled control keeps `--foreground-muted` ink; a solid variant uses `--surface-muted`, outlined and danger drop to a transparent surface, and no variant fades the whole control. `outlined` and form fields share `--edge-control` at rest and `--input-border-hover` on hover, so accent is never a hover colour. A toggled or selected control uses `--design-fill-selected` under `--active-accent` ink; `solid` remains the only full-accent surface on a screen.

Press feedback follows the stable shared interaction model: the button face stays in place, `:active` uses the shared `--design-fill-pressed` surface, and release returns to hover/rest through the short colour transition. Do not add a scale, lift, ripple, or a feature-local press transform. Icon controls may play a one-shot hover motion that ends at the icon's rest pose; that animation belongs to the shared primitive and must not move the button layout.

## Prompts

- `requestSelect` asks a "which one" question: the `ChoiceList` is the content control, choosing an item is the answer, and the footer only offers Cancel.
- `requestChoice` asks a short decision: the answer buttons live in the footer, and the content explains the consequence.
- Do not mix the two placements inside one prompt; the answer location is part of the prompt contract.

Action rows live at the bottom of their surface. Modal footers are rendered by `Modal.actions` through `ModalFooter`; panel, settings, and Inspector footers use `FooterBar` with `FooterActions`. Both align to the end. The order is cancel/back (`outlined`), then destructive (`danger`), then the primary (`solid`) last. Do not place a page or dialog primary in its heading.

Narrow list columns use `FooterBar variant="compact"`: the primary action (`solid`, `block`) fills the first row, and the secondary and destructive actions share the second row as equal grid columns; a single remaining action fills that row. The variant also owns the tighter footer label size and inline inset; the base strip keeps its top border and padding. Button labels stay on one line and ellipsize; keep the tooltip that carries the full label. `FloatingPanel` owns its own footer strip; pass `FooterActions` or buttons through its `footer` prop.

## Modal capture

`Modal` owns ordinary dialog chrome and focus containment. Dialogs portal into the app-root host registered by the entry point, so a dialog opened from another dialog is a peer of that window rather than a child of its stacking context. `KeyboardCaptureModal` is the recording variant: it keeps the dialog, scrim, and stacking from `Modal`, but focuses a capture body and keeps Escape available as a bindable key.

`Modal.actions` renders through `ModalFooter`; `footerLayout="wrap"` is the default and `"inline"` is only for short fixed answer rows. Use `ConfirmFooter` for the shared cancel/confirm pair. Feature dialogs must not restyle `.modal-actions` or render a second action row inside `children`.

`Modal.requestClose` hands the close paths to the surface: the header button, Escape, and a native window close ask the callback instead of closing, and scrim dismissal is disabled. The surface shows its own prompt, saves or discards, and hides itself; the dialog then runs its normal exit animation.

`Modal` opens with one shared motion: the dialog fades and scales from its trigger origin while the body and footer lift in behind the heading; closing follows the exit token. `StepTransition` does the same for a wizard's body: a step change slides and fades the new content in from the side that matches the navigation direction and tweens the frame height, so `WizardNav` steps in first-run setup and post-update highlights move instead of snapping. Both read the design motion tokens, so the theme's motion preset and `prefers-reduced-motion` settle them instantly. Feature dialogs reach both through `Modal` and `StepTransition`; they do not add local modal animations.

## Icons

- `src/design/components/icon/iconAssets.ts` is the published name catalog. An icon resolves from that catalog; a contributed action with an unknown name draws the fallback `help` glyph. A theme supplies PNG alpha masks only, so there is no SVG fallback.
- Choose one icon family and one weight per surface; the catalog follows Lucide-compatible 24×24 outline geometry (ISC License), and window caption glyphs follow Microsoft Fluent UI System Icons (MIT License). Both licences sit under `scripts/icon-sources/`; every glyph ships as a PNG mask and the repository keeps no vector icon sources.
- Theme packages carry monochrome alpha masks. The icon primitive paints each mask with the active surface token, so a package changes the ink by colour rather than by a second colour drawing.
- Use 20 for transport and icon buttons, 18 for category and toolbar glyphs, 16 for compact controls, and 14 for disclosure chevrons and keycap affordances. Window caption glyphs use 14 because their source viewBox reserves padding. Callers use these sizes; the icon primitive defaults to 18.
- One glyph names one meaning. Playback controls use `playbackPlay`; audio settings use `volume`; a plus does not stand in for a file, a line, and an extension.
- Add the PNG to `src/assets/themes/dark/icons` and its path to `iconAssets.ts`, then run `npm run build:icons` to sync the reference manifest and prune stale files. `npm run icons:check` verifies the set.
- `npm run icons:export` writes a self-contained theme JSON with every glyph inlined as a PNG data URL.

See [Architecture](../../docs/architecture.md) for module ownership before adding a shared component or another visual seam.
