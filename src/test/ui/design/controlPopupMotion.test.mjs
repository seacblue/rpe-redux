/** Native-select and other control popups keep an exit presence like multi-select. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("control popups stay mounted for one exit pass and expose their closing state", () => {
  const host = read("design/controls/ControlHost.tsx");
  assert.match(host, /const POPUP_EXIT_MS = 180;/u);
  assert.match(host, /const open = Boolean\(popup && attached\);/u);
  assert.match(host, /usePresence\(open, POPUP_EXIT_MS\)/u);
  assert.match(host, /const displayed = popup \?\? retainedPopup;/u);
  const actions = read("design/controls/controlActions.ts");
  assert.match(actions, /const retainedPopup = createValue<ControlPopupState \| null>/u);
  assert.match(
    actions,
    /export function openPopup\(next: ControlPopupState\): void \{\s*retainedPopup\.set\(next\);/u,
  );
  assert.match(host, /const motionState = open \? "open" : "closing";/u);
  for (const component of ["SelectPopup", "ColorPopup", "StepperPopup"]) {
    assert.match(
      host,
      new RegExp(
        `<${component} key=\\{displayed\\.seq\\} state=\\{displayed\\} motionState=\\{motionState\\} />`,
        "u",
      ),
    );
  }
  assert.match(read("design/controls/SelectPopup.tsx"), /data-state=\{motionState\}/u);
  assert.match(read("design/controls/ColorPopup.tsx"), /data-state=\{motionState\}/u);
  assert.match(read("design/controls/StepperPopup.tsx"), /data-state=\{motionState\}/u);
  assert.match(
    read("design/components/floatingPanel/FloatingPanel.tsx"),
    /data-state=\{dataState\}/u,
  );
});

test("closing control popups use the shared overlay exit easing and reduced-motion escape", () => {
  const css = read("design/controls/controls.less");
  assert.match(
    css,
    /\.redux-control-popup:not\(\.redux-multi-select-options\)\[data-state="closing"\],\s*\.redux-floating-panel\[data-state="closing"\]\s*\{[^}]*pointer-events: none;[^}]*animation: redux-control-out var\(--design-dur-overlay\) var\(--design-ease-exit\) both;/u,
  );
  assert.match(
    css,
    /@keyframes redux-control-out\s*\{[\s\S]*?opacity: 0;[\s\S]*?scale\(calc\(var\(--redux-control-scale, 1\) \* 0\.97\)\);/u,
  );
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.redux-control-popup:not\(\.redux-multi-select-options\)\[data-state="closing"\],\s*\.redux-floating-panel\[data-state="closing"\]\s*\{\s*animation: none;/u,
  );
});
