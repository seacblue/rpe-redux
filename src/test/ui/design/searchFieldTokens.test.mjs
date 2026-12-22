/** The composite search field shell follows the theme's text-field tokens. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const searchField = read("design/components/input/searchField.less");

test("the search field shell paints with the active theme field tokens", () => {
  assert.match(
    searchField,
    /\.redux-search-field \{[\s\S]*?border: 1px solid var\(--field-border\);[\s\S]*?background: var\(--field-surface\);[\s\S]*?color: var\(--field-placeholder\);/u,
  );
  assert.match(
    searchField,
    /&:focus-within \{\s*border-color: var\(--field-border-focus\);\s*background: var\(--field-surface\);\s*color: var\(--field-ink\);\s*box-shadow: 0 0 0 2px var\(--focus-ring\);\s*\}/u,
  );
  assert.match(
    searchField,
    /\.redux-search-field \.redux-search-field-input \{[\s\S]*?background: transparent;[\s\S]*?color: var\(--field-ink\);/u,
  );
  assert.doesNotMatch(
    searchField,
    /background: var\(--surface-(?:raised|hover)\)|color: var\(--foreground(?:-muted)?\)/u,
  );
});
