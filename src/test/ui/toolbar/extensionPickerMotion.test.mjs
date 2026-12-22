/** All dropdown popups share region typography, the design popup motion, and scaling. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("SplitSelect owns the reusable split trigger, listbox presence, keyboard, and scale", () => {
  const split = read("design/components/select/SplitSelect.tsx");
  assert.match(split, /export function SplitSelect\(/u);
  assert.match(split, /usePresence\(open, SPLIT_SELECT_EXIT_MS\)/u);
  assert.match(split, /useAnchoredPopover\(\{/u);
  assert.match(split, /useListbox\(\{/u);
  assert.match(split, /matchAnchorWidth = true/u);
  assert.match(split, /getComputedStyle\(anchor\)\.getPropertyValue\("--ui-scale"\)/u);
  assert.match(split, /idPrefix: `\$\{resolvedPopupId\}-option`/u);
  assert.match(split, /\.\.\.popover\.style, "--ui-scale": uiScale/u);
  assert.match(split, /redux-control-popup redux-split-select-popup/u);
  assert.match(split, /data-state=\{presence\.closing \? "closing" : "open"\}/u);
  assert.match(
    split,
    /className="redux-split-select-list"[\s\S]*?role="listbox"[\s\S]*?\{\.\.\.listbox\.listProps\}/u,
  );
  assert.match(split, /className="redux-select-option redux-split-select-option"/u);
  assert.match(split, /\{\.\.\.option\.data\}/u);
  assert.match(
    split,
    /useLayoutEffect\(\(\) => \{[\s\S]*?listRef\.current\?\.focus\(\{ preventScroll: true \}\);/u,
  );
  const css = read("design/components/select/splitSelect.less");
  assert.match(css, /\.redux-split-select-popup \{\s*\.content-scale\(\);/u);
  assert.match(
    css,
    /max-height: min\(calc\(440px \* var\(--ui-scale, 1\)\), calc\(100vh - 24px\)\);/u,
  );
  assert.match(css, /\.redux-split-select-list \{[\s\S]*?overflow-y: auto;/u);
});

test("ExtensionPicker is a thin consumer of SplitSelect instead of a custom popup", () => {
  const picker = read("frontend/screens/editor/toolbar/ExtensionPicker.tsx");
  assert.match(
    picker,
    /import \{[\s\S]*?SplitSelect,[\s\S]*?\} from "\.\.\/\.\.\/\.\.\/\.\.\/design\/components\/select\/SplitSelect\.tsx";/u,
  );
  assert.match(picker, /const options: readonly SplitSelectOption\[\] = actions\.map/u);
  assert.match(picker, /<SplitSelect\s+className=\{`redux-extension-picker/u);
  assert.match(
    picker,
    /onAction=\{\(controls\) => \{\s*if \(compact\) \{\s*controls\.toggle\(\);/u,
  );
  assert.match(picker, /controls\.close\(\);\s*execute\(selected\.script, selected\.label, t\);/u);
  assert.match(picker, /"data-script": script\.id,/u);
  assert.doesNotMatch(
    picker,
    /createPortal|useAnchoredPopover|usePresence|useListbox|redux-extension-picker-popup/u,
  );
  const css = read("frontend/screens/editor/toolbar/extensionPicker.less");
  assert.doesNotMatch(css, /\.redux-extension-picker-(popup|option|empty)/u);
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\) \{\s*\.redux-extension-picker-name\.is-overflowing > span \{\s*animation: none;/u,
  );
});

test("standard Select dropdowns derive their typography and row size from the anchor region scale", () => {
  const popup = read("design/controls/SelectPopup.tsx");
  assert.match(popup, /getComputedStyle\(element\)\.getPropertyValue\("--ui-scale"\)/u);
  assert.match(popup, /const uiFactor = Number\.parseFloat\(uiScale\) \|\| 1;/u);
  assert.match(popup, /"--ui-scale": uiScale,/u);
  assert.match(popup, /uiFactor;/u);
  const css = read("design/controls/controls.less");
  assert.match(css, /\.redux-select-popup \{\s*\.content-scale\(\);/u);
  assert.match(css, /max-height: calc\(280px \* var\(--ui-scale, 1\)\);/u);
  assert.match(
    css,
    /\.redux-select-option\[data-has-preview="true"\] \{[\s\S]*?min-height: calc\(76px \* var\(--ui-scale, 1\)\);/u,
  );
  assert.match(
    css,
    /\.redux-select-option-preview \{[\s\S]*?width: calc\(104px \* var\(--ui-scale, 1\)\);[\s\S]*?height: calc\(65px \* var\(--ui-scale, 1\)\);/u,
  );
  const multi = read("design/components/select/MultiSelect.tsx");
  assert.match(multi, /getComputedStyle\(triggerRef\.current\)\.getPropertyValue\("--ui-scale"\)/u);
  assert.match(multi, /"--ui-scale": uiScale,/u);
  assert.match(
    read("design/components/select/select.less"),
    /\.redux-multi-select-options \{\s*\.content-scale\(\);/u,
  );
});
