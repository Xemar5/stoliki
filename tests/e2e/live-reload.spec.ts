import { expect, test } from '@playwright/test';
import { fillServer, pickSeat } from './liveSeat';

test('reloading the page rejoins the live room in the same seat, and only leaving on purpose ends it', async ({ browser, storageState }) => {
  const first = await browser.newContext({ storageState }), second = await browser.newContext({ storageState });
  const host = await first.newPage(), guest = await second.newPage();
  try {
    const code = `RELOAD-${Date.now()}`;
    await host.goto('/');
    await host.getByRole('button', { name: 'Host online', exact: true }).click();
    await fillServer(host);
    await host.getByLabel('Room code', { exact: true }).fill(code);
    // The room closes when its host leaves (the default), which a reload must not count as.
    await expect(host.getByRole('checkbox', { name: /Close the room when I leave/ })).toBeChecked();
    await host.getByRole('button', { name: 'Host this table', exact: true }).click();
    await expect(host.locator('.connection-badge')).toHaveText('Live session', { timeout: 20000 });
    await expect(host.locator('.seat-marker.active')).toHaveAttribute('data-seat-id', 'player-1');

    await guest.goto('/');
    await guest.getByRole('link', { name: 'Tablecraft home' }).click();
    await guest.getByRole('button', { name: 'Join a table', exact: true }).click();
    await fillServer(guest);
    await guest.getByLabel('Room code', { exact: true }).fill(code);
    await guest.getByRole('button', { name: 'Join room', exact: true }).click();
    await pickSeat(guest, { seat: 'Player 2' });
    await expect(guest.locator('.seat-marker.active')).toHaveAttribute('data-seat-id', 'player-2');

    // F5 (or the dev server reloading the page): back in the room, in the same seat, with no seat picker.
    await host.reload();
    await expect(host.locator('.connection-badge')).toHaveText('Live session', { timeout: 20000 });
    await expect(host.locator('.seat-marker.active')).toHaveAttribute('data-seat-id', 'player-1');
    await expect(host.getByRole('dialog').filter({ hasText: 'Pick your seat' })).toHaveCount(0);
    // The room stayed open for the guest, who sees the host seated again.
    await expect(guest.locator('.connection-badge')).toHaveText('Live session');
    await guest.getByRole('button', { name: /^Players/ }).click();
    await expect(guest.locator('[data-player-row="player-1"]')).toContainText('Taken by another player');

    await guest.reload();
    await expect(guest.locator('.connection-badge')).toHaveText('Live session', { timeout: 20000 });
    await expect(guest.locator('.seat-marker.active')).toHaveAttribute('data-seat-id', 'player-2');

    // Moves still go through after both reloads.
    const piece = host.locator('.table-piece').filter({ has: host.locator('.stack-count') }).first();
    const id = await piece.getAttribute('data-piece-id');
    const before = (await guest.locator(`[data-piece-id="${id}"]`).boundingBox())!;
    const from = (await piece.boundingBox())!;
    await host.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await host.mouse.down(); await host.mouse.move(from.x + from.width / 2 + 120, from.y + from.height / 2 + 40, { steps: 8 }); await host.mouse.up();
    await expect.poll(async () => (await guest.locator(`[data-piece-id="${id}"]`).boundingBox())!.x).not.toBeCloseTo(before.x, 0);

    // Leaving on purpose closes the room, and a reload after that stays local.
    await host.getByRole('button', { name: 'Live session', exact: true }).click();
    await host.getByRole('button', { name: 'Leave & close the room', exact: true }).click();
    await expect(host.locator('.connection-badge')).toHaveText('Local workspace');
    await expect(guest.locator('.connection-badge')).toHaveText('Local workspace', { timeout: 20000 });
    await host.reload();
    await host.waitForTimeout(1500);
    await expect(host.locator('.connection-badge')).toHaveText('Local workspace');
    expect(await host.evaluate(() => sessionStorage.getItem('tablecraft.live-room'))).toBeNull();
  } finally {
    await first.close(); await second.close();
  }
});
