import { expect, test, type BrowserContext } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { build, preview, type PreviewServer } from 'vite';
import { toggleHeader } from './headerMenus';
import { spawnFromLibrary } from './librarySpawn';

// The offline start needs the production build (the dev server has no service worker), so this file builds the app and
// serves it on its own port, then stops that server to be sure nothing reaches the network.
const root = fileURLToPath(new URL('../..', import.meta.url));
const outDir = fileURLToPath(new URL('../../node_modules/.cache/stoliki-offline-build', import.meta.url));
let server: PreviewServer | undefined;
let origin = '';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(240_000);
  await build({ root, logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  server = await preview({ root, logLevel: 'warn', build: { outDir }, preview: { host: '127.0.0.1', port: 4319, strictPort: false, open: false } });
  origin = server.resolvedUrls!.local[0].replace(/\/$/, '');
});
test.afterAll(async () => { await server?.close(); });

/** A browser that visited the app once, with its service worker in charge of the page. */
async function visited(context: BrowserContext) {
  const page = await context.newPage();
  await page.goto(`${origin}/`);
  await expect(page.getByRole('region', { name: 'Project home' })).toBeVisible();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  return page;
}

test('once opened, the app starts and works with no network, with its fonts, reaching for no other host', async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'allow', storageState: { cookies: [], origins: [{ origin,
    localStorage: [{ name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Tester', onboarded: true }) }] }] } });
  const page = await visited(context);
  const elsewhere: string[] = [];
  context.on('request', request => { if (!request.url().startsWith(origin)) elsewhere.push(request.url()); });

  // No network at all: the server is gone and the browser is offline.
  await server!.close();
  server = undefined;
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Project home' })).toBeVisible();
  await page.getByRole('button', { name: 'Load project Wildwood', exact: true }).click();
  await expect(page.locator('.table-viewport')).toBeVisible();
  await expect(page.locator('.table-piece').first()).toBeVisible();
  // Wildwood's fonts (and the app's) ship with it: they load with no network.
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => page.evaluate(() => [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family.replace(/["']/g, ''))))
    .toEqual(expect.arrayContaining(['DM Sans', 'Lora']));

  // The table works as ever: a token from the library is a new piece.
  const count = async () => Number((await page.getByText(/^\d+ pieces on the table$/).textContent())!.split(' ')[0]);
  const before = await count();
  await spawnFromLibrary(page, 'Amber token');
  await expect.poll(count).toBe(before + 1);

  // Lazily loaded parts come from the cache too: the script editor and the AI window.
  await toggleHeader(page, 'Scripts');
  await expect(page.locator('.floating-window').filter({ hasText: 'Scripts' }).locator('.cm-editor')).toBeVisible();
  await toggleHeader(page, 'Build with any AI');
  await expect(page.locator('.floating-window').filter({ hasText: 'Build with any AI' }).getByRole('button', { name: 'Copy prompt' })).toBeVisible();

  // Hosting says it needs a network; the workshop says it's local.
  await page.getByRole('button', { name: 'Host online' }).click();
  await expect(page.getByRole('status').filter({ hasText: "You're offline." })).toBeVisible();
  // Nothing tried to reach another host: no multiplayer server, no Google Fonts.
  expect(elsewhere).toEqual([]);
  await context.close();
});
