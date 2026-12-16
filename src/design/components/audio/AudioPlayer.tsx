/**
 * An audible media player for the design system.
 *
 * It drives one native `<audio>` element but paints its own transport: the
 * player and seek rail are design controls, so an asset preview keeps the same
 * surface, focus ring, and time formatting as the rest of the product. Callers
 * choose a clip range; the player owns playing, seeking, and looping.
 */
import { forwardRef, useImperativeHandle, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useTranslation } from "../../../i18n/react.ts";
import { Icon } from "../icon/Icon.tsx";
import { formatMediaTime } from "../media/mediaTime.ts";
import { useClipTransport } from "../media/useClipTransport.ts";

export interface AudioPlayerProps {
  /** Audio URL. Bundled assets can be resolved with `assetUrl()`. */
  src: string;
  /** Accessible name for the player. */
  label: string;
  /** Clip start in seconds; defaults to the beginning of the file. */
  startAt?: number;
  /** Clip end in seconds; omitted means the end of the file. */
  endAt?: number;
  /** Start playing as soon as the clip has metadata. */
  autoPlay?: boolean;
  /** Replay the clip range from its start when it reaches the end. */
  loop?: boolean;
  /** Start muted; callers previewing a sound leave this unset. */
  muted?: boolean;
  className?: string;
}

/** Imperative operations a surrounding surface may use without taking focus. */
export interface AudioPlayerHandle {
  /** Toggle playback from outside the player's own key or pointer handling. */
  toggle(): void;
}

/** A player with an always-visible transport and an explicit clip range. */
export const AudioPlayer = forwardRef<AudioPlayerHandle, AudioPlayerProps>(function AudioPlayer(
  {
    src,
    label,
    startAt,
    endAt,
    autoPlay = false,
    loop = false,
    muted = false,
    className = "",
  }: AudioPlayerProps,
  ref,
) {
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
  } = useClipTransport<HTMLAudioElement>({
    src,
    startAt,
    endAt,
    autoPlay,
    loop,
  });

  useImperativeHandle(ref, () => ({ toggle }), [toggle]);

  /** Keep Space scoped to this player instead of the editor transport. */
  const onPlayerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== " " || event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    toggle();
  };

  return (
    <div
      className={`redux-audio ${className}`.trim()}
      data-failed={failed ? "true" : undefined}
      tabIndex={0}
      onKeyDown={onPlayerKeyDown}
    >
      <div className="redux-audio-frame">
        <audio
          ref={media}
          src={playbackSrc}
          crossOrigin="anonymous"
          data-source={src}
          muted={muted}
          preload="metadata"
          aria-label={label}
          {...mediaEvents}
        />
        <div
          className="redux-media-controls redux-audio-row"
          data-dragging={draggingState || undefined}
        >
          <button
            type="button"
            className="redux-media-button"
            aria-label={playing ? t("design.audio.pause") : t("design.audio.play")}
            data-tip-title={playing ? t("design.audio.pause") : t("design.audio.play")}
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
            aria-label={t("design.audio.seek")}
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
        {failed && (
          <p className="redux-audio-error" role="alert">
            {t("design.audio.unavailable")}
          </p>
        )}
      </div>
    </div>
  );
});
