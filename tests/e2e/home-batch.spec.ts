import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { starterTable } from '../fixtures';
import { linkComponent } from '../../src/projectLinks';
import { createPortableZip, readPortableZip } from '../../src/portable';
import type { Archive, Project } from '../../src/domain';

// Home's actions on several things at once: importing several project ZIPs in an order the player sets, and selecting
// projects to export or delete together, in the list and in the phone's tiles.
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [{ name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Tester', onboarded: true }) }] }] } });

const named = (id: string, name: string): Project => ({ ...starterTable(), id, name });
const zipOf = (name: string, ...projects: Project[]) => ({ name, mimeType: 'application/zip', buffer: Buffer.from(createPortableZip({ format: 'tablecraft', version: 1, projects })) });
const zipInput = (page: Page) => page.locator('input[accept=".zip,application/zip"]');
const titles = (page: Page) => page.locator('.home-project h2');
const stored = (page: Page) => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!) as Archive);
/** Starts from a workspace of these projects (replacing the sample a new workspace gets). */
async function workspaceOf(page: Page, projects: Project[]) {
  await page.goto('/');
  await page.evaluate(projects => localStorage.setItem('tablecraft.workspace.v1', JSON.stringify({ format: 'tablecraft', version: 1, projects })), projects);
  await page.reload();
  await expect(titles(page)).toHaveText(projects.map(project => project.name));
}

test('several project ZIPs import one at a time in an order the player sets, and links by name find their source', async ({ page }) => {
  // A game that links to a faction's component by name (as Scraps does), the faction, and another project, handed over in
  // an order a browser might give: not the one they're wanted in.
  const faction = named('faction', 'Faction');
  const linked = linkComponent({ ...starterTable(), id: 'game', name: 'Game', components: [], instances: [] }, faction, faction.components[0].id).project;
  const game = { ...linked, components: linked.components.map(component => component.source ? { ...component, source: { componentId: component.source.componentId, projectName: component.source.projectName } } : component) };
  await page.goto('/');
  await expect(titles(page)).toHaveText(['Wildwood']);
  await zipInput(page).setInputFiles([zipOf('game.stoliki.zip', game), zipOf('extra.stoliki.zip', named('extra', 'Extra')), zipOf('faction.stoliki.zip', faction)]);
  const window = page.getByRole('dialog', { name: 'Import projects' });
  await expect(window).toContainText('Your browser lists the files in its own order');
  const files = window.getByRole('list', { name: 'Files to import, in order' }).locator('li');
  const names = files.locator('strong');
  await expect(names).toHaveText(['game.stoliki.zip', 'extra.stoliki.zip', 'faction.stoliki.zip']);
  // Nothing is imported before the order is confirmed.
  await expect(titles(page)).toHaveText(['Wildwood']);
  await expect(window.getByRole('button', { name: 'Move game.stoliki.zip up' })).toBeDisabled();
  await window.getByRole('button', { name: 'Move faction.stoliki.zip up' }).click();
  // Focus stays on the moved file's arrow, so the keyboard can keep moving it.
  await expect(window.getByRole('button', { name: 'Move faction.stoliki.zip up' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(names).toHaveText(['faction.stoliki.zip', 'game.stoliki.zip', 'extra.stoliki.zip']);
  await expect(window.getByRole('button', { name: 'Move faction.stoliki.zip down' })).toBeFocused();
  // Down keeps the focus on down, while the file can still go further.
  await window.getByRole('button', { name: 'Move game.stoliki.zip down' }).click();
  await expect(names).toHaveText(['faction.stoliki.zip', 'extra.stoliki.zip', 'game.stoliki.zip']);
  await expect(window.getByRole('button', { name: 'Move game.stoliki.zip up' })).toBeFocused();
  await window.getByRole('button', { name: 'Move faction.stoliki.zip down' }).click();
  await expect(window.getByRole('button', { name: 'Move faction.stoliki.zip down' })).toBeFocused();
  await window.getByRole('button', { name: 'Move faction.stoliki.zip up' }).click();
  await expect(names).toHaveText(['faction.stoliki.zip', 'extra.stoliki.zip', 'game.stoliki.zip']);
  await window.getByRole('button', { name: 'Import 3 files', exact: true }).click();
  await expect(window.getByRole('status')).toHaveText('All 3 files imported.');
  await expect(files).toHaveText([/Imported 1 project with 1 snapshot\./, /Imported 1 project with 1 snapshot\./, /Imported 1 project with 1 snapshot\./]);
  await expect(page.locator('.toast')).toContainText('Imported 3 files.');
  await window.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(window).toHaveCount(0);
  // Each file's projects went to the top as it was imported, so the last file's are first; none was lost to the next.
  await expect(titles(page)).toHaveText(['Game', 'Extra', 'Faction', 'Wildwood']);
  const workspace = await stored(page);
  expect(workspace.projects.map(project => project.name)).toEqual(['Game', 'Extra', 'Faction', 'Wildwood']);
  const importedFaction = workspace.projects.find(project => project.name === 'Faction')!;
  const importedGame = workspace.projects.find(project => project.name === 'Game')!;
  expect(importedGame.components.filter(component => component.source).every(component => component.source!.projectId === importedFaction.id)).toBe(true);
});

test('a ZIP that fails to import is reported on its row, the others still import, and left-out files are skipped', async ({ page }) => {
  await page.goto('/');
  await zipInput(page).setInputFiles([
    zipOf('first.stoliki.zip', named('first', 'First')),
    { name: 'broken.stoliki.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip at all') },
    zipOf('skipped.stoliki.zip', named('skipped', 'Skipped')),
    zipOf('last.stoliki.zip', named('last', 'Last'), named('last-two', 'Last two')),
  ]);
  const window = page.getByRole('dialog', { name: 'Import projects' });
  await window.getByRole('button', { name: 'Leave out skipped.stoliki.zip' }).click();
  const files = window.getByRole('list', { name: 'Files to import, in order' }).locator('li');
  await expect(files.locator('strong')).toHaveText(['first.stoliki.zip', 'broken.stoliki.zip', 'last.stoliki.zip']);
  await window.getByRole('button', { name: 'Import 3 files', exact: true }).click();
  await expect(window.getByRole('status')).toHaveText('2 of 3 files imported. One couldn’t be: its row says why.');
  await expect(files.nth(0)).toHaveClass(/done/);
  await expect(files.nth(1)).toHaveClass(/failed/);
  await expect(files.nth(1)).toContainText('Import failed: Choose a Stoliki ZIP save');
  // The file after the failed one was still imported.
  await expect(files.nth(2)).toHaveClass(/done/);
  await expect(files.nth(2)).toContainText('Imported 2 projects with 2 snapshots.');
  await expect(page.locator('.toast.toast-error')).toContainText('Imported 2 of 3 files. broken.stoliki.zip couldn’t be imported');
  // The window stays until it's closed, so the failure isn't missed.
  await page.waitForTimeout(300);
  await expect(window).toBeVisible();
  await window.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(titles(page)).toHaveText(['Last', 'Last two', 'First', 'Wildwood']);
  // One file alone imports straight away, as it always has.
  await zipInput(page).setInputFiles([zipOf('single.stoliki.zip', named('single', 'Single'))]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(titles(page).first()).toHaveText('Single');
});

test('selected projects export as one ZIP, and delete together after naming them, never the open project', async ({ page }) => {
  await workspaceOf(page, [named('alpha', 'Alpha'), named('beta', 'Beta'), named('gamma', 'Gamma')]);
  // Nothing to tick until Select is on.
  await expect(page.getByRole('checkbox', { name: 'Select project Alpha' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const bar = page.getByRole('toolbar', { name: 'Selected projects' });
  await expect(bar).toContainText('0 selected');
  await expect(bar.getByRole('button', { name: 'Export selected' })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Select project Alpha' }).check();
  // A click on the card itself picks it too.
  await page.locator('.home-project').filter({ has: page.getByRole('heading', { name: 'Gamma' }) }).locator('.home-project-text p').last().click();
  await expect(page.getByRole('checkbox', { name: 'Select project Gamma' })).toBeChecked();
  await expect(bar).toContainText('2 selected');
  const all = bar.getByRole('checkbox', { name: 'Select all projects' });
  expect(await all.evaluate(element => (element as HTMLInputElement).indeterminate)).toBe(true);
  const pending = page.waitForEvent('download');
  await bar.getByRole('button', { name: 'Export selected' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('2 projects.stoliki.zip');
  const exported = readPortableZip(readFileSync((await download.path())!));
  expect(exported.kind === 'archive' && exported.archive.projects.map(project => project.name)).toEqual(['Alpha', 'Gamma']);

  // Load Beta; back on Home it's the open project, which Delete selected leaves alone.
  await page.getByRole('button', { name: 'Load project Beta', exact: true }).click();
  await expect(page.locator('.table-viewport')).toBeVisible();
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select project Beta' }).check();
  await expect(bar.getByRole('button', { name: 'Delete selected' })).toBeDisabled();
  await expect(bar.getByRole('button', { name: 'Delete selected' })).toHaveAttribute('title', 'Beta is open: close it to delete it');
  await all.check();
  await expect(bar).toContainText('3 selected');
  await bar.getByRole('button', { name: 'Delete selected' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete 2 projects?' });
  await expect(confirm.getByRole('list', { name: 'Projects to delete' }).locator('li')).toHaveText(['Alpha', 'Gamma']);
  await expect(confirm).toContainText('Beta is open, so it stays: close it to delete it.');
  // Cancelling keeps them.
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(titles(page)).toHaveText(['Beta', 'Alpha', 'Gamma']);
  await bar.getByRole('button', { name: 'Delete selected' }).click();
  await confirm.getByRole('button', { name: 'Delete 2 projects', exact: true }).click();
  await expect(titles(page)).toHaveText(['Beta']);
  await expect(page.locator('.toast')).toContainText('Deleted 2 projects.');
  await expect(bar).toContainText('1 selected');
  // Escape in the bar stops selecting.
  await bar.getByRole('button', { name: 'Export selected' }).focus();
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await page.reload();
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  await expect(titles(page)).toHaveText(['Beta']);
  expect((await stored(page)).projects.map(project => project.name)).toEqual(['Beta']);
  expect(await page.evaluate(() => ['alpha', 'gamma'].map(id => tablecraftStorage!.getItem(`tablecraft.history.${id}`)))).toEqual([null, null]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('tiles are selected with a tap, then exported or deleted, and several ZIPs import in order', async ({ page }) => {
    await workspaceOf(page, [named('alpha', 'Alpha'), named('beta', 'Beta'), named('gamma', 'Gamma')]);
    await expect(page.locator('html')).toHaveAttribute('data-layout', 'compact');
    await expect(page.locator('.home-grid .home-project')).toHaveCount(3);
    await page.getByRole('button', { name: 'Select', exact: true }).tap();
    const tile = (name: string) => page.locator('.home-grid .home-project').filter({ has: page.getByRole('heading', { name, exact: true }) });
    await tile('Beta').getByRole('heading', { name: 'Beta' }).tap();
    await tile('Gamma').getByRole('heading', { name: 'Gamma' }).tap();
    await expect(tile('Beta')).toHaveClass(/home-project-selected/);
    await expect(tile('Beta').getByRole('checkbox', { name: 'Select project Beta' })).toBeChecked();
    // A second tap leaves it out again.
    await tile('Gamma').getByRole('heading', { name: 'Gamma' }).tap();
    await expect(tile('Gamma').getByRole('checkbox')).not.toBeChecked();
    const bar = page.getByRole('toolbar', { name: 'Selected projects' });
    await expect(bar).toContainText('1 selected');
    // The bar fits the phone's width.
    const box = (await bar.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    const pending = page.waitForEvent('download');
    await bar.getByRole('button', { name: 'Export selected' }).tap();
    expect((await pending).suggestedFilename()).toBe('Beta.stoliki.zip');
    await bar.getByRole('button', { name: 'Delete selected' }).tap();
    const confirm = page.getByRole('dialog', { name: 'Delete Beta?' });
    await expect(confirm.getByRole('list', { name: 'Projects to delete' })).toHaveText('Beta');
    await confirm.getByRole('button', { name: 'Delete project', exact: true }).tap();
    await expect(titles(page)).toHaveText(['Alpha', 'Gamma']);
    await bar.getByRole('button', { name: 'Stop selecting' }).tap();
    await expect(page.getByRole('checkbox')).toHaveCount(0);

    await zipInput(page).setInputFiles([zipOf('one.stoliki.zip', named('one', 'One')), zipOf('two.stoliki.zip', named('two', 'Two'))]);
    const window = page.getByRole('dialog', { name: 'Import projects' });
    const moveDown = window.getByRole('button', { name: 'Move one.stoliki.zip down' });
    const row = (await window.locator('li').first().boundingBox())!;
    expect(row.x + row.width).toBeLessThanOrEqual(390);
    await moveDown.tap();
    await window.getByRole('button', { name: 'Import 2 files', exact: true }).tap();
    await expect(window.getByRole('status')).toHaveText('All 2 files imported.');
    await window.getByRole('button', { name: 'Close', exact: true }).tap();
    await expect(titles(page)).toHaveText(['One', 'Two', 'Alpha', 'Gamma']);
  });
});
