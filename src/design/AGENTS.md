# Design system instructions

All design-system work follows [docs/frontend-ui-contract.md](../../docs/frontend-ui-contract.md) (Chinese: [docs/frontend-ui-contract-zh.md](../../docs/frontend-ui-contract-zh.md)) and [README.md](README.md).

- Design primitives own reusable visual and interaction rules; product surfaces supply content and data only. Keep `src/design/` free of product domain imports.
- Expose semantic props and variants (`variant`, `layout`, `placement`, `footer`, state attributes) instead of feature class names or business `data-*` hooks.
- Keep a primitive's stylesheet beside it where practical and import top-level sheets from `src/design/styles/index.less`. Use tokens for colour, type, spacing, radii, edges, motion, and z-index; never add `!important` or raw values covered by the style gate.
- Raw native controls belong in primitives (`Button`, `IconButton`, `Modal`, `Disclosure`), not in `src/frontend/`. The footer, modal-footer, floating-panel, and settings-group class strings are owned by their design components; `check:style` rejects them elsewhere.
- When you add or change a public primitive, update `src/design/README.md` and `docs/frontend-ui-contract.md` (and the Chinese companion), add focused tests under `src/test/ui/design/`, and run `npm run check:style`, `npm run check:types`, and `npm run verify`.
