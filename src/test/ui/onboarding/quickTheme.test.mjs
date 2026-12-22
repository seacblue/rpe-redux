/** First-run wizard: three steps, theme and grid choices, and persisted selection. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FIRST_RUN_THEMES, firstRunThemeFor } from "../../../frontend/onboarding/quickTheme.ts";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("the theme step offers the normal and RPE classic themes", () => {
  assert.deepEqual([...FIRST_RUN_THEMES], ["dark", "rpe-classic"]);
  assert.equal(firstRunThemeFor("dark"), "dark");
  assert.equal(firstRunThemeFor("rpe-classic"), "rpe-classic");
  assert.equal(firstRunThemeFor("some-user-theme"), "dark");
});

test("first-run setup advances from preferences to theme and back", () => {
  const host = read("frontend/onboarding/OnboardingHost.tsx");
  assert.match(
    host,
    /preferenceStep === "preferences" \? "theme" : preferenceStep === "theme" \? "grid" : null/u,
  );
  assert.match(host, /preferenceStep === "grid" \? "theme" : "preferences"/u);
  assert.match(host, /onboarding\.preferences\.next/u);
  assert.match(host, /onboarding\.preferences\.back/u);
  assert.match(host, /onboarding\.preferences\.finish/u);
  assert.match(host, /<WizardNav/u);
  assert.match(host, /backDisabled=\{wizardStepIndex === 0\}/u);
  assert.match(host, /label=\{t\("onboarding\.preferences\.title"\)\}/u);
  assert.match(host, /<QuickThemeForm value=\{quickTheme\} onChange=\{setQuickTheme\} \/>/u);
  assert.match(host, /setActiveTheme\(quickTheme\)/u);
  assert.match(
    host,
    /<QuickGridColorForm value=\{quickGridPreset\} onChange=\{setQuickGridPreset\} \/>/u,
  );
  assert.match(host, /applyTimelineGridColorPreset\(quickGridPreset\)/u);
  assert.match(host, /preferenceStep === "grid" \? "theme" : "preferences"/u);
  assert.match(host, /preferenceStep === "theme" \? "grid" : null/u);
  const prefs = read("frontend/onboarding/QuickPreferencesForm.tsx");
  assert.match(prefs, /current: 1, total: 3/u);
  const form = read("frontend/onboarding/QuickThemeForm.tsx");
  assert.match(form, /current: 2, total: 3/u);
  assert.match(form, /role="radiogroup"/u);
  assert.match(form, /aria-checked=\{value === id\}/u);
  assert.match(form, /data-theme-option=\{id\}/u);
  assert.match(form, /themePreviewDataUrl/u);
  const basic = read("frontend/onboarding/QuickPreferencesForm.tsx");
  const onboardingStyles = read("frontend/onboarding/onboarding.less");
  assert.match(basic, /t\("onboarding\.preferences\.basicTitle"\)/u);
  assert.ok(!basic.includes("redux-onboarding-preference-ratio"));
  assert.ok(!onboardingStyles.includes("redux-onboarding-preference-ratio"));
  assert.match(
    basic,
    /<div className="redux-onboarding-preference-sliders">[\s\S]*?htmlFor="onboarding-preview-ratio"[\s\S]*?<\/div>\s*<\/section>/u,
  );
});
