import { expect, test, type Locator, type Page } from '@playwright/test';
import { savedWorkspace } from './savedWorkspace';
import { setHeader } from './headerMenus';

const board = async (page: Page) => {
  const project = (await savedWorkspace(page)).projects[0];
  const clearing = project.components.find(component => component.name === 'Forest clearing')!;
  return project.instances.find(item => item.componentId === clearing.id)!;
};
const dropOn = async (row: Locator, target: Locator, at: number) => {
  const box = (await target.boundingBox())!;
  await row.dragTo(target, { targetPosition: { x: box.width / 2, y: box.height * at } });
};

test('pieces dragged below the Table grids row of the Pieces panel are drawn under the grids', async ({ page }) => {
  await page.goto('/');
  const panel = page.locator('#playground-pieces-panel');
  const grids = panel.getByRole('treeitem', { name: /^Table grids, 1 grid/ });
  const clearing = panel.getByRole('button', { name: /^Forest clearing/ });
  const rows = panel.locator('[role="treeitem"]');
  const position = (row: Locator) => row.evaluate(element => [...element.closest('[role="tree"]')!.querySelectorAll('[role="treeitem"]')].indexOf(element.closest('[role="treeitem"]')!));

  // At first the board is drawn over the grids, like every piece: the grids row is the bottom row.
  await expect(grids).toBeVisible();
  expect(await position(grids)).toBe(await rows.count() - 1);
  const { id } = await board(page);
  const piece = page.locator(`.table-piece[data-piece-id="${id}"]`);
  expect(Number(await piece.evaluate(element => getComputedStyle(element).zIndex))).toBeGreaterThanOrEqual(0);

  // Dropped below the grids row, it moves under the grids: below them on the table, below the row in the panel.
  await dropOn(clearing, grids, .8);
  await expect.poll(async () => (await board(page)).underGrids).toBe(true);
  await expect(clearing).toHaveAttribute('aria-label', /, under the grids/);
  await expect.poll(() => piece.evaluate(element => Number(getComputedStyle(element).zIndex))).toBeLessThan(0);
  expect(await position(grids)).toBeLessThan(await position(clearing));

  // Dropped above the row again, it is drawn over the grids.
  await dropOn(clearing, grids, .2);
  await expect.poll(async () => (await board(page)).underGrids).toBeUndefined();
  await expect(clearing).not.toHaveAttribute('aria-label', /under the grids/);
  await expect.poll(() => piece.evaluate(element => Number(getComputedStyle(element).zIndex))).toBeGreaterThanOrEqual(0);
});

test('in game master mode, clicking the Table grids row opens the grid tool', async ({ page }) => {
  await page.goto('/');
  const panel = page.locator('#playground-pieces-panel');
  const grids = panel.getByRole('treeitem', { name: /^Table grids, 1 grid/ });
  const gridTool = page.getByRole('button', { name: 'Grid tool', exact: true });
  await expect(gridTool).toHaveAttribute('aria-pressed', 'false');
  await grids.click();
  await expect(gridTool).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#playground-inspector-panel').getByRole('button', { name: 'Done', exact: true })).toBeVisible();
  // Outside the mode it's only a marker.
  await gridTool.click();
  await setHeader(page, 'Game master mode', false);
  await expect(grids).not.toHaveAttribute('tabindex');
  await grids.click();
  await expect(gridTool).toHaveCount(0);
  await expect(page.locator('#playground-inspector-panel .grid-editor')).toHaveCount(0);
});
