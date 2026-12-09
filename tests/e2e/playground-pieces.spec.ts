import { expect, test, type Page } from '@playwright/test';
import { setHeader } from './headerMenus';
import { savedWorkspace } from './savedWorkspace';
import { wildwoodProject } from '../../src/wildwood';

const rows = (page: Page) => page.locator('#playground-pieces-panel').locator('button.layer-row');

test('the playground pieces panel lists table pieces and selects them with click, Ctrl-click and Shift-click', async ({ page }) => {
  await page.goto('/');
  const panel = page.locator('#playground-pieces-panel');
  const count = await page.locator('.table-piece').count();
  await expect(rows(page)).toHaveCount(count);
  await expect(panel.locator('.panel-heading')).toContainText(String(count));

  const first = rows(page).nth(0), second = rows(page).nth(1), fourth = rows(page).nth(3);
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /Selection/ }).first()).toHaveClass(/active/);
  await expect(page.locator('.table-piece.selected')).toHaveCount(1);

  await second.click({ modifiers: ['Control'] });
  await expect(page.locator('.table-piece.selected')).toHaveCount(2);
  await second.click({ modifiers: ['Control'] });
  await expect(page.locator('.table-piece.selected')).toHaveCount(1);

  await first.click();
  await fourth.click({ modifiers: ['Shift'] });
  await expect(page.locator('.table-piece.selected')).toHaveCount(4);
  for (const index of [0, 1, 2, 3]) await expect(rows(page).nth(index)).toHaveAttribute('aria-pressed', 'true');

  await page.locator('.table-viewport').click({ position: { x: 5, y: 5 } });
  await expect(rows(page).and(page.locator('.active'))).toHaveCount(0);
  await page.locator('.table-piece:not(.locked)').first().click();
  await expect(rows(page).and(page.locator('.active'))).toHaveCount(1);

  const stack = panel.getByRole('button', { name: /stack of/ }).first();
  const size = Number((await stack.getAttribute('aria-label'))!.match(/stack of (\d+)/)![1]);
  await stack.click();
  await expect(page.locator('.table-piece.selected')).toHaveCount(1);
  const name = (await stack.getAttribute('aria-label'))!.split(',')[0];
  await panel.getByRole('button', { name: `Expand ${name} stack`, exact: true }).click();
  await expect(rows(page)).toHaveCount(count + size);
  const member = stack.locator('xpath=../following-sibling::div[1]').locator('button.layer-row');
  await member.click();
  await expect(member).toHaveAttribute('aria-pressed', 'true');
  await expect(stack).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('heading', { name: /selected/ }).first()).toBeVisible();

  const locked = panel.getByRole('button', { name: /, locked$/ });
  await expect(locked).toHaveCount(1);
  await locked.click();
  await expect(page.locator('.table-piece.locked.selected')).toHaveCount(1);
});

test('dragging rows or Alt+Up/Down rearranges render order, moving a piece with what it holds as one block', async ({ page }) => {
  await page.goto('/');
  const panel = page.locator('#playground-pieces-panel');
  type Saved = { instances: { id: string; holder: string | null; stack: string | null; parent?: string; empty?: object; componentId: string }[]; components: { id: string; kind: string }[] };
  const saved = () => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0]) as Promise<Saved>;
  // Bottom-to-top table units (stacks once; boards always render underneath).
  const units = async () => {
    const p = await saved();
    return [...new Set(p.instances.filter(i => !i.holder && !i.empty && p.components.find(c => c.id === i.componentId)!.kind !== 'board').map(i => i.stack ?? i.id))];
  };
  const tokens = panel.getByRole('button', { name: 'Amber token', exact: true });
  await tokens.nth(0).click();
  await tokens.nth(1).click({ modifiers: ['Control'] });
  await panel.hover();
  await page.keyboard.press('g');
  const group = panel.getByRole('button', { name: /^Empty piece Empty 1, holding 2 pieces/ });
  await expect(group).toBeVisible();
  const members = async () => (await saved()).instances.filter(i => i.parent).map(i => i.id);
  const grouped = await members();
  const contiguous = async () => {
    const order = await units(), at = grouped.map(id => order.indexOf(id)).sort((a, b) => a - b);
    return at[1] - at[0];
  };

  // Alt+Down moves the empty piece below the next row at its level, with what it holds, as one block.
  const labels = () => panel.locator('[role=treeitem][aria-level="1"] button.layer-row').evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label')));
  const before = await labels();
  const index = before.findIndex(label => label?.startsWith('Empty piece Empty 1'));
  await group.focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(async () => (await labels()).findIndex(label => label?.startsWith('Empty piece Empty 1'))).toBe(index + 1);
  await expect(group).toBeFocused();
  expect(await contiguous()).toBe(1);
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(labels).toEqual(before);

  // Dropping the die on the top edge of the empty piece's row places it just above it and what it holds, outside it.
  const dieRow = panel.getByRole('button', { name: /^Spirit die/ });
  await dieRow.dragTo(group, { targetPosition: { x: 20, y: 2 } });
  await expect.poll(async () => {
    const order = await units(), p = await saved();
    const dieId = p.instances.find(i => p.components.find(c => c.id === i.componentId)?.kind === 'dice')!.id;
    return order.indexOf(dieId) - Math.max(...grouped.map(id => order.indexOf(id)));
  }).toBe(1);
  // Dropping on the middle of its row puts the die inside it.
  await dieRow.dragTo(group);
  await expect(panel.getByRole('button', { name: /^Empty piece Empty 1, holding 3 pieces/ })).toBeVisible();
});

test.describe('pieces in hands', () => {
  // Wildwood, whose deck is held by the Spirit cards empty piece.
  const wildwood = wildwoodProject();
  const deckTop = wildwood.instances.filter(item => item.stack === 'starter-deck').sort((a, b) => b.order - a.order)[0];
  test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [
    { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [wildwood] }) },
    { name: 'tablecraft.last-project', value: wildwood.id },
    { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true }) },
  ] }] } });

test('a card drawn to a hand keeps its parent, listed for game masters only, and goes back to it when played', async ({ page }) => {
  await page.goto('/');
  const panel = page.locator('#playground-pieces-panel');
  const inHand = panel.locator('.playground-piece.in-hand');
  // A draft opens in game master mode.
  await page.locator(`.table-piece[data-piece-id="${deckTop.id}"]`).hover();
  await page.keyboard.press('1');
  await expect(page.locator('.hand-card')).toHaveCount(1);
  const id = (await page.locator('.hand-card').first().getAttribute('data-hand-id'))!;
  await expect.poll(async () => (await savedWorkspace(page)).projects[0].instances.find(item => item.id === id))
    .toMatchObject({ holder: 'player-1', parent: 'group-spirits' });
  // Game masters see it under its parent, marked with a hand and its own background.
  await expect(inHand).toHaveCount(1);
  await expect(inHand).toHaveAttribute('aria-level', '2');
  await expect(inHand.locator('button.layer-row')).toHaveAttribute('aria-label', /, in your hand$/);
  await expect(inHand.locator('.playground-piece-held')).toBeVisible();
  expect(await inHand.evaluate(row => getComputedStyle(row).backgroundColor)).not.toBe(await panel.locator('.playground-piece:not(.in-hand):not(.piece-group)').first().evaluate(row => getComputedStyle(row).backgroundColor));
  // It's listed under its parent's row (at the level of what that holds).
  const labels = await panel.locator('[role=treeitem] button.layer-row').evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label') ?? ''));
  expect(labels.findIndex(label => label.endsWith(', in your hand'))).toBeGreaterThan(labels.findIndex(label => label.startsWith('Empty piece Spirit cards')));
  await page.screenshot({ path: test.info().outputPath('held-in-group.png'), clip: (await panel.boundingBox())! });
  // Out of game master mode, the hierarchy lists table pieces only.
  await setHeader(page, 'Game master mode', false);
  await expect(inHand).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /^Empty piece Spirit cards/ })).toBeVisible();
  await setHeader(page, 'Game master mode', true);
  await expect(inHand).toHaveCount(1);
  // Played back onto the table, its parent holds it again.
  const from = (await page.locator('.hand-card').first().boundingBox())!, viewport = (await page.locator('.table-viewport').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(viewport.x + viewport.width * .7, viewport.y + viewport.height * .6, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await savedWorkspace(page)).projects[0].instances.find(item => item.id === id))
    .toMatchObject({ holder: null, parent: 'group-spirits' });
  await expect(inHand).toHaveCount(0);
});
});
