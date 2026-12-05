/**
 * Compile-time check for the code-free script path.
 *
 * A package script can be `parameters` plus `steps`, with no `run` body. The host
 * converts those steps into its own program and compiles it, so the same data can
 * be recorded, stored, and re-run without shipping arbitrary code. This example
 * walks the selected notes and offsets each one by a parameter, then fades it.
 */
import type { ExtensionScriptDefinition } from "@rpe-redux/extension-sdk";

const recipe: ExtensionScriptDefinition = {
  id: "jitter-x-script",
  label: "Jitter and fade X",
  description: "Move the selected notes by a parameter X offset, then fade them.",
  parameters: {
    parameters: {
      amount: { kind: "number", label: "Max X offset", default: 20, min: 0, step: 1 },
    },
    order: ["amount"],
  },
  steps: [
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "binding", name: "note", object: "notes" },
            name: "positionX",
          },
          value: {
            kind: "binary",
            operator: "add",
            left: {
              kind: "field",
              field: "positionX",
              reference: { kind: "binding", name: "note", object: "notes" },
            },
            right: { kind: "expression", name: "amount" },
          },
        },
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "binding", name: "note", object: "notes" },
            name: "alpha",
          },
          value: 180,
        },
      ],
    },
  ],
};

void recipe;
