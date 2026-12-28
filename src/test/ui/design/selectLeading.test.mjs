/** Design Select owns optional leading glyphs, option previews, and icon-led option rows. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const exists = (path) => existsSync(new URL(path, root));

test("Select exposes its leading slot without forwarding it to the native element", () => {
  const select = read("design/components/select/Select.tsx");
  assert.match(
    select,
    /export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement>/u,
  );
  assert.match(select, /leading\?: ReactNode;/u);
  assert.match(select, /\{ className = "", textAlign = "left", title, leading, \.\.\.props \}/u);
  assert.match(
    select,
    /const hasLeading = leading !== undefined && leading !== null && leading !== false;/u,
  );
  assert.match(
    select,
    /className=\{`redux-select-shell\$\{hasLeading \? " has-leading" : ""\}`\}/u,
  );
  assert.match(
    select,
    /<span className="redux-select-leading" aria-hidden="true">\s*\{leading\}\s*<\/span>/u,
  );
  assert.match(select, /openControlSelect\(select\)/u);
  assert.doesNotMatch(select, /popupFooter/u);
});

test("the design select popup owns its list, option icons, live options, and motion", () => {
  const popup = read("design/controls/SelectPopup.tsx");
  const controls = read("design/controls/controls.less");
  assert.match(popup, /className="redux-select-popup-list"[\s\S]*?role="listbox"/u);
  assert.doesNotMatch(popup, /state\.footer|redux-select-popup-footer/u);
  assert.match(popup, /icon: option\.dataset\.selectIcon \?\? ""/u);
  assert.match(popup, /className="redux-select-option-icon"/u);
  assert.match(popup, /new MutationObserver\(\(\) =>/u);
  assert.match(popup, /observer\.observe\(element, \{/u);
  assert.match(popup, /data-state=\{motionState\}/u);
  assert.doesNotMatch(controls, /redux-select-popup-footer/u);
});

test("the judge-line texture field is a Select and the custom picker is gone", () => {
  assert.equal(exists("frontend/screens/global/sections/lines/TexturePicker.tsx"), false);
  const panel = read("frontend/screens/global/sections/lines/LinePanel.tsx");
  assert.doesNotMatch(panel, /TexturePicker|TextureField|TextureBrowser|textureBrowserOpen/u);
  assert.match(panel, /const textureLeading = selectedTexture\?\.url \?/u);
  assert.match(
    panel,
    /<Select\s+id=\{textureId\}\s+value=\{sharedTexture \?\? MIXED_VALUE\}\s+leading=\{textureLeading\}/u,
  );
  assert.doesNotMatch(panel, /popupFooter/u);
  assert.match(
    panel,
    /<option value=\{ADD_TEXTURE_VALUE\} data-select-icon="plus">\s*\{t\("editorPanels\.linePanel\.addTexture"\)\}\s*<\/option>/u,
  );
  assert.match(
    panel,
    /texture === ADD_TEXTURE_VALUE[\s\S]*?event\.currentTarget\.value = sharedTexture \?\? MIXED_VALUE;/u,
  );
  assert.match(panel, /data-preview=\{texture\.url \|\| undefined\}/u);
  const linesPanel = read("frontend/screens/global/sections/lines/LinesPanel.tsx");
  assert.doesNotMatch(linesPanel, /textureTriggerRef|textureBrowserOpen|onTextureBrowserOpen/u);
});

test("Extension declarative selects expose the same leading and preview capabilities safely", () => {
  const sandbox = read("frontend/platform/extensionSandbox.tsx");
  assert.match(sandbox, /"leadingIcon",\s*"leadingImage",\s*"data-preview",/u);
  assert.match(sandbox, /ICON_NAMES\.includes\(node\.attrs\.leadingIcon as IconName\)/u);
  assert.match(sandbox, /const leadingImage = safeImageSource\(node\.attrs\?\.leadingImage\);/u);
  assert.match(sandbox, /props\.leading = createElement\("img", \{/u);
  assert.match(
    sandbox,
    /props\.leading = createElement\(Icon, \{ name: leadingIcon, size: 16 \}\);/u,
  );
  assert.match(sandbox, /const preview = safeImageSource\(node\.attrs\?\.\["data-preview"\]\);/u);
  assert.match(
    read("../docs-sdk/zh/design-system.md"),
    /attrs\.leadingIcon[\s\S]*?attrs\.leadingImage[\s\S]*?data-preview/u,
  );
  assert.match(
    read("../docs-sdk/en/design-system.md"),
    /attrs\.leadingIcon[\s\S]*?attrs\.leadingImage[\s\S]*?data-preview/u,
  );
});
