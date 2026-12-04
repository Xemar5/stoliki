import { expect, test, type Page } from '@playwright/test';
import { chooseHeader, closeHeaderMenu, openHeaderMenu, setHeader } from './headerMenus';
import { spawnFromLibrary } from './librarySpawn';

// No saved projects (so Wildwood is the workspace), but a completed profile so the first-launch settings stay closed.
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [{ name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Tester', onboarded: true }) }] }] } });

const tokens = (page: Page) => page.locator('.table-viewport').getByRole('button', { name: 'Amber token', exact: true });

test('Reset table goes back to the last save, or a finished project’s base, as one undo step', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Load project Wildwood', exact: true }).click();
  const count = await tokens(page).count();
  await spawnFromLibrary(page, 'Amber token');
  await expect(tokens(page)).toHaveCount(count + 1);

  // Back to the save the table was loaded from, then undone.
  await chooseHeader(page, 'Reset table to last save');
  await expect(tokens(page)).toHaveCount(count);
  await expect(page.locator('.toast')).toContainText('The table is back to “Wildwood - initial state”.');
  await page.keyboard.press('Control+Z');
  await expect(tokens(page)).toHaveCount(count + 1);

  // Saved with two tokens more, the last save has them; a finished project can also go back to its base.
  await spawnFromLibrary(page, 'Amber token');
  await chooseHeader(page, 'Save');
  const save = page.getByRole('dialog', { name: 'Save' });
  await save.getByLabel('Snapshot name').fill('Two more');
  await save.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await spawnFromLibrary(page, 'Amber token');
  await expect(tokens(page)).toHaveCount(count + 3);
  await chooseHeader(page, 'Reset table to last save');
  await expect(tokens(page)).toHaveCount(count + 2);
  await chooseHeader(page, 'Save');
  await save.getByRole('group', { name: 'Project status' }).getByRole('button', { name: 'Finished' }).click();
  await save.getByRole('button', { name: 'Cancel', exact: true }).click();
  await setHeader(page, 'Game master mode', true);
  await spawnFromLibrary(page, 'Amber token');
  await expect(tokens(page)).toHaveCount(count + 3);
  await chooseHeader(page, 'Reset table to base');
  await expect(tokens(page)).toHaveCount(count + 2);
  // Outside game master mode it isn't offered.
  await setHeader(page, 'Game master mode', false);
  await openHeaderMenu(page, 'Undo');
  await expect(page.getByRole('menuitem', { name: 'Undo', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Reset table/ })).toHaveCount(0);
  await closeHeaderMenu(page);
});
