import { expect, test, type Page } from '@playwright/test';
import { fillServer, pickSeat, settleJoin, setProfileName } from './liveSeat';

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
/** Goes Home (which leaves a live room) and opens the window of the rooms this browser opened. */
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

    // A room that stays open when Alice leaves: going Home leaves it, and Home lists it with Bob still in it.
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
    await expect(a.getByText('Left the live session. The latest table is saved locally.')).toBeVisible();
    const keptRow = rooms.locator('.room-list-row').filter({ hasText: kept });
    await expect(keptRow).toContainText('1 other player connected');
    await expect(keptRow).not.toContainText('Closes when you leave');
    await expect(rooms.locator('.room-list-row').filter({ hasText: code })).toHaveCount(0);
    await rejoin(a, keptRow);
    await expect(b.locator('.connection-badge')).toHaveText('Live session');
    // Then close it from Home: Bob is dropped and the list empties.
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

test("a room that closes when its host leaves outlasts the host's reload, so they can rejoin it from Home", async ({ browser, storageState }) => {
  const first = await browser.newContext({ storageState }), second = await browser.newContext({ storageState });
  const a = await first.newPage(), b = await second.newPage();
  try {
    await setUp(a, 'Alice');
    await setUp(b, 'Bob');
    const code = `RELOAD-${Date.now()}`;
    await host(a, code, true);
    await join(b, code);
    // A reload drops Alice's connection; the room waits a minute for her instead of closing at once.
    await a.reload();
    await expect(a.locator('.connection-badge')).toHaveText('Local workspace');
    const rooms = await homeRooms(a);
    const row = rooms.locator('.room-list-row').filter({ hasText: code });
    await expect(row).toContainText('Closes when you leave');
    await expect(row).toContainText('1 other player connected');
    await rejoin(a, row);
    await expect(b.locator('.connection-badge')).toHaveText('Live session');
    await expect(b.getByText('The host closed the room.')).toHaveCount(0);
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
