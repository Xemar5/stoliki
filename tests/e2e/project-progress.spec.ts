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

test('projects load with a progress bar under their card on Home that counts the table\'s pictures, and can be skipped', async ({ page }) => {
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
  const home = page.getByRole('region', { name: 'Project home' });
  await home.getByRole('button', { name: 'Load project Sample Treasure Hunt', exact: true }).click();
  // Home stays, and the project's card (now the open one) shows the progress; no other project can load meanwhile.
  const open = home.getByRole('region', { name: 'Open project' });
  const progress = open.getByRole('status', { name: 'Loading Sample Treasure Hunt', exact: true });
  await expect(progress).toBeVisible();
  await expect(progress).toContainText('From “Sample Treasure Hunt - initial state”');
  await expect(home.getByRole('button', { name: 'Load project Wildwood', exact: true })).toBeDisabled();
  // Once the table is drawn (behind Home, unseen), the bar counts its pictures (each once, however many pieces show it).
  await expect(progress).toContainText(/Loading pictures: \d+ of [1-9]\d*/);
  await expect(progress.getByRole('progressbar', { name: 'Loading progress' })).toHaveAttribute('aria-valuenow', /^\d+$/);
  await expect(page.locator('.table-viewport')).toBeHidden();
  await expect(home).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator('.table-viewport img').first()).toBeVisible();
  expect(await page.locator('.table-viewport img').evaluateAll(images => images.every(image => (image as HTMLImageElement).complete))).toBe(true);

  // The project still open after a reload loads the same way, and Show the table now doesn't wait for the pictures.
  delay = 8000;
  await page.reload();
  await expect(progress).toBeVisible();
  await expect(progress).toContainText('Opening where you left off');
  await progress.getByRole('button', { name: 'Show the table now', exact: true }).click();
  await expect(home).toHaveCount(0);
  await expect(page.locator('.table-viewport')).toBeVisible();
});

test('closing a project goes Home at once, with a progress bar under it until its table is cleared', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.table-viewport')).toBeVisible();
  // Recorded as it happens: a small table clears in a moment, so the bar is up only briefly.
  await page.evaluate(() => {
    const record: string[] = [];
    (window as unknown as { closing: string[] }).closing = record;
    new MutationObserver(() => {
      const bar = document.querySelector('.project-progress');
      const text = bar ? `${bar.getAttribute('aria-label')}: ${bar.textContent}; open card: ${!!bar.closest('.home-open')}; table behind Home: ${!!document.querySelector('.main-layout.backstage .table-viewport')}` : '';
      if (text && record.at(-1) !== text) record.push(text);
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  await chooseHeader(page, 'Close project');
  const unsaved = page.getByRole('dialog', { name: 'Unsaved changes' });
  await expect(page.getByRole('region', { name: 'Project home' }).or(unsaved)).toBeVisible();
  if (await unsaved.isVisible()) await unsaved.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Project home' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load project Wildwood', exact: true })).toBeEnabled();
  await expect(page.locator('.project-progress')).toHaveCount(0);
  await expect(page.locator('.table-viewport')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { closing: string[] }).closing))
    .toEqual(['Closing Wildwood: ClosingSaving and clearing the table…; open card: true; table behind Home: true']);
});
