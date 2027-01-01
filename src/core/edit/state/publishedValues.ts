/**
 * The editor's values.
 *
 * These are the numbers and flags the toolbar fields show, the transport
 * publishes and a script may read: declared once here, read and written through
 * `core/state/values.ts`, and rendered nowhere. A toolbar row names an id and the field
 * draws it, which is why a field is data and not a component of its own.
 *
 * The split from settings is deliberate. A value that belongs to the *document*
 * — the subdivision, the grid count, the chart offset — is not declared durable
 * here: it is written by the project's own save, and a preferences file that
 * carried it would fight the chart the user opens next.
 */
import { defineValue } from "../../state/values.ts";
import type { LineSelectionToken } from "./lineSelectionTokens.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import {
  NOISE_TIMELINE_TRACKS,
  type MultiLineMode,
  type NoiseTimelineTrackId,
} from "../session/session.ts";

/** The judgeline the editor is on, as the line field's text. */
export const editorLine = defineValue({ id: "editor.line", initial: "0" });

/** What the toolbar's line field displays: the active line or the compact selection. */
export const editorLineInput = defineValue({ id: "editor.lineInput", initial: "0" });

/** The active judge line's parent index, or an empty string when it has none. */
export const editorParentLine = defineValue({ id: "editor.parentLine", initial: "" });

/** A stable, label-ready view of one judge line for the toolbar picker. */
export interface EditorLineOption {
  index: number;
  /** The full localized label, number included. */
  label: string;
  /** The group and line name without the number, so a list can draw a tab column. */
  name: string;
  group: string;
}

/** The label of every judgeline, so the line field can say what the index holds. */
export const editorLineLabels = defineValue({
  id: "editor.lineLabels",
  initial: [] as readonly string[],
});

/** Folder-grouped line labels for the toolbar selection popover. */
export const editorLineOptions = defineValue({
  id: "editor.lineOptions",
  initial: [] as readonly EditorLineOption[],
});

/**
 * Every folder label in chart order, including folders that currently hold no
 * lines. The toolbar picker and the multi-line list draw a folder row from this
 * list, so an added empty folder is visible before its first line exists.
 */
export const editorLineGroups = defineValue({
  id: "editor.lineGroups",
  initial: [] as readonly string[],
});

/**
 * The shared line selection owned by the toolbar.
 *
 * Multi-line editing is a separate flag. Keeping the set independent is what
 * lets the user select lines for batch properties without switching the
 * timeline into multi-line rendering.
 */
export const editorLineSelection = defineValue({
  id: "editor.lineSelection",
  initial: [] as readonly number[],
});

/**
 * The authored expression behind `editor.lineSelection`.
 *
 * The resolved line list stays the editing truth; this value preserves how the
 * user wrote it, including step ranges and folder names. Surface writers set
 * the tokens before the selection so the binding always reads a matching pair.
 */
export const editorLineTokens = defineValue({
  id: "editor.lineTokens",
  initial: [] as readonly LineSelectionToken[],
});

/**
 * The judge-line folder the tree has selected, or null while a line is.
 *
 * Folder mode and `editor.lineSelection` are mutually exclusive: selecting a
 * folder clears the line selection, and any non-empty line selection leaves
 * folder mode. The line panel's selection helper owns that rule, so writers do
 * not each repeat half of it.
 */
export const editorLineFolderGroup = defineValue<number | null>({
  id: "editor.lineFolderGroup",
  initial: null,
});

/** Whether the multi-line editor is using the shared line selection. */
export const editorMultiLineEnabled = defineValue({
  id: "editor.multiLineEnabled",
  initial: false,
});

/** A chart with one line has nowhere to step, so the field is disabled. */
export const editorLineNavigationDisabled = defineValue({
  id: "editor.lineNavigationDisabled",
  initial: true,
});

/** How many parts one beat is cut into. Drafted by the field, committed by the editor. */
export const editorDivision = defineValue({ id: "editor.division", initial: "4" });

/** How many grid lines one beat is drawn with. Same drafting rule as the subdivision. */
export const editorGridCount = defineValue({ id: "editor.gridCount", initial: "11" });

/**
 * The aspect ratio the stage previews at.
 *
 * Starts at the ratio the preview opens with, so the field shows what the canvas
 * is doing before anyone touches it; the editor writes it back whenever the
 * ratio is re-applied from the settings.
 */
export const editorPreviewRatio = defineValue({ id: "editor.previewRatio", initial: "4:3" });

/** How fast the transport runs. The rate field writes it, the editor applies it. */
export const editorRate = defineValue({ id: "editor.rate", initial: "1" });

/** The chart's audio offset in milliseconds, published by the editor. */
export const editorOffset = defineValue({ id: "editor.offset", initial: "0" });

/** The beat the seek action jumps to. A script sets it; nothing draws it. */
export const editorSeekBeat = defineValue({ id: "editor.seekBeat", initial: "0" });

/** Whether the transport is running. Published by the frame loop, drawn by the play button. */
export const editorPlaying = defineValue({ id: "editor.playing", initial: false });

/** Active A-B loop range in audio seconds, or null while the loop is inactive. */
export interface EditorLoopRange {
  readonly start: number;
  readonly end: number;
}

const sameLoopRange = (left: EditorLoopRange | null, right: EditorLoopRange | null): boolean =>
  left === right ||
  (left !== null && right !== null && left.start === right.start && left.end === right.end);

/** The active editor A-B range in audio seconds, highlighted on the full-track progress bar. */
export const editorLoopRange = defineValue<EditorLoopRange | null>({
  id: "editor.loopRange",
  initial: null,
  equals: sameLoopRange,
});

/**
 * The project document store behind the open document, or an empty string.
 *
 * Import reports are keyed by project, so the title bar needs the current one to
 * decide whether to show the compatibility badge.
 */
export const editorDocumentId = defineValue({ id: "editor.projectId", initial: "" });

/**
 * Whether a hold-to-audition gesture owns the transport.
 *
 * The audio clock is running during audition, but the play button does not look
 * active or accept a second transport action while the hold is active. The
 * gesture may also focus the preview and restore the layout on release.
 */
export const editorAuditioning = defineValue({
  id: "editor.auditioning",
  initial: false,
});

/** Which preview audition owns the toolbar hold indicator, or null when idle. */
export const editorAuditionKind = defineValue<"restore" | "stay" | null>({
  id: "editor.auditionKind",
  initial: null,
});

/** How many milliseconds one beat occupies on screen. */
export const editorScale = defineValue({ id: "editor.scale", initial: "500" });

/**
 * The live timeline scale while a zoom gesture is animating.
 *
 * `editorScale` is a registry value: every toolbar row subscribes to the registry,
 * so writing it per frame repaints the whole bar and the animation drops frames. A
 * zoom publishes its intermediate values here instead, which only the stretch rail
 * watches, and writes `editorScale` once when the gesture settles.
 */
export const editorScaleLive = defineValue({ id: "editor.scaleLive", initial: "500" });

/** Whether note placement and horizontal dragging snap to the X grid. */
export const editorSnapX = defineValue({ id: "editor.snapX", initial: true });

/** Whether placing and dragging snap to the vertical beat grid. */
export const editorSnapY = defineValue({ id: "editor.snapY", initial: true });

/** Whether the stage draws the realtime preview. */
export const editorRealtimePreviewEnabled = defineValue({
  id: "editor.realtimePreviewEnabled",
  initial: true,
});

/**
 * Whether the timeline is drawn as more than one panel.
 *
 * Published by the session renderer from the live session object, the same way the
 * transport publishes `editor.playing`: the session owns the flag, and this is where
 * a component that must not reach into the session reads it.
 */
export const editorMultiLineActive = defineValue({
  id: "editor.multiLineActive",
  initial: false,
});

/** Which area the multi-panel timeline edits. Read with `editorMultiLineActive`. */
export const editorMultiLineMode = defineValue<MultiLineMode>({
  id: "editor.multiLineMode",
  initial: "notes",
});

/** Whether multi-line notes share one combined field; false gives each line its own. */
export const editorMultiLineMerge = defineValue({
  id: "editor.multiLineMerge",
  initial: true,
});

/** Label-ready view of one native noise area for the toolbar picker and multi-line list. */
export interface EditorNoiseOption {
  readonly index: number;
  readonly key: string;
  readonly name: string;
  readonly label: string;
  readonly color?: unknown;
  readonly isInvert: boolean;
}

/** Authored native noise areas published for the toolbar picker and multi-line list. */
export const editorNoiseOptions = defineValue<readonly EditorNoiseOption[]>({
  id: "editor.noiseOptions",
  initial: [],
});

/** Optional `#` noise-area index filter; an empty filter falls back to the active selection. */
export const editorMultiLineNoiseIndices = defineValue<readonly number[]>({
  id: "editor.multiLineNoiseIndices",
  initial: [],
});

/** Label-ready view of one placed media element for the toolbar selector. */
export interface EditorMediaElementOption {
  readonly id: ChartObjectId;
  readonly index: number;
  /** Zero-based index into `editorMediaElementGroups`. */
  readonly group: number;
  readonly label: string;
  readonly name: string;
}

/** Placed media elements published for the toolbar selector. */
export const editorMediaElementOptions = defineValue<readonly EditorMediaElementOption[]>({
  id: "editor.mediaElementOptions",
  initial: [],
});

/** Every media-element folder in chart order, including folders without rows. */
export const editorMediaElementGroups = defineValue<readonly string[]>({
  id: "editor.mediaElementGroups",
  initial: [],
});

/** The placed media elements selected through the toolbar selector. */
export const editorMediaElementSelection = defineValue<readonly ChartObjectId[]>({
  id: "editor.mediaElementSelection",
  initial: [],
});

/** Visible tracks rendered inside the native noise-area timeline. */
export const editorMultiLineNoiseTracks = defineValue<readonly NoiseTimelineTrackId[]>({
  id: "editor.multiLineNoiseTracks",
  initial: [...NOISE_TIMELINE_TRACKS],
});

/** True whenever the event timeline is currently displaying a single or multi-line noise view. */
export const editorNoiseTimelineActive = defineValue<boolean>({
  id: "editor.noiseTimelineActive",
  initial: false,
});
