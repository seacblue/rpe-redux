# UI icon artwork

Every bundled theme glyph ships as a 192×192 PNG alpha mask in `src/assets/themes/<theme>/icons/`. The icon pipeline keeps no vector sources: the shapes are rasterised artwork, and the runtime masks each PNG with the active theme ink so one shape works on every surface and action state.

- Most glyphs follow **Lucide** (ISC License, <https://lucide.dev>), version **1.61.0**, on its 24×24 grid with round caps and joins.
- Window caption glyphs follow Microsoft **Fluent UI System Icons** (MIT License, <https://github.com/microsoft/fluentui-system-icons>).
- Some raster-only glyphs were composed for this editor or bundled as licensed raster artwork.

The shipped reference package is the dark optical weight: glyphs were rendered with a 2.0 stroke so the mask keeps its weight on a dark surface. The full Lucide licence is in `LICENSE`, the Fluent licence in `LICENSE-fluent`, and the project-level notice names both collections.

To add a glyph:

1. Add the PNG to `src/assets/themes/dark/icons/`.
2. Add its path to `src/design/components/icon/iconAssets.ts`.
3. Run `npm run build:icons`: it verifies the artwork, syncs the `icons` map in the reference manifest, and prunes files the catalog no longer names.
