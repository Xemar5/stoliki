import { describe, expect, it, vi } from 'vitest';
import { reloadForNewBuild, takeNewBuildNotice } from '../src/newBuild';

const memoryStorage = () => {
  const items = new Map<string, string>();
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value); } };
};

describe('a tab running an older build than the one deployed', () => {
  it('reloads when a lazily loaded file is missing, and says why once', () => {
    const storage = memoryStorage(), reload = vi.fn();
    expect(takeNewBuildNotice(storage)).toBe(false);
    expect(reloadForNewBuild(storage, reload, 1_000_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(takeNewBuildNotice(storage)).toBe(true);
    expect(takeNewBuildNotice(storage)).toBe(false);
  });

  it('reloads at most once a minute, so a file missing from the new build too shows its error', () => {
    const storage = memoryStorage(), reload = vi.fn();
    reloadForNewBuild(storage, reload, 1_000_000);
    expect(reloadForNewBuild(storage, reload, 1_000_000 + 59_000)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadForNewBuild(storage, reload, 1_000_000 + 61_000)).toBe(true);
    // A clock set back doesn't block reloading for good.
    expect(reloadForNewBuild(storage, reload, 500_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(3);
  });

  it("doesn't reload when it can't remember having reloaded", () => {
    const reload = vi.fn();
    const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(reloadForNewBuild(full, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(reloadForNewBuild({ getItem: () => '{not json', setItem: () => {} }, reload)).toBe(true);
  });
});
