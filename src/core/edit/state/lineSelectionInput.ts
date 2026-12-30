/**
 * Parses the toolbar and multi-line selection fields into an ordered
 * judge-line and/or noise-area selection.
 *
 * The grammar is a union of one or more parts separated by the ASCII comma,
 * the CJK comma, or whitespace. A part is:
 *
 * - one judge-line index (`3`), clamped to the document's nearest existing line;
 * - an inclusive judge-line range (`2:5`, `2-5`, `2：5`) with an optional `/step`
 *   (`80:119/5`). A missing step means 1, the end is always included, and a
 *   reversed range is read in ascending order;
 * - the RPE keyword `all`, which selects every available judge line;
 * - a folder name, matched before numbers so a folder named `3` stays a
 *   folder. Matching ignores case and surrounding spaces. A name containing
 *   spaces must be a whole comma-separated part; an unspaced name may sit
 *   beside numeric tokens;
 * - a `#`-prefixed noise-area selector: `#0`, `#2-4`, `#2:6/2`, or `#all`,
 *   clamped to `availableNoise` and resolved strictly separately from
 *   judge-line indices.
 *
 * Either segment may carry an optional parenthesized annotation: `0-15 (3)`,
 * `1-3(1) #2-4()`, `#2-4(3)`, or `#2-4(#3)`. An empty `()` annotation is valid
 * and leaves that side's active focus unspecified. A standalone parenthesized
 * index (`(3)` or `(#2)`) selects that single judge line or noise area.
 *
 * The returned indices keep written token order and are duplicate-free. The
 * parser never merges adjacent tokens or sorts the union.
 */
import type { Chart } from "../../global/chart/chart.ts";
import {
  groupNames,
  lineGroupIndex,
  MULTI_LINE_ALL_KEYWORD,
} from "../../global/chart/line/lineGroups.ts";
import {
  formatLineSelectionTokens,
  isNoiseSelectionToken,
  lineSelectionGroupName,
  resolveLineSelection,
  resolveNoiseSelection,
  tokensFromLines,
  type LineSelectionGroup,
  type LineSelectionToken,
  type NoiseSelectionToken,
} from "./lineSelectionTokens.ts";

/** One parsed judge-line / noise-area selection, ordered as the user wrote it. */
export interface LineSelectionInput {
  /**
   * The judge line the timeline switches to: the annotation when present, else
   * the union's first line, or `-1` when the input names only noise areas.
   */
  line: number;
  /** Every named judge line, in written order and without duplicates. */
  lines: readonly number[];
  /** The judge-line annotation when the text carried one, so a caller can prefer its own focus. */
  current?: number;
  /** Every authored token (judge lines and noise areas), in written order. */
  tokens: readonly LineSelectionToken[];
  /** Every named noise area index, in written order and without duplicates. */
  noiseIndices: readonly number[];
  /**
   * The noise area to focus: the noise annotation when present, else the first
   * resolved noise area, or `null` when no noise area was named.
   */
  noise: number | null;
  /** The noise annotation when the text carried a non-empty one (`#2-4(3)` or `#2-4(#3)`). */
  noiseCurrent?: number;
  /** Authored noise tokens only, in written order. */
  noiseTokens: readonly NoiseSelectionToken[];
  /** True when an authored numeric target was clamped into the available range. */
  readonly clamped?: boolean;
}

/** Optional diagnostics for {@link parseLineSelectionInput}. */
export interface LineSelectionParseOptions {
  /** Report whether any authored numeric target was clamped into the available range. */
  readonly trackClamped?: boolean;
}

const SINGLE = /^-?\d+$/;
const RANGE = /^(-?\d+)\s*[:：-]\s*(-?\d+)(?:\s*\/\s*(\d+))?$/;
const PARENTHESIZED_ONLY = /^[（(]\s*(#)?\s*(-?\d+)\s*[)）]$/u;
const ANNOTATION_CONTENT = /^(#)?\s*(-?\d+)$/u;
const TRAILING_ANNOTATION = /\s*[（(]([^()（）]*)[)）]\s*$/u;
const COMMA = /[,，]/u;
const OPERATOR_SPACES = /(?<=\d)\s*([:：/-])\s*(?=\d)/gu;
const SEGMENT_PIECES = /[（(][^()（）]*[)）]|[^\s()（）]+/gu;

/** Build the folder descriptors the expression parser matches against. */
export function lineSelectionGroups(chart: Chart | null | undefined): LineSelectionGroup[] {
  const names = groupNames(chart ?? undefined);
  const buckets = names.map((): number[] => []);
  for (const [index, line] of (chart?.judgeLineList ?? []).entries()) {
    const group = lineGroupIndex(line);
    buckets[group]?.push(index);
  }
  return names.map((name, index) => ({ index, name, indices: buckets[index] }));
}

/**
 * Write programmatic line indices as the compact form a field shows.
 *
 * The input order is preserved; only adjacent values in that order become one
 * range. This helper is for index lists, not for text the user typed — the
 * expression formatter writes each authored token separately.
 */
export function formatLineSelection(lines: readonly number[]): string {
  return formatLineSelectionTokens(tokensFromLines(lines));
}

/**
 * The multi-line field's text for a programmatic line list: the compact union
 * plus its active line in parentheses, or the single line by itself.
 */
export function formatLineSelectionDisplay(lines: readonly number[], activeLine: number): string {
  const tokens = tokensFromLines(lines);
  const text = formatLineSelectionTokens(tokens);
  if (!text || resolveLineSelection(tokens, lines).length <= 1) {
    return text;
  }
  const active = Number.isInteger(activeLine) && activeLine >= 0 ? activeLine : lines[0];
  return `${text} (${active})`;
}

/** True when all ASCII and CJK parentheses are balanced without nesting. */
function hasBalancedParentheses(text: string): boolean {
  let depth = 0;
  for (const char of text) {
    if (char === "(" || char === "（") {
      depth += 1;
      if (depth > 1) {
        return false;
      }
    } else if (char === ")" || char === "）") {
      depth -= 1;
      if (depth < 0) {
        return false;
      }
    }
  }
  return depth === 0;
}

/** Match one written part against the declared folder names and labels. */
function matchGroup(
  text: string,
  groups: readonly LineSelectionGroup[],
): LineSelectionGroup | null {
  const wanted = text.trim().toLocaleLowerCase();
  if (!wanted) {
    return null;
  }
  return (
    groups.find(
      (group) =>
        group.name.trim().toLocaleLowerCase() === wanted ||
        (group.label ?? "").trim().toLocaleLowerCase() === wanted,
    ) ?? null
  );
}

/** Parse the inner text of one `(...)` annotation; `null` marks an explicit empty `()`. */
function parseAnnotationInner(
  inner: string,
):
  | { ok: true; empty: true }
  | { ok: true; empty: false; isNoise: boolean; value: number }
  | { ok: false } {
  const trimmed = inner.trim();
  if (!trimmed) {
    return { ok: true, empty: true };
  }
  const match = ANNOTATION_CONTENT.exec(trimmed);
  if (!match) {
    return { ok: false };
  }
  return {
    ok: true,
    empty: false,
    isNoise: Boolean(match[1]),
    value: Number(match[2]),
  };
}

/**
 * Read one typed line and/or noise-area selection.
 *
 * Returns `null` for text that names no existing target, including an empty
 * field, unbalanced parentheses, an unrecognized token, a non-positive or
 * malformed step, a `#` token when `availableNoise` is empty, or a segment
 * whose resolved targets are empty.
 */
export function parseLineSelectionInput(
  raw: string,
  available: readonly number[],
  groups: readonly LineSelectionGroup[] = [],
  availableNoise: readonly number[] = [],
  options: LineSelectionParseOptions = {},
): LineSelectionInput | null {
  const text = raw.trim();
  if (!text || (!available.length && !availableNoise.length)) {
    return null;
  }
  if (!hasBalancedParentheses(text)) {
    return null;
  }

  const knownLines = new Set(available);
  const minLine = available.length ? Math.min(...available) : 0;
  const maxLine = available.length ? Math.max(...available) : 0;
  let clamped = false;
  const clampValue = (value: number, min: number, max: number): number => {
    const next = Math.min(max, Math.max(min, value));
    if (next !== value) {
      clamped = true;
    }
    return next;
  };
  const clampLine = (value: number): number => clampValue(value, minLine, maxLine);

  const knownNoise = new Set(availableNoise);
  const minNoise = availableNoise.length ? Math.min(...availableNoise) : 0;
  const maxNoise = availableNoise.length ? Math.max(...availableNoise) : 0;
  const clampNoise = (value: number): number => clampValue(value, minNoise, maxNoise);

  // Accept standalone `(3)` or `(#2)` as that one judge line or noise area.
  const only = PARENTHESIZED_ONLY.exec(text);
  if (only) {
    const isNoise = Boolean(only[1]);
    const numeric = Number(only[2]);
    if (isNoise) {
      if (!availableNoise.length) {
        return null;
      }
      const index = clampNoise(numeric);
      const token: NoiseSelectionToken = { kind: "noise", index };
      const noiseIndices = resolveNoiseSelection([token], knownNoise);
      if (!noiseIndices.length) {
        return null;
      }
      return {
        line: -1,
        lines: [],
        tokens: [token],
        noiseIndices,
        noise: noiseIndices[0],
        noiseTokens: [token],
        ...(options.trackClamped ? { clamped } : {}),
      };
    }
    if (!available.length) {
      return null;
    }
    const lineIndex = clampLine(numeric);
    const token: LineSelectionToken = { kind: "line", line: lineIndex };
    const lines = resolveLineSelection([token], knownLines, groups);
    if (!lines.length) {
      return null;
    }
    return {
      line: lines[0],
      lines,
      tokens: [token],
      noiseIndices: [],
      noise: null,
      noiseTokens: [],
      ...(options.trackClamped ? { clamped } : {}),
    };
  }

  const tokens: LineSelectionToken[] = [];
  let lineAnnotation: number | null = null;
  let noiseAnnotation: number | null = null;

  const applyAnnotation = (inner: string, owner: "line" | "noise" | null): boolean => {
    if (!owner) {
      return false;
    }
    const parsed = parseAnnotationInner(inner);
    if (!parsed.ok) {
      return false;
    }
    if (parsed.empty) {
      if (owner === "noise") {
        noiseAnnotation = null;
      } else {
        lineAnnotation = null;
      }
      return true;
    }
    if (owner === "line" && parsed.isNoise) {
      return false;
    }
    if (owner === "noise" || parsed.isNoise) {
      if (!availableNoise.length) {
        return false;
      }
      noiseAnnotation = clampNoise(parsed.value);
      return true;
    }
    if (!available.length) {
      return false;
    }
    lineAnnotation = clampLine(parsed.value);
    return true;
  };

  for (const part of text.split(COMMA)) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }

    // Check whether the whole comma-separated part (optionally with a trailing
    // annotation) matches a declared folder name that may contain spaces.
    const trailing = TRAILING_ANNOTATION.exec(trimmed);
    const wholeCandidate = trailing ? trimmed.slice(0, trailing.index).trim() : trimmed;
    if (wholeCandidate && !/[()（）]/u.test(wholeCandidate)) {
      if (wholeCandidate.toLocaleLowerCase() === MULTI_LINE_ALL_KEYWORD) {
        if (!available.length) {
          return null;
        }
        tokens.push({ kind: "all" });
        if (trailing && !applyAnnotation(trailing[1], "line")) {
          return null;
        }
        continue;
      }
      const wholeGroup = matchGroup(wholeCandidate, groups);
      if (wholeGroup) {
        if (!available.length) {
          return null;
        }
        tokens.push({
          kind: "group",
          group: wholeGroup.index,
          name: lineSelectionGroupName(wholeGroup),
        });
        if (trailing && !applyAnnotation(trailing[1], "line")) {
          return null;
        }
        continue;
      }
    }

    const normalized = trimmed.replace(OPERATOR_SPACES, "$1");
    const pieces = normalized.match(SEGMENT_PIECES) ?? [];
    let lastKind: "line" | "noise" | null = null;
    let lastWasAnnotation = false;

    for (const piece of pieces) {
      const startsParen = piece.startsWith("(") || piece.startsWith("（");
      if (startsParen) {
        if (lastWasAnnotation || !applyAnnotation(piece.slice(1, -1), lastKind)) {
          return null;
        }
        lastWasAnnotation = true;
        continue;
      }

      lastWasAnnotation = false;

      if (piece.startsWith("#")) {
        if (!availableNoise.length) {
          return null;
        }
        const body = piece.slice(1);
        if (!body) {
          return null;
        }
        if (body.toLocaleLowerCase() === MULTI_LINE_ALL_KEYWORD) {
          tokens.push({ kind: "noiseAll" });
          lastKind = "noise";
          continue;
        }
        const noiseRange = RANGE.exec(body);
        if (noiseRange) {
          const step = noiseRange[3] === undefined ? 1 : Number(noiseRange[3]);
          if (!Number.isInteger(step) || step <= 0) {
            return null;
          }
          let start = clampNoise(Number(noiseRange[1]));
          let end = clampNoise(Number(noiseRange[2]));
          if (start > end) {
            [start, end] = [end, start];
          }
          tokens.push({ kind: "noiseRange", start, end, step });
          lastKind = "noise";
          continue;
        }
        if (!SINGLE.test(body)) {
          return null;
        }
        tokens.push({ kind: "noise", index: clampNoise(Number(body)) });
        lastKind = "noise";
        continue;
      }

      if (!available.length) {
        return null;
      }
      if (piece.toLocaleLowerCase() === MULTI_LINE_ALL_KEYWORD) {
        tokens.push({ kind: "all" });
        lastKind = "line";
        continue;
      }
      const group = matchGroup(piece, groups);
      if (group) {
        tokens.push({ kind: "group", group: group.index, name: lineSelectionGroupName(group) });
        lastKind = "line";
        continue;
      }
      const range = RANGE.exec(piece);
      if (range) {
        const step = range[3] === undefined ? 1 : Number(range[3]);
        if (!Number.isInteger(step) || step <= 0) {
          return null;
        }
        let start = clampLine(Number(range[1]));
        let end = clampLine(Number(range[2]));
        if (start > end) {
          [start, end] = [end, start];
        }
        tokens.push({ kind: "range", start, end, step });
        lastKind = "line";
        continue;
      }
      if (!SINGLE.test(piece)) {
        return null;
      }
      tokens.push({ kind: "line", line: clampLine(Number(piece)) });
      lastKind = "line";
    }
  }

  if (!tokens.length) {
    return null;
  }

  const hasLineTokens = tokens.some((token) => !isNoiseSelectionToken(token));
  const hasNoiseTokens = tokens.some(isNoiseSelectionToken);
  const lines = available.length ? resolveLineSelection(tokens, knownLines, groups) : [];
  const noiseIndices = availableNoise.length ? resolveNoiseSelection(tokens, knownNoise) : [];
  if ((hasLineTokens && !lines.length) || (hasNoiseTokens && !noiseIndices.length)) {
    return null;
  }
  if (!lines.length && !noiseIndices.length) {
    return null;
  }

  // A union's annotation names the active member; on a single item it is only a
  // readable label (RPE writes a parent's index as `1(0)`), so the item itself
  // stays the focus.
  const activeLine = lines.length > 1 ? lineAnnotation : null;
  const activeNoise = noiseIndices.length > 1 ? noiseAnnotation : null;
  const line = lines.length ? (activeLine ?? lines[0]) : -1;
  const noise = noiseIndices.length ? (activeNoise ?? noiseIndices[0]) : null;
  const noiseTokens = tokens.filter(isNoiseSelectionToken);

  return {
    line,
    lines,
    tokens,
    noiseIndices,
    noise,
    noiseTokens,
    ...(activeLine !== null ? { current: activeLine } : {}),
    ...(activeNoise !== null ? { noiseCurrent: activeNoise } : {}),
    ...(options.trackClamped ? { clamped } : {}),
  };
}
