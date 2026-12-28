/**
 * Discovery identity and persisted removal markers for packaged Extensions.
 *
 * The loader compares the raw manifest and i18n bytes the host rediscovered,
 * never a materialised manifest, so translations injected by the loader cannot
 * look like a content change. Removal markers keep an explicit removal of a
 * folder-backed package hidden across discovery polls without deleting files.
 */
import { PREFERENCE_SECTIONS, type PreferenceStore } from "../../core/state/preferences.ts";
import { isRecord } from "../../core/utils/guards.ts";

const REMOVED_KEY = "extension:removed";

/** Marker identity that hides any content for one package id. */
export const ANY_PACKAGE_CONTENT = "*";

/** One package the user removed from the loaded Extension list. */
export interface RemovedExtensionMark {
  readonly id: string;
  readonly identity: string;
  readonly removedAt: number;
}

/** Deterministic JSON text for one discovered package's raw content. */
export function packageContentIdentity(
  manifest: unknown,
  i18n: unknown,
  assetsDigest?: string,
): string {
  return assetsDigest === undefined
    ? stableText([manifest ?? null, i18n ?? null])
    : stableText([manifest ?? null, i18n ?? null, assetsDigest]);
}

/** Stable JSON with object keys sorted, so property order is not content. */
function stableText(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableText).join(",")}]`;
  }
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableText(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Content identities recorded when packages were registered.
 *
 * A missing entry means the loader cannot prove the bytes are unchanged, so the
 * package is re-read; that is the conservative answer for an unknown identity.
 */
export class ExtensionContentIndex {
  private readonly identities = new Map<string, string>();

  /** Record the bytes that were registered for one package. */
  remember(extensionId: string, identity: string): void {
    this.identities.set(extensionId, identity);
  }

  /** Drop one record after its package was unloaded or removed. */
  forget(extensionId: string): void {
    this.identities.delete(extensionId);
  }

  /** The identity recorded for one package, when it is still known. */
  identityOf(extensionId: string): string | undefined {
    return this.identities.get(extensionId);
  }

  /** Whether discovered bytes match the registered bytes; null when unknown. */
  matches(extensionId: string, identity: string): boolean | null {
    const known = this.identities.get(extensionId);
    return known === undefined ? null : known === identity;
  }

  /** Whether a discovered package must be re-registered. */
  needsReload(extensionId: string, identity: string, force = false): boolean {
    return force || this.matches(extensionId, identity) !== true;
  }

  /**
   * Decide one discovery pass for a package.
   *
   * A loaded package is re-read only when it is user-managed, refresh is
   * scanning existing records, and its bytes changed or a force was requested.
   * An absent package is skipped while its removal marker matches.
   */
  reconcile(
    extensionId: string,
    identity: string,
    state: {
      existing: boolean;
      userManaged: boolean;
      skipExisting: boolean;
      force?: boolean;
      removed?: boolean;
    },
  ): "skip" | "register" | "reload" {
    if (!state.existing) {
      return state.removed ? "skip" : "register";
    }
    if (!state.skipExisting) {
      return "skip";
    }
    if (state.force === true) {
      return "reload";
    }
    if (!state.userManaged) {
      return "skip";
    }
    return this.needsReload(extensionId, identity, false) ? "reload" : "skip";
  }
}

/** Current removal markers, keyed by package id. */
export function readExtensionRemovals(store: PreferenceStore): RemovedExtensionMark[] {
  const section = store.read<unknown>(PREFERENCE_SECTIONS.settings, null);
  const marks = isRecord(section) ? section[REMOVED_KEY] : undefined;
  if (!Array.isArray(marks)) {
    return [];
  }
  const byId = new Map<string, RemovedExtensionMark>();
  for (const mark of marks) {
    if (
      isRecord(mark) &&
      typeof mark.id === "string" &&
      typeof mark.identity === "string" &&
      typeof mark.removedAt === "number"
    ) {
      byId.set(mark.id, {
        id: mark.id,
        identity: mark.identity,
        removedAt: mark.removedAt,
      });
    }
  }
  return [...byId.values()];
}

/** Whether one package id was removed for exactly these bytes. */
export function isExtensionRemoved(
  store: PreferenceStore,
  extensionId: string,
  identity: string,
): boolean {
  const mark = readExtensionRemovals(store).find((entry) => entry.id === extensionId);
  return (
    mark !== undefined && (mark.identity === ANY_PACKAGE_CONTENT || mark.identity === identity)
  );
}

/** Persist one removal so later discovery passes keep the package hidden. */
export function markExtensionRemoved(
  store: PreferenceStore,
  extensionId: string,
  identity: string,
  at = Date.now(),
): void {
  const next = readExtensionRemovals(store).filter((mark) => mark.id !== extensionId);
  next.push({ id: extensionId, identity, removedAt: at });
  writeRemovals(store, next);
}

/** Drop one package's removal marker, for example when it is reinstalled. */
export function clearExtensionRemoved(store: PreferenceStore, extensionId: string): void {
  const marks = readExtensionRemovals(store);
  const next = marks.filter((mark) => mark.id !== extensionId);
  if (next.length !== marks.length) {
    writeRemovals(store, next);
  }
}

/**
 * Drop a marker that belongs to older bytes; changed content becomes visible
 * again without requiring the user to find and edit preferences.
 */
export function clearStaleExtensionRemoved(
  store: PreferenceStore,
  extensionId: string,
  identity: string,
): void {
  const mark = readExtensionRemovals(store).find((entry) => entry.id === extensionId);
  if (mark !== undefined && mark.identity !== ANY_PACKAGE_CONTENT && mark.identity !== identity) {
    clearExtensionRemoved(store, extensionId);
  }
}

/** Write the whole marker list while preserving the rest of the section. */
function writeRemovals(store: PreferenceStore, marks: readonly RemovedExtensionMark[]): void {
  const section = store.read<unknown>(PREFERENCE_SECTIONS.settings, null);
  const next = { ...(isRecord(section) ? section : {}) };
  if (marks.length === 0) {
    delete next[REMOVED_KEY];
  } else {
    next[REMOVED_KEY] = marks.map((mark) => ({ ...mark }));
  }
  store.write(PREFERENCE_SECTIONS.settings, next);
}

/** Pre-read decision for one desktop packaged Extension discovery pass. */
export type PortablePackageReadPlan =
  | { readonly kind: "skip" }
  | { readonly kind: "clear-removed-and-skip" }
  | { readonly kind: "unload-removed" }
  | { readonly kind: "read"; readonly action: "register" | "reload" };

/**
 * Decide whether a desktop packaged Extension can be skipped or unloaded before
 * reading its entry source and verifying built-in trust.
 *
 * Packages that may verify as shipped built-ins are never skipped or unloaded
 * from a persisted removal marker before trust verification runs.
 */
export function planPortablePackageRead(
  content: ExtensionContentIndex,
  store: PreferenceStore,
  input: {
    readonly id: string;
    readonly identity: string;
    readonly existing: { readonly source: string; readonly verifiedBuiltin: boolean } | undefined;
    readonly skipExisting: boolean;
    readonly force: boolean;
    readonly canVerifyBuiltin: boolean;
  },
): PortablePackageReadPlan {
  const { id, identity, existing, skipExisting, force, canVerifyBuiltin } = input;
  const removed = isExtensionRemoved(store, id, identity);
  const preAction = content.reconcile(id, identity, {
    existing: existing !== undefined,
    userManaged: existing?.source === "portable" || existing?.source === "installed",
    skipExisting,
    force,
    removed: false,
  });
  if (existing !== undefined && preAction === "skip") {
    if (existing.verifiedBuiltin) {
      return removed ? { kind: "clear-removed-and-skip" } : { kind: "skip" };
    }
    return removed ? { kind: "unload-removed" } : { kind: "skip" };
  }
  if (existing === undefined && !canVerifyBuiltin && removed) {
    return { kind: "skip" };
  }
  return { kind: "read", action: preAction === "reload" ? "reload" : "register" };
}

/** Post-trust decision for one desktop packaged Extension. */
export type PortablePackageTrustDecision =
  | { readonly kind: "reject-unverified-builtin" }
  | { readonly kind: "skip" }
  | { readonly kind: "unload-removed" }
  | { readonly kind: "register" }
  | { readonly kind: "reload" };

/**
 * Finalise removal-marker recovery and registration after built-in trust has
 * been checked against the package's entry bytes and assets.
 *
 * Verified built-ins always clear any stale removal marker and continue
 * registering, matching browser bundled discovery. Unverified packages reject
 * impersonated `builtin.` ids, honour active removal markers, and clear older
 * removal markers when registering changed bytes.
 */
export function resolvePortablePackageAfterTrust(
  store: PreferenceStore,
  input: {
    readonly id: string;
    readonly identity: string;
    readonly existing: boolean;
    readonly action: "register" | "reload";
    readonly verifiedBuiltin: boolean;
  },
): PortablePackageTrustDecision {
  const { id, identity, existing, action, verifiedBuiltin } = input;
  if (id.startsWith("builtin.") && !verifiedBuiltin) {
    return { kind: "reject-unverified-builtin" };
  }
  if (verifiedBuiltin) {
    clearExtensionRemoved(store, id);
    return { kind: action };
  }
  if (isExtensionRemoved(store, id, identity)) {
    return existing ? { kind: "unload-removed" } : { kind: "skip" };
  }
  clearStaleExtensionRemoved(store, id, identity);
  return { kind: action };
}

/** Coalesced async refresh queue that preserves forced package ids across concurrent passes. */
export interface RefreshQueue {
  /**
   * Run or join a refresh pass.
   *
   * Callers without `forceIds` join an active pass. Callers with `forceIds`
   * arriving during an active pass are batched into an immediate follow-up pass
   * and resolve only once the pass carrying their `forceIds` completes.
   */
  schedule(forceIds?: readonly string[]): Promise<void>;
}

/**
 * Serialize packaged-Extension refresh passes without dropping forced reloads
 * or resolving waiting callers before their queued follow-up pass finishes.
 */
export function createRefreshQueue(
  runPass: (forceIds: readonly string[]) => Promise<void>,
): RefreshQueue {
  let activePass: Promise<void> | null = null;
  let queuedPass: Promise<void> | null = null;
  let queuedSettlement: { resolve(): void; reject(error: unknown): void } | null = null;
  const queuedForceIds = new Set<string>();

  /** Start one pass and chain any queued forced ids synchronously when it finishes. */
  const launch = (batchForceIds: readonly string[]): Promise<void> => {
    const pass = Promise.resolve()
      .then(() => runPass(batchForceIds))
      .finally(() => {
        activePass = null;
        if (queuedPass === null) {
          return;
        }
        const nextForceIds = [...queuedForceIds];
        queuedForceIds.clear();
        const settle = queuedSettlement;
        queuedPass = null;
        queuedSettlement = null;
        const followUp = launch(nextForceIds);
        void followUp.then(
          () => settle?.resolve(),
          (error) => settle?.reject(error),
        );
      });
    activePass = pass;
    return pass;
  };

  return {
    schedule(forceIds: readonly string[] = []): Promise<void> {
      if (!activePass) {
        return launch([...new Set(forceIds)]);
      }
      if (forceIds.length === 0) {
        return activePass;
      }
      for (const id of forceIds) {
        queuedForceIds.add(id);
      }
      if (!queuedPass) {
        queuedPass = new Promise<void>((resolve, reject) => {
          queuedSettlement = { resolve, reject };
        });
      }
      return queuedPass;
    },
  };
}
