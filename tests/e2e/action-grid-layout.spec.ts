import { expect, test } from '@playwright/test';

test('the selection action grid adapts its column count to the inspector width', async ({ page }) => {
  await page.goto('/');
  await page.locator('.table-piece').filter({ has: page.locator('.stack-count') }).click();
  const grid = page.locator('.action-grid');
  const columns = () => grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  const separator = page.getByRole('separator', { name: 'Resize table inspector' });
  // Every button fits its icon and its whole label: one column at the default width, more as the inspector widens.
  await expect.poll(columns, { timeout: 5000 }).toBe(1);
  const cut = () => grid.locator('button > span').evaluateAll(spans => spans.filter(span => span.scrollWidth > span.clientWidth + 1).length);
  expect(await cut()).toBe(0);
  await separator.press('End');
  await expect.poll(columns, { timeout: 5000 }).toBeGreaterThanOrEqual(3);
  expect(await cut()).toBe(0);
  await separator.press('Home');
  await expect.poll(columns, { timeout: 5000 }).toBe(1);
  const overflow = await grid.locator('button').evaluateAll(buttons => buttons.filter(b => b.scrollWidth > b.clientWidth + 1).length);
  expect(overflow).toBe(0);
  // Too narrow for some labels: the icons keep their size and the labels are cut short instead.
  const icons = await grid.locator('button > svg').evaluateAll(svgs => svgs.map(svg => Math.round(svg.getBoundingClientRect().width)));
  expect(new Set(icons)).toEqual(new Set([icons[0]]));
  expect(icons[0]).toBeGreaterThanOrEqual(16);
  expect(await cut()).toBeGreaterThan(0);
});
