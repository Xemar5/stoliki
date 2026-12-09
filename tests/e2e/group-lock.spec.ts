import { expect, test, type Page } from '@playwright/test';
import { setHeader } from './headerMenus';

const saved = (page: Page) => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0]);
const emptyPiece = async (page: Page) => (await saved(page)).instances.find((i: { empty?: object }) => i.empty);
// Bottom-to-top table order of the pieces (boards excluded, stacks once).
const order = async (page: Page) => {
  const p = await saved(page);
  return [...new Set(p.instances.filter((i: { holder: string | null; componentId: string; empty?: object }) => !i.holder && !i.empty && p.components.find((c: { id: string; kind: string }) => c.id === i.componentId).kind !== 'board')
    .map((i: { stack: string | null; id: string }) => i.stack ?? i.id))];
};

test('an empty piece locks separately from what it holds, and selecting locked pieces never reorders the table', async ({ page }) => {
  await page.goto('/');
  // Drafts start in game master mode; this is standard play.
  await setHeader(page, 'Game master mode', false);
  const panel = page.locator('#playground-pieces-panel');
  const tokens = panel.getByRole('button', { name: 'Amber token', exact: true });
  await tokens.nth(0).click();
  await tokens.nth(1).click({ modifiers: ['Control'] });
  await panel.hover();
  await page.keyboard.press('g');
  const groupRow = panel.getByRole('button', { name: /^Empty piece Empty 1, holding 2 pieces/ });
  await expect(groupRow).toHaveCount(1);
  const ids = (await saved(page)).instances.filter((i: { parent?: string }) => i.parent).map((i: { id: string }) => i.id) as string[];
  expect(ids).toHaveLength(2);

  // Its Combine, Hide, Lock and Lock order buttons show only on hover or focus, and take no room while hidden.
  await page.mouse.move(5, 5);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const locks = panel.locator('.piece-group .group-lock');
  await expect(locks).toHaveCount(4);
  for (const lock of await locks.all()) await expect(lock).toBeHidden();
  const name = panel.locator('.piece-group .layer-row'), wide = (await name.boundingBox())!.width;
  await groupRow.hover();
  for (const lock of await locks.all()) await expect(lock).toBeVisible();
  expect(wide - (await name.boundingBox())!.width).toBeGreaterThanOrEqual(48);

  await panel.getByRole('button', { name: 'Lock Empty 1', exact: true }).click();
  await expect(groupRow).toHaveAttribute('aria-label', /, locked$/);
  // Once the pointer leaves, the order lock (still off) hides again, though the clicked lock button keeps focus.
  await page.mouse.move(5, 5);
  await expect(panel.getByRole('button', { name: 'Lock order of Empty 1', exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Unlock Empty 1', exact: true })).toBeVisible();
  await expect.poll(async () => (await emptyPiece(page)).locked).toBe(true);
  // The pieces keep their own (unlocked) flags but can't be dragged.
  expect((await saved(page)).instances.filter((i: { id: string }) => ids.includes(i.id)).map((i: { locked: boolean }) => i.locked)).toEqual([false, false]);
  const piece = page.locator(`.table-piece[data-piece-id="${ids[0]}"]`);
  await expect(piece).toHaveClass(/locked/);
  const before = await order(page), box = (await piece.boundingBox())!;
  const start = (await saved(page)).instances.find((i: { id: string }) => i.id === ids[0]);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  // In game master mode Ctrl/Cmd-click selects it, and selecting it doesn't bring it (or its parent) to the front.
  await setHeader(page, 'Game master mode', true);
  await piece.click({ modifiers: ['ControlOrMeta'] });
  await expect(piece).toHaveClass(/selected/);
  await expect(page.getByText('Held in place by a locked piece holding it.', { exact: false })).toBeVisible();
  expect(await order(page)).toEqual(before);
  expect((await saved(page)).instances.find((i: { id: string }) => i.id === ids[0])).toMatchObject({ x: start.x, y: start.y });

  // Unlocking the empty piece frees its pieces again.
  await panel.getByRole('button', { name: 'Unlock Empty 1', exact: true }).click();
  await expect(piece).not.toHaveClass(/locked/);
  await page.keyboard.press('Escape');
  const free = (await piece.boundingBox())!;
  await page.mouse.move(free.x + free.width / 2, free.y + free.height / 2);
  await page.mouse.down();
  await page.mouse.move(free.x + free.width / 2 + 60, free.y + free.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await saved(page)).instances.find((i: { id: string }) => i.id === ids[0]).x).not.toBe(start.x);
});

test('selecting a piece locked on its own leaves the table order alone', async ({ page }) => {
  await page.goto('/');
  // Drafts start in game master mode; this is standard play.
  await setHeader(page, 'Game master mode', false);
  const board = page.locator('.table-viewport').getByRole('button', { name: 'Forest clearing', exact: true });
  const id = await page.locator('.table-viewport').getByRole('button', { name: 'Spirit cards', exact: true }).first().getAttribute('data-piece-id');
  const card = page.locator(`.table-piece[data-piece-id="${id}"]`);
  await card.click();
  await page.locator('.action-grid').getByRole('button', { name: /^Lock(?! order)/ }).click();
  await expect(card).toHaveClass(/locked/);
  await page.keyboard.press('Escape');
  const before = await order(page);
  // Only game master mode selects a locked piece on the table (with Ctrl/Cmd-click).
  await setHeader(page, 'Game master mode', true);
  await card.click({ modifiers: ['ControlOrMeta'] });
  await expect(card).toHaveClass(/selected/);
  await page.waitForTimeout(300);
  expect(await order(page)).toEqual(before);
  await expect(board).toBeVisible();
});
