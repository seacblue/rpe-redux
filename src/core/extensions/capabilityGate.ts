/* eslint-disable max-lines -- capability views, payload projection, and owner-scoped helpers share one gate. */
/**
 * Capability-checked view of the public Redux facade.
 *
 * The facade itself is the complete, frozen host contract. A sandboxed Extension
 * receives a second object assembled here: each handle is either the real
 * handle behind a granted capability or a getter that fails with the stable
 * `capabilityDenied` error. This boundary turns a manifest declaration into an
 * enforceable grant.
 */
import { ApiProtocolError } from "../contracts/result.ts";
import type { ProjectDocumentHandle } from "../api/project.ts";
import type { ReduxApi } from "../api/index.ts";
import type { PluginApi } from "../api/layers.ts";
import { subscribePlaybackForOwner } from "../api/playback.ts";
import type { PublicValueDefinition } from "../api/values.ts";
import { createSettingsApi } from "../api/settings.ts";
import { createHelpApi } from "../api/help.ts";
import { createExtendFieldsApi } from "../api/extendFields.ts";
import { createShaderApi } from "../api/shader.ts";
import { withPreviewRequestOwner } from "../edit/preview/api.ts";
import { withTransactionOwner } from "../edit/transaction/apply.ts";
import { editorDocumentId } from "../edit/state/publishedValues.ts";
import { values as valueRegistry } from "../state/values.ts";
import {
  HOST_TOOLBAR_CONTROL_IDS,
  toolbar as toolbarRegistry,
} from "../shell/registries/toolbar.ts";
import type { ContextMenuTarget } from "../shell/registries/toolbar.ts";
import { contextMenu as contextMenuRegistry } from "../shell/registries/contextMenu.ts";
import type { ContextMenuItem } from "../shell/registries/contextMenu.ts";
import { getSidebarEntryOwner, registerSidebarItem } from "../shell/registries/sidebar.ts";
import { registerLayoutPreset } from "../shell/layoutPresets.ts";
import type { ValueDefinition, ValueHandle } from "../state/values.ts";
import {
  ExtensionCapabilityError,
  extensionActionId,
  requireExtensionCapability,
  type ExtensionCapability,
} from "./capabilities.ts";
import { gatedSelection } from "./selectionGate.ts";
import { recordExtensionCapability, registerExtensionCapabilities } from "./extensionApi.ts";

type Granted = ReadonlySet<ExtensionCapability>;

/** Delegate to the shared capability check and count the outcome. */
function require(
  granted: Granted,
  capability: ExtensionCapability,
  action: string,
  owner?: string,
): void {
  try {
    requireExtensionCapability(granted, capability, action);
  } catch (error) {
    if (owner !== undefined) {
      recordExtensionCapability(owner, capability, "denied");
    }
    throw error;
  }
  if (owner !== undefined) {
    recordExtensionCapability(owner, capability, "used");
  }
}

/** Throw a host-patch denial when the handle has no capability of its own. */
function denied(capability: ExtensionCapability | null, action: string, owner?: string): never {
  if (capability === null) {
    throw new ExtensionCapabilityError("host.patch", action);
  }
  if (owner !== undefined) {
    recordExtensionCapability(owner, capability, "denied");
  }
  throw new ExtensionCapabilityError(capability, action);
}

/** Wrap one handle method so it checks `capability` before delegating. */
function wrapMethod<T extends (...args: never[]) => unknown>(
  granted: Granted,
  capability: ExtensionCapability,
  action: string,
  method: T,
  owner?: string,
): T {
  return ((...args: Parameters<T>) => {
    require(granted, capability, action, owner);
    return method(...args);
  }) as T;
}

/**
 * Keep temporal queries independently grantable while grouping geometric
 * picking and preview geometry under the preview capability.
 */
function hitTestView(api: ReduxApi, granted: Granted, owner?: string): ReduxApi["hitTest"] {
  const queryAt = owner
    ? (request: Parameters<ReduxApi["hitTest"]["queryAt"]>[0]) =>
        api.hitTest.queryAt({
          ...request,
          requestId: `${owner}:${request.requestId ?? "latest"}`,
        })
    : api.hitTest.queryAt;
  return {
    pick: wrapMethod(granted, "preview.read", "api.hitTest.pick", api.hitTest.pick, owner),
    queryAt: wrapMethod(granted, "hitTest.read", "api.hitTest.queryAt", queryAt, owner),
    geometry: wrapMethod(
      granted,
      "preview.read",
      "api.hitTest.geometry",
      api.hitTest.geometry,
      owner,
    ),
  };
}

/** Scope asynchronous chart-read supersession to the calling Extension owner. */
function chartView(api: ReduxApi, owner?: string): ReduxApi["chart"] {
  if (!owner) {
    return api.chart;
  }
  return {
    ...api.chart,
    read: (collection, options) =>
      api.chart.read(collection, {
        ...options,
        requestId: `${owner}:${options?.requestId ?? "latest"}`,
      }),
  };
}

/**
 * Project one context-menu target to the reader's declared capabilities.
 *
 * `beat`/`chartSeconds` (and a notes target's line) describe chart position and
 * require `chart.read`; `noteIds` and event `refs` describe the selection and
 * require `selection.read`. A package with neither still receives the surface
 * name so its action can run, but no selection or chart data crosses the gate.
 */
export function projectContextMenuTarget(
  target: ContextMenuTarget | undefined,
  granted: Granted,
): ContextMenuTarget | undefined {
  if (!target || typeof target !== "object") {
    return target;
  }
  const chart = granted.has("chart.read");
  const selection = granted.has("selection.read");
  if (chart && selection) {
    return target;
  }
  if (target.surface === "notes") {
    return {
      surface: "notes",
      ...(selection ? { noteIds: [...target.noteIds] } : {}),
      ...(chart
        ? { lineIndex: target.lineIndex, beat: target.beat, chartSeconds: target.chartSeconds }
        : {}),
    } as ContextMenuTarget;
  }
  if (target.surface === "events") {
    return {
      surface: "events",
      ...(selection ? { refs: [...target.refs] } : {}),
      ...(chart ? { beat: target.beat, chartSeconds: target.chartSeconds } : {}),
    } as ContextMenuTarget;
  }
  return {
    surface: "marker",
    ...(target.markerId === undefined ? {} : { markerId: target.markerId }),
    ...(chart ? { beat: target.beat } : {}),
  } as ContextMenuTarget;
}

/**
 * Project one host event payload to the subscriber's declared capabilities.
 *
 * Event names and lifecycle facts stay available to every `events` subscriber;
 * the document chart, chart position, selection references, and chart
 * fingerprints require `chart.read`/`selection.read`. Unknown future events get
 * their top-level `chart`/`selection` fields removed rather than forwarded.
 */
export function projectExtensionEventPayload(
  name: string,
  payload: unknown,
  granted: Granted,
): unknown {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return payload;
  }
  const chart = granted.has("chart.read");
  const selection = granted.has("selection.read");
  const record = payload as Record<string, unknown>;
  if (name.startsWith("document:")) {
    return { ...record, chart: chart ? record.chart : null };
  }
  if (name === "selection:after-paste") {
    const result =
      record.result && typeof record.result === "object" && !Array.isArray(record.result)
        ? (record.result as Record<string, unknown>)
        : {};
    return {
      ...(chart || selection ? { request: record.request } : {}),
      result: {
        changed: result.changed,
        count: result.count,
        ...(chart
          ? {
              beforeFingerprint: result.beforeFingerprint,
              afterFingerprint: result.afterFingerprint,
            }
          : {}),
        ...(selection ? { selection: result.selection } : {}),
      },
    };
  }
  if (name === "chart:changed") {
    return {
      label: record.label,
      reason: record.reason,
      ...(chart ? { chartFingerprint: record.chartFingerprint } : {}),
    };
  }
  if (name === "extension:callback-error") {
    return payload;
  }
  const projected = { ...record };
  if (!chart && "chart" in projected) {
    projected.chart = null;
  }
  if (!selection && "selection" in projected) {
    delete projected.selection;
  }
  return projected;
}

/** Wrap a package action runner so every invocation receives a projected target. */
function projectRunner(
  run: ((target?: ContextMenuTarget) => unknown) | undefined,
  granted: Granted,
): ((target?: ContextMenuTarget) => unknown) | undefined {
  if (typeof run !== "function") {
    return run;
  }
  return (target?: ContextMenuTarget) => run(projectContextMenuTarget(target, granted));
}

/** Selection handle whose every method keeps its own read or write check. */
export function selectionView(
  selection: ReduxApi["selection"],
  granted: Granted,
  owner?: string,
): ReduxApi["selection"] {
  const gated = gatedSelection(selection, granted);
  return {
    ...gated,
  } as ReduxApi["selection"];
}

/** Document handle split into read and write checks. */
function documentView(
  api: ReduxApi,
  granted: Granted,
  owner?: string,
  chart: ReduxApi["chart"] = chartView(api, owner),
): ReduxApi["document"] {
  const read = <T extends (...args: never[]) => unknown>(action: string, method: T): T =>
    wrapMethod(granted, "document.read", action, method, owner);
  /**
   * Drop a package-supplied export target.
   *
   * The shared document facade keeps the path for development, automation, and
   * the internal document API; only the package view loses it, so the host save
   * flow chooses between the document entry and its own native target.
   */
  const save = ((options: Parameters<typeof api.document.save>[0] = {}) => {
    const { path: _path, ...hostOptions } = options;
    return api.document.save(hostOptions);
  }) as typeof api.document.save;
  type DocumentResult = Awaited<ReturnType<ReduxApi["document"]["create"]>>;
  type DocumentValue = Extract<DocumentResult, { ok: true }>["value"];
  const handle = (source: DocumentValue) =>
    Object.freeze({
      state: read("document.handle.state", source.state),
      get chart() {
        require(granted, "chart.read", "document.handle.chart", owner);
        return chart;
      },
      transaction: transactionView(api, granted, owner),
    });
  const lifecycle = <T extends (...args: never[]) => Promise<DocumentResult>>(
    action: string,
    method: T,
  ) =>
    (async (...args: Parameters<T>) => {
      require(granted, "document.write", action, owner);
      const result = await method(...args);
      return result && typeof result === "object" && "ok" in result && result.ok
        ? { ...result, value: handle(result.value) }
        : result;
    }) as T;
  return {
    state: read("document.state", api.document.state),
    create: lifecycle("document.create", api.document.create),
    openPath: lifecycle("document.openPath", api.document.openPath),
    openBytes: lifecycle("document.openBytes", api.document.openBytes),
    save: lifecycle("document.save", save),
    close: lifecycle("document.close", api.document.close),
  } as ReduxApi["document"];
}

/** Host seams accepted by a gated facade. */
export interface GateExtensionApiOptions {
  /** The document id behind the open document; defaults to `editorDocumentId`. */
  readonly currentDocumentId?: () => string;
  /**
   * Owns one `theme.subscribe` registration.
   *
   * The runtime supplies this seam so the host can count the subscription
   * against the event budget and release it with the activation. Package code
   * receives no disposer.
   */
  readonly subscribeTheme?: (listener: () => void) => void;
  /** Report a package callback failure without breaking the host notification. */
  readonly reportFailure?: (error: unknown, action: string) => void;
}

/** Read the document id behind the open document, or an empty string. */
function currentDocumentId(api: ReduxApi, options: GateExtensionApiOptions): string {
  try {
    const id = options.currentDocumentId
      ? options.currentDocumentId()
      : valueRegistry.get<unknown>(editorDocumentId.id);
    return typeof id === "string" ? id.trim() : "";
  } catch {
    return "";
  }
}

/** Require a current document for one operation, failing closed when absent. */
function requireProject(
  api: ReduxApi,
  options: GateExtensionApiOptions,
  capability: ExtensionCapability,
  action: string,
): string {
  const id = currentDocumentId(api, options);
  if (!id) {
    throw new ExtensionCapabilityError(capability, action);
  }
  return id;
}

/** Require `id` to still be the project behind the open document. */
function requireCurrentProject(
  api: ReduxApi,
  options: GateExtensionApiOptions,
  id: string,
  capability: ExtensionCapability,
  action: string,
): void {
  if (requireProject(api, options, capability, action) !== id) {
    throw new ExtensionCapabilityError(capability, action);
  }
}

/** Bind one project through the root scope factory. */
function scopedProjectHandle(api: ReduxApi, id: string): ProjectDocumentHandle {
  return api.project.document(id);
}

/** One project-bound handle whose calls stay inside the granted capabilities. */
function projectDocumentView(
  api: ReduxApi,
  granted: Granted,
  options: GateExtensionApiOptions,
  id: string,
  owner?: string,
): ProjectDocumentHandle {
  const project = scopedProjectHandle(api, id);
  const check = (capability: ExtensionCapability, action: string): void => {
    require(granted, capability, action, owner);
    requireCurrentProject(api, options, id, capability, action);
  };
  const view: ProjectDocumentHandle = {
    id,
    get: (requestOptions) => {
      check("project.read", "project.get");
      return project.get(requestOptions);
    },
    update: (patch, requestOptions) => {
      check("project.write", "project.update");
      return project.update(patch, requestOptions);
    },
    remove: (requestOptions) => {
      check("project.write", "project.remove");
      return project.remove(requestOptions);
    },
    duplicate: (name, requestOptions) => {
      check("project.write", "project.duplicate");
      return project.duplicate(name, requestOptions);
    },
    assets: (requestOptions) => {
      check("project.read", "project.assets");
      return project.assets(requestOptions);
    },
    asset: (name, requestOptions) => {
      check("project.read", "project.asset");
      return project.asset(name, requestOptions);
    },
    addAsset: (name, bytes, requestOptions) => {
      check("assets.write", "assets.add");
      return project.addAsset(name, bytes, requestOptions);
    },
    removeAsset: (name, requestOptions) => {
      check("assets.write", "assets.remove");
      return project.removeAsset(name, requestOptions);
    },
    revisions: (query, requestOptions) => {
      check("project.read", "project.revisions");
      return project.revisions(query, requestOptions);
    },
    revisionsAll: (query, requestOptions) => {
      check("project.read", "project.revisionsAll");
      return project.revisionsAll(query, requestOptions);
    },
    createRevision: (input, requestOptions) => {
      check("project.write", "project.createRevision");
      return project.createRevision(input, requestOptions);
    },
    revision: (revisionId, requestOptions) => {
      check("project.read", "project.revision");
      return project.revision(revisionId, requestOptions);
    },
    removeRevision: (revisionId, requestOptions) => {
      check("project.write", "project.removeRevision");
      return project.removeRevision(revisionId, requestOptions);
    },
  };
  return Object.freeze(view);
}

/**
 * Transaction handle that stamps the owning Extension id on every request and
 * isolates preview ids to the owner that created them.
 */
function transactionView(api: ReduxApi, granted: Granted, owner?: string): ReduxApi["transaction"] {
  const ownedPreviews = new Set<string>();
  const tag = <T>(request: T): T => withTransactionOwner(request, owner);
  const read = Object.freeze({
    history: () => {
      require(granted, "chart.read", "transaction.read.history", owner);
      return api.transaction.read.history();
    },
  });
  const write = Object.freeze({
    preview: (request: Parameters<ReduxApi["transaction"]["write"]["preview"]>[0]) => {
      require(granted, "chart.write", "transaction.write.preview", owner);
      const result = api.transaction.write.preview(tag(request));
      if (owner !== undefined && result.ok && result.value.previewId) {
        ownedPreviews.add(result.value.previewId);
      }
      return result;
    },
    apply: (input: Parameters<ReduxApi["transaction"]["write"]["apply"]>[0]) => {
      require(granted, "chart.write", "transaction.write.apply", owner);
      if (owner !== undefined && "previewId" in input) {
        if (!ownedPreviews.delete(input.previewId)) {
          return api.transaction.write.apply({ previewId: "__extension_preview_not_owned__" });
        }
        return api.transaction.write.apply(input);
      }
      return api.transaction.write.apply(
        "request" in input ? { request: tag(input.request) } : input,
      );
    },
    cancel: (previewId: string) => {
      require(granted, "chart.write", "transaction.write.cancel", owner);
      if (owner !== undefined && !ownedPreviews.delete(previewId)) {
        return { ok: true as const, value: false };
      }
      return api.transaction.write.cancel(previewId);
    },
    undo: (options?: Parameters<ReduxApi["transaction"]["write"]["undo"]>[0]) => {
      require(granted, "chart.write", "transaction.write.undo", owner);
      const hasSelector =
        options?.entryId !== undefined ||
        options?.requestId !== undefined ||
        options?.clientId !== undefined;
      if (owner !== undefined && !hasSelector) {
        return api.transaction.write.undo({ entryId: 0 });
      }
      return api.transaction.write.undo(options);
    },
    redo: () => {
      require(granted, "chart.write", "transaction.write.redo", owner);
      return api.transaction.write.redo();
    },
  });
  return Object.freeze({ read, write });
}

/**
 * Preview handle excluding host-internal detached chart rendering and binding
 * the calling owner onto `frame` and `frameData` for `previewId` isolation.
 */
function previewView(api: ReduxApi, granted: Granted, owner?: string): ReduxApi["preview"] {
  const read = <T extends (...args: never[]) => unknown>(action: string, method: T): T =>
    wrapMethod(granted, "preview.read", action, method, owner);
  const frameMethod =
    owner === undefined
      ? api.preview.frame
      : (request: Parameters<ReduxApi["preview"]["frame"]>[0]) =>
          api.preview.frame(withPreviewRequestOwner(request, owner));
  const frameDataMethod =
    owner === undefined
      ? api.preview.frameData
      : (request: Parameters<ReduxApi["preview"]["frameData"]>[0]) =>
          api.preview.frameData(withPreviewRequestOwner(request, owner));
  return Object.freeze({
    snapshot: read("preview.snapshot", api.preview.snapshot),
    frame: read("preview.frame", frameMethod),
    frameData: read("preview.frameData", frameDataMethod),
    subscribe: read("preview.subscribe", api.preview.subscribe),
  }) as ReduxApi["preview"];
}

/** Project document handle limited to the project behind the open document. */
function projectView(
  api: ReduxApi,
  granted: Granted,
  options: GateExtensionApiOptions,
  owner?: string,
): ReduxApi["project"] {
  const read = <T extends (...args: never[]) => unknown>(action: string, method: T): T =>
    wrapMethod(granted, "project.read", action, method, owner);
  const write = <T extends (...args: never[]) => unknown>(action: string, method: T): T =>
    wrapMethod(granted, "project.write", action, method, owner);
  const project = (
    capability: ExtensionCapability,
    action: string,
    id: string,
  ): ProjectDocumentHandle => {
    requireCurrentProject(api, options, id, capability, action);
    return projectDocumentView(api, granted, options, id, owner);
  };
  const view: ReduxApi["project"] = {
    document: read("project.document", (id: string) =>
      project("project.read", "project.document", id),
    ),
    list: read("project.list", async (query, requestOptions) => {
      const id = requireProject(api, options, "project.read", "project.list");
      const result = await api.project.list(query, requestOptions);
      if (!result.ok) {
        return result;
      }
      const documents = result.value.documents.filter((entry) => entry.id === id);
      return { ok: true, value: { documents, total: documents.length } };
    }),
    create: write("project.create", api.project.create),
    createRaw: write("project.createRaw", api.project.createRaw),
  };
  return Object.freeze(view);
}

/** Toolbar entry kinds a package contribution may use. */
const TOOLBAR_ENTRY_KINDS: ReadonlySet<string> = new Set([
  "action",
  "control",
  "field",
  "divider",
  "spacer",
]);

/** Host-rendered toolbar controls a package may place. */
const HOST_TOOLBAR_CONTROLS: ReadonlySet<string> = new Set(HOST_TOOLBAR_CONTROL_IDS);

/**
 * Reject a malformed toolbar entry before it reaches the shared registry.
 *
 * The TypeScript union protects host code, not a package loaded at runtime. A
 * missing field value or an unknown control id otherwise fails inside the
 * toolbar renderer, so registration returns the stable `invalid_request` code
 * and leaves the registry unchanged.
 */
function validateToolbarEntry(entry: unknown): void {
  /** Throw one stable structural failure for this registration. */
  const reject = (message: string): never => {
    const error = new TypeError(`Invalid toolbar entry: ${message}`) as TypeError & {
      code: string;
    };
    error.code = "invalid_request";
    throw error;
  };
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    reject("registration must be an object");
  }
  const candidate = entry as {
    readonly id?: unknown;
    readonly kind?: unknown;
    readonly value?: unknown;
    readonly controlId?: unknown;
    readonly cells?: unknown;
  };
  if (typeof candidate.id !== "string" || !candidate.id.trim()) {
    reject("id must be a non-empty string");
  }
  if (typeof candidate.kind !== "string" || !TOOLBAR_ENTRY_KINDS.has(candidate.kind)) {
    reject(`unknown kind: ${String(candidate.kind)}`);
  }
  if (candidate.kind === "field") {
    if (typeof candidate.value !== "string" || !candidate.value.trim()) {
      reject("a field needs a non-empty value id");
    }
  }
  if (candidate.kind === "control") {
    if (
      typeof candidate.controlId !== "string" ||
      !HOST_TOOLBAR_CONTROLS.has(candidate.controlId)
    ) {
      reject(`unknown control: ${String(candidate.controlId)}`);
    }
  }
  if (
    candidate.cells !== undefined &&
    candidate.cells !== "auto" &&
    (typeof candidate.cells !== "number" ||
      !Number.isInteger(candidate.cells) ||
      candidate.cells < 1 ||
      candidate.cells > 32)
  ) {
    reject('cells must be "auto" or an integer from 1 to 32');
  }
}

/** Toolbar handle restricted to entries this owner registered. */
function toolbarView(
  api: ReduxApi,
  granted: Granted,
  owner: string | undefined,
): ReduxApi["toolbar"] {
  if (!owner) {
    return api.toolbar;
  }
  const owned = new Set<string>();
  return Object.freeze({
    ...api.toolbar,
    get: () => api.toolbar.get().filter((entry) => owned.has(entry.id)),
    entry: (id: string) => (owned.has(id) ? api.toolbar.entry(id) : undefined),
    register: (entry) => {
      validateToolbarEntry(entry);
      const id = entry.id.startsWith(`extension.${owner}.`)
        ? entry.id
        : extensionActionId(owner, entry.id);
      const scoped =
        entry.kind === "action"
          ? (() => {
              const { shortcutId: _shortcutId, shortcuts: _shortcuts, run, ...rest } = entry;
              return {
                ...rest,
                id,
                ...(run ? { run: projectRunner(run, granted) } : {}),
              };
            })()
          : { ...entry, id };
      const dispose = toolbarRegistry.register(scoped, owner);
      owned.add(id);
      return () => {
        owned.delete(id);
        dispose();
      };
    },
    unregister: (id: string) => {
      if (!owned.has(id)) {
        throw new ExtensionCapabilityError("ui.toolbar", `toolbar.unregister.${id}`);
      }
      owned.delete(id);
      return api.toolbar.unregister(id);
    },
  });
}

/** Right-click menu handle restricted to rows this owner registered. */
function contextMenuView(
  api: ReduxApi,
  granted: Granted,
  owner: string | undefined,
): ReduxApi["contextMenu"] {
  if (!owner) {
    return api.contextMenu;
  }
  const owned = new Set<string>();
  const localIds = new Map<string, string>();
  const resolveId = (id: string): string => localIds.get(id) ?? id;
  const forget = (id: string, qualified: string): void => {
    if (localIds.get(id) === qualified) {
      localIds.delete(id);
    }
    for (const [local, target] of localIds) {
      if (target === qualified) {
        localIds.delete(local);
      }
    }
  };
  const scope = (entry: ContextMenuItem): ContextMenuItem => {
    const id = entry.id.startsWith(`extension.${owner}.`)
      ? entry.id
      : extensionActionId(owner, entry.id);
    // A package may show a shortcut hint, but the live binding stays host-owned.
    const { shortcutId: _shortcutId, run, ...rest } = entry;
    return { ...rest, id, run: projectRunner(run, granted) as ContextMenuItem["run"] };
  };
  const track = (local: string, qualified: string): void => {
    if (local !== qualified) {
      localIds.set(local, qualified);
    }
  };
  return Object.freeze({
    ...api.contextMenu,
    get: () => api.contextMenu.get().filter((entry) => owned.has(entry.id)),
    entry: (id: string) => {
      const target = resolveId(id);
      return owned.has(target) ? api.contextMenu.entry(target) : undefined;
    },
    register: (entry) => {
      const scoped = scope(entry);
      const dispose = contextMenuRegistry.register(scoped, owner);
      owned.add(scoped.id);
      track(entry.id, scoped.id);
      return () => {
        owned.delete(scoped.id);
        forget(entry.id, scoped.id);
        dispose();
      };
    },
    update: (entry) => {
      const target = resolveId(entry.id);
      if (!owned.has(target)) {
        throw new ExtensionCapabilityError("ui.contextMenu", `contextMenu.update.${entry.id}`);
      }
      return api.contextMenu.update(scope({ ...entry, id: target }));
    },
    unregister: (id: string) => {
      const target = resolveId(id);
      if (!owned.has(target)) {
        throw new ExtensionCapabilityError("ui.contextMenu", `contextMenu.unregister.${id}`);
      }
      owned.delete(target);
      forget(id, target);
      return api.contextMenu.unregister(target);
    },
  });
}

/** Sidebar handle restricted to entries this owner registered. */
function sidebarView(api: ReduxApi, owner: string | undefined): ReduxApi["sidebar"] {
  if (!owner) {
    return api.sidebar;
  }
  const owned = new Set<string>();
  const localIds = new Map<string, string>();
  const resolveId = (id: string): string => localIds.get(id) ?? id;
  const forget = (id: string, qualified: string): void => {
    if (localIds.get(id) === qualified) {
      localIds.delete(id);
    }
    for (const [local, target] of localIds) {
      if (target === qualified) {
        localIds.delete(local);
      }
    }
  };
  const scopeId = (id: string): string =>
    id.startsWith(`extension.${owner}.`) ? id : extensionActionId(owner, id);
  /**
   * Resolve and authorize one navigation target.
   *
   * `owned` covers entries registered through this gated handle; the registry
   * owner also covers host UI registrations made through `redux.ui`, so a
   * package may open or close its own route without gaining another owner's id.
   */
  const assertOwned = (id: string, action: string): string => {
    const candidates = [resolveId(id)];
    if (!id.startsWith("extension.") && !id.startsWith("mod.")) {
      // Host UI registrations use `extension:<owner>:<local>` while the API
      // handle uses its own dot namespace; a bare local id may name either.
      candidates.push(`extension.${owner}.${id}`, `extension:${owner}:${id}`);
    }
    for (const target of candidates) {
      if (owned.has(target) || getSidebarEntryOwner(target) === owner) {
        recordExtensionCapability(owner, "ui.sidebar", "used");
        return target;
      }
    }
    recordExtensionCapability(owner, "ui.sidebar", "denied");
    throw new ExtensionCapabilityError("ui.sidebar", action);
  };
  const track = (
    entries: readonly { readonly local: string; readonly qualified: string }[],
    dispose: () => void,
  ) => {
    for (const { local, qualified } of entries) {
      owned.add(qualified);
      if (local !== qualified) {
        localIds.set(local, qualified);
      }
    }
    return () => {
      for (const { local, qualified } of entries) {
        owned.delete(qualified);
        forget(local, qualified);
      }
      dispose();
    };
  };
  return Object.freeze({
    ...api.sidebar,
    get: () => api.sidebar.get().filter((item) => owned.has(item.id)),
    entry: (id: string) => {
      const target = resolveId(id);
      return owned.has(target) ? api.sidebar.entry(target) : undefined;
    },
    unregister: (id: string) => {
      const target = resolveId(id);
      if (!owned.has(target)) {
        throw new ExtensionCapabilityError("ui.sidebar", `sidebar.unregister.${id}`);
      }
      owned.delete(target);
      forget(id, target);
      return api.sidebar.unregister(target);
    },
    open: (id: string) => api.sidebar.open(assertOwned(id, `sidebar.open.${id}`)),
    close: (id: string) => api.sidebar.close(assertOwned(id, `sidebar.close.${id}`)),
    register: (item) => {
      const qualified = scopeId(item.id);
      return track(
        [{ local: item.id, qualified }],
        registerSidebarItem({ ...item, id: qualified }, owner),
      );
    },
  });
}

/** Values handle that namespaces ids and blocks writes to host-owned values. */
function valuesView(
  api: ReduxApi,
  granted: Granted,
  owner: string | undefined,
  ownedShortcuts: ReadonlySet<string>,
): ReduxApi["values"] {
  if (!owner) {
    return api.values;
  }
  // Local ids stay convenient inside the package, but the registry only ever
  // sees an owner-qualified id. This prevents a package from defining
  // `editor.rate`, `shortcut:document.save`, or another host value id.
  const localIds = new Map<string, string>();
  /**
   * Resolve a package-local id against this owner's namespace.
   *
   * Values created through `define` are tracked in `localIds`. Settings rows are
   * declared by the settings owner instead, so a bare id that names a registered
   * `extension.<owner>.<id>` value resolves there as well. Anything else keeps
   * the original id, which leaves host reads available and makes the write
   * guard reject host and sibling values.
   */
  const resolveId = (id: string): string => {
    const defined = localIds.get(id);
    if (defined !== undefined) {
      return defined;
    }
    if (id.startsWith("extension.") || id.startsWith("mod.") || id.startsWith("shortcut:")) {
      return id;
    }
    const qualified = `extension.${owner}.${id}`;
    return valueRegistry.has(qualified) && valueRegistry.ownerOf(qualified) === owner
      ? qualified
      : id;
  };
  const guardWrite = (id: string): void => {
    const target = resolveId(id);
    const ownValue = valueRegistry.ownerOf(target) === owner;
    const shortcutId = target.startsWith("shortcut:") ? target.slice("shortcut:".length) : null;
    const ownShortcut =
      shortcutId !== null &&
      granted.has("shortcuts") &&
      (ownedShortcuts.has(shortcutId) || shortcutId.startsWith(`extension.${owner}.`));
    if (!ownValue && !ownShortcut) {
      recordExtensionCapability(owner, "values", "denied");
      throw new ExtensionCapabilityError("values", `values.${id}`);
    }
    recordExtensionCapability(owner, "values", "used");
  };
  const handle = <T>(source: ValueHandle<T>): ValueHandle<T> =>
    Object.freeze({
      ...source,
      set: (value: T) => {
        guardWrite(source.id);
        source.set(value);
      },
      update: (partial: Partial<T>) => {
        guardWrite(source.id);
        source.update(partial);
      },
    });
  return Object.freeze({
    define: <T>(definition: PublicValueDefinition<T>): ValueHandle<T> => {
      const id = definition.id.startsWith(`extension.${owner}.`)
        ? definition.id
        : extensionActionId(owner, definition.id);
      if (localIds.has(definition.id)) {
        throw new ApiProtocolError(
          "conflict",
          `Value id is already defined by this Extension: ${definition.id}`,
        );
      }
      // A package definition always lands in the values section. Persistence
      // section selection, a custom storage key, and legacy-key adoption stay
      // host-internal so a package cannot read, migrate, or delete a host
      // preference entry.
      const requested = definition as ValueDefinition<T>;
      const {
        storageKey: _storageKey,
        legacyStorageKey: _legacyStorageKey,
        persist: _persist,
        ...rest
      } = requested;
      const defined = valueRegistry.define({ ...rest, id, persist: true }, owner);
      localIds.set(definition.id, id);
      recordExtensionCapability(owner, "values", "used");
      // Keep every bridged write on the owner check, including a value this
      // package just declared.
      return handle(defined);
    },
    getHandle: <T>(id: string): ValueHandle<T> => handle(api.values.getHandle<T>(resolveId(id))),
  });
}

/** Shortcut handle that namespaces categories and tracks owned ids. */
function shortcutsView(
  api: ReduxApi,
  granted: Granted,
  owner: string | undefined,
  ownedShortcuts: Set<string>,
): ReduxApi["shortcuts"] {
  if (!owner) {
    return api.shortcuts;
  }
  const namespaced = (value: string): string =>
    value === `extension.${owner}` || value.startsWith(`extension.${owner}.`)
      ? value
      : extensionActionId(owner, value);
  return Object.freeze({
    ...api.shortcuts,
    registerCategory: (category) =>
      api.shortcuts.registerCategory({
        ...category,
        id: namespaced(category.id),
      }),
    registerShortcut: (definition) => {
      const id = namespaced(definition.id);
      const category = namespaced(definition.category);
      const dispose = api.shortcuts.registerShortcut({
        ...definition,
        id,
        category,
      });
      ownedShortcuts.add(id);
      return () => {
        ownedShortcuts.delete(id);
        dispose();
      };
    },
    trigger: (id: string, input?: unknown) => {
      if (!granted.has("shortcuts")) {
        recordExtensionCapability(owner, "shortcuts", "denied");
        throw new ExtensionCapabilityError("shortcuts", "shortcuts.trigger");
      }
      const raw = typeof id === "string" ? id.trim() : "";
      const target =
        raw === `extension.${owner}` || raw.startsWith(`extension.${owner}.`)
          ? raw
          : raw && !raw.startsWith("extension.") && !raw.startsWith("mod.")
            ? `extension.${owner}.${raw}`
            : raw;
      const isOwnerPrefixed =
        target === `extension.${owner}` || target.startsWith(`extension.${owner}.`);
      if (!isOwnerPrefixed || !ownedShortcuts.has(target)) {
        recordExtensionCapability(owner, "shortcuts", "denied");
        throw new ExtensionCapabilityError("shortcuts", `shortcuts.trigger.${id}`);
      }
      recordExtensionCapability(owner, "shortcuts", "used");
      return api.shortcuts.trigger(target, input);
    },
  });
}

/** Playback handle split into read and control checks. */
function playbackView(api: ReduxApi, granted: Granted, owner?: string): ReduxApi["playback"] {
  const read = <T extends (...args: never[]) => unknown>(action: string, method: T): T =>
    wrapMethod(granted, "playback.read", action, method, owner);
  const control = <T extends (...args: never[]) => unknown>(action: string, method: T): T =>
    wrapMethod(granted, "playback.control", action, method, owner);
  return {
    state: read("playback.state", api.playback.state),
    subscribe: (listener, options) => {
      require(granted, "playback.read", "playback.subscribe", owner);
      return subscribePlaybackForOwner(owner ?? "host", listener, options);
    },
    play: control("playback.play", api.playback.play),
    pause: control("playback.pause", api.playback.pause),
    setRate: control("playback.setRate", api.playback.setRate),
  } as ReduxApi["playback"];
}

/**
 * Design-token handle with a package-owned subscription lifetime.
 *
 * `tokens` reads the live host snapshot. `subscribe` wraps the package callback
 * so a thrown listener is charged to the package without aborting the host's
 * theme notification; the runtime tracks the returned host disposer and the
 * gate returns no cancellation hook to package code.
 */
function themeView(
  api: ReduxApi,
  granted: Granted,
  owner: string | undefined,
  options: GateExtensionApiOptions,
): ReduxApi["theme"] {
  const ownedThemes = new Map<string, string>();
  return Object.freeze({
    tokens: () => {
      require(granted, "styles", "theme.tokens", owner);
      return api.theme.tokens();
    },
    subscribe: (listener: () => void) => {
      require(granted, "styles", "theme.subscribe", owner);
      if (typeof listener !== "function") {
        throw new TypeError("Theme subscription requires a callback");
      }
      const wrapped = () => {
        try {
          listener();
        } catch (error) {
          options.reportFailure?.(error, "theme.subscribe");
        }
      };
      if (options.subscribeTheme) {
        options.subscribeTheme(wrapped);
        return;
      }
      api.theme.subscribe(wrapped);
    },
    register: (definition: unknown) => {
      require(granted, "ui.theme", "theme.register", owner);
      if (owner === undefined) {
        return api.theme.register(definition);
      }
      const raw =
        definition !== null && typeof definition === "object"
          ? (definition as Record<string, unknown>)
          : null;
      const localId = typeof raw?.id === "string" ? raw.id.trim() : "";
      if (!raw || !localId) {
        throw new ApiProtocolError("invalid_request", "Theme contribution id is required");
      }
      const id = extensionActionId(owner, localId);
      if (id.length > 64) {
        throw new ApiProtocolError("invalid_request", "Theme contribution id is too long");
      }
      const dispose = api.theme.register({ ...raw, id });
      ownedThemes.set(localId, id);
      return () => {
        if (ownedThemes.get(localId) === id) {
          ownedThemes.delete(localId);
        }
        dispose();
      };
    },
    apply: (id: string) => {
      require(granted, "ui.theme", "theme.apply", owner);
      return api.theme.apply(ownedThemes.get(id) ?? id);
    },
    list: () => {
      require(granted, "ui.theme", "theme.list", owner);
      return api.theme.list();
    },
    layout: Object.freeze({
      anchors: () => {
        require(granted, "styles", "theme.layout.anchors", owner);
        return api.theme.layout.anchors();
      },
    }),
  }) as ReduxApi["theme"];
}

/**
 * Layout handle restricted to this owner's preset ids.
 *
 * Registering qualifies a local id with the package namespace, so a package
 * cannot replace a host preset or a sibling's. Applying accepts either its own
 * local id or any full registered id; the shell still owns the bounds and the
 * resolution of entry ids.
 */
function layoutView(
  api: ReduxApi,
  granted: Granted,
  owner: string | undefined,
): ReduxApi["layout"] {
  if (!owner) {
    return api.layout;
  }
  const localIds = new Map<string, string>();
  const qualify = (id: string): string =>
    id.startsWith(`extension.${owner}.`) ? id : extensionActionId(owner, id);
  const register: ReduxApi["layout"]["register"] = (definition) => {
    require(granted, "ui.layout", "layout.register", owner);
    const localId = (definition as { readonly id?: unknown } | null | undefined)?.id;
    if (typeof localId !== "string" || !localId.trim()) {
      throw new ApiProtocolError("invalid_request", "Layout preset id is required");
    }
    const local = localId.trim();
    const id = qualify(local);
    const dispose = registerLayoutPreset({ ...definition, id }, owner);
    if (local !== id) {
      localIds.set(local, id);
    }
    return () => {
      if (localIds.get(local) === id) {
        localIds.delete(local);
      }
      dispose();
    };
  };
  return Object.freeze({
    anchors: () => {
      require(granted, "ui.layout", "layout.anchors", owner);
      return api.layout.anchors();
    },
    presets: () => {
      require(granted, "ui.layout", "layout.presets", owner);
      return api.layout.presets();
    },
    register,
    apply: (id: string) => {
      require(granted, "ui.layout", "layout.apply", owner);
      return api.layout.apply(localIds.get(id) ?? id);
    },
    active: () => {
      require(granted, "ui.layout", "layout.active", owner);
      return api.layout.active();
    },
  }) as ReduxApi["layout"];
}

/**
 * Assemble the facade a package may use.
 *
 * Every known handle has a getter even when it is denied, so a package always
 * sees the capability error at the point of access. The `version` getter is
 * always available.
 */
export function gateExtensionApi(
  api: ReduxApi,
  granted: Granted,
  owner?: string,
  options: GateExtensionApiOptions = {},
): PluginApi {
  if (owner !== undefined) {
    registerExtensionCapabilities(owner, granted);
  }
  const gated = Object.create(null) as Record<string, unknown>;
  Object.defineProperty(gated, "version", {
    enumerable: true,
    get: () => api.version,
  });
  Object.defineProperty(gated, "capabilities", {
    enumerable: true,
    value: () => {
      require(granted, "document.read", "api.capabilities", owner);
      return Object.freeze([...granted]);
    },
  });

  const allow = (
    key: string,
    capability: ExtensionCapability | readonly ExtensionCapability[],
    value: unknown,
  ): void => {
    Object.defineProperty(gated, key, {
      enumerable: true,
      get: () => {
        if (typeof capability !== "string") {
          if (!capability.some((name) => granted.has(name))) {
            require(granted, capability[0], `api.${key}`, owner);
          }
        } else {
          require(granted, capability, `api.${key}`, owner);
        }
        return value;
      },
    });
  };
  const denyHandle = (key: string, capability: ExtensionCapability | null): void => {
    Object.defineProperty(gated, key, {
      enumerable: true,
      get: () => denied(capability, `api.${key}`, owner),
    });
  };

  const chart = chartView(api, owner);
  allow("chart", "chart.read", chart);
  allow("beats", "chart.read", api.beats);
  allow("schema", "chart.read", api.schema);
  allow("transaction", "chart.read", transactionView(api, granted, owner));
  if (granted.has("selection.read")) {
    allow("selection", "selection.read", selectionView(api.selection, granted, owner));
  } else {
    denyHandle("selection", "selection.read");
  }
  if (granted.has("document.read")) {
    allow("document", "document.read", documentView(api, granted, owner, chart));
  } else {
    denyHandle("document", "document.read");
  }
  if (granted.has("project.read")) {
    allow("project", "project.read", projectView(api, granted, options, owner));
  } else {
    denyHandle("project", "project.read");
  }
  if (granted.has("playback.read")) {
    allow("playback", "playback.read", playbackView(api, granted, owner));
  } else {
    denyHandle("playback", "playback.read");
  }
  const ownedShortcuts = new Set<string>();
  allow("toolbar", "ui.toolbar", toolbarView(api, granted, owner));
  allow("sidebar", "ui.sidebar", sidebarView(api, owner));
  allow("contextMenu", "ui.contextMenu", contextMenuView(api, granted, owner));
  allow("settings", "settings", owner ? createSettingsApi(owner) : api.settings);
  allow("values", "values", valuesView(api, granted, owner, ownedShortcuts));
  allow("shortcuts", "shortcuts", shortcutsView(api, granted, owner, ownedShortcuts));
  allow("diagnostics", "diagnostics", api.diagnostics);
  allow("hitTest", ["hitTest.read", "preview.read"], hitTestView(api, granted, owner));
  allow("preview", "preview.read", previewView(api, granted, owner));
  allow("shader", "preview.shader", owner ? createShaderApi(owner) : api.shader);
  allow("theme", ["styles", "ui.theme"], themeView(api, granted, owner, options));
  allow("layout", "ui.layout", layoutView(api, granted, owner));
  allow("help", "ui.guide", owner ? createHelpApi(owner) : api.help);
  allow(
    "extendFields",
    "chart.extend-fields",
    owner ? createExtendFieldsApi(owner) : api.extendFields,
  );
  // Workspace drawer navigation and Extension management stay host-only: they
  // are omitted from the package facade rather than exposed as denied getters.

  return Object.freeze(gated) as unknown as PluginApi;
}
