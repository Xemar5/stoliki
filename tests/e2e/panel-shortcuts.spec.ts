import { expect, test } from '@playwright/test';
import { expectHeaderChecked } from './headerMenus';

test('Shift+1–4 toggle the panels and Shift+0 all of them, but not while typing', async ({ page }) => {
  await page.goto('/');
  const library = page.getByRole('textbox', { name: 'Search components' });
  await expect(library).toBeVisible();
  await page.locator('.table-viewport').click({ position: { x: 20, y: 20 } });

  // One at a time: library, Pieces panel, hand panel, table inspector.
  await page.keyboard.press('Shift+Digit1');
  await expect(library).toHaveCount(0);
  await expectHeaderChecked(page, 'Component library', false);
  await page.keyboard.press('Shift+Digit1');
  await expect(library).toBeVisible();
  await page.keyboard.press('Shift+Digit2');
  await expectHeaderChecked(page, 'Pieces panel', false);
  await page.keyboard.press('Shift+Digit3');
  await expect(page.locator('.hand-tray')).toHaveCount(0);
  await page.keyboard.press('Shift+Digit4');
  await expectHeaderChecked(page, 'Table inspector', false);
  await page.keyboard.press('Shift+Digit2');
  await page.keyboard.press('Shift+Digit3');
  await page.keyboard.press('Shift+Digit4');
  await expect(page.locator('.hand-tray')).toBeVisible();

  // The panels start as they were left: hidden ones stay hidden after a reload.
  await page.keyboard.press('Shift+Digit1');
  await page.keyboard.press('Shift+Digit3');
  await expect(page.locator('.hand-tray')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.table-viewport')).toBeVisible();
  await expect(library).toHaveCount(0);
  await expect(page.locator('.hand-tray')).toHaveCount(0);
  await expectHeaderChecked(page, 'Table inspector', true);
  await page.locator('.table-viewport').click({ position: { x: 20, y: 20 } });
  await page.keyboard.press('Shift+Digit1');
  await page.keyboard.press('Shift+Digit3');
  await expect(library).toBeVisible();
  await expect(page.locator('.hand-tray')).toBeVisible();

  // Shift+0 hides all of them, and brings back just the ones that showed.
  await page.keyboard.press('Shift+Digit3');
  await page.keyboard.press('Shift+Digit0');
  await expect(library).toHaveCount(0);
  await expectHeaderChecked(page, 'Table inspector', false);
  await page.keyboard.press('Shift+Digit0');
  await expect(library).toBeVisible();
  await expectHeaderChecked(page, 'Table inspector', true);
  await expectHeaderChecked(page, 'Hand panel', false);
  await page.keyboard.press('Shift+Digit3');

  // Typing a ! in a field types it.
  await library.click();
  await page.keyboard.press('Shift+Digit1');
  await expect(library).toHaveValue('!');
  await expect(library).toBeVisible();
  await library.fill('');

  // In the designer, Shift+2 is the Layers panel and Shift+4 the designer inspector.
  await page.getByRole('button', { name: 'Component designer', exact: true }).click();
  await page.locator('.artboard').click({ position: { x: 5, y: 5 }, force: true });
  await page.keyboard.press('Shift+Digit4');
  await expectHeaderChecked(page, 'Designer inspector', false);
  await page.keyboard.press('Shift+Digit2');
  await expectHeaderChecked(page, 'Layers panel', false);
});

test('the table and the component designer each show and hide their own panels', async ({ page }) => {
  await page.goto('/');
  const library = page.getByRole('textbox', { name: 'Search components' });
  await expect(library).toBeVisible();
  await page.locator('.table-viewport').click({ position: { x: 20, y: 20 } });
  // Hidden on the table: the library and the Pieces panel.
  await page.keyboard.press('Shift+Digit1');
  await page.keyboard.press('Shift+Digit2');
  await expect(library).toHaveCount(0);
  await expectHeaderChecked(page, 'Pieces panel', false);

  // The designer still shows its own.
  await page.getByRole('button', { name: 'Component designer', exact: true }).click();
  await expect(library).toBeVisible();
  await expectHeaderChecked(page, 'Layers panel', true);
  await expectHeaderChecked(page, 'Component library', true);
  // Shift+0 there hides only the designer's panels.
  await page.locator('.artboard').click({ position: { x: 5, y: 5 }, force: true });
  await page.keyboard.press('Shift+Digit0');
  await expect(library).toHaveCount(0);
  await expectHeaderChecked(page, 'Designer inspector', false);

  // Back on the table, its panels are as it left them (the inspector and hand panel still show).
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  await expect(page.locator('.hand-tray')).toBeVisible();
  await expectHeaderChecked(page, 'Table inspector', true);
  await expectHeaderChecked(page, 'Component library', false);

  // Each view starts as it was left.
  await page.reload();
  await expect(page.locator('.table-viewport')).toBeVisible();
  await expect(library).toHaveCount(0);
  await expect(page.locator('.hand-tray')).toBeVisible();
  await page.getByRole('button', { name: 'Component designer', exact: true }).click();
  await expectHeaderChecked(page, 'Layers panel', false);
  await expectHeaderChecked(page, 'Designer inspector', false);
  // Shift+0 brings the designer's back.
  await page.locator('.artboard').click({ position: { x: 5, y: 5 }, force: true });
  await page.keyboard.press('Shift+Digit0');
  await expect(library).toBeVisible();
  await expectHeaderChecked(page, 'Layers panel', true);
});
