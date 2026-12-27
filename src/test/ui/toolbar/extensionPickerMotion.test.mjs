/** All dropdown popups share region typography, the design popup motion, and scaling. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("SplitSelect owns the reusable split trigger, listbox presence, and keyboard", () => {
  const split = read("design/components/select/SplitSelect.tsx");
  assert.match(split, /export function SplitSelect\(/u);
  assert.match(split, /usePresence\(open, SPLIT_SELECT_EXIT_MS\)/u);
  assert.match(split, /useAnchoredPopover\(\{/u);
  assert.match(split, /useListbox\(\{/u);
  assert.match(split, /idPrefix: `\$\{resolvedPopupId\}-option`/u);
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
});
