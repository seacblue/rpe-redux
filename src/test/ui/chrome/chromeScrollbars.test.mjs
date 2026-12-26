/** The toolbar and rail share edge chevrons while both keep reachable scrolling. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const toolbarSource = read("frontend/chrome/toolbar/Toolbar.tsx");
const controlsSource = read("frontend/chrome/toolbar/ToolbarScrollControls.tsx");
const toolbarStyles = read("frontend/chrome/toolbar/toolbar.less");
const sidebarStyles = read("frontend/chrome/sidebar/sidebar.less");
const sidebarSource = read("frontend/chrome/sidebar/Sidebar.tsx");
const sidebarScrollSource = read("frontend/chrome/sidebar/SidebarScrollArea.tsx");
const progressStyles = read("frontend/chrome/transport/chartProgress.less");
const appStyles = read("frontend/app/appStyles.less");

test("the toolbar exposes left and right chevrons when it overflows", () => {
  assert.match(toolbarSource, /<ToolbarScrollControls toolbarRef=\{toolbarRef\}/u);
  assert.match(controlsSource, /icon="chevronLeft"/u);
  assert.match(controlsSource, /icon="chevronRight"/u);
  assert.match(controlsSource, /chrome\.toolbar\.scrollStart/u);
  assert.match(controlsSource, /chrome\.toolbar\.scrollEnd/u);
  assert.match(toolbarStyles, /redux-toolbar-scroll-affordance/u);
  assert.match(toolbarStyles, /\.is-start \{/u);
  assert.match(toolbarStyles, /\.is-end \{/u);
});

test("the toolbar rows stay synchronized behind the chevrons", () => {
  assert.match(controlsSource, /calculateSharedScrollCompensation/u);
  assert.match(controlsSource, /synchronizeToolbarScrollPosition/u);
  assert.match(controlsSource, /scrollToolbarRows\(toolbarRef\.current/u);
  assert.match(controlsSource, /scrollTo\(\{ left: target, behavior: uiScrollBehavior\(\) \}\)/u);
  assert.match(toolbarSource, /data-toolbar-overflow=/u);
  assert.match(toolbarStyles, /overflow-x: auto;/u);
  assert.match(toolbarStyles, /scrollbar-width: none;/u);
  assert.match(toolbarStyles, /\.redux-toolbar-line::-webkit-scrollbar \{/u);
  assert.equal(existsSync(new URL("frontend/chrome/toolbar/ToolbarScrollbar.tsx", root)), false);
  assert.equal(existsSync(new URL("frontend/chrome/toolbar/toolbarScrollbar.less", root)), false);
  assert.doesNotMatch(appStyles, /toolbarScrollbar\.less/u);
});

test("the wheel moves the toolbar along its own axis", () => {
  // A horizontal run has no vertical scroll to give a normal wheel to.
  assert.match(toolbarSource, /node\.addEventListener\("wheel", onWheel, \{ passive: false \}\)/u);
  assert.match(toolbarSource, /line\.scrollLeft \+= delta;/u);
});

test("a shorter row is given the longer row's range", () => {
  // Without the placeholder a short row cannot reach the position the chevrons mean.
  assert.match(
    controlsSource,
    /line\.style\.setProperty\("--toolbar-scroll-extra", `\$\{compensation\[index\]\}px`\)/u,
  );
  assert.match(toolbarStyles, /flex: 0 0 var\(--toolbar-scroll-extra, 0px\);/u);
});

test("the rail scrolls without reserving native scrollbar width", () => {
  const section = sidebarStyles.match(/\.sidebar-content \{([\s\S]*?)\n\}/u)?.[1] ?? "";
  assert.match(section, /overflow-y: auto;/u);
  assert.match(section, /scrollbar-width: none;/u);
  assert.match(section, /&::-webkit-scrollbar \{[\s\S]*?display: none;/u);
  assert.match(sidebarScrollSource, /redux-sidebar-scroll-thumb/u);
  assert.match(sidebarScrollSource, /onPointerDown=\{beginThumbDrag\}/u);
});

test("the rail scrollbar is an overlay thumb in the trailing inset", () => {
  const section = sidebarStyles.match(/\.redux-sidebar-scroll-thumb \{([\s\S]*?)\n\}/u)?.[1] ?? "";
  assert.match(section, /position: absolute;/u);
  assert.match(section, /width: var\(--sidebar-scrollbar-width\);/u);
  assert.match(section, /pointer-events: none;/u);
  assert.match(sidebarStyles, /\.redux-sidebar-scroll-thumb\[data-visible="true"\]/u);
  assert.match(sidebarStyles, /\.redux-sidebar-scroll-thumb\[data-dragging="true"\]/u);
});

test("rail entries keep their vertical rhythm without a scrollbar inset", () => {
  const section = sidebarStyles.match(/\.sidebar-content \{([\s\S]*?)\n\}/u)?.[1] ?? "";
  assert.match(section, /display: flex;/u);
  assert.match(section, /flex-direction: column;/u);
  assert.match(section, /gap: var\(--sidebar-item-gap\);/u);
  assert.match(sidebarStyles, /--sidebar-item-gap: calc\(/u);
  assert.match(sidebarStyles, /--sidebar-rail-slot: calc\(40\.25px \* var\(--ui-scale\)\);/u);
  assert.match(section, /padding: 0;/u);
  assert.match(sidebarStyles, /\.sidebar-content > \.sidebar-item \{[\s\S]*?margin-inline: auto;/u);
});

test("rail overflow adds smooth top and bottom chevrons with edge fades", () => {
  assert.match(sidebarSource, /<SidebarScrollArea contentRef=\{contentRef\}>/u);
  assert.match(sidebarScrollSource, /readSidebarOverflowState/u);
  assert.match(sidebarScrollSource, /icon="chevronUp"/u);
  assert.match(sidebarScrollSource, /icon="chevronDown"/u);
  assert.match(sidebarScrollSource, /chrome\.sidebar\.scrollStart/u);
  assert.match(sidebarScrollSource, /chrome\.sidebar\.scrollEnd/u);
  assert.match(sidebarScrollSource, /behavior: uiScrollBehavior\(\)/u);
  assert.match(sidebarScrollSource, /data-sidebar-scroll-start=/u);
  assert.match(sidebarScrollSource, /data-sidebar-scroll-end=/u);
  assert.match(sidebarStyles, /redux-sidebar-scroll-affordance/u);
  assert.match(sidebarStyles, /data-sidebar-scroll-start="true"/u);
  assert.match(sidebarStyles, /data-sidebar-scroll-end="true"/u);
  assert.match(sidebarStyles, /mask-image: linear-gradient/u);
});

test("rail scroll chevrons match the toolbar edge fade and hover feedback", () => {
  assert.match(
    sidebarStyles,
    /--sidebar-scroll-edge: color-mix\(in srgb, var\(--foreground\) 50%, transparent\);/u,
  );
  assert.match(sidebarStyles, /--sidebar-scroll-ink: var\(--foreground\);/u);
  assert.match(
    sidebarStyles,
    /\.redux-sidebar-scroll-affordance\.is-start::before \{[^}]*linear-gradient\([\s\S]*?var\(--sidebar-scroll-edge\) 0%,\s*transparent 100%/u,
  );
  assert.match(
    sidebarStyles,
    /\.redux-sidebar-scroll-affordance\.is-end::before \{[^}]*linear-gradient\([\s\S]*?var\(--sidebar-scroll-edge\) 0%,\s*transparent 100%/u,
  );
  assert.match(
    sidebarStyles,
    /\.redux-sidebar-scroll-affordance:hover:not\(:disabled\) \{\s*color: var\(--sidebar-scroll-ink\);/u,
  );
});

test("the progress card fits the toolbar at every scale", () => {
  // A floor on any track or on the scrub wrap clips the card once the toolbar is
  // scaled down; every track follows the frame's inner height instead.
  const barSection =
    toolbarStyles.match(/\.transport-host \.redux-status-card \{([\s\S]*?)\n\}/u)?.[1] ?? "";
  assert.match(barSection, /grid-template-rows: minmax\(0, 1fr\) auto auto;/u);
  assert.match(barSection, /min-height: 0;/u);
  assert.doesNotMatch(toolbarStyles, /min-height: 48px;/u);
  assert.doesNotMatch(toolbarStyles, /minmax\((?:30|38)px, 1fr\)/u);
  assert.doesNotMatch(progressStyles, /min-height: 48px;/u);
  assert.doesNotMatch(progressStyles, /minmax\(40px, 1fr\)/u);
});
