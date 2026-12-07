import { expect, test } from '@playwright/test';
import { chooseHeader, expectHeaderChecked, expectHeaderEnabled, headerItem, setHeader, toggleHeader } from './headerMenus';

test('the header has one menu, with the panel and scripting toggles in its Visibility and Scripting submenus', async ({ page }) => {
  await page.goto('/');
  // Only the Actions menu is left in the header.
  await expect(page.locator('.header-menu')).toHaveCount(1);
  const actions = page.getByRole('button', { name: 'Actions', exact: true });
  await actions.click();
  const visibility = page.getByRole('menuitem', { name: 'Visibility', exact: true });
  await visibility.hover();
  await expect(visibility).toHaveAttribute('aria-expanded', 'true');
  const toggles = page.getByRole('menu', { name: 'Visibility' }).getByRole('menuitemcheckbox');
  await expect(toggles.locator('.header-menu-label')).toHaveText(['Component library', 'Pieces panel', 'Hand panel', 'Table inspector', 'Grids', 'Labels under pieces', 'Player names on cursors']);
  // Each shows its shortcut, ticked or not.
  await expect(toggles.locator('.header-menu-shortcut')).toHaveText(['Shift 1', 'Shift 2', 'Shift 3', 'Shift 4']);
  await expect(page.getByRole('menu', { name: 'Visibility' }).getByRole('menuitem', { name: 'Hide all panels' })).toHaveAttribute('aria-keyshortcuts', 'Shift+0');
  // Hiding them all comes right after the panels, with a line setting the grids, labels and cursor names apart.
  await expect(page.getByRole('menu', { name: 'Visibility' }).locator('.header-menu-label'))
    .toHaveText(['Component library', 'Pieces panel', 'Hand panel', 'Table inspector', 'Hide all panels', 'Grids', 'Labels under pieces', 'Player names on cursors']);
  await expect(page.getByRole('menu', { name: 'Visibility' }).locator('.header-menu-divider')).toHaveCount(1);
  await expect(page.getByRole('menu', { name: 'Visibility' }).locator('button:has-text("Hide all panels") + .header-menu-divider')).toHaveCount(1);
  // Items toggle without closing the menu; a click elsewhere closes it.
  await headerItem(page, 'Hand panel').click();
  await expect(headerItem(page, 'Hand panel')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.hand-tray')).toHaveCount(0);
  await headerItem(page, 'Hand panel').click();
  await page.locator('.table-viewport').click({ position: { x: 20, y: 20 } });
  await expect(actions).toHaveAttribute('aria-expanded', 'false');

  // Keyboard: arrows open and move through the menu, the right arrow opens a submenu, Space toggles, the left arrow
  // and Escape go back out a level, and Escape closes the menu and returns focus.
  await actions.focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menuitem', { name: 'Close project', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  const scripting = page.getByRole('menuitem', { name: 'Scripting', exact: true });
  await expect(scripting).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(headerItem(page, 'Scripts')).toBeFocused();
  // The scripting windows are all in Scripting.
  await expect(page.getByRole('menu', { name: 'Scripting' }).getByRole('menuitemcheckbox').locator('.header-menu-label'))
    .toHaveText(['Scripts', 'Memory', 'Data sources', 'Build with any AI']);
  await page.keyboard.press('ArrowDown');
  await expect(headerItem(page, 'Memory')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByRole('region', { name: 'Memory', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(scripting).toBeFocused();
  await expect(scripting).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Escape');
  await expect(actions).toHaveAttribute('aria-expanded', 'false');
  await expect(actions).toBeFocused();

  // Scripting is game master mode's: without it, the menu goes from Visibility to Close project.
  await setHeader(page, 'Game master mode', false);
  await actions.click();
  await expect(scripting).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Visibility', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('the designer inspector can be hidden from the Visibility menu, separately from the table inspector', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  const inspector = page.locator('#designer-inspector-panel');
  const canvas = page.locator('.artboard');
  await expect(inspector).toBeVisible();
  const before = (await page.locator('.canvas-bottom').boundingBox())!.width;
  await toggleHeader(page, 'Designer inspector');
  await expect(inspector).toBeHidden();
  await expect(page.getByRole('separator', { name: 'Resize designer inspector', exact: true })).toHaveCount(0);
  await expect(canvas).toBeVisible();
  await expect.poll(async () => (await page.locator('.canvas-bottom').boundingBox())!.width).toBeGreaterThan(before);
  // The table inspector keeps its own setting.
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  await expect(page.locator('.playground-inspector')).toBeVisible();
  await expectHeaderChecked(page, 'Table inspector', true);
  await page.getByRole('button', { name: 'Component designer', exact: true }).click();
  await expect(inspector).toBeHidden();
  await toggleHeader(page, 'Designer inspector');
  await expect(inspector).toBeVisible();
});

test('the Actions menu saves, loads and prints first, then undoes and redoes table actions, also with Ctrl+Z and Ctrl+Y', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Actions', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Actions' }).getByRole('menuitem')).toHaveText(['Save', 'Load', 'Print to PDF', 'Screenshot table', 'Project settings', 'UndoCtrl Z', 'RedoCtrl Y', 'Reset table to last save', 'Visibility', 'Scripting', 'Close project']);
  await page.keyboard.press('Escape');
  await expectHeaderEnabled(page, 'Undo', false);
  await expectHeaderEnabled(page, 'Redo', false);
  const token = page.locator('.table-viewport').getByRole('button', { name: 'Amber token', exact: true }).first();
  const id = await token.getAttribute('data-piece-id');
  const piece = page.locator(`.table-piece[data-piece-id="${id}"]`);
  await piece.click();
  await page.locator('.action-grid').getByRole('button', { name: /^Lock(?! order)/ }).click();
  await expect(piece).toHaveClass(/locked/);
  await chooseHeader(page, 'Undo');
  await expect(piece).not.toHaveClass(/locked/);
  await expectHeaderEnabled(page, 'Redo', true);
  await chooseHeader(page, 'Redo');
  await expect(piece).toHaveClass(/locked/);
  await page.locator('.table-viewport').click({ position: { x: 30, y: 30 } });
  await page.keyboard.press('Control+z');
  await expect(piece).not.toHaveClass(/locked/);
  await page.keyboard.press('Control+y');
  await expect(piece).toHaveClass(/locked/);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+Shift+z');
  await expect(piece).toHaveClass(/locked/);
  await expectHeaderEnabled(page, 'Redo', false);
  await chooseHeader(page, 'Print to PDF');
  await expect(page.getByRole('dialog', { name: 'Print to PDF' })).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  // Save and Load are dialogs of their own: Save names a snapshot, and Load lists it.
  await chooseHeader(page, 'Save');
  const save = page.getByRole('dialog', { name: 'Save' });
  await save.getByLabel('Snapshot name').fill('Locked token');
  await save.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await expect(save).toHaveCount(0);
  await chooseHeader(page, 'Load');
  await expect(page.getByRole('dialog', { name: 'Load' }).getByRole('region', { name: 'Draft snapshots' })).toContainText('Locked token');
});
