/** Maps semantic workbench actions onto existing declarative event-creation steps. */
import { expressionToSource } from "../../../../../core/extensions/scriptBlocks.ts";
import type {
  CreateObjectStep,
  ExtensionScriptStep,
  StepAssignmentValue,
} from "../../../../../core/extensions/steps.ts";
import {
  beatFromFraction,
  type Beat,
  subtractBeats,
} from "../../../../../core/global/chart/timing/beat.ts";
import type { TempoMap } from "../../../../../core/global/chart/timing/tempo.ts";

export type ChartActionKind = "move" | "color" | "fade";
export type ChartActionStep = Extract<ExtensionScriptStep, { op: "repeat" }> & {
  readonly chartAction: { readonly kind: ChartActionKind; readonly relative: boolean };
};

export interface ChartActionDraft {
  readonly kind: ChartActionKind;
  readonly relative: boolean;
  readonly lineId: string;
  readonly start: number;
  readonly duration: number;
  readonly easing: number;
  readonly x: StepAssignmentValue;
  readonly y: StepAssignmentValue;
  readonly end: StepAssignmentValue;
}

const BEAT_PRECISION = 1_000_000;

/** Convert an action's editor time in seconds into the exact beat tuple used by the chart. */
export function chartActionBeatAt(tempo: TempoMap, seconds: number): Beat {
  return beatFromFraction(Math.round(tempo.beat(seconds) * BEAT_PRECISION), BEAT_PRECISION);
}

/** Return the exact beat length represented by an action's start and duration. */
export function chartActionDurationBeat(draft: ChartActionDraft, tempo: TempoMap): Beat {
  return subtractBeats(
    chartActionBeatAt(tempo, draft.start + draft.duration),
    chartActionBeatAt(tempo, draft.start),
  );
}

/** Render a beat tuple in the same compact notation shown by BeatField. */
export function chartActionBeatLabel(beat: readonly number[]): string {
  return beat[1] === 0 ? String(beat[0]) : `${beat[0]}:${beat[1]}/${beat[2]}`;
}

const kinds = ["move", "color", "fade"] as const;

/** Recognize an editor-authored group of chart events. */
export function isChartAction(step: ExtensionScriptStep): step is ChartActionStep {
  return (
    step.op === "repeat" &&
    "chartAction" in step &&
    kinds.some((kind) => kind === (step as ChartActionStep).chartAction?.kind)
  );
}

/** Remove the former semantic-action marker while preserving its API steps. */
export function stripLegacyChartActions(
  steps: readonly ExtensionScriptStep[],
): readonly ExtensionScriptStep[] {
  let changed = false;
  const next = steps.map((step) => {
    const normalized = stripLegacyChartAction(step);
    changed ||= normalized !== step;
    return normalized;
  });
  return changed ? next : steps;
}

/** Normalize one legacy semantic action without changing its executable fields. */
function stripLegacyChartAction(step: ExtensionScriptStep): ExtensionScriptStep {
  if (isChartAction(step)) {
    return {
      op: "repeat",
      count: step.count,
      steps: stripLegacyChartActions(step.steps),
    };
  }
  if (step.op === "if") {
    const then = stripLegacyChartActions(step.then);
    const elseSteps = stripLegacyChartActions(step.else ?? []);
    return then === step.then && elseSteps === (step.else ?? [])
      ? step
      : { ...step, then, else: elseSteps };
  }
  if (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") {
    const body = stripLegacyChartActions(step.steps);
    return body === step.steps ? step : { ...step, steps: body };
  }
  return step;
}

/** Read one action from its declarative steps, recovering the authored offsets. */
export function chartActionDraft(
  step: ChartActionStep,
  tempo: TempoMap,
  defaultStart = 0,
): ChartActionDraft {
  const first = step.steps[0];
  const second = step.steps[1];
  const field = (source: ExtensionScriptStep | undefined, name: string) =>
    source?.op === "create"
      ? source.fields.find((entry) => entry.field === name)?.value
      : undefined;
  const seconds = (value: StepAssignmentValue | undefined, fallback: number) =>
    Array.isArray(value) ? tempo.seconds(value) : fallback;
  const { kind, relative } = step.chartAction;
  const offset = (source: ExtensionScriptStep | undefined) => {
    const value = field(source, "endValue");
    return relative &&
      field(source, "endValueIsOffset") !== true &&
      value &&
      typeof value === "object" &&
      "kind" in value &&
      value.kind === "binary"
      ? (value.right as StepAssignmentValue)
      : (value ?? 0);
  };
  const start = seconds(field(first, "startTime"), defaultStart);
  return {
    kind,
    relative,
    start,
    duration: Number((seconds(field(first, "endTime"), start + 0.4) - start).toFixed(6)),
    lineId: String(field(first, "lineId") ?? ""),
    easing: Number(field(first, "easingType") ?? 1),
    x: offset(first),
    y: offset(second),
    end: field(first, "endValue") ?? (kind === "color" ? "#ff0000" : 0),
  };
}

/** Compose executable steps that sample the starting point during the run. */
export function chartActionStep(draft: ChartActionDraft, tempo: TempoMap): ChartActionStep {
  const create = (eventType: string, end: StepAssignmentValue): CreateObjectStep => ({
    op: "create",
    object: "events",
    binding: `created_${eventType}`,
    fields: [
      {
        field: "lineId",
        value: { kind: "entityId", entity: "lines", value: draft.lineId },
      },
      { field: "eventType", value: eventType },
      { field: "startTime", value: chartActionBeatAt(tempo, draft.start) },
      { field: "endTime", value: chartActionBeatAt(tempo, draft.start + draft.duration) },
      { field: "easingType", value: draft.easing },
      { field: "startFromTrack", value: true },
      { field: "endValue", value: end },
      ...(draft.kind === "move" && draft.relative
        ? [{ field: "endValueIsOffset", value: true }]
        : []),
    ],
  });
  const steps =
    draft.kind === "move"
      ? [create("moveXEvents", draft.x), create("moveYEvents", draft.y)]
      : draft.kind === "color"
        ? [create("colorEvents", draft.end)]
        : [create("alphaEvents", draft.end)];
  return {
    op: "repeat",
    count: 1,
    steps,
    chartAction: { kind: draft.kind, relative: draft.relative },
  };
}

/** Read the authored value without exposing the generated chart operations. */
export function chartActionValueSummary(draft: ChartActionDraft): string {
  if (draft.kind === "move") {
    const axis = draft.relative ? "Δ" : "";
    return `${axis}X ${expressionToSource(draft.x)} · ${axis}Y ${expressionToSource(draft.y)}`;
  }
  return typeof draft.end === "string" ? draft.end : expressionToSource(draft.end);
}
