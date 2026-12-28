/** Persists reviewed Extension packages for the browser host. */
import type { MaterializedExtensionManifest } from "../../core/extensions/extensionContract.ts";

/** One package file retained by the browser host. */
export interface StoredWebExtensionFile {
  readonly path: string;
  readonly text?: string;
  readonly base64?: string;
  readonly bytes?: number;
}

/** The exact package payload needed to reload one browser Extension. */
export interface StoredWebExtensionPackage {
  readonly id: string;
  readonly source: string;
  readonly commit: string;
  readonly manifest: MaterializedExtensionManifest;
  readonly manifestText: string;
  readonly i18nPath: string | null;
  readonly i18nText: string | null;
  readonly entryPath: string | null;
  readonly entryText: string | null;
  readonly fingerprint: string;
  readonly files: readonly StoredWebExtensionFile[];
}

const DATABASE_NAME = "rpe-redux-extension-packages";
const DATABASE_VERSION = 1;
const PACKAGE_STORE = "packages";
const memoryPackages = new Map<string, StoredWebExtensionPackage>();

/** Whether this host exposes the browser persistence API. */
function canUseIndexedDb(): boolean {
  return typeof globalThis.indexedDB !== "undefined";
}

/** Open the one browser package database and create its object store once. */
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(PACKAGE_STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Unable to open Extension storage."));
  });
}

/** Read every persisted browser package in insertion order. */
export async function listWebExtensionPackages(): Promise<readonly StoredWebExtensionPackage[]> {
  if (!canUseIndexedDb()) {
    return [...memoryPackages.values()];
  }
  const database = await openDatabase();
  try {
    return await new Promise<readonly StoredWebExtensionPackage[]>((resolve, reject) => {
      const request = database
        .transaction(PACKAGE_STORE, "readonly")
        .objectStore(PACKAGE_STORE)
        .getAll();
      request.onsuccess = () => resolve(request.result as StoredWebExtensionPackage[]);
      request.onerror = () =>
        reject(request.error ?? new Error("Unable to list browser Extensions."));
    });
  } finally {
    database.close();
  }
}

/** Persist the exact reviewed package bytes under its manifest id. */
export async function putWebExtensionPackage(
  packageData: StoredWebExtensionPackage,
): Promise<void> {
  memoryPackages.set(packageData.id, packageData);
  if (!canUseIndexedDb()) {
    return;
  }
  const database = await openDatabase();
  try {
    try {
      await new Promise<void>((resolve, reject) => {
        const request = database
          .transaction(PACKAGE_STORE, "readwrite")
          .objectStore(PACKAGE_STORE)
          .put(packageData);
        request.onsuccess = () => resolve();
        request.onerror = () =>
          reject(request.error ?? new Error("Unable to persist the browser Extension."));
      });
    } catch (error) {
      memoryPackages.delete(packageData.id);
      throw error;
    }
  } finally {
    database.close();
  }
}

/** Remove one browser package after the runtime has released its resources. */
export async function deleteWebExtensionPackage(id: string): Promise<void> {
  memoryPackages.delete(id);
  if (!canUseIndexedDb()) {
    return;
  }
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const request = database
        .transaction(PACKAGE_STORE, "readwrite")
        .objectStore(PACKAGE_STORE)
        .delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () =>
        reject(request.error ?? new Error("Unable to remove the browser Extension."));
    });
  } finally {
    database.close();
  }
}
