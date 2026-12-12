/**
 * The mounted code-cell guide.
 *
 * `sdk/llm-guide.md` is the canonical author-facing guide; the application
 * entry imports it as text and binds it here. Keeping the binding separate lets
 * the Code Cell adapter stay transport-neutral and lets tests run without the bundle.
 */
import { createLateBound } from "../../utils/lateBound.ts";
import { filterAiGuide } from "./aiGuide.ts";

const FALLBACK_GUIDE = [
  "# RPE Redux code cells",
  "",
  "A cell is one async JavaScript function body. It receives `redux`, `input`,",
  "and `console`, and returns one JSON value. Settings control the AI access mode",
  "(`off | read | write`) plus two independent high-risk toggles",
  "(`allowLineDeletion` for `lines.delete`, and `allowAssetMutation` for library",
  "`addAsset`/`removeAsset`). A cell cannot create, open, save, close, or delete",
  'documents or projects. Pass `profile: "read"` for read-only runs; call',
  "`await redux.capabilities()` to inspect the exact grant list.",
  "",
  "Default AI port is `47822`: `GET /api/cell/guide`, `POST /api/cell/run`,",
  "`POST /api/cell/frame`, `POST /api/cell/frame-data`, and `POST /mcp`",
  "(Streamable HTTP). Main port `47821` also forwards `/api/cell/*`.",
  "`POST /api/cell/run` accepts `{ source, profile?, args?, expected?, timeoutMs? }`.",
  "Prefer `chart.lineSummaries()` and filtered `chart.read`/`chart.readAll` over",
  "full snapshots. Transactions and `recipe.plan({ request })` share the same AI",
  "policy, revision lock, and audit origin; serial commits in one cell advance",
  "that cell's baseline revisions, while external edits still reject with",
  "`stale_read`. Base event layers are `0..3` (`extended` for extended tracks).",
  "Use `preview.frame({ previewId })` for rendered images and",
  "`preview.frameData(...)` for structured single-point or sampled-range frame",
  "data, and `transaction.undoSelf()` to revert only AI commits.",
  "",
  "The full guide ships as `sdk/llm-guide.md`.",
].join("\n");

const guideBinding = createLateBound<string>();

/** Bind the bundled guide text; returns an idempotent disposer. */
export function connectCodeCellGuide(text: string): () => void {
  return guideBinding.bind(text);
}

/** The bundled guide, or a compact fallback when the app entry is not mounted. */
export function getCodeCellGuide(): string {
  return filterAiGuide(guideBinding.value() ?? FALLBACK_GUIDE);
}
