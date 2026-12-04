import { expect, test, type Page } from '@playwright/test';
import { fillServer, pickSeat, settleJoin, setProfileName } from './liveSeat';
import { spawnFromLibrary } from './librarySpawn';

const server = process.env.TABLECRAFT_TEST_SERVER ?? 'http://127.0.0.1:3000';
const database = process.env.TABLECRAFT_TEST_DATABASE ?? 'tablecraft-studio';
/** Name the player and point Settings (which Home's room list starts from) at the test server. */
const setUp = async (page: Page, name: string) => {
  await setProfileName(page, name);
  await page.addInitScript(([uri, db]) => {
    const key = 'tablecraft.settings.v1';
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), server: uri, database: db }));
  }, [server, database]);
};
const host = async (page: Page, code: string, closeOnLeave: boolean) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Host online', exact: true }).click();
  await fillServer(page);
  await page.getByLabel('Room code', { exact: true }).fill(code);
  const toggle = page.getByRole('checkbox', { name: /Close the room when I leave/ });
  // On by default.
  await expect(toggle).toBeChecked();
  if (!closeOnLeave) await toggle.uncheck({ force: true });
  await page.getByRole('button', { name: 'Host this table', exact: true }).click();
  await expect(page.locator('.connection-badge')).toHaveText('Live session', { timeout: 20000 });
};
const join = async (page: Page, code: string) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Host online', exact: true }).click();
  await fillServer(page);
  await page.getByLabel('Room code', { exact: true }).fill(code);
  await page.getByRole('button', { name: 'Join room', exact: true }).click();
  await pickSeat(page);
};
/** Goes Home (a live room carries on meanwhile) and opens the window of the rooms this browser opened. */
const homeRooms = async (page: Page) => {
  await page.getByRole('link', { name: 'Tablecraft home' }).click();
  // Home itself doesn't list rooms: its Your rooms button opens them in a window, which connects as it opens.
  await expect(page.locator('.room-list, .room-list-empty')).toHaveCount(0);
  await page.getByRole('button', { name: 'Your rooms', exact: true }).click();
  const list = page.getByRole('dialog', { name: 'Your open rooms' });
  await expect(list).toContainText(database);
  await expect(list.locator('.room-list, .room-list-empty')).toBeVisible({ timeout: 20000 });
  return list;
};

/** Closes the open project from Home, which leaves its live room, saving its changes first when asked. */
const closeProject = async (page: Page, left: RegExp) => {
  await page.getByRole('button', { name: /^Close project / }).click();
  const unsaved = page.getByRole('dialog', { name: 'Unsaved changes' });
  await expect(unsaved.or(page.getByText(left))).toBeVisible();
  if (await unsaved.count()) await unsaved.getByRole('button', { name: 'Save snapshot' }).click();
  await expect(page.getByText(left)).toBeVisible();
  await expect(page.locator('.home-project-open')).toHaveCount(0);
};
/** The number of pieces Home's card of the open project shows. */
const openPieces = async (page: Page) => Number(/(\d+) pieces/.exec(await page.locator('.home-project-open').textContent() ?? '')?.[1]);

/** Rejoins a listed room from Home, saving the loaded table first when asked, and takes Alice's seat back. */
const rejoin = async (page: Page, row: ReturnType<Page['locator']>) => {
  await row.getByRole('button', { name: 'Rejoin' }).click();
  // Rejoining closes the rooms window.
  await expect(page.getByRole('dialog', { name: 'Your open rooms' })).toHaveCount(0);
  // Joining a table closes the loaded project, so Home asks to keep its changes first, as Join a table does.
  const unsaved = page.getByRole('dialog', { name: 'Unsaved changes' });
  await expect(unsaved.or(page.getByRole('dialog').filter({ hasText: 'Pick your seat' })).or(page.locator('.connection-badge').filter({ hasText: 'Live session' }))).toBeVisible({ timeout: 20000 });
  if (await unsaved.count()) await unsaved.getByRole('button', { name: 'Save snapshot' }).click();
  // Her seat was freed when she left: she takes it back.
  await settleJoin(page, { seat: 'Alice' });
};

test('a host closes their room for everyone from the live dialog, and rejoins or closes the rooms they opened from Home', async ({ browser, storageState }) => {
  const first = await browser.newContext({ storageState }), second = await browser.newContext({ storageState });
  const a = await first.newPage(), b = await second.newPage();
  try {
    await setUp(a, 'Alice');
    await setUp(b, 'Bob');
    const code = `CLOSE-${Date.now()}`;
    await host(a, code, true);
    await join(b, code);

    // Live, the header button keeps the room code private: it opens the live dialog, which shows it.
    for (const page of [a, b]) {
      const online = page.getByRole('button', { name: 'Online settings', exact: true });
      await expect(online).toBeVisible();
      await expect(page.locator('.header-actions')).not.toContainText(code);
    }
    await a.getByRole('button', { name: 'Online settings', exact: true }).click();
    await expect(a.getByRole('dialog')).toContainText(code);
    await a.getByRole('button', { name: 'Close dialog', exact: true }).click();

    // The live dialog: the room closes when Alice leaves; turning that off offers closing it now instead.
    await a.locator('.connection-badge').click();
    const dialog = a.getByRole('dialog');
    const toggle = dialog.getByRole('checkbox', { name: /Close the room when I leave/ });
    await expect(toggle).toBeChecked();
    await expect(dialog.getByRole('button', { name: 'Leave & close the room' })).toBeVisible();
    await toggle.uncheck({ force: true });
    await expect(dialog.getByRole('button', { name: 'Leave session & keep local copy' })).toBeVisible();
    // The list of rooms opens from Home, not from the live dialog.
    await expect(dialog.locator('.room-list')).toHaveCount(0);
    // Closing asks once more, then drops everyone; both keep the table.
    await dialog.getByRole('button', { name: 'Close the room for everyone' }).click();
    await dialog.getByRole('group', { name: 'Close the room for everyone?' }).getByRole('button', { name: 'Close room', exact: true }).click();
    await expect(a.getByText('Closed the room for everyone. Your table is saved locally.')).toBeVisible();
    await expect(b.getByText('The host closed the room. Your latest table is saved locally.')).toBeVisible();
    await expect(a.locator('.connection-badge')).toHaveText('Local workspace');
    await expect(b.locator('.connection-badge')).toHaveText('Local workspace');
    // Joining it again finds nothing.
    await b.getByRole('button', { name: 'Host online', exact: true }).click();
    await fillServer(b);
    await b.getByLabel('Room code', { exact: true }).fill(code);
    await b.getByRole('button', { name: 'Join room', exact: true }).click();
    await expect(b.getByText('Room not found. Check the code or host a new room.')).toBeVisible();
    await b.keyboard.press('Escape');

    // A room that stays open when Alice leaves. Going Home doesn't leave it: Your rooms shows it open here, with Bob.
    const kept = `KEEP-${Date.now()}`;
    await a.getByRole('button', { name: 'Host online', exact: true }).click();
    await a.getByLabel('Room code', { exact: true }).fill(kept);
    await a.getByRole('checkbox', { name: /Close the room when I leave/ }).uncheck({ force: true });
    await a.getByRole('button', { name: 'Host this table', exact: true }).click();
    await expect(a.locator('.connection-badge')).toHaveText('Live session', { timeout: 20000 });
    await b.getByRole('button', { name: 'Host online', exact: true }).click();
    await b.getByLabel('Room code', { exact: true }).fill(kept);
    await b.getByRole('button', { name: 'Join room', exact: true }).click();
    await pickSeat(b);
    let rooms = await homeRooms(a);
    const keptRow = rooms.locator('.room-list-row').filter({ hasText: kept });
    await expect(keptRow).toContainText('Open here');
    await expect(keptRow).toContainText('1 other player connected');
    await expect(keptRow).not.toContainText('Closes when you leave');
    await expect(rooms.locator('.room-list-row').filter({ hasText: code })).toHaveCount(0);
    await rooms.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect(a.locator('.home-project-open .history-badge.live')).toHaveText('Live session');
    // Bob's changes reach her project while she's on Home; Continue takes her back to the live table.
    const pieces = await openPieces(a);
    await spawnFromLibrary(b, 'Amber token');
    await expect.poll(() => openPieces(a)).toBe(pieces + 1);
    await expect(a.getByRole('region', { name: 'Project home' })).toBeVisible();
    await a.getByRole('button', { name: /^Continue project / }).click();
    await expect(a.locator('.connection-badge')).toHaveText('Live session');
    await expect(a.locator('.table-piece')).toHaveCount(await b.locator('.table-piece').count());
    // Closing the project leaves the room, which stays open for Bob.
    await a.getByRole('link', { name: 'Tablecraft home' }).click();
    await closeProject(a, /^Closed .* and left its live room\. Your table is saved locally\.$/);
    await expect(b.locator('.connection-badge')).toHaveText('Live session');
    rooms = await homeRooms(a);
    await expect(keptRow).toContainText('1 other player connected');
    await expect(keptRow).not.toContainText('Open here');
    await rejoin(a, keptRow);
    await expect(b.locator('.connection-badge')).toHaveText('Live session');
    // Then close it from Home once she's left it: Bob is dropped and the list empties.
    await a.getByRole('link', { name: 'Tablecraft home' }).click();
    await closeProject(a, /^Closed .* and left its live room\. Your table is saved locally\.$/);
    rooms = await homeRooms(a);
    await rooms.getByRole('button', { name: `Close room ${kept}` }).click();
    await rooms.getByRole('group', { name: `Close room ${kept}?` }).getByRole('button', { name: 'Close room', exact: true }).click();
    await expect(a.getByText(/^Closed .*\(KEEP-\d+\)\. It's deleted from the server\.$/)).toBeVisible();
    await expect(rooms.getByText('No open rooms on this server.')).toBeVisible();
    await expect(b.getByText('The host closed the room. Your latest table is saved locally.')).toBeVisible();
    // Bob opened neither room: his list is empty. Closing the window disconnects it.
    const empty = await homeRooms(b);
    await expect(empty.getByText('No open rooms on this server.')).toBeVisible();
    await empty.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect(b.getByRole('dialog', { name: 'Your open rooms' })).toHaveCount(0);
  } finally {
    await first.close(); await second.close();
  }
});

test("a room that closes when its host leaves outlasts the host's reload, which rejoins it in the host's seat", async ({ browser, storageState }) => {
  const first = await browser.newContext({ storageState }), second = await browser.newContext({ storageState });
  const a = await first.newPage(), b = await second.newPage();
  try {
    await setUp(a, 'Alice');
    await setUp(b, 'Bob');
    const code = `RELOAD-${Date.now()}`;
    await host(a, code, true);
    await join(b, code);
    // A reload drops Alice's connection; the room waits a minute for her instead of closing at once, and the reloaded
    // page rejoins it by itself, in her seat.
    const seat = await a.locator('.seat-marker.active').getAttribute('data-seat-id');
    await a.reload();
    await expect(a.locator('.connection-badge')).toHaveText('Live session', { timeout: 20000 });
    await expect(a.getByRole('dialog').filter({ hasText: 'Pick your seat' })).toHaveCount(0);
    await expect(a.locator('.seat-marker.active')).toHaveAttribute('data-seat-id', seat!);
    await expect(b.locator('.connection-badge')).toHaveText('Live session');
    await expect(b.getByText('The host closed the room.')).toHaveCount(0);
    // From Home, where her room carries on, she closes it for everyone through her own session.
    const again = await homeRooms(a);
    const here = again.locator('.room-list-row').filter({ hasText: code });
    await expect(here).toContainText('Open here');
    await here.getByRole('button', { name: `Close room ${code}` }).click();
    await here.getByRole('group', { name: `Close room ${code}?` }).getByRole('button', { name: 'Close room', exact: true }).click();
    await expect(a.getByText('Closed the room for everyone. Your table is saved locally.')).toBeVisible();
    await expect(again.getByText('No open rooms on this server.')).toBeVisible();
    await expect(b.getByText('The host closed the room. Your latest table is saved locally.')).toBeVisible();
    await expect(a.locator('.home-project-open .history-badge.live')).toHaveCount(0);
  } finally {
    await first.close(); await second.close();
  }
});

test("a room that closes when its host leaves closes a minute after the host's connection is gone for good", async ({ browser, storageState }) => {
  test.setTimeout(150_000);
  const first = await browser.newContext({ storageState }), second = await browser.newContext({ storageState });
  const a = await first.newPage(), b = await second.newPage();
  try {
    await setUp(b, 'Bob');
    const code = `GONE-${Date.now()}`;
    await host(a, code, true);
    await join(b, code);
    // Alice closes her browser without leaving: Bob plays on for now, and is dropped once the minute is up.
    await first.close();
    await b.waitForTimeout(5000);
    await expect(b.locator('.connection-badge')).toHaveText('Live session');
    await expect(b.getByText('The host closed the room. Your latest table is saved locally.')).toBeVisible({ timeout: 90_000 });
    await expect(b.locator('.connection-badge')).toHaveText('Local workspace');
  } finally {
    await first.close(); await second.close();
  }
});
