import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Component } from '../../src/domain';
import { createPortableZip } from '../../src/portable';
import { starterTable } from '../fixtures';

/** What IndexedDB holds under a key, read straight from the database. */
const inIndexedDb = (page: import('@playwright/test').Page, key: string) => page.evaluate(key => new Promise<string | null>((resolve, reject) => {
  const opening = indexedDB.open('tablecraft-storage');
  opening.onerror = () => reject(opening.error);
  opening.onsuccess = () => {
    const request = opening.result.transaction('items', 'readonly').objectStore('items').get(key);
    request.onsuccess = () => { resolve(request.result ?? null); opening.result.close(); };
    request.onerror = () => reject(request.error);
  };
}), key);

test('projects move from localStorage to IndexedDB, which keeps projects far larger than localStorage could', async ({ page }) => {
  // The test's workspace starts in localStorage, as an older version saved it: the app moves it on start.
  await page.goto('/');
  await expect(page.locator('.table-viewport')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('tablecraft.workspace.v1'))).toBeNull();
  const moved = JSON.parse((await inIndexedDb(page, 'tablecraft.workspace.v1'))!);
  expect(moved.projects).toHaveLength(1);

  // A project with a 5 MB picture (about 6.7 million characters as text): more than localStorage keeps for a whole site.
  const texture: Component = { id: 'big-texture', name: 'Big texture', kind: 'texture', width: 100, height: 100, color: 'transparent', front: [], back: [],
    csv: '', rows: [], flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '',
    asset: { name: 'big.png', mime: 'image/png', data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(5_000_000)]).toString('base64') } };
  const table = starterTable();
  const big = { ...table, id: 'big', name: 'Big project', components: [...table.components, texture] };
  await page.getByRole('link', { name: 'Tablecraft home', exact: true }).click();
  await page.locator('input[type=file]').first().setInputFiles({ name: 'big.zip', mimeType: 'application/zip', buffer: Buffer.from(createPortableZip({ format: 'tablecraft', version: 1, projects: [big] })) });
  await expect(page.getByRole('button', { name: 'Load project Big project', exact: true })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Unable to save' })).toHaveCount(0);
  await expect(page.locator('.home-project', { hasText: 'Big project' }).locator('.home-project-size')).toHaveText(/^\d+\.\d MB$/);

  // It reached IndexedDB, and it's there after a reload.
  await page.evaluate(() => tablecraftStorage!.flushed());
  expect((await inIndexedDb(page, 'tablecraft.workspace.v1'))!.length).toBeGreaterThan(6_000_000);
  await page.reload();
  await page.getByRole('link', { name: 'Tablecraft home', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Load project Big project', exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('tablecraft.workspace.v1'))).toBeNull();
});
