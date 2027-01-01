/**
 * What a judge line is for, and which authoring fields still carry meaning.
 *
 * A line is not always a playable judge line. The editor also uses one as a
 * game-UI binding, and imported charts can carry a text line. Those purposes
 * share the transform/event container but not the notes, texture, mask, anchor,
 * or ordering fields. Noise authoring belongs to the chart-level block-area model.
 */
import type { JudgeLine } from "../chart.ts";

/** The role a line plays in the chart or editor UI. */
export type JudgeLinePurpose = "standard" | "texture" | "ui" | "text";

/** Which authoring fields and behaviors a line purpose keeps available. */
export interface JudgeLineTraits {
  readonly purpose: JudgeLinePurpose;
  readonly isTexture: boolean;
  readonly isUi: boolean;
  readonly isText: boolean;
  readonly allowsNotes: boolean;
  readonly allowsAlphaEvents: boolean;
  readonly allowsSpeedEvents: boolean;
  readonly allowsTexture: boolean;
  readonly allowsMask: boolean;
  readonly allowsAnchor: boolean;
  readonly allowsZOrder: boolean;
  readonly allowsUiBinding: boolean;
}

/** Standard playable line with every standard authoring field. */
const STANDARD: JudgeLineTraits = Object.freeze({
  purpose: "standard",
  isTexture: false,
  isUi: false,
  isText: false,
  allowsNotes: true,
  allowsAlphaEvents: true,
  allowsSpeedEvents: true,
  allowsTexture: true,
  allowsMask: true,
  allowsAnchor: false,
  allowsZOrder: true,
  allowsUiBinding: true,
});

/** Custom-texture line: visuals and anchor, no notes or speed track. */
const TEXTURE: JudgeLineTraits = Object.freeze({
  ...STANDARD,
  purpose: "texture",
  isTexture: true,
  allowsNotes: false,
  allowsSpeedEvents: false,
  allowsMask: false,
  allowsAnchor: true,
  allowsUiBinding: false,
});

/** Line bound to a game UI element. */
const UI: JudgeLineTraits = Object.freeze({
  ...STANDARD,
  purpose: "ui",
  isUi: true,
  allowsNotes: false,
  allowsSpeedEvents: false,
  allowsTexture: false,
  allowsMask: false,
  allowsAnchor: false,
  allowsZOrder: false,
});

/** Text line: text events only. */
const TEXT: JudgeLineTraits = Object.freeze({
  ...STANDARD,
  purpose: "text",
  isText: true,
  allowsNotes: false,
  allowsSpeedEvents: false,
  allowsTexture: false,
  allowsMask: false,
  allowsAnchor: false,
  allowsUiBinding: false,
});

/** Traits for a missing line: every optional field is unavailable. */
const EMPTY: JudgeLineTraits = Object.freeze({
  ...STANDARD,
  allowsNotes: false,
  allowsAlphaEvents: false,
  allowsSpeedEvents: false,
  allowsTexture: false,
  allowsMask: false,
  allowsAnchor: false,
  allowsZOrder: false,
  allowsUiBinding: false,
});

/** Resolve the line purpose; UI bindings take precedence over text and textures. */
export function judgeLineTraits(line: JudgeLine | undefined): JudgeLineTraits {
  if (!line) {
    return EMPTY;
  }
  if (line.attachUI) {
    return UI;
  }
  // Older charts can carry text events on a playable line. Once a line already
  // owns notes, keep that legacy ownership instead of making existing content
  // impossible to edit; an empty text-event line remains note-ineligible.
  if (line.extended?.textEvents?.length && !(line.notes?.length ?? 0)) {
    return TEXT;
  }
  if (line.Texture && line.Texture !== "line.png") {
    return TEXTURE;
  }
  return STANDARD;
}

/** Intersection for batch editing: a field is shown only when every line keeps it. */
export function combineJudgeLineTraits(lines: readonly JudgeLine[]): JudgeLineTraits {
  if (!lines.length) {
    return EMPTY;
  }
  const traits = lines.map(judgeLineTraits);
  const first = traits[0];
  const every = (key: keyof JudgeLineTraits): boolean =>
    traits.every((entry) => entry[key] === true);
  return {
    purpose: traits.every((entry) => entry.purpose === first.purpose) ? first.purpose : "standard",
    isTexture: every("isTexture"),
    isUi: every("isUi"),
    isText: every("isText"),
    allowsNotes: every("allowsNotes"),
    allowsAlphaEvents: every("allowsAlphaEvents"),
    allowsSpeedEvents: every("allowsSpeedEvents"),
    allowsTexture: every("allowsTexture"),
    allowsMask: every("allowsMask"),
    allowsAnchor: every("allowsAnchor"),
    allowsZOrder: every("allowsZOrder"),
    allowsUiBinding: every("allowsUiBinding"),
  };
}

/** Whether new notes can be placed on this line. */
export function lineAllowsNotes(line: JudgeLine | undefined): boolean {
  return judgeLineTraits(line).allowsNotes;
}
