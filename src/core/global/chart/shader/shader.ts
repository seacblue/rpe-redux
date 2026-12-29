/**
 * Shader effect definitions and the runtime that activates them for a judge line.
 *
 * Owns the built-in shader names, canonicalisation, shader and line identity,
 * uniform defaults, and the source-loader seam; compiling GLSL and drawing passes
 * belong to the renderer.
 */
import type { Chart } from "../chart.ts";
import { isRecord } from "../../../utils/guards.ts";
import { IntervalIndex } from "../../../utils/intervalIndex.ts";
import { beatNumber, sampleValue, normalizeVars } from "./sampling.ts";
import type { ShaderVars, ShaderTempo } from "./sampling.ts";

/** Built-in shader names in index order; `_2` variants clone a base shader. */
export const SHADER_NAMES = [
  "chromatic",
  "circle_blur",
  "fisheye",
  "glitch",
  "grayscale",
  "noise",
  "pixel",
  "radial_blur",
  "shockwave",
  "vignette",
  "chromatic_2",
  "circle_blur_2",
  "fisheye_2",
  "glitch_2",
  "grayscale_2",
  "noise_2",
  "pixel_2",
  "radial_blur_2",
  "shockwave_2",
  "vignette_2",
  "liquid",
  "flowing",
  "image_noise",
  "snow",
  "glow_effect",
  "flip",
  "night_vision",
  "scanline",
  "rain",
  "rainbow",
  "flare",
  "underwater",
  "fog",
  "kaleidoscope",
  "emboss",
  "sobel",
  "oil_painting",
  "distortion",
  "hologram",
  "burn",
  "camera",
  "lightning",
  "old_tv",
  "bokeh",
  "neon",
  "heat_distortion",
  "rays",
  "color_shift",
  "wave",
  "two_tone",
];

/** Alternate spellings accepted by `canonicalShaderName`, keyed without underscores. */
const aliases = new Map([
  ["radialblur", "radial_blur"],
  ["circleblur", "circle_blur"],
  ["grayscale", "grayscale"],
  ["oldtv", "old_tv"],
  ["oilpainting", "oil_painting"],
  ["heateffect", "heat_distortion"],
]);

/** Resolve a chart or Phira-root GLSL asset path without accepting traversal. */
export function shaderAssetPath(value: unknown): string | null {
  const input = String(value ?? "")
    .trim()
    .replaceAll("\\", "/");
  if (/^[a-zA-Z]:/.test(input)) {
    return null;
  }
  const raw = input.replace(/^\/+/, "");
  if (!raw || !/\.(glsl|frag|vert|vsh|fsh|shader)$/i.test(raw)) {
    return null;
  }
  const parts = raw.split("/");
  return parts.some((part) => !part || part === "." || part === "..") ? null : raw;
}

/**
 * The permissive shape accepted for a shader event.
 *
 * Callers pass either a complete `JudgeLineEvent` or a lightweight object with
 * only a name and line index, so this type declares only fields that are read.
 */
export interface ShaderEventLike {
  shader?: unknown;
  shaderType?: unknown;
  name?: unknown;
  clone?: unknown;
  line?: unknown;
  start?: unknown;
  end?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  global?: unknown;
  order?: unknown;
  vars?: unknown;
  [extra: string]: unknown;
}

/** `shaderLine` only needs the number of judge lines. */
export interface ShaderLineChart {
  judgeLineList?: readonly unknown[];
}

/** Resolve a shader name, path, file name or index to a known built-in name. */
export function canonicalShaderName(value: unknown): string | null {
  if (Number.isInteger(value)) {
    return SHADER_NAMES[Number(value)] ?? null;
  }
  let name = (
    String(value ?? "")
      .trim()
      .replace(/^[/\\]+/, "")
      .split("/")
      .at(-1) ?? ""
  )
    .replace(/\.(glsl|frag)$/i, "")
    .replace(/_pr$/i, "");
  name = name
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replaceAll("-", "_");
  name = aliases.get(name.replaceAll("_", "")) ?? name;
  return SHADER_NAMES.includes(name) ? name : null;
}

/** Tell built-in shader references apart from user asset paths. */
export function builtinShaderReference(value: unknown): boolean {
  const name = canonicalShaderName(value);
  if (!name) {
    return false;
  }
  if (typeof value !== "string") {
    return true;
  }
  const reference = value.replaceAll("\\", "/");
  // A bare name is a built-in selector. A filename is a documentStore reference,
  // except for the legacy Phira `/name_pr.glsl` spelling.
  return (
    (!reference.includes("/") && !/\.(?:glsl|frag|vert|vsh|fsh|shader)$/i.test(reference)) ||
    /^\/?(?:pr\/)?[^/]+_pr\.glsl$/i.test(reference)
  );
}

/** Select the old or portable branch of an embedded built-in shader source. */
export function builtinShaderSource(source: string, legacy = false): string {
  const normalized = source.replace(/\r\n?/g, "\n");
  const match = normalized.match(
    /#ifdef RPEN_LEGACY_SOURCE\n([\s\S]*?)\n#else\n([\s\S]*)\n#endif\s*$/,
  );
  return `// @rpen-builtin\n${match ? `#version 100\n${legacy ? match[1] : match[2]}` : normalized}`;
}

/** Whether a built-in name should use its legacy source variant. */
export function legacyShaderSource(name: string, sourceName = ""): boolean {
  return SHADER_NAMES.indexOf(name) >= 10 && !/(?:_pr\.glsl|\/pr\/)/i.test(sourceName);
}

/** Resolve the shader name an event uses, applying its clone suffix. */
export function shaderIdentity(event: ShaderEventLike): string {
  const value = event.shader ?? event.shaderType ?? event.name;
  const custom = !builtinShaderReference(value) ? shaderAssetPath(value) : null;
  if (custom) {
    return custom;
  }
  const name = canonicalShaderName(value);
  if (!name) {
    return "chromatic";
  }
  return event.clone && SHADER_NAMES.indexOf(name) < 10 ? `${name}_2` : name;
}

/** The event's judge-line index, wrapped into the chart's line range. */
export function shaderLine(event: ShaderEventLike, chart: ShaderLineChart): number {
  const count = chart.judgeLineList?.length ?? 0;
  const index = Number.isInteger(event.line)
    ? Number(event.line)
    : Math.max(0, SHADER_NAMES.indexOf(shaderIdentity(event)));
  return count ? ((index % count) + count) % count : 0;
}

/** One effect with its compiled time interval and stable index. */
interface TimedShaderEffect {
  effect: ShaderEffectDefinition;
  index: number;
  start: number;
  end: number;
}

/** A normalized shader effect: name, judge line, beat interval and variable tracks. */
export interface ShaderEffectDefinition {
  shader: string;
  line: number;
  startBeat: number;
  endBeat: number;
  global: boolean;
  order: number;
  vars: ShaderVars;
  sourceName: string;
  [extra: string]: unknown;
}

/** Normalize unvalidated effect data, or null when it names no known shader. */
function normalizeEffect(effect: unknown, lineIndex = -1): ShaderEffectDefinition | null {
  if (!isRecord(effect) && !Array.isArray(effect)) {
    return null;
  }
  // Arrays are accepted as record-like input alongside plain objects.
  const effectRecord = effect as Record<string, unknown>;
  const sourceValue = effectRecord.shader ?? effectRecord.shaderType ?? effectRecord.name;
  let shader =
    (!builtinShaderReference(sourceValue) ? shaderAssetPath(sourceValue) : null) ??
    canonicalShaderName(sourceValue);
  if (!shader) {
    return null;
  }
  if (effectRecord.clone && SHADER_NAMES.indexOf(shader) < 10) {
    shader += "_2";
  }
  const start = effectRecord.startTime ?? effectRecord.start ?? effectRecord.time1 ?? [0, 0, 1];
  const end = effectRecord.endTime ?? effectRecord.end ?? effectRecord.time2 ?? start;
  return {
    shader,
    line: Number.isInteger(effectRecord.line) ? Number(effectRecord.line) : lineIndex,
    startBeat: beatNumber(start),
    endBeat: beatNumber(end, beatNumber(start)),
    global: Boolean(effectRecord.global),
    order: Number(effectRecord.order ?? 0),
    vars: normalizeVars(effectRecord.vars),
    sourceName: String(effectRecord.shader ?? effectRecord.name ?? ""),
  };
}

/** Collects `effects`, `shaderEvents`, `META.effects` and line paint events. */
function chartEffects(chart: Chart): ShaderEffectDefinition[] {
  const effects: ShaderEffectDefinition[] = [];
  const roots: unknown[] = [chart.effects, chart.shaderEvents, chart.META?.effects]
    .filter(Array.isArray)
    .flat();
  for (const effect of roots) {
    // `normalizeEffect` already stores the resolved line, so it is not reassigned here.
    const normalized = normalizeEffect(
      effect,
      isRecord(effect) || Array.isArray(effect)
        ? shaderLine(effect as Record<string, unknown>, chart)
        : -1,
    );
    if (normalized) {
      effects.push(normalized);
    }
  }
  for (const [lineIndex, line] of (chart.judgeLineList ?? []).entries()) {
    for (const event of line.extended?.paintEvents ?? []) {
      const normalized = normalizeEffect(event, lineIndex);
      if (normalized) {
        effects.push(normalized);
      }
    }
  }
  return effects.sort(
    (left, right) => left.order - right.order || left.startBeat - right.startBeat,
  );
}

/** An active effect: normalized definition plus uniforms interpolated for this frame. */
export interface ActiveShaderEffect extends ShaderEffectDefinition {
  /** Interpolated uniform values: scalars are numbers and vectors are number arrays. */
  values: Record<string, unknown>;
}

/**
 * Host-owned shader source loader.
 *
 * The host resolves `redux/shaders/...` paths and returns their text; `null`
 * means the source is unavailable and the renderer shows the unprocessed frame.
 */
export type ShaderSourceLoader = (path: string, chartName?: string) => Promise<string | null>;

/** Resolve the source key used by both asynchronous loading and frame reads. */
function shaderSourceKey(name: string, sourceName: string): string {
  const custom = shaderAssetPath(sourceName) ?? shaderAssetPath(name);
  if (custom) {
    return custom;
  }
  const builtin = canonicalShaderName(name) ?? canonicalShaderName(sourceName) ?? name;
  return /(?:_pr\.glsl|\/pr\/)/i.test(sourceName) ? `${builtin}:pr` : builtin;
}

/** Loads shader sources and reports the effects active at a chart time. */
export class ShaderRuntime {
  declare invalidate: () => void;
  declare loadSource: ShaderSourceLoader;
  declare chart: Chart | null;
  declare chartName: string;
  declare tempo: ShaderTempo | null;
  /** Document content revision the current effect set was built from. */
  declare compiledRevision: number | undefined;
  declare effects: ShaderEffectDefinition[];
  declare activeIndex: IntervalIndex<TimedShaderEffect>;
  declare sources: Map<string, string>;
  declare loading: Set<string>;
  /** Source keys the current effects still reference; older text is released. */
  declare sourcesWanted: Set<string>;
  /** Source identities used to prove a note-only chart revision keeps effects unchanged. */
  declare effectRootSources: readonly unknown[];
  declare paintEventSources: readonly unknown[];
  /** Bumped whenever loaded source text changes; callers use it as a cache key. */
  declare sourceRevision: number;
  /** Reusable interval candidates for the per-frame active-effect query. */
  declare activeCandidates: TimedShaderEffect[];
  /** Monotonic epoch incremented on document clear or chart switch to discard stale loads. */
  private loadEpoch = 0;
  /** Per-key active load tokens so targeted invalidation cancels only that source. */
  private readonly loadingTokens = new Map<string, object>();
  /** Reusable active-effect list returned by the preview frame path. */
  private readonly activeFrameList: ActiveShaderEffect[] = [];
  /** Reusable active effect objects for the preview frame path. */
  private readonly activeFrameEffects: Array<ActiveShaderEffect | undefined> = [];
  /** Reusable uniform records paired with `activeFrameEffects`. */
  private readonly activeFrameValues: Array<Record<string, unknown> | undefined> = [];
  /** Keys currently present in each reusable uniform record. */
  private readonly activeFrameValueKeys: string[][] = [];

  /** Create a runtime; `invalidate` is called when loaded sources change. */
  constructor(invalidate: () => void = () => {}, loadSource: ShaderSourceLoader) {
    this.invalidate = invalidate;
    this.loadSource = loadSource;
    this.chart = null;
    this.chartName = "";
    this.tempo = null;
    this.compiledRevision = undefined;
    this.effects = [];
    this.activeIndex = new IntervalIndex<TimedShaderEffect>(
      [],
      (entry) => entry.start,
      (entry) => entry.end,
    );
    this.sources = new Map();
    this.loading = new Set();
    this.sourcesWanted = new Set();
    this.effectRootSources = [];
    this.paintEventSources = [];
    this.sourceRevision = 0;
    this.activeCandidates = [];
  }

  /** Reset chart effects, caches, and in-flight source loads for a closed document. */
  clear(): void {
    this.loadEpoch += 1;
    this.chart = null;
    this.tempo = null;
    this.compiledRevision = undefined;
    this.effects = [];
    this.activeIndex = new IntervalIndex<TimedShaderEffect>(
      [],
      (entry) => entry.start,
      (entry) => entry.end,
    );
    this.sources.clear();
    this.loading.clear();
    this.loadingTokens.clear();
    this.sourcesWanted.clear();
    this.effectRootSources = [];
    this.paintEventSources = [];
    this.activeCandidates.length = 0;
    this.activeFrameList.length = 0;
    this.activeFrameEffects.length = 0;
    this.activeFrameValues.length = 0;
    this.activeFrameValueKeys.length = 0;
    this.sourceRevision += 1;
  }

  /** Update the chart path used to resolve relative shader assets. */
  setChartName(chartName: string): void {
    const next = String(chartName ?? "");
    if (next === this.chartName) {
      return;
    }
    this.chartName = next;
    this.clear();
    this.invalidate();
  }

  /**
   * Rebuild active intervals when the chart, tempo, or document revision changes.
   *
   * A paged document keeps one chart object while events are edited, so the
   * revision is what makes a shader or paint event change visible.
   */
  compile(chart: Chart, tempo: ShaderTempo | null, revision?: number): void {
    if (this.chart === chart && this.tempo === tempo && this.compiledRevision === revision) {
      return;
    }
    if (this.canReuseEffects(chart, tempo)) {
      // A note-only copy-on-write revision changes the preview chart identity,
      // but not shader source arrays or effect timing. Keep the interval index
      // and source set instead of rescanning every judge line on the paint path.
      this.chart = chart;
      this.tempo = tempo;
      this.compiledRevision = revision;
      return;
    }
    this.chart = chart;
    this.tempo = tempo;
    this.compiledRevision = revision;
    this.effects = chartEffects(chart);
    const timed = this.effects.map((effect, index) => ({
      effect,
      index,
      start: tempo?.seconds(effect.startBeat) ?? effect.startBeat,
      end: tempo?.seconds(effect.endBeat) ?? effect.endBeat,
    }));
    this.activeIndex = new IntervalIndex(
      timed,
      (entry) => entry.start,
      (entry) => entry.end,
    );
    this.effectRootSources = [chart.effects, chart.shaderEvents, chart.META?.effects];
    this.paintEventSources = (chart.judgeLineList ?? []).map((line) => line.extended?.paintEvents);
    this.sourcesWanted = new Set(
      this.effects.map((effect) => shaderSourceKey(effect.shader, effect.sourceName)),
    );
    // A chart switch or an edit that drops an effect must not keep its GLSL text
    // alive; loaded sources are only useful while an effect still references them.
    let pruned = false;
    for (const key of this.sources.keys()) {
      if (!this.sourcesWanted.has(key)) {
        this.sources.delete(key);
        pruned = true;
      }
    }
    for (const key of this.loading) {
      if (!this.sourcesWanted.has(key)) {
        this.loading.delete(key);
        this.loadingTokens.delete(key);
      }
    }
    if (pruned) {
      this.sourceRevision += 1;
    }
    for (const effect of this.effects) {
      this.load(effect.shader, effect.sourceName);
    }
  }

  /** Prove that a copy-on-write chart revision leaves all shader inputs intact. */
  private canReuseEffects(chart: Chart, tempo: ShaderTempo | null): boolean {
    if (!this.chart || this.tempo !== tempo) {
      return false;
    }
    const roots = [chart.effects, chart.shaderEvents, chart.META?.effects];
    if (roots.some((source, index) => source !== this.effectRootSources[index])) {
      return false;
    }
    const lines = chart.judgeLineList ?? [];
    if (lines.length !== this.paintEventSources.length) {
      return false;
    }
    return lines.every(
      (line, index) => line.extended?.paintEvents === this.paintEventSources[index],
    );
  }

  /** Fetch a shader source once, preferring the preview variant when requested. */
  async load(name: string, sourceName = ""): Promise<void> {
    const assetPath = shaderAssetPath(sourceName) ?? shaderAssetPath(name);
    const previewSource = /(?:_pr\.glsl|\/pr\/)/i.test(sourceName);
    const key = shaderSourceKey(name, sourceName);
    if (this.sources.has(key) || this.loading.has(key)) {
      return;
    }
    const epoch = this.loadEpoch;
    const chartName = this.chartName;
    const token = {};
    const isCurrent = (): boolean =>
      epoch === this.loadEpoch && this.loadingTokens.get(key) === token;
    const finishLoading = (): void => {
      this.loading.delete(key);
      this.loadingTokens.delete(key);
    };
    this.loading.add(key);
    this.loadingTokens.set(key, token);
    try {
      if (assetPath) {
        try {
          const assetText = await this.loadSource(assetPath, chartName);
          if (!isCurrent() || !this.sourcesWanted.has(key)) {
            return;
          }
          if (assetText !== null) {
            this.sources.set(key, assetText);
            finishLoading();
            this.sourceRevision += 1;
            this.invalidate();
            return;
          }
        } catch {
          if (!isCurrent()) {
            return;
          }
          /* A missing document asset may still be a built-in reference. */
        }
        if (!builtinShaderReference(sourceName) && !builtinShaderReference(name)) {
          if (isCurrent()) {
            finishLoading();
            this.invalidate();
          }
          return;
        }
      }
      const builtin = canonicalShaderName(name) ?? canonicalShaderName(sourceName) ?? name;
      const portable = `redux/shaders/pr/${builtin}_pr.glsl`;
      const plain = `redux/shaders/${builtin}.glsl`;
      try {
        for (const path of previewSource ? [portable, plain] : [plain, portable]) {
          const text = await this.loadSource(path, chartName);
          if (!isCurrent() || !this.sourcesWanted.has(key)) {
            return;
          }
          if (text !== null) {
            this.sources.set(
              key,
              builtinShaderSource(text, legacyShaderSource(builtin, sourceName)),
            );
            this.sourceRevision += 1;
            break;
          }
        }
      } catch {
        /* WebGL gracefully falls back to the unprocessed preview. */
      }
      if (isCurrent()) {
        finishLoading();
        this.invalidate();
      }
    } finally {
      if (isCurrent()) {
        finishLoading();
      }
    }
  }

  /** Effects active at `seconds`, with their uniforms sampled for this frame. */
  active(seconds: number): ActiveShaderEffect[] {
    const active = this.activeInto(seconds);
    return active.map((effect) => ({ ...effect, values: { ...effect.values } }));
  }

  /**
   * Fill caller-owned storage with active effects without allocating per-frame
   * effect objects or uniform records. The returned entries are invalidated by
   * the next call on this runtime and must be consumed synchronously.
   */
  activeInto(
    seconds: number,
    target: ActiveShaderEffect[] = this.activeFrameList,
  ): ActiveShaderEffect[] {
    target.length = 0;
    const candidates = this.activeIndex.queryItemsInto(seconds, seconds, this.activeCandidates);
    candidates.sort((left, right) => left.index - right.index);
    for (const { effect, index } of candidates) {
      const beat = this.tempo?.beat?.(seconds) ?? seconds;
      if (beat < effect.startBeat || beat >= effect.endBeat) {
        continue;
      }
      const values = this.activeFrameValues[index] ?? {};
      const valueKeys = this.activeFrameValueKeys[index] ?? [];
      for (const key of valueKeys) {
        delete values[key];
      }
      valueKeys.length = 0;
      for (const [name, events] of Object.entries(effect.vars)) {
        const value = sampleValue(events, seconds, this.tempo, events[0]?.start);
        if (value !== undefined) {
          values[name] = value;
          valueKeys.push(name);
        }
      }
      this.activeFrameValues[index] = values;
      this.activeFrameValueKeys[index] = valueKeys;
      const cached = this.activeFrameEffects[index] ?? { ...effect, values };
      Object.assign(cached, effect);
      cached.values = values;
      this.activeFrameEffects[index] = cached;
      target.push(cached);
    }
    return target;
  }

  /** Loaded source text for `name`, or an empty string when it is not loaded. */
  source(name: string, sourceName = ""): string {
    const key = shaderSourceKey(name, sourceName);
    return this.sources.get(key) ?? "";
  }

  /** Drop one custom source so the next frame loads its externally edited text. */
  invalidateSource(path: string): void {
    const key = shaderAssetPath(path);
    if (key) {
      this.sources.delete(key);
      this.loading.delete(key);
      this.loadingTokens.delete(key);
      this.sourceRevision += 1;
      for (const effect of this.effects) {
        if (shaderAssetPath(effect.sourceName) === key || shaderAssetPath(effect.shader) === key) {
          void this.load(effect.shader, effect.sourceName);
        }
      }
    }
  }
}

/** Scalar and vector defaults shared by every shader-uniform lookup. */
const SHADER_UNIFORM_DEFAULTS: Record<string, number | readonly number[]> = {
  sampleCount: 3,
  power: 0.03,
  size: 3,
  rate: 0.6,
  speed: 1,
  blockCount: 30.5,
  colorRate: 0.01,
  factor: 1,
  seed: 81,
  centerX: 0.5,
  centerY: 0.5,
  progress: 0.2,
  width: 0.1,
  distortion: 0.8,
  expand: 10,
  extend: 0.25,
  radius: 15,
  frequency: 10,
  amplitude: 0.02,
  speedx: 1,
  speedy: 1,
  snowCount: 100,
  direction: [1, 0],
  threshold: 0.5,
  intensity: 1,
  density: 1,
  lightpos: [0.5, 0.5],
  fogColor: [0.5, 0.5, 0.5, 1],
  fogStart: 0,
  fogEnd: 1,
  segments: 8,
  center: [0.5, 0.5],
  angle: 0,
  hologramColor: [0, 1, 1, 1],
  burnColor: [1, 0.2, 0, 1],
  zoom: 1,
  offset: 0,
  rotation: 0,
  numBolts: 5,
  flashDuration: 0.1,
  rainColor: [0.4, 0.6, 1, 1],
  height: 1,
  strength: 1,
  blurRadius: 1,
  exposure: 1,
  decay: 1,
  weight: 0.5,
  hueShift: 0,
  saturationShift: 0,
  valueShift: 0,
  color1: [0, 0, 0, 1],
  color2: [1, 1, 1, 1],
};

/** Built-in uniform default for `name`, or undefined when the shader declares none. */
export function defaultShaderUniform(
  name: string,
  resolution: number[] = [1350, 900],
): number | number[] | undefined {
  if (name === "resolution") {
    return resolution;
  }
  const value = SHADER_UNIFORM_DEFAULTS[name];
  if (value === undefined) {
    return undefined;
  }
  return typeof value === "number" ? value : [...value];
}
