import { expect, test, type Page } from '@playwright/test';
import { wildwoodProject } from '../../src/wildwood';
import type { Archive } from '../../src/domain';
import { openBlock } from './blocks';
import { chooseHeader, expectHeaderChecked, headerItem, setHeader, toggleHeader } from './headerMenus';

// Wildwood, which has a spirit card hidden from everyone.
const project = wildwoodProject();
const hiddenCard = project.instances.find(item => item.hidden)!;
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [
  { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [project] }) },
  { name: 'tablecraft.last-project', value: project.id },
  { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true }) },
] }] } });

const openMenu = (page: Page) => page.getByRole('button', { name: 'Actions', exact: true }).click();
const saved = async (page: Page) => (await page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!)) as Archive).projects[0];
const tabs = (page: Page) => page.getByLabel('Table inspector tabs', { exact: true });

test('a draft starts in game master mode, which shows hidden pieces and is marked on the table; offline it is always available', async ({ page }) => {
  await page.goto('/');
  const card = page.locator(`.table-piece[data-piece-id="${hiddenCard.id}"]`);
  await expect(page.locator('.table-piece').first()).toBeVisible();
  // You're making the game in a draft, so it opens in game master mode.
  await expectHeaderChecked(page, 'Game master mode', true);
  await expect(page.locator('.gm-pill')).toContainText('Game master mode');
  await expect(card).toHaveClass(/hidden-from-you/);
  await expect(card.locator('.hidden-count')).toContainText('Hidden from you and Player 2');
  // The old Hidden pieces item is gone from Visibility.
  await openMenu(page);
  await page.getByRole('menuitem', { name: 'Visibility', exact: true }).click();
  await expect(headerItem(page, 'Hidden pieces')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await toggleHeader(page, 'Game master mode');
  await expect(card).toHaveCount(0);
  await expect(page.locator('.gm-pill')).toHaveCount(0);
  // Offline, you're the host of your own table, so the mode is there to switch on again; reloading starts it afresh.
  await openMenu(page);
  await expect(headerItem(page, 'Game master mode')).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('.gm-pill')).toBeVisible();
  await expect(card).toHaveClass(/hidden-from-you/);
});

test('the table settings and the order of players change only in game master mode', async ({ page }) => {
  await page.goto('/');
  const table = tabs(page).getByRole('button', { name: 'Table', exact: true });
  await table.click();
  await expect(page.getByRole('heading', { name: 'Table settings' })).toBeVisible();
  // Leaving the mode takes the Table tab away, and with it the table settings.
  await setHeader(page, 'Game master mode', false);
  await expect(table).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Table settings' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Grid tool', exact: true })).toHaveCount(0);
  await expect(tabs(page).getByRole('button', { name: 'Selection', exact: true })).toHaveClass(/active/);

  // Players keep their order outside the mode.
  await tabs(page).getByRole('button', { name: /^Players/ }).click();
  await expect(page.locator('[data-player-row]')).toHaveCount(2);
  await expect(page.locator('.player-reorder')).toHaveCount(0);

  // Project settings show the table's and scripts' settings, but only game master mode changes them.
  await chooseHeader(page, 'Project settings');
  const dialog = page.getByRole('dialog', { name: 'Project settings' });
  await expect(dialog.getByRole('note')).toContainText('Turn on game master mode');
  await expect(dialog.getByRole('checkbox', { name: /^Player hands/ })).toBeDisabled();
  await expect(dialog.getByRole('checkbox', { name: /^Players can lock pieces/ })).toBeDisabled();
  await expect(dialog.getByLabel('Project name')).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

  await setHeader(page, 'Game master mode', true);
  await expect(page.locator('.player-reorder')).toHaveCount(2);
  // The grid tool comes back with the mode, and leaves (back to selecting) without it.
  const gridTool = page.getByRole('button', { name: 'Grid tool', exact: true });
  await gridTool.click();
  await expect(gridTool).toHaveAttribute('aria-pressed', 'true');
  await setHeader(page, 'Game master mode', false);
  await expect(gridTool).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Select and move', exact: true })).toHaveClass(/active/);
  await setHeader(page, 'Game master mode', true);
  await tabs(page).getByRole('button', { name: /^Players/ }).click();
  await page.getByRole('button', { name: 'Reorder Player 2', exact: true }).press('ArrowUp');
  await expect.poll(async () => (await saved(page)).players.map(player => player.name)).toEqual(['Player 2', 'Player 1']);
  await chooseHeader(page, 'Project settings');
  await expect(dialog.getByRole('note')).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: /^Player hands/ }).uncheck({ force: true });
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(async () => (await saved(page)).settings.hands).toBe(false);
});

test('the table can keep locking, order locking and hiding for game master mode', async ({ page }) => {
  await page.goto('/');
  // In game master mode, the Table tab turns players' locking off.
  await tabs(page).getByRole('button', { name: 'Table', exact: true }).click();
  const settings = page.locator('.table-settings');
  await settings.getByRole('checkbox', { name: /^Players can lock pieces/ }).uncheck({ force: true });
  await expect.poll(async () => (await saved(page)).settings.playersLock).toBe(false);
  await expect(settings.getByRole('checkbox', { name: /^Players can hide pieces/ })).toBeChecked();
  await setHeader(page, 'Game master mode', false);

  // Now a player can't lock a piece, from the Selection tab or with L, but can still hide it.
  const token = page.locator('#playground-pieces-panel').getByRole('button', { name: /^Amber token/ }).first();
  await token.click();
  const actions = page.locator('.selected-inspector .action-grid');
  const lock = actions.getByRole('button', { name: /^Lock(?! order)/ });
  await expect(lock).toHaveAttribute('aria-disabled', 'true');
  await expect(lock).toHaveAttribute('title', /only game master mode can lock or unlock pieces/);
  await page.keyboard.press('l');
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Only game master mode can lock or unlock pieces at this table.');
  await expect(toast).toHaveClass(/toast-error/);
  const selectedId = (await page.locator('.table-piece.selected').getAttribute('data-piece-id'))!;
  expect((await saved(page)).instances.find(item => item.id === selectedId)!.locked).toBeFalsy();
  await openBlock(page, 'Locked for');
  await expect(page.locator('.playground-inspector').getByRole('group', { name: 'Locked for', exact: true }).getByRole('switch', { name: /Everyone/ }))
    .toHaveAttribute('aria-disabled', 'true');
  await expect(actions.getByRole('button', { name: /^Lock order/ })).not.toHaveAttribute('aria-disabled', 'true');
  await expect(actions.getByRole('button', { name: /^Hide/ })).not.toHaveAttribute('aria-disabled', 'true');

  // Game master mode still locks it.
  await setHeader(page, 'Game master mode', true);
  await page.locator(`.table-piece[data-piece-id="${selectedId}"]`).click();
  await actions.getByRole('button', { name: /^Lock(?! order)/ }).click();
  await expect.poll(async () => (await saved(page)).instances.find(item => item.id === selectedId)!.locked).toBe(true);
});
