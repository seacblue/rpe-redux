# Theme packages

A theme package is data, not code. It supplies a palette of CSS custom properties, optional PNG glyph overrides, optional interface fonts, and an optional **chrome recipe** that selects surface and motion presets for the window frame. Window layout and measurements stay host-owned inside a theme: a theme cannot move or resize the inspector, rail, toolbar, transport, or status bar. A theme may name a registered layout preset through `layoutPreset` or carry its own preset object; the layout API validates, registers, and applies it. `src/core/theme/packages.ts` owns the schema and validation, `src/core/theme/registry.ts` owns registration, `src/core/theme/applyTheme.ts` resolves the active package, and `src/frontend/app/themeChrome.less` renders the presets. The host only reads and writes documents; it never evaluates a package.

An Extension with `ui.theme` can register the same document fields through `api.theme.register` and switch with `api.theme.apply`. The capability gate qualifies its local id to `extension.<owner>.<id>`; the theme appears in Appearance with the generated preview, and the activation's disposer removes it (an active removed theme falls back to `dark`). See [Extensions](../../../docs/extensions.md).

The bundled packages are build-time source folders; a distributable or dropped-in package is one JSON document. The Chinese guide is [README-zh.md](README-zh.md).

```text
dark/                  bundled reference package
  package.json
  icons/
    add.png
    folder_open.png
    settings.png
rpe-classic/          bundled RPE Classic theme
  package.json
```

## Manifest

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

| Field | Contract |
| --- | --- |
| `schemaVersion` | `2`. Schema `1` is still accepted for installed packages; omitted chrome members use the defaults. |
| `kind` | `"theme"`. Documents with `kind: "icons"` and no palette normalize to a dark theme package. |
| `id` | Stable id: lowercase letter or digit followed by lowercase letters, digits, `.`, `_`, or `-`. |
| `name` | A string or a language-to-string map; the current language, then English, then the first entry. |
| `version` | Optional version string; defaults to `1.0.0`. |
| `author` | Optional author string. |
| `appearance` | `dark` or `light`. Unspecified colours inherit the dark reference palette; a light package must supply the palette its controls need. |
| `actionForeground` | Optional map of `resting`, `hover`, `focus`, `pressed`, `disabled`, and `emphasized` to `normal` or `inverse`. |
| `colors` | The published colour-token vocabulary (`src/core/theme/colorTokens.ts`); values are hex, `rgb`/`hsl` forms, or `transparent`. |
| `icons` | Optional glyph-name-to-PNG map. Bundled source packages use relative `.png` paths; distributable documents use PNG data URLs. |
| `chrome` | Optional surface and motion recipe plus title-bar framing. Every member is a closed preset; omitted members use the defaults below. Retired `layout`, `metrics`, and `titlebar.density` blocks are ignored. |
| `ui` | Optional declarative slot/component trees. A tree uses host primitives and bound item fields; it carries no HTML, CSS, or code. |
| `layoutPreset` | Optional id of a registered layout preset, or an inline preset object (`id`, `name`, optional `description`, `arrangement`, `scales`). An inline preset is owned by the theme and registered as `theme:<theme-id>:<preset-id>`; the layout API still owns ordering, hidden entries, scales, and bounds. |
| `background` | Optional editor backdrop PNG. Bundled sources use a relative `.png` path; distributable documents use a PNG data URL. It is the default behind the editor when neither an open-chart cover nor a user custom background is shown. |
| `fonts` | Optional `sans` and `mono` entries, each `{ source, weight?, style? }`. Bundled sources use relative `.woff2`, `.woff`, `.ttf`, or `.otf` paths under `fonts/`; distributable documents use matching `data:font/...;base64,...` URLs. |

Unspecified colours inherit the dark reference palette, so a package that changes only an accent keeps the rest of the interface readable. Action foreground selection uses the declared normal or inverse ink and falls back to the readable candidate when contrast is below 4.5:1.

The optional `background` rides the existing cover-background layer: the user's cover-background enable, blur, and brightness settings apply, an open chart's cover or a user-selected custom background takes precedence, and the theme image fills the remaining default case. The package owns only the PNG; it cannot supply a remote URL, SVG, or path outside the package.

## Fonts

A theme may supply one interface face for `sans` and one for `mono`. Each entry carries a `source`, an optional `weight` (`normal`, `bold`, `100`–`900`, or a bounded `100 900` range), and an optional `style` (`normal` or `italic`). The host loads it as a `FontFace` under a generated family name and puts that family at the front of the bundled UI stack; without an override, interface chrome uses IBM Plex Sans for Latin text and Source Han Sans CN for CJK, with the matching system sans/mono fallbacks. The setting applies to the whole interface and swaps in place when the face loads; it does not change canvas-authored chart text or game-preview rendering, which keep Saira and Source Han Sans.

A bundled source is a package-relative `.woff2`, `.woff`, `.ttf`, or `.otf` file in `fonts/`. A distributable theme JSON must inline the same face as a base64 `data:font/...` URL. Remote URLs, CSS, SVG, path traversal, wrong MIME types, a source over 3 MiB, and more than 4 MiB across both roles reject the package.

Text-entry fields read their own published tokens: `--field-surface` (plus disabled and invalid variants), `--field-border` (plus disabled, hover, and focus variants), `--field-ink` (plus disabled), and `--field-placeholder`. They default to the existing input and foreground tokens, so older themes keep their current fields; a theme can pair light fields with dark chrome without repainting sliders, checkboxes, or progress tracks, which still read `--input-surface`. The composite search field uses the same shell tokens, so its icon, placeholder, typed ink, border, and focus state follow the active theme. RPE Classic calibrates these tokens from the native metadata dialog: enabled fields `#cfd5d7`, disabled fields `#4f5458`, black ink on both, no resting border, red `#c80000`, base yellow `#ffd700`, and green `#00c800`; its accent and focus yellow is the requested lighter `#ffe066`.

## Generated previews

Every theme package gets a preview without shipping an extra image. `core/theme/previewSvg.ts` derives a small SVG from the resolved palette and the surface shape, material, and pattern presets; the theme picker attaches that generated image to each option. The sample is one card with an accent tile, field, button, colour swatches, corner radii, and the optional background pattern, so a new or user-installed package appears with a preview automatically.

## Chrome recipe

The recipe controls presentation only. It selects host-owned surfaces and motion, and the caption/menu framing of the title row; window placement and measurements are not part of the package contract. It cannot supply markup, hide the title bar, menu, toolbar, or inspector, change window behaviour, or inject a stylesheet. The renderer maps every name onto host-authored CSS and host-owned React slots.

### Surface

| Field | Values | Default | Effect |
| --- | --- | --- | --- |
| `shape` | `square`, `soft`, `round` | `soft` | Panel and control radii. |
| `cornerContinuity` | `g0`, `g1`, `g2` | `g2` | Corner geometry: square (`g0`), ordinary circular arc (`g1`), or curvature-continuous superellipse (`g2`). Rectangular surfaces follow this mode while intentional circles and pills keep their dedicated geometry. `shape` still chooses the radius scale; `g0` sets all radii to zero. `g2` falls back to the normal `border-radius` arc when the host does not support `corner-shape`. |
| `material` | `solid`, `raised`, `glass`, `flat` | `solid` | Panel paint and shadow; `glass` uses `backdropBlur`, `flat` removes the panel border and shadow. |
| `backdropBlur` | Integer `0`–`24` | `0` | Blur radius used by `glass`. |
| `pattern` | `none`, `grid`, `dots`, `scanlines` | `none` | A token-drawn backdrop pattern behind the workbench. |
| `ambient` | `none`, `aurora`, `pulse` | `none` | A decorative ambient layer drawn from the theme palette. |

### Motion

| Field | Values | Default | Effect |
| --- | --- | --- | --- |
| `level` | `none`, `subtle`, `expressive` | `subtle` | Motion budget. `none` removes theme transitions and animations; `expressive` lengthens entrances and selects the spring easing. |
| `speed` | `slow`, `normal`, `fast` | `normal` | Multiplies the shared duration tokens. |
| `hover` | `none`, `lift`, `glow` | `none` | Pointer feedback on action buttons. |
| `entrance` | `none`, `fade`, `rise`, `slide` | `fade` | Entrance animation for the workbench panels and settings pages. |

### Title bar

| Group | Values | Default | Effect |
| --- | --- | --- | --- |
| `titlebar.windowControls` | `system`, `compact`, `capsule` | `system` | Caption-button size and grouping; the host keeps minimize, maximize, and close. |
| `titlebar.menu` | `hamburger`, `expanded` | `expanded` | One application-menu trigger, or the section labels as a classic menu bar. Both keep the same commands. |

`titlebar.density` was a height rhythm control and is now ignored; the host owns the title-row height.

A motion recipe with `level: "none"` collapses the shared duration tokens and suppresses the still-theme effects in `themeChrome.less`.

## Declarative UI

A package may replace a published slot or component anatomy with a tree built from host primitives. The host owns the wrapper, accessibility, and actions; the theme owns the arrangement and content within it.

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

### Replaceable ids

| Id | Kind | Contract |
| --- | --- | --- |
| `inspector.empty` | slot | The inspector body while no pane is active. It may repeat the registered sidebar items. |
| `statusbar.info` | slot | The leading status-bar readouts. It repeats the host's chart-info `statusItems`; the footer frame stays host-owned. |
| `statusbar.actions` | slot | The trailing status-bar content. It repeats the host-provided `statusItems`, including the version readout and the actionable feedback item. |
| `railItem` | component | The content anatomy of a rail button. The host keeps the button, action, label, and ARIA. |
| `toolbarAction` | component | The content anatomy of a toolbar button. The host keeps the measured cell, button, shortcut tips, action, and ARIA. |
| `inspectorHeader` | component | The leading anatomy inside the inspector header. The host keeps help, expand/collapse, close controls, and the header frame. |
| `menuTrigger` | component | The content anatomy of the application-menu trigger. The host keeps the menu, commands, and ARIA. |
| `windowControl` | component | The content anatomy of each caption button. The host keeps minimize, maximize, close, and the window action. |

`menuTrigger`, `windowControl`, `toolbarAction`, and `inspectorHeader` must keep an unconditional bound `label` or `icon`, so custom anatomy cannot leave critical chrome unreadable. A component tree cannot contain `action` or `repeat`; those belong to slot content only.

These ids are a host contract. A theme can create new arrangements, but it cannot invent a slot or component id the host has not published. Adding an id is a host change in the component that owns that surface.

### Region layers and placement

`ui.regions` adds a decorative layer over a stable host surface without replacing the surface's functional content. The published ids are `titlebar`, `toolbar`, `transport`, `workspace`, `inspector`, `sidebar`, and `statusbar`. Each layer is positioned absolutely over its host region, ignores pointer input, and is hidden from assistive technology; the host keeps its own buttons, labels, inputs, and window controls underneath. Region trees cannot contain `action` or `repeat`.

Inside a region, `floating` is a stack-like container that opts back into pointer input and is positioned absolutely by default. Put a `handle` child beside the content to let the user drag that surface; arrange its children with the same `direction`, `gap`, `align`, `justify`, `wrap`, `columns`, and `padding` props as any stack. Dragging changes only the floating surface's visual offset and clamps it to the parent region; the host's own controls, hit areas, and layout never move. The offset is session-local and disappears when the theme or layer is replaced.

Every primitive accepts bounded placement props: `position` (`flow`, `relative`, `absolute`), `left`, `top`, `right`, and `bottom` (integer percent from −100 to 200), `width` and `height` (integer percent from 1 to 200), `rotate` (−180 to 180 degrees), `opacity` (0 to 100), and `layer` (`base`, `raised`, `top`). Percentage coordinates are relative to the nearest positioned ancestor — inside a region layer that is the host surface. Example:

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

### Surface variants

`ui.surfaces` selects host-implemented shell surfaces rendered by the host's own React components; it is not a raw CSS direction switch and never lets a theme supply markup, selectors, or CSS. Unknown regions, keys, variants, or option values reject the whole theme package, and omitted fields keep the authored surface. Default shell JSX and CSS remain untouched when `ui.surfaces` is absent or empty. Switching themes re-resolves the host DOM surfaces so the workspace canvas, transport, and Inspector stay bound to the active layout.

- `toolbar.variant`: `top` (default) or `left-rail`.
  - `top`: `display.labels` (`show`, `hidden`, `tooltip`; omitted preserves each action's authored `presentation`), `display.fields: "inline"`, `display.dividers: "vertical"`, `display.overflow: "scroll"`, and `display.transport` (`inline` default or `detached`).
  - `left-rail`: the toolbar becomes a single-cell vertical tool rail by default: every action and every field trigger occupies one square `--tool-cell`, the rail is one cell wide plus its inset, and dividers are horizontal rules. Supported display values: `labels` (`show`, `hidden`, or the default `tooltip`), `fields` (`popover` default; `inline` only with `cells: "auto"`), `dividers: "horizontal"`, `overflow: "scroll"`, `cells` (`single` default or `auto`), and `transport` (`detached` default; `inline` or `separate` only with `cells: "auto"`). In `popover` mode a field collapses to a trigger; in the single-cell rail that trigger is a square glyph with a tooltip carrying the field name and live value. Clicking or pressing Enter/Space opens the field's existing editor in a normal-width anchored dialog, and Escape closes it and returns focus to the trigger. `cells: "auto"` restores the wider rail with authored/measured widths and visible glyph-name-value triggers; `fields: "inline"` keeps the original editor stretched to the rail width. In the single-cell rail, field triggers and the extension cell use the same transparent icon-cell treatment as actions (active cells use the accent fill and focus ring); the light field surface appears only inside the editor popover. Action buttons keep their accessible names; `hidden` suppresses the tooltip while `tooltip` shows it on hover/focus.
- `sidebar.variant`: `right-rail` (default) or `top-bar`.
  - `right-rail`: the compact trailing icon rail. `display.labels` may be `tooltip` (default) or `hidden`, `display.dividers: "horizontal"`, and `display.overflow: "scroll"`. Fields, transport, and `items` are rejected on this variant.
  - `top-bar`: a horizontal navigation strip rendering every registered entry with its real active state, status dot, badge, tooltip, and activation path, plus the audio volume control as its own button and anchored popover. `display.labels` accepts `show` (default: icon and label), `hidden` (icon only, no tooltip), or `tooltip` (icon only with tooltip), `display.dividers: "vertical"`, and `display.overflow` accepts `more-menu` (default) or `scroll`. In `more-menu` mode entries that do not fit move into an anchored menu opened from the trailing more button; in `scroll` mode the strip scrolls on one horizontal axis with edge chevrons and wheel support.
- `display.transport: "detached"` on either toolbar variant removes the progress card from the toolbar and mounts the same transport surface as its own full-width shell strip below the toolbar; the toolbar no longer renders the progress splitter. `ui.policies.transport` still arranges the standalone card, while a detached toolbar policy only needs its `rows` part (a `transport` part in the policy renders nothing). `left-rail` keeps `separate` and `inline` only with `cells: "auto"`.
- `items`: an optional map from a registered toolbar action id or sidebar navigation id to `icon`, `label`, `icon-label`, or `auto` (follow the surface label mode); at most 64 entries. It is supported on toolbar entries (`top` and `left-rail`) and sidebar `top-bar` entries. `icon` keeps the accessible label and tooltip, `label` shows text only, and `icon-label` shows both. Toolbar items on `left-rail` may instead be an object `{ "display"?: "icon" | "label" | "icon-label" | "auto", "cells"?: 1–16 }`. In the `cells: "auto"` rail, `cells` forces that entry's width in tool cells, overriding its authored width (for example `"toolbar.extensions": { "cells": 1 }` squeezes a picker into one glyph cell, and a field wider than one cell shows its glyph/name/value again); `display.cells: "single"` always wins and keeps every entry at one cell. Sidebar items remain display strings.
- `inspector.variant`: `docked` (default) or `floating`.
  - `docked` accepts no frame options. `floating` wraps the same Inspector in a host-owned frame with a drag grip, a resize corner, and viewport-clamped bounds while the Inspector's own help, close, focus, and expand/collapse behavior stays intact. The expanded workspace task uses the full workspace geometry and collapses back to the saved floating rectangle.
  - `frame.handle` (boolean, default `true`) shows the drag grip; double-clicking it or pressing Home while it is focused resets the position. `frame.resizable` (boolean, default `true`) shows the bottom-left resize corner, with a 280×220 minimum clamped inside the bounds. `frame.bounds` is `viewport` (default: the workbench viewport excluding a top-bar or trailing sidebar) or `workspace` (the workspace stage box).

Every option is validated against the selected variant. For example, `top` rejects `fields: "popover"`, `dividers: "horizontal"`, `overflow: "more-menu"`, `transport: "separate"`, `display.cells`, and item `cells`; `left-rail` rejects vertical dividers, `more-menu`, `cells: "single"` with `fields: "inline"` or with `transport: "inline"`/`"separate"`, non-integer or out-of-range item `cells`, and unknown item keys; `top-bar` rejects fields and transport display keys; `right-rail` rejects `labels: "show"`, fields, transport, items, and `more-menu`; and `docked` rejects `frame`, `display`, and `items`. A rejected recipe fails closed: the package is rejected rather than silently mixing options, and the default shell stays in place. Empty `display`, `items`, or `frame` objects are valid no-ops.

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

### Layout policies

`ui.policies` arranges the host's original region parts instead of adding a decorative layer. Every stable region has a policy contract:

- `titlebar`: `brand`, `menu`, `drag`, `badges` (critical: `brand`, `menu`). The desktop window-control strip stays host-fixed at the frame edge.
- `toolbar`: `rows`, `transport` (both critical). When `display.transport` is `detached`, only `rows` is critical; `transport` is mounted below the toolbar and a `transport` part in this policy is empty. The toolbar splitter and overflow chevrons stay host-fixed.
- `transport`: `scrubber`, `readouts`, `stretch` (all critical).
- `workspace`: `stage` (critical).
- `inspector`: `inspector` (critical).
- `sidebar`: `rail`, `audio` (both critical).
- `statusbar`: `info`, `actions` (both critical).

A `part` is a normal layout node: put it in a `stack` to reorder rows or columns without any floating wrapper, or give the `part` itself `position`/`left`/`top`/`width`/`height` to move it in the region. `floating` is optional and only needed when the user should drag that content by a `handle`. Parts can be wrapped in surfaces, badges, and other primitives, and each part can carry its own style and placement props. Each part can appear at most once, every critical part must appear exactly once, and unknown parts reject the policy. Any violation makes the host ignore the whole policy and render its original region content, so a broken theme never removes a functional control. Without `ui.policies` the original JSX and CSS path is used unchanged.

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

### Primitives

| Kind | Purpose |
| --- | --- |
| `stack` | Row or column layout. `direction`, `gap`, `align`, `justify`, `columns`, `wrap`, `padding`. |
| `surface` | A token-painted surface. Adds `variant` (`plain`, `outlined`, `solid`, `raised`, `glass`) and `shape`. |
| `floating` | A stack-like absolute floating surface that accepts pointer input. Drag it through a child `handle`; its offset stays inside the parent region. |
| `handle` | A drag grip bound to its enclosing `floating` node. Rendered as a decorative grip outside a floating surface. |
| `part` | Renders one host-supplied region part by name. Valid only inside `ui.policies`. |
| `text` | A text role (`caption`, `label`, `body`, `heading`) with `tone` and `weight`. Literal text may be a language map. |
| `badge` | A compact outlined or filled chip. Uses `text`/bound `label`, with `tone`, `variant`, `shape`, and `size`. |
| `icon` | A design-system glyph, with `iconSize` (`sm`, `md`, `lg`). |
| `dot` | A small accent, muted, or danger status dot. |
| `divider` | A token hairline. |
| `spacer` | Flexible space inside a row or column. |
| `action` | A host button. In a repeat it reads the item's label, icon, and activation. |
| `repeat` | Repeats a template over `sidebarItems` or `statusItems`; layout props apply to the wrapper. `statusItems` are only populated in the two status-bar slots. |

A node may bind `label`, `icon`, `statusDot`, or `active`, and may declare `when`: `always`, `active`, `inactive`, `expanded`, `collapsed`, `hasStatus`, `noStatus`, `actionable`, or `inert`. In a component tree, `text` and `badge` must bind the host `label` and `icon` must bind the host icon. `span` makes a grid child span 1–4 columns.

The parser bounds a tree to 128 nodes, depth 8, 16 children per container, and 32 languages per text value. Unknown ids, kinds, props, or bindings reject the package. The renderer never accepts a class, style, HTML tag, URL, or event handler from a package.

The renderer receives only the bound item's label, icon, status, expanded flag, and host activation. It never receives the SDK, the chart, the document, a file handle, a network client, or the host DOM. A theme cannot add a new slot or component id; those remain host contracts.

## Built-in packages

| Package       | Purpose                                                                         |
| ------------- | ------------------------------------------------------------------------------- |
| `dark`        | Reference dark palette, complete glyph set, default chrome.                     |
| `rpe-classic` | Near-black RPE chrome, light fields, gold accent, and the paired layout preset. |

Selecting `dark` is also the reset path for a package whose surface is awkward: the settings window stays reachable because the title bar, menu, toolbar, and layout are host-owned and cannot be hidden by a theme.

## Layout presets

Ordering and region scales belong to the layout API: an Extension with `ui.layout` registers a named preset through `redux.layout.register`, and any package can list or apply one through `redux.layout.presets` and `redux.layout.apply`. A theme's `layoutPreset` is either a reference to a registered id or an inline preset object. The package parser validates inline data with the same schema and registers it under `theme:<theme-id>:<preset-id>`; the registry disposes it when that theme is replaced or removed. `applyTheme` applies the named preset once when the theme becomes active and remembers the applied id, so later layout edits remain the user's. The shell resolves the preset against the entries that are actually registered, keeps its own region bounds, and writes the same preferences the interactive layout editor uses. A theme without `layoutPreset` leaves the saved layout untouched.

## Safety

A theme is deliberately less privileged than an Extension:

| Surface | Theme | Extension |
| --- | --- | --- |
| SDK, backend, document, files | No | Capability-gated |
| Network, host DOM, timers | No | Network no; host DOM no; timer capability |
| Executable entry | No | Sandboxed iframe |
| UI reach | Published frontend slots/components | Panels, overlays, sidebar, toolbar |
| Can create a new action | No; only re-present a registered sidebar item | Yes, through its gated API |

Theme packages follow the same untrusted-input rules as other package surfaces:

- **Data only, frontend only.** No JavaScript, CSS text, HTML, SVG, remote URLs, or file paths outside the package. There is no code entry point to sandbox, and a theme has no SDK, backend, database, network, filesystem, or host-DOM handle. It can only change frontend presentation.
- **No invented actions.** A declarative action is valid only inside a repeat of registered sidebar items or host-provided status items. It reads the item's label, icon, and activation; a theme cannot create a button with its own callback or invoke an API. Component templates cannot contain actions or repeats at all.
- **Visible boundary.** Importing a package with a declarative UI lists the replaced surfaces and asks for confirmation. The picker marks it as `custom UI`.
- **Closed vocabulary.** Every active chrome value is an enum or a bounded integer. Unknown keys and invalid values reject the whole package; they are never coerced into a default. The retired `layout`, `metrics`, and `titlebar.density` keys are accepted only so an installed package keeps its palette, and their values are discarded.
- **Closed colour channel.** A palette may only set names in the published colour-token list. Layout, motion, radius, z-index, and component-local variables stay host-owned, so a colour value cannot be smuggled into a grid or a transition. `--on-accent-*` names are checked inputs to the action-ink resolver; the generated `--action-foreground-*` names are not accepted.
- **Bounded collections.** At most 512 colour tokens and 512 icon overrides; token names are at most 64 characters, values at most 240 characters, version and author strings at most 200 characters, each glyph source at most 512 KiB, all glyph data at most 4 MiB, each font source at most 3 MiB, and both fonts together at most 4 MiB. The desktop host also caps a package document at 4 MiB.
- **No arbitrary paint.** Palette values accept only hex, numeric `rgb`/`hsl` forms, or `transparent`. Glyphs accept only PNG data URLs or safe package-relative `.png` paths; fonts accept only base64 font data URLs or safe relative `.woff2`/`.woff`/`.ttf`/`.otf` paths. Remote URLs, SVG data, CSS, absolute paths, and traversal are rejected. Typography roles, font sizes, icon geometry, and the semantic token vocabulary stay host-owned; a theme can supply a face but cannot load a stylesheet or choose arbitrary family lists.
- **Critical chrome stays.** A theme cannot hide the title bar, application menu, toolbar, or inspector, remove a host control, or change the meaning of an action. Host surface variants may present the toolbar as a left rail, the sidebar as a top bar, or the inspector in a bounded floating frame, and layout policies may reorder host parts, but every control remains present and keyboard-accessible. A layout preset can only name registered toolbar and rail entries and bounded region scales; it cannot hide the title bar or application menu, invent actions, or leave the shell bounds.
- **Destinations do not move.** The inspector empty-state grid reuses the registered sidebar items and their labels; a theme cannot invent a button or change what an entry activates. Host surface variants only present the existing rail, toolbar, and transport entries. Placement props are bounded percentages inside a positioned surface. Region layers are decorative and never replace the host's interactive controls.
- **No free measurements.** Panel sizes, gaps, title-row heights, and host controls stay host-owned; a theme cannot supply a selector, unit, or arbitrary CSS length. Surface recipes only choose published option names, and floating frames stay clamped inside host bounds. Placement props are bounded percentages inside a positioned surface.
- **Accessibility wins.** The action-ink resolver enforces the 4.5:1 floor.

## Icons

Bundled theme icons are flat `icons/<snake_case>.png` files rendered at 192×192; nested folders, kebab-case names, SVG files, and unreferenced files are rejected by `npm run icons:check`. The checker decodes every PNG and verifies its signature, dimensions, alpha channel, and referenced-file coverage. The renderer uses each PNG alpha as a mask and paints it with the active theme ink. A distributable theme JSON carries the same glyphs as inline PNG data URLs. Remote URLs, SVG data, absolute paths, and path traversal are rejected. A data URL must be base64 with the PNG signature, so its payload cannot carry quotes or CSS text into the icon URL.

Absent glyph names keep the reference dark artwork. Add the PNG to `src/assets/themes/dark/icons` and its path to `src/design/components/icon/iconAssets.ts`; `npm run build:icons` syncs the reference manifest and prunes stale files, and `npm run icons:export` writes a self-contained theme JSON with every glyph inlined.

## Discovery

The host scans only the managed `themes/` roots for external packages. The folder is polled while the app runs, so dropping a `<id>.json` document in place updates the picker without a restart. Importing a package writes the same `<id>.json` document there. The bundled packages under `src/assets/themes/` are compiled into the frontend and are never scanned, so an imported package cannot delete a shipped theme.

Theme packages must keep transparent PNG glyphs; opaque tiles become solid squares under the alpha mask.
