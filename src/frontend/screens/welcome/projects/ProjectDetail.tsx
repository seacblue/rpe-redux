/**
 * The left-hand selected-chart sleeve for the home project, plus the borderless
 * welcome panel shown before a chart is selected.
 *
 * The cover is the visual anchor: it fills a square frame, carries the title
 * and composer on a dark caption, and holds the group badge and preview
 * control. The body below it keeps the useful project metadata. Without a
 * selected entry the column shows the welcome panel, whose check-in and
 * fortune live in `ProjectWelcome`; chart actions stay with the page-level
 * floating controls.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { AsyncImage } from "../../../../design/components/image/AsyncImage.tsx";
import { IconButton } from "../../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../../i18n/react.ts";
import { ProjectPreviewAudio } from "./projectPreviewAudio.ts";
import type { ProjectPreviewProgress } from "./projectPreviewAudio.ts";
import { registerProjectPreviewShortcuts } from "./projectShortcuts.ts";
import type { ProjectEntry } from "./projectEntries.ts";
import { formatRelativeTime } from "./projectFormat.ts";
import { ProjectWelcome } from "./ProjectWelcome.tsx";
import { normalizeProjectGroup } from "./projectGroups.ts";
import { bindBackgroundVolume } from "../../../platform/backgroundVolume.ts";
import { audioMixer } from "../../../../core/media/audioMixer.ts";
import { formatMediaTime } from "../../../../design/components/media/mediaTime.ts";

/** Cover layer that fades in the selected project's artwork over the empty-cover placeholder. */
function DetailCover({ url }: { url: string }) {
  return (
    <div className="redux-project-detail-cover">
      <span className="redux-project-detail-cover-placeholder" aria-hidden="true" />
      {url && (
        <AsyncImage key={url} src={url} alt="" className="redux-project-detail-cover-layer" />
      )}
    </div>
  );
}

/** Selected-chart sleeve with cover, metadata, and armed preview audio. */
export function ProjectDetail({
  entry,
  entries,
  loading,
  visible,
  preview,
}: {
  entry: ProjectEntry | null;
  /** Every stored entry, for the welcome panel's project totals. */
  entries: readonly ProjectEntry[];
  /** The project's first read is still in flight. */
  loading: boolean;
  /** The home page is the visible surface; leaving it stops the preview. */
  visible: boolean;
  /** Preview audio starts after the user makes an explicit selection. */
  preview: boolean;
}) {
  const { t, language } = useTranslation();
  const player = useRef<ProjectPreviewAudio | null>(null);
  const progressEntryKey = useRef<string | null>(null);
  const tiltCard = useRef<HTMLElement>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewProgress, setPreviewProgress] = useState<{
    entryKey: string | null;
    value: ProjectPreviewProgress;
  }>({
    entryKey: null,
    value: { currentTime: 0, duration: 0 },
  });
  useLayoutEffect(() => {
    progressEntryKey.current = entry?.key ?? null;
  }, [entry?.key]);
  /** Maps the pointer inside the untransformed column to a slight card tilt. */
  const tilt = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== "mouse") {
      return;
    }
    const card = tiltCard.current;
    if (!card) {
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    // Keep the response under three degrees; this is a hint of depth, not a
    // full poster tilt. The column is the measuring box, so the card's own
    // transform never feeds back into the pointer coordinates.
    card.style.setProperty("--sleeve-tilt-x", `${(-y * 4).toFixed(2)}deg`);
    card.style.setProperty("--sleeve-tilt-y", `${(x * 6).toFixed(2)}deg`);
  };
  /** Returns the card to its neutral angle when the pointer leaves the column. */
  const settleTilt = () => {
    const card = tiltCard.current;
    if (!card) {
      return;
    }
    card.style.setProperty("--sleeve-tilt-x", "0deg");
    card.style.setProperty("--sleeve-tilt-y", "0deg");
  };
  useEffect(() => {
    const audio = new ProjectPreviewAudio(
      (playing) => setPreviewPlaying(playing),
      (progress) =>
        setPreviewProgress({
          entryKey: progressEntryKey.current,
          value: progress,
        }),
    );
    player.current = audio;
    const removeAudioOwner = audioMixer.registerOwner({
      setMusicVolume: (value) => audio.setMusicVolume(value),
    });
    const unbind = bindBackgroundVolume((level) => audio.setBackgroundVolume(level));
    return () => {
      removeAudioOwner();
      unbind();
      player.current = null;
      audio.dispose();
    };
  }, []);
  useEffect(
    () =>
      registerProjectPreviewShortcuts({
        seekBackward: () => player.current?.seekBy(-5),
        seekForward: () => player.current?.seekBy(5),
      }),
    [],
  );
  useEffect(() => {
    player.current?.select(visible && preview ? entry : null);
  }, [entry, preview, visible]);
  if (!entry) {
    return <ProjectWelcome entries={entries} loading={loading} />;
  }
  const project = entry.source.project;
  const group = normalizeProjectGroup(project.group);
  const updated = formatRelativeTime(project.updatedAt, language);
  const progress =
    previewProgress.entryKey === entry.key
      ? previewProgress.value
      : { currentTime: 0, duration: 0 };
  const duration = progress.duration;
  const currentTime = Math.max(0, Math.min(duration, progress.currentTime));
  const progressRatio = duration > 0 ? currentTime / duration : 0;
  const progressStyle = {
    "--project-preview-progress": `${progressRatio * 100}%`,
  } as CSSProperties;
  /** Seek the preview rail from a pointer position in its own bounds. */
  const seekPreviewFromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0) {
      return;
    }
    player.current?.seekTo((event.clientX - box.left) / box.width);
  };
  return (
    <aside className="redux-project-detail" onPointerMove={tilt} onPointerLeave={settleTilt}>
      <article ref={tiltCard} className="redux-project-card">
        <div className="redux-project-card-media">
          <DetailCover url={entry.detailCover} />
          <span className="redux-project-detail-scrim" aria-hidden="true" />
          {entry.level && (
            <span
              className="redux-project-detail-level"
              data-tip-title={`${t("workspace.welcome.project.field.level")}: ${entry.level}`}
            >
              {entry.level}
            </span>
          )}
          {entry.audio && (
            <div
              className="redux-project-detail-progress"
              role="slider"
              tabIndex={0}
              aria-label={t("workspace.welcome.project.preview.seek")}
              aria-valuemin={0}
              aria-valuemax={duration}
              aria-valuenow={currentTime}
              aria-valuetext={`${formatMediaTime(currentTime)} / ${formatMediaTime(duration)}`}
              data-playing={previewPlaying ? "true" : undefined}
              style={progressStyle}
              onPointerDown={(event) => {
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                seekPreviewFromPointer(event);
              }}
              onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  seekPreviewFromPointer(event);
                }
              }}
              onPointerUp={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
            >
              <span className="redux-project-detail-progress-fill" aria-hidden="true" />
            </div>
          )}
          {entry.audio && (
            <IconButton
              icon={previewPlaying ? "playbackPause" : "playbackPlay"}
              label={t(
                previewPlaying
                  ? "workspace.welcome.project.preview.pause"
                  : "workspace.welcome.project.preview.play",
              )}
              variant="plain"
              size={16}
              active={previewPlaying}
              className="redux-project-detail-preview"
              onClick={() => {
                if (previewPlaying) {
                  player.current?.suspend();
                } else {
                  player.current?.select(entry);
                }
              }}
            />
          )}
          <div className="redux-project-detail-caption" key={entry.key}>
            <h2 className="redux-project-detail-title">{entry.title}</h2>
            <p className="redux-project-detail-composer">{entry.composer || "—"}</p>
          </div>
        </div>
        <div className="redux-project-card-body">
          <dl className="redux-project-card-meta" key={entry.key}>
            <div>
              <dt>{t("workspace.welcome.project.field.charter")}</dt>
              <dd>{entry.charter || "—"}</dd>
            </div>
            <div>
              <dt>{t("workspace.welcome.project.field.level")}</dt>
              <dd>{entry.level || "—"}</dd>
            </div>
            <div>
              <dt>{t("editor.home.field.groupLabel")}</dt>
              <dd>{group}</dd>
            </div>
            <div>
              <dt>{t("workspace.welcome.project.field.updated")}</dt>
              <dd>{updated}</dd>
            </div>
          </dl>
        </div>
      </article>
    </aside>
  );
}
