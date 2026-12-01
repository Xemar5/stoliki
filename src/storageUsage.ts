/**
 * How much of this browser's storage the app uses. Projects and their snapshots live in IndexedDB (src/appStorage.ts),
 * for which the browser estimates the site's usage and quota (navigator.storage.estimate). Where IndexedDB can't be
 * used they stay in localStorage, which browsers cap per site (about 5 MB, counted in characters) without saying where
 * the cap is, so it's measured once by probing: the largest value that still fits, added to what's stored. Sizes are
 * characters, shown as bytes (projects are almost all plain ASCII JSON).
 */
import type { Project } from './domain';
import type { History } from './projectHistory';
import { usesIndexedDb } from './appStorage';

/** What the site keeps and the most it may: from the browser's estimate with IndexedDB, from localStorage otherwise. */
export async function browserStorage(): Promise<{ used: number; quota?: number }> {
  if (usesIndexedDb() && typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    const estimate = await navigator.storage.estimate();
    return { used: estimate.usage ?? 0, quota: estimate.quota || undefined };
  }
  return { used: storageUsed(), quota: storageQuota() };
}

/** The characters every stored key and value take. */
export function storageUsed(storage: Pick<Storage, 'length' | 'key' | 'getItem'> = localStorage): number {
  let used = 0;
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key !== null) used += key.length + (storage.getItem(key)?.length ?? 0);
  }
  return used;
}

/** A project's stored size: its part of the workspace and its snapshots and sessions (each saved as JSON). */
export function projectStorageSize(project: Project, history?: History): { project: number; snapshots: number; total: number } {
  const own = JSON.stringify(project).length, snapshots = history ? JSON.stringify(history).length : 0;
  return { project: own, snapshots, total: own + snapshots };
}

const PROBE_KEY = 'tablecraft.storage-probe';
/** Probes stop growing here: a browser that takes this much has no cap worth showing. */
const PROBE_LIMIT = 64 * 1024 * 1024;
let measured: { quota?: number } | undefined;
/**
 * The most characters this site may keep in localStorage: what's stored plus the largest value that still fits beside
 * it, found by writing growing (then halving) values under a probe key that is always removed again. Measured once per
 * page load; undefined when the browser refuses every write (private modes) or takes more than PROBE_LIMIT.
 */
export function storageQuota(storage: Storage = localStorage): number | undefined {
  if (measured) return measured.quota;
  let fitted = 0, refused = 0;
  try {
    storage.removeItem(PROBE_KEY);
    const used = storageUsed(storage);
    const fits = (size: number) => {
      try { storage.setItem(PROBE_KEY, 'x'.repeat(Math.max(0, size - PROBE_KEY.length))); return true; } catch { return false; }
    };
    // Start from the usual 5 MB cap, double until a write fails, then narrow it down to a kilobyte.
    let size = Math.max(1024, 5 * 1024 * 1024 - used);
    while (size <= PROBE_LIMIT && fits(size)) { fitted = size; size *= 2; }
    refused = size;
    if (refused > PROBE_LIMIT) { measured = {}; return undefined; }
    while (refused - fitted > 1024) {
      const middle = Math.floor((fitted + refused) / 2);
      if (fits(middle)) fitted = middle; else refused = middle;
    }
    measured = fitted > 0 ? { quota: used + fitted } : {};
  } catch { measured = {}; } finally {
    try { storage.removeItem(PROBE_KEY); } catch { /* nothing was written */ }
  }
  return measured.quota;
}
/** Forgets the measured cap (tests). */
export function forgetStorageQuota() { measured = undefined; }

/** A size for people: bytes, kilobytes, megabytes or gigabytes (binary, as browsers count their caps). */
export function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  if (size < 1024 ** 3) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / 1024 ** 3).toFixed(1)} GB`;
}
