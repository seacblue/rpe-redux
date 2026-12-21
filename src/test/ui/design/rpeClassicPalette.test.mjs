/** Calibrated RPE Classic field and signal colours plus the shared disabled tokens. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const theme = JSON.parse(read("assets/themes/rpe-classic/package.json"));
const tokens = read("design/styles/tokens.less");
const colorTokens = read("core/theme/colorTokens.ts");
const controls = read("design/controls/controls.less");
const select = read("design/components/select/select.less");
const splitAction = read("design/components/splitAction/splitAction.less");
const focusPolicy = read("design/styles/index.less");
const surfaceVariants = read("frontend/app/surfaceVariants.less");

test("RPE Classic keeps the measured field greys and signal colours", () => {
  const colors = theme.colors;
  assert.equal(colors["--field-surface"], "#cfd5d7");
  assert.equal(colors["--field-surface-disabled"], "#4f5458");
  assert.equal(colors["--field-ink"], "#000000");
  assert.equal(colors["--field-ink-disabled"], "#000000");
  assert.equal(colors["--field-border"], "transparent");
  assert.equal(colors["--field-border-disabled"], "transparent");
  assert.equal(colors["--field-border-focus"], "#ffe066");
  assert.equal(colors["--focus-ring"], "#ffe066");
  assert.equal(colors["--accent"], "#ffe066");
  assert.equal(colors["--danger"], "#c80000");
  assert.equal(colors["--danger-fatal"], "#c80000");
  assert.equal(colors["--playing-indicator"], "#00c800");
  assert.equal(colors["--loading"], "#00c800");
});

test("RPE Classic paints full-beat lines red and every other grid line green", () => {
  const colors = theme.colors;
  assert.equal(colors["--grid-major"], "#c80000");
  assert.equal(colors["--grid-minor"], "#00c800");
  for (const denominator of [2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64]) {
    assert.equal(
      colors[`--grid-subdivision-${denominator}`],
      "#00c800",
      `subdivision ${denominator} uses the subdivision green`,
    );
  }
});

test("disabled field border and ink are published theme tokens with legacy defaults", () => {
  assert.match(colorTokens, /"--field-border-disabled"/u);
  assert.match(colorTokens, /"--field-ink-disabled"/u);
  assert.match(tokens, /--field-border-disabled: var\(--edge-divider\);/u);
  assert.match(tokens, /--field-ink-disabled: var\(--field-placeholder\);/u);
  assert.match(
    controls,
    /:disabled,\s*\.redux-app-root select:disabled,\s*\.redux-app-root textarea:disabled \{[\s\S]*?background: var\(--field-surface-disabled\);[\s\S]*?border-color: var\(--field-border-disabled\);[\s\S]*?color: var\(--field-ink-disabled\);/u,
  );
  assert.match(
    select,
    /\.redux-multi-select-trigger:disabled \{[\s\S]*?background: var\(--field-surface-disabled\);[\s\S]*?border-color: var\(--field-border-disabled\);[\s\S]*?color: var\(--field-ink-disabled\);/u,
  );
  assert.match(splitAction, /&:disabled \{\s*color: var\(--field-ink-disabled\);/u);
});

test("clicked fields keep a token ring and single-cell rail triggers stay transparent", () => {
  assert.match(
    focusPolicy,
    /:root\[data-input-mode="pointer"\][\s\S]*?:is\(input, select, textarea\):focus[\s\S]*?outline: 2px solid var\(--field-border-focus\);[\s\S]*?outline-offset: 1px;/u,
  );
  assert.match(
    surfaceVariants,
    /\[data-surface-cells="single"\][\s\S]*?> \.surface-rail-field-trigger \{[\s\S]*?background: transparent;[\s\S]*?--icon-color: currentColor;[\s\S]*?box-shadow: none;/u,
  );
  assert.match(surfaceVariants, /\.redux-transport-dock \{[\s\S]*?flex-direction: column;/u);
});
