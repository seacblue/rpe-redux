/**
 * Floating bottom beat scrubber for the noise area stage transform overlay.
 *
 * It displays the target noise area's lifetime band, ready-flash lead-ins,
 * active intervals, and playhead, and supports pointer dragging, keyboard
 * stepping, and playback toggling. Seeking and playback state are owned by the
 * enclosing stage overlay.
 */
import { Fragment, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { IconButton } from "../../../../../../design/components/button/IconButton.tsx";
import { clamp } from "../../../../../../core/utils/numbers.ts";
import { useTranslation } from "../../../../../../i18n/react.ts";

type SwatchStyle = CSSProperties & { "--noise-area-swatch"?: string };

/** Pre-computed active interval range rendered along the scrubber rail. */
export interface NoiseStageScrubInterval {
  readonly startBeat: number;
  readonly endBeat: number;
  readonly readyStartBeat: number;
}

/** Props for {@link NoiseStageScrub}. */
export interface NoiseStageScrubProps {
  readonly currentBeat: number;
  readonly minBeat: number;
  readonly maxBeat: number;
  readonly appearBeat: number;
  readonly disappearBeat: number;
  readonly intervals: readonly NoiseStageScrubInterval[];
  readonly swatchCss: string | null;
  readonly isInvert: boolean;
  readonly playing: boolean;
  readonly onSeekBeat: (beat: number) => void;
  readonly onTogglePlayback: () => void;
}

/** Map a beat position onto `[0, 1]` inside `[minBeat, maxBeat]`. */
function ratioOf(beat: number, minBeat: number, maxBeat: number): number {
  const span = maxBeat - minBeat;
  if (!Number.isFinite(span) || span <= 0 || !Number.isFinite(beat)) {
    return 0;
  }
  return clamp((beat - minBeat) / span, 0, 1);
}

/** Bottom beat scrub bar visualizing a noise area's lifetime and active intervals. */
export function NoiseStageScrub({
  currentBeat,
  minBeat,
  maxBeat,
  appearBeat,
  disappearBeat,
  intervals,
  swatchCss,
  isInvert,
  playing,
  onSeekBeat,
  onTogglePlayback,
}: NoiseStageScrubProps) {
  const { t } = useTranslation();
  const dragPointerIdRef = useRef<number | null>(null);
  const safeMaxBeat = maxBeat > minBeat ? maxBeat : minBeat;
  const scrubStyle: SwatchStyle | undefined = swatchCss
    ? { "--noise-area-swatch": swatchCss }
    : undefined;

  const seekFromClientX = (element: HTMLDivElement, clientX: number): void => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || safeMaxBeat <= minBeat) {
      onSeekBeat(minBeat);
      return;
    }
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    onSeekBeat(minBeat + ratio * (safeMaxBeat - minBeat));
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    dragPointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    seekFromClientX(event.currentTarget, event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (dragPointerIdRef.current !== event.pointerId) {
      return;
    }
    seekFromClientX(event.currentTarget, event.clientX);
  };

  const finishPointerDrag = (event: PointerEvent<HTMLDivElement>): void => {
    if (dragPointerIdRef.current !== event.pointerId) {
      return;
    }
    dragPointerIdRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleLostPointerCapture = (event: PointerEvent<HTMLDivElement>): void => {
    if (dragPointerIdRef.current === event.pointerId) {
      dragPointerIdRef.current = null;
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? 1 : 0.25;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onSeekBeat(clamp(currentBeat - step, minBeat, safeMaxBeat));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onSeekBeat(clamp(currentBeat + step, minBeat, safeMaxBeat));
    } else if (event.key === "Home") {
      event.preventDefault();
      onSeekBeat(minBeat);
    } else if (event.key === "End") {
      event.preventDefault();
      onSeekBeat(safeMaxBeat);
    }
  };

  const lifetimeVisible =
    Number.isFinite(appearBeat) &&
    Number.isFinite(disappearBeat) &&
    disappearBeat > appearBeat &&
    appearBeat < safeMaxBeat &&
    disappearBeat > minBeat;
  const lifetimeLeft = lifetimeVisible ? ratioOf(appearBeat, minBeat, safeMaxBeat) * 100 : 0;
  const lifetimeWidth = lifetimeVisible
    ? ratioOf(disappearBeat, minBeat, safeMaxBeat) * 100 - lifetimeLeft
    : 0;
  const playheadPct = ratioOf(currentBeat, minBeat, safeMaxBeat) * 100;

  return (
    <div
      className="noise-stage-scrub"
      role="region"
      aria-label={t("editorPanels.noiseTransform.scrubLabel")}
      style={scrubStyle}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <IconButton
        className="noise-stage-scrub-play"
        icon={playing ? "playbackPause" : "playbackPlay"}
        size="small"
        label={t(
          playing ? "editorPanels.noiseTransform.pause" : "editorPanels.noiseTransform.play",
        )}
        onClick={onTogglePlayback}
      />
      <span className="noise-stage-scrub-beat">
        {t("editorPanels.noiseTransform.beatReadout", { beat: currentBeat.toFixed(2) })}
      </span>
      <div
        className="noise-stage-scrub-track"
        role="slider"
        tabIndex={0}
        aria-label={t("editorPanels.noiseTransform.scrubLabel")}
        aria-valuemin={minBeat}
        aria-valuemax={safeMaxBeat}
        aria-valuenow={Number(currentBeat.toFixed(2))}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerDrag}
        onPointerCancel={finishPointerDrag}
        onLostPointerCapture={handleLostPointerCapture}
        onKeyDown={handleKeyDown}
      >
        <div className="noise-stage-scrub-rail">
          {lifetimeWidth > 0 && (
            <span
              className="noise-stage-scrub-lifetime"
              aria-hidden="true"
              style={{ left: `${lifetimeLeft}%`, width: `${lifetimeWidth}%` }}
            />
          )}
          {intervals.map((interval, index) => {
            const readyVisible =
              Number.isFinite(interval.readyStartBeat) &&
              Number.isFinite(interval.startBeat) &&
              interval.readyStartBeat < interval.startBeat &&
              interval.readyStartBeat < safeMaxBeat &&
              interval.startBeat > minBeat;
            const readyLeft = readyVisible
              ? ratioOf(interval.readyStartBeat, minBeat, safeMaxBeat) * 100
              : 0;
            const readyWidth = readyVisible
              ? ratioOf(interval.startBeat, minBeat, safeMaxBeat) * 100 - readyLeft
              : 0;

            const intervalVisible =
              Number.isFinite(interval.startBeat) &&
              Number.isFinite(interval.endBeat) &&
              interval.endBeat > interval.startBeat &&
              interval.startBeat < safeMaxBeat &&
              interval.endBeat > minBeat;
            const intervalLeft = intervalVisible
              ? ratioOf(interval.startBeat, minBeat, safeMaxBeat) * 100
              : 0;
            const intervalWidth = intervalVisible
              ? ratioOf(interval.endBeat, minBeat, safeMaxBeat) * 100 - intervalLeft
              : 0;

            if (readyWidth <= 0 && intervalWidth <= 0) {
              return null;
            }
            return (
              <Fragment key={index}>
                {readyWidth > 0 && (
                  <span
                    className="noise-stage-scrub-ready"
                    aria-hidden="true"
                    style={{ left: `${readyLeft}%`, width: `${readyWidth}%` }}
                  />
                )}
                {intervalWidth > 0 && (
                  <span
                    className="noise-stage-scrub-interval"
                    aria-hidden="true"
                    data-invert={isInvert ? "true" : undefined}
                    style={{ left: `${intervalLeft}%`, width: `${intervalWidth}%` }}
                  />
                )}
              </Fragment>
            );
          })}
        </div>
        <span
          className="noise-stage-scrub-playhead"
          aria-hidden="true"
          style={{ left: `${playheadPct}%` }}
        />
      </div>
      <span className="noise-stage-scrub-meta">
        {t("editorPanels.noiseTransform.intervalCount", { count: intervals.length })}
      </span>
    </div>
  );
}
