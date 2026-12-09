import { expect, test, type Locator } from '@playwright/test';

/** Whether an element shows inside its scrolling list (not scrolled out of it). */
const shownIn = async (list: Locator, item: Locator) => list.evaluate((box, element) => {
  const outer = box.getBoundingClientRect(), inner = (element as Element).getBoundingClientRect();
  return inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1 && inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
}, await item.elementHandle());

test('picking a piece on the table scrolls the Pieces panel to it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  await page.goto('/');
  const list = page.locator('#playground-pieces-panel .piece-tree');
  await expect(list.locator('.layer-row').first()).toBeVisible();
  expect(await list.evaluate(box => box.scrollHeight > box.clientHeight)).toBe(true);
  // A piece listed near the top whose face on the table takes a click (nothing else over its middle).
  const target = await page.evaluate(() => {
    for (const row of document.querySelectorAll<HTMLElement>('#playground-pieces-panel .piece-tree .layer-row[data-row-key]')) {
      const face = document.querySelector<HTMLElement>(`[data-piece-id="${CSS.escape(row.dataset.rowKey!)}"]`);
      if (!face) continue;
      const box = face.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      if (document.elementFromPoint(x, y)?.closest('[data-piece-id]') === face) return { key: row.dataset.rowKey!, x, y };
    }
    return undefined;
  });
  expect(target).toBeTruthy();
  const row = list.locator(`.layer-row[data-row-key="${target!.key}"]`);
  await list.evaluate(box => { box.scrollTop = box.scrollHeight; });
  await expect.poll(() => shownIn(list, row)).toBe(false);
  await page.mouse.click(target!.x, target!.y);
  await expect(row).toHaveClass(/active/);
  await expect.poll(() => shownIn(list, row)).toBe(true);
});

test('switching to the designer scrolls the library to the component being designed', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  await page.goto('/');
  const list = page.locator('#component-library-panel .component-library');
  const names = list.locator('.library-item-name');
  await expect(names.first()).toBeVisible();
  expect(await list.evaluate(box => box.scrollHeight > box.clientHeight)).toBe(true);
  // Design the last component, then go back to the table and scroll the library to its top.
  const name = (await names.last().getAttribute('aria-label'))!;
  await names.last().click();
  await expect(page.locator('.artboard')).toBeVisible();
  const designed = list.locator('.library-item').filter({ has: page.getByRole('button', { name, exact: true }) });
  await expect(designed).toHaveClass(/active/);
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  await list.evaluate(box => { box.scrollTop = 0; box.scrollLeft = 0; });
  await expect.poll(() => shownIn(list, designed)).toBe(false);
  await page.getByRole('button', { name: 'Component designer', exact: true }).click();
  await expect.poll(() => shownIn(list, designed)).toBe(true);
});

test('picking a layer on the canvas opens the frames around it and scrolls the Layers panel to it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await page.getByRole('button', { name: 'Add empty layer', exact: true }).click();
  await page.getByLabel('Layer name', { exact: true }).fill('Closed group');
  await page.getByRole('button', { name: 'Add text', exact: true }).click();
  await page.getByLabel('Text / binding', { exact: true }).fill('Inner text');
  const panel = page.locator('#designer-layers-panel .layer-list');
  // The new text layer is the one picked.
  const id = await panel.locator('.layer-row.active').getAttribute('data-layer-id');
  expect(id).toBeTruthy();
  const inner = panel.locator(`.layer-row[data-layer-id="${id}"]`);
  // Close the group, pick something else, then pick the text on the canvas.
  await panel.getByRole('button', { name: 'Collapse Closed group', exact: true }).click();
  await expect(inner).toHaveCount(0);
  await panel.locator('.layer-row').filter({ hasText: 'Closed group' }).click();
  const text = page.locator(`.artboard [data-node-id="${id}"]`).first();
  await text.click({ force: true });
  await expect(inner).toHaveClass(/active/);
  await expect.poll(() => shownIn(panel, inner)).toBe(true);
});
