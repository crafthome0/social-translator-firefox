import { ext } from "./browser";

/**
 * Secrets (API keys, OAuth tokens) live in the extension origin's IndexedDB.
 * Content scripts share storage.local with the background and popup, but cannot
 * open this database, so secrets here stay out of a page renderer.
 *
 * Older builds kept these records in storage.local; the first read or write
 * moves them across and removes the local copy.
 */
const DB_NAME = "social-translator-secrets";
const STORE = "kv";

let dbPromise: Promise<IDBDatabase> | null = null;
let memory: Map<string, unknown> | null = null;

function hasIndexedDB(): boolean {
  return typeof globalThis.indexedDB !== "undefined";
}

function memoryStore(): Map<string, unknown> {
  memory ??= new Map();
  return memory;
}

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("secret store unavailable"));
    }).catch((error: unknown) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

async function rawGet(key: string): Promise<unknown> {
  if (!hasIndexedDB()) return memoryStore().get(key);
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function rawSet(key: string, value: unknown): Promise<void> {
  if (!hasIndexedDB()) {
    memoryStore().set(key, value);
    return;
  }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(STORE, "readwrite").objectStore(STORE).put(value, key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function rawDelete(key: string): Promise<void> {
  if (!hasIndexedDB()) {
    memoryStore().delete(key);
    return;
  }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(STORE, "readwrite").objectStore(STORE).delete(key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function readLegacyLocal(key: string): Promise<unknown> {
  try {
    return (await ext().storage.local.get(key))[key];
  } catch {
    return undefined;
  }
}

async function removeLegacyLocal(key: string): Promise<void> {
  try {
    await ext().storage.local.remove(key);
  } catch {
    // The legacy copy is only a migration source; a failed cleanup is harmless.
  }
}

export async function vaultGet(key: string): Promise<unknown> {
  const value = await rawGet(key);
  if (value !== undefined) return value;
  const legacy = await readLegacyLocal(key);
  if (legacy === undefined) return undefined;
  await rawSet(key, legacy);
  await removeLegacyLocal(key);
  return legacy;
}

export async function vaultSet(key: string, value: unknown): Promise<void> {
  await rawSet(key, value);
  await removeLegacyLocal(key);
}

export async function vaultDelete(key: string): Promise<void> {
  await rawDelete(key);
  await removeLegacyLocal(key);
}
