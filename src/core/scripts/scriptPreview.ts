/**
 * Detached preview of registered scripts.
 *
 * Runs one script's declarative program against a cloned chart plan
 * without mutating the open chart, returning structured impact statistics,
 * compiled diagnostics, and parameter validation issues for Agent / MCP callers.
 */
import {
  captureAiTransactionPolicySnapshot,
  type AiTransactionPolicySnapshot,
} from "../edit/aiEditingPolicy.ts";
import { getSelectionSession } from "../edit/selection/api.ts";
import { getSelectedBlockArea } from "../edit/noise/blockAreaSelection.ts";
import type { Chart, JudgeLine, JudgeLineNote } from "../global/chart/chart.ts";
import { EVENT_TRACKS } from "../global/chart/chart.ts";
import {
  BLOCK_AREA_EVENT_TRACKS,
  isUnitSizeNoiseArea,
  type BlockArea,
  type BlockAreaEventTrackName,
} from "../global/chart/noise/blockArea.ts";
import { resolveReadyFlashSeconds } from "../global/chart/noise/readyFlash.ts";
import { beatValue, compareBeats, isBeat, type Beat } from "../global/chart/timing/beat.ts";
import { isRecord } from "../utils/guards.ts";
import {
  compileProgram,
  runTypedProgramAsync,
  summarizeRuntimePlan,
  type CompileEnvironment,
  type Diagnostic,
  type PlanPreviewSummary,
  type Statement,
  type Type,
} from "./compiler/index.ts";
import {
  defaultValues,
  resolveParameterValues,
  validateParameterValues,
  type ExtensionParameter,
  type ExtensionParameterIssue,
  type ExtensionParameterSchema,
} from "./parameters.ts";
import { parameterType, type ScriptSnapshot } from "./scriptRegistry.ts";
import type { ParamValue } from "./scriptUi.ts";
import { programFromSteps, StepProgramRefused } from "./stepProgram.ts";
import { errorMessage } from "../utils/errors.ts";

/** One normalized compile or parameter diagnostic returned to Agent / MCP callers. */
export interface ScriptDiagnostic {
  readonly severity: "error" | "warning";
  readonly code: string;
  readonly message: string;
  readonly path: readonly (string | number)[];
  readonly stepIndex?: number;
  readonly params?: Readonly<Record<string, unknown>>;
}

/** Condition warning codes emitted for noise-area script previews. */
export type ScriptPreviewWarningCode = "no_active_intervals" | "extreme_scale" | "high_event_count";

/** Structured chart mutation summary derived from a detached script plan. */
export interface ScriptChartDiffSummary {
  readonly changed: boolean;
  readonly linesBefore: number;
  readonly linesAfter: number;
  readonly linesAdded: number;
  readonly linesRemoved: number;
  readonly notesBefore: number;
  readonly notesAfter: number;
  readonly notesAdded: number;
  readonly notesRemoved: number;
  readonly notesModified: number;
  readonly eventsBefore: number;
  readonly eventsAfter: number;
  readonly eventsAdded: number;
  readonly eventsRemoved: number;
  readonly changedLineIndexes: readonly number[];
  readonly blockAreasBefore?: number;
  readonly blockAreasAfter?: number;
  readonly blockAreasAdded?: number;
  readonly blockAreasRemoved?: number;
  readonly blockAreasModified?: number;
  readonly blockAreaIntervalsAdded?: number;
  readonly blockAreaIntervalsRemoved?: number;
  readonly blockAreaEventsAdded?: number;
  readonly blockAreaEventsRemoved?: number;
  readonly changedBlockAreaIndices?: readonly number[];
  readonly blockAreaTracksTouched?: readonly BlockAreaEventTrackName[];
  readonly affectedBeatRange?: { readonly start: Beat; readonly end: Beat } | null;
  readonly readyFlashSummarySeconds?: number | null;
  readonly warnings?: readonly ScriptPreviewWarningCode[];
}

/** Result envelope produced by a detached script preview. */
export interface ScriptPreviewResult {
  readonly ok: boolean;
  readonly status:
    | "previewed"
    | "unchanged"
    | "compile_error"
    | "invalid_parameters"
    | "runtime_error"
    | "unavailable";
  readonly summary: string;
  readonly affectedCount: number;
  readonly affectedObjectIds: readonly string[];
  readonly changedObjectIds: readonly string[];
  readonly beforeFingerprint?: string;
  readonly afterFingerprint?: string;
  readonly diff?: ScriptChartDiffSummary;
  readonly planSummary?: PlanPreviewSummary;
  readonly notices: readonly string[];
  readonly diagnostics: readonly ScriptDiagnostic[];
  readonly reason?: string;
}

/** Collect event signatures across base layers and the extended layer on one line. */
function collectLineEvents(line: JudgeLine): {
  readonly byId: Map<string, string>;
  readonly idless: string[];
} {
  const byId = new Map<string, string>();
  const idless: string[] = [];
  const layers = [...(line.eventLayers ?? []), line.extended];
  layers.forEach((layer, layerPos) => {
    if (!layer) {
      return;
    }
    const layerTag = layerPos === layers.length - 1 ? "ext" : String(layerPos);
    for (const track of EVENT_TRACKS) {
      for (const event of layer[track] ?? []) {
        const sig = `${layerTag}:${track}:${beatValue(event.startTime)}:${beatValue(event.endTime)}:${JSON.stringify(event.start)}:${JSON.stringify(event.end)}:${event.easingType ?? 1}`;
        if (typeof event.id === "string" && event.id) {
          byId.set(event.id, sig);
        } else {
          idless.push(sig);
        }
      }
    }
  });
  return { byId, idless };
}

/** Fingerprint one note's musical fields to detect in-place modifications. */
function noteSignature(note: JudgeLineNote): string {
  return [
    note.type,
    beatValue(note.startTime),
    beatValue(note.endTime),
    note.positionX,
    note.above,
    note.isFake,
    note.speed,
    note.size,
    note.yOffset,
    note.alpha,
  ].join("|");
}

/** Compute a deterministic structural diff between `before` and `after` charts. */
export function computeExtensionScriptChartDiff(
  before: Chart,
  after: Chart,
): ScriptChartDiffSummary {
  const beforeLines = before.judgeLineList ?? [];
  const afterLines = after.judgeLineList ?? [];
  const beforeLineIds = new Set(beforeLines.map((line, index) => line.id ?? `idx:${index}`));
  const afterLineIds = new Set(afterLines.map((line, index) => line.id ?? `idx:${index}`));

  let linesAdded = 0;
  let linesRemoved = 0;
  for (const id of afterLineIds) {
    if (!beforeLineIds.has(id)) {
      linesAdded += 1;
    }
  }
  for (const id of beforeLineIds) {
    if (!afterLineIds.has(id)) {
      linesRemoved += 1;
    }
  }

  const beforeNotesById = new Map<string, { sig: string; lineIndex: number }>();
  const beforeIdlessNotesByLine = new Map<number, string[]>();
  const afterNotesById = new Map<string, { sig: string; lineIndex: number }>();
  const afterUnmatchedNotesByLine = new Map<number, string[]>();
  const beforeEventsById = new Map<string, { sig: string; lineIndex: number }>();
  const beforeIdlessEventsByLine = new Map<number, string[]>();
  const afterEventsById = new Map<string, { sig: string; lineIndex: number }>();
  const afterUnmatchedEventsByLine = new Map<number, string[]>();
  const changedLines = new Set<number>();

  let notesBefore = 0;
  let notesAfter = 0;
  let eventsBefore = 0;
  let eventsAfter = 0;

  beforeLines.forEach((line, lineIndex) => {
    for (const note of line.notes ?? []) {
      notesBefore += 1;
      const sig = noteSignature(note);
      if (typeof note.id === "string" && note.id) {
        beforeNotesById.set(note.id, { sig, lineIndex });
      } else {
        const list = beforeIdlessNotesByLine.get(lineIndex) ?? [];
        list.push(sig);
        beforeIdlessNotesByLine.set(lineIndex, list);
      }
    }
    const lineEvents = collectLineEvents(line);
    for (const [id, sig] of lineEvents.byId) {
      eventsBefore += 1;
      beforeEventsById.set(id, { sig, lineIndex });
    }
    if (lineEvents.idless.length > 0) {
      eventsBefore += lineEvents.idless.length;
      beforeIdlessEventsByLine.set(lineIndex, lineEvents.idless);
    }
  });

  afterLines.forEach((line, lineIndex) => {
    const lineHasBeforeIdlessNotes = (beforeIdlessNotesByLine.get(lineIndex)?.length ?? 0) > 0;
    for (const note of line.notes ?? []) {
      notesAfter += 1;
      const sig = noteSignature(note);
      const hasId = typeof note.id === "string" && note.id.length > 0;
      if (hasId && (beforeNotesById.has(note.id as string) || !lineHasBeforeIdlessNotes)) {
        afterNotesById.set(note.id as string, { sig, lineIndex });
      } else {
        const list = afterUnmatchedNotesByLine.get(lineIndex) ?? [];
        list.push(sig);
        afterUnmatchedNotesByLine.set(lineIndex, list);
      }
    }
    const lineHasBeforeIdlessEvents = (beforeIdlessEventsByLine.get(lineIndex)?.length ?? 0) > 0;
    const lineEvents = collectLineEvents(line);
    for (const [id, sig] of lineEvents.byId) {
      eventsAfter += 1;
      if (beforeEventsById.has(id) || !lineHasBeforeIdlessEvents) {
        afterEventsById.set(id, { sig, lineIndex });
      } else {
        const list = afterUnmatchedEventsByLine.get(lineIndex) ?? [];
        list.push(sig);
        afterUnmatchedEventsByLine.set(lineIndex, list);
      }
    }
    if (lineEvents.idless.length > 0) {
      eventsAfter += lineEvents.idless.length;
      const list = afterUnmatchedEventsByLine.get(lineIndex) ?? [];
      list.push(...lineEvents.idless);
      afterUnmatchedEventsByLine.set(lineIndex, list);
    }
  });

  let notesAdded = 0;
  let notesRemoved = 0;
  let notesModified = 0;
  for (const [id, entry] of afterNotesById) {
    const previous = beforeNotesById.get(id);
    if (!previous) {
      notesAdded += 1;
      changedLines.add(entry.lineIndex);
    } else if (previous.sig !== entry.sig || previous.lineIndex !== entry.lineIndex) {
      notesModified += 1;
      changedLines.add(entry.lineIndex);
    }
  }
  for (const [id, entry] of beforeNotesById) {
    if (!afterNotesById.has(id)) {
      notesRemoved += 1;
      changedLines.add(entry.lineIndex);
    }
  }

  // Reconcile id-less notes structurally per line so no-op charts never report false add/remove.
  const idlessNoteLines = new Set([
    ...beforeIdlessNotesByLine.keys(),
    ...afterUnmatchedNotesByLine.keys(),
  ]);
  for (const lineIndex of idlessNoteLines) {
    const beforeCounts = new Map<string, number>();
    for (const sig of beforeIdlessNotesByLine.get(lineIndex) ?? []) {
      beforeCounts.set(sig, (beforeCounts.get(sig) ?? 0) + 1);
    }
    let unmatchedAfter = 0;
    for (const sig of afterUnmatchedNotesByLine.get(lineIndex) ?? []) {
      const remaining = beforeCounts.get(sig) ?? 0;
      if (remaining > 0) {
        beforeCounts.set(sig, remaining - 1);
      } else {
        unmatchedAfter += 1;
      }
    }
    let unmatchedBefore = 0;
    for (const count of beforeCounts.values()) {
      unmatchedBefore += count;
    }
    const modifiedOnLine = Math.min(unmatchedBefore, unmatchedAfter);
    if (modifiedOnLine > 0 || unmatchedAfter > modifiedOnLine || unmatchedBefore > modifiedOnLine) {
      notesModified += modifiedOnLine;
      notesAdded += unmatchedAfter - modifiedOnLine;
      notesRemoved += unmatchedBefore - modifiedOnLine;
      changedLines.add(lineIndex);
    }
  }

  let eventsAdded = 0;
  let eventsRemoved = 0;
  let eventsModified = 0;
  for (const [id, entry] of afterEventsById) {
    const previous = beforeEventsById.get(id);
    if (!previous) {
      eventsAdded += 1;
      changedLines.add(entry.lineIndex);
    } else if (previous.sig !== entry.sig || previous.lineIndex !== entry.lineIndex) {
      eventsModified += 1;
      changedLines.add(entry.lineIndex);
    }
  }
  for (const [id, entry] of beforeEventsById) {
    if (!afterEventsById.has(id)) {
      eventsRemoved += 1;
      changedLines.add(entry.lineIndex);
    }
  }

  const idlessEventLines = new Set([
    ...beforeIdlessEventsByLine.keys(),
    ...afterUnmatchedEventsByLine.keys(),
  ]);
  for (const lineIndex of idlessEventLines) {
    const beforeCounts = new Map<string, number>();
    for (const sig of beforeIdlessEventsByLine.get(lineIndex) ?? []) {
      beforeCounts.set(sig, (beforeCounts.get(sig) ?? 0) + 1);
    }
    let unmatchedAfter = 0;
    for (const sig of afterUnmatchedEventsByLine.get(lineIndex) ?? []) {
      const remaining = beforeCounts.get(sig) ?? 0;
      if (remaining > 0) {
        beforeCounts.set(sig, remaining - 1);
      } else {
        unmatchedAfter += 1;
      }
    }
    let unmatchedBefore = 0;
    for (const count of beforeCounts.values()) {
      unmatchedBefore += count;
    }
    if (unmatchedAfter > 0 || unmatchedBefore > 0) {
      eventsAdded += unmatchedAfter;
      eventsRemoved += unmatchedBefore;
      changedLines.add(lineIndex);
    }
  }

  const SENTINEL_INFINITE_BEAT = 1_000_000;
  const beforeAreas = before.blockAreaList ?? [];
  const afterAreas = after.blockAreaList ?? [];
  const beforeAreasById = new Map<string, { area: BlockArea; index: number }>();
  beforeAreas.forEach((area, index) => {
    beforeAreasById.set(area.id ?? `idx:${index}`, { area, index });
  });
  const afterAreasById = new Map<string, { area: BlockArea; index: number }>();
  afterAreas.forEach((area, index) => {
    afterAreasById.set(area.id ?? `idx:${index}`, { area, index });
  });

  let blockAreasAdded = 0;
  let blockAreasRemoved = 0;
  let blockAreasModified = 0;
  let blockAreaIntervalsAdded = 0;
  let blockAreaIntervalsRemoved = 0;
  let blockAreaEventsAdded = 0;
  let blockAreaEventsRemoved = 0;
  const changedBlockAreaIndices = new Set<number>();
  const touchedTracks = new Set<BlockAreaEventTrackName>();
  const readyFlashSecondsValues = new Set<number>();
  let minBeat: Beat | null = null;
  let maxBeat: Beat | null = null;
  let hasEmptyIntervalWarning = false;
  let hasExtremeScaleWarning = false;

  const trackBeat = (beat: unknown): void => {
    if (!isBeat(beat) || beatValue(beat) >= SENTINEL_INFINITE_BEAT) {
      return;
    }
    if (!minBeat || compareBeats(beat, minBeat) < 0) {
      minBeat = [...beat] as Beat;
    }
    if (!maxBeat || compareBeats(beat, maxBeat) > 0) {
      maxBeat = [...beat] as Beat;
    }
  };

  const countAreaEvents = (area: BlockArea): number =>
    BLOCK_AREA_EVENT_TRACKS.reduce((sum, track) => sum + (area[track]?.length ?? 0), 0);

  const inspectTouchedArea = (area: BlockArea, prev?: BlockArea): void => {
    const intervals = area.activeIntervals ?? [];
    if (intervals.length === 0) {
      hasEmptyIntervalWarning = true;
    }
    for (const interval of intervals) {
      trackBeat(interval?.startTime);
      trackBeat(interval?.endTime);
      readyFlashSecondsValues.add(resolveReadyFlashSeconds(interval?.readyFlash));
    }
    const unitBox = isUnitSizeNoiseArea(area);
    for (const track of BLOCK_AREA_EVENT_TRACKS) {
      const nextTrack = area[track] ?? [];
      const prevTrack = prev?.[track] ?? [];
      if (!prev || JSON.stringify(prevTrack) !== JSON.stringify(nextTrack)) {
        if (nextTrack.length > 0 || prevTrack.length > 0) {
          touchedTracks.add(track);
        }
        const delta = nextTrack.length - prevTrack.length;
        if (delta > 0) {
          blockAreaEventsAdded += delta;
        } else if (delta < 0) {
          blockAreaEventsRemoved += -delta;
        }
        for (const event of nextTrack) {
          trackBeat(event?.startTime);
          trackBeat(event?.endTime);
          if (!unitBox && (track === "scaleXEvents" || track === "scaleYEvents")) {
            const s = Number(event?.start);
            const e = Number(event?.end);
            if (
              (Number.isFinite(s) && (s <= 0 || s > 10)) ||
              (Number.isFinite(e) && (e <= 0 || e > 10))
            ) {
              hasExtremeScaleWarning = true;
            }
          }
        }
      }
    }
    if (!minBeat && !maxBeat) {
      trackBeat(area.appearTime);
      trackBeat(area.disappearTime);
    }
  };

  for (const [id, entry] of afterAreasById) {
    const previous = beforeAreasById.get(id);
    if (!previous) {
      blockAreasAdded += 1;
      changedBlockAreaIndices.add(entry.index);
      blockAreaIntervalsAdded += entry.area.activeIntervals?.length ?? 0;
      inspectTouchedArea(entry.area);
    } else if (
      previous.area !== entry.area &&
      JSON.stringify(previous.area) !== JSON.stringify(entry.area)
    ) {
      blockAreasModified += 1;
      changedBlockAreaIndices.add(entry.index);
      const prevIntervals = previous.area.activeIntervals?.length ?? 0;
      const nextIntervals = entry.area.activeIntervals?.length ?? 0;
      if (nextIntervals > prevIntervals) {
        blockAreaIntervalsAdded += nextIntervals - prevIntervals;
      } else if (nextIntervals < prevIntervals) {
        blockAreaIntervalsRemoved += prevIntervals - nextIntervals;
      }
      inspectTouchedArea(entry.area, previous.area);
    }
  }
  for (const [id, entry] of beforeAreasById) {
    if (!afterAreasById.has(id)) {
      blockAreasRemoved += 1;
      changedBlockAreaIndices.add(entry.index);
      blockAreaIntervalsRemoved += entry.area.activeIntervals?.length ?? 0;
      blockAreaEventsRemoved += countAreaEvents(entry.area);
    }
  }

  const blockAreaChanged =
    blockAreasAdded > 0 ||
    blockAreasRemoved > 0 ||
    blockAreasModified > 0 ||
    blockAreaIntervalsAdded > 0 ||
    blockAreaIntervalsRemoved > 0 ||
    blockAreaEventsAdded > 0 ||
    blockAreaEventsRemoved > 0;

  const warnings: ScriptPreviewWarningCode[] = [];
  if (blockAreaChanged) {
    if (hasEmptyIntervalWarning) {
      warnings.push("no_active_intervals");
    }
    if (hasExtremeScaleWarning) {
      warnings.push("extreme_scale");
    }
    if (blockAreaEventsAdded > 500) {
      warnings.push("high_event_count");
    }
  }

  const changed =
    linesAdded > 0 ||
    linesRemoved > 0 ||
    notesAdded > 0 ||
    notesRemoved > 0 ||
    notesModified > 0 ||
    eventsAdded > 0 ||
    eventsRemoved > 0 ||
    eventsModified > 0 ||
    blockAreaChanged;

  return {
    changed,
    linesBefore: beforeLines.length,
    linesAfter: afterLines.length,
    linesAdded,
    linesRemoved,
    notesBefore,
    notesAfter,
    notesAdded,
    notesRemoved,
    notesModified,
    eventsBefore,
    eventsAfter,
    eventsAdded,
    eventsRemoved,
    changedLineIndexes: [...changedLines].sort((left, right) => left - right),
    ...(blockAreaChanged || beforeAreas.length > 0 || afterAreas.length > 0
      ? {
          blockAreasBefore: beforeAreas.length,
          blockAreasAfter: afterAreas.length,
          blockAreasAdded,
          blockAreasRemoved,
          blockAreasModified,
          blockAreaIntervalsAdded,
          blockAreaIntervalsRemoved,
          blockAreaEventsAdded,
          blockAreaEventsRemoved,
          changedBlockAreaIndices: [...changedBlockAreaIndices].sort((left, right) => left - right),
          blockAreaTracksTouched: [...touchedTracks],
          affectedBeatRange: minBeat && maxBeat ? { start: minBeat, end: maxBeat } : null,
          readyFlashSummarySeconds:
            readyFlashSecondsValues.size === 1 ? [...readyFlashSecondsValues][0] : null,
          warnings,
        }
      : {}),
  };
}

/** Convert one compiler diagnostic into the public preview diagnostic shape. */
function formatCompilerDiagnostic(entry: Diagnostic): ScriptDiagnostic {
  const stepIndex =
    entry.node[0] === "statements" && typeof entry.node[1] === "number" ? entry.node[1] : undefined;
  const paramsSummary = entry.params
    ? Object.entries(entry.params)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(", ")
    : "";
  const location = entry.node.length > 0 ? entry.node.join(".") : "program";
  const message = paramsSummary
    ? `${entry.code} at ${location} (${paramsSummary})`
    : `${entry.code} at ${location}`;
  return {
    severity: "error",
    code: entry.code,
    message,
    path: [...entry.node],
    ...(stepIndex !== undefined ? { stepIndex } : {}),
    ...(entry.params ? { params: entry.params } : {}),
  };
}

/** Build a failed detached preview envelope with empty impact counts. */
function previewFailure(
  status: Exclude<ScriptPreviewResult["status"], "previewed" | "unchanged">,
  reason: string,
  diagnostics: readonly ScriptDiagnostic[] = [],
  summary = reason,
): ScriptPreviewResult {
  return {
    ok: false,
    status,
    summary,
    affectedCount: 0,
    affectedObjectIds: [],
    changedObjectIds: [],
    notices: [],
    diagnostics,
    reason,
  };
}

/** Convert one parameter issue message into a stable English diagnostic message. */
function parameterIssueMessage(issue: ExtensionParameterIssue): string {
  if (typeof issue.message === "string") {
    return issue.message;
  }
  if (typeof issue.message === "object" && issue.message !== null && "key" in issue.message) {
    return String(issue.message.key);
  }
  return "Invalid script parameter value";
}

/** Build the typed compile environment and parameter schema for one script. */
function compileEnvironmentFor(schema: ExtensionParameterSchema | undefined): {
  readonly environment: CompileEnvironment;
  readonly schema?: ExtensionParameterSchema;
} {
  const parameters = new Map<string, Type>();
  for (const [name, parameter] of Object.entries(schema?.parameters ?? {})) {
    parameters.set(name, parameterType(parameter as ExtensionParameter));
  }
  return {
    environment: { declarations: { properties: [], methods: [] }, parameters },
    schema,
  };
}

/** Optional policy overrides for `previewScript`. Pass `{ aiPolicy: null }` for human UI previews. */
export interface ScriptPreviewOptions {
  readonly aiPolicy?: AiTransactionPolicySnapshot | null;
}

/**
 * Execute one registered script against a detached chart plan without
 * mutating the open chart, returning structured impact statistics for callers
 * that preview scripts before running them.
 */
export async function previewScript(
  script: ScriptSnapshot,
  values?: Readonly<Record<string, unknown>>,
  options?: ScriptPreviewOptions,
): Promise<ScriptPreviewResult> {
  if (script.steps === undefined) {
    return previewFailure("unavailable", "Script has no declarative steps");
  }
  const name = script.label || script.id || "script";
  let program: {
    readonly name: string;
    readonly source: string;
    readonly statements: readonly Statement[];
  };
  try {
    const converted = programFromSteps(script.steps, {
      source: script.source ?? "",
      resolveText: (text) => (typeof text === "string" ? text : text.key),
    });
    program = { name, source: converted.source, statements: converted.statements };
  } catch (error) {
    if (error instanceof StepProgramRefused) {
      return previewFailure("compile_error", error.message, [
        {
          severity: "error",
          code: "step_program_refused",
          message: errorMessage(error),
          path: ["steps"],
          params: { operation: error.operation },
        },
      ]);
    }
    return previewFailure("compile_error", errorMessage(error), [
      {
        severity: "error",
        code: "invalid_steps",
        message: errorMessage(error),
        path: ["steps"],
      },
    ]);
  }

  const session = getSelectionSession();
  if (!session) {
    return previewFailure(
      "unavailable",
      "No chart document is open",
      [],
      "No chart document is open for preview.",
    );
  }

  const { environment, schema } = compileEnvironmentFor(script.parameters);
  const compiled = compileProgram(program, environment);
  const diagnostics = compiled.diagnostics.map(formatCompilerDiagnostic);
  if (!compiled.canExecute || !compiled.typedProgram) {
    const reason = diagnostics[0]?.message ?? "Script failed compilation";
    return previewFailure("compile_error", reason, diagnostics);
  }
  if (values !== undefined && !isRecord(values)) {
    const reason = "Parameter values must be an object";
    return previewFailure("invalid_parameters", reason, [
      ...diagnostics,
      { severity: "error", code: "invalid_parameters", message: reason, path: ["values"] },
    ]);
  }

  let resolvedParams: Readonly<Record<string, ParamValue>> = {};
  if (schema) {
    const lineCount = session.chart.judgeLineList?.length ?? 0;
    const blockAreaCount = session.chart.blockAreaList?.length ?? 0;
    const activeNoise = getSelectedBlockArea(session.chart);
    const selectedBlockAreaIndices =
      session.multiLineNoiseIndices.length > 0
        ? session.multiLineNoiseIndices
        : activeNoise
          ? [activeNoise.index]
          : [];
    const rawInputs = {
      ...defaultValues(schema),
      ...(values ?? {}),
    };
    const formatIssue = (issue: ExtensionParameterIssue): ScriptDiagnostic => ({
      severity: "error",
      code: "invalid_parameters",
      message: `${issue.key}: ${parameterIssueMessage(issue)}`,
      path: ["values", issue.key],
    });
    const validated = validateParameterValues(schema, rawInputs, { lineCount, blockAreaCount });
    if (!validated.ok) {
      const paramDiagnostics = validated.issues.map(formatIssue);
      const reason = paramDiagnostics[0]?.message ?? "Invalid script parameter values";
      return previewFailure("invalid_parameters", reason, [...diagnostics, ...paramDiagnostics]);
    }
    const resolvedValues = resolveParameterValues(schema, validated.values, {
      lineCount,
      blockAreaCount,
      selectedBlockAreaIndices,
    });
    if (!resolvedValues.ok) {
      const paramDiagnostics = resolvedValues.issues.map(formatIssue);
      const reason = paramDiagnostics[0]?.message ?? "Invalid script parameter values";
      return previewFailure("invalid_parameters", reason, [...diagnostics, ...paramDiagnostics]);
    }
    resolvedParams = resolvedValues.values;
  }

  const resolvedAiPolicy =
    options?.aiPolicy === undefined
      ? captureAiTransactionPolicySnapshot()
      : options.aiPolicy === null
        ? undefined
        : options.aiPolicy;
  const planResult = await runTypedProgramAsync(session, compiled.typedProgram, {
    params: resolvedParams,
    ...(resolvedAiPolicy ? { aiPolicy: resolvedAiPolicy } : {}),
  });
  if (!planResult.ok) {
    return previewFailure("runtime_error", planResult.reason, diagnostics);
  }

  const { plan } = planResult;
  const planSummary = summarizeRuntimePlan(session.chart, plan);
  const diff = computeExtensionScriptChartDiff(session.chart, plan.chart);
  const changed = planSummary.changed || diff.changed;
  const notices = plan.notices.map((entry) => (typeof entry === "string" ? entry : entry.key));
  const blockAreaPart =
    (diff.blockAreasAdded ?? 0) > 0 ||
    (diff.blockAreasModified ?? 0) > 0 ||
    (diff.blockAreasRemoved ?? 0) > 0
      ? `, blockAreas +${diff.blockAreasAdded ?? 0}/-${diff.blockAreasRemoved ?? 0}/~${diff.blockAreasModified ?? 0}`
      : "";
  const summary = changed
    ? `Preview affects ${plan.affectedObjectIds.length} object(s) (notes +${diff.notesAdded}/-${diff.notesRemoved}/~${diff.notesModified}, events +${diff.eventsAdded}/-${diff.eventsRemoved}, lines +${diff.linesAdded}/-${diff.linesRemoved}${blockAreaPart}).`
    : "Preview produced no chart changes.";

  return {
    ok: true,
    status: changed ? "previewed" : "unchanged",
    summary,
    affectedCount: plan.affectedObjectIds.length,
    affectedObjectIds: [...plan.affectedObjectIds],
    changedObjectIds: [...plan.changedObjectIds],
    beforeFingerprint: plan.beforeFingerprint,
    afterFingerprint: plan.afterFingerprint,
    diff,
    planSummary,
    notices,
    diagnostics,
  };
}
