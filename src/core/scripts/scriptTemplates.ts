/** Core built-in reference script templates.
 * Built-in reference forkable script templates for the script workbench.
 *
 * Templates ship as pure declarative step programs with parameter schemas so
 * users can fork them directly into their personal script library, customize
 * blocks visually, or run them immediately against real charts.
 */
import type { ExtensionCapability } from "./capabilities.ts";
import type { ExtensionParameterSchema } from "./parameters.ts";
import type { ExtensionScriptStep } from "./steps.ts";

/** One forkable declarative script template exposed by the workbench. */
export interface BuiltinScriptTemplate {
  readonly id: string;
  readonly labelKey: string;
  readonly descriptionKey: string;
  readonly capabilities: readonly ExtensionCapability[];
  readonly parameters: ExtensionParameterSchema;
  readonly steps: readonly ExtensionScriptStep[];
}

const EMPTY_COUNT_CONDITION = Object.freeze({
  source: "selection" as const,
  kind: "notes" as const,
  test: "count" as const,
  operator: "greater" as const,
  value: 0,
});

/**
 * Reference "Split Line" template.
 *
 * Moves or clones currently selected notes to a target judge line parameter (or
 * optionally creates a fresh judge line first) using the UUID-preserving `move`
 * primitive, then optionally switches the active judge line to the destination.
 */
export const SPLIT_LINE_SCRIPT_TEMPLATE: BuiltinScriptTemplate = Object.freeze({
  id: "split-line",
  labelKey: "workspace.scripts.studio.template.splitLine.label",
  descriptionKey: "workspace.scripts.studio.template.splitLine.description",
  capabilities: Object.freeze([
    "chart.read",
    "chart.write",
    "selection.read",
    "selection.write",
  ] as const),
  parameters: Object.freeze({
    parameters: Object.freeze({
      targetLine: Object.freeze({
        kind: "judgeLine" as const,
        label: "Target judge line",
        default: 0,
      }),
      mode: Object.freeze({
        kind: "select" as const,
        label: "Split mode",
        default: "move",
        options: Object.freeze([
          Object.freeze({ value: "move", label: "Move notes (preserve UUID)" }),
          Object.freeze({ value: "clone", label: "Clone notes (keep originals)" }),
        ]),
      }),
      createNewLine: Object.freeze({
        kind: "boolean" as const,
        label: "Create a new judge line",
        default: false,
      }),
      newLineName: Object.freeze({
        kind: "text" as const,
        label: "New judge line name",
        default: "Split Line",
      }),
      switchToTarget: Object.freeze({
        kind: "boolean" as const,
        label: "Switch to target line after split",
        default: true,
      }),
    }),
  }),
  steps: Object.freeze([
    {
      op: "define",
      name: "destLine",
      value: { parameter: "targetLine" },
    },
    {
      op: "if",
      condition: EMPTY_COUNT_CONDITION,
      when: { parameter: "createNewLine" },
      then: [
        {
          op: "create",
          object: "lines",
          binding: "createdLine",
          fields: [{ field: "Name", value: { parameter: "newLineName" } }],
        },
        {
          op: "set",
          name: "destLine",
          value: { kind: "variable", name: "createdLine" },
        },
      ],
    },
    {
      op: "if",
      condition: EMPTY_COUNT_CONDITION,
      when: {
        kind: "binary",
        operator: "equal",
        left: { parameter: "mode" },
        right: "clone",
      },
      then: [
        {
          op: "forEach",
          source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
          binding: "note",
          steps: [
            {
              op: "clone",
              object: "notes",
              id: { kind: "identifier", name: "note" },
              lineId: { kind: "variable", name: "destLine" },
            },
          ],
        },
      ],
      else: [
        {
          op: "forEach",
          source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
          binding: "note",
          steps: [
            {
              op: "move",
              object: "notes",
              id: { kind: "identifier", name: "note" },
              lineId: { kind: "variable", name: "destLine" },
            },
          ],
        },
      ],
    },
    {
      op: "if",
      condition: EMPTY_COUNT_CONDITION,
      when: { parameter: "switchToTarget" },
      then: [
        {
          op: "switchLine",
          target: { kind: "variable", name: "destLine" },
        },
      ],
    },
  ] as readonly ExtensionScriptStep[]),
});

/** Every built-in reference template available for forking in the workbench. */
export const BUILTIN_SCRIPT_TEMPLATES: readonly BuiltinScriptTemplate[] = Object.freeze([
  SPLIT_LINE_SCRIPT_TEMPLATE,
]);

/** Look up one built-in template by its stable local id. */
export function getBuiltinScriptTemplate(id: string): BuiltinScriptTemplate | undefined {
  return BUILTIN_SCRIPT_TEMPLATES.find((template) => template.id === id);
}

/** Return a detached, editable copy of a built-in template suitable for forking into a user draft. */
export function createForkableScriptTemplate(id: string): BuiltinScriptTemplate | undefined {
  const found = getBuiltinScriptTemplate(id);
  if (!found) {
    return undefined;
  }
  return structuredClone(found);
}
