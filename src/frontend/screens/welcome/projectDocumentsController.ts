/**
 * The sidecar-backed project list behind the home screen.
 *
 * Loading, sorting, patching, copying, editing, and removing projects happen
 * here. The list uses the shared resource state so a first read is a skeleton,
 * a failed refresh retains the previous cards, and a superseded load cannot
 * overwrite a newer one.
 */
import { localService } from "../../../core/global/documentStore/service.ts";
import { forgetCatalogProject } from "../../../core/global/documentStore/documentCatalog.ts";
import type {
  DocumentSummary,
  ProjectDocumentStore,
  ProjectPatch,
} from "../../../core/global/documentStore/client.ts";
import { ResourceState } from "../../../core/io/resourceState.ts";
import { t } from "../../../i18n/index.ts";
import { getProjectSort, setProjectSort, type ProjectSort } from "./projectSort.ts";
import { openProjectPrompt, closeProjectPrompt } from "./projects/projectPrompts.ts";
import type { ProjectEditValues } from "./projects/projectPrompts.ts";
import type { HomeProjectCardsUpdate } from "./homeProjectCards.ts";
import { normalizeProjectGroup } from "./projects/projectGroups.ts";

/** Monotonic so a recreated controller still reports a fresh failure to the page. */
let nextRemoveFailureNonce = 0;

/** Callbacks the controller uses to report failures and publish the list. */
export interface DocumentRecordsControllerOptions {
  reportError(error: unknown): void;
  changed(update: HomeProjectCardsUpdate): void;
  changedProject?(project: DocumentSummary): void;
}

/** Owns the sidecar-backed project list, its sort order, and its CRUD flows. */
export class DocumentRecordsController {
  private readonly state: ResourceState<readonly DocumentSummary[]>;
  private readonly unsubscribe: () => void;
  private disposed = false;
  private project: ProjectDocumentStore | null = null;
  private sort: ProjectSort = getProjectSort();
  private removingProjectId: string | null = null;
  private removeFailure: HomeProjectCardsUpdate["removeFailure"] = null;
  /** Current list read; concurrent callers share it instead of duplicating I/O. */
  private refreshInFlight: Promise<void> | null = null;
  /** Whether a completion arrived while the current read was in flight. */
  private refreshAgain = false;
  private readonly options: DocumentRecordsControllerOptions;

  /** Stores the host callbacks and starts from the persisted sort. */
  constructor(options: DocumentRecordsControllerOptions) {
    this.options = options;
    this.state = new ResourceState<readonly DocumentSummary[]>({
      initial: null,
      load: async (signal) => {
        const found = await localService();
        if (signal.aborted) {
          throw Object.assign(new Error("The project load was cancelled"), { name: "AbortError" });
        }
        this.project = found?.project ?? null;
        if (!this.project) {
          throw new Error(t("editor.home.error.documentStoreDown"));
        }
        const result = await this.project.list({
          limit: 500,
          sort: this.sort.field,
          direction: this.sort.direction,
        });
        return result.projects ?? [];
      },
      fallback: (_error, previous) => previous,
    });
    this.unsubscribe = this.state.subscribe(() => this.publish());
    this.publish();
  }

  /** Reloads the listing with the current sort, ignoring stale responses. */
  async refresh(): Promise<void> {
    if (this.disposed) {
      return;
    }
    if (this.refreshInFlight) {
      this.refreshAgain = true;
      await this.refreshInFlight;
      return;
    }
    const request = this.state.load().then(() => undefined);
    this.refreshInFlight = request;
    try {
      await request;
    } finally {
      if (this.refreshInFlight === request) {
        this.refreshInFlight = null;
      }
    }
    if (this.refreshAgain) {
      this.refreshAgain = false;
      await this.refresh();
    }
  }

  /** Aborts an in-flight read and loads the sort or mutation result again. */
  private async reload(): Promise<void> {
    await this.state.reload();
  }

  /** Persist the requested order and reload the list from the service. */
  async setSort(sort: ProjectSort): Promise<void> {
    if (sort.field === this.sort.field && sort.direction === this.sort.direction) {
      return;
    }
    this.sort = sort;
    setProjectSort(sort);
    await this.reload();
  }

  /** Runs one project mutation against the live service, then reloads the list. */
  async withProject<T>(action: (project: ProjectDocumentStore) => T | Promise<T>): Promise<T> {
    const found = await localService();
    if (!found) {
      throw new Error(t("editor.home.error.documentStoreDown"));
    }
    const result = await action(found.project);
    await this.reload();
    return result;
  }

  /** Updates project metadata and returns the updated summary. */
  patch(id: string, values: ProjectPatch): Promise<{ document: DocumentSummary }> {
    return this.withProject((project) => project.update(id, values));
  }

  /** Duplicates a project under a suffixed name. */
  copy(project: DocumentSummary): Promise<void> {
    return this.withProject(async (store) => {
      await store.duplicate(
        project.id,
        t("editor.home.duplicateNameSuffix", { name: project.name }),
      );
    });
  }

  /** Opens the confirmation prompt that removes a project. */
  remove(project: DocumentSummary): void {
    openProjectPrompt({
      kind: "remove",
      title: t("editor.home.removeTitle"),
      description: t("editor.home.removeBody"),
      submit: () => this.submitRemove(project),
    });
  }

  /** Opens the prompt that edits the chart metadata shown on the detail card. */
  edit(project: DocumentSummary): void {
    openProjectPrompt({
      kind: "edit",
      title: t("editor.home.editTitle"),
      description: t("editor.home.editBody"),
      name: project.name,
      composer: project.composer,
      charter: project.charter,
      level: project.level,
      group: normalizeProjectGroup(project.group),
      submit: (values) => this.submitEdit(project, values),
    });
  }

  /** Opens the focused group editor with the groups currently visible in the project. */
  editGroup(project: DocumentSummary, groups: readonly string[]): void {
    openProjectPrompt({
      kind: "group",
      title: t("workspace.welcome.project.group.editTitle"),
      group: project.group,
      groups,
      submit: (group) => this.submitGroup(project, group),
    });
  }

  /** Stops accepting refresh results. */
  dispose(): void {
    this.disposed = true;
    this.unsubscribe();
    this.state.dispose();
  }

  /** Deletes the project once the prompt is confirmed. */
  private async submitRemove(project: DocumentSummary): Promise<void> {
    // The prompt is already answered. Publish the pending state before the
    // request so the card becomes a skeleton immediately, then keep the failure
    // for the page to reselect that chart when the service refuses.
    closeProjectPrompt();
    this.removingProjectId = project.id;
    this.removeFailure = null;
    this.publish();
    try {
      const found = await localService();
      if (!found) {
        throw new Error(t("editor.home.error.documentStoreDown"));
      }
      const result = await found.project.remove(project.id);
      if (result.deleted) {
        forgetCatalogProject(project.id);
        const current = this.state.getSnapshot().value;
        if (current) {
          this.state.replace(current.filter((entry) => entry.id !== project.id));
        }
      }
    } catch (error) {
      this.removeFailure = {
        projectId: project.id,
        nonce: (nextRemoveFailureNonce += 1),
      };
      this.options.reportError(error);
    } finally {
      this.removingProjectId = null;
      this.publish();
    }
  }

  /** Applies the edited project metadata, patching the chart's META when needed. */
  private async submitEdit(project: DocumentSummary, values: ProjectEditValues): Promise<void> {
    const name = values.name.trim();
    if (!name) {
      throw new Error(t("editor.home.error.nameRequired"));
    }
    const composer = values.composer.trim();
    const charter = values.charter.trim();
    const level = values.level.trim();
    const group = normalizeProjectGroup(values.group);
    const metadataChanged =
      composer !== project.composer || charter !== project.charter || level !== project.level;
    const updated = await this.withProject(async (store) => {
      const patch: ProjectPatch = { name, group };
      if (metadataChanged) {
        // The service derives composer, charter, and level from the chart META;
        // a metadata-only edit therefore patches the chart it already stores.
        const { document: full } = await store.get(project.id);
        const chart =
          typeof full.chart === "object" && full.chart !== null ? structuredClone(full.chart) : {};
        const writable = chart as Record<string, unknown>;
        const meta =
          typeof writable.META === "object" && writable.META !== null
            ? (writable.META as Record<string, unknown>)
            : {};
        writable.META = { ...meta, composer, charter, level };
        patch.chart = writable;
      }
      return store.update(project.id, patch);
    });
    this.options.changedProject?.({ ...project, ...updated.document });
  }

  /** Persists a focused group change and lets the normal list reload publish it. */
  private async submitGroup(project: DocumentSummary, value: string): Promise<void> {
    await this.withProject((store) =>
      store.update(project.id, { group: normalizeProjectGroup(value) }),
    );
  }

  /** Sends the current list and load state to the card adapter. */
  private publish(): void {
    if (this.disposed) {
      return;
    }
    const snapshot = this.state.getSnapshot();
    this.options.changed({
      projects: snapshot.value ?? [],
      phase: snapshot.phase === "idle" ? "loading" : snapshot.phase,
      error: snapshot.error,
      stale: snapshot.stale,
      removingProjectId: this.removingProjectId,
      removeFailure: this.removeFailure,
    });
  }
}
