/** The shell seams own their gesture, their keys, and their persisted share. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const splitterSource = read("design/components/splitter/Splitter.tsx");
const splitterStyles = read("design/components/splitter/splitter.less");
const shellStyles = read("frontend/app/shell.less");
const workbenchSource = read("frontend/app/Workbench.tsx");
const shellSource = read("frontend/app/Shell.tsx");
const tokens = read("design/styles/tokens.less");
const controlsStyles = read("design/controls/controls.less");
const toastStyles = read("design/patterns/toast.less");
const actionsStyles = read("design/actions.less");
const iconButtonStyles = read("design/components/button/iconButton.less");
const splitActionStyles = read("design/components/splitAction/splitAction.less");
const toolbarStyles = read("frontend/chrome/toolbar/toolbar.less");
const extensionPickerStyles = read("frontend/screens/editor/toolbar/extensionPicker.less");
const sidebarStyles = read("frontend/chrome/sidebar/sidebar.less");
const chartProgressStyles = read("frontend/chrome/transport/chartProgress.less");

test("every adjustable region derives its size from a scale token", () => {
  for (const name of [
    "--layout-toolbar-scale",
    "--layout-toolbar-content-scale",
    "--layout-toolbar-height",
    "--layout-statusbar-scale",
    "--layout-statusbar-content-scale",
    "--layout-statusbar-height",
    "--layout-inspector-scale",
    "--layout-inspector-content-scale",
    "--layout-inspector-width",
    "--layout-sidebar-scale",
    "--layout-sidebar-content-scale",
    "--layout-sidebar-width",
    "--layout-progress-scale",
    "--layout-progress-content-scale",
  ]) {
    assert.match(tokens, new RegExp(`${name}:`, "u"), name);
  }
  // The authored size times the region's painted content factor, with no
  // window-relative term: a bigger display must not inflate the chrome, but a
  // denser panel, a larger web host, and a larger window do. The content factor
  // is the published clamp; the `scale × display-scale` definition is only the
  // pre-React fallback.
  for (const name of ["toolbar", "statusbar", "inspector", "sidebar", "progress"]) {
    assert.match(
      tokens,
      new RegExp(
        `--layout-${name}-content-scale: calc\\(\\s*var\\(--layout-${name}-scale\\) \\* var\\(--layout-display-scale\\)\\s*\\);`,
        "u",
      ),
      name,
    );
  }
  assert.match(tokens, /--layout-display-scale: var\(--layout-density\);/u);
  assert.match(
    tokens,
    /--layout-toolbar-height: calc\(96px \* var\(--layout-toolbar-content-scale\)\);/u,
  );
  assert.match(
    tokens,
    /--layout-statusbar-height: calc\(36px \* var\(--layout-statusbar-content-scale\)\);/u,
  );
  assert.match(
    tokens,
    /--layout-inspector-width: min\(\s*calc\(400px \* var\(--layout-inspector-content-scale\)\),\s*57vw\s*\);/u,
  );
  assert.match(
    tokens,
    /--layout-sidebar-width: calc\(56px \* var\(--layout-sidebar-content-scale\)\);/u,
  );
  assert.match(tokens, /--layout-density: 1;/u);
  assert.doesNotMatch(tokens, /--layout-toolbar-share|--layout-inspector-share/u);
  // The document drawer follows the inspector's painted factor instead of its
  // stored scale, so it stays in proportion when the viewport caps the panel.
  assert.match(
    tokens,
    /--drawer-list-width: calc\(240px \* var\(--layout-inspector-content-scale\)\);/u,
  );
  // The existing aliases still resolve, so no reader had to learn a new name.
  assert.match(tokens, /--inspector-width: var\(--layout-inspector-width\);/u);
  assert.match(tokens, /--chrome-sidebar-track: var\(--layout-sidebar-width\);/u);
});

test("the title bar keeps a fixed caption row", () => {
  assert.match(tokens, /--titlebar-height: 40px;/u);
  assert.doesNotMatch(tokens, /--layout-titlebar/u);
});

test("the toolbar and status bar read the scale instead of a literal height", () => {
  const toolbar = read("frontend/chrome/toolbar/toolbar.less");
  const statusbar = read("frontend/chrome/statusbar/statusBar.less");
  assert.match(toolbar, /height: var\(--layout-toolbar-height\);/u);
  assert.match(toolbar, /min-height: var\(--layout-toolbar-height\);/u);
  assert.doesNotMatch(toolbar, /height: 106px;/u);
  assert.match(statusbar, /min-height: var\(--layout-statusbar-height\);/u);
  // The cover backdrop reads the same row height instead of repeating it.
  assert.match(
    shellStyles,
    /--cover-backdrop-workbench-top: calc\(var\(--titlebar-height\) \+ var\(--layout-toolbar-height\)\);/u,
  );
});

test("a display scale change reaches the layout without a window resize", () => {
  const hook = read("frontend/app/layout/useLayoutProportions.ts");
  // The resolution query follows devicePixelRatio when the window moves to a
  // display with another scale; a resize alone does not fire on every such move.
  assert.match(hook, /window\.matchMedia\(`\(resolution: \$\{window\.devicePixelRatio\}dppx\)`\)/u);
  assert.match(hook, /media\.addEventListener\("change", onResolutionChange\);/u);
  // The published factor is the clamped painted scale, not the raw setting.
  assert.match(
    hook,
    /style\.setProperty\(\s*`--layout-\$\{id\}-content-scale`,\s*formatScale\(regionScale\(region, Number\(stored\), display, hostContentScale\)\),\s*\);/u,
  );
});

test("the host and the window size feed the published factor", () => {
  const scale = read("frontend/app/layout/layoutScale.ts");
  const hook = read("frontend/app/layout/useLayoutProportions.ts");
  // Both hosts paint at one fixed factor, so neither depends on where it runs.
  assert.match(scale, /export const LAYOUT_HOST_SCALE = 1\.25;/u);
  assert.match(scale, /export function hostLayoutScale\(\): number \{/u);
  assert.match(scale, /return LAYOUT_HOST_SCALE;/u);
  // Both factors reach the model and the stylesheet fallback.
  assert.match(hook, /hostScale: hostLayoutScale\(\),/u);
  assert.match(hook, /viewportScale: viewportLayoutScale\(width, height\),/u);
  assert.match(
    hook,
    /style\.setProperty\("--layout-display-scale", formatScale\(displayScale\(display\)\)\);/u,
  );
});

test("the status bar compresses to its own caption row", () => {
  const statusbar = read("frontend/chrome/statusbar/statusBar.less");
  // Half a space step of vertical padding: the compact action fills the row
  // instead of the padding setting a taller floor than the controls.
  assert.match(statusbar, /padding: calc\(var\(--space-1\) \/ 2\) var\(--space-5\);/u);
});

test("the transport card follows its published factor and content floor", () => {
  const toolbar = read("frontend/chrome/toolbar/toolbar.less");
  assert.match(
    toolbar,
    /--chrome-progress-width: min\(\s*calc\(480px \* var\(--layout-progress-content-scale, 1\)\),\s*50vw\s*\);/u,
  );
  assert.match(
    read("frontend/chrome/toolbar/Toolbar.tsx"),
    /useLayoutRegion\("progress", viewport, toolbarSeam\.contentScale\)/u,
  );
});

test("the rail keeps the trailing grid track and its own box on one token", () => {
  const sidebar = read("frontend/chrome/sidebar/sidebar.less");
  assert.match(
    sidebar,
    /--sidebar-peek-width: var\(--theme-sidebar-width, var\(--layout-sidebar-width, 56px\)\);/u,
  );
  assert.match(
    shellStyles,
    /grid-template-columns: minmax\(0, 1fr\) auto var\(--chrome-sidebar-track\);/u,
  );
});

test("each seam sits on the edge it moves", () => {
  assert.match(
    shellStyles,
    /\.shell-body > \.layout-splitter--toolbar \{\s*top: calc\(var\(--layout-toolbar-height\) - 4\.5px\);\s*\/\/ The workbench owns[\s\S]*?inset-inline: 0 calc\(var\(--chrome-sidebar-track\) \+ 9px\);/u,
  );
  assert.match(
    shellStyles,
    /\.shell-body > \.layout-splitter--statusbar \{\s*bottom: calc\(var\(--layout-statusbar-height\) - 4\.5px\);/u,
  );
  assert.match(
    shellStyles,
    /\.workbench-body > \.layout-splitter--inspector \{\s*right: calc\(var\(--chrome-sidebar-track\) \+ var\(--inspector-compact-width\) - 4\.5px\);/u,
  );
  assert.match(
    shellStyles,
    /\.workbench-body > \.layout-splitter--sidebar \{\s*right: calc\(var\(--chrome-sidebar-track\) - 4\.5px\);/u,
  );
  // A hit area along the whole edge, not a zero-width box.
  assert.match(splitterStyles, /\.layout-splitter--horizontal \{\s*inset-inline: 0;/u);
  assert.match(splitterStyles, /\.layout-splitter--vertical \{\s*inset-block: 0;/u);
});

test("the expanded inspector has no compact edge to drag", () => {
  assert.match(
    shellStyles,
    /\.workbench-body:has\(> \.workbench-inspector > \.inspector\[data-mode-surface="true"\]\)\s*> \.layout-splitter--inspector \{\s*display: none;/u,
  );
  // The start page draws neither row, so neither seam may float over it.
  assert.match(
    shellStyles,
    /\.redux-app-root \.redux-app-shell\[data-at-home="true"\] \.shell-body > \.layout-splitter \{\s*display: none;/u,
  );
});

test("the shell places one seam per region", () => {
  for (const name of ["toolbar", "statusbar"]) {
    assert.match(shellSource, new RegExp(`className="layout-splitter--${name}"`, "u"), name);
  }
  for (const name of ["inspector", "sidebar"]) {
    assert.match(workbenchSource, new RegExp(`className="layout-splitter--${name}"`, "u"), name);
  }
  // The status bar sits after the workspace, so its growth runs the other way.
  assert.match(
    shellSource,
    /className="layout-splitter--statusbar"[\s\S]*?onChange=\{statusbarSeam\.setPixels\}\s+invert/u,
  );
});

test("a seam hands its keys to the shared claim instead of matching them itself", () => {
  // The editor dispatcher listens on the window capture phase; a later capture
  // listener cannot outrank it, so the focused seam registers a claim.
  assert.match(
    splitterSource,
    /import \{ registerKeyClaim \} from "\.\.\/\.\.\/\.\.\/frontend\/platform\/shortcuts\/keyClaims\.ts";/u,
  );
  assert.match(splitterSource, /return registerKeyClaim\(\(event, context\) => \{/u);
  assert.match(splitterSource, /if \(document\.activeElement !== seamRef\.current\) \{/u);
  assert.doesNotMatch(splitterSource, /onKeyDown=\{/u);
  // The visible surface stays a separator with its size published to assistive tech.
  assert.match(splitterSource, /role="separator"/u);
  assert.match(splitterSource, /aria-valuenow=\{Math\.round\(value\)\}/u);
  assert.match(splitterSource, /aria-valuemin=\{Math\.round\(min\)\}/u);
  assert.match(splitterSource, /tabIndex=\{0\}/u);
});

test("a seam resizes by drag, by key, and by double click", () => {
  assert.match(splitterSource, /setPointerCapture\(event\.pointerId\)/u);
  assert.match(splitterSource, /onDoubleClick=\{\(\) => onChange\(defaultValue\)\}/u);
  assert.match(splitterSource, /const KEY_STEP = 4;/u);
  assert.match(splitterSource, /const KEY_STEP_LARGE = 16;/u);
  assert.match(splitterSource, /event\.shiftKey/u);
  // The drag stays inside the range the caller published.
  assert.match(
    splitterSource,
    /onChange\(clamp\(current\.value \+ travel \* \(invert \? -1 : 1\)\)\)/u,
  );
});

test("a region that grows scales its contents, not just its track", () => {
  const designStyles = read("design/design.less");
  const iconStyles = read("design/components/icon/icon.less");
  const iconSource = read("design/components/icon/Icon.tsx");
  const iconCatalog = read("design/components/icon/iconAssets.ts");
  const railStyles = read("design/patterns/railItem.less");
  const toolbarGrid = read("frontend/screens/editor/toolbar/toolbarGrid.less");
  const tokens = read("design/styles/tokens.less");

  // The authored numeric tokens stay in one place; a region re-derives them.
  assert.match(tokens, /--ui-scale: 1;/u);
  assert.match(tokens, /--type-body: 14px;/u);
  assert.match(designStyles, /\.content-scale\(\) \{/u);
  for (const token of ["--type-body", "--space-2", "--control-height", "--glyph-size-sm"]) {
    assert.match(designStyles, new RegExp(`${token}: calc\\([^)]*var\\(--ui-scale\\)`, "u"), token);
  }

  // Every adjustable region carries its own painted content factor and re-derives
  // the block. The factor already includes the display density, the host factor,
  // the continuous window factor, and the viewport ceiling, so the box and its
  // contents cannot drift apart at a bound.
  assert.match(
    shellStyles,
    /\.region-content-scale\(@scale, @content-scale\) \{\s*--ui-scale: var\(@content-scale, calc\(var\(@scale, 1\) \* var\(--layout-display-scale, 1\)\)\);\s*\.content-scale\(\);/u,
  );
  for (const [selector, variable, contentVariable] of [
    [".shell-body > .redux-toolbar", "--layout-toolbar-scale", "--layout-toolbar-content-scale"],
    [".shell-body > footer", "--layout-statusbar-scale", "--layout-statusbar-content-scale"],
    [
      ".workbench-inspector > .inspector",
      "--layout-inspector-scale",
      "--layout-inspector-content-scale",
    ],
    [".workbench-body > .sidebar", "--layout-sidebar-scale", "--layout-sidebar-content-scale"],
  ]) {
    assert.match(
      shellStyles,
      new RegExp(
        `${selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")} \\{\\s*\\.region-content-scale\\(${variable}, ${contentVariable}\\);`,
        "u",
      ),
      selector,
    );
  }
  // The panel boxes read the same content factor as their contents.
  for (const name of [
    "--layout-toolbar-height",
    "--layout-statusbar-height",
    "--layout-sidebar-width",
  ]) {
    assert.match(
      tokens,
      new RegExp(`${name}: calc\\([^;]*var\\(--layout-[a-z]+-content-scale\\)\\);`, "u"),
      name,
    );
  }
  // The inspector's own minimum and the drawer list follow the clamped factor, so
  // a viewport-capped panel cannot force its contents wider than the track.
  assert.match(
    shellStyles,
    /min-width: calc\(160px \* var\(--layout-inspector-content-scale, 1\)\);/u,
  );

  // A glyph keeps its authored size as data and scales in the stylesheet, so the
  // region decides the painted size instead of a hard-coded inline width.
  assert.match(iconSource, /"--icon-size": `\$\{size\}px`/u);
  assert.doesNotMatch(iconSource, /width: size,/u);
  assert.match(iconStyles, /width: calc\(var\(--icon-size, 18px\) \* var\(--ui-scale, 1\)\);/u);
  assert.match(iconStyles, /height: calc\(var\(--icon-size, 18px\) \* var\(--ui-scale, 1\)\);/u);

  // The toolbar's own cell unit is what sizes its buttons, so it scales too.
  // 36px is the authored desktop density; the glyph fills more than half the
  // cell, which is what keeps the row from reading as loose.
  assert.match(
    toolbarGrid,
    /--tool-cell: calc\(var\(--theme-toolbar-cell, 36px\) \* var\(--ui-scale\)\);/u,
  );
  assert.match(toolbarGrid, /--tool-icon: calc\(16px \* var\(--ui-scale\)\);/u);

  // The rail row grows with its larger glyph instead of clipping it.
  assert.match(railStyles, /height: calc\(41px \* var\(--ui-scale, 1\)\);/u);
  assert.match(railStyles, /min-height: calc\(41px \* var\(--ui-scale, 1\)\);/u);

  // A glyph painted in CSS rather than by the icon set used to drift: a fixed px
  // box does not read `--ui-scale`, so it stayed one size while the icons beside
  // it grew. The simplified-rendering switch draws the shared PNG mask instead,
  // which sizes from `--icon-size` times the region's scale like every other
  // glyph.
  const noiseToggle = read("frontend/screens/editor/toolbar/NoiseRenderingToggle.tsx");
  assert.match(noiseToggle, /<Icon name="noiseOff" size=\{13\} \/>/u);
  assert.doesNotMatch(noiseToggle, /noise-rendering-hatch/u);
  assert.match(iconCatalog, /noiseOff: "icons\/noise_off.png",/u);
});

test("checkbox controls and app toasts follow their painted content scale", () => {
  const checkbox = controlsStyles.match(
    /\.redux-app-root input\[type="checkbox"\] \{([\s\S]*?)\}/u,
  );
  assert.ok(checkbox);
  assert.match(checkbox[1], /width: calc\(20px \* var\(--ui-scale, 1\)\);/u);
  assert.match(checkbox[1], /height: calc\(20px \* var\(--ui-scale, 1\)\);/u);
  const checkBar = controlsStyles.match(/\.redux-check-bar \{([\s\S]*?)\}/u);
  assert.ok(checkBar);
  assert.match(checkBar[1], /inline-size: calc\(10px \* var\(--ui-scale, 1\)\);/u);
  assert.match(checkBar[1], /block-size: calc\(2px \* var\(--ui-scale, 1\)\);/u);

  const toastHost = toastStyles.match(/\.app-toasts \{([\s\S]*?)\}/u);
  assert.ok(toastHost);
  assert.match(toastHost[1], /--ui-scale: var\(--layout-statusbar-content-scale, 1\);/u);
  assert.match(toastHost[1], /\.content-scale\(\);/u);
  assert.match(
    toastHost[1],
    /width: min\(calc\(360px \* var\(--ui-scale\)\), calc\(100vw - 2 \* var\(--space-5\)\)\);/u,
  );
  assert.match(
    toastHost[1],
    /bottom: calc\(var\(--control-height\) \+ var\(--space-2\)\);/u,
    "the scaled tokens re-derive the offset above the status bar",
  );
  const toast = toastStyles.match(/\.toast \{([\s\S]*?)\}/u);
  assert.ok(toast);
  assert.match(toast[1], /max-width: min\(calc\(420px \* var\(--ui-scale\)\), 100%\);/u);
  assert.match(toast[1], /min-height: calc\(38px \* var\(--ui-scale\)\);/u);
  assert.match(
    toast[1],
    /padding: calc\(7px \* var\(--ui-scale\)\) var\(--space-3\) var\(--space-2\);/u,
  );
  assert.match(
    toastStyles,
    /\.toast-media \{[\s\S]*?width: calc\(56px \* var\(--ui-scale\)\);[\s\S]*?height: calc\(36px \* var\(--ui-scale\)\);/u,
  );
});

test("shared controls and region chrome scale their fixed dimensions", () => {
  assert.match(
    controlsStyles,
    /\.redux-app-root \.redux-select-chevron \{[\s\S]*?width: calc\(14px \* var\(--ui-scale, 1\)\);[\s\S]*?height: calc\(14px \* var\(--ui-scale, 1\)\);/u,
  );
  assert.match(
    controlsStyles,
    /\.redux-app-root input\[type="color"\] \{[\s\S]*?width: calc\(28px \* var\(--ui-scale, 1\)\);/u,
  );
  assert.match(
    controlsStyles,
    /input\[type="range"\]\[data-redux-slider="range"\]::-webkit-slider-thumb \{[\s\S]*?width: calc\(12px \* var\(--ui-scale, 1\)\);[\s\S]*?height: calc\(12px \* var\(--ui-scale, 1\)\);/u,
  );
  assert.match(
    iconButtonStyles,
    /\.redux-app-root \.redux-icon-button\.redux-icon-button-small \{[\s\S]*?width: calc\(24px \* var\(--ui-scale, 1\)\);[\s\S]*?height: calc\(24px \* var\(--ui-scale, 1\)\);/u,
  );
  assert.match(
    iconButtonStyles,
    /\.redux-app-root \.redux-icon-button\.redux-icon-button-compact \{[\s\S]*?width: calc\(18px \* var\(--ui-scale, 1\)\);[\s\S]*?height: calc\(18px \* var\(--ui-scale, 1\)\);/u,
  );
  assert.match(
    splitActionStyles,
    /\.redux-split-action-toggle \{[\s\S]*?width: calc\(28px \* var\(--ui-scale, 1\)\);/u,
  );
  assert.match(
    extensionPickerStyles,
    /\.redux-split-action-toggle \{[\s\S]*?width: calc\(28px \* var\(--ui-scale, 1\)\);[\s\S]*?min-width: calc\(28px \* var\(--ui-scale, 1\)\);/u,
  );
  assert.match(
    actionsStyles,
    /\.redux-kbd \{[\s\S]*?line-height: calc\(16px \* var\(--ui-scale, 1\)\);/u,
  );
  assert.match(
    toolbarStyles,
    /\.redux-toolbar-slot \{[\s\S]*?height: calc\(28px \* var\(--ui-scale, 1\)\);/u,
  );
  assert.match(
    sidebarStyles,
    /\.redux-sidebar-badge \{[\s\S]*?min-width: calc\(17px \* var\(--ui-scale, 1\)\);[\s\S]*?height: calc\(17px \* var\(--ui-scale, 1\)\);/u,
  );
  assert.match(
    chartProgressStyles,
    /\.scrubber-spectrum-window \{[\s\S]*?top: calc\(16px \* var\(--ui-scale, 1\)\);[\s\S]*?height: calc\(100% - 16px \* var\(--ui-scale, 1\)\);/u,
  );
});
