import { expect, test, type Page } from '@playwright/test';
import { pickSeat } from './liveSeat';
import { toggleHeader } from './headerMenus';

/** The table point at the middle of the view, read from the table's transform (the camera). */
const viewCentre = (page: Page) => page.evaluate(() => {
  const view = document.querySelector<HTMLElement>('.table-viewport')!, world = document.querySelector<HTMLElement>('.table-world')!;
  const matrix = new DOMMatrix(getComputedStyle(world).transform).inverse();
  const point = matrix.transformPoint(new DOMPoint(view.clientWidth / 2, view.clientHeight / 2));
  return { x: point.x, y: point.y, zoom: Math.hypot(matrix.inverse().a, matrix.inverse().b) };
});

test('players see each other’s cursors in their colours, and can follow each other’s camera', async ({ browser, storageState }) => {
  const first = await browser.newContext({ storageState }), second = await browser.newContext({ storageState });
  const a = await first.newPage(), b = await second.newPage();
  try {
    const code = `CURSORS-${Date.now()}`;
    for (const [page, host] of [[a, true], [b, false]] as const) {
      await page.goto('/');
      await page.getByRole('button', { name: 'Host online', exact: true }).click();
      await page.getByLabel('SpaceTimeDB server', { exact: true }).fill(process.env.STOLIKI_TEST_SERVER ?? 'http://127.0.0.1:3000');
      await page.getByLabel('Database name', { exact: true }).fill(process.env.STOLIKI_TEST_DATABASE ?? 'stoliki-studio');
      await page.getByLabel('Room code', { exact: true }).fill(code);
      await page.getByRole('button', { name: host ? 'Host this table' : 'Join room', exact: true }).click();
      if (host) await expect(page.locator('.connection-badge')).toHaveText('Live session', { timeout: 20000 });
      else await pickSeat(page, { seat: 'Player 2' });
    }
    const hostSeat = await a.locator('.seat-marker.active').getAttribute('data-seat-id');
    // The host's seat as the guest's Players tab shows it: its name and colour.
    await b.locator('.inspector-tabs').getByRole('button', { name: /Players/ }).click();
    const hostRow = b.locator(`[data-player-row="${hostSeat}"]`);
    const hostName = await hostRow.locator('.player-row-name').evaluate(element => element.childNodes[0].textContent);
    const hostColor = await hostRow.locator('.mini-avatar').evaluate(element => getComputedStyle(element).backgroundColor);

    // The host points at the table: the guest sees that cursor, in the host's colour and with their name.
    const view = (await a.locator('.table-viewport').boundingBox())!;
    await a.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
    await a.mouse.move(view.x + view.width / 2 + 40, view.y + view.height / 2 + 30, { steps: 4 });
    const cursor = b.locator(`.player-cursor[data-cursor-player="${hostSeat}"]`);
    await expect(cursor).toBeVisible({ timeout: 10000 });
    expect(await cursor.locator('path').evaluate(element => getComputedStyle(element).fill)).toBe(hostColor);
    await expect(cursor.locator('.player-cursor-name')).toHaveText(hostName!);
    // It sits where the host points, on the guest's own (differently placed) camera too.
    const point = await a.evaluate(([x, y]) => {
      const world = document.querySelector<HTMLElement>('.table-world')!, rect = document.querySelector<HTMLElement>('.table-viewport')!.getBoundingClientRect();
      const local = new DOMMatrix(getComputedStyle(world).transform).inverse().transformPoint(new DOMPoint(x - rect.left, y - rect.top));
      return { x: local.x, y: local.y };
    }, [view.x + view.width / 2 + 40, view.y + view.height / 2 + 30]);
    await expect.poll(async () => cursor.evaluate(element => [parseFloat((element as HTMLElement).style.left), parseFloat((element as HTMLElement).style.top)]))
      .toEqual([expect.closeTo(point.x, 0), expect.closeTo(point.y, 0)]);

    // Visibility → Player names on cursors hides the names (on that screen only).
    await toggleHeader(b, 'Player names on cursors');
    await expect(cursor.locator('.player-cursor-name')).toHaveCount(0);
    await toggleHeader(b, 'Player names on cursors');
    await expect(cursor.locator('.player-cursor-name')).toHaveCount(1);

    // The pointer leaves the table: the cursor goes.
    await a.mouse.move(view.x + view.width / 2, view.y - 40);
    await expect(cursor).toHaveCount(0);

    // In the Players tab the guest follows the host's camera: the host zooms, the guest's view goes along.
    const follow = b.getByRole('button', { name: /^Follow .+'s camera$/ });
    await expect(follow).toHaveCount(1);
    await follow.click();
    await expect(b.locator('.follow-frame')).toBeVisible();
    await expect(b.locator('.follow-label')).toContainText('Following');
    await a.locator('.table-viewport').hover({ position: { x: 200, y: 160 } });
    const zoomBefore = (await viewCentre(a)).zoom;
    await a.mouse.wheel(0, -400);
    await a.mouse.wheel(0, -400);
    // Wheel zooming renders after the event; read the host's camera once both steps (8% each) are on its screen.
    await expect.poll(async () => (await viewCentre(a)).zoom).toBeCloseTo(zoomBefore * 1.08 ** 2, 3);
    const hostView = await viewCentre(a);
    await expect.poll(async () => { const guest = await viewCentre(b); return [Math.round(guest.x), Math.round(guest.y), Math.round(guest.zoom * 100)]; }, { timeout: 10000 })
      .toEqual([Math.round(hostView.x), Math.round(hostView.y), Math.round(hostView.zoom * 100)]);

    // Moving the camera yourself stops following.
    await b.locator('.table-viewport').hover({ position: { x: 300, y: 200 } });
    await b.mouse.wheel(0, 300);
    await expect(b.locator('.follow-frame')).toHaveCount(0);
    await expect(b.getByRole('button', { name: /^Follow .+'s camera$/ })).toHaveAttribute('aria-pressed', 'false');
  } finally { await first.close(); await second.close(); }
});
