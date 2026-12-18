/** Guards the shared visual contract for incomplete forms and validation feedback. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const controls = read("design/controls/controls.less");
const actions = read("design/actions.less");
const roomPanel = read("frontend/screens/editor/workspace/collaboration/RoomPanel.tsx");
const welcomeJoin = read("frontend/screens/welcome/WelcomeJoin.tsx");
const validationGatedSurfaces = [
  [
    "frontend/chrome/transport/JumpToTimeDialog.tsx",
    /data-validation-state=\{submitIncomplete \? "incomplete" : undefined\}/u,
  ],
  [
    "frontend/screens/editor/inspector/curveNotes/CurvePanel.tsx",
    /data-validation-state=\{submitIncomplete \? "incomplete" : undefined\}/u,
  ],
  [
    "frontend/screens/editor/inspector/scripts/ParameterForm.tsx",
    /data-validation-state=\{submitIncomplete \? "incomplete" : undefined\}/u,
  ],
  [
    "frontend/screens/settings/extensions/ExtensionInstallDialog.tsx",
    /data-validation-state=\{!consent\.ok \? "incomplete" : undefined\}/u,
  ],
  [
    "frontend/screens/settings/files/FilesDataBackup.tsx",
    /data-validation-state=\{parts\.length === 0 \? "incomplete" : undefined\}/u,
  ],
  [
    "frontend/screens/editor/workspace/timingDetection/TimingDetectionHost.tsx",
    /data-validation-state=\{applyIncomplete \? "incomplete" : undefined\}/u,
  ],
];

test("validation flashes return to the resting field edge without a white stop", () => {
  const start = controls.indexOf("@keyframes redux-validation-flash");
  const end = controls.indexOf(".redux-app-root :is(input", start);
  const flash = controls.slice(start, end);
  assert.match(flash, /100%\s*\{[\s\S]*?border-color: var\(--edge-control\);/u);
  assert.doesNotMatch(flash, /border-color: var\(--foreground\);/u);
});

test("danger validation tooltips use the shared 2px edge on body and arrow", () => {
  assert.match(actions, /&\[data-tone="danger"\] \{\s*border-width: 2px;/u);
  assert.match(
    actions,
    /\.redux-rich-tooltip\[data-tone="danger"\]::before \{\s*border-width: 2px;/u,
  );
});

test("incomplete collaboration forms keep their action clickable with the quiet fill", () => {
  assert.match(
    actions,
    /\.redux-button-solid\[data-validation-state="incomplete"\]:not\(:disabled\)/u,
  );
  assert.match(
    roomPanel,
    /data-validation-state=\{createIncomplete \? "incomplete" : undefined\}/u,
  );
  assert.match(roomPanel, /data-validation-state=\{joinIncomplete \? "incomplete" : undefined\}/u);
  assert.doesNotMatch(roomPanel, /disabled=\{createIncomplete\}/u);
  assert.match(
    welcomeJoin,
    /data-validation-state=\{submitIncomplete \? "incomplete" : undefined\}/u,
  );
});

test("representative validation-gated submit surfaces use the same incomplete contract", () => {
  for (const [path, pattern] of validationGatedSurfaces) {
    const source = read(path);
    assert.match(source, pattern, `${path} paints invalid forms as incomplete`);
    assert.doesNotMatch(
      source,
      /disabled=\{(?:submitIncomplete|applyIncomplete|!consent\.ok|parts\.length === 0)\}/u,
      `${path} keeps invalid submission clickable`,
    );
  }
});
