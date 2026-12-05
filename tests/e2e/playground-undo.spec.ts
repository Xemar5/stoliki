import { expect, test, type Page } from '@playwright/test';
import type { Project } from '../../src/domain';
import { setProfileName, settleJoin } from './liveSeat';
import { chooseHeader, expectHeaderEnabled } from './headerMenus';
import { spawnFromLibrary } from './librarySpawn';

async function state(page: Page): Promise<Project> {
  // Joining appends the remote project alongside this browser's original local workspace.
  return page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects.at(-1));
}

const server = process.env.STOLIKI_TEST_SERVER ?? 'http://127.0.0.1:3000';
const database = process.env.STOLIKI_TEST_DATABASE ?? 'stoliki-studio';

async function connect(page: Page, code: string, host: boolean, name: string) {
  await setProfileName(page, name);
  await page.goto('/');
  if (await page.getByRole('region', { name: 'Project home' }).count()) await page.getByRole('button', { name: 'Load project Wildwood', exact: true }).click();
  await page.getByRole('button', { name: 'Host online', exact: true }).click();
  await page.getByLabel('SpaceTimeDB server', { exact: true }).fill(server);
  await page.getByLabel('Database name', { exact: true }).fill(database);
  await page.getByLabel('Room code', { exact: true }).fill(code);
  await page.getByRole('button', { name: host ? 'Host this table' : 'Join room', exact: true }).click();
  await settleJoin(page);
}

test('offline toolbar and Ctrl/Cmd+Z undo while typing, dialogs and Designer keep their own shortcuts', async ({ page }) => {
  await page.goto('/');
  const before = await state(page);
  await expectHeaderEnabled(page, 'Undo', false);
  await spawnFromLibrary(page, 'Amber token');
  await expect.poll(async () => (await state(page)).instances.length).toBe(before.instances.length + 1);
  await chooseHeader(page, 'Undo');
  await expect.poll(async () => (await state(page)).instances).toEqual(before.instances);
  await expectHeaderEnabled(page, 'Undo', false);

  await spawnFromLibrary(page, 'Amber token');
  await page.getByLabel('Search components', { exact: true }).fill('Amber');
  await page.keyboard.press('Control+z');
  expect((await state(page)).instances).toHaveLength(before.instances.length + 1);
  await page.getByLabel('Search components', { exact: true }).fill('');
  // A modal and its input must not route undo to the table.
  await chooseHeader(page, 'Save');
  await page.getByLabel('Snapshot name').fill('Typing stays local');
  await page.keyboard.press('Control+z');
  expect((await state(page)).instances).toHaveLength(before.instances.length + 1);
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('button', { name: 'Component designer', exact: true }).click();
  await page.keyboard.press('Control+z');
  expect((await state(page)).instances).toHaveLength(before.instances.length + 1);
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).instances).toEqual(before.instances);

  await spawnFromLibrary(page, 'Amber token');
  await page.keyboard.press('Meta+z');
  await expect.poll(async () => (await state(page)).instances).toEqual(before.instances);
  await page.locator('.table-piece').filter({ has: page.locator('.stack-count') }).dblclick();
  await expect(page.locator('.hand-card')).toHaveCount(1);
  await chooseHeader(page, 'Undo');
  await expect(page.locator('.hand-card')).toHaveCount(0);
  await page.reload();
  await expectHeaderEnabled(page, 'Undo', false);
});

test('live undo is global, serialized, preserves joins, and rejects spoofed actors', async ({ browser, storageState }) => {
  const contexts = await Promise.all([browser.newContext({ storageState }), browser.newContext({ storageState }), browser.newContext({ storageState })]);
  const [a, b, c] = await Promise.all(contexts.map(context => context.newPage()));
  try {
    const code = `UNDO-${Date.now()}`;
    await connect(a, code, true, 'Alice');
    await connect(b, code, false, 'Bob');
    // The seat picker closes optimistically; wait until the server has confirmed Bob's seat.
    await expect.poll(async () => (await state(a)).players.some(player => player.name === 'Bob')).toBe(true);
    await expect.poll(async () => (await state(a)).players.length).toBe((await state(b)).players.length);
    const before = await state(a);
    await spawnFromLibrary(a, 'Amber token');
    await expectHeaderEnabled(b, 'Undo', true);
    // A reload rejoins the room by itself, back in Bob's seat with no seat picker, and keeps the room's undo history.
    // (Joining again through Host online would race that rejoin, which closes the window the form is in.)
    const bob = before.players.find(player => player.name === 'Bob')!;
    await b.reload();
    await expect(b.locator('.connection-badge')).toHaveText('Live session', { timeout: 20000 });
    await expect(b.locator('.seat-marker.active')).toHaveAttribute('data-seat-id', bob.id);
    await expect(b.getByRole('dialog').filter({ hasText: 'Pick your seat' })).toHaveCount(0);
    await expectHeaderEnabled(b, 'Undo', true);
    await expect.poll(async () => (await state(b)).players).toEqual(before.players);
    // A joining player must neither clear undo nor disappear when it is used.
    await connect(c, code, false, 'Carol');
    await expect(a.locator('.seat-marker')).toHaveCount(before.players.length + 1);
    const joined = await state(a);
    await chooseHeader(b, 'Undo');
    for (const page of [a, b, c]) {
      await expect.poll(async () => (await state(page)).instances).toEqual(before.instances);
      expect((await state(page)).players).toEqual(joined.players);
      await expectHeaderEnabled(page, 'Undo', false);
    }

    await b.locator('.table-piece').filter({ has: b.locator('.stack-count') }).dblclick();
    await expect(b.locator('.hand-card')).toHaveCount(1);
    await expectHeaderEnabled(a, 'Undo', true);
    await chooseHeader(a, 'Undo');
    await expect(b.locator('.hand-card')).toHaveCount(0);
    await expect.poll(async () => (await state(a)).instances).toEqual((await state(b)).instances);

    // Each player places a piece (one drag at a time: the browser runs one drag and drop at once).
    for (const page of [a, b]) await spawnFromLibrary(page, 'Amber token');
    await expect.poll(async () => (await state(c)).instances.length).toBe(before.instances.length + 2);
    await chooseHeader(c, 'Undo');
    await expect.poll(async () => (await state(a)).instances.length).toBe(before.instances.length + 1);
    await chooseHeader(c, 'Undo');
    await expect.poll(async () => (await state(b)).instances.length).toBe(before.instances.length);
    expect((await state(c)).players).toEqual(joined.players);

    // Each player places a piece (one drag at a time: the browser runs one drag and drop at once).
    for (const page of [a, b]) await spawnFromLibrary(page, 'Amber token');
    await expect.poll(async () => (await state(c)).instances.length).toBe(before.instances.length + 2);
    await Promise.all([a, b].map(page => chooseHeader(page, 'Undo')));
    await expect.poll(async () => (await state(c)).instances.length).toBe(before.instances.length);

    await spawnFromLibrary(a, 'Amber token');
    await expectHeaderEnabled(b, 'Undo', true);
    const rejection = await b.evaluate(async ({ code, project, server, database }) => {
      // Use Bob's stored authenticated token, but claim Alice's actor ID.
      const modulePath = '/src/multiplayer.ts';
      const { connectRoom } = await import(/* @vite-ignore */ modulePath);
      const live = await connectRoom({
        uri: server, database, code, host: false,
        project, playerId: 'unused-actor', name: 'Bob', color: '#ffffff',
      }, () => {}, () => {}, () => {});
      try {
        await live.undo(project.players[0].id);
        return 'unexpected success';
      } catch (error) {
        return String(error);
      } finally { live.disconnect(); }
    }, { code, project: await state(b), server, database });
    expect(rejection).toContain('Undo as your own seat');
    await expect.poll(async () => (await state(a)).instances.length).toBe(before.instances.length + 1);
    await chooseHeader(b, 'Undo');
    await expect.poll(async () => (await state(a)).instances.length).toBe(before.instances.length);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
