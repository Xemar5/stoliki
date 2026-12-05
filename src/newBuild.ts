/**
 * A tab opened before a deploy keeps running the build it loaded, while GitHub Pages serves only the newest build: the old
 * build's lazily loaded files (multiplayer, the script editor, PDF import, ...) are gone, and opening one of those parts
 * fails with "Failed to fetch dynamically imported module". Vite reports that as a `vite:preloadError` event, and the page
 * then reloads into the new build and says why once it's back (live rooms rejoin and the workspace is in browser storage).
 * It reloads at most once a minute, so a file missing for another reason (a deploy still under way, a cached page) shows
 * its error instead of reloading over and over.
 */
const RELOADED_KEY = 'stoliki.reloaded-for-update';
const RELOAD_INTERVAL = 60_000;
type Reloaded = { at: number; told: boolean };
type SessionStore = Pick<Storage, 'getItem' | 'setItem'>;

function lastReload(storage: SessionStore): Reloaded | undefined {
  try {
    const saved = JSON.parse(storage.getItem(RELOADED_KEY) ?? 'null') as Partial<Reloaded> | null;
    return saved && typeof saved.at === 'number' ? { at: saved.at, told: saved.told === true } : undefined;
  } catch { return undefined; }
}

/** After a lazily loaded file failed to load: reloads the page unless it did so in the last minute. True when it reloads. */
export function reloadForNewBuild(storage: SessionStore, reload: () => void, now = Date.now()): boolean {
  const last = lastReload(storage);
  if (last && now >= last.at && now - last.at < RELOAD_INTERVAL) return false;
  // Without the mark the next page couldn't tell it already reloaded, so it doesn't reload.
  try { storage.setItem(RELOADED_KEY, JSON.stringify({ at: now, told: false } satisfies Reloaded)); } catch { return false; }
  reload();
  return true;
}

/** True once after the page reloaded for a new build, to say so. */
export function takeNewBuildNotice(storage: SessionStore): boolean {
  const last = lastReload(storage);
  if (!last || last.told) return false;
  try { storage.setItem(RELOADED_KEY, JSON.stringify({ ...last, told: true } satisfies Reloaded)); } catch { /* it may be said again */ }
  return true;
}

export const NEW_BUILD_NOTICE = 'Stoliki was updated while this page was open, so it reloaded with the new version. Try that again.';
