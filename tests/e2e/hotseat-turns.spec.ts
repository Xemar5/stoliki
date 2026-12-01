import { expect, test, type Page } from '@playwright/test';
import { wildwoodProject } from '../../src/wildwood';

test('at a shared screen with the turn tracker on, the screen follows the turn', async ({ page }) => {
  await page.goto('/');
  const curtain = page.locator('.privacy-curtain'), pill = page.locator('.turn-pill');
  const rows = page.locator('[data-player-row]');
  const players = () => page.getByRole('button', { name: /^Players/ }).click();
  // A row's second button (after the reorder grip) switches to its seat.
  const seat = (name: string) => rows.filter({ hasText: name }).locator('button').nth(1);

  // Without the turn tracker, switching seats is only a seat switch.
  await players();
  await seat('Player 2').click();
  await expect(curtain).toContainText('A little privacy for your next big move.');
  await curtain.getByRole('button', { name: "I'm Player 2. Let's play." }).click();
  await expect(curtain).toHaveCount(0);

  // Turning the tracker on starts the turn at the seat playing at the screen.
  await page.getByRole('button', { name: /^Table/ }).click();
  await page.getByLabel('Turn tracker').check({ force: true });
  await expect(pill).toContainText("Player 2's turn");
  await expect(pill.locator('.you-tag')).toBeVisible();
  await expect(curtain).toHaveCount(0);

  // Picking a seat gives it the turn; backing out keeps both.
  await players();
  await expect(page.locator('.playground-inspector .help-text').first()).toContainText('switching to a seat gives it the turn');
  await seat('Player 1').click();
  await expect(curtain).toContainText("It's Player 1's turn");
  await curtain.getByRole('button', { name: 'Back to the current player (keep the turn)' }).click();
  await expect(pill).toContainText("Player 2's turn");
  await seat('Player 1').click();
  await curtain.getByRole('button', { name: "I'm Player 1. Let's play." }).click();
  await expect(pill).toContainText("Player 1's turn");
  await expect(pill.locator('.you-tag')).toBeVisible();
  await expect(rows.filter({ hasText: 'Player 1' })).toContainText('Current turn');

  // A turn that moves without the screen (here, undoing End turn) brings the curtain up, with no way back.
  await pill.getByRole('button', { name: /End turn/ }).click();
  await curtain.getByRole('button', { name: "I'm Player 2. Let's play." }).click();
  await expect(pill).toContainText("Player 2's turn");
  await page.keyboard.press('Control+z');
  await expect(curtain).toContainText("It's Player 1's turn");
  await expect(curtain.getByRole('button', { name: /Back to the current player/ })).toHaveCount(0);
  await expect(pill).toContainText("Player 1's turn");
  await curtain.getByRole('button', { name: "I'm Player 1. Let's play." }).click();
  await expect(curtain).toHaveCount(0);
  await expect(pill.locator('.you-tag')).toBeVisible();
});

test.describe('a script ending the turn', () => {
  // Wildwood with the turn tracker on, its Gather amber button ending the turn instead, and onTurnStart noting whose
  // turn starts.
  const project = wildwoodProject();
  project.settings.turns = true;
  project.scripts![0].source = project.scripts![0].source.replace('function gatherAmber(button, player)\n',
    'function gatherAmber(button, player)\n  memory.presses = (memory.presses or 0) + 1\n  game.endTurn()\n  do return end\n')
    + '\nfunction onTurnStart(player) memory.started = player.name end\n';
  test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [
    { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [project] }) },
    { name: 'tablecraft.last-project', value: project.id },
    { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true }) },
  ] }] } });
  const memory = (page: Page) => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0].memory);

  test('works like End turn: the turn passes once the next player takes the screen, and Back keeps it', async ({ page }) => {
    await page.goto('/');
    const curtain = page.locator('.privacy-curtain'), pill = page.locator('.turn-pill');
    const gather = page.locator('[data-testid="table-piece"][aria-label="Gather amber"]');
    await expect(pill).toContainText("Player 1's turn");
    await gather.click();
    await expect(curtain).toContainText("It's Player 2's turn");
    await expect.poll(() => memory(page)).toMatchObject({ presses: 1 });
    expect((await memory(page)).started).toBeUndefined();
    await expect(pill).toContainText("Player 1's turn");
    // Back keeps the turn; what the script did stays.
    await curtain.getByRole('button', { name: 'Back to the current player (keep the turn)' }).click();
    await expect(curtain).toHaveCount(0);
    await expect(pill).toContainText("Player 1's turn");
    await expect(pill.locator('.you-tag')).toBeVisible();
    expect(await memory(page)).toMatchObject({ presses: 1 });
    // Taking the screen passes the turn, and onTurnStart runs.
    await gather.click();
    await curtain.getByRole('button', { name: "I'm Player 2. Let's play." }).click();
    await expect(pill).toContainText("Player 2's turn");
    await expect(pill.locator('.you-tag')).toBeVisible();
    await expect.poll(() => memory(page)).toMatchObject({ presses: 2, started: 'Player 2' });
  });
});
