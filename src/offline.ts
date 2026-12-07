/**
 * Offline start: production builds register the service worker (src/serviceWorker.ts, written into the build as sw.js
 * by src/offlineApp.ts), which keeps the whole app so it starts and runs with no network, installed or not. Nothing at
 * start reaches SpaceTimeDB: the workspace is local, and the multiplayer code loads only to host or join.
 */
import { useSyncExternalStore } from 'react';

type Workers = Pick<ServiceWorkerContainer, 'register'>;

/** Registers the app's service worker once the page has loaded (so it doesn't compete with the first render). */
export function registerOfflineApp({ workers = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker as Workers | undefined,
  base = import.meta.env.BASE_URL, target = typeof window === 'undefined' ? undefined : window as Pick<Window, 'addEventListener'> & { document: Pick<Document, 'readyState'> } } = {}) {
  if (!workers || !target) return;
  const register = () => { workers.register(`${base}sw.js`, { scope: base }).catch(() => { /* no offline start: the app still works online */ }); };
  if (target.document.readyState === 'complete') register();
  else target.addEventListener('load', register, { once: true });
}

const subscribe = (change: () => void) => {
  window.addEventListener('online', change);
  window.addEventListener('offline', change);
  return () => { window.removeEventListener('online', change); window.removeEventListener('offline', change); };
};
/** Whether the browser has a network (it can be wrong the other way: online without reaching the internet). */
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine !== false, () => true);
