import { expect, test, type Page } from '@playwright/test';
import { savedWorkspace } from './savedWorkspace';

const frontLayers = async (page: Page) => (await savedWorkspace(page)).projects[0].components[0].front;

test('any layer holds others: they move with it, hide with it, and the arrow that folds them is on the left', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await page.getByRole('button', { name: 'Add shape', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Rectangle', exact: true }).click();
  await page.getByLabel('Layer name', { exact: true }).fill('Holder');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Add text', exact: true }).click();
  await page.getByLabel('Layer name', { exact: true }).fill('Rider');
  await page.getByLabel('Text / binding', { exact: true }).fill('Riding text');
  const panel = page.locator('.layer-list');
  const row = (name: string) => panel.locator('.layer-tree-row').filter({ has: page.getByRole('button', { name, exact: true }) });
  // Dropping the text on the middle of the shape's row puts it inside the shape, where it keeps its place.
  const riderBefore = (await page.locator('.artboard .node-text').filter({ hasText: 'Riding text' }).boundingBox())!;
  await row('Rider').getByRole('button', { name: 'Rider', exact: true }).dragTo(row('Holder'));
  await expect.poll(async () => {
    const layers = await frontLayers(page);
    return layers.find(node => node.name === 'Rider')?.parent === layers.find(node => node.name === 'Holder')?.id;
  }).toBe(true);
  const rider = page.locator('.artboard .node-shape .node-text').filter({ hasText: 'Riding text' });
  await expect(rider).toHaveCount(1);
  const riderInside = (await rider.boundingBox())!;
  expect(Math.abs(riderInside.x - riderBefore.x)).toBeLessThan(1);
  expect(Math.abs(riderInside.y - riderBefore.y)).toBeLessThan(1);
  // The arrow is the row's first control, before the layer's name.
  const holderRow = row('Holder');
  await expect(holderRow.locator(':scope > *').first()).toHaveAttribute('aria-label', 'Collapse Holder');
  await expect(row('Rider').locator(':scope > *').first()).toHaveClass(/tree-disclosure-spacer/);
  // Moving the shape moves what's in it.
  await holderRow.getByRole('button', { name: 'Holder', exact: true }).click();
  const x = page.getByLabel('X', { exact: true });
  await x.fill(String(Number(await x.inputValue()) + 40));
  await x.press('Enter');
  await expect.poll(async () => (await rider.boundingBox())!.x - riderInside.x).toBeGreaterThan(20);
  // Hiding the shape hides what's in it, and its rows show it.
  await holderRow.hover();
  await holderRow.getByRole('button', { name: 'Hide Holder', exact: true }).click();
  await expect(page.locator('.artboard')).not.toContainText('Riding text');
  await expect(row('Rider')).toHaveClass(/hidden-by-parent/);
  await expect(row('Rider')).toHaveAttribute('title', 'Hidden with Holder');
  await holderRow.getByRole('button', { name: 'Show Holder', exact: true }).click();
  await expect(row('Rider')).not.toHaveClass(/hidden-by-parent/);
  await holderRow.getByRole('button', { name: 'Collapse Holder', exact: true }).click();
  await expect(row('Rider')).toHaveCount(0);
});

test('a selected layer drags from under another, and a click there selects the one on top', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  const addRectangle = async (name: string) => {
    await page.getByRole('button', { name: 'Add shape', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rectangle', exact: true }).click();
    await page.getByLabel('Layer name', { exact: true }).fill(name);
  };
  await addRectangle('Under');
  await addRectangle('Over');
  const panel = page.locator('.layer-list');
  const select = (name: string) => panel.getByRole('button', { name, exact: true }).click();
  const layer = async (name: string) => (await frontLayers(page)).find(node => node.name === name)!;
  await expect.poll(async () => (await frontLayers(page)).filter(node => node.name === 'Under' || node.name === 'Over').length).toBe(2);
  // Both start in the same place, so Over covers Under.
  const under = await layer('Under'), over = await layer('Over');
  expect([under.x, under.y]).toEqual([over.x, over.y]);
  await select('Under');
  const box = (await page.locator(`.artboard [data-node-id="${over.id}"]`).boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 30, at.y + 20, { steps: 5 });
  await page.mouse.move(at.x + 60, at.y + 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await layer('Under')).x).toBeGreaterThan(under.x + 10);
  expect((await layer('Over')).x).toBe(over.x);
  await expect(panel.getByRole('button', { name: 'Under', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // A click (no drag) where Over covers Under selects Over, which is on top there.
  await page.mouse.click(box.x + box.width - 5, box.y + box.height - 5);
  await expect(panel.getByRole('button', { name: 'Over', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('button', { name: 'Under', exact: true })).toHaveAttribute('aria-pressed', 'false');
});
