/**
 * Browser chart-documentStore client.
 *
 * It implements the same surface as the loopback HTTP client, but sends each
 * operation to the SQLite WASM worker and owns the blob URLs for project assets.
 * The web host selects it only when no local sidecar is available.
 */
import {
  BROWSER_LIBRARY_ORIGIN,
  ProjectDocumentStore,
  LocalDocumentError,
  type BackendInstance,
  type InstanceList,
  type DocumentAssetSummary,
  type DocumentBackupCompactReport,
  type DocumentBackupStatus,
  type DocumentBackupSummary,
  type DocumentBackupVerifyReport,
  type DocumentCommitInput,
  type DocumentCommitResult,
  type DocumentRecord,
  type DocumentSummary,
  type DocumentRevision,
  type DocumentRevisionPage,
  type DocumentRevisionSummary,
  type DocumentSnapshotRecord,
  type DocumentSnapshotHistory,
  type DocumentSnapshotInput,
  type DocumentSnapshotSummary,
  type ListQuery,
  type OccupancyAcquireInput,
  type ProjectPatch,
  type RequestOptions,
} from "../../../global/documentStore/client.ts";
import type { DropClassification } from "../../../global/document/dropIntake.ts";
import {
  cacheProjectAssetUrl,
  cachedProjectAssetUrl,
  clearProjectAssetUrls,
} from "../../../global/documentStore/assetUrlCache.ts";
import { errorMessage } from "../../../utils/errors.ts";

interface WorkerResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  bytes?: ArrayBuffer;
  error?: { code?: string; message?: string };
}

interface PendingCall {
  resolve(value: WorkerResponse): void;
  reject(error: Error): void;
}

/** One installed application package; skins, themes, and Extensions share it. */
export interface AppPackageSummary {
  id: string;
  name: string;
  fingerprint: string;
  createdAt: string;
  updatedAt: string;
}

/** One package with every file byte returned by the worker. */
export interface AppPackageRecord extends AppPackageSummary {
  files: Array<{ name: string; bytes: Uint8Array }>;
}

/** Browser-documentStore errors map worker codes back to the service envelope. */
function browserError(error: WorkerResponse["error"]): LocalDocumentError {
  const code = error?.code ?? "browser_documentStore_error";
  const status =
    code === "snapshot_expired"
      ? 410
      : code === "snapshot_too_large"
        ? 413
        : code === "not_found"
          ? 404
          : code === "revision_conflict" || code === "occupied"
            ? 409
            : 400;
  return new LocalDocumentError(error?.message ?? "browser documentStore request failed", {
    code,
    status,
  });
}

/** Whole-documentStore backup and restore are owned by the Go service, not the browser worker. */
function backupUnavailableError(): LocalDocumentError {
  return new LocalDocumentError(
    "DocumentStore backups are unavailable in the browser documentStore; the local service owns whole-documentStore snapshot and restore",
    { code: "backup_unavailable", status: 501 },
  );
}

const LEADER_LOCK = "rpe-redux-browser-documentStore-leader";
const LEADER_CHANNEL = "rpe-redux-browser-documentStore";

type LeaderMessage =
  | { type: "who-is-leader" }
  | { type: "leader-ready"; tabId: string }
  | { type: "rpc"; id: number; method: string; params?: Record<string, unknown> }
  | { type: "result"; response: WorkerResponse };

/** The in-browser SQLite documentStore. */
export class DocumentStore extends ProjectDocumentStore {
  private worker: Worker | null = null;
  private workerReady: Promise<void> | null = null;
  private workerReadyResolve: (() => void) | null = null;
  private workerReadyReject: ((error: Error) => void) | null = null;
  private workerReadyDone = false;
  private leader = false;
  private readonly tabId = crypto.randomUUID();
  private readonly channel = new BroadcastChannel(LEADER_CHANNEL);
  private readonly pending = new Map<number, PendingCall>();
  private readonly leaderReady: Promise<void>;
  private leaderReadyResolve: (() => void) | null = null;
  private leaderReadyReject: ((error: Error) => void) | null = null;
  private leaderReadySettled = false;
  private pollTimer = 0;
  private releaseHold: (() => void) | null = null;
  private nextId = 1;
  private tail: Promise<void> = Promise.resolve();

  private constructor() {
    super(BROWSER_LIBRARY_ORIGIN);
    this.leaderReady = new Promise((resolve, reject) => {
      this.leaderReadyResolve = resolve;
      this.leaderReadyReject = reject;
    });
    this.channel.onmessage = (event: MessageEvent<LeaderMessage>) => {
      void this.receiveLeader(event.data);
    };
    this.pollTimer = window.setInterval(
      () => this.channel.postMessage({ type: "who-is-leader" }),
      250,
    );
    this.channel.postMessage({ type: "who-is-leader" });
    window.addEventListener("pagehide", () => this.close(), { once: true });
    if (!navigator.locks?.request) {
      void this.becomeLeader().catch((error) => this.failLeaderReady(error));
      return;
    }
    void navigator.locks
      .request(LEADER_LOCK, { mode: "exclusive" }, async () => {
        const hold = new Promise<void>((resolve) => {
          this.releaseHold = resolve;
        });
        await this.becomeLeader();
        await hold;
      })
      .catch((error) => this.failLeaderReady(error));
  }

  /** Open the browser documentStore and wait for a leader's SQLite schema. */
  static async open(): Promise<DocumentStore> {
    const documentStore = new DocumentStore();
    await documentStore.leaderReady;
    return documentStore;
  }

  /** Mark one leader ready for followers that are already waiting. */
  private markLeaderReady(): void {
    if (this.leaderReadySettled) {
      return;
    }
    this.leaderReadySettled = true;
    if (this.pollTimer) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = 0;
    }
    this.leaderReadyResolve?.();
  }

  /** Fail the open barrier when this tab cannot become the leader. */
  private failLeaderReady(error: unknown): void {
    if (this.leaderReadySettled) {
      return;
    }
    this.leaderReadySettled = true;
    if (this.pollTimer) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = 0;
    }
    this.leaderReadyReject?.(error instanceof Error ? error : new Error(String(error)));
  }

  /** Start this tab's worker and publish it as the leader. */
  private async becomeLeader(): Promise<void> {
    if (this.leader) {
      return;
    }
    this.leader = true;
    this.startWorker();
    try {
      await this.workerReady;
      this.workerReadyDone = true;
      this.markLeaderReady();
      this.channel.postMessage({ type: "leader-ready", tabId: this.tabId });
    } catch (error) {
      this.failLeaderReady(error);
      throw error;
    }
  }

  /** Create the dedicated SQLite worker and its init barrier. */
  private startWorker(): void {
    this.workerReadyDone = false;
    this.workerReady = new Promise((resolve, reject) => {
      this.workerReadyResolve = resolve;
      this.workerReadyReject = reject;
    });
    this.worker = new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.receiveWorker(event.data);
    this.worker.onerror = (event) => {
      const error = new Error(event.message || "documentStore worker failed");
      this.workerReadyReject?.(error);
      this.fail(error);
    };
    this.worker.postMessage({ id: 0, method: "init", params: {} });
  }

  /** Route worker responses, including the one-shot init response. */
  private receiveWorker(response: WorkerResponse): void {
    if (response.id === 0) {
      if (response.ok) {
        this.workerReadyDone = true;
        this.workerReadyResolve?.();
      } else {
        this.workerReadyReject?.(browserError(response.error));
      }
      return;
    }
    this.receive(response);
  }

  /** Resolve one worker or leader response into the pending caller. */
  private receive(response: WorkerResponse): void {
    const entry = this.pending.get(response.id);
    if (!entry) {
      return;
    }
    this.pending.delete(response.id);
    if (response.ok) {
      entry.resolve(response);
    } else {
      entry.reject(browserError(response.error));
    }
  }

  /** Reject every in-flight call when the worker or leader fails. */
  private fail(error: Error): void {
    for (const entry of this.pending.values()) {
      entry.reject(error);
    }
    this.pending.clear();
  }

  /** Handle one leader-election or follower-RPC message. */
  private async receiveLeader(message: LeaderMessage): Promise<void> {
    if (!message || typeof message !== "object") {
      return;
    }
    if (message.type === "leader-ready") {
      this.markLeaderReady();
      return;
    }
    if (message.type === "who-is-leader") {
      if (this.leader && this.workerReadyDone) {
        this.channel.postMessage({ type: "leader-ready", tabId: this.tabId });
      }
      return;
    }
    if (message.type === "result") {
      this.receive(message.response);
      return;
    }
    if (message.type === "rpc" && this.leader && this.workerReadyDone) {
      try {
        const response = await this.call(message.method, message.params);
        this.channel.postMessage({ type: "result", response: { ...response, id: message.id } });
      } catch (error) {
        this.channel.postMessage({
          type: "result",
          response: {
            id: message.id,
            ok: false,
            error: {
              code:
                error instanceof LocalDocumentError ? error.code : "browser_documentStore_error",
              message: errorMessage(error),
            },
          },
        });
      }
    }
  }

  /** Send one request to this tab's worker without queueing. */
  private sendToWorker(method: string, params?: Record<string, unknown>): Promise<WorkerResponse> {
    if (!this.worker) {
      return Promise.reject(new Error("documentStore worker is not running"));
    }
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.worker?.postMessage({ id, method, params });
    });
  }

  /** Forward one request to the leader tab. */
  private sendToLeader(method: string, params?: Record<string, unknown>): Promise<WorkerResponse> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("the browser documentStore leader did not answer"));
      }, 15000);
      this.pending.set(id, {
        resolve: (response) => {
          window.clearTimeout(timer);
          resolve(response);
        },
        reject: (error) => {
          window.clearTimeout(timer);
          reject(error);
        },
      });
      this.channel.postMessage({ type: "rpc", id, method, params });
    });
  }

  /** Wait for a leader, then send through the worker or the leader channel. */
  private async request(method: string, params?: Record<string, unknown>): Promise<WorkerResponse> {
    await this.leaderReady;
    if (this.leader) {
      await this.workerReady;
      return this.sendToWorker(method, params);
    }
    return this.sendToLeader(method, params);
  }

  /** Serialize requests so one worker connection never runs two operations at once. */
  private call(method: string, params?: Record<string, unknown>): Promise<WorkerResponse> {
    const run = this.tail.then(() => this.request(method, params));
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Release the leader lock and stop this tab's worker. */
  private close(): void {
    this.releaseHold?.();
    this.releaseHold = null;
    this.channel.close();
    this.worker?.terminate();
    this.worker = null;
    this.fail(new Error("the browser documentStore closed"));
  }

  /** Read the result of one queued request. */
  private async result<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    const response = await this.call(method, params);
    return response.result as T;
  }

  /** Read one transferred byte result. */
  private async bytes(method: string, params?: Record<string, unknown>): Promise<Uint8Array> {
    const response = await this.call(method, params);
    if (!response.bytes) {
      throw new LocalDocumentError("browser documentStore returned no bytes", {
        code: "browser_documentStore_error",
        status: 500,
      });
    }
    return new Uint8Array(response.bytes);
  }

  /** Materialize the manifest's bytes as live blob URLs for the media layer. */
  private async cacheAssets(id: string, manifest: readonly DocumentAssetSummary[]): Promise<void> {
    await Promise.all(
      manifest.map(async (asset) => {
        if (cachedProjectAssetUrl(this.origin, id, asset.name)) {
          return;
        }
        try {
          const bytes = await this.asset(id, asset.name);
          cacheProjectAssetUrl(
            this.origin,
            id,
            asset.name,
            URL.createObjectURL(new Blob([bytes.slice().buffer])),
          );
        } catch {
          // One unreadable blob must not make the whole project unopenable; the
          // media layer reports the missing asset when it actually needs it.
        }
      }),
    );
  }

  /** A browser tab is its own backend instance; no sidecar owns a lease. */
  private instance(id: string, label: string, frontendPort?: number): BackendInstance {
    const now = new Date().toISOString();
    return {
      id,
      label,
      ...(frontendPort ? { frontendPort } : {}),
      pid: 0,
      startedAt: now,
      heartbeatAt: now,
    };
  }

  override health(_options: RequestOptions = {}): Promise<{ ok: boolean }> {
    return Promise.resolve({ ok: true });
  }

  override classifyDropped(
    _paths: readonly string[],
    _options: RequestOptions = {},
  ): Promise<{ items: DropClassification[] }> {
    return Promise.reject(
      new LocalDocumentError("Dropped local paths are unavailable in the browser documentStore", {
        code: "unsupported",
        status: 501,
      }),
    );
  }

  override instancesRegister(
    input: { id: string; label: string; pid?: number; frontendPort?: number },
    _options: RequestOptions = {},
  ): Promise<{ backendId: string; instance: BackendInstance }> {
    return Promise.resolve({
      backendId: "browser",
      instance: this.instance(input.id, input.label, input.frontendPort),
    });
  }

  override instancesList(_options: RequestOptions = {}): Promise<InstanceList> {
    return Promise.resolve({ backendId: "browser", instances: [], locks: [] });
  }

  override instancesHeartbeat(
    _id: string,
    _options: RequestOptions = {},
  ): Promise<{ ok: boolean }> {
    return Promise.resolve({ ok: true });
  }

  override instancesLeave(
    _id: string,
    _options: RequestOptions = {},
  ): Promise<{ remaining: number }> {
    return Promise.resolve({ remaining: 0 });
  }

  override instancesClear(
    _id: string,
    _options: RequestOptions = {},
  ): Promise<{ cleared: number }> {
    return Promise.resolve({ cleared: 0 });
  }

  override occupancyAcquire(
    input: OccupancyAcquireInput,
    _options: RequestOptions = {},
  ): Promise<{ backendId: string; owner: BackendInstance }> {
    return Promise.resolve({
      backendId: "browser",
      owner: this.instance(input.instanceId, input.label ?? "RPE Redux", input.frontendPort),
    });
  }

  override occupancyRelease(
    _input: { documentKey: string; instanceId: string },
    _options: RequestOptions = {},
  ): Promise<{ released: boolean }> {
    return Promise.resolve({ released: true });
  }

  override occupancyClearBackend(
    _documentKey: string,
    _options: RequestOptions = {},
  ): Promise<{ cleared: boolean }> {
    return Promise.resolve({ cleared: false });
  }

  override occupancyReconcile(
    input: { documentKey: string; instanceId: string },
    _options: RequestOptions = {},
  ): Promise<{ backendId: string; available: boolean; owner: BackendInstance }> {
    return Promise.resolve({
      backendId: "browser",
      available: true,
      owner: this.instance(input.instanceId, "RPE Redux"),
    });
  }

  /** The browser worker keeps whole charts in SQLite and has no frame endpoints. */
  override supportsChartStream(): boolean {
    return false;
  }

  override list(
    query: ListQuery = {},
    _options: RequestOptions = {},
  ): Promise<{ projects: DocumentSummary[]; total: number }> {
    return this.result("list", { query });
  }

  override get(id: string, _options: RequestOptions = {}): Promise<{ document: DocumentRecord }> {
    return this.result("get", { id });
  }

  override create(
    input: { name: string; group?: string; chart: unknown },
    _options: RequestOptions = {},
  ): Promise<{ document: DocumentSummary }> {
    return this.result("create", {
      name: input.name,
      group: input.group ?? "Default",
      chart: input.chart,
    });
  }

  override createRaw(
    input: { name: string; group?: string; chartJson: string },
    _options: RequestOptions = {},
  ): Promise<{ document: DocumentSummary }> {
    return this.result("create", {
      name: input.name,
      group: input.group ?? "Default",
      chartJson: input.chartJson,
    });
  }

  override update(
    id: string,
    patch: ProjectPatch,
    _options: RequestOptions = {},
  ): Promise<{ document: DocumentSummary }> {
    return this.result("update", { id, patch });
  }

  override async remove(id: string, _options: RequestOptions = {}): Promise<{ deleted: boolean }> {
    const result = await this.result<{ deleted: boolean }>("remove", { id });
    clearProjectAssetUrls(this.origin, id);
    return result;
  }

  override duplicate(
    id: string,
    name: string,
    _options: RequestOptions = {},
  ): Promise<{ document: DocumentSummary }> {
    return this.result("duplicate", { id, name });
  }

  override async assets(
    id: string,
    _options: RequestOptions = {},
  ): Promise<{ assets: DocumentAssetSummary[] }> {
    const result = await this.result<{ assets: DocumentAssetSummary[] }>("assets", { id });
    await this.cacheAssets(id, result.assets);
    return result;
  }

  override assetUrl(id: string, name: string): string {
    return cachedProjectAssetUrl(this.origin, id, name) ?? "";
  }

  override asset(id: string, name: string, _options: RequestOptions = {}): Promise<Uint8Array> {
    return this.bytes("asset", { id, name });
  }

  /** List installed packages of one kind from the shared browser database. */
  async appPackageList(kind: string): Promise<AppPackageSummary[]> {
    const result = await this.result<{ packages: AppPackageSummary[] }>("packageList", { kind });
    return result.packages;
  }

  /** Read one package and its file bytes. */
  async appPackageRead(kind: string, id: string): Promise<AppPackageRecord> {
    const result = await this.result<{ package: AppPackageRecord }>("packageRead", { kind, id });
    return result.package;
  }

  /** Replace one package and its complete file set. */
  async appPackageInstall(
    kind: string,
    id: string,
    name: string,
    fingerprint: string,
    files: ReadonlyArray<{ name: string; bytes: Uint8Array }>,
  ): Promise<void> {
    await this.result("packageInstall", { kind, id, name, fingerprint, files });
  }

  /** Delete one package and its file set; true when it existed. */
  async appPackageRemove(kind: string, id: string): Promise<boolean> {
    const result = await this.result<{ removed: boolean }>("packageRemove", { kind, id });
    return result.removed;
  }

  override stageAsset(
    id: string,
    name: string,
    bytes: Uint8Array,
    _options: RequestOptions = {},
  ): Promise<{ asset: DocumentAssetSummary; staged: boolean }> {
    return this.result("stageAsset", { id, name, bytes });
  }

  override commit(
    id: string,
    input: DocumentCommitInput,
    _options: RequestOptions = {},
  ): Promise<DocumentCommitResult> {
    return this.result("commit", { id, input });
  }

  override revisions(
    id: string,
    {
      limit,
      offset,
      snapshotToken,
    }: { limit?: number; offset?: number; snapshotToken?: string } = {},
    _options: RequestOptions = {},
  ): Promise<DocumentRevisionPage> {
    return this.result("revisions", { id, limit, offset, snapshotToken });
  }

  override createRevision(
    id: string,
    input: { chart: unknown; label: string },
    _options: RequestOptions = {},
  ): Promise<{ revision: DocumentRevisionSummary }> {
    return this.result("createRevision", { id, chart: input.chart, label: input.label });
  }

  override revision(
    id: string,
    _options: RequestOptions = {},
  ): Promise<{ revision: DocumentRevision }> {
    return this.result("revision", { id });
  }

  override removeRevision(
    id: string,
    _options: RequestOptions = {},
  ): Promise<{ deleted: boolean }> {
    return this.result("removeRevision", { id });
  }

  override snapshots(
    id: string,
    { limit }: { limit?: number } = {},
    _options: RequestOptions = {},
  ): Promise<DocumentSnapshotHistory> {
    return this.result("snapshots", { id, limit });
  }

  override createSnapshot(
    id: string,
    input: DocumentSnapshotInput,
    _options: RequestOptions = {},
  ): Promise<{ snapshot: DocumentSnapshotSummary }> {
    return this.result("createSnapshot", {
      id,
      chartJson: input.chartJson,
      parentId: input.parentId,
      reason: input.reason,
      label: input.label,
      advanceHead: input.advanceHead,
      retain: input.retain,
    });
  }

  override snapshot(
    id: string,
    _options: RequestOptions = {},
  ): Promise<{ snapshot: DocumentSnapshotRecord }> {
    return this.result("snapshot", { id });
  }

  override removeSnapshot(
    id: string,
    _options: RequestOptions = {},
  ): Promise<{ deleted: boolean }> {
    return this.result("removeSnapshot", { id });
  }

  override restoreSnapshot(
    id: string,
    _options: RequestOptions = {},
  ): Promise<{ snapshot: DocumentSnapshotSummary; document: DocumentSummary }> {
    return this.result("restoreSnapshot", { id });
  }

  override preferences(
    _options: RequestOptions = {},
  ): Promise<{ values: Record<string, unknown> }> {
    return this.result("preferences");
  }

  override savePreferences(
    values: Record<string, unknown>,
    _options: RequestOptions = {},
  ): Promise<{ values: Record<string, unknown> }> {
    return this.result("savePreferences", { values });
  }

  override checkpoint(_options: RequestOptions = {}): Promise<{ ok: boolean }> {
    return this.result("checkpoint");
  }
  override backupStatus(_options: RequestOptions = {}): Promise<DocumentBackupStatus> {
    return Promise.reject(backupUnavailableError());
  }
  override backupSnapshot(
    _reason = "manual",
    _options: RequestOptions = {},
  ): Promise<DocumentBackupSummary> {
    return Promise.reject(backupUnavailableError());
  }
  override backupHistory(
    { limit: _limit = 50 }: { limit?: number } = {},
    _options: RequestOptions = {},
  ): Promise<{ commits: DocumentBackupSummary[] }> {
    return Promise.reject(backupUnavailableError());
  }
  override backupRestore(
    _commitId = "",
    _options: RequestOptions = {},
  ): Promise<DocumentBackupSummary> {
    return Promise.reject(backupUnavailableError());
  }
  override backupVerify(
    _commitId = "",
    _options: RequestOptions = {},
  ): Promise<DocumentBackupVerifyReport> {
    return Promise.reject(backupUnavailableError());
  }
  override backupCompact(
    _keep = 0,
    _options: RequestOptions = {},
  ): Promise<DocumentBackupCompactReport> {
    return Promise.reject(backupUnavailableError());
  }

  /** Snapshot the whole documentStore as a standalone SQLite file. */
  exportDatabase(): Promise<Uint8Array> {
    return this.bytes("export");
  }

  /** Replace the documentStore with a previously downloaded SQLite file. */
  importDatabase(bytes: Uint8Array): Promise<{ ok: boolean }> {
    return this.result("import", { bytes });
  }

  /** Current browser quota and persistent-storage state. */
  async storageStatus(): Promise<{ persisted: boolean; usage: number; quota: number }> {
    const storage = navigator.storage;
    const persisted = storage?.persisted ? await storage.persisted() : false;
    const estimate = storage?.estimate ? await storage.estimate() : {};
    return { persisted, usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
  }

  /** Ask the browser for persistent storage; the browser decides the answer. */
  async requestPersistence(): Promise<boolean> {
    return navigator.storage?.persist ? navigator.storage.persist() : false;
  }
}

let opened: Promise<DocumentStore> | null = null;

/** Open the one browser documentStore for this page, or return the in-flight open. */
export function openDocumentStore(): Promise<DocumentStore> {
  opened ??= DocumentStore.open().catch((error: unknown) => {
    opened = null;
    throw error;
  });
  return opened;
}
