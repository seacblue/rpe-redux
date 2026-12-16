/**
 * Paints pale warning-yellow bands over timeline beats affected by the pending
 * AI proposal. The bands are read-only visual hints; committed human edits and
 * the live chart remain unchanged until the proposal is accepted.
 */
import { getActiveMcpProposal } from "../../../../../../core/edit/mcp/proposal.ts";
import type { TimelineArea } from "../../../../../../core/edit/timeline/types.ts";
import type { TimelineRuntimeSurface } from "../drawing/timelineReceiver.ts";

/** Receiver fields needed to project proposal beat spans onto a timeline canvas. */
type ProposalBandReceiver = Pick<TimelineRuntimeSurface, "viewport" | "getSession">;

/**
 * Draw translucent warning bands for the active AI proposal over one timeline
 * canvas. Notes and events keep their normal colours and selection above it.
 */
export function drawProposalBeatBands(
  receiver: ProposalBandReceiver,
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  area: TimelineArea,
  color: string,
): void {
  const proposal = getActiveMcpProposal();
  const range = proposal?.beatRange;
  if (
    !proposal ||
    !range ||
    !Number.isFinite(range.start) ||
    !Number.isFinite(range.end) ||
    range.end < range.start
  ) {
    return;
  }
  const { viewport } = receiver;
  const session = receiver.getSession();
  const panels: { left: number; right: number; lineIndex: number }[] = [];
  if (viewport.panelCount(area) <= 1) {
    panels.push({ left: 0, right: width, lineIndex: session.lineIndex });
  } else {
    const [firstPanel, lastPanel] = viewport.visiblePanelRange(width, area);
    const stride = viewport.panelStride(width, area);
    const panelWidth = viewport.panelWidth(width, area);
    const offset = viewport.multiLineViewportOffset(width, area);
    for (let panel = firstPanel; panel <= lastPanel; panel += 1) {
      const lineIndex = session.targetLineIndices[panel] ?? session.lineIndex;
      const left = panel * stride - offset;
      panels.push({ left, right: left + panelWidth, lineIndex });
    }
  }
  const onlyAffected = proposal.affectedLineIndices.length > 0;
  for (const panel of panels) {
    if (
      onlyAffected &&
      panels.length > 1 &&
      !proposal.affectedLineIndices.includes(panel.lineIndex)
    ) {
      continue;
    }
    const left = Math.max(0, panel.left);
    const right = Math.min(width, panel.right);
    if (right <= left) {
      continue;
    }
    const project = (beat: number): number =>
      area === "notes"
        ? viewport.noteVerticalForLine(beat, panel.lineIndex, height, "notes")
        : viewport.verticalForLine(beat, panel.lineIndex, height, "events");
    const first = project(range.start);
    const second = project(range.end);
    if (!Number.isFinite(first) || !Number.isFinite(second)) {
      continue;
    }
    const top = Math.min(first, second);
    const bottom = Math.max(first, second, top + 2);
    const clippedTop = Math.max(0, top);
    const clippedBottom = Math.min(height, bottom);
    if (clippedBottom <= clippedTop) {
      continue;
    }
    context.save();
    context.globalAlpha = 0.16;
    context.fillStyle = color;
    context.fillRect(left, clippedTop, right - left, clippedBottom - clippedTop);
    context.globalAlpha = 0.7;
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.strokeRect(left + 0.5, top + 0.5, right - left - 1, bottom - top);
    context.restore();
  }
}
