/** First-run preference defaults shared by the setup form and its persistence seam. */
import { PHIRA_NOTE_SCALE_MAX, PHIRA_NOTE_SCALE_MIN } from "../../core/media/noteSkin.ts";
import { HIT_SOUND_KINDS } from "../../core/media/hitsounds.ts";
import { values } from "../../core/state/values.ts";
import { displayValues } from "../screens/settings/editorDisplaySettings.ts";

/** Aspect-ratio presets offered before the editor has a chart open. */
export const FIRST_RUN_RATIO_OPTIONS = ["4:3", "3:2", "16:9"] as const;

/** Values collected by the first-run quick-preferences prompt. */
export interface QuickPreferences {
  /** Relative size of notes in the preview surface. */
  noteSize: number;
  /** Music playback volume in the range 0..1. */
  musicVolume: number;
  /** Shared hit-sound volume in the range 0..1. */
  effectsVolume: number;
  /** Preview surface width-to-height ratio. */
  previewRatio: (typeof FIRST_RUN_RATIO_OPTIONS)[number];
}

const DEFAULTS: QuickPreferences = Object.freeze({
  noteSize: 1,
  musicVolume: 0.75,
  effectsVolume: 0.3,
  previewRatio: "4:3",
});

/** Clamp a numeric setup value to the range accepted by its setting. */
function bounded(value: number, minimum: number, maximum: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, value)) : fallback;
}

/** Read one numeric setting without exposing malformed stored values to the form. */
function readNumber(id: string, fallback: number): number {
  if (!values.byId.has(id)) {
    return fallback;
  }
  const value = Number(values.byId.get<unknown>(id));
  return Number.isFinite(value) ? value : fallback;
}

/** Read the current settings as the initial draft shown by the setup prompt. */
export function readQuickPreferences(): QuickPreferences {
  const width = displayValues.ratioWidth.get();
  const height = displayValues.ratioHeight.get();
  const ratio = `${width}:${height}`;
  const effects = HIT_SOUND_KINDS.map((kind) =>
    readNumber(`hitsound-${kind}`, DEFAULTS.effectsVolume),
  );
  return normalizeQuickPreferences({
    noteSize: bounded(
      readNumber("note-size", DEFAULTS.noteSize),
      PHIRA_NOTE_SCALE_MIN,
      PHIRA_NOTE_SCALE_MAX,
      DEFAULTS.noteSize,
    ),
    musicVolume: bounded(readNumber("volume", DEFAULTS.musicVolume), 0, 1, DEFAULTS.musicVolume),
    effectsVolume: bounded(
      effects.reduce((total, value) => total + value, 0) / effects.length,
      0,
      1,
      DEFAULTS.effectsVolume,
    ),
    previewRatio: FIRST_RUN_RATIO_OPTIONS.includes(ratio as QuickPreferences["previewRatio"])
      ? (ratio as QuickPreferences["previewRatio"])
      : DEFAULTS.previewRatio,
  });
}

/** Normalize untrusted form values before they reach the settings registry. */
export function normalizeQuickPreferences(next: QuickPreferences): QuickPreferences {
  return {
    noteSize: bounded(next.noteSize, PHIRA_NOTE_SCALE_MIN, PHIRA_NOTE_SCALE_MAX, DEFAULTS.noteSize),
    musicVolume: bounded(next.musicVolume, 0, 1, DEFAULTS.musicVolume),
    effectsVolume: bounded(next.effectsVolume, 0, 1, DEFAULTS.effectsVolume),
    previewRatio: FIRST_RUN_RATIO_OPTIONS.includes(next.previewRatio)
      ? next.previewRatio
      : DEFAULTS.previewRatio,
  };
}

/** Persist the choices made by the first-run setup form as explicit user settings. */
export function applyQuickPreferences(next: QuickPreferences): void {
  const normalized = normalizeQuickPreferences(next);
  const [width, height] = normalized.previewRatio.split(":");
  values.byId.setUser("note-size", String(normalized.noteSize));
  values.byId.setUser("volume", String(normalized.musicVolume));
  const effects = normalized.effectsVolume;
  for (const kind of HIT_SOUND_KINDS) {
    values.byId.setUser(`hitsound-${kind}`, String(effects));
  }
  values.byId.setUser("preview-ratio-width", width);
  values.byId.setUser("preview-ratio-height", height);
}
