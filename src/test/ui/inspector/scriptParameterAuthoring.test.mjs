/** Script parameter declarations, naming rules, reference rewrites, and local persistence. */
import assert from "node:assert/strict";
import test from "node:test";
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { scriptRunEntries } from "../../../core/scripts/scriptRunHistory.ts";
import { scriptRegistry } from "../../../core/scripts/scriptRegistry.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";

const model =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptParameterModel.ts");
const store =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptLibraryTree.ts");

test("new script parameters declare only a name and kind, without defaults", () => {
  for (const kind of model.SCRIPT_PARAMETER_KINDS) {
    const parameter = model.createScriptParameter(kind);
    assert.equal(parameter.kind, kind);
    assert.equal(Object.hasOwn(parameter, "default"), false);
    assert.equal(Object.hasOwn(parameter, "label"), false);
  }
  assert.deepEqual(model.createScriptParameter("number"), { kind: "number" });
  assert.deepEqual(model.createScriptParameter("boolean"), { kind: "boolean" });
  assert.deepEqual(model.createScriptParameter("text"), { kind: "text" });
  assert.deepEqual(model.createScriptParameter("color"), { kind: "color" });
  assert.deepEqual(model.createScriptParameter("beat"), { kind: "beat" });
  assert.deepEqual(model.createScriptParameter("judgeLine"), { kind: "judgeLine" });
  assert.deepEqual(model.createScriptParameter("expression"), {
    kind: "expression",
    vocabulary: "notes",
  });
  const select = model.createScriptParameter("select");
  assert.deepEqual(
    select.options.map((option) => option.value),
    ["option1", "option2"],
  );
});

test("parameter keys reject empty, malformed, reserved, and duplicate names", () => {
  const schema = model.addScriptParameter(
    undefined,
    "targetLine",
    model.createScriptParameter("judgeLine"),
  );
  assert.equal(model.scriptParameterNameIssue("", schema), "empty");
  assert.equal(model.scriptParameterNameIssue("   ", schema), "empty");
  assert.equal(model.scriptParameterNameIssue("1bad", schema), "invalid");
  assert.equal(model.scriptParameterNameIssue("two-words", schema), "invalid");
  assert.equal(model.scriptParameterNameIssue("selection", schema), "reserved");
  assert.equal(model.scriptParameterNameIssue("params", schema), "reserved");
  assert.equal(model.scriptParameterNameIssue("targetLine", schema), "duplicate");
  assert.equal(model.scriptParameterNameIssue("targetLine", schema, "targetLine"), null);
  assert.equal(model.scriptParameterNameIssue("target_line2", schema), null);
  assert.equal(model.nextScriptParameterName(undefined), "param1");
  assert.equal(
    model.nextScriptParameterName({
      parameters: {
        param1: model.createScriptParameter("number"),
        param2: model.createScriptParameter("text"),
      },
    }),
    "param3",
  );
});

test("schema mutations preserve declaration order and remove empty schemas", () => {
  let schema = model.addScriptParameter(undefined, "count", model.createScriptParameter("number"));
  schema = model.addScriptParameter(schema, "mode", model.createScriptParameter("select"));
  schema = model.addScriptParameter(schema, "target", model.createScriptParameter("judgeLine"));
  assert.deepEqual(Object.keys(schema.parameters), ["count", "mode", "target"]);

  const renamed = model.renameScriptParameter(schema, "count", "limit");
  assert.deepEqual(Object.keys(renamed.parameters), ["limit", "mode", "target"]);
  assert.equal(model.renameScriptParameter(schema, "count", "mode"), null);
  assert.equal(model.renameScriptParameter(schema, "missing", "other"), schema);

  const updated = model.updateScriptParameter(schema, "mode", {
    kind: "select",
    options: [{ value: "move", label: "Move notes" }],
  });
  assert.deepEqual(updated.parameters.mode, {
    kind: "select",
    options: [{ value: "move", label: "Move notes" }],
  });
  assert.deepEqual(Object.keys(updated.parameters), ["count", "mode", "target"]);

  assert.equal(model.removeScriptParameter(schema, "count").parameters.mode.kind, "select");
  assert.equal(model.removeScriptParameter(schema, "count").parameters.target.kind, "judgeLine");
  let single = model.addScriptParameter(undefined, "only", model.createScriptParameter("number"));
  single = model.removeScriptParameter(single, "only");
  assert.equal(single, undefined);
});

test("persisted local schemas keep only authorable fields and drop legacy extras", () => {
  assert.equal(model.normalizeScriptParameterSchema(undefined), undefined);
  assert.equal(model.normalizeScriptParameterSchema({ parameters: {} }), undefined);
  const normalized = model.normalizeScriptParameterSchema({
    order: ["mode", "target"],
    parameters: {
      target: {
        kind: "judgeLine",
        label: "Target",
        description: "Legacy description",
        count: 2,
        multiple: true,
        modes: ["range", "bogus", "exact"],
        default: [0, 1],
      },
      mode: {
        kind: "select",
        label: "Legacy label",
        options: [
          { value: "move", label: "Move notes", disabled: true },
          { value: "clone", label: "Clone notes" },
        ],
        default: "move",
      },
      count: { kind: "number", default: 5, min: 0, max: 10, step: 1, unit: "px" },
      enabled: { kind: "boolean", default: false },
      note: { kind: "text", multiline: true, maxLength: 20, default: "x" },
      tint: { kind: "color", default: "#12abef" },
      beat: { kind: "beat", default: "1:1/2" },
      expression: { kind: "expression", vocabulary: "events", default: "0" },
      invalidKind: { kind: "unknown" },
      emptySelect: { kind: "select", options: [] },
      selection: { kind: "text" },
    },
  });
  assert.deepEqual(Object.keys(normalized.parameters), [
    "mode",
    "target",
    "count",
    "enabled",
    "note",
    "tint",
    "beat",
    "expression",
  ]);
  assert.deepEqual(normalized.parameters.mode, {
    kind: "select",
    options: [
      { value: "move", label: "Move notes" },
      { value: "clone", label: "Clone notes" },
    ],
  });
  assert.deepEqual(normalized.parameters.target, {
    kind: "judgeLine",
    count: 2,
    multiple: true,
    modes: ["exact", "range"],
  });
  assert.deepEqual(normalized.parameters.count, { kind: "number" });
  assert.deepEqual(normalized.parameters.enabled, { kind: "boolean" });
  assert.deepEqual(normalized.parameters.note, { kind: "text" });
  assert.deepEqual(normalized.parameters.tint, { kind: "color" });
  assert.deepEqual(normalized.parameters.beat, { kind: "beat" });
  assert.deepEqual(normalized.parameters.expression, {
    kind: "expression",
    vocabulary: "events",
  });
  for (const parameter of Object.values(normalized.parameters)) {
    assert.equal(Object.hasOwn(parameter, "default"), false);
  }
  assert.deepEqual(model.normalizeScriptParameterSchema(normalized), normalized);
});

test("parameter references are counted and renamed across nested step expression shapes", () => {
  const steps = [
    { op: "define", name: "picked", value: { parameter: "targetLine" } },
    {
      op: "if",
      condition: {
        kind: "binary",
        operator: "equal",
        left: { expression: "mode" },
        right: "clone",
      },
      when: { parameter: "mode" },
      then: [
        {
          op: "assign",
          target: {
            kind: "target",
            entity: "line",
            target: { mode: "param", name: "targetLine" },
          },
          value: { kind: "parameter", name: "targetLine" },
        },
      ],
    },
  ];
  assert.deepEqual(Object.fromEntries(model.countScriptParameterReferences(steps)), {
    targetLine: 3,
    mode: 2,
  });

  const renamed = model.renameScriptParameterReferences(steps, "targetLine", "target");
  assert.equal(renamed[0].value.parameter, "target");
  assert.equal(renamed[1].then[0].target.target.name, "target");
  assert.equal(renamed[1].then[0].value.name, "target");
  assert.equal(renamed[1].condition.left.expression, "mode");
  assert.equal(steps[0].value.parameter, "targetLine");
  assert.deepEqual(Object.fromEntries(model.countScriptParameterReferences(renamed)), {
    target: 3,
    mode: 2,
  });
  assert.equal(model.renameScriptParameterReferences(steps, "absent", "target"), steps);
});

test("local script parameters and steps persist together through the library store", () => {
  const created = store.createScriptLibraryScript("Parameter persistence test", "");
  const steps = [{ op: "define", name: "value", value: { parameter: "targetLine" } }];
  const parameters = {
    parameters: {
      targetLine: {
        kind: "judgeLine",
        count: 1,
        modes: ["exact", "range"],
      },
      mode: {
        kind: "select",
        options: [
          { value: "move", label: "Move" },
          { value: "clone", label: "Clone" },
        ],
      },
    },
  };
  const saved = store.updateScriptLibraryScriptProgram(created.id, { steps, parameters });
  assert.deepEqual(saved.steps, steps);
  assert.deepEqual(saved.parameters, parameters);

  const legacySaved = store.updateScriptLibraryScriptProgram(created.id, {
    parameters: {
      parameters: {
        count: { kind: "number", default: 9, min: 1 },
      },
    },
  });
  assert.deepEqual(legacySaved.parameters, { parameters: { count: { kind: "number" } } });

  const reloaded = store.getScriptLibraryTree().scripts.find((script) => script.id === created.id);
  assert.deepEqual(reloaded.parameters, legacySaved.parameters);
  assert.deepEqual(reloaded.steps, steps);

  const source = "export function run(context) {\n  context.selection.clear();\n}";
  const withSource = store.updateScriptLibraryScriptProgram(created.id, { source });
  assert.equal(withSource.source, source);
  assert.equal(
    store.getScriptLibraryTree().scripts.find((script) => script.id === created.id).source,
    source,
  );
  const defaultShortcuts = [{ key: "F6", modifiers: ["CTRL"] }];
  const withShortcuts = store.updateScriptLibraryScriptProgram(created.id, { defaultShortcuts });
  assert.deepEqual(withShortcuts.defaultShortcuts, defaultShortcuts);
  assert.deepEqual(
    store.getScriptLibraryTree().scripts.find((script) => script.id === created.id)
      .defaultShortcuts,
    defaultShortcuts,
  );

  store.updateScriptLibraryScriptProgram(created.id, { parameters });
  const renamed = store.updateScriptLibraryScriptProgram(created.id, {
    steps: model.renameScriptParameterReferences(steps, "targetLine", "target"),
    parameters: model.renameScriptParameter(parameters, "targetLine", "target"),
  });
  assert.deepEqual(Object.keys(renamed.parameters.parameters), ["target", "mode"]);
  assert.equal(renamed.steps[0].value.parameter, "target");

  const cleared = store.updateScriptLibraryScriptProgram(created.id, { parameters: null });
  assert.equal(cleared.parameters, undefined);
  assert.equal(cleared.steps.length, 1);
  const sourceCleared = store.updateScriptLibraryScriptProgram(created.id, { source: null });
  assert.equal(sourceCleared.source, undefined);
  const shortcutsCleared = store.updateScriptLibraryScriptProgram(created.id, {
    defaultShortcuts: null,
  });
  assert.equal(shortcutsCleared.defaultShortcuts, undefined);
  assert.throws(
    () => store.updateScriptLibraryScriptProgram(created.id, { steps: [{ name: "missing op" }] }),
    /only step records/u,
  );
});

test("local scripts register one shortcut command and run the whole script from it", async () => {
  const created = store.createScriptLibraryScript(
    `Shortcut run ${Date.now()}-${Math.random().toString(16).slice(2)}`,
    "",
  );
  store.updateScriptLibraryScriptProgram(created.id, {
    steps: [{ op: "notice", message: "local whole script" }],
    defaultShortcuts: [{ key: "F8" }],
  });
  const snapshot = scriptRegistry.list().find((script) => script.id === created.id);
  assert.ok(snapshot);
  assert.equal(snapshot.shortcutId, `scripts.${created.id}`);
  assert.equal(shortcutRegistry.bindingsOf(snapshot.shortcutId)[0]?.key, "F8");
  assert.equal(typeof shortcutRegistry.definition(snapshot.shortcutId)?.run, "function");

  const session = new EditorSession(createChart());
  const disconnects = [
    connectChartApi({ chart: () => session.chart }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  try {
    const result = await scriptRegistry.run(snapshot.id);
    assert.equal(result.ok, true, result.ok ? "" : result.reason);

    const before = scriptRunEntries().filter((entry) => entry.scriptId === created.id).length;
    assert.equal(shortcutRegistry.trigger(snapshot.shortcutId), true);
    for (
      let attempt = 0;
      attempt < 100 &&
      scriptRunEntries().filter((entry) => entry.scriptId === created.id).length === before;
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(
      scriptRunEntries().filter((entry) => entry.scriptId === created.id).length,
      before + 1,
      "triggering the registered shortcut must execute the whole script",
    );
  } finally {
    for (const disconnect of disconnects.reverse()) {
      disconnect();
    }
  }
});
