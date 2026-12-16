/**
 * A silent video player for the design system.
 *
 * It drives one native `<video>` element but paints its own transport inside
 * the frame: the play button and progress rail appear over the bottom edge on
 * hover or keyboard focus. Audio is deliberately always muted; callers choose a
 * clip range and the player owns seeking, play/pause, and end-of-range looping.
 */
import { useTranslation } from "../../../i18n/react.ts";
import { Icon } from "../icon/Icon.tsx";
import { formatMediaTime } from "../media/mediaTime.ts";
import { useClipTransport } from "../media/useClipTransport.ts";

export interface VideoPlayerProps {
  /** Video URL. Bundled assets can be resolved with `assetUrl()`. */
  src: string;
  /** Accessible name for the player and its frame. */
  label: string;
  /** Optional still shown before the first frame is available. */
  poster?: string;
  /** Clip start in seconds; defaults to the beginning of the file. */
  startAt?: number;
  /** Clip end in seconds; omitted means the end of the file. */
  endAt?: number;
  /** Start playing as soon as the clip has metadata. */
  autoPlay?: boolean;
  /** Hide the transport and progress rail entirely. */
  hideControls?: boolean;
  /** Replay the clip range from its start when it reaches the end. */
  loop?: boolean;
  className?: string;
}

/** A muted player with an explicit clip range and in-frame hover transport. */
export function VideoPlayer({
  src,
  label,
  poster,
  startAt,
  endAt,
  autoPlay = false,
  hideControls = false,
  loop = false,
  className = "",
}: VideoPlayerProps) {
  const { t } = useTranslation();
  const {
    mediaRef: media,
    trackRef: track,
    playbackSrc,
    playing,
    dragging: draggingState,
    failed,
    position,
    segment,
    ratio,
    toggle,
    mediaEvents,
    trackEvents,
  } = useClipTransport<HTMLVideoElement>({
    src,
    startAt,
    endAt,
    autoPlay,
    loop,
  });

  return (
    <div
      className={`redux-video ${className}`}
      data-failed={failed ? "true" : undefined}
      data-controls={hideControls ? "hidden" : "visible"}
    >
      <div className="redux-video-frame">
        <video
          ref={media}
          src={playbackSrc}
          data-source={src}
          poster={poster}
          muted
          playsInline
          preload="metadata"
          aria-label={label}
          onClick={hideControls ? undefined : toggle}
          {...mediaEvents}
        />
        {!hideControls && !playing && (
          <button
            type="button"
            className="redux-video-overlay"
            aria-label={t("design.video.play")}
            data-tip-title={t("design.video.play")}
            onClick={toggle}
          >
            <span className="redux-video-overlay-icon">
              <Icon name="playbackPlay" size={30} />
            </span>
          </button>
        )}
        <span className="redux-video-silent">{t("design.video.silent")}</span>
        {!hideControls && (
          <div
            className="redux-media-controls redux-video-controls"
            data-dragging={draggingState || undefined}
          >
            <button
              type="button"
              className="redux-media-button"
              aria-label={playing ? t("design.video.pause") : t("design.video.play")}
              data-tip-title={playing ? t("design.video.pause") : t("design.video.play")}
              onClick={toggle}
            >
              <Icon name={playing ? "playbackPause" : "playbackPlay"} size={17} />
            </button>
            <span className="redux-media-time">{formatMediaTime(position)}</span>
            <div
              ref={track}
              className="redux-media-track"
              role="slider"
              tabIndex={0}
              aria-label={t("design.video.seek")}
              aria-valuemin={0}
              aria-valuemax={segment}
              aria-valuenow={Math.round(position * 100) / 100}
              aria-valuetext={`${formatMediaTime(position)} / ${formatMediaTime(segment)}`}
              aria-disabled={segment <= 0 || undefined}
              {...trackEvents}
            >
              <span className="redux-media-track-fill" style={{ width: `${ratio * 100}%` }} />
              <span className="redux-media-track-thumb" style={{ left: `${ratio * 100}%` }} />
            </div>
            <span className="redux-media-time">{formatMediaTime(segment)}</span>
          </div>
        )}
      </div>
      {failed && (
        <p className="redux-video-error" role="alert">
          {t("design.video.unavailable")}
        </p>
      )}
    </div>
  );
}
