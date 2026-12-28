/**
 * Snapshot and adapter for the home screen's project cards.
 *
 * The SQLite project is the only source of charts; this adapter resolves cover
 * and audio URLs and forwards the card actions to their owning controller. The
 * load phase travels with the list so the surface can draw a skeleton on the
 * first read and keep stale cards visible when a refresh fails.
 */
import { createValue } from "../../../core/state/values.ts";
import type { ResourcePhase } from "../../../core/io/resourceState.ts";
import {
  projectAssetUrl,
  serverOrigin,
  type DocumentSummary,
} from "../../../core/global/documentStore/client.ts";
import type { ProjectSort } from "./projectSort.ts";

/** A confirmed delete that failed, tagged so the surface can reselect its chart. */
export interface HomeProjectRemoveFailure {
  readonly projectId: string;
  /** Monotonic id; a repeated failure for the same chart must still reach the UI. */
  readonly nonce: number;
}

/** A project project with its media resolved for the card grid. */
export interface HomeDocumentRecord extends DocumentSummary {
  /** Server URL for the project's stored cover, when it has one. */
  coverUrl?: string;
  /** Server URL for the generated low-resolution welcome-page cover. */
  thumbnailUrl?: string;
  /** Server URL for the project's stored audio track, when it has one. */
  audioUrl?: string;
}

/** Load state shown beside the cards. */
export interface HomeProjectStatus {
  readonly phase: ResourcePhase;
  readonly error: string;
  /** The cards predate the last failed refresh and remain usable. */
  readonly stale: boolean;
}

/** Published home cards plus the actions each card invokes. */
export interface HomeProjectCardsSnapshot extends HomeProjectStatus {
  projectDocuments: HomeDocumentRecord[];
  /** Project whose open request is currently loading. */
  openingProjectId: string | null;
  /** Project whose delete has been confirmed and is still in flight. */
  removingProjectId: string | null;
  /** The last failed delete; cleared when the next delete starts. */
  removeFailure: HomeProjectRemoveFailure | null;
  onOpenProject(id: string): void;
  onExportProject(id: string): void;
  onRenameProject(project: DocumentSummary): void;
  onEditGroup(project: DocumentSummary, groups: readonly string[]): void;
  onDelete(project: DocumentSummary): void;
  onSort(sort: ProjectSort): void;
  onRetry(): void;
}

/** Callbacks the card adapter forwards to its owning controller. */
export interface HomeProjectCardsActions {
  onOpenProject(id: string): void;
  onExportProject(id: string): void;
  onRenameProject(project: DocumentSummary): void;
  onEditGroup(project: DocumentSummary, groups: readonly string[]): void;
  onDelete(project: DocumentSummary): void;
  onSort(sort: ProjectSort): void;
  onRetry(): void;
}

/** List and load state handed from the controller to the adapter. */
export interface HomeProjectCardsUpdate extends HomeProjectStatus {
  readonly projects: readonly DocumentSummary[];
  readonly removingProjectId?: string | null;
  readonly removeFailure?: HomeProjectRemoveFailure | null;
}

const cards = createValue<HomeProjectCardsSnapshot | null>({ initial: null });
export const getHomeProjectCardsSnapshot = cards.get;
export const subscribeHomeProjectCards = cards.subscribe;
export const setHomeProjectCardsSnapshot = cards.set;

/** Publishes the sidecar's project list in its requested sort order. */
export class HomeProjectCardsAdapter {
  private projects: DocumentSummary[] = [];
  private removingProjectId: string | null = null;
  private openingProjectId: string | null = null;
  private removeFailure: HomeProjectRemoveFailure | null = null;
  private status: HomeProjectStatus = Object.freeze({
    phase: "loading",
    error: "",
    stale: false,
  });
  private disposed = false;
  private readonly actions: HomeProjectCardsActions;

  /** Stores the controller callbacks and publishes the initial skeleton state. */
  constructor(actions: HomeProjectCardsActions) {
    this.actions = actions;
    this.publish();
  }

  /** Replace the published project list and its load state. */
  updateProjects(update: HomeProjectCardsUpdate | readonly DocumentSummary[]): void {
    if (this.disposed) {
      return;
    }
    const next: HomeProjectCardsUpdate = Array.isArray(update)
      ? { projects: update, phase: "ready", error: "", stale: false }
      : (update as HomeProjectCardsUpdate);
    this.projects = [...next.projects];
    if (next.removingProjectId !== undefined) {
      this.removingProjectId = next.removingProjectId;
    }
    if (next.removeFailure !== undefined) {
      this.removeFailure = next.removeFailure;
    }
    this.status = Object.freeze({
      phase: next.phase,
      error: next.error,
      stale: next.stale,
    });
    this.publish();
  }

  /** Claim the open action before any asynchronous work begins. */
  beginOpening(projectId: string): boolean {
    if (this.disposed || this.openingProjectId !== null) {
      return false;
    }
    this.openingProjectId = projectId;
    this.publish();
    return true;
  }

  /** Release the open-action lock after the request settles. */
  finishOpening(projectId: string): void {
    if (this.openingProjectId !== projectId) {
      return;
    }
    this.openingProjectId = null;
    this.publish();
  }

  /** Release the shared snapshot when the home surface unmounts. */
  dispose(): void {
    this.disposed = true;
    setHomeProjectCardsSnapshot(null);
  }

  /** Resolves media URLs and publishes the snapshot, or null once disposed. */
  private publish(): void {
    if (this.disposed) {
      return;
    }
    const origin = serverOrigin();
    const projectDocuments = this.projects.map((project): HomeDocumentRecord => {
      const coverUrl = project.background
        ? projectAssetUrl(origin, project.id, project.background)
        : "";
      const thumbnailUrl = project.thumbnail
        ? projectAssetUrl(origin, project.id, project.thumbnail)
        : "";
      const audioUrl = project.song ? projectAssetUrl(origin, project.id, project.song) : "";
      return {
        ...project,
        ...(coverUrl ? { coverUrl } : {}),
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
        ...(audioUrl ? { audioUrl } : {}),
      };
    });
    setHomeProjectCardsSnapshot({
      ...this.status,
      projectDocuments,
      removingProjectId: this.removingProjectId,
      openingProjectId: this.openingProjectId,
      removeFailure: this.removeFailure,
      ...this.actions,
    });
  }
}
