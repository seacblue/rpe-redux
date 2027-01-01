/**
 * Multi-line noise-area track switches and empty-state creation trigger.
 *
 * Shown only while `session.multiLineMode === "noise"`. Provides three compact
 * visibility switches (active slot, pose X/Y/rotate, size scale X/Y) backed by
 * `editorMultiLineNoiseTracks`. The switches remain available when the folder
 * is empty because they configure the multi-line surface, not folder contents.
 */
import { useSyncExternalStore } from "react";
import {
  NOISE_TIMELINE_TRACKS,
  type EditorSession,
  type NoiseTimelineTrackId,
} from "../../../../../core/edit/session/session.ts";
import { editorMultiLineNoiseTracks } from "../../../../../core/edit/state/publishedValues.ts";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Section } from "../../../../../design/components/section/Section.tsx";
import { t } from "../../../../../i18n/index.ts";
import type { Timeline } from "../../workspace/timeline/surface/timeline.ts";

const POSE_TRACKS: readonly NoiseTimelineTrackId[] = ["moveXEvents", "moveYEvents", "rotateEvents"];

const SIZE_TRACKS: readonly NoiseTimelineTrackId[] = ["scaleXEvents", "scaleYEvents"];

export interface MultiLineNoiseTracksProps {
  session: EditorSession;
  timeline: Pick<Timeline, "changed" | "cancelPlacement"> | null;
  renderSession: () => void;
}

/** Toggle one group of noise timeline tracks while preserving canonical track order. */
function toggleNoiseTrackGroup(
  current: readonly NoiseTimelineTrackId[],
  group: readonly NoiseTimelineTrackId[],
  enabled: boolean,
): NoiseTimelineTrackId[] {
  const active = new Set(current);
  for (const track of group) {
    if (enabled) {
      active.add(track);
    } else {
      active.delete(track);
    }
  }
  return NOISE_TIMELINE_TRACKS.filter((track) => active.has(track));
}

/** Renders the noise track group switches independently of folder contents. */
export function MultiLineNoiseTracks({
  session,
  timeline,
  renderSession,
}: MultiLineNoiseTracksProps) {
  const visibleTracks = useSyncExternalStore(
    editorMultiLineNoiseTracks.subscribe,
    editorMultiLineNoiseTracks.get,
    editorMultiLineNoiseTracks.get,
  );

  if (session.multiLineMode !== "noise") {
    return null;
  }

  const activeSet = new Set(visibleTracks);
  const showActive = activeSet.has("active");
  const showPose = POSE_TRACKS.some((track) => activeSet.has(track));
  const showSize = SIZE_TRACKS.some((track) => activeSet.has(track));

  const applyTrackGroup = (group: readonly NoiseTimelineTrackId[], enabled: boolean) => {
    editorMultiLineNoiseTracks.set(toggleNoiseTrackGroup(visibleTracks, group, enabled));
    timeline?.cancelPlacement();
    timeline?.changed();
    renderSession();
  };

  return (
    <Section
      className="multi-line-noise-tracks-block"
      title={t("editorPanels.multiLine.noiseTracks")}
      separated
    >
      <FieldRows>
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiLine.noiseShowActive")}
          control={(id) => (
            <Input
              id={id}
              type="checkbox"
              checked={showActive}
              onChange={(event) => applyTrackGroup(["active"], event.currentTarget.checked)}
            />
          )}
        />
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiLine.noiseShowPose")}
          control={(id) => (
            <Input
              id={id}
              type="checkbox"
              checked={showPose}
              onChange={(event) => applyTrackGroup(POSE_TRACKS, event.currentTarget.checked)}
            />
          )}
        />
        <FieldRow
          layout="inline"
          density="compact"
          label={t("editorPanels.multiLine.noiseShowSize")}
          control={(id) => (
            <Input
              id={id}
              type="checkbox"
              checked={showSize}
              onChange={(event) => applyTrackGroup(SIZE_TRACKS, event.currentTarget.checked)}
            />
          )}
        />
      </FieldRows>
    </Section>
  );
}
