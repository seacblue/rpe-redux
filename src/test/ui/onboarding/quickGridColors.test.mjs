/** Third first-run step offers independent timeline grid color presets. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  FIRST_RUN_GRID_COLOR_PRESETS,
  firstRunGridPresetFor,
} from "../../../frontend/onboarding/quickGridColors.ts";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("the grid color step offers Classic and RPE Classic independently of the theme", () => {
  assert.deepEqual([...FIRST_RUN_GRID_COLOR_PRESETS], ["classic", "rpe-classic"]);
  assert.equal(firstRunGridPresetFor("rpe-classic"), "rpe-classic");
  assert.equal(firstRunGridPresetFor("unknown"), "classic");
  const form = read("frontend/onboarding/QuickGridColorForm.tsx");
  assert.match(form, /data-grid-preset=\{preset\}/u);
  assert.match(form, /timelineGridPresetColor\(preset, row\.denominator\)/u);
  assert.match(form, /role="radiogroup"/u);
  assert.match(form, /aria-checked=\{value === preset\}/u);
  assert.match(form, /current: 3, total: 3/u);
  assert.match(form, /onboarding\.gridColors\.rpeDescription/u);
  const host = read("frontend/onboarding/OnboardingHost.tsx");
  assert.match(
    host,
    /<QuickGridColorForm value=\{quickGridPreset\} onChange=\{setQuickGridPreset\} \/>/u,
  );
  assert.match(host, /applyTimelineGridColorPreset\(quickGridPreset\)/u);
  const css = read("frontend/onboarding/onboarding.less");
  assert.match(css, /\.redux-onboarding-grid \{/u);
  assert.match(css, /\.redux-onboarding-grid-preview \{[\s\S]*?aspect-ratio: 16 \/ 9;/u);
});

test("the RPE Classic preview draws one four-subdivision beat with five lines", () => {
  const form = read("frontend/onboarding/QuickGridColorForm.tsx");
  const preview = form.match(/const PREVIEW_LINES[\s\S]*?\];/u)?.[0] ?? "";
  assert.equal((preview.match(/\{ y: \d+/gu) ?? []).length, 5);
  assert.deepEqual(
    [...preview.matchAll(/y: (\d+), denominator: "(\d+)"/gu)].map((match) => [
      Number(match[1]),
      match[2],
    ]),
    [
      [10, "1"],
      [30, "4"],
      [50, "2"],
      [70, "4"],
      [90, "1"],
    ],
  );
  assert.match(
    read("i18n/messages/zh/workspace.ts"),
    /"onboarding\.gridColors\.rpeDescription": "用你最熟悉的方案创作。"/u,
  );
  assert.match(
    read("i18n/messages/en/workspace.ts"),
    /"onboarding\.gridColors\.rpeDescription":\s*"Create with the approach you know best\."/u,
  );
});

test("onboarding and update slides share the large WizardNav footer", () => {
  const nav = read("design/components/wizardNav/WizardNav.tsx");
  assert.match(nav, /className="redux-wizard-nav"/u);
  assert.match(nav, /className="redux-wizard-nav-button is-back"/u);
  assert.match(nav, /className="redux-wizard-nav-button is-next"/u);
  assert.match(nav, /name="chevronLeft"/u);
  assert.match(nav, /name="chevronRight"/u);
  const host = read("frontend/onboarding/OnboardingHost.tsx");
  assert.match(host, /<WizardNav[\s\S]*?backDisabled=\{wizardStepIndex === 0\}/u);
  assert.doesNotMatch(host, /redux-onboarding-nav/u);
  const css = read("design/components/wizardNav/wizardNav.less");
  assert.match(
    css,
    /\.redux-wizard-nav \{[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/u,
  );
  assert.match(css, /\.redux-wizard-nav-button \{[\s\S]*?min-height: var\(--control-height-lg\);/u);
  assert.match(read("design/styles/index.less"), /wizardNav\/wizardNav\.less/u);
});
