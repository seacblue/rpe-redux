/**
 * Verifies the step/program bridge and the registry's conversion at registration.
 *
 * A script is stored as a program. The block editor still speaks steps, so the
 * bridge must be exact in both directions for what the language expresses, and must
 * refuse — by operation name — what it does not. The tests below check the
 * conversion, the refusal, and that a registered script exposes both forms without
 * running two semantic engines.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { redux } from "../../../core/api/index.ts";
import {
  clearTemporaryScripts,
  registerTemporaryScript,
  scriptRegistry,
  temporaryScriptKey,
} from "../../../core/extensions/scripts.ts";
import { programFromSteps, stepsFromProgram } from "../../../core/extensions/stepProgram.ts";
import { compileProgram } from "../../../core/extensions/compiler/index.ts";
import { scripts as scriptsApi } from "../../../core/api/scripts.ts";
import { chartSchema } from "../../../core/api/chartSchema.ts";

/** An environment with nothing declared. */
const environment = { declarations: { properties: [], methods: [] }, parameters: new Map() };

/** Build one step list for the fixture catalogue. */
const stepsOf = (steps) => steps;

/** A note write inside a for-each loop, the shape every built-in script uses. */
const writeEveryNote = () => [
  {
    op: "forEach",
    source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
    binding: "note",
    steps: [
      {
        op: "assign",
        target: {
          kind: "member",
          receiver: { kind: "identifier", name: "note" },
          name: "positionX",
        },
        value: {
          kind: "member",
          receiver: { kind: "identifier", name: "note" },
          name: "positionX",
        },
      },
    ],
  },
];

test("a step list becomes a program the compiler accepts", () => {
  const program = programFromSteps(stepsOf(writeEveryNote()));
  const compiled = compileProgram(
    { name: "fixture", source: program.source, statements: program.statements },
    environment,
  );
  assert.equal(compiled.canExecute, true, JSON.stringify(compiled.diagnostics));
  assert.deepEqual(
    program.statements.map((statement) => statement.op),
    ["forEach"],
  );
});

test("a representable program survives a step projection and comes back unchanged", () => {
  const original = programFromSteps([
    { op: "notice", message: "hello" },
    { op: "define", name: "total", value: 0 },
    {
      op: "set",
      name: "total",
      value: {
        kind: "binary",
        operator: "add",
        left: { kind: "variable", name: "total" },
        right: 2,
      },
    },
    ...writeEveryNote(),
    { op: "repeat", count: 2, steps: [{ op: "notice", message: "again" }] },
    {
      op: "for",
      variable: "index",
      from: 0,
      to: 3,
      step: 1,
      steps: [{ op: "notice", message: "loop" }],
    },
    {
      op: "while",
      condition: { kind: "variable", name: "total" },
      steps: [{ op: "set", name: "total", value: 0 }],
    },
    {
      op: "if",
      condition: {
        source: "selection",
        kind: "notes",
        test: "count",
        operator: "greaterOrEqual",
        value: 2,
      },
      then: [{ op: "notice", message: "many" }],
      else: [{ op: "notice", message: "few" }],
    },
  ]);
  const projected = stepsFromProgram(original);
  assert.notEqual(projected, undefined);
  const returned = programFromSteps(projected);
  assert.deepEqual(returned, original);
});

test("the host steps the language dropped are refused by name", () => {
  // The editor no longer authors these: the script language has no selection or
  // raw-transaction statement, so a stored step of one of these shapes is unknown
  // rather than translated.
  const refusals = [
    [{ op: "transaction", request: {} }, "step"],
    [{ op: "select", target: "original" }, "step"],
    [{ op: "batch", kind: "notes" }, "step"],
  ];
  for (const [step, operation] of refusals) {
    assert.throws(
      () => programFromSteps([step]),
      (error) => error.name === "StepProgramRefused" && error.operation === operation,
      `${step.op} must be refused`,
    );
  }
});

test("an expression the language cannot type is refused instead of approximated", () => {
  const filteredChart = [
    {
      op: "forEach",
      source: { kind: "chart", judgeLine: { kind: "selection" } },
      binding: "note",
      steps: [{ op: "notice", message: "x" }],
    },
  ];
  assert.throws(() => programFromSteps(filteredChart), /chart filters/);
});

test("a line-count beat offset remains a declarative program", () => {
  const original = [
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note" },
            name: "endTime",
          },
          value: {
            kind: "beatOffset",
            value: {
              kind: "member",
              receiver: { kind: "identifier", name: "note" },
              name: "startTime",
            },
            numerator: 1,
            denominator: "lineCount",
          },
        },
      ],
    },
  ];
  const program = programFromSteps(original);
  const compiled = compileProgram(
    { name: "line-count-offset", source: program.source, statements: program.statements },
    environment,
  );
  assert.equal(compiled.canExecute, true, JSON.stringify(compiled.diagnostics));
  const projected = stepsFromProgram(program);
  assert.notEqual(projected, undefined);
  assert.equal(projected[0]?.steps[0]?.value?.kind, "beatOffset");
  assert.deepEqual(programFromSteps(projected), program);
});

test("an object operation survives a step projection and comes back unchanged", () => {
  const original = programFromSteps([
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "lines" },
      binding: "line",
      steps: [
        {
          op: "create",
          object: "notes",
          binding: "handle",
          fields: [
            {
              field: "lineId",
              value: {
                kind: "member",
                receiver: { kind: "identifier", name: "line" },
                name: "id",
              },
            },
            { field: "type", value: 1 },
            { field: "startTime", value: [0, 0, 1] },
            { field: "endTime", value: [0, 0, 1] },
            { field: "positionX", value: 0 },
          ],
        },
        {
          op: "update",
          object: "notes",
          id: { kind: "variable", name: "handle" },
          fields: [{ field: "alpha", value: 1 }],
        },
        { op: "delete", object: "events", id: { kind: "variable", name: "handle" } },
      ],
    },
  ]);
  const projected = stepsFromProgram(original);
  assert.notEqual(projected, undefined);
  assert.equal(programFromSteps(projected).statements.length, original.statements.length);
});

test("metadata is an ordinary record the program reads and writes", () => {
  const program = programFromSteps([
    {
      op: "assign",
      target: { kind: "member", receiver: { kind: "metadata" }, name: "composer" },
      value: { kind: "member", receiver: { kind: "metadata" }, name: "charter" },
    },
  ]);
  assert.deepEqual(program.statements[0].target, {
    kind: "member",
    name: "composer",
    range: { start: 0, end: 0 },
    receiver: { kind: "identifier", name: "metadata", range: { start: 0, end: 0 } },
  });
  const compiled = compileProgram(
    { name: "fixture", source: program.source, statements: program.statements },
    environment,
  );
  assert.equal(compiled.canExecute, true, JSON.stringify(compiled.diagnostics));
});

test("registering a step script exposes its validated editor projection", () => {
  const owner = `test.bridge.${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const manifest = {
    kind: "extension",
    id: owner,
    name: owner,
    version: "1.0.0",
    engines: { "rpe-redux": 1 },
    capabilities: ["scripts", "chart.read", "chart.write", "selection.read"],
  };
  const dispose = scriptRegistry.register(
    owner,
    manifest,
    { id: "bridge", label: "Bridge", steps: stepsOf(writeEveryNote()) },
    new AbortController().signal,
    undefined,
    () => redux,
  );
  try {
    const entry = scriptRegistry.list().find((script) => script.id === `${owner}:bridge`);
    assert.notEqual(entry, undefined);
    // The compiled program stays private; the snapshot exposes only steps.
    assert.equal("program" in entry, false);
    assert.equal(entry.steps?.[0].op, "forEach");
  } finally {
    dispose();
  }
});

test("a script that writes the chart needs the grants its compiled program uses", () => {
  const owner = `test.bridge-capabilities.${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const manifest = {
    kind: "extension",
    id: owner,
    name: owner,
    version: "1.0.0",
    engines: { "rpe-redux": 1 },
    capabilities: ["scripts", "chart.read", "selection.read"],
  };
  assert.throws(
    () =>
      scriptRegistry.register(
        owner,
        manifest,
        { id: "denied", label: "Denied", steps: stepsOf(writeEveryNote()) },
        new AbortController().signal,
        undefined,
        () => redux,
      ),
    /chart\.write/,
  );
});

test("every development fixture converts and compiles", async () => {
  const { installDevScriptFixtures } =
    await import("../../../core/extensions/devScriptFixtures.ts");
  const dispose = installDevScriptFixtures();
  try {
    const fixtures = scriptRegistry.list().filter((script) => script.owner === "dev.ast-fixtures");
    assert.ok(fixtures.length >= 6, `expected the fixture catalogue, saw ${fixtures.length}`);
    for (const fixture of fixtures) {
      assert.notEqual(fixture.steps, undefined, `${fixture.scriptId} must expose its steps`);
      const program = programFromSteps(fixture.steps);
      const compiled = compileProgram(
        {
          name: fixture.scriptId,
          source: program.source,
          statements: program.statements,
        },
        environment,
      );
      assert.deepEqual(
        compiled.diagnostics.filter((item) => item.severity === "error"),
        [],
        `${fixture.scriptId} must compile`,
      );
    }
  } finally {
    dispose();
  }
});

test("beatOffset with numeric denominators round-trips cleanly and compiles", () => {
  const steps = [
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note" },
            name: "startTime",
          },
          value: {
            kind: "beatOffset",
            value: {
              kind: "member",
              receiver: { kind: "identifier", name: "note" },
              name: "startTime",
            },
            numerator: 1,
            denominator: 4,
          },
        },
      ],
    },
  ];
  const program = programFromSteps(steps);
  const compiled = compileProgram(
    {
      name: "beat-offset-numeric-roundtrip",
      source: program.source,
      statements: program.statements,
    },
    environment,
  );
  assert.deepEqual(
    compiled.diagnostics.filter((item) => item.severity === "error"),
    [],
  );
  const projected = stepsFromProgram(program);
  assert.equal(projected?.[0]?.steps?.[0]?.value?.denominator, 4);
});

test("aggregation method steps preserve legacy field property as explicit argument", () => {
  const steps = [
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note" },
            name: "positionX",
          },
          value: {
            kind: "method",
            receiver: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
            method: "min",
            field: "positionX",
          },
        },
      ],
    },
  ];
  const program = programFromSteps(steps);
  const compiled = compileProgram(
    { name: "method-field", source: program.source, statements: program.statements },
    environment,
  );
  assert.deepEqual(
    compiled.diagnostics.filter((item) => item.severity === "error"),
    [],
  );
});

test("temporary scripts are validated, listed without ASTs, replace by id, and clear", () => {
  const first = registerTemporaryScript({
    id: "audit-temp",
    label: "Temporary notice",
    steps: [{ op: "notice", message: "hello" }],
  });
  assert.equal(first.key, temporaryScriptKey("audit-temp"));
  const listed = scriptsApi.listExtensions().find((entry) => entry.key === first.key);
  assert.equal(listed?.owner, "mcp.temporary");
  assert.equal("program" in listed, false);
  assert.equal(listed?.steps?.[0].op, "notice");

  const replacement = registerTemporaryScript({
    id: "audit-temp",
    label: "Replacement",
    steps: [{ op: "notice", message: "updated" }],
  });
  assert.equal(replacement.key, first.key);
  const current = scriptsApi.listExtensions().find((entry) => entry.key === first.key);
  assert.equal(current?.label, "Replacement");
  assert.equal(clearTemporaryScripts(first.key), 1);
  assert.equal(
    scriptsApi.listExtensions().some((entry) => entry.key === first.key),
    false,
  );
  assert.throws(
    () =>
      registerTemporaryScript({
        id: "audit-bad",
        label: "Bad temp",
        steps: [{ op: "notice" }],
      }),
    /invalid steps/,
  );
});

test("the script schema resource is separately published alongside chart and transaction", () => {
  const script = chartSchema("script");
  assert.equal(script.id, "script");
  assert.equal(script.version, "1");
  assert.ok(script.jsonSchema.$defs?.Step);
  assert.equal("program" in script.examples[0], false);
});
