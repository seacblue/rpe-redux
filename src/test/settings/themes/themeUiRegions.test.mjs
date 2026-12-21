/** Region layers, bounded placement, floating surfaces, and drag handles. */
import assert from "node:assert/strict";
import test from "node:test";
import { parseThemePackage } from "../../../core/theme/packages.ts";

function basePackage(overrides = {}) {
  return {
    schemaVersion: 2,
    kind: "theme",
    id: "test.theme",
    name: "Test theme",
    appearance: "dark",
    colors: { "--accent": "#a8c7fa" },
    ...overrides,
  };
}

test("theme region layers support bounded placement and reject interactive controls", () => {
  const parsed = parseThemePackage(
    basePackage({
      ui: {
        regions: {
          titlebar: {
            kind: "surface",
            variant: "plain",
            position: "absolute",
            left: 0,
            top: 0,
            width: 100,
            height: 100,
            opacity: 50,
            layer: "base",
          },
          toolbar: {
            kind: "stack",
            direction: "row",
            gap: "sm",
            children: [
              {
                kind: "badge",
                text: "Decor",
                position: "absolute",
                left: 10,
                top: 20,
                width: 30,
                height: 50,
                rotate: -5,
                layer: "top",
              },
            ],
          },
        },
      },
    }),
    "user",
  );
  assert.ok(parsed);
  assert.equal(parsed.ui.regions.titlebar?.position, "absolute");
  assert.equal(parsed.ui.regions.titlebar?.width, 100);
  assert.equal(parsed.ui.regions.toolbar?.children?.[0]?.kind, "badge");
  assert.equal(parsed.ui.regions.toolbar?.children?.[0]?.rotate, -5);
  assert.deepEqual(parsed.ui.regions.toolbar?.children?.[0]?.layer, "top");

  const badRegions = [
    { hud: { kind: "dot" } },
    { titlebar: { kind: "action", variant: "solid" } },
    { titlebar: { kind: "repeat", items: "sidebarItems", template: { kind: "dot" } } },
    { titlebar: { kind: "dot", position: "fixed" } },
    { titlebar: { kind: "dot", left: 500 } },
    { titlebar: { kind: "dot", width: 0 } },
    { titlebar: { kind: "dot", opacity: 101 } },
    { titlebar: { kind: "dot", rotate: 200 } },
    { titlebar: { kind: "dot", layer: "above" } },
    { titlebar: { kind: "dot", zIndex: 10 } },
  ];
  for (const regions of badRegions) {
    assert.equal(parseThemePackage(basePackage({ ui: { regions } }), "user"), null);
  }
});

test("a region layer may arrange floating surfaces with drag handles", () => {
  const parsed = parseThemePackage(
    basePackage({
      ui: {
        regions: {
          toolbar: {
            kind: "floating",
            position: "absolute",
            left: 30,
            top: 10,
            gap: "sm",
            padding: "sm",
            direction: "row",
            align: "center",
            children: [
              { kind: "handle" },
              { kind: "badge", text: "Tools", tone: "accent", variant: "solid" },
              { kind: "dot", tone: "accent" },
            ],
          },
        },
      },
    }),
    "user",
  );
  assert.ok(parsed);
  const floating = parsed.ui.regions.toolbar;
  assert.equal(floating?.kind, "floating");
  assert.equal(floating?.direction, "row");
  assert.equal(floating?.children?.[0]?.kind, "handle");
  assert.equal(floating?.children?.[1]?.text, "Tools");
  assert.equal(
    parseThemePackage(basePackage({ ui: { regions: { toolbar: { kind: "floating" } } } }), "user")
      ?.ui.regions.toolbar?.kind,
    "floating",
  );
});

test("a layout policy references host parts with validation", () => {
  const parsed = parseThemePackage(
    basePackage({
      ui: {
        policies: {
          titlebar: {
            kind: "stack",
            direction: "row",
            gap: "sm",
            align: "center",
            children: [
              { kind: "part", part: "menu" },
              { kind: "part", part: "brand" },
              { kind: "spacer" },
              {
                kind: "floating",
                left: 40,
                top: 20,
                children: [{ kind: "handle" }, { kind: "part", part: "badges" }],
              },
            ],
          },
        },
      },
    }),
    "user",
  );
  assert.ok(parsed);
  assert.equal(parsed.ui.policies.titlebar?.children?.[0]?.part, "menu");
  assert.equal(parsed.ui.policies.titlebar?.children?.[3]?.children?.[1]?.part, "badges");
  for (const ui of [
    { regions: { titlebar: { kind: "part", part: "brand" } } },
    { policies: { titlebar: { kind: "action", variant: "solid" } } },
    { policies: { titlebar: { kind: "part" } } },
    { policies: { hud: { kind: "part", part: "brand" } } },
    { policies: { titlebar: { kind: "text", part: "brand", text: "x" } } },
  ]) {
    assert.equal(parseThemePackage(basePackage({ ui }), "user"), null);
  }
});

test("ui.surfaces accepts only published host surface variants", () => {
  const parsed = parseThemePackage(
    basePackage({
      ui: {
        surfaces: {
          toolbar: { variant: "left-rail" },
          sidebar: { variant: "top-bar" },
          inspector: { variant: "floating" },
        },
      },
    }),
    "user",
  );
  assert.equal(parsed?.ui.surfaces?.toolbar?.variant, "left-rail");
  assert.equal(parsed?.ui.surfaces?.sidebar?.variant, "top-bar");
  assert.equal(parsed?.ui.surfaces?.inspector?.variant, "floating");
  for (const surfaces of [
    { toolbar: { variant: "right-rail" } },
    { sidebar: { variant: "bottom-bar" } },
    { inspector: { variant: "always-on-top" } },
    { toolbar: { variant: "left-rail", width: 300 } },
    { hud: { variant: "floating" } },
  ]) {
    assert.equal(parseThemePackage(basePackage({ ui: { surfaces } }), "user"), null);
  }
});
