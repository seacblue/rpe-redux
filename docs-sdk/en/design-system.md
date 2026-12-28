# Design system

Extensions use host design primitives through declarative nodes and theme tokens. The host owns typography, colors, spacing, radii, focus rings, and motion so packages remain consistent with the active theme.

## Tokens

Read the actual values instead of copying a palette into the package:

```js
const tokens = await redux.theme.tokens();
const stop = redux.theme.subscribe((next) => {
  console.log(next.colors, next.spacing);
});
```

{{DESIGN_TOKEN_TABLES}}

## Components

Use the documented declarative tags and input types. Buttons, selects, ranges, color fields, and file inputs are rendered by the host and receive the same keyboard and accessibility behavior as built-in controls. A declarative `<select>` may add `attrs.leadingIcon` (a published icon name) or `attrs.leadingImage` (a `data:` or `blob:` image URL) to show a decorative symbol or thumbnail before the selected value. Each `<option>` may add `attrs["data-preview"]` (a `data:` or `blob:` image URL) to show an option preview in the open list.

## Icons

The published icon names are:

{{ICON_NAMES}}

Do not load remote fonts, CSS, HTML, or URLs from a package. Keep custom styling owner-scoped through `redux.styles`.
