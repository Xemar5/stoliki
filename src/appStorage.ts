/**
 * Where projects, their snapshots and the designer's draft are kept: IndexedDB, which browsers let a site fill far
 * beyond localStorage's ~5 MB (a share of the disk). The rest (settings, view choices) stays in localStorage.
 *
 * The app reads its storage synchronously, so everything is read into memory once before it starts (openAppStorage),
 * reads come from memory, and writes go to memory at once and to IndexedDB right after, in the order they were made.
 * A write IndexedDB refuses (a full disk) is reported to onAppStorageFailure and tried again with the next write.
 *
 * Moving: what localStorage still holds under these keys (an older version's save, one written there since, or writes
 * the page couldn't finish) is the newer copy, so on start it replaces the stored one and leaves localStorage. A page
 * leaving (reload, navigation, closing) copies the writes IndexedDB hasn't confirmed into localStorage, synchronously,
 * so none is lost when it can't finish them (removals as REMOVED). Without IndexedDB (some private modes), everything
 * stays in localStorage as before.
 *
 * The state lives on globalThis, so a module reloaded while developing (hot updates) carries on with the open store.
 */

const DATABASE = 'tablecraft-storage', STORE = 'items';
/** Stands for a removal in localStorage, for a page that leaves before IndexedDB has removed the key. */
const REMOVED = '\u0000tablecraft:removed';

/** The keys kept in IndexedDB: the workspace, each project's history (snapshots and sessions) and the designer draft. */
export const isLargeKey = (key: string) => key === 'tablecraft.workspace.v1' || key.startsWith('tablecraft.history.') || key === 'tablecraft.design-draft.v1';

interface State {
  /** Every value, as the app last wrote it. */
  latest: Map<string, string>;
  /** Every value as IndexedDB holds it (what survives a reload). */
  saved: Map<string, string>;
  /** Writes waiting for IndexedDB: the value, or null to remove the key. */
  pending: Map<string, string | null>;
  /** The writes IndexedDB is busy with. */
  inFlight: Map<string, string | null>;
  database?: IDBDatabase;
  writing?: Promise<void>;
  failureListeners: Set<(error: unknown) => void>;
  flushedListeners: (() => void)[];
  /** The keys copied into localStorage while leaving. */
  kept: Set<string>;
  /** Whether the page is leaving: writes made now (other pagehide handlers' last saves) also go to localStorage at once. */
  leaving: boolean;
  listening: boolean;
}
const shared = globalThis as { __tablecraftAppStorage?: State };
const state: State = shared.__tablecraftAppStorage ??= {
  latest: new Map(), saved: new Map(), pending: new Map(), inFlight: new Map(),
  failureListeners: new Set(), flushedListeners: [], kept: new Set(), leaving: false, listening: false,
};

const result = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const completed = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onerror = () => reject(transaction.error);
  transaction.onabort = () => reject(transaction.error ?? new DOMException('The write was aborted.', 'AbortError'));
});
const localKeys = () => {
  const keys: string[] = [];
  for (let index = 0; index < localStorage.length; index++) { const key = localStorage.key(index); if (key !== null) keys.push(key); }
  return keys;
};

/**
 * Opens the store and reads it into memory, moving what localStorage holds under its keys. Call (and wait) before the
 * app first reads its storage. Resolves to where the data lives.
 */
export async function openAppStorage(): Promise<'indexeddb' | 'localstorage'> {
  if (state.database) return 'indexeddb';
  try {
    if (typeof indexedDB === 'undefined') return 'localstorage';
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => { opening.result.createObjectStore(STORE); };
    const db = await result(opening);
    const reading = db.transaction(STORE, 'readonly').objectStore(STORE);
    const [keys, values] = await Promise.all([result(reading.getAllKeys()), result(reading.getAll() as IDBRequest<string[]>)]);
    keys.forEach((key, index) => { state.latest.set(String(key), values[index]); state.saved.set(String(key), values[index]); });
    const moving = localKeys().filter(isLargeKey).map(key => [key, localStorage.getItem(key)!] as const);
    if (moving.length) {
      const write = db.transaction(STORE, 'readwrite');
      for (const [key, value] of moving) { if (value === REMOVED) write.objectStore(STORE).delete(key); else write.objectStore(STORE).put(value, key); }
      await completed(write);
      for (const [key, value] of moving) {
        if (value === REMOVED) { state.latest.delete(key); state.saved.delete(key); } else { state.latest.set(key, value); state.saved.set(key, value); }
        localStorage.removeItem(key);
      }
    }
    // Another tab upgrading the database closes this connection rather than blocking it.
    db.onversionchange = () => db.close();
    state.database = db;
    return 'indexeddb';
  } catch {
    return 'localstorage';
  }
}

/** Whether the store is IndexedDB (false: localStorage, when IndexedDB couldn't be opened). */
export const usesIndexedDb = () => !!state.database;

/** Keeps a key's latest value in localStorage for the next start; one too large for it is left to IndexedDB. */
function keepInLocalStorage(key: string) {
  try { localStorage.setItem(key, state.latest.get(key) ?? REMOVED); state.kept.add(key); } catch { /* left to IndexedDB */ }
}
if (typeof window !== 'undefined' && !state.listening) {
  state.listening = true;
  // Leaving: what IndexedDB hasn't confirmed goes to localStorage for the next start to finish (see the top).
  window.addEventListener('pagehide', () => {
    if (!state.database) return;
    state.leaving = true;
    for (const key of new Set([...state.inFlight.keys(), ...state.pending.keys()])) keepInLocalStorage(key);
  });
  // A page restored from the back-forward cache carries on: its copies leave localStorage (they would outdate the
  // writes that follow), and their values go to IndexedDB again in case it didn't finish them.
  window.addEventListener('pageshow', () => {
    state.leaving = false;
    for (const key of state.kept) { localStorage.removeItem(key); state.pending.set(key, state.latest.get(key) ?? null); }
    state.kept.clear();
    queueMicrotask(flush);
  });
}

function flush() {
  const db = state.database;
  if (state.writing || !db || !state.pending.size) return;
  const batch = new Map(state.pending);
  state.pending.clear();
  state.inFlight = batch;
  state.writing = (async () => {
    let refused = false;
    try {
      const transaction = db.transaction(STORE, 'readwrite'), store = transaction.objectStore(STORE);
      for (const [key, value] of batch) { if (value === null) store.delete(key); else store.put(value, key); }
      await completed(transaction);
      for (const [key, value] of batch) { if (value === null) state.saved.delete(key); else state.saved.set(key, value); }
    } catch (error) {
      // Try these again with the next write (newer values written meanwhile win), rather than looping now.
      refused = true;
      for (const [key, value] of batch) if (!state.pending.has(key)) state.pending.set(key, value);
      state.failureListeners.forEach(listener => listener(error));
    } finally {
      state.writing = undefined;
      state.inFlight = new Map();
      if (state.pending.size && !refused) flush();
      else { const waiting = state.flushedListeners; state.flushedListeners = []; waiting.forEach(resolve => resolve()); }
    }
  })();
}

/** The store, with localStorage's methods. Large keys go to IndexedDB (when open); others stay in localStorage. */
export const appStorage = {
  getItem(key: string): string | null {
    return state.database && isLargeKey(key) ? state.latest.get(key) ?? null : localStorage.getItem(key);
  },
  setItem(key: string, value: string) {
    if (!state.database || !isLargeKey(key)) { localStorage.setItem(key, value); return; }
    state.latest.set(key, value); state.pending.set(key, value);
    if (state.leaving) keepInLocalStorage(key);
    queueMicrotask(flush);
  },
  removeItem(key: string) {
    if (!state.database || !isLargeKey(key)) { localStorage.removeItem(key); return; }
    state.latest.delete(key); state.pending.set(key, null);
    if (state.leaving) keepInLocalStorage(key);
    queueMicrotask(flush);
  },
  /** Every key the app keeps, here and in localStorage. */
  keys(): string[] {
    return [...new Set([...(state.database ? state.latest.keys() : []), ...localKeys()])];
  },
};

/** Calls `listener` when IndexedDB refuses a write (with its error); returns a function that stops it. */
export function onAppStorageFailure(listener: (error: unknown) => void): () => void {
  state.failureListeners.add(listener);
  return () => { state.failureListeners.delete(listener); };
}

/** Resolves once every write made so far has reached IndexedDB (or failed). */
export function appStorageFlushed(): Promise<void> {
  if (!state.writing && !state.pending.size) return Promise.resolve();
  return new Promise(resolve => { state.flushedListeners.push(resolve); flush(); });
}

/** What IndexedDB holds for a key (what survives a reload); localStorage's value for the other keys. */
export function savedItem(key: string): string | null {
  return state.database && isLargeKey(key) ? state.saved.get(key) ?? null : localStorage.getItem(key);
}

declare global {
  /**
   * The app's storage, for browser tests (page.evaluate): `getItem` reads what the app last wrote (as localStorage did),
   * `saved` what IndexedDB holds, and `flushed` waits for the writes to get there.
   */
  var tablecraftStorage: { getItem: (key: string) => string | null; saved: (key: string) => string | null; flushed: () => Promise<void> } | undefined;
}
if (typeof window !== 'undefined') globalThis.tablecraftStorage = { getItem: key => appStorage.getItem(key), saved: savedItem, flushed: appStorageFlushed };
