import { expect, test, type Page } from '@playwright/test';
import { savedWorkspace } from './savedWorkspace';

const instances = async (page: Page) => (await savedWorkspace(page)).projects[0].instances;
const menu = (page: Page) => page.getByRole('toolbar', { name: /^Actions for / });

test('right-clicking a piece selects it and opens the Selection tab’s buttons at the pointer', async ({ page }) => {
  await page.goto('/');
  // A loose, unlocked piece on the table.
  const loose = (await instances(page)).filter(item => !item.stack && !item.locked && !item.holder).at(-1)!;
  const piece = page.locator(`.table-viewport [data-piece-id="${loose.id}"]`);
  await piece.click({ button: 'right' });
  await expect(menu(page)).toBeVisible();
  await expect(piece).toHaveClass(/selected/);
  // The same buttons as the Selection tab, which it sits beside.
  const grid = await page.locator('.selected-inspector .action-grid > button').allTextContents();
  await expect(menu(page).getByRole('button')).toHaveText(grid);
  // It opens at the pointer, inside the window.
  const box = (await piece.boundingBox())!, at = (await menu(page).boundingBox())!;
  expect(Math.abs(at.x - (box.x + box.width / 2)) < 4 || at.x + at.width <= box.x + box.width / 2 + 4).toBe(true);
  // A button acts and closes the menu.
  const before = loose.rotation;
  await menu(page).getByRole('button', { name: /^Rotate (\+|on)/ }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect.poll(async () => (await instances(page)).find(item => item.id === loose.id)!.rotation).not.toBe(before);
  // Escape closes it and keeps the selection; so does pressing outside it.
  await piece.hover();
  await piece.click({ button: 'right' });
  // The piece's hover preview stays out of the way while it's open.
  await expect(page.locator('.hover-preview')).toHaveCount(0);
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(menu(page).getByRole('button').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(piece).toHaveClass(/selected/);
  await piece.hover();
  await piece.click({ button: 'right' });
  await expect(menu(page)).toBeVisible();
  await page.locator('.zoom-control').click({ position: { x: 2, y: 2 } });
  await expect(menu(page)).toHaveCount(0);

  // A stack's menu acts on the whole stack.
  const stack = page.locator('.table-piece').filter({ has: page.locator('.stack-count') }).first();
  await stack.click({ button: 'right' });
  await expect(menu(page)).toHaveAccessibleName(/stack of 12$/);
  await expect(menu(page).getByRole('button', { name: /^Search stack/ })).toBeVisible();
  await menu(page).getByRole('button', { name: /^Search stack/ }).click();
  await expect(page.getByRole('dialog', { name: 'Inside the stack' })).toBeVisible();
  await page.keyboard.press('Escape');

  // A card in your hand has one too, for just that card.
  await expect(page.getByRole('dialog', { name: 'Inside the stack' })).toHaveCount(0);
  await stack.dblclick();
  const card = page.locator('[data-hand-id]').first();
  await expect(card).toBeVisible();
  // Double-clicking selected the stack, the drawn card too: a selected piece's menu is the whole selection's.
  await page.keyboard.press('Escape');
  await expect(page.locator('.table-piece.selected')).toHaveCount(0);
  await card.click({ button: 'right' });
  await expect(menu(page)).toHaveAccessibleName('Actions for Spirit cards');
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.selected-inspector h3')).toHaveText('Component selected');
  await page.screenshot({ path: test.info().outputPath('hand-menu.png') });
});
