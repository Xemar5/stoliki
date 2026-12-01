import { afterEach, describe, expect, it } from 'vitest';
import { emptyHistory } from '../src/projectHistory';
import { forgetStorageQuota, formatSize, projectStorageSize, storageQuota, storageUsed } from '../src/storageUsage';
import { starterTable } from './fixtures';

/** A localStorage stand-in that refuses writes beyond `cap` characters (keys and values), as browsers do. */
function cappedStorage(cap: number, seed: Record<string, string> = {}): Storage {
  const items = new Map(Object.entries(seed));
  const used = () => [...items].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  return {
    get length() { return items.size; },
    key: index => [...items.keys()][index] ?? null,
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => {
      const next = used() - (items.has(key) ? key.length + items.get(key)!.length : 0) + key.length + value.length;
      if (next > cap) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      items.set(key, value);
    },
    removeItem: key => { items.delete(key); },
    clear: () => items.clear(),
  };
}

describe('storage usage', () => {
  afterEach(forgetStorageQuota);

  it('add up every key and value, and a project\'s part of the workspace and its snapshots', () => {
    expect(storageUsed(cappedStorage(1000, { ab: 'cde', f: '' }))).toBe(6);
    const project = starterTable(), history = emptyHistory();
    expect(projectStorageSize(project, history)).toEqual({ project: JSON.stringify(project).length, snapshots: JSON.stringify(history).length,
      total: JSON.stringify(project).length + JSON.stringify(history).length });
    expect(projectStorageSize(project).snapshots).toBe(0);
  });

  it('find the browser\'s cap by probing, within a kilobyte, and leave nothing behind', () => {
    const storage = cappedStorage(5_242_880, { 'tablecraft.workspace.v1': 'x'.repeat(1_000_000) });
    const quota = storageQuota(storage)!;
    expect(quota).toBeGreaterThan(5_242_880 - 1024);
    expect(quota).toBeLessThanOrEqual(5_242_880);
    expect(storage.getItem('tablecraft.storage-probe')).toBeNull();
    expect(storageUsed(storage)).toBe('tablecraft.workspace.v1'.length + 1_000_000);
    // A browser that refuses every write (or keeps no cap worth showing) has none.
    forgetStorageQuota();
    expect(storageQuota(cappedStorage(0))).toBeUndefined();
  });

  it('show sizes in bytes, kilobytes or megabytes', () => {
    expect([formatSize(512), formatSize(2048), formatSize(5 * 1024 * 1024)]).toEqual(['512 B', '2 KB', '5.0 MB']);
  });
});
