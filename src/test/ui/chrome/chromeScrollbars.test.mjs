/** The toolbar and rail share edge chevrons while both keep reachable scrolling. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const toolbarSource = read("frontend/chrome/toolbar/Toolbar.tsx");
const controlsSource = read("frontend/chrome/toolbar/ToolbarScrollControls.tsx");
const sidebarSource = read("frontend/chrome/sidebar/Sidebar.tsx");
const sidebarScrollSource = read("frontend/chrome/sidebar/SidebarScrollArea.tsx");
const sidebarStyles = read("frontend/chrome/sidebar/sidebar.less");

test("the toolbar exposes left and right chevrons when it overflows", () => {
  assert.match(toolbarSource, /<ToolbarScrollControls toolbarRef=\{toolbarRef\}/u);
  assert.match(controlsSource, /icon="chevronLeft"/u);
  assert.match(controlsSource, /icon="chevronRight"/u);
  assert.match(controlsSource, /chrome\.toolbar\.scrollStart/u);
  assert.match(controlsSource, /chrome\.toolbar\.scrollEnd/u);
});

test("the toolbar rows stay synchronized behind the chevrons", () => {
  assert.match(controlsSource, /calculateSharedScrollCompensation/u);
  assert.match(controlsSource, /synchronizeToolbarScrollPosition/u);
  assert.match(controlsSource, /scrollToolbarRows\(toolbarRef\.current/u);
  assert.match(controlsSource, /scrollTo\(\{ left: target, behavior: "smooth" \}\)/u);
  assert.match(toolbarSource, /data-toolbar-overflow=/u);
  assert.equal(existsSync(new URL("frontend/chrome/toolbar/ToolbarScrollbar.tsx", root)), false);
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
  assert.match(sidebarScrollSource, /redux-sidebar-scroll-thumb/u);
  assert.match(sidebarScrollSource, /onPointerDown=\{beginThumbDrag\}/u);
});

test("rail overflow adds smooth top and bottom chevrons with edge fades", () => {
  assert.match(
    sidebarSource,
    /<SidebarScrollArea contentRef=\{contentRef\} overlayHost=\{overlayHost\}>/u,
  );
  assert.match(sidebarScrollSource, /readSidebarOverflowState/u);
  assert.match(sidebarScrollSource, /icon="chevronUp"/u);
  assert.match(sidebarScrollSource, /icon="chevronDown"/u);
  assert.match(sidebarScrollSource, /chrome\.sidebar\.scrollStart/u);
  assert.match(sidebarScrollSource, /chrome\.sidebar\.scrollEnd/u);
  assert.match(sidebarScrollSource, /behavior: "smooth"/u);
  assert.match(sidebarScrollSource, /data-sidebar-scroll-start=/u);
  assert.match(sidebarScrollSource, /data-sidebar-scroll-end=/u);
});

test("rail chevrons belong to the outer sidebar and span its edges", () => {
  assert.match(sidebarScrollSource, /createPortal\(/u);
  assert.match(sidebarSource, /overlayHost=\{overlayHost\}/u);
  const affordanceStart = sidebarStyles.slice(
    sidebarStyles.indexOf(".redux-app-root .sidebar .redux-sidebar-scroll-affordance {"),
  );
  const affordance = affordanceStart.slice(0, affordanceStart.indexOf("}"));
  assert.match(affordance, /left: 0;/u);
  assert.match(affordance, /right: 0;/u);
  assert.match(affordance, /width: 100%;/u);
  assert.doesNotMatch(affordance, /--sidebar-peek-content-width/u);
  assert.match(
    sidebarStyles,
    /\.sidebar:has\(> \.redux-sidebar-scroll-affordance\.is-end\.is-visible\)[\s\S]*?\.sidebar-audio-volume \{\s*visibility: hidden;/u,
  );
});
