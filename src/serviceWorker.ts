/**
 * The service worker that lets the installed app (and the site, once visited) start and run without a network. It's
 * built on its own by `offlineApp` (src/offlineApp.ts), which writes the build's files and a version before this code,
 * and has no imports, so the build only strips its types.
 *
 * - Install keeps every file of the build (the page, scripts, styles, fonts, icons, the local MCP relay) in a cache
 *   named after the build's version, read past the browser's HTTP cache so the files match each other.
 * - Pages (navigations) come from the network while there is one, so a deploy shows on the next reload, and from the
 *   cache when there's no network or it takes longer than `NAVIGATION_TIMEOUT` to answer. The cache's page is always the
 *   one of the build its cache holds, so a page from the cache finds all its files.
 * - The build's own files come from the caches first (their names carry a hash, so they never change), else from the
 *   network, kept for next time.
 * - Google Fonts (their CSS and font files) are kept once loaded, so fonts a project used online still show offline.
 *   Only CORS answers are kept: opaque ones count many megabytes each towards the site's storage.
 * - Everything else (SpaceTimeDB, pictures on other sites, AI relays) is left to the browser.
 *
 * A new version takes over at once (skipWaiting, claim). The cache of the version before it stays, so a page still
 * running that version finds its lazily loaded files; older ones are removed.
 */

/** The build this worker serves: written before this code by `offlineApp`. */
declare const OFFLINE_BUILD: { version: string; files: string[] } | undefined;

export const APP_CACHE_PREFIX = 'stoliki-app-';
export const FONT_CACHE = 'stoliki-fonts';
/** How long a page waits for the network before it starts from the cache instead. */
export const NAVIGATION_TIMEOUT = 3000;
/** The most font files and stylesheets kept from Google Fonts (oldest go first). */
export const FONT_CACHE_LIMIT = 400;
const GOOGLE_CSS = 'fonts.googleapis.com';
const GOOGLE_FILES = 'fonts.gstatic.com';

export interface OfflineEnv {
  caches: CacheStorage;
  fetch: (request: Request) => Promise<Response>;
  /** False when the browser knows it has no network (navigator.onLine). */
  online: () => boolean;
  /** The worker's scope, which is the app's base address (https://…/stoliki/). */
  scope: string;
  version: string;
  /** The build's files, relative to the scope ('' is not one: the page is index.html). */
  files: string[];
  timeout?: number;
}

export const appCacheName = (version: string) => `${APP_CACHE_PREFIX}${version}`;
const pageUrl = (env: Pick<OfflineEnv, 'scope'>) => new URL('index.html', env.scope).href;

/** Keeps every file of the build, read past the HTTP cache; fails (and the install with it) if one can't be read. */
export async function install(env: OfflineEnv) {
  const cache = await env.caches.open(appCacheName(env.version));
  await Promise.all(env.files.map(async file => {
    const url = new URL(file, env.scope).href;
    const response = await env.fetch(new Request(url, { cache: 'reload' }));
    if (!response.ok) throw new Error(`${file} answered ${response.status}`);
    await cache.put(url, response);
  }));
}

/** Removes the caches of builds before the previous one (cache names list oldest first). */
export async function activate(env: Pick<OfflineEnv, 'caches' | 'version'>) {
  const current = appCacheName(env.version);
  const apps = (await env.caches.keys()).filter(name => name.startsWith(APP_CACHE_PREFIX));
  const previous = apps.filter(name => name !== current).at(-1);
  await Promise.all(apps.filter(name => name !== current && name !== previous).map(name => env.caches.delete(name)));
}

export type Strategy = 'page' | 'app' | 'google-css' | 'google-font';
/** How the worker answers a request, or undefined to leave it to the browser. */
export function strategyFor(request: Request, navigate: boolean, env: Pick<OfflineEnv, 'scope'>): Strategy | undefined {
  if (request.method !== 'GET' || request.headers.has('range')) return undefined;
  const url = new URL(request.url);
  if (url.host === GOOGLE_CSS) return 'google-css';
  if (url.host === GOOGLE_FILES) return 'google-font';
  if (!url.href.startsWith(env.scope)) return undefined;
  return navigate ? 'page' : 'app';
}

/** Answers a request the worker handles (see strategyFor). */
export async function respond(request: Request, strategy: Strategy, env: OfflineEnv): Promise<Response> {
  if (strategy === 'page') return page(request, env);
  if (strategy === 'app') return appFile(request, env);
  if (strategy === 'google-font') return cacheFirst(request, env, FONT_CACHE);
  return staleWhileRevalidate(request, env, FONT_CACHE);
}

/** The page: the network's while it answers in time, else the cached build's. */
async function page(request: Request, env: OfflineEnv) {
  const cached = () => env.caches.match(pageUrl(env), { cacheName: appCacheName(env.version) })
    .then(response => response ?? env.caches.match(pageUrl(env)));
  if (!env.online()) {
    const response = await cached();
    if (response) return response;
    return env.fetch(request);
  }
  const network = env.fetch(request);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>(resolve => { timer = setTimeout(() => resolve('late'), env.timeout ?? NAVIGATION_TIMEOUT); });
  try {
    const first = await Promise.race([network.then(response => response, () => 'failed' as const), late]);
    if (first instanceof Response && first.status < 500) return first;
    const response = await cached();
    if (response) return response;
    return first instanceof Response ? first : network;
  } finally { clearTimeout(timer); }
}

/** One of the build's files: from any of the app's caches, else the network's (kept in this build's cache). */
async function appFile(request: Request, env: OfflineEnv) {
  const url = withoutHash(request.url);
  const cached = await env.caches.match(url, { ignoreSearch: false });
  if (cached) return cached;
  const response = await env.fetch(request);
  if (response.ok && response.type === 'basic') {
    const copy = response.clone();
    void env.caches.open(appCacheName(env.version)).then(cache => cache.put(url, copy)).catch(() => undefined);
  }
  return response;
}

async function cacheFirst(request: Request, env: OfflineEnv, name: string) {
  const cache = await env.caches.open(name);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await env.fetch(request);
  await keep(cache, request, response);
  return response;
}

async function staleWhileRevalidate(request: Request, env: OfflineEnv, name: string) {
  const cache = await env.caches.open(name);
  const cached = await cache.match(request);
  const fresh = env.fetch(request).then(async response => { await keep(cache, request, response); return response; });
  if (cached) { fresh.catch(() => undefined); return cached; }
  return fresh;
}

/** Keeps a CORS answer (never an opaque one), dropping the oldest entries past the limit. */
async function keep(cache: Cache, request: Request, response: Response) {
  if (!response.ok || response.type === 'opaque') return;
  try {
    await cache.put(request, response.clone());
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - FONT_CACHE_LIMIT)).map(key => cache.delete(key)));
  } catch { /* storage is full: the font still shows, it just isn't kept */ }
}

const withoutHash = (url: string) => url.replace(/#.*$/, '');

// Minimal shapes of the worker's events (the DOM library this file is checked with has no WebWorker types).
interface WaitEvent { waitUntil(promise: Promise<unknown>): void }
interface FetchEventLike extends WaitEvent { request: Request; respondWith(response: Promise<Response>): void }
interface WorkerScope {
  addEventListener(type: 'install' | 'activate', listener: (event: WaitEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEventLike) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  registration: { scope: string };
  caches: CacheStorage;
  navigator: { onLine: boolean };
  fetch: typeof fetch;
}

/** Wires the handlers up in a service worker (the build's code runs this; tests call the functions above). */
export function startWorker(scope: WorkerScope, build: { version: string; files: string[] }) {
  const env = (): OfflineEnv => ({
    caches: scope.caches, fetch: request => scope.fetch(request), online: () => scope.navigator.onLine !== false,
    scope: scope.registration.scope, version: build.version, files: build.files,
  });
  scope.addEventListener('install', event => { event.waitUntil(install(env()).then(() => scope.skipWaiting())); });
  scope.addEventListener('activate', event => { event.waitUntil(activate(env()).then(() => scope.clients.claim())); });
  scope.addEventListener('fetch', event => {
    const strategy = strategyFor(event.request, event.request.mode === 'navigate', env());
    if (strategy) event.respondWith(respond(event.request, strategy, env()));
  });
}

if (typeof OFFLINE_BUILD !== 'undefined') startWorker(self as unknown as WorkerScope, OFFLINE_BUILD);
