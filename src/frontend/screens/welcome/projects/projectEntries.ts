/**
 * The row contract shared by the home project's list and grid modes.
 *
 * Every entry is a stored SQLite project; selection, search, and the detail
 * pane only need one shape.
 */
import type { HomeDocumentRecord, HomeProjectCardsSnapshot } from "../homeProjectCards.ts";
import { normalizeProjectGroup } from "./projectGroups.ts";

/** Where an entry is opened from. */
export type ProjectEntrySource = { kind: "project"; project: HomeDocumentRecord };

/** The audio asset a project entry can preview, when it has one. */
export interface ProjectEntryAudio {
  /** Asset name; its extension supplies the blob's content type. */
  name: string;
  /** Direct URL for the project service asset. */
  url?: string;
}

/** One chart as the home project presents it. */
export interface ProjectEntry {
  /** Stable selection key; project ids never collide. */
  key: string;
  title: string;
  composer: string;
  charter: string;
  level: string;
  /** Card image URL; the generated thumbnail when one is available. */
  cover: string;
  /** Detail-pane image URL; the stored full-size cover when one is available. */
  detailCover: string;
  /** Audio track for the song-select preview, or null when there is none. */
  audio: ProjectEntryAudio | null;
  source: ProjectEntrySource;
}

/** Maps the published project snapshot to display rows, preserving its order. */
export function buildProjectEntries(snapshot: HomeProjectCardsSnapshot | null): ProjectEntry[] {
  if (!snapshot) {
    return [];
  }
  return snapshot.projectDocuments.map((project) => {
    const normalizedProject = {
      ...project,
      group: normalizeProjectGroup(project.group),
    };
    return {
      key: `project:${project.id}`,
      title: project.name || project.id,
      composer: project.composer,
      charter: project.charter,
      level: project.level,
      cover: project.thumbnailUrl ?? project.coverUrl ?? "",
      detailCover: project.coverUrl ?? project.thumbnailUrl ?? "",
      audio:
        project.song && project.audioUrl ? { name: project.song, url: project.audioUrl } : null,
      source: { kind: "project", project: normalizedProject },
    };
  });
}

/** Keeps entries whose displayed and detail metadata match the query. */
export function matchesProjectQuery(entry: ProjectEntry, needle: string): boolean {
  if (!needle) {
    return true;
  }
  return [entry.title, entry.composer, entry.charter, entry.level]
    .join(" ")
    .toLocaleLowerCase()
    .includes(needle);
}

/** Keeps an entry when no group is selected or its stored group is selected. */
export function matchesProjectGroups(
  entry: ProjectEntry,
  selectedGroups: ReadonlySet<string>,
): boolean {
  return selectedGroups.size === 0 || selectedGroups.has(entry.source.project.group);
}
