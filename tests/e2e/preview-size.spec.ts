import { expect, test, type Page } from '@playwright/test';

const settings = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('tablecraft.settings.v1')!));

test('the hover preview’s size is a setting, which Ctrl+wheel over the preview changes too', async ({ page }) => {
  // Saved settings survive the reload below.
  await page.addInitScript(() => { if (!localStorage.getItem('tablecraft.settings.v1')) localStorage.setItem('tablecraft.settings.v1', JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true })); });
  await page.goto('/');
  const piece = page.locator('.table-viewport').getByRole('button', { name: 'Spirit die', exact: true });
  const preview = page.locator('.hover-preview');
  const width = async () => {
    await page.mouse.move(5, 5);
    await piece.hover();
    await expect(preview).toBeVisible();
    return (await preview.boundingBox())!.width;
  };
  const normal = await width();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sizes = page.getByRole('radiogroup', { name: 'Hover preview size' });
  await expect(sizes.getByRole('radio', { name: '100%', exact: true })).toHaveAttribute('aria-checked', 'true');
  await sizes.getByRole('radio', { name: '75%', exact: true }).click();
  // The interface scale is a setting of its own.
  await expect(page.getByRole('radiogroup', { name: 'Interface scale' }).getByRole('radio', { name: '100%', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const smaller = await width();
  expect(smaller).toBeLessThan(normal * .8);
  expect(smaller).toBeGreaterThan(normal * .7);

  // Ctrl+wheel over the preview grows it, and the setting follows.
  const box = (await preview.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 40);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await settings(page)).previewScale).toBe(83);
  await expect.poll(async () => (await preview.boundingBox())!.width).toBeGreaterThan(smaller);

  // It's remembered.
  await page.reload();
  expect(await width()).toBeGreaterThan(smaller);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel(/^Custom size/)).toHaveValue('83');
  await expect(page.getByRole('radiogroup', { name: 'Hover preview size' }).getByRole('radio', { checked: true })).toHaveCount(0);
});

test('the stack search’s piece preview follows the hover preview size too', async ({ page }) => {
  await page.goto('/');
  const stack = page.locator('.table-piece').filter({ has: page.locator('.stack-count') }).first();
  const preview = page.locator('.stack-search-preview');
  const width = async () => {
    await stack.hover();
    await page.keyboard.press('s');
    const dialog = page.getByRole('dialog', { name: 'Inside the stack' });
    await dialog.locator('.stack-search-row').nth(1).locator('.stack-search-face').hover();
    await expect(preview).toBeVisible();
    const measured = (await preview.boundingBox())!.width;
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    return measured;
  };
  const normal = await width();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'Hover preview size' }).getByRole('radio', { name: '125%', exact: true }).click();
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const larger = await width();
  expect(larger).toBeGreaterThan(normal * 1.15);
  expect(larger).toBeLessThan(normal * 1.3);
});
