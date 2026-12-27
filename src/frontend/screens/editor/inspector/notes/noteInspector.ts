/**
 * Builds and commits the note property rows for the current selection, including
 * hold durations and above/below placement.
 *
 * Writes go through the captured selection edit path, and a beat a descriptor
 * refuses never reaches the chart.
 */
import {
  addBeatFraction,
  addBeats,
  beatCopy,
  compareBeats,
  maxBeat,
  subtractBeats,
  type Beat,
} from "../../../../../core/global/chart/timing/beat.ts";
import type { JudgeLineNote } from "../../../../../core/global/chart/chart.ts";
import {
  NOTE_ABOVE,
  noteBelowValue,
  noteDirectionValue,
  noteIsAbove,
} from "../../../../../core/global/chart/noteDirection.ts";
import {
  noteHasColor,
  noteHasCustomAlpha,
  noteHasCustomSize,
  noteHasCustomSpeed,
  noteHasCustomVisibleTime,
  noteHasCustomYOffset,
  noteHasHitSound,
  noteIsFake,
} from "../../../../../core/global/chart/optionalFeatures.ts";
import {
  visibleBeats,
  visibleSeconds,
} from "../../../../../core/global/chart/editing/noteEditing.ts";
import type { TempoGrid } from "../../../../../core/global/chart/editing/editGrid.ts";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import {
  captureSelection,
  type NoteCaptureEntry,
  type SelectionSnapshot,
} from "../../../../../core/edit/selection/snapshot.ts";
import {
  commitSelectionEdit,
  editCapturedSelection,
} from "../../../../../core/edit/selection/edits.ts";
import { timelineDragPreview } from "../../../../../core/edit/timeline/dragPreviewState.ts";
import { isBuiltInHitSound, noteHitSound } from "../../../../../core/media/hitTimeline.ts";
import { getLanguage, t } from "../../../../../i18n/index.ts";
import {
  type NoteHitSoundOptions,
  type NotesInspectorState,
  type NotePropertyField,
  type PropertyControl,
} from "./model.ts";
import { extendFields } from "../../../../../core/global/chart/extendFields.ts";

type FieldName =
  | "type"
  | "startTime"
  | "endTime"
  | "positionX"
  | "above"
  | "isFake"
  | "speed"
  | "size"
  | "alpha"
  | "yOffset"
  | "visibleTime"
  | "hitSound"
  | "color";
type FieldKind = NotePropertyField["kind"];
type FieldOptions = object | number;

/**
 * Identity and displayed values the property form seeds its drafts from.
 *
 * Every publication rebuilds the descriptors, but only a new focus note or an
 * external value change makes the mounted controls stale: their uncontrolled
 * inputs and local drafts were seeded at mount. Changing how many notes are
 * selected does not, so a sweep over one note keeps its form mounted.
 */
function noteFormKey(
  entry: NoteCaptureEntry | undefined,
  fields: readonly NotePropertyField[],
): string {
  if (!entry) {
    return "empty";
  }
  const values = fields
    .map((field) => {
      const beat = field.beat ? `@${field.beat.join("/")}` : "";
      return `${field.key}=${field.value}${field.present ? "!" : ""}${beat}`;
    })
    .join("\u0000");
  return `${entry.lineIndex}:${entry.index}\u0000${values}`;
}

/** Present an authored RGB triple as the hex value the text control edits. */
function colorHex(value: unknown): string {
  if (!Array.isArray(value) || value.length < 3) {
    return "";
  }
  const channels = value.slice(0, 3).map((channel) => {
    const number = Number(channel);
    return Math.max(0, Math.min(255, Math.round(number)))
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

/** Parses `#RRGGBB` into an RGB triple; an invalid value throws. */
function parseColor(text: string): number[] | null {
  if (!text.trim()) {
    return null;
  }
  const match = /^#([0-9a-f]{6})$/i.exec(text.trim());
  if (!match) {
    throw new Error(t("editorPanels.inspector.colorHexInvalid"));
  }
  return [
    Number.parseInt(match[1].slice(0, 2), 16),
    Number.parseInt(match[1].slice(2, 4), 16),
    Number.parseInt(match[1].slice(4, 6), 16),
  ];
}

/** Inputs that determine the published note property rows. */
interface PropertiesRenderContext {
  chart: EditorSession["chart"];
  lineIndex: number;
  tempo: TempoGrid;
  division: number;
  multiLineActive: boolean;
  multiLineMode: string;
  language: string;
  selectionProjectionRevision: number;
  focusLineIndex: number | null;
  focusIndex: number | null;
  focusNote: JudgeLineNote | undefined;
  hitSoundNames: string[];
  noteFieldRevision: number;
}

/**
 * The last published context per inspector state.
 *
 * Session notifications also fire for event selection and other UI state. When
 * none of the extend fields can have changed, rebuilding the same row descriptors
 * only wakes React for another identical render.
 */
const renderContexts = new WeakMap<NotesInspectorState, PropertiesRenderContext>();
const draftSelections = new WeakMap<EditorSession, SelectionSnapshot>();

/** Remember the chart objects targeted by a note Inspector draft. */
export function captureNoteDraftSelection(session: EditorSession): void {
  const snapshot = captureSelection(session);
  if (snapshot.notes.length) {
    draftSelections.set(session, snapshot);
  }
}

/** Drop the note draft target after its final scoped commit has run. */
export function clearNoteDraftSelection(session: EditorSession): void {
  draftSelections.delete(session);
}

/** Rebase a saved draft target onto the session's latest chart. */
function currentDraftSelection(session: EditorSession): SelectionSnapshot | null {
  const saved = draftSelections.get(session);
  if (!saved) {
    return null;
  }
  const notes = saved.notes
    .map((entry) => {
      const note = session.chart.judgeLineList?.[entry.lineIndex]?.notes?.[entry.index];
      return note ? { ...entry, note } : null;
    })
    .filter((entry): entry is NoteCaptureEntry => Boolean(entry));
  return notes.length ? { ...saved, chart: session.chart, notes } : null;
}

/** Compares project hit-sound names without making asset-map order observable. */
function sameNames(left: string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((name, index) => name === right[index]);
}

/** Clears the cached render context and the published property snapshot. */
export function disposeProperties(state: NotesInspectorState): void {
  renderContexts.delete(state);
  state.properties.set(null);
}

/** Collects the current note selection in single-line or multi-line mode. */
function selectedNoteEntries(session: EditorSession): NoteCaptureEntry[] {
  const entries =
    session.multiLineActive && session.multiLineMode === "notes"
      ? session.selectedNoteEntries()
      : [...session.selection]
          .map((index) => ({ lineIndex: session.lineIndex, index, note: session.notes[index] }))
          .filter((entry) => entry.note);
  const preview = timelineDragPreview();
  if (preview?.kind !== "note") {
    return entries;
  }
  return entries.map((entry) =>
    entry.lineIndex === preview.lineIndex && entry.index === preview.index
      ? { ...entry, note: preview.note }
      : entry,
  );
}

/** Resolve only the first note and count for the inspector header. */
function selectedNoteSummary(session: EditorSession): { entry?: NoteCaptureEntry; count: number } {
  const preview = timelineDragPreview();
  const withPreview = (entry: NoteCaptureEntry | undefined) =>
    preview?.kind === "note" &&
    entry &&
    entry.lineIndex === preview.lineIndex &&
    entry.index === preview.index
      ? { ...entry, note: preview.note }
      : entry;
  if (session.multiLineActive && session.multiLineMode === "notes") {
    let count = 0;
    let first: NoteCaptureEntry | undefined;
    for (const [lineIndex, indices] of session.multiLineSelection) {
      count += indices.size;
      if (first) {
        continue;
      }
      for (const index of indices) {
        const note = session.chart.judgeLineList?.[lineIndex]?.notes?.[index];
        if (note) {
          first = { lineIndex, index, note };
          break;
        }
      }
    }
    return { entry: withPreview(first), count };
  }
  const count = session.selection.size;
  for (const index of session.selection) {
    const note = session.notes[index];
    if (note) {
      return { entry: withPreview({ lineIndex: session.lineIndex, index, note }), count };
    }
  }
  return { count };
}

/** Applies a note transform through the active selection edit path. */
function applyNoteTransform(
  session: EditorSession,
  label: string,
  transform: (note: JudgeLineNote, entry?: NoteCaptureEntry) => JudgeLineNote,
  draftSelection?: SelectionSnapshot | null,
): void {
  if (draftSelection) {
    const result = editCapturedSelection(draftSelection, { note: transform });
    if (result.chart !== session.chart) {
      // Keep the user's current selection state. The timeline may have cleared
      // it before the Inspector close lifecycle gets a chance to flush.
      session.commitChart(label, result.chart, session.selectionState(), {}, { normalized: true });
    }
    return;
  }
  if (session.multiLineActive && session.multiLineMode === "notes") {
    const result = editCapturedSelection(captureSelection(session), { note: transform });
    commitSelectionEdit(session, result, label, {}, { normalized: true });
  } else {
    session.transformSelection(label, transform);
  }
}

/** Publishes property descriptors for the selected note, if any. */
export function renderProperties(
  session: EditorSession,
  state: NotesInspectorState,
  tempo: TempoGrid,
  reportError: (error: unknown) => void,
  // One exact grid division, shared with every other beat control on the session.
  nudgeBeatInput: (value: Beat, direction: number) => Beat | null = () => null,
  // Structural changes may need to publish while a control still owns focus.
  forceRefresh = false,
  hitSoundOptions: NoteHitSoundOptions = {
    names: () => [],
    add: async () => null,
  },
): void {
  if (session.noteDraftActive && !forceRefresh) {
    return;
  }
  const language = getLanguage();
  const previous = renderContexts.get(state);
  const hitSoundNames = [...hitSoundOptions.names()];
  const summary = selectedNoteSummary(session);
  const focusLineIndex = summary.entry?.lineIndex ?? null;
  const focusIndex = summary.entry?.index ?? null;
  const focusNote = summary.entry?.note;
  if (
    previous &&
    previous.chart === session.chart &&
    previous.lineIndex === session.lineIndex &&
    previous.tempo === tempo &&
    previous.division === session.division &&
    previous.multiLineActive === session.multiLineActive &&
    previous.multiLineMode === session.multiLineMode &&
    previous.language === language &&
    previous.selectionProjectionRevision === session.selectionProjectionRevision &&
    previous.focusLineIndex === focusLineIndex &&
    previous.focusIndex === focusIndex &&
    previous.focusNote === focusNote &&
    sameNames(previous.hitSoundNames, hitSoundNames) &&
    previous.noteFieldRevision === extendFields.getRevision()
  ) {
    return;
  }
  renderContexts.set(state, {
    chart: session.chart,
    lineIndex: session.lineIndex,
    tempo,
    division: session.division,
    multiLineActive: session.multiLineActive,
    multiLineMode: session.multiLineMode,
    language,
    selectionProjectionRevision: session.selectionProjectionRevision,
    focusLineIndex,
    focusIndex,
    focusNote,
    hitSoundNames,
    noteFieldRevision: extendFields.getRevision(),
  });
  state.selectedCount.set(summary.count);
  const selectedEntry = summary.entry;
  const selectedLineIndex = selectedEntry?.lineIndex ?? session.lineIndex;
  const note = selectedEntry?.note;
  const fields: NotePropertyField[] = [];

  if (note) {
    const above = t("editorPanels.inspector.direction.above");
    const below = t("editorPanels.inspector.direction.below");
    // Ordered for the dropdown: Tap, Drag, Flick, Hold.
    const noteTypeOptions: [string, string][] = [
      ["1", t("editorPanels.inspector.noteType.tap")],
      ["4", t("editorPanels.inspector.noteType.drag")],
      ["3", t("editorPanels.inspector.noteType.flick")],
      ["2", t("editorPanels.inspector.noteType.hold")],
    ];
    // Above precedes below in both value domains so the opened list follows the canvas axis.
    const directionOptions: [string, string][] = [
      [String(NOTE_ABOVE), above],
      [String(noteBelowValue(note.type)), below],
    ];
    const selectedLine = session.chart.judgeLineList?.[selectedLineIndex] ?? session.line;
    void selectedLine;
    const definitions: [FieldName, string, FieldKind, FieldOptions?][] = [
      ["type", t("editorPanels.inspector.field.type"), "select", noteTypeOptions],
      ["startTime", t("editorPanels.inspector.field.startTime"), "beat"],
      ["endTime", t("editorPanels.inspector.field.endTime"), "beat"],
      ["positionX", t("editorPanels.inspector.field.positionX"), "number"],
      ["above", t("editorPanels.inspector.field.above"), "select", directionOptions],
      ["isFake", t("editorPanels.inspector.field.isFake"), "boolean"],
      ["speed", t("editorPanels.inspector.field.speed"), "number", 1],
      ["size", t("editorPanels.inspector.field.size"), "number", 1],
      ["alpha", t("editorPanels.inspector.field.alpha"), "number", 255],
      ["yOffset", t("editorPanels.inspector.field.yOffset"), "number", 0],
      ["visibleTime", t("editorPanels.inspector.field.visibleTime"), "duration", 999999],
      ["hitSound", t("editorPanels.inspector.field.hitSound"), "text"],
      ["color", t("editorPanels.inspector.field.color"), "color"],
    ];
    const focus = () => {
      session.noteDraftActive = true;
      captureNoteDraftSelection(session);
    };
    const blur = () => {
      session.noteDraftActive = false;
      queueMicrotask(() => {
        if (!session.noteDraftActive) {
          renderProperties(session, state, tempo, reportError, nudgeBeatInput);
        }
      });
    };

    for (const [key, label, kind, options] of definitions) {
      const duration = key === "visibleTime";
      const step =
        key === "speed"
          ? 0.1
          : key === "size"
            ? 0.25
            : key === "positionX" || key === "yOffset"
              ? 5
              : 1;
      if (kind === "beat") {
        const defaultBeat =
          key === "startTime"
            ? ([0, 0, 1] as Beat)
            : note.type === 2
              ? addBeatFraction(note.startTime, 1, 1)
              : beatCopy(note.startTime);
        const commitBeat = (next: Beat) => {
          try {
            applyNoteTransform(
              session,
              t("editorPanels.inspector.modify", { field: label }),
              (current) => {
                if (key === "endTime") {
                  if (current.type !== 2 || compareBeats(next, current.startTime) < 0) {
                    throw new Error(t("editorPanels.inspector.endTimeHoldOnly"));
                  }
                  return { ...current, endTime: next };
                }
                // Moving a Hold's start keeps its duration exactly; every other
                // note stores its end at the same position as its start.
                return {
                  ...current,
                  startTime: next,
                  endTime:
                    current.type === 2
                      ? addBeats(next, subtractBeats(current.endTime, current.startTime))
                      : beatCopy(next),
                };
              },
              currentDraftSelection(session),
            );
          } catch (error) {
            reportError(error);
          }
        };
        const disabled = key === "endTime" && note.type !== 2;
        fields.push({
          key,
          label,
          kind,
          value: "",
          preservesDraft: true,
          beat: note[key] as Beat,
          // A Hold's end must follow its start; a derived end is read-only.
          accepts:
            key === "endTime" ? (next) => compareBeats(next, note.startTime) >= 0 : undefined,
          disabled,
          // The runtime owns the division; a Hold's end never lands before its start.
          nudge: (next, direction) => {
            const moved = nudgeBeatInput(next, direction) ?? next;
            return key === "endTime" ? maxBeat(note.startTime, moved) : moved;
          },
          applyBeat: commitBeat,
          dirty: !disabled && compareBeats(note[key] as Beat, defaultBeat) !== 0,
          reset: disabled ? undefined : () => commitBeat(defaultBeat),
          focus,
          blur,
        });
        continue;
      }
      if (key === "color" || key === "hitSound") {
        const tinted = note as JudgeLineNote & { color?: unknown; tint?: unknown };
        const present = key === "color" ? noteHasColor(note) : noteHasHitSound(note);
        const authoredHitSound = key === "hitSound" ? noteHitSound(note) : undefined;
        const defaultValue = "__redux_default_hit_sound__";
        const addValue = "__redux_add_hit_sound__";
        const selectedHitSound =
          authoredHitSound && !isBuiltInHitSound(authoredHitSound)
            ? authoredHitSound
            : defaultValue;
        const hitSoundChoices =
          key === "hitSound"
            ? [
                [defaultValue, t("editorPanels.inspector.hitSoundDefault")] as [string, string],
                ...[
                  ...new Set([
                    ...hitSoundNames,
                    ...(authoredHitSound && !isBuiltInHitSound(authoredHitSound)
                      ? [authoredHitSound]
                      : []),
                  ]),
                ].map((name) => [name, name] as [string, string]),
                [addValue, t("editorPanels.inspector.hitSoundAdd")] as [string, string],
              ]
            : undefined;
        const applySound = (value: string, control?: PropertyControl) => {
          const customSound = value === defaultValue ? "" : value.trim();
          applyNoteTransform(
            session,
            t("editorPanels.inspector.modify", { field: label }),
            (current) => {
              const next = { ...current, hitSound: customSound || undefined };
              delete (next as Record<string, unknown>).hitsound;
              return next;
            },
          );
          if (control) {
            control.value = value;
          }
        };
        const apply = (control: PropertyControl) => {
          try {
            if (key === "color") {
              const color = parseColor(control.value);
              applyNoteTransform(
                session,
                t("editorPanels.inspector.modify", { field: label }),
                (current) => {
                  const next = { ...current };
                  if (color) {
                    next.color = color;
                  } else {
                    delete next.color;
                  }
                  delete (next as Record<string, unknown>).tint;
                  return next;
                },
              );
              return;
            }
            if (control.value === addValue) {
              void hitSoundOptions
                .add()
                .then((name) => {
                  if (name) {
                    applySound(name, control);
                    renderProperties(
                      session,
                      state,
                      tempo,
                      reportError,
                      nudgeBeatInput,
                      true,
                      hitSoundOptions,
                    );
                  } else {
                    control.value = selectedHitSound;
                  }
                })
                .catch((error) => {
                  control.value = selectedHitSound;
                  reportError(error);
                });
              return;
            }
            applySound(control.value, control);
          } catch (error) {
            reportError(error);
            control.value =
              key === "color" ? colorHex(tinted.color ?? tinted.tint) : selectedHitSound;
          }
        };
        fields.push({
          key,
          label,
          kind: key === "color" ? "color" : "select",
          preservesDraft: false,
          value: key === "color" ? colorHex(tinted.color ?? tinted.tint) : selectedHitSound,
          options: hitSoundChoices,
          selectTone: key === "hitSound" && selectedHitSound === defaultValue ? "muted" : undefined,
          present,
          placeholder: key === "color" ? "#RRGGBB" : undefined,
          dirty: present,
          reset: () => apply({ value: key === "color" ? "" : defaultValue }),
          apply,
          focus,
          blur,
        });
        continue;
      }
      let value = String(note[key] ?? (typeof options === "number" ? options : 0));
      if (key === "isFake") {
        value = noteIsFake(note) ? "1" : "0";
      }
      if (key === "above") {
        value = String(noteDirectionValue(note.type, noteIsAbove(note)));
      }
      // Visible time is always seconds: display and parse share the chart's unit.
      const apply = (control: PropertyControl) => {
        try {
          const numberValue = Number(control.value);
          if (control.value.trim() === "" || !Number.isFinite(numberValue)) {
            throw new Error(t("editorPanels.inspector.finiteNumber"));
          }
          if (key === "size" && numberValue <= 0) {
            throw new Error(t("editorPanels.inspector.sizePositive"));
          }
          applyNoteTransform(
            session,
            t("editorPanels.inspector.modify", { field: label }),
            (current) => {
              const next = {
                ...current,
                [key]: duration ? Math.max(0, numberValue) : numberValue,
              };
              if (key === "above") {
                next.above = noteDirectionValue(current.type, numberValue === NOTE_ABOVE);
              }
              if (key === "type") {
                next.endTime =
                  numberValue === 2
                    ? maxBeat(current.endTime, addBeatFraction(current.startTime, 1, 1))
                    : beatCopy(current.startTime);
                next.above = noteDirectionValue(numberValue, noteIsAbove(current));
                // A built-in sound already follows the type; drop a stale
                // keyword so the new type selects its own sound. Custom sound
                // files stay attached to the note.
                if (isBuiltInHitSound(noteHitSound(current))) {
                  delete (next as Record<string, unknown>).hitSound;
                  delete (next as Record<string, unknown>).hitsound;
                }
              }
              return next;
            },
          );
          if (key === "type") {
            // Type changes alter which fields are editable while the select keeps focus.
            renderProperties(session, state, tempo, reportError, nudgeBeatInput, true);
          }
        } catch (error) {
          reportError(error);
          control.value = value;
        }
      };
      const optional =
        key === "speed" ||
        key === "size" ||
        key === "alpha" ||
        key === "yOffset" ||
        key === "visibleTime";
      const preservesDraft = kind === "number" || kind === "duration" || kind === "text";
      const present =
        key === "isFake"
          ? noteIsFake(note)
          : key === "speed"
            ? noteHasCustomSpeed(note)
            : key === "size"
              ? noteHasCustomSize(note)
              : key === "alpha"
                ? noteHasCustomAlpha(note)
                : key === "yOffset"
                  ? noteHasCustomYOffset(note)
                  : key === "visibleTime"
                    ? noteHasCustomVisibleTime(note)
                    : false;
      const dirty =
        optional || key === "isFake"
          ? present
          : key === "type"
            ? note.type !== 1
            : key === "positionX"
              ? Number(note.positionX ?? 0) !== 0
              : key === "above"
                ? !noteIsAbove(note)
                : false;
      const defaultText =
        key === "type"
          ? "1"
          : key === "positionX"
            ? "0"
            : key === "above"
              ? String(NOTE_ABOVE)
              : "0";
      const reset = optional
        ? () => {
            try {
              applyNoteTransform(
                session,
                t("editorPanels.inspector.modify", { field: label }),
                (current) => {
                  const next = { ...current };
                  delete (next as Record<string, unknown>)[key];
                  return next;
                },
              );
            } catch (error) {
              reportError(error);
            }
          }
        : () => apply({ value: defaultText });
      fields.push({
        key,
        label,
        kind,
        preservesDraft,
        value,
        options:
          kind === "select"
            ? Array.isArray(options)
              ? (options as [string, string][])
              : Object.entries((options ?? {}) as Record<string, string>)
            : undefined,
        step: kind === "number" ? step : undefined,
        min: key === "size" ? String(0.01) : key === "alpha" || duration ? String(0) : undefined,
        max: key === "alpha" ? String(255) : undefined,
        present,
        dirty,
        reset,
        apply,
        focus,
        blur,
        wheel: duration
          ? (direction) => {
              const current = selectedNoteEntries(session)[0]?.note;
              if (!current) {
                return null;
              }
              const visible = current.visibleTime;
              const beats =
                visible !== undefined && visible >= 999999
                  ? 0
                  : Math.max(0, visibleBeats(current, tempo) + direction / session.division);
              const value = String(Number(visibleSeconds(current, beats, tempo).toFixed(8)));
              const control = { value };
              apply(control);
              return control.value;
            }
          : undefined,
      });
    }
    for (const definition of extendFields.list()) {
      if (fields.some((field) => field.key === definition.field)) {
        continue;
      }
      const authored = (note as Record<string, unknown>)[definition.field];
      const value = authored === undefined || authored === null ? "" : String(authored);
      const present = value !== "";
      const apply = (control: PropertyControl) => {
        applyNoteTransform(
          session,
          t("editorPanels.inspector.modify", { field: definition.label }),
          (current) => {
            const next = { ...current } as Record<string, unknown>;
            if (control.value === "" || control.value === String(definition.clearValue ?? "")) {
              delete next[definition.field];
            } else {
              next[definition.field] =
                definition.kind === "number" ? Number(control.value) : control.value;
            }
            return next as JudgeLineNote;
          },
        );
      };
      fields.push({
        key: definition.field,
        label: definition.label,
        sourceOwner: definition.owner,
        kind: definition.kind,
        value,
        preservesDraft: definition.kind !== "select",
        options: definition.options?.map(([option, optionLabel]) => [option, optionLabel]),
        present,
        dirty: present,
        reset: () => apply({ value: "" }),
        apply,
        focus,
        blur,
      });
    }
  }

  state.properties.set({
    formKey: noteFormKey(selectedEntry, fields),
    fields,
    empty: !note,
    emptyHint: t("editorPanels.inspector.emptyHint"),
  });
}
