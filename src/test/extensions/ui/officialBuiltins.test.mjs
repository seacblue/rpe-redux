/** Official built-ins stay on the host-owned declarative block vocabulary. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { projectScript } from "../../../core/extensions/scriptProjection.ts";

const root = new URL("../../../assets/extensions/builtin.official/", import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL("manifest.json", root), "utf8"));

test("all official scripts are declarative block programs", () => {
  assert.equal(manifest.entry, undefined);
  assert.equal(manifest.kind, "data-only");
  assert.equal(manifest.scripts.length, 11);
  for (const script of manifest.scripts) {
    assert.ok(script.steps.length > 0, script.id);
    assert.ok(
      script.steps.every((step) => step.op !== "transform"),
      script.id,
    );
  }
  assert.doesNotMatch(JSON.stringify(manifest), /\bself\b|Number\(|\?\?/u);
  const assignments = JSON.stringify(manifest).match(/"op":"assign"/gu) ?? [];
  assert.equal(assignments.length, 14);
  assert.doesNotMatch(JSON.stringify(manifest), /"op":"assign","kind"/u);
});

test("MirrorY is represented by exact selection iterator blocks", () => {
  const mirror = manifest.scripts.find((script) => script.id === "mirror-y");
  assert.equal(mirror?.steps[0]?.op, "forEach");
  assert.equal(mirror?.steps[0]?.binding, "note");
  assert.deepEqual(mirror?.steps[0]?.steps[0]?.target, {
    kind: "member",
    receiver: { kind: "identifier", name: "note" },
    name: "positionX",
  });
  assert.deepEqual(mirror?.steps[0]?.steps[0]?.value?.value, {
    kind: "member",
    receiver: { kind: "identifier", name: "note" },
    name: "positionX",
  });
  assert.equal(mirror?.steps[1]?.op, "forEach");
  assert.equal(mirror?.steps[1]?.binding, "event");
  assert.equal(mirror?.steps[1]?.steps.length, 2);
});

test("MirrorY projection contains declarative blocks without source projections", () => {
  const mirror = manifest.scripts.find((script) => script.id === "mirror-y");
  const projection = projectScript({
    owner: "builtin.official",
    scriptId: "mirror-y",
    steps: mirror?.steps,
  });
  assert.equal(projection.blocks[0]?.implementation, undefined);
  assert.equal(projection.blocks[1]?.implementation, undefined);
});

test("ToHold preserves exact beat triples when calculating the hold end", async () => {
  const toHold = registeredScripts().find((definition) => definition.id === "ToHold");
  assert.ok(toHold);
  let request;
  await toHold.run({
    api: {
      selection: {
        state: async () => ({
          ok: true,
          value: { notes: [{ lineIndex: 0, index: 0 }], events: [] },
        }),
      },
      chart: {
        lines: async () => ({
          ok: true,
          value: [{ notes: [{ id: "note-1", startTime: [2, 0, 1] }] }, { notes: [] }],
        }),
        beats: {
          addFraction: async (beat, numerator, denominator) => ({
            ok: true,
            value: [beat[0], numerator, denominator],
          }),
        },
      },
      transaction: {
        apply: async (next) => {
          request = next;
          return { ok: true, value: { status: "committed" } };
        },
      },
    },
    i18n: { t: (key) => key },
    ui: { notice() {} },
  });

  assert.deepEqual(request, {
    label: "history.ToHold",
    notes: {
      update: [{ id: "note-1", patch: { type: 2, endTime: [2, 1, 2] } }],
    },
  });
});
