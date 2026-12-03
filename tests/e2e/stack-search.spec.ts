import { expect, test } from '@playwright/test';
import type { Archive } from '../../src/domain';

const shots = process.env.SEARCH_SHOTS;

test('S searches the stack, which shows its pieces turned over, one at a time with F, in a list, a grid or full screen', async ({ page }) => {
  await page.goto('/');
  const project = async () => (await page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!)) as Archive).projects[0];
  const stack = page.locator('.table-piece').filter({ has: page.locator('.stack-count') }).first();
  const tableLook = (await stack.locator('.piece-face').innerHTML()).replace(/ face-flipped/g, '');
  const flips = async () => (await project()).instances.filter(i => i.stack).map(i => `${i.id}:${!!i.flipped}`).join();
  const before = await flips();
  // The hover preview lists S; pressing it over the stack opens its search.
  await stack.hover();
  await expect(page.locator('.hover-preview').getByRole('row', { name: 'Search stack' })).toContainText('S');
  await page.keyboard.press('s');
  const dialog = page.getByRole('dialog', { name: 'Inside the stack' });
  await expect(dialog.locator('.stack-search-row')).toHaveCount(12);
  const all = dialog.getByRole('checkbox', { name: 'Show the other side' });
  await expect(all).toBeChecked();
  if (shots) await page.screenshot({ path: `${shots}/1-list.png` });
  // F over a row turns that piece over, and back; so does its flip button. Typing f in the search box only types.
  const first = dialog.locator('.stack-search-row').first(), second = dialog.locator('.stack-search-row').nth(1);
  // A thumbnail's face (its reveal animation's class aside, which stays on after a change).
  const look = async (row: typeof first) => (await row.locator('.component-thumbnail').innerHTML()).replace(/ face-flipped/g, '');
  const shown = await look(first), secondShown = await look(second);
  await first.locator('.stack-search-face').hover();
  await page.keyboard.press('f');
  await expect.poll(() => look(first)).not.toBe(shown);
  expect(await look(second)).toBe(secondShown);
  await page.keyboard.press('f');
  await expect.poll(() => look(first)).toBe(shown);
  await first.getByRole('button', { name: /^Turn .+ over$/ }).click();
  await expect.poll(() => look(first)).not.toBe(shown);
  if (shots) await page.screenshot({ path: `${shots}/2-one-turned.png` });
  await dialog.getByPlaceholder('Find a component...').press('f');
  await expect(dialog.getByPlaceholder('Find a component...')).toHaveValue('f');
  await dialog.getByPlaceholder('Find a component...').fill('');
  // Show the other side is the stack's setting: off, every piece shows the side it lies on (the turned one its other).
  await dialog.locator('.toggle-row').click();
  await expect(all).not.toBeChecked();
  await expect.poll(async () => (await project()).instances.find(i => i.stack)?.stackSearchFlip).toBe(false);
  await expect.poll(() => look(first)).toBe(shown);
  await expect.poll(() => look(second)).not.toBe(secondShown);
  if (shots) await page.screenshot({ path: `${shots}/3-as-they-lie.png` });
  // The grid shows the same pieces as tiles, with the same controls.
  await dialog.getByRole('radio', { name: 'Grid view' }).click();
  await expect(dialog.locator('.stack-search-tile')).toHaveCount(12);
  await expect(dialog.locator('.stack-search-tile').first().getByRole('button', { name: /^Move .+ up$/ })).toBeVisible();
  await dialog.locator('.toggle-row').click();
  await expect(all).toBeChecked();
  if (shots) await page.screenshot({ path: `${shots}/4-grid.png` });
  // Full screen fills the window.
  await dialog.getByRole('button', { name: 'Full screen' }).click();
  const viewport = page.viewportSize()!;
  await expect.poll(async () => { const box = (await page.locator('.modal').boundingBox())!; return [Math.round(box.width), Math.round(box.height)]; }).toEqual([viewport.width, viewport.height]);
  if (shots) await page.screenshot({ path: `${shots}/5-fullscreen-grid.png` });
  await dialog.getByRole('radio', { name: 'List view' }).click();
  if (shots) await page.screenshot({ path: `${shots}/6-fullscreen-list.png` });
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  // Nothing on the table was flipped.
  expect(await flips()).toBe(before);
  expect((await stack.locator('.piece-face').innerHTML()).replace(/ face-flipped/g, '')).toBe(tableLook);
  // The stack's settings have the same switch; the search opens as it was left (list, full screen).
  await stack.click();
  const setting = page.getByRole('checkbox', { name: /Show the other side when searching/ });
  await expect(setting).toBeChecked();
  await page.locator('.action-grid').getByRole('button', { name: /^Search stack/ }).locator('kbd').filter({ hasText: 'S' }).waitFor();
  await page.locator('.action-grid').getByRole('button', { name: /^Search stack/ }).click();
  await expect(dialog.locator('.stack-search-row')).toHaveCount(12);
  await expect(page.locator('.modal-fullscreen')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Full screen' }).click();
  await page.keyboard.press('Escape');
  await page.locator('.selected-inspector .toggle-row').filter({ hasText: 'Show the other side when searching' }).click();
  await expect(setting).not.toBeChecked();
  await expect.poll(async () => (await project()).instances.find(i => i.stack)?.stackSearchFlip).toBe(false);
});
