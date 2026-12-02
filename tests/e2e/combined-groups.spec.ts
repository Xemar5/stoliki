import { expect, test, type Page } from '@playwright/test';
import { setHeader } from './headerMenus';

type Saved = { id: string; x: number; y: number; group?: string };
const saved = (page: Page) => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0]);
const pieceAt = async (page: Page, id: string) => ((await saved(page)).instances as Saved[]).find(item => item.id === id)!;

test('a combined group is picked and dragged as one piece, around its topmost piece, until it is separated', async ({ page }) => {
  await page.goto('/');
  // Drafts start in game master mode; this is standard play.
  await setHeader(page, 'Game master mode', false);
  const panel = page.locator('#playground-pieces-panel');
  const tokens = panel.getByRole('button', { name: /^Amber token/ });
  await tokens.nth(0).click();
  await tokens.nth(1).click({ modifiers: ['Control'] });
  await panel.hover();
  await page.keyboard.press('g');
  const groupRow = panel.locator('.piece-group');
  await expect(groupRow).toHaveCount(1);
  const project = await saved(page), name = project.groups[0].name as string;
  // In table order, bottom first: the last is the topmost.
  const ids = (project.instances as Saved[]).filter(item => item.group).map(item => item.id);
  expect(ids).toHaveLength(2);

  // The row's Combine button combines it around its topmost piece.
  await groupRow.hover();
  await panel.getByRole('button', { name: `Combine group ${name}`, exact: true }).click();
  await expect.poll(async () => (await saved(page)).groups[0].combined?.reference).toBe(ids[1]);
  await expect(groupRow.locator('.layer-row')).toHaveAttribute('aria-label', /, combined/);
  await page.mouse.move(5, 5);
  await expect(panel.getByRole('button', { name: `Separate group ${name}`, exact: true })).toBeVisible();

  // Clicking one of its pieces on the table picks both, and dragging it takes both along.
  await page.keyboard.press('Escape');
  const pieces = ids.map(id => page.locator(`.table-piece[data-piece-id="${id}"]`));
  await pieces[0].click();
  for (const piece of pieces) await expect(piece).toHaveClass(/selected/);
  const before = await Promise.all(ids.map(id => pieceAt(page, id)));
  const box = (await pieces[0].boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await pieceAt(page, ids[0])).x).not.toBe(before[0].x);
  const after = await Promise.all(ids.map(id => pieceAt(page, id)));
  expect(after[1].x - before[1].x).toBeCloseTo(after[0].x - before[0].x, 3);
  expect(after[1].y - before[1].y).toBeCloseTo(after[0].y - before[0].y, 3);

  // The Selection tab shows it combined, and can change its reference piece.
  await groupRow.locator('.layer-row').click();
  const settings = page.locator('.combine-settings');
  await expect(settings.locator('input[type="checkbox"]')).toBeChecked();
  const reference = settings.getByLabel('Reference piece');
  await expect(reference.locator('option')).toHaveText(['Amber token 1', 'Amber token 2 (top)']);
  await reference.selectOption(ids[0]);
  await expect.poll(async () => (await saved(page)).groups[0].combined?.reference).toBe(ids[0]);

  // Separating it lets its pieces move on their own again.
  await settings.locator('.toggle-row').click();
  await expect.poll(async () => (await saved(page)).groups[0].combined).toBeUndefined();
  await expect(settings.getByLabel('Reference piece')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await pieces[0].click();
  await expect(pieces[0]).toHaveClass(/selected/);
  await expect(pieces[1]).not.toHaveClass(/selected/);
});
