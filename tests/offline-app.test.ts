import { describe, expect, it, vi } from 'vitest';
import { activate, appCacheName, FONT_CACHE, install, respond, strategyFor, type OfflineEnv } from '../src/serviceWorker';
import { buildVersion, precached, serviceWorkerCode } from '../src/offlineApp';
import { registerOfflineApp } from '../src/offline';

/** CacheStorage in memory, as browsers keep it (caches listed oldest first). */
class FakeCache {
  entries = new Map<string, Response>();
  async put(key: RequestInfo | URL, response: Response) { this.entries.set(urlOf(key), response); }
  async match(key: RequestInfo | URL) { return this.entries.get(urlOf(key))?.clone(); }
  async keys() { return [...this.entries.keys()].map(url => new Request(url)); }
  async delete(key: RequestInfo | URL) { return this.entries.delete(urlOf(key)); }
}
const urlOf = (key: RequestInfo | URL) => typeof key === 'string' ? key : key instanceof URL ? key.href : key.url;
class FakeCaches {
  stores = new Map<string, FakeCache>();
  async open(name: string) { let cache = this.stores.get(name); if (!cache) this.stores.set(name, cache = new FakeCache()); return cache; }
  async keys() { return [...this.stores.keys()]; }
  async has(name: string) { return this.stores.has(name); }
  async delete(name: string) { return this.stores.delete(name); }
  async match(key: RequestInfo | URL, options?: { cacheName?: string }) {
    for (const [name, cache] of this.stores) {
      if (options?.cacheName && options.cacheName !== name) continue;
      const found = await cache.match(key);
      if (found) return found;
    }
    return undefined;
  }
}

const SCOPE = 'https://example.github.io/stoliki/';
function setup(overrides: Partial<OfflineEnv> = {}) {
  const caches = new FakeCaches();
  const fetch = vi.fn(async (request: Request) => new Response(`network ${request.url}`, { status: 200 }));
  const env: OfflineEnv = { caches: caches as unknown as CacheStorage, fetch, online: () => true, scope: SCOPE, version: 'v2',
    files: ['index.html', 'assets/index-abc.js', 'manifest.webmanifest'], timeout: 30, ...overrides };
  return { caches, fetch: env.fetch as typeof fetch, env };
}
const text = (response: Response | undefined) => response?.text();

describe('the offline app', () => {
  it('keeps every file of the build on install, read past the HTTP cache', async () => {
    const { caches, fetch, env } = setup();
    await install(env);
    const cache = caches.stores.get(appCacheName('v2'))!;
    expect([...cache.entries.keys()]).toEqual([`${SCOPE}index.html`, `${SCOPE}assets/index-abc.js`, `${SCOPE}manifest.webmanifest`]);
    expect(vi.mocked(fetch).mock.calls.every(([request]) => request.cache === 'reload')).toBe(true);
  });

  it('fails the install when a file is missing, so the previous version keeps serving', async () => {
    const { env } = setup({ fetch: async request => new Response('', { status: request.url.endsWith('.js') ? 404 : 200 }) });
    await expect(install(env)).rejects.toThrow('assets/index-abc.js answered 404');
  });

  it('keeps this version and the one before it, and removes older ones and leaves other caches', async () => {
    const { caches, env } = setup();
    for (const name of [appCacheName('v0'), FONT_CACHE, appCacheName('v1'), appCacheName('v2')]) await caches.open(name);
    await activate(env);
    expect(await caches.keys()).toEqual([FONT_CACHE, appCacheName('v1'), appCacheName('v2')]);
  });

  it('handles pages and files in its scope and Google Fonts, and leaves the rest to the browser', () => {
    const { env } = setup();
    expect(strategyFor(new Request(`${SCOPE}?room=ABC`), true, env)).toBe('page');
    expect(strategyFor(new Request(`${SCOPE}assets/index-abc.js`), false, env)).toBe('app');
    expect(strategyFor(new Request('https://fonts.googleapis.com/css2?family=Inter'), false, env)).toBe('google-css');
    expect(strategyFor(new Request('https://fonts.gstatic.com/s/inter/v1/a.woff2'), false, env)).toBe('google-font');
    expect(strategyFor(new Request('https://maincloud.spacetimedb.com/v1/database/x'), false, env)).toBeUndefined();
    expect(strategyFor(new Request('https://example.github.io/other/'), true, env)).toBeUndefined();
    expect(strategyFor(new Request(`${SCOPE}assets/a.js`, { method: 'POST' }), false, env)).toBeUndefined();
    expect(strategyFor(new Request(`${SCOPE}assets/a.pdf`, { headers: { range: 'bytes=0-10' } }), false, env)).toBeUndefined();
  });

  it('starts pages from the network while it answers, else from the cached build', async () => {
    const { env, fetch } = setup();
    await install(env);
    vi.mocked(fetch).mockClear();
    const request = new Request(`${SCOPE}?room=ABC`);
    expect(await text(await respond(request, 'page', env))).toBe(`network ${SCOPE}?room=ABC`);

    // No network: from the cache at once, without asking.
    vi.mocked(fetch).mockClear();
    expect(await text(await respond(request, 'page', { ...env, online: () => false }))).toBe(`network ${SCOPE}index.html`);
    expect(fetch).not.toHaveBeenCalled();
    // The network fails, answers with a server error, or takes too long: from the cache.
    expect(await text(await respond(request, 'page', { ...env, fetch: () => Promise.reject(new TypeError('offline')) }))).toBe(`network ${SCOPE}index.html`);
    expect(await text(await respond(request, 'page', { ...env, fetch: async () => new Response('down', { status: 503 }) }))).toBe(`network ${SCOPE}index.html`);
    expect(await text(await respond(request, 'page', { ...env, fetch: () => new Promise<Response>(() => undefined) }))).toBe(`network ${SCOPE}index.html`);
  });

  it('serves the build’s files from any kept version first, and keeps new ones', async () => {
    const { env, fetch, caches } = setup();
    await (await caches.open(appCacheName('v1'))).put(`${SCOPE}assets/old.js`, new Response('old build'));
    expect(await text(await respond(new Request(`${SCOPE}assets/old.js`), 'app', env))).toBe('old build');
    expect(fetch).not.toHaveBeenCalled();
    const fresh = await respond(new Request(`${SCOPE}assets/new.js`), 'app', { ...env, fetch: async () => Object.defineProperty(new Response('new'), 'type', { value: 'basic' }) });
    expect(await fresh.text()).toBe('new');
    await vi.waitFor(async () => expect(await text(await caches.stores.get(appCacheName('v2'))?.match(`${SCOPE}assets/new.js`))).toBe('new'));
  });

  it('keeps Google Fonts it can read (never opaque answers) and serves them offline', async () => {
    const { env, caches } = setup();
    const font = new Request('https://fonts.gstatic.com/s/inter/v1/a.woff2');
    await respond(font, 'google-font', { ...env, fetch: async () => new Response('font bytes') });
    const offline = { ...env, fetch: () => Promise.reject(new TypeError('offline')) };
    expect(await text(await respond(font, 'google-font', offline))).toBe('font bytes');

    const css = new Request('https://fonts.googleapis.com/css2?family=Inter');
    await respond(css, 'google-css', { ...env, fetch: async () => new Response('@font-face{}') });
    expect(await text(await respond(css, 'google-css', offline))).toBe('@font-face{}');

    const opaque = new Request('https://fonts.googleapis.com/css2?family=Lobster');
    await respond(opaque, 'google-css', { ...env, fetch: async () => Object.defineProperty(new Response(''), 'type', { value: 'opaque' }) });
    expect(await caches.stores.get(FONT_CACHE)!.match(opaque)).toBeUndefined();
  });

  it('builds a worker that installs, activates and answers from the build’s list', async () => {
    const listeners = new Map<string, (event: unknown) => void>();
    const caches = new FakeCaches();
    const scope = {
      addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
      skipWaiting: vi.fn(async () => undefined), clients: { claim: vi.fn(async () => undefined) },
      registration: { scope: SCOPE }, caches, navigator: { onLine: false },
      fetch: async (request: Request) => new Response(`network ${request.url}`),
    };
    const code = await serviceWorkerCode({ version: 'abc', files: ['index.html'] });
    expect(code.startsWith('const OFFLINE_BUILD = {"version":"abc","files":["index.html"]};')).toBe(true);
    new Function('self', code)(scope);
    const waiting: Promise<unknown>[] = [];
    listeners.get('install')!({ waitUntil: (promise: Promise<unknown>) => waiting.push(promise) });
    await Promise.all(waiting);
    expect(scope.skipWaiting).toHaveBeenCalled();
    listeners.get('activate')!({ waitUntil: (promise: Promise<unknown>) => waiting.push(promise) });
    await Promise.all(waiting);
    expect(scope.clients.claim).toHaveBeenCalled();
    let answer: Promise<Response> | undefined;
    listeners.get('fetch')!({ request: { ...new Request(SCOPE), url: SCOPE, method: 'GET', headers: new Headers(), mode: 'navigate' }, respondWith: (response: Promise<Response>) => { answer = response; } });
    expect(await text(await answer)).toBe(`network ${SCOPE}index.html`);
  });

  it('keeps all of the build but source maps and itself, versioned by contents', () => {
    expect(precached(['index.html', 'sw.js', 'assets/a.js', 'assets/a.js.map', '.well-known/x', 'icons/icon.png', 'index.html']))
      .toEqual(['assets/a.js', 'icons/icon.png', 'index.html']);
    const one = buildVersion(new Map([['index.html', 'a'], ['assets/a.js', 'b']]));
    expect(buildVersion(new Map([['assets/a.js', 'b'], ['index.html', 'a']]))).toBe(one);
    expect(buildVersion(new Map([['index.html', 'a'], ['assets/a.js', 'c']]))).not.toBe(one);
  });

  it('registers the worker for the app’s base once the page has loaded', () => {
    const register = vi.fn(() => Promise.resolve({} as ServiceWorkerRegistration));
    let loaded: (() => void) | undefined;
    const target = { document: { readyState: 'loading' as DocumentReadyState }, addEventListener: (_type: string, listener: () => void) => { loaded = listener; } };
    registerOfflineApp({ workers: { register }, base: '/stoliki/', target: target as never });
    expect(register).not.toHaveBeenCalled();
    loaded!();
    expect(register).toHaveBeenCalledWith('/stoliki/sw.js', { scope: '/stoliki/' });
    // A browser without service workers just runs online.
    expect(() => registerOfflineApp({ workers: undefined, target: target as never })).not.toThrow();
  });
});
