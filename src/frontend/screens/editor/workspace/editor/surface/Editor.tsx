/** Workspace authoring surface: canvas slots, layer selector, stage toasts, and thumbnail. */
import { useLayoutEffect, useSyncExternalStore, type CSSProperties } from "react";
import { clampExclusiveTimelineWidth } from "../../../../../../core/edit/timeline/timelineCoordinates.ts";
import {
  editorMultiLineNoiseIndices,
  editorNoiseTimelineActive,
} from "../../../../../../core/edit/state/publishedValues.ts";
import { useSetting } from "../../../../settings/useSetting.ts";
import { LayerButtonsOverlay } from "../../timeline/layers/LayerButtonsOverlay.tsx";
import { TimelineThumbnailView } from "../../timeline/overview/TimelineThumbnail.tsx";
import { TimelineCanvases } from "../../timeline/surface/TimelineCanvases.tsx";
import { CurveQuickPanel } from "../../../inspector/curveNotes/CurveQuickPanel.tsx";
import {
  getEditorRegionSnapshot,
  subscribeToEditorRegions,
  type EditorRegionSnapshot,
} from "../../runtime/commands/viewControls.ts";

/** Builds the canvas visibility classes from the effective region snapshot. */
function editorClassName(
  regions: EditorRegionSnapshot,
  noiseTimelineActive: boolean,
  effectiveNoiseCount: number,
): string {
  const classes = ["editor"];
  const showNotes = regions.showNotes;
  const showEvents = regions.showEvents;
  const multiLineActive = regions.multiLineActive;
  const multiLineMode = regions.multiLineMode;
  const multiLineMerge = regions.multiLineMerge;
  if (!showNotes) {
    classes.push("notes-hidden");
  }
  if (!showEvents) {
    classes.push("events-hidden");
  }
  // Multi-line editing shows one field at a time, so the region controls act
  // as an exclusive choice; merged notes keep the single-field width.
  if (multiLineActive && multiLineMode === "notes" && showNotes) {
    classes.push("multi-notes");
    if (!multiLineMerge) {
      classes.push("multi-fill");
    }
  }
  if (multiLineActive && (multiLineMode === "events" || multiLineMode === "noise") && showEvents) {
    classes.push("multi-events");
    if (multiLineMode !== "noise" || effectiveNoiseCount > 1) {
      classes.push("multi-fill");
    }
    if (multiLineMode === "noise") {
      classes.push("multi-noise");
    }
  } else if (!multiLineActive && noiseTimelineActive && showEvents) {
    classes.push("single-noise");
    classes.push("notes-hidden");
  }
  if (!multiLineActive && !showNotes && showEvents) {
    classes.push("events-only");
  }
  return classes.join(" ");
}

/**
 * Owns the authoring surface below the workspace seam: it maps the region
 * snapshot to visibility classes and mounts the canvas, toast, and thumbnail
 * slots in order. Timeline behavior and document state live elsewhere.
 */
export function Editor() {
  const regions = useSyncExternalStore(
    subscribeToEditorRegions,
    getEditorRegionSnapshot,
    getEditorRegionSnapshot,
  );
  const noiseTimelineActive = useSyncExternalStore(
    editorNoiseTimelineActive.subscribe,
    editorNoiseTimelineActive.get,
    editorNoiseTimelineActive.get,
  );
  const multiLineNoiseIndices = useSyncExternalStore(
    editorMultiLineNoiseIndices.subscribe,
    editorMultiLineNoiseIndices.get,
    editorMultiLineNoiseIndices.get,
  );
  const effectiveNoiseCount = multiLineNoiseIndices.length;
  const densityBarsEnabled = useSetting("timeline-density-bars-enabled", true);
  const exclusiveWidthSetting = useSetting("timeline-exclusive-width", "75");
  const parsedExclusiveWidth = Number(exclusiveWidthSetting);
  const exclusiveWidth = clampExclusiveTimelineWidth(
    Number.isFinite(parsedExclusiveWidth) && exclusiveWidthSetting.trim() !== ""
      ? parsedExclusiveWidth
      : 75,
  );
  const exclusiveRatio = exclusiveWidth / 100;
  const stripWidthSetting = useSetting("timeline-overview-strip-width", "24");
  const parsedStripWidth = Number(stripWidthSetting);
  const stripWidth =
    String(stripWidthSetting).trim() !== "" && Number.isFinite(parsedStripWidth)
      ? Math.max(8, Math.min(48, parsedStripWidth))
      : 24;
  const className = `${editorClassName(regions, noiseTimelineActive, effectiveNoiseCount)}${densityBarsEnabled ? "" : " density-bars-hidden"}`;
  useLayoutEffect(() => {
    // The grid tracks and canvas hosts change together. Resolve the new sizes in
    // the layout phase so the first painted frame already uses the final layout.
    window.dispatchEvent(new Event("resize"));
  }, [className, exclusiveWidth, stripWidth]);
  return (
    <div
      className={className}
      style={
        {
          "--timeline-exclusive-width": `${exclusiveWidth}%`,
          "--timeline-exclusive-ratio": exclusiveRatio,
          "--timeline-strip-width": `${stripWidth}px`,
        } as CSSProperties
      }
    >
      <div className="canvases">
        <TimelineCanvases />
        {/* The layer selector is a cell of the canvas grid, not an overlay. */}
        <LayerButtonsOverlay />
        <TimelineThumbnailView />
      </div>
      <CurveQuickPanel />
    </div>
  );
}
