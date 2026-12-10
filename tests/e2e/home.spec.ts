import { expect, test } from '@playwright/test';
import { starterProject } from '../../src/templates';
import { starterTable } from '../fixtures';
import { linkComponent } from '../../src/projectLinks';
import { createPortableZip } from '../../src/portable';
import type { Archive } from '../../src/domain';
import { chooseHeader, expectHeaderEnabled } from './headerMenus';
import { spawnFromLibrary } from './librarySpawn';

// No saved projects, but a completed profile so the first-launch settings stay closed.
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [{ name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Tester', onboarded: true }) }] }] } });

test('Home actions retain aligned spacing and icons, and New project has a padded form', async ({ page }) => {
  await page.goto('/');
  for (const width of [1280, 800, 620]) {
    await page.setViewportSize({ width, height: 800 });
    // Import projects carries its dropdown arrow beside it (measured apart, below).
    const buttons = page.locator('.home-actions > button, .home-actions .home-import-main');
    // Import, Export all, Your rooms, Join a table and New project.
    await expect(buttons).toHaveCount(5);
    const [main, more] = await page.locator('.home-import > button').evaluateAll(elements => elements.map(element => element.getBoundingClientRect()));
    expect(Math.abs(more.left - main.right)).toBeLessThan(1);
    expect(more.height).toBe(main.height);
    const measurements = await buttons.evaluateAll(elements => elements.map(element => {
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      const icon = element.querySelector('svg')!.getBoundingClientRect();
      return { height: bounds.height, left: bounds.left, right: bounds.right, margin: style.margin,
        paddingLeft: style.paddingLeft, paddingRight: style.paddingRight, iconWidth: icon.width };
    }));
    for (const button of measurements) {
      expect(button.margin).toBe('0px');
      expect(button.paddingLeft).toBe(button.paddingRight);
      expect(button.iconWidth).toBe(16);
      expect(button.height).toBe(measurements[0].height);
      expect(button.left).toBeGreaterThanOrEqual(0);
      expect(button.right).toBeLessThanOrEqual(width);
    }
  }
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New project', exact: true });
  const name = dialog.getByRole('textbox', { name: 'Project name', exact: true });
  await expect(name).toBeFocused();
  await expect(dialog.locator('form')).toHaveCSS('padding', '24px 26px');
  await expect(dialog.getByText('You can change the name and description later.', { exact: true })).toBeVisible();
  const bounds = (await dialog.boundingBox())!;
  const input = (await name.boundingBox())!;
  expect(input.x - bounds.x).toBeGreaterThanOrEqual(26);
  expect(bounds.x + bounds.width - input.x - input.width).toBeGreaterThanOrEqual(26);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.home-project')).toHaveCount(1);
});

test('the Wildwood sample shows its showcase: shared art, a scripted button with memory, and a snapping path', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Load project Wildwood', exact: true }).click();
  const pieces = page.locator('[data-testid="table-piece"]');
  // One botanical artwork serves every card, token and board.
  await expect(page.getByRole('button', { name: /^Drag Botanical artwork/ })).toHaveCount(1);
  const tally = pieces.filter({ hasText: 'AMBER GATHERED' });
  await expect(tally).toContainText('0');
  await pieces.filter({ hasText: 'Gather amber' }).click();
  await expect(tally).toContainText('1');
  await expect(page.getByText('Player 1 gathers amber.')).toBeVisible();
  await expect(page.locator('.hand-card')).toHaveCount(1);
  await expect(page.locator('[data-testid="table-piece"][aria-label="Amber token, stack of 7"]')).toBeVisible();
  // A wanderer dropped near a stone of the path snaps onto it and the script announces it. The stones are a grid the
  // path board carries, so they sit where the board is.
  const project = async () => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0]);
  const { components, instances } = await project();
  const pathComponent = components.find((item: { name: string }) => item.name === 'Wanderer’s path');
  const board = instances.find((item: { componentId: string }) => item.componentId === pathComponent.id);
  const first = pathComponent.grids[0].points[0];
  const stone = { x: board.x - pathComponent.width / 2 + first.x, y: board.y - pathComponent.height / 2 + first.y, label: first.label };
  const walker = page.locator('[data-testid="table-piece"][aria-label^="Wanderer"]:not([aria-label^="Wanderer’s"])').first();
  const box = (await walker.boundingBox())!;
  const zoom = await walker.evaluate(el => new DOMMatrix(getComputedStyle(el.closest('.table-world')!).transform).a);
  const id = await walker.getAttribute('data-piece-id');
  const start = (await project()).instances.find((item: { id: string }) => item.id === id);
  await walker.hover();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + (stone.x + 10 - start.x) * zoom, box.y + box.height / 2 + (stone.y - 10 - start.y) * zoom, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await project()).instances.find((item: { id: string }) => item.id === id)).toMatchObject({ x: stone.x, y: stone.y });
  // It shows the Stone reached popup in the corner, which closes by itself after a few seconds.
  const reached = page.locator('.table-popup[aria-label="Stone reached"]');
  await expect(reached).toContainText(`reaches the ${stone.label}.`);
  await expect(reached).toHaveCount(0, { timeout: 8000 });
});

test('Home searches projects by name, description or component, and shows them as a list or a remembered grid', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New project', exact: true });
  await dialog.getByRole('group', { name: 'Start from' }).getByRole('radio', { name: /^Chess/ }).check();
  await dialog.getByRole('button', { name: 'Create project', exact: true }).click();
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Search projects' });
  const titles = page.locator('.home-project h2');
  await expect(titles).toHaveText(['Chess', 'Wildwood']);
  // Component names match too: only Wildwood has wanderers.
  await search.fill('wanderer');
  await expect(titles).toHaveText(['Wildwood']);
  await expect(page.getByRole('button', { name: 'Reorder project Wildwood', exact: true })).toHaveCount(0);
  await search.fill('classic kings');
  await expect(titles).toHaveText(['Chess']);
  await search.fill('nothing like this');
  await expect(page.getByText('No projects match “nothing like this”.')).toBeVisible();
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(titles).toHaveCount(2);

  const views = page.getByRole('radiogroup', { name: 'Project view' });
  await expect(views.getByRole('radio', { name: 'List view' })).toBeChecked();
  await views.getByRole('radio', { name: 'Grid view' }).click();
  await expect(page.locator('.home-grid .home-project')).toHaveCount(2);
  // Chess shows its first components; Wildwood its icon, the spirit cards.
  const tile = (name: string) => page.locator('.home-grid .home-project').filter({ has: page.getByRole('heading', { name, exact: true }) });
  await expect(tile('Chess').locator('.home-project-previews .home-component-image')).not.toHaveCount(0);
  await expect(tile('Wildwood').locator('.home-project-previews .home-component-image')).toHaveCount(0);
  await expect(tile('Wildwood').locator('.home-project-previews .component-thumbnail')).toHaveCount(1);
  // The loaded project reopens after a reload; Home comes back as a grid.
  await page.reload();
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  await expect(views.getByRole('radio', { name: 'Grid view' })).toBeChecked();
  await expect(page.locator('.home-grid .home-project')).toHaveCount(2);
});

test('list rows show the project icon, or four components two by two, and Edit project chooses the icon', async ({ page }) => {
  await page.goto('/');
  const row = page.locator('.home-project').filter({ has: page.getByRole('heading', { name: 'Wildwood', exact: true }) });
  // A new workspace's Wildwood shows its spirit cards.
  await expect(row.locator('.home-project-square-icon .component-thumbnail')).toHaveCount(1);
  await page.getByRole('button', { name: 'Edit project Wildwood', exact: true }).click();
  // The pencil opens the project settings.
  const dialog = page.getByRole('dialog', { name: 'Project settings' });
  await expect(dialog.getByRole('radio', { name: 'Icon: Spirit cards' })).toBeChecked();
  // Fonts draw nothing, so they aren't offered.
  await expect(dialog.getByRole('radio')).toHaveCount(1 + 18);
  await dialog.getByRole('radio', { name: 'Icon: automatic' }).check();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(row.locator('.home-project-square-cell')).toHaveCount(4);
  await page.getByRole('button', { name: 'Edit project Wildwood', exact: true }).click();
  await dialog.getByRole('radio', { name: 'Icon: Botanical artwork' }).check();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(row.locator('.home-project-square-icon .component-thumbnail')).toHaveCount(1);
  // The choice is kept with the project.
  await page.reload();
  await page.getByRole('button', { name: 'Edit project Wildwood', exact: true }).click();
  await expect(dialog.getByRole('radio', { name: 'Icon: Botanical artwork' })).toBeChecked();
});

test('fresh visits start at Home, open projects resume, and the logo returns Home', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Project home' })).toBeVisible();
  await page.getByRole('button', { name: 'Load project Wildwood', exact: true }).click();
  await expect(page.locator('.table-viewport')).toBeVisible();
  await page.reload();
  await expect(page.locator('.table-viewport')).toBeVisible();
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  // The loaded project is shown apart from the others, and can't be loaded twice: it continues where it was.
  const open = page.getByRole('region', { name: 'Open project' });
  await expect(open.getByRole('heading', { name: 'Wildwood' })).toBeVisible();
  const tint = (card: ReturnType<typeof page.locator>) => card.evaluate(element => getComputedStyle(element).backgroundColor);
  const openTint = await tint(open.locator('.home-project'));
  await expect(page.getByRole('button', { name: 'Load project Wildwood', exact: true })).toHaveCount(0);
  await open.locator('.home-project summary').click();
  await expect(page.locator('.home-components')).toContainText('Spirit cards');
  await page.getByRole('button', { name: 'Continue project Wildwood', exact: true }).click();
  await spawnFromLibrary(page, 'Amber token');
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  await expect(open).toContainText('Unsaved changes');
  await page.getByRole('button', { name: 'Continue project Wildwood', exact: true }).click();
  await expectHeaderEnabled(page, 'Undo', true);
  // Closing asks about the unsaved token; cancelling keeps the project loaded, saving closes it with the token kept.
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  await page.getByRole('button', { name: 'Close project Wildwood', exact: true }).click();
  const unsaved = page.getByRole('dialog', { name: 'Unsaved changes' });
  await unsaved.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(open).toBeVisible();
  await page.getByRole('button', { name: 'Close project Wildwood', exact: true }).click();
  await unsaved.getByRole('textbox', { name: 'Snapshot name' }).fill('With a token');
  await unsaved.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await expect(open).toHaveCount(0);
  // Closed, its card has the others' background again.
  expect(await tint(page.locator('.home-project').first())).not.toBe(openTint);
  await expect(page.locator('.home-project')).toContainText('2 snapshots');
  // Empty pieces hold others: they aren't counted.
  await expect(page.locator('.home-project')).toContainText(`${starterProject().instances.filter(item => !item.empty).length + 1} pieces`);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Project home' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load project Wildwood', exact: true })).toBeVisible();
});

test('a finished project starts new games from its base and saves to its sessions, which go out of date with the base', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Load project Wildwood', exact: true }).click();
  // A draft opens in game master mode.
  await expect(page.locator('.gm-pill')).toBeVisible();
  await spawnFromLibrary(page, 'Amber token');
  await chooseHeader(page, 'Save');
  await page.getByLabel('Snapshot name').fill('Version two');
  await page.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  // The project's status is in Save: finished, new games start from its latest draft snapshot (it applies at once).
  await chooseHeader(page, 'Save');
  await page.getByRole('dialog', { name: 'Save' }).getByRole('group', { name: 'Project status' }).getByRole('button', { name: 'Finished' }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await chooseHeader(page, 'Load');
  await expect(page.getByRole('region', { name: 'Draft snapshots' }).locator('.history-snapshot').first()).toContainText('Base');
  // Load says so, and where to change it.
  await expect(page.getByRole('dialog', { name: 'Load' })).toContainText('Finished: new games start from the base Version two. Change it in Save or Project settings.');
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await chooseHeader(page, 'Close project');
  // Loading a finished project offers a new game from the base, or a session to continue.
  await page.getByRole('button', { name: 'Load project Wildwood', exact: true }).click();
  const chooser = page.getByRole('dialog', { name: 'Play Wildwood' });
  await expect(chooser).toContainText('No sessions yet.');
  // It asks what to call the game: the name starts empty, and starting needs one.
  await expect(chooser.getByRole('textbox', { name: 'Session name' })).toHaveValue('');
  await expect(chooser.getByRole('button', { name: 'Start a new game', exact: true })).toBeDisabled();
  await chooser.getByRole('textbox', { name: 'Session name' }).fill('Friday');
  await chooser.getByRole('button', { name: 'Start a new game', exact: true }).click();
  await expect(page.locator('.project-heading')).toContainText('Session · Friday');
  // A game of a finished project starts without game master mode.
  await expect(page.locator('.gm-pill')).toHaveCount(0);
  const tokens = page.locator('.table-viewport').getByRole('button', { name: 'Amber token', exact: true });
  const count = await tokens.count();
  await spawnFromLibrary(page, 'Amber token');
  await chooseHeader(page, 'Save');
  await expect(page.getByText('Saves to the session Friday.')).toBeVisible();
  await page.getByLabel('Snapshot name').fill('Turn one');
  await page.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await chooseHeader(page, 'Load');
  const sessions = page.getByRole('region', { name: 'Sessions' });
  await expect(sessions).toContainText('2 snapshots');
  await expect(sessions).toContainText('Turn one');
  // Back to draft, then finished with a new base (in Project settings): the session is outdated and says where it started.
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await chooseHeader(page, 'Project settings');
  const status = page.getByRole('dialog', { name: 'Project settings' }).getByRole('group', { name: 'Project status' });
  await status.getByRole('button', { name: 'Draft' }).click();
  await status.getByRole('button', { name: 'Finished' }).click();
  const initial = await status.getByLabel('Base snapshot').locator('option', { hasText: 'initial state' }).getAttribute('value');
  await status.getByLabel('Base snapshot').selectOption(initial!);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await chooseHeader(page, 'Load');
  await expect(sessions).toContainText('Outdated');
  await expect(sessions).toContainText('from “Version two”');
  // Starting another game from here asks for its name too.
  await sessions.getByRole('button', { name: 'Start a new game', exact: true }).click();
  await expect(sessions.getByRole('textbox', { name: 'Session name' })).toBeFocused();
  await expect(sessions.getByRole('button', { name: 'Start a new game', exact: true })).toBeDisabled();
  await sessions.getByRole('button', { name: 'Cancel', exact: true }).click();
  // Sessions and snapshots can be renamed.
  await sessions.getByRole('button', { name: 'Rename session Friday', exact: true }).click();
  await sessions.getByRole('textbox', { name: 'New name for session Friday' }).fill('Friday night');
  await page.keyboard.press('Enter');
  await expect(sessions).toContainText('Friday night');
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await chooseHeader(page, 'Close project');
  await page.getByRole('button', { name: 'Load project Wildwood', exact: true }).click();
  await chooser.getByRole('button', { name: 'Continue session Friday night', exact: true }).click();
  await expect(tokens).toHaveCount(count + 1);
  // Its first snapshot can't be the session's only one; the session itself can be deleted once it is closed.
  await chooseHeader(page, 'Close project');
  await page.getByRole('button', { name: 'Snapshots and sessions of Wildwood', exact: true }).click();
  await sessions.getByRole('button', { name: 'Delete session Friday night', exact: true }).click();
  await sessions.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(sessions).toContainText('No sessions yet.');
});

test('importing a workspace remaps internal project links to the imported sources', async ({ page }) => {
  const source = { ...starterTable(), id: 'export-source', name: 'Exported source' };
  const target = { ...starterTable(), id: 'export-target', name: 'Exported target', components: [], instances: [] };
  const linked = linkComponent(target, source, source.components[0].id).project;
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'workspace.zip', mimeType: 'application/zip',
    buffer: Buffer.from(createPortableZip({ format: 'tablecraft', version: 1, projects: [source, linked] })),
  });
  await expect(page.getByRole('button', { name: 'Load project Exported target', exact: true })).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!));
  const importedSource = stored.projects.find((p: { name: string }) => p.name === 'Exported source');
  const importedTarget = stored.projects.find((p: { name: string }) => p.name === 'Exported target');
  expect(importedSource.id).not.toBe(source.id);
  expect(importedTarget.components.every((c: { source: { projectId: string } }) => c.source.projectId === importedSource.id)).toBe(true);
  await page.getByRole('button', { name: 'Load project Exported target', exact: true }).click();
  await page.getByRole('button', { name: `Edit ${source.components[0].name}`, exact: true }).click();
  await expect(page.locator('.linked-component-view')).toContainText('Edit the original in its source project');
});

test('Home creates, reorders, exports, imports and deletes projects including the last one', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  await page.getByRole('textbox', { name: 'Project name', exact: true }).fill('My prototype');
  await page.getByRole('button', { name: 'Create project', exact: true }).click();
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  await page.getByRole('button', { name: 'Close project My prototype', exact: true }).click();
  // A new project goes at the top of the list.
  const titles = page.locator('.home-project h2');
  await expect(titles).toHaveText(['My prototype', 'Wildwood']);
  const moving = page.getByRole('button', { name: 'Reorder project Wildwood', exact: true });
  const first = page.locator('.home-project').first();
  await moving.dragTo(first, { targetPosition: { x: 100, y: 2 } });
  await expect(titles).toHaveText(['Wildwood', 'My prototype']);
  await page.getByRole('button', { name: 'Export project My prototype', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('dialog', { name: 'Export My prototype' }).getByRole('button', { name: 'Export ZIP', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('My prototype.stoliki.zip');
  const exported: Archive = { format: 'tablecraft', version: 1, projects: [{ ...starterTable(), id: 'imported', name: 'Imported project' }] };
  await page.locator('input[type=file]').first().setInputFiles({ name: 'import.stoliki.zip', mimeType: 'application/zip', buffer: Buffer.from(createPortableZip(exported)) });
  await expect(page.getByRole('button', { name: 'Load project Imported project', exact: true })).toBeVisible();
  // So does an imported one, and the order stays after a reload.
  await expect(titles).toHaveText(['Imported project', 'Wildwood', 'My prototype']);
  await page.reload();
  await expect(titles).toHaveText(['Imported project', 'Wildwood', 'My prototype']);
  // New and imported projects start with a snapshot of their initial state.
  for (const name of ['My prototype', 'Imported project']) {
    await page.getByRole('button', { name: `Snapshots and sessions of ${name}`, exact: true }).click();
    await expect(page.getByRole('region', { name: 'Draft snapshots' })).toContainText(`${name} - initial state`);
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  }
  for (const name of ['My prototype', 'Wildwood', 'Imported project']) {
    await page.getByRole('button', { name: `Delete project ${name}`, exact: true }).click();
    await page.getByRole('button', { name: 'Delete project', exact: true }).click();
  }
  await expect(page.locator('.home-project')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('No projects yet.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  await page.getByRole('textbox', { name: 'Project name', exact: true }).fill('After empty');
  await page.getByRole('button', { name: 'Create project', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('linked components stay read-only, refresh from their source, survive source deletion and allow local copies', async ({ page }) => {
  const source = { ...starterTable(), id: 'source', name: 'Source' };
  const target = { ...starterTable(), id: 'target', name: 'Target', components: [], instances: [] };
  await page.goto('/');
  await page.evaluate(projects => {
    localStorage.setItem('tablecraft.workspace.v1', JSON.stringify({ format: 'tablecraft', version: 1, projects }));
  }, [source, target]);
  await page.reload();
  await page.getByRole('button', { name: 'Load project Target', exact: true }).click();
  await page.getByRole('button', { name: 'Link from another project', exact: true }).click();
  await page.getByRole('button', { name: 'Link Spirit cards from Source', exact: true }).click();
  await expect(page.locator('.linked-component-view')).toContainText('Read-only link from Source');
  await expect(page.getByRole('button', { name: 'Add text', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  await spawnFromLibrary(page, 'Spirit cards');
  await expect(page.locator('.table-piece')).toHaveCount(1);
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  // Loading another project closes Target, saving its changes first.
  const unsaved = page.getByRole('dialog', { name: 'Unsaved changes' });
  await page.getByRole('button', { name: 'Load project Source', exact: true }).click();
  await unsaved.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Updated cards');
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  await page.getByRole('button', { name: 'Load project Target', exact: true }).click();
  await unsaved.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Drag Updated cards onto the table', exact: true })).toBeVisible();
  await expect(page.locator('.table-piece')).toHaveCount(1);
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  await page.getByRole('button', { name: 'Delete project Source', exact: true }).click();
  await page.getByRole('button', { name: 'Delete project', exact: true }).click();
  await page.getByRole('button', { name: 'Continue project Target', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Updated cards', exact: true }).click();
  await expect(page.locator('.linked-component-view')).toContainText('Source unavailable locally');
  await page.locator('.linked-component-view').getByRole('button', { name: 'Make local copy', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add text', exact: true })).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill('My local artwork');
  await page.reload();
  // The library keeps local and linked components on their own tabs.
  await page.getByRole('tab', { name: /Local/ }).click();
  await expect(page.getByRole('button', { name: 'Drag My local artwork onto the table', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Drag Updated cards onto the table', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: /Linked/ }).click();
  await expect(page.getByRole('button', { name: 'Drag Updated cards onto the table', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Drag My local artwork onto the table', exact: true })).toHaveCount(0);
});

test('a linked component\'s preview pads its actions, and loads the project it comes from', async ({ page }) => {
  const source = { ...starterTable(), id: 'source', name: 'Source' };
  const target = { ...starterTable(), id: 'target', name: 'Target', components: [], instances: [] };
  await page.goto('/');
  await page.evaluate(projects => {
    localStorage.setItem('tablecraft.workspace.v1', JSON.stringify({ format: 'tablecraft', version: 1, projects }));
  }, [source, target]);
  await page.reload();
  await page.getByRole('button', { name: 'Load project Target', exact: true }).click();
  await page.getByRole('button', { name: 'Link from another project', exact: true }).click();
  await page.getByRole('button', { name: 'Link Spirit cards from Source', exact: true }).click();
  // The preview's actions keep some room round their text.
  const view = page.locator('.linked-component-view');
  await expect(view.locator('.button-row .button')).toHaveText(['Make local copy', 'Load project', 'Export component', 'Remove link']);
  for (const button of await view.locator('.button-row .button').all()) {
    const room = await button.evaluate(element => {
      const range = document.createRange(); range.selectNodeContents(element);
      const text = range.getBoundingClientRect(), box = element.getBoundingClientRect();
      return Math.min(text.left - box.left, box.right - text.right);
    });
    expect(room).toBeGreaterThanOrEqual(10);
  }
  // The library card says only where it comes from: its actions are in the preview.
  await expect(page.locator('.library-link-note').first()).toHaveText('Read-only · Source');
  // That's the name's third row, lined up under the component's size.
  const name = page.getByRole('button', { name: 'Edit Spirit cards', exact: true });
  const size = (await name.locator('small').boundingBox())!, from = (await name.locator('.library-link-note').boundingBox())!;
  expect(Math.abs(from.x - size.x)).toBeLessThan(1);
  expect(from.y).toBeGreaterThanOrEqual(size.y + size.height - 1);
  expect(from.y).toBeLessThan(size.y + size.height + 8);
  await expect(page.locator('.library-item').getByRole('button', { name: /^(Make local copy|Load Source)/ })).toHaveCount(0);
  await view.getByRole('button', { name: 'Load Source, the project Spirit cards comes from', exact: true }).click();
  await page.getByRole('dialog', { name: 'Unsaved changes' }).getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await expect(page.locator('.project-heading h1')).toHaveText('Source');
  await expect(page.getByRole('tab', { name: /Linked/ })).toContainText('0');
});

test('Home shows what each project takes in browser storage, and how full the storage is', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Stoliki home', exact: true }).click();
  const project = page.locator('.home-project').first();
  await expect(project.locator('.home-project-size')).toHaveText(/^\d+(\.\d)? (B|KB|MB)$/);
  await expect(project.locator('.home-project-size')).toHaveAttribute('title', /for the project and .* for its snapshots/);
  // Projects live in IndexedDB: the browser estimates what the site uses and may use (a share of the disk). Nothing
  // probes localStorage then.
  const storage = page.getByRole('group', { name: 'Browser storage', exact: true });
  await expect(storage).toContainText(/\d+(\.\d)? (B|KB|MB|GB) of \d+(\.\d)? (MB|GB) \(\d+%\)/);
  await expect(storage.getByRole('meter', { name: 'Browser storage used', exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('tablecraft.storage-probe'))).toBeNull();
});
