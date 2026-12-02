import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { chooseHeader } from './headerMenus';

const save = readFileSync(new URL('../tts/sample-save.json', import.meta.url), 'utf8');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhAH/1RTV0wAAAABJRU5ErkJggg==', 'base64');

test('index.html shows a start-up screen until the app has read the projects', async ({ page }) => {
  const html = await (await page.request.get('/')).text();
  expect(html).toContain('Loading your projects…');
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Project home' }).or(page.locator('.table-viewport'))).toBeVisible();
  await expect(page.locator('.boot-screen')).toHaveCount(0);
});

test('projects load behind a loading screen that counts the table\'s pictures, and can be skipped', async ({ page }) => {
  // The sample save's art answers after `delay` ms, and isn't kept, so the table loads it again.
  let delay = 0;
  await page.route(/^https:\/\/(?:example\.com|steamusercontent-a\.akamaihd\.net)\//, async route => {
    await new Promise(resolve => setTimeout(resolve, delay));
    try { await route.fulfill({ contentType: 'image/png', body: PNG, headers: { 'cache-control': 'no-store' } }); } catch { /* the test is over */ }
  });
  // A project with pictures: the sample TTS save, imported by hand.
  await page.addInitScript(() => { delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker; });
  await page.goto('/');
  await page.getByRole('link', { name: 'Tablecraft home', exact: true }).click();
  await page.getByRole('button', { name: 'More ways to import', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Tabletop Simulator saves and mods…', exact: true }).click();
  await page.getByRole('dialog', { name: 'Import from Tabletop Simulator', exact: true }).locator('input[type=file][accept]')
    .setInputFiles([{ name: 'TS_Save_7.json', mimeType: 'application/json', buffer: Buffer.from(save) }]);
  await page.getByRole('button', { name: 'Import TS_Save_7', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Imported Sample Treasure Hunt', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.keyboard.press('Escape');

  delay = 2000;
  await page.getByRole('button', { name: 'Load project Sample Treasure Hunt', exact: true }).click();
  const screen = page.getByRole('status', { name: 'Loading Sample Treasure Hunt', exact: true });
  await expect(screen).toBeVisible();
  await expect(screen).toContainText('From “Sample Treasure Hunt - initial state”');
  // Once the table is drawn, the screen counts its pictures (each once, however many pieces show it) as they arrive.
  await expect(screen).toContainText(/Loading pictures: \d+ of [1-9]\d*/);
  await expect(screen).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator('.table-viewport img').first()).toBeVisible();
  expect(await page.locator('.table-viewport img').evaluateAll(images => images.every(image => (image as HTMLImageElement).complete))).toBe(true);

  // The project still open after a reload loads behind it too, and Show the table now doesn't wait for the pictures.
  delay = 8000;
  await page.reload();
  await expect(screen).toBeVisible();
  await screen.getByRole('button', { name: 'Show the table now', exact: true }).click();
  await expect(screen).toHaveCount(0);
  await expect(page.locator('.table-viewport')).toBeVisible();
});

test('closing a project shows a closing screen with its progress until Home is drawn', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.table-viewport')).toBeVisible();
  // Recorded as it happens: a small table clears in a moment, so the screen is up only briefly (and its last step can
  // come and go within one render), so the texts are read from the mutation records too.
  await page.evaluate(() => {
    const record = { screens: [] as string[], texts: [] as string[] };
    (window as unknown as { closingScreen: typeof record }).closingScreen = record;
    new MutationObserver(mutations => {
      for (const mutation of mutations)
        for (const node of mutation.type === 'characterData' ? [mutation.target] : [...mutation.addedNodes]) if (node.textContent) record.texts.push(node.textContent);
      const screen = document.querySelector('.loading-screen.closing');
      const text = screen ? `${screen.getAttribute('aria-label')}: ${screen.textContent} ${screen.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')}%` : '';
      if (text && record.screens.at(-1) !== text) record.screens.push(text);
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  await chooseHeader(page, 'Close project');
  const unsaved = page.getByRole('dialog', { name: 'Unsaved changes' });
  await expect(page.getByRole('region', { name: 'Project home' }).or(unsaved)).toBeVisible();
  if (await unsaved.isVisible()) await unsaved.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Project home' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load project Wildwood', exact: true })).toBeVisible();
  await expect(page.locator('.loading-screen')).toHaveCount(0);
  const { screens, texts } = await page.evaluate(() => (window as unknown as { closingScreen: { screens: string[]; texts: string[] } }).closingScreen);
  expect(screens[0]).toMatch(/^Closing Wildwood: CLOSINGWildwoodBack to your projects.*Saving and clearing the table… 30%$/);
  expect(texts.some(text => /^(Opening your projects…|Loading pictures: \d+ of \d+)$/.test(text))).toBe(true);
});
