/** A colour picker opened from a dialog belongs to that dialog's top layer. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { placeControlPopup } from "../../../design/controls/controlPopupPlacement.ts";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("color popups enter the owning dialog and place against its client box", () => {
  const host = read("design/controls/ControlHost.tsx");
  assert.match(host, /displayed\.kind === "select" \|\| displayed\.kind === "color"/u);
  assert.match(host, /displayed\.anchor\.modal\?\.element \?\?/u);
  assert.match(
    host,
    /displayed\.kind === "select" \? displayed\.anchor\.boundary\?\.element : null/u,
  );
  const color = read("design/controls/ColorPopup.tsx");
  assert.match(color, /const dialog = anchor\.modal \?\? null;/u);
  assert.match(color, /dialog,\s*viewport,/u);
  assert.match(
    color,
    /availableWidth = Math\.min\(viewport\.width, dialog\?\.width \?\? viewport\.width\)/u,
  );
  assert.match(
    color,
    /const width = Math\.max\(280, Math\.min\(392, availableWidth - CONTROL_POPUP_EDGE \* 2\)\);/u,
  );
});

test("dialog-relative color placement stays inside the dialog client box", () => {
  const dialog = { left: 208, top: 32, width: 1120, height: 610 };
  const anchor = { left: 1110, top: 394, bottom: 428, width: 180 };
  const { style } = placeControlPopup({
    anchor,
    panelWidth: 392,
    panelHeight: 325,
    dialog,
    viewport: { width: 1536, height: 674 },
    flipAboveInset: 0,
  });
  assert.equal(style.position, "absolute");
  assert.equal(typeof style.left, "number");
  assert.equal(typeof style.top, "number");
  assert.ok(style.left >= 6 && style.left + 392 <= dialog.width - 6);
  assert.ok(style.top >= 6 && style.top + 325 <= dialog.height - 6);
});
