# Frontend UI instructions

This directory is governed by [docs/frontend-ui-contract.md](../../docs/frontend-ui-contract.md) (Chinese: [docs/frontend-ui-contract-zh.md](../../docs/frontend-ui-contract-zh.md)). Read it before editing any TSX or Less here. It is mandatory.

- Settings pages: register through `registerSettingsPage`; return content only. Use `SettingsSection`, `SettingsFields` / `SettingControl`, `FieldRows` / `FieldRow`, and `FooterBar` / `FooterActions`. Never draw a second title, navigation, scroll shell, or `.redux-setting-group` div.
- Inspector pages: register through `registerInspectorPanel`; use `InspectorPage` (with its `footer` prop for pinned actions) or `InspectorPageSplit`, then `Section`, `FieldRows` / `FieldRow`, and `InspectorEmpty`. Never draw a pane header, scroll region, or custom footer row.
- Modals: use `Modal`. Put actions in `actions`, use `footerLayout="inline"` only for short single-row answers, and use `ConfirmFooter` / `Confirm` for cancel-confirm pairs. Never add `<dialog>`, a custom scrim, or a footer div inside `children`.
- Footers: `FooterBar` + `FooterActions` (`variant="compact"` in narrow list columns). Button order is outlined secondary, danger destructive, solid primary last.
- Floating layers: `FloatingPanel` only for draggable/resizable editor windows; `useAnchoredPopover` + `FloatingSurface` for anchored popovers; `ContextMenuPopup` + `MenuSurface` + `MenuItem` + `ContextMenuSubmenu` for menus and submenus. Do not copy legacy fixed-shell CSS.
- Every action uses `Button` / `IconButton`; every disclosure uses `Disclosure`. Shared layout classes and raw `<button>`, `<dialog>`, `<details>` are rejected by `npm run check:style`.
- If no primitive covers the case, extend the design primitive and add a test instead of writing a local replacement. Run `npm run check:style`, `npm run check:types`, focused tests, and `npm run verify` before reporting.
