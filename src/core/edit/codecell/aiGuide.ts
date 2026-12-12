/**
 * Removes guide passages that describe AI-restricted editing features.
 *
 * The canonical guide is `sdk/llm-guide.md`. HTML comments name the feature a
 * passage teaches, so the stored document stays readable while the served copy
 * only contains capabilities the AI caller may actually use.
 *
 * - `<!-- ai-block:feature -->` ... `<!-- /ai-block:feature -->` hides a block.
 * - `<!-- ai-line:feature -->` at the end of a line hides that line.
 *
 * HTML comments do not render in Markdown, so the source guide remains valid.
 */
import { codeCellAllowAssetMutation, codeCellAllowLineDeletion } from "../../codecell/enabled.ts";
import {
  aiEditingFeatureStates,
  type AiEditingFeatureStates,
} from "../../settings/editingAiAccess.ts";

const BLOCK_START = /^<!--\s*ai-block:([A-Za-z]+)\s*-->$/;
const BLOCK_END = /^<!--\s*\/ai-block:([A-Za-z]+)\s*-->$/;
const LINE_MARKER = /<!--\s*ai-line:([A-Za-z]+)\s*-->/g;

/**
 * Guide feature gates: the 17 optional editing features plus the independent
 * high-risk Code Cell switches (`allowLineDeletion`, `allowAssetMutation`).
 * Omitted high-risk flags default to visible for backwards compatibility.
 */
export type AiGuideFeatureStates = AiEditingFeatureStates & {
  readonly allowLineDeletion?: boolean;
  readonly allowAssetMutation?: boolean;
};

/** Read all AI editing features and high-risk Code Cell switches for guide filtering. */
export function aiGuideFeatureStates(): AiGuideFeatureStates {
  return Object.freeze({
    ...aiEditingFeatureStates(),
    allowLineDeletion: codeCellAllowLineDeletion(),
    allowAssetMutation: codeCellAllowAssetMutation(),
  });
}

/** Unknown or omitted markers stay visible; a typo must not silently hide documentation. */
function enabled(states: Readonly<Record<string, boolean | undefined>>, name: string): boolean {
  return Object.hasOwn(states, name) ? states[name] !== false : true;
}

/** Strip one line's trailing horizontal whitespace after removing its marker. */
function withoutLineMarker(line: string): string {
  return line.replace(/[ \t]+$/u, "");
}

/** One open `ai-block` marker tracked on the block stack. */
interface GuideBlockFrame {
  readonly name: string;
  readonly hidden: boolean;
}

/** Return a guide copy that omits passages for AI-disabled features. */
export function filterAiGuide(
  text: string,
  states: AiGuideFeatureStates = aiGuideFeatureStates(),
): string {
  const output: string[] = [];
  const stack: GuideBlockFrame[] = [];
  let hiddenCount = 0;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    const start = BLOCK_START.exec(trimmed);
    if (start) {
      const hidden = !enabled(states, start[1]);
      stack.push({ name: start[1], hidden });
      if (hidden) {
        hiddenCount += 1;
      }
      continue;
    }
    const end = BLOCK_END.exec(trimmed);
    if (end) {
      const name = end[1];
      let matchIndex = -1;
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stack[index].name === name) {
          matchIndex = index;
          break;
        }
      }
      if (matchIndex >= 0) {
        for (let index = stack.length - 1; index >= matchIndex; index -= 1) {
          const popped = stack.pop();
          if (popped?.hidden) {
            hiddenCount -= 1;
          }
        }
      }
      continue;
    }
    if (hiddenCount > 0) {
      continue;
    }
    let hidden = false;
    const stripped = line.replace(LINE_MARKER, (_whole, name: string) => {
      if (!enabled(states, name)) {
        hidden = true;
      }
      return "";
    });
    if (hidden) {
      continue;
    }
    if (stripped === line) {
      output.push(line);
    } else if (stripped.trim()) {
      output.push(withoutLineMarker(stripped));
    }
  }
  return output.join("\n");
}
