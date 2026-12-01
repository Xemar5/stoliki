import { expect, test } from '@playwright/test';
import type { Archive } from '../../src/domain';
import { setHeader } from './headerMenus';

test('selection actions show their shortcuts and L toggles the lock', async ({ page }) => {
  await page.goto('/');
  const project = async () => (await page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!)) as Archive).projects[0];
  const initial = await project();
  const single = initial.instances.find(i => !i.holder && !i.stack && initial.components.find(c => c.id === i.componentId)?.hand)!;
  const piece = page.locator(`[data-piece-id="${single.id}"]`);
  await piece.click();
  const grid = page.locator('.action-grid');
  for (const [name, key] of [['Flip', 'F'], ['Rotate −90°', 'Q'], ['Rotate +90°', 'E'], ['Clone', 'Ctrl D'], ['Draw to hand', '1'], ['Bring forward', 'Ctrl ]'], ['Send backward', 'Ctrl ['],
    ['Lock(?! order)', 'L'], ['Lock order', 'Shift L'], ['Hide', 'H'], ['Delete', 'Del']])
    await expect(grid.getByRole('button', { name: new RegExp(`^${name.replace(/[+]/g, '\\$&')}`) }).locator('kbd')).toHaveText(key);
  await page.mouse.move(5, 5);
  await page.keyboard.press('l');
  await expect.poll(async () => (await project()).instances.find(i => i.id === single.id)?.locked).toBe(true);
  await expect(grid.getByRole('button', { name: /^Unlock/ }).locator('kbd')).toHaveText('L');
  await page.keyboard.press('l');
  await expect.poll(async () => (await project()).instances.find(i => i.id === single.id)?.locked).toBe(false);
  await piece.hover();
  await expect(page.locator('.hover-preview').getByRole('row', { name: /Lock \/ unlock(?! order)/ })).toContainText('L');
  await page.keyboard.press('l');
  await expect.poll(async () => (await project()).instances.find(i => i.id === single.id)?.locked).toBe(true);
});

test('Shift+L switches the order lock and H hides, for the hovered piece or the selection, as Hide does', async ({ page }) => {
  await page.goto('/');
  // Drafts start in game master mode; this is standard play, where a piece you hide stays selected.
  await setHeader(page, 'Game master mode', false);
  const project = async () => (await page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!)) as Archive).projects[0];
  const initial = await project();
  const single = initial.instances.find(i => !i.holder && !i.stack && !i.locked && !i.group && initial.components.find(c => c.id === i.componentId)?.hand)!;
  const saved = async () => (await project()).instances.find(i => i.id === single.id)!;
  const piece = page.locator(`[data-piece-id="${single.id}"]`);
  await piece.hover();
  const shortcuts = page.locator('.hover-preview');
  await expect(shortcuts.getByRole('row', { name: /Lock \/ unlock order/ })).toContainText('Shift L');
  await expect(shortcuts.getByRole('row', { name: /Hide \/ unhide/ })).toContainText('H');
  // Shift+L locks the order only; again, it unlocks it.
  await page.keyboard.press('Shift+L');
  await expect.poll(async () => (await saved()).orderLocked).toBe(true);
  expect((await saved()).locked ?? false).toBe(false);
  await page.keyboard.press('Shift+L');
  await expect.poll(async () => (await saved()).orderLocked ?? false).toBe(false);
  // H hides the hovered piece from everyone, you included: it's selected, so it stays on your table, faded.
  await page.keyboard.press('h');
  await expect.poll(async () => (await saved()).hidden).toBe(true);
  await expect(piece).toHaveClass(/hidden-from-you/);
  const grid = page.locator('.action-grid');
  await expect(grid.getByRole('button', { name: /^Unhide/ }).locator('kbd')).toHaveText('H');
  await grid.getByRole('button', { name: /^Unhide/ }).click();
  await expect.poll(async () => (await saved()).hidden ?? false).toBe(false);
  await expect(piece).not.toHaveClass(/hidden-from-you/);
  await grid.getByRole('button', { name: /^Hide/ }).click();
  await expect.poll(async () => (await saved()).hidden).toBe(true);
  // With the mouse away, H acts on the selection: it's shown again, to everyone.
  await page.mouse.move(5, 5);
  await page.keyboard.press('h');
  await expect.poll(async () => (await saved()).hidden ?? false).toBe(false);
  expect((await saved()).hidePlayers).toBeUndefined();
});
