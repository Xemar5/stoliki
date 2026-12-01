import { expect, test, type Page } from '@playwright/test';
import { applyCommand, projectSchema, validateProject, type Project } from '../../src/domain';
import { gameProject } from '../../src/gameProjects';

// Tidewater in the setup rounds: the host has placed their first hut and boardwalk, so their banner has End turn.
const host = { name: 'Player 1', color: '#b7cc91' };
const near = (a: { x: number; y: number }, b: { x: number; y: number }, d: number) => Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - d) < 1;
const setupRounds = (boardwalk = true) => {
  let p: Project = validateProject(projectSchema.parse(gameProject('tidewater', 'Tidewater Isles', '', host)));
  const named = (name: string) => p.components.find(component => component.name === name)!;
  const setup = p.popups!.find(popup => popup.componentId === named('Game setup').id)!;
  p = applyCommand(p, { type: 'call', name: 'gameSetup', popup: setup.id, args: ['Start placing', ['Start placing']], seed: 1 }, p.players[0].id);
  const points = (grid: string) => p.grids!.find(item => item.id === grid)!.points!;
  const corner = points('grid-corners')[0], edge = points('grid-edges').find(point => near(point, corner, 28))!;
  const top = (component: string) => p.instances.filter(item => item.stack === `${component.toLowerCase()}-crimson`).sort((a, b) => b.order - a.order)[0];
  p = applyCommand(p, { type: 'extractMove', id: top('Hut').id, x: corner.x, y: corner.y }, p.players[0].id);
  if (boardwalk) p = applyCommand(p, { type: 'extractMove', id: top('Boardwalk').id, x: edge.x, y: edge.y }, p.players[0].id);
  return p;
};
const storage = (p: Project) => ({ cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [
  { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [p] }) },
  { name: 'tablecraft.last-project', value: p.id },
  { name: 'tablecraft.settings.v1', value: JSON.stringify({ ...host, onboarded: true }) },
] }] });
const project = setupRounds();

test.use({ storageState: storage(project) });
const step = (page: Page) => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0].memory?.step);

test("Tidewater's End turn in the banner asks to pass the screen, as the turn tracker's does", async ({ page }) => {
  expect(project.memory).toMatchObject({ phase: 'placing', step: 1 });
  await page.goto('/');
  const curtain = page.locator('.privacy-curtain'), pill = page.locator('.turn-pill');
  const banner = page.locator('.table-popup[aria-label="Status"]').filter({ hasText: 'Move them if you like' });
  await expect(pill).toContainText("Player 1's turn");
  await banner.getByText('End turn', { exact: true }).click();
  await expect(curtain).toContainText("It's Player 2's turn");
  // Nothing has happened yet: the turn passes (and the setup rounds move on) once Player 2 takes the screen.
  await expect.poll(() => step(page)).toBe(1);
  // Back keeps the turn, and the pair can still be moved.
  await curtain.getByRole('button', { name: 'Back to the current player (keep the turn)' }).click();
  await expect(curtain).toHaveCount(0);
  await expect(pill).toContainText("Player 1's turn");
  await expect.poll(() => step(page)).toBe(1);
  await expect(banner).toBeVisible();
  // Ending it again and confirming passes the turn.
  await banner.getByText('End turn', { exact: true }).click();
  await curtain.getByRole('button', { name: "I'm Player 2. Let's play." }).click();
  await expect(pill).toContainText("Player 2's turn");
  await expect.poll(() => step(page)).toBe(2);
  await expect(page.locator('.table-popup[aria-label="Status"]').filter({ hasText: 'Your turn: place your first hut' })).toBeVisible();
});

test.describe('before the pair is down', () => {
  const locked = setupRounds(false);
  test.use({ storageState: storage(locked) });

  test("Tidewater locks the turn: End turn says why, and the turn can't be given to another seat", async ({ page }) => {
    expect(locked.settings.turnLock).toBe('Place a boardwalk on an edge beside your hut first.');
    await page.goto('/');
    const pill = page.locator('.turn-pill'), curtain = page.locator('.privacy-curtain');
    const end = pill.getByRole('button', { name: /End turn/ });
    await expect(end).toHaveAttribute('aria-disabled', 'true');
    await expect(end).toHaveAttribute('title', 'Place a boardwalk on an edge beside your hut first.');
    // (Playwright won't click an aria-disabled button by itself; people can. Notices may cover it, so click it directly.)
    await end.dispatchEvent('click');
    await expect(page.locator('.toast')).toContainText('Place a boardwalk on an edge beside your hut first.');
    await expect(curtain).toHaveCount(0);
    await page.getByRole('button', { name: /^Players/ }).click();
    await page.locator('[data-player-row]').nth(1).locator('button').nth(1).click();
    await expect(curtain).toHaveCount(0);
    await expect(pill).toContainText("Player 1's turn");
  });
});
