import { expect, test, type Page } from '@playwright/test';
import { savedWorkspace } from './savedWorkspace';

const field = (page: Page, name: string) => page.getByRole('spinbutton', { name, exact: true });
const savedGrid = async (page: Page) => (await savedWorkspace(page)).projects[0].components.find(component => component.name === 'Forest clearing')!.grids?.[0];

test('a component grid’s settings show on the canvas while they’re typed or scrubbed, and are saved when the edit ends', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Forest clearing', exact: true }).click();
  await page.getByRole('button', { name: 'Add grid', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Square grid', exact: true }).click();
  const area = page.locator('.artboard .component-grids rect.grid-fill');
  const pattern = page.locator('.artboard .component-grids pattern').first();
  await expect(area).toHaveAttribute('x', '0');
  await expect.poll(async () => (await savedGrid(page))?.bounds.x).toBe(0);

  // Typed: the canvas follows each keystroke; the design is saved once the field is left.
  await field(page, 'Bounds X (px)').fill('120');
  await expect(area).toHaveAttribute('x', '120');
  await page.waitForTimeout(400);
  expect((await savedGrid(page))?.bounds.x).toBe(0);
  await field(page, 'Bounds X (px)').blur();
  await expect.poll(async () => (await savedGrid(page))?.bounds.x).toBe(120);
  await expect(area).toHaveAttribute('x', '120');

  // Scrubbed (dragging up on the number): the cells grow on the canvas while the pointer is down.
  const cell = field(page, 'Cell width (px)');
  await expect(pattern).toHaveAttribute('width', '50');
  const box = (await cell.boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 12, box.y + box.height / 2 - 40, { steps: 8 });
  await expect(pattern).toHaveAttribute('width', '60');
  expect((await savedGrid(page))?.size).toBe(50);
  await page.mouse.up();
  await expect.poll(async () => (await savedGrid(page))?.size).toBe(60);
  await expect(cell).toHaveValue('60');
  await expect(pattern).toHaveAttribute('width', '60');

  // The colour previews while the alpha slider is dragged, too.
  const before = await area.evaluate(element => getComputedStyle(element).color);
  const slider = page.getByRole('slider', { name: 'Colour alpha', exact: true });
  const track = (await slider.boundingBox())!;
  await page.mouse.move(track.x + track.width - 2, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + 4, track.y + track.height / 2, { steps: 6 });
  await expect.poll(() => area.evaluate(element => getComputedStyle(element).color)).not.toBe(before);
  await page.mouse.up();
  await expect.poll(async () => (await savedGrid(page))?.color).toBeTruthy();
});
