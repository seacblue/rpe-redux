/**
 * Clip transport state and interaction shared by the audio and video players.
 *
 * The hook owns the seekable source, clip range, playback and loop state,
 * end-of-range handling, rail pointer capture, and keyboard seeking. It renders
 * no DOM; each player keeps its native media element, transport markup, and
 * surface-specific controls.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SyntheticEvent as ReactSyntheticEvent,
} from "react";
import { mediaSeconds } from "./mediaTime.ts";
import { useSeekableMediaSource } from "./useSeekableMediaSource.ts";

export interface ClipTransportOptions {
  /** Media URL before resolving a same-origin asset to a seekable Blob URL. */
  src: string;
  /** Clip start in seconds; defaults to the beginning of the media. */
  startAt?: number;
  /** Clip end in seconds; omitted means the end of the media. */
  endAt?: number;
  /** Start playback as soon as the clip has metadata. */
  autoPlay?: boolean;
  /** Replay the clip range from its start when it reaches the end. */
  loop?: boolean;
}

export interface ClipTransportMediaEvents<T extends HTMLMediaElement> {
  /** Read the media duration and seat the playhead at the pending clip start. */
  onLoadedMetadata: () => void;
  /** Update time and apply the loop or stop rule at the requested clip end. */
  onTimeUpdate: (event: ReactSyntheticEvent<T>) => void;
  /** Reflect playback entering the playing state. */
  onPlay: () => void;
  /** Reflect playback entering the paused state. */
  onPause: () => void;
  /** Loop from the clip start, or leave the paused state at natural end. */
  onEnded: () => void;
  /** Mark the media source as failed. */
  onError: () => void;
}

export interface ClipTransportTrackEvents {
  /** Capture the pointer and seek to the pressed rail position. */
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  /** Follow the captured pointer while a rail drag is active. */
  onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  /** End a rail drag and release its pointer capture. */
  onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  /** End a cancelled rail drag and release its pointer capture. */
  onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => void;
  /** Clear drag state when the browser reclaims pointer capture. */
  onLostPointerCapture: () => void;
  /** Step, jump to an edge, or ignore the key on the focused seek rail. */
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
}

export interface ClipTransport<T extends HTMLMediaElement> {
  /** Ref for the native `<audio>` or `<video>` element. */
  mediaRef: RefObject<T | null>;
  /** Ref for the seek rail that receives pointer capture and keyboard steps. */
  trackRef: RefObject<HTMLDivElement | null>;
  /** Source the media element should load after seekability resolution. */
  playbackSrc: string;
  /** Whether the media element is currently playing. */
  playing: boolean;
  /** Whether a rail drag currently holds pointer capture. */
  dragging: boolean;
  /** Whether the media element reported a source error. */
  failed: boolean;
  /** Playhead offset from the clip start, clamped to the playable segment. */
  position: number;
  /** Playable clip length; zero until metadata supplies a duration. */
  segment: number;
  /** Playhead fraction through the playable segment, from zero to one. */
  ratio: number;
  /** Play or pause the media element inside the clip range. */
  toggle: () => void;
  /** Event handlers bound to the native media element. */
  mediaEvents: ClipTransportMediaEvents<T>;
  /** Event handlers bound to the seek rail. */
  trackEvents: ClipTransportTrackEvents;
}

/** Return the playable clip length after bounding an optional end by the media duration. */
export function clipDuration(total: number, start: number, finish?: number): number {
  const stop = finish !== undefined ? Math.min(finish, total) : total;
  return Math.max(0, stop - start);
}

/**
 * Resolve a clip-relative seek offset to an absolute media time clamped to the
 * playable clip, or null when the offset is not finite.
 */
export function clipSeekTarget(start: number, duration: number, offset: number): number | null {
  if (!Number.isFinite(offset)) {
    return null;
  }
  return start + Math.max(0, Math.min(offset, duration));
}

/**
 * Resolve an ArrowLeft, ArrowRight, Home, or End key on the seek rail to a
 * clip-relative target; other keys return null. Arrow steps are at least half a
 * second and otherwise one twentieth of the playable clip.
 */
export function clipKeyboardTarget(key: string, position: number, duration: number): number | null {
  const step = Math.max(0.5, duration / 20);
  if (key === "ArrowLeft") {
    return Math.max(0, position - step);
  }
  if (key === "ArrowRight") {
    return Math.min(duration, position + step);
  }
  if (key === "Home") {
    return 0;
  }
  if (key === "End") {
    return duration;
  }
  return null;
}

/**
 * Resolve the absolute media time playback must seat before starting: outside
 * the clip start, or at the clip end boundary where play restarts the range.
 * Returns null when the playhead already sits inside the clip.
 */
export function clipPlaybackStart(
  currentTime: number,
  start: number,
  finish?: number,
): number | null {
  if (currentTime < start) {
    return start;
  }
  if (finish !== undefined && currentTime >= finish - 0.04) {
    return start;
  }
  return null;
}

/** Drive one media element through a bounded clip with looping and seek controls. */
export function useClipTransport<T extends HTMLMediaElement>({
  src,
  startAt,
  endAt,
  autoPlay = false,
  loop = false,
}: ClipTransportOptions): ClipTransport<T> {
  const media = useRef<T>(null);
  const track = useRef<HTMLDivElement>(null);
  const pendingSeek = useRef(0);
  const autoplayKey = useRef("");
  const dragging = useRef(false);
  const playbackSrc = useSeekableMediaSource(src);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [draggingState, setDraggingState] = useState(false);
  const [failed, setFailed] = useState(false);

  const begin = mediaSeconds(startAt) ?? 0;
  const finish = mediaSeconds(endAt);

  useEffect(() => {
    const element = media.current;
    if (!element) {
      return;
    }
    autoplayKey.current = "";
    pendingSeek.current = begin;
    element.pause();
    setCurrent(begin);
    setPlaying(false);
    setFailed(false);
    if (element.readyState >= HTMLMediaElement.HAVE_METADATA) {
      const total = Number.isFinite(element.duration) ? element.duration : 0;
      setDuration(clipDuration(total, begin, finish));
      element.currentTime = begin;
    }
  }, [src, begin, finish]);

  useEffect(() => {
    if (!autoPlay) {
      autoplayKey.current = "";
      return;
    }
    const element = media.current;
    if (!element) {
      return;
    }
    const key = `${playbackSrc}|${begin}|${finish ?? "end"}`;
    if (autoplayKey.current === key) {
      return;
    }
    autoplayKey.current = key;
    const start = () => {
      element.currentTime = begin;
      void element.play().catch(() => setPlaying(false));
    };
    if (element.readyState >= HTMLMediaElement.HAVE_METADATA) {
      start();
      return;
    }
    element.addEventListener("loadedmetadata", start, { once: true });
    return () => element.removeEventListener("loadedmetadata", start);
  }, [autoPlay, playbackSrc, begin, finish]);

  /** Recompute the clip length from media metadata and re-seat the playhead. */
  const syncDuration = (): void => {
    const element = media.current;
    if (!element) {
      return;
    }
    const total = Number.isFinite(element.duration) ? element.duration : 0;
    const start = Math.min(pendingSeek.current, total);
    setDuration(clipDuration(total, start, finish));
    if (Math.abs(element.currentTime - start) > 0.01) {
      element.currentTime = start;
    }
    setCurrent(element.currentTime);
  };

  /** Start playback inside the clip range, restarting when the playhead sits at its end. */
  const play = useCallback(() => {
    const element = media.current;
    if (!element) {
      return;
    }
    const start = clipPlaybackStart(element.currentTime, begin, finish);
    if (start !== null) {
      element.currentTime = start;
    }
    void element.play().catch(() => setPlaying(false));
  }, [begin, finish]);

  /** Play or pause depending on the element's current state. */
  const toggle = useCallback(() => {
    const element = media.current;
    if (!element) {
      return;
    }
    if (element.paused) {
      play();
    } else {
      element.pause();
    }
  }, [play]);

  /** Move the playhead to an offset from the clip start, clamped to the clip. */
  const seek = (value: number): void => {
    const element = media.current;
    if (!element) {
      return;
    }
    const target = clipSeekTarget(begin, duration, value);
    if (target === null) {
      return;
    }
    element.currentTime = target;
    setCurrent(target);
  };

  /** Map a pointer x-coordinate on the rail onto a clip offset. */
  const seekFromClientX = (clientX: number): void => {
    const element = track.current;
    if (!element || duration <= 0) {
      return;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    seek(((clientX - rect.left) / rect.width) * duration);
  };

  /** Begin a rail drag and seek to the pressed position. */
  const onTrackPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragging.current = true;
    setDraggingState(true);
    seekFromClientX(event.clientX);
  };

  /** Follow the pointer while the rail drag is active. */
  const onTrackPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (dragging.current) {
      seekFromClientX(event.clientX);
    }
  };

  /** End a rail drag and release pointer capture. */
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    dragging.current = false;
    setDraggingState(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  /** Arrow, Home, and End keys move the playhead along the rail. */
  const onTrackKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const next = clipKeyboardTarget(event.key, position, duration);
    if (next !== null) {
      event.preventDefault();
      seek(next);
    }
  };

  /** Update the readout and loop or stop when playback reaches the clip end. */
  const onTimeUpdate = (event: ReactSyntheticEvent<T>): void => {
    const element = event.currentTarget;
    setCurrent(element.currentTime);
    if (finish !== undefined && element.currentTime >= finish - 0.02) {
      if (loop) {
        element.currentTime = begin;
        setCurrent(begin);
        if (element.paused) {
          void element.play().catch(() => setPlaying(false));
        }
      } else {
        element.pause();
        if (element.currentTime > finish) {
          element.currentTime = finish;
        }
        setCurrent(finish);
      }
    }
  };

  /** Restart the loop on natural media end, or clear playing state. */
  const onEnded = (): void => {
    if (loop) {
      const element = media.current;
      if (element) {
        element.currentTime = begin;
        void element.play().catch(() => setPlaying(false));
      }
      return;
    }
    setPlaying(false);
  };

  /** Clear drag state when pointer capture ends outside the pointer handlers. */
  const onLostPointerCapture = (): void => {
    dragging.current = false;
    setDraggingState(false);
  };

  const segment = duration > 0 ? duration : 0;
  const position = Math.max(0, Math.min(current - begin, segment));
  const ratio = segment > 0 ? position / segment : 0;

  return {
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
    mediaEvents: {
      onLoadedMetadata: syncDuration,
      onTimeUpdate,
      onPlay: () => setPlaying(true),
      onPause: () => setPlaying(false),
      onEnded,
      onError: () => setFailed(true),
    },
    trackEvents: {
      onPointerDown: onTrackPointerDown,
      onPointerMove: onTrackPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onLostPointerCapture,
      onKeyDown: onTrackKeyDown,
    },
  };
}
