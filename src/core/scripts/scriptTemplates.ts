/* eslint-disable max-lines -- built-in forkable declarative script templates share one registry catalog. */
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

/**
 * Reference "Noise Beat Strobe" template.
 *
 * Generates rhythmic pulsed `activeIntervals` across a beat span on the target
 * noise area (creating a default area when none exist) and converts lead-in
 * flash beats to seconds against the chart's tempo map.
 */
export const NOISE_BEAT_STROBE_TEMPLATE: BuiltinScriptTemplate = Object.freeze({
  id: "noise-beat-strobe",
  labelKey: "workspace.scripts.studio.template.noiseBeatStrobe.label",
  descriptionKey: "workspace.scripts.studio.template.noiseBeatStrobe.description",
  capabilities: Object.freeze(["chart.read", "chart.write"] as const),
  parameters: Object.freeze({
    parameters: Object.freeze({
      targetArea: Object.freeze({
        kind: "blockArea" as const,
        label: "Target noise area",
        allowAuto: true,
        default: "auto",
      }),
      startBeat: Object.freeze({
        kind: "beat" as const,
        label: "Start beat",
        default: "0:0/1",
      }),
      pulseCount: Object.freeze({
        kind: "number" as const,
        label: "Pulse count",
        min: 1,
        max: 128,
        step: 1,
        default: 8,
      }),
      stepBeats: Object.freeze({
        kind: "number" as const,
        label: "Step beats",
        min: 0.25,
        max: 4,
        step: 0.25,
        default: 1,
      }),
      dutyPercent: Object.freeze({
        kind: "number" as const,
        label: "Active duty (%)",
        min: 10,
        max: 90,
        step: 5,
        default: 50,
      }),
      readyFlashBeats: Object.freeze({
        kind: "number" as const,
        label: "Ready flash (beats, 0 = off)",
        min: 0,
        max: 1,
        step: 0.125,
        default: 0.25,
      }),
    }),
    order: Object.freeze([
      "targetArea",
      "startBeat",
      "pulseCount",
      "stepBeats",
      "dutyPercent",
      "readyFlashBeats",
    ]),
  }),
  steps: Object.freeze([
    { op: "define", name: "areaRef", value: { parameter: "targetArea" } },
    {
      op: "if",
      condition: EMPTY_COUNT_CONDITION,
      when: {
        kind: "binary",
        operator: "less",
        left: { kind: "variable", name: "areaRef" },
        right: 0,
      },
      then: [
        {
          op: "blockArea",
          action: "create",
          fields: [
            { field: "Name", value: "Beat Strobe" },
            { field: "width", value: 400 },
            { field: "height", value: 400 },
          ],
        },
        {
          op: "set",
          name: "areaRef",
          value: {
            kind: "binary",
            operator: "subtract",
            left: {
              kind: "method",
              receiver: { kind: "member", receiver: { kind: "chart" }, name: "blockAreas" },
              method: "count",
              args: [],
            },
            right: 1,
          },
        },
      ],
    },
    { op: "define", name: "cursor", value: { parameter: "startBeat" } },
    {
      op: "define",
      name: "activeLen",
      value: {
        kind: "binary",
        operator: "divide",
        left: {
          kind: "binary",
          operator: "multiply",
          left: { parameter: "stepBeats" },
          right: { parameter: "dutyPercent" },
        },
        right: 100,
      },
    },
    {
      op: "repeat",
      count: { parameter: "pulseCount" },
      steps: [
        {
          op: "blockArea",
          action: "addInterval",
          target: { kind: "variable", name: "areaRef" },
          startTime: { kind: "variable", name: "cursor" },
          endTime: {
            kind: "binary",
            operator: "add",
            left: { kind: "variable", name: "cursor" },
            right: { kind: "variable", name: "activeLen" },
          },
          readyFlashBeats: { parameter: "readyFlashBeats" },
        },
        {
          op: "set",
          name: "cursor",
          value: {
            kind: "binary",
            operator: "add",
            left: { kind: "variable", name: "cursor" },
            right: { parameter: "stepBeats" },
          },
        },
      ],
    },
  ] as readonly ExtensionScriptStep[]),
});

/**
 * Reference "Noise Spotlight Invert" template.
 *
 * Creates one centred inverted noise window that covers the stage around a clear
 * opening, animating an ease-out scale expansion into place.
 */
export const NOISE_SPOTLIGHT_INVERT_TEMPLATE: BuiltinScriptTemplate = Object.freeze({
  id: "noise-spotlight-invert",
  labelKey: "workspace.scripts.studio.template.noiseSpotlightInvert.label",
  descriptionKey: "workspace.scripts.studio.template.noiseSpotlightInvert.description",
  capabilities: Object.freeze(["chart.read", "chart.write"] as const),
  parameters: Object.freeze({
    parameters: Object.freeze({
      startBeat: Object.freeze({
        kind: "beat" as const,
        label: "Start beat",
        default: "0:0/1",
      }),
      durationBeats: Object.freeze({
        kind: "number" as const,
        label: "Duration (beats)",
        min: 1,
        max: 64,
        step: 0.5,
        default: 8,
      }),
      windowSize: Object.freeze({
        kind: "number" as const,
        label: "Window size (px)",
        min: 150,
        max: 900,
        step: 10,
        default: 420,
      }),
      introScale: Object.freeze({
        kind: "number" as const,
        label: "Intro scale",
        min: 0.2,
        max: 3,
        step: 0.1,
        default: 0.2,
      }),
      isInvert: Object.freeze({
        kind: "boolean" as const,
        label: "Inverted",
        default: true,
      }),
    }),
    order: Object.freeze(["startBeat", "durationBeats", "windowSize", "introScale", "isInvert"]),
  }),
  steps: Object.freeze([
    {
      op: "define",
      name: "endBeat",
      value: {
        kind: "binary",
        operator: "add",
        left: { parameter: "startBeat" },
        right: { parameter: "durationBeats" },
      },
    },
    {
      op: "define",
      name: "introEnd",
      value: {
        kind: "binary",
        operator: "add",
        left: { parameter: "startBeat" },
        right: {
          kind: "binary",
          operator: "divide",
          left: { parameter: "durationBeats" },
          right: 4,
        },
      },
    },
    {
      op: "blockArea",
      action: "create",
      fields: [
        { field: "Name", value: "Spotlight Invert" },
        { field: "width", value: { parameter: "windowSize" } },
        { field: "height", value: { parameter: "windowSize" } },
        { field: "isInvert", value: { parameter: "isInvert" } },
        { field: "appearTime", value: { parameter: "startBeat" } },
        { field: "disappearTime", value: { kind: "variable", name: "endBeat" } },
      ],
      as: "spotArea",
    },
    {
      op: "blockArea",
      action: "addInterval",
      target: { kind: "variable", name: "spotArea" },
      startTime: { parameter: "startBeat" },
      endTime: { kind: "variable", name: "endBeat" },
      readyFlash: 0.5,
    },
    {
      op: "blockArea",
      action: "setEvents",
      target: { kind: "variable", name: "spotArea" },
      track: "scaleXEvents",
      mode: "replaceTrack",
      startTime: { parameter: "startBeat" },
      endTime: { kind: "variable", name: "introEnd" },
      startValue: { parameter: "introScale" },
      endValue: 1,
      easingType: 8,
    },
    {
      op: "blockArea",
      action: "setEvents",
      target: { kind: "variable", name: "spotArea" },
      track: "scaleYEvents",
      mode: "replaceTrack",
      startTime: { parameter: "startBeat" },
      endTime: { kind: "variable", name: "introEnd" },
      startValue: { parameter: "introScale" },
      endValue: 1,
      easingType: 8,
    },
  ] as readonly ExtensionScriptStep[]),
});

/**
 * Reference "Noise Beat Pulse Scale" template.
 *
 * Applies rhythmic scale bounce events across one or many target noise areas
 * (`#0-30`), automatically adapting baseline size for unit-size boxes vs native
 * multiplicative boxes.
 */
export const NOISE_BEAT_PULSE_SCALE_TEMPLATE: BuiltinScriptTemplate = Object.freeze({
  id: "noise-beat-pulse-scale",
  labelKey: "workspace.scripts.studio.template.noiseBeatPulseScale.label",
  descriptionKey: "workspace.scripts.studio.template.noiseBeatPulseScale.description",
  capabilities: Object.freeze(["chart.read", "chart.write"] as const),
  parameters: Object.freeze({
    parameters: Object.freeze({
      targetAreas: Object.freeze({
        kind: "blockArea" as const,
        label: "Target noise areas",
        multiple: true,
        allowAuto: true,
        default: "auto",
      }),
      startBeat: Object.freeze({
        kind: "beat" as const,
        label: "Start beat",
        default: "0:0/1",
      }),
      pulseCount: Object.freeze({
        kind: "number" as const,
        label: "Pulse count",
        min: 1,
        max: 64,
        step: 1,
        default: 8,
      }),
      periodBeats: Object.freeze({
        kind: "number" as const,
        label: "Pulse period (beats)",
        min: 0.25,
        max: 4,
        step: 0.25,
        default: 1,
      }),
      peakScale: Object.freeze({
        kind: "number" as const,
        label: "Bounce scale",
        min: 0.5,
        max: 2,
        step: 0.05,
        default: 1.3,
      }),
      axis: Object.freeze({
        kind: "select" as const,
        label: "Scale axis",
        default: "both",
        options: Object.freeze([
          Object.freeze({ value: "both", label: "Uniform (X & Y)" }),
          Object.freeze({ value: "x", label: "X only" }),
          Object.freeze({ value: "y", label: "Y only" }),
        ]),
      }),
    }),
    order: Object.freeze([
      "targetAreas",
      "startBeat",
      "pulseCount",
      "periodBeats",
      "peakScale",
      "axis",
    ]),
  }),
  steps: Object.freeze([
    {
      op: "forEach",
      source: { parameter: "targetAreas" },
      binding: "areaIndex",
      steps: [
        {
          op: "define",
          name: "areaInfo",
          value: {
            kind: "index",
            receiver: { kind: "member", receiver: { kind: "chart" }, name: "blockAreas" },
            index: { kind: "identifier", name: "areaIndex" },
          },
        },
        {
          op: "define",
          name: "baseScale",
          value: {
            kind: "conditional",
            condition: {
              kind: "member",
              receiver: { kind: "variable", name: "areaInfo" },
              name: "isUnitSize",
            },
            whenTrue: 300,
            whenFalse: 1,
          },
        },
        {
          op: "define",
          name: "peakValue",
          value: {
            kind: "binary",
            operator: "multiply",
            left: { kind: "variable", name: "baseScale" },
            right: { parameter: "peakScale" },
          },
        },
        { op: "define", name: "cursor", value: { parameter: "startBeat" } },
        {
          op: "repeat",
          count: { parameter: "pulseCount" },
          steps: [
            {
              op: "define",
              name: "segEnd",
              value: {
                kind: "binary",
                operator: "add",
                left: { kind: "variable", name: "cursor" },
                right: { parameter: "periodBeats" },
              },
            },
            {
              op: "if",
              condition: EMPTY_COUNT_CONDITION,
              when: {
                kind: "binary",
                operator: "notEqual",
                left: { parameter: "axis" },
                right: "y",
              },
              then: [
                {
                  op: "blockArea",
                  action: "setEvents",
                  target: { kind: "identifier", name: "areaIndex" },
                  track: "scaleXEvents",
                  mode: "replaceRange",
                  startTime: { kind: "variable", name: "cursor" },
                  endTime: { kind: "variable", name: "segEnd" },
                  startValue: { kind: "variable", name: "peakValue" },
                  endValue: { kind: "variable", name: "baseScale" },
                  easingType: 4,
                },
              ],
            },
            {
              op: "if",
              condition: EMPTY_COUNT_CONDITION,
              when: {
                kind: "binary",
                operator: "notEqual",
                left: { parameter: "axis" },
                right: "x",
              },
              then: [
                {
                  op: "blockArea",
                  action: "setEvents",
                  target: { kind: "identifier", name: "areaIndex" },
                  track: "scaleYEvents",
                  mode: "replaceRange",
                  startTime: { kind: "variable", name: "cursor" },
                  endTime: { kind: "variable", name: "segEnd" },
                  startValue: { kind: "variable", name: "peakValue" },
                  endValue: { kind: "variable", name: "baseScale" },
                  easingType: 4,
                },
              ],
            },
            { op: "set", name: "cursor", value: { kind: "variable", name: "segEnd" } },
          ],
        },
      ],
    },
  ] as readonly ExtensionScriptStep[]),
});

/**
 * Reference "Noise Sweep Transition" template.
 *
 * Creates one or two long curtain noise bars with instant active intervals
 * (`readyFlash: false`) and eased slide/rotation transitions across the stage.
 */
export const NOISE_SWEEP_TRANSITION_TEMPLATE: BuiltinScriptTemplate = Object.freeze({
  id: "noise-sweep-transition",
  labelKey: "workspace.scripts.studio.template.noiseSweepTransition.label",
  descriptionKey: "workspace.scripts.studio.template.noiseSweepTransition.description",
  capabilities: Object.freeze(["chart.read", "chart.write"] as const),
  parameters: Object.freeze({
    parameters: Object.freeze({
      startBeat: Object.freeze({
        kind: "beat" as const,
        label: "Start beat",
        default: "0:0/1",
      }),
      durationBeats: Object.freeze({
        kind: "number" as const,
        label: "Duration (beats)",
        min: 0.5,
        max: 16,
        step: 0.25,
        default: 2,
      }),
      style: Object.freeze({
        kind: "select" as const,
        label: "Sweep style",
        default: "single",
        options: Object.freeze([
          Object.freeze({ value: "single", label: "Single angled sweep" }),
          Object.freeze({ value: "gates", label: "Twin split gates" }),
          Object.freeze({ value: "pinwheel", label: "Rotating pinwheel" }),
        ]),
      }),
      angleDeg: Object.freeze({
        kind: "number" as const,
        label: "Tilt angle (deg)",
        min: -90,
        max: 90,
        step: 5,
        default: 25,
      }),
      barWidth: Object.freeze({
        kind: "number" as const,
        label: "Curtain width (px)",
        min: 80,
        max: 600,
        step: 10,
        default: 260,
      }),
    }),
    order: Object.freeze(["startBeat", "durationBeats", "style", "angleDeg", "barWidth"]),
  }),
  steps: Object.freeze([
    {
      op: "define",
      name: "endBeat",
      value: {
        kind: "binary",
        operator: "add",
        left: { parameter: "startBeat" },
        right: { parameter: "durationBeats" },
      },
    },
    {
      op: "blockArea",
      action: "create",
      fields: [
        { field: "Name", value: "Sweep Curtain A" },
        { field: "width", value: { parameter: "barWidth" } },
        { field: "height", value: 1400 },
        { field: "appearTime", value: { parameter: "startBeat" } },
        { field: "disappearTime", value: { kind: "variable", name: "endBeat" } },
      ],
      as: "curtainA",
    },
    {
      op: "blockArea",
      action: "addInterval",
      target: { kind: "variable", name: "curtainA" },
      startTime: { parameter: "startBeat" },
      endTime: { kind: "variable", name: "endBeat" },
      readyFlash: false,
    },
    {
      op: "if",
      condition: EMPTY_COUNT_CONDITION,
      when: {
        kind: "binary",
        operator: "equal",
        left: { parameter: "style" },
        right: "pinwheel",
      },
      then: [
        {
          op: "blockArea",
          action: "setEvents",
          target: { kind: "variable", name: "curtainA" },
          track: "rotateEvents",
          mode: "replaceTrack",
          startTime: { parameter: "startBeat" },
          endTime: { kind: "variable", name: "endBeat" },
          startValue: { parameter: "angleDeg" },
          endValue: {
            kind: "binary",
            operator: "add",
            left: { parameter: "angleDeg" },
            right: 180,
          },
          easingType: 9,
        },
      ],
      else: [
        {
          op: "blockArea",
          action: "setEvents",
          target: { kind: "variable", name: "curtainA" },
          track: "rotateEvents",
          mode: "replaceTrack",
          startTime: { parameter: "startBeat" },
          endTime: { kind: "variable", name: "endBeat" },
          startValue: { parameter: "angleDeg" },
          endValue: { parameter: "angleDeg" },
          easingType: 1,
        },
        {
          op: "blockArea",
          action: "setEvents",
          target: { kind: "variable", name: "curtainA" },
          track: "moveXEvents",
          mode: "replaceTrack",
          startTime: { parameter: "startBeat" },
          endTime: { kind: "variable", name: "endBeat" },
          startValue: -900,
          endValue: {
            kind: "conditional",
            condition: {
              kind: "binary",
              operator: "equal",
              left: { parameter: "style" },
              right: "gates",
            },
            whenTrue: -200,
            whenFalse: 900,
          },
          easingType: 8,
        },
      ],
    },
    {
      op: "if",
      condition: EMPTY_COUNT_CONDITION,
      when: {
        kind: "binary",
        operator: "equal",
        left: { parameter: "style" },
        right: "gates",
      },
      then: [
        {
          op: "blockArea",
          action: "create",
          fields: [
            { field: "Name", value: "Sweep Curtain B" },
            { field: "width", value: { parameter: "barWidth" } },
            { field: "height", value: 1400 },
            { field: "appearTime", value: { parameter: "startBeat" } },
            { field: "disappearTime", value: { kind: "variable", name: "endBeat" } },
          ],
          as: "curtainB",
        },
        {
          op: "blockArea",
          action: "addInterval",
          target: { kind: "variable", name: "curtainB" },
          startTime: { parameter: "startBeat" },
          endTime: { kind: "variable", name: "endBeat" },
          readyFlash: false,
        },
        {
          op: "blockArea",
          action: "setEvents",
          target: { kind: "variable", name: "curtainB" },
          track: "rotateEvents",
          mode: "replaceTrack",
          startTime: { parameter: "startBeat" },
          endTime: { kind: "variable", name: "endBeat" },
          startValue: {
            kind: "unary",
            operator: "negate",
            value: { parameter: "angleDeg" },
          },
          endValue: {
            kind: "unary",
            operator: "negate",
            value: { parameter: "angleDeg" },
          },
          easingType: 1,
        },
        {
          op: "blockArea",
          action: "setEvents",
          target: { kind: "variable", name: "curtainB" },
          track: "moveXEvents",
          mode: "replaceTrack",
          startTime: { parameter: "startBeat" },
          endTime: { kind: "variable", name: "endBeat" },
          startValue: 900,
          endValue: 200,
          easingType: 8,
        },
      ],
    },
  ] as readonly ExtensionScriptStep[]),
});

/**
 * Reference "Bake Judge Line to Noise Area" template.
 *
 * Samples a judge line's composed world motion (including parent chains) over
 * `[startBeat, endBeat]` and creates an independent native `BlockArea` with
 * standard transform tracks.
 */
export const NOISE_BAKE_FROM_LINE_TEMPLATE: BuiltinScriptTemplate = Object.freeze({
  id: "noise-bake-from-line",
  labelKey: "workspace.scripts.studio.template.noiseBakeFromLine.label",
  descriptionKey: "workspace.scripts.studio.template.noiseBakeFromLine.description",
  capabilities: Object.freeze(["chart.read", "chart.write"] as const),
  parameters: Object.freeze({
    parameters: Object.freeze({
      sourceLine: Object.freeze({
        kind: "judgeLine" as const,
        label: "Source judge line",
        default: 0,
      }),
      startBeat: Object.freeze({
        kind: "beat" as const,
        label: "Start beat",
        default: "0:0/1",
      }),
      endBeat: Object.freeze({
        kind: "beat" as const,
        label: "End beat",
        default: "16:0/1",
      }),
      sizePx: Object.freeze({
        kind: "number" as const,
        label: "Noise size (px)",
        min: 60,
        max: 600,
        step: 10,
        default: 240,
      }),
      sampleDivision: Object.freeze({
        kind: "select" as const,
        label: "Sample precision",
        default: "16",
        options: Object.freeze([
          Object.freeze({ value: "8", label: "1/8 beat" }),
          Object.freeze({ value: "16", label: "1/16 beat" }),
          Object.freeze({ value: "32", label: "1/32 beat" }),
        ]),
      }),
      followRotation: Object.freeze({
        kind: "boolean" as const,
        label: "Follow line rotation",
        default: true,
      }),
    }),
    order: Object.freeze([
      "sourceLine",
      "startBeat",
      "endBeat",
      "sizePx",
      "sampleDivision",
      "followRotation",
    ]),
  }),
  steps: Object.freeze([
    {
      op: "blockArea",
      action: "create",
      startTime: { parameter: "startBeat" },
      endTime: { parameter: "endBeat" },
      fields: [
        { field: "fromLine", value: { parameter: "sourceLine" } },
        { field: "width", value: { parameter: "sizePx" } },
        { field: "height", value: { parameter: "sizePx" } },
        { field: "sampleDivision", value: { parameter: "sampleDivision" } },
        { field: "followRotation", value: { parameter: "followRotation" } },
      ],
      as: "bakedArea",
    },
  ] as readonly ExtensionScriptStep[]),
});

/** Every built-in reference template available for forking in the workbench. */
export const BUILTIN_SCRIPT_TEMPLATES: readonly BuiltinScriptTemplate[] = Object.freeze([
  SPLIT_LINE_SCRIPT_TEMPLATE,
  NOISE_BEAT_STROBE_TEMPLATE,
  NOISE_SPOTLIGHT_INVERT_TEMPLATE,
  NOISE_BEAT_PULSE_SCALE_TEMPLATE,
  NOISE_SWEEP_TRANSITION_TEMPLATE,
  NOISE_BAKE_FROM_LINE_TEMPLATE,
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
