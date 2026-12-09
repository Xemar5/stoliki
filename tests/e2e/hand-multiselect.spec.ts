import { expect, test, type Page } from '@playwright/test';
import { wildwoodProject } from '../../src/wildwood';
import { savedWorkspace } from './savedWorkspace';

// Wildwood: its face-down deck, and three face-up spirit cards on the table.
const project = wildwoodProject();
const kindOf = (id: string) => project.components.find(component => component.id === id)?.kind;
const deckTop = project.instances.filter(item => item.stack === 'starter-deck').sort((a, b) => b.order - a.order)[0];
const looseCard = project.instances.find(item => kindOf(item.componentId) === 'card' && !item.stack && !item.hidden && !item.holder)!;
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [
  { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [project] }) },
  { name: 'tablecraft.last-project', value: project.id },
  { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true }) },
] }] } });

const saved = async (page: Page) => (await savedWorkspace(page)).projects[0];
const piece = async (page: Page, id: string) => (await saved(page)).instances.find(item => item.id === id)!;
/** Your table hand's cards, at your seat. They overlap, so they're clicked near their left edge. */
const mini = (page: Page) => page.locator('[data-seat-id="player-1"] [data-mini-id]');
const edge = { position: { x: 5, y: 14 } };
async function drawThree(page: Page) {
  await page.goto('/');
  await page.locator(`.table-piece[data-piece-id="${deckTop.id}"]`).hover();
  await page.keyboard.press('3');
  await expect(mini(page)).toHaveCount(3);
  await page.mouse.move(5, 5);
  return mini(page).evaluateAll(cards => cards.map(card => card.getAttribute('data-mini-id')!));
}

test('your table hand’s cards select with click, Shift-click and Ctrl-click, with table pieces, and show the table’s ring and stacking badges', async ({ page }) => {
  const ids = await drawThree(page);
  const card = (n: number) => mini(page).nth(n), tray = (n: number) => page.locator(`.hand-card[data-hand-id="${ids[n]}"]`);
  await card(0).click(edge);
  await expect(card(0)).toHaveClass(/hand-selected/);
  // The table's selection ring.
  expect(await card(0).evaluate(element => getComputedStyle(element).outlineColor)).toBe('rgb(137, 169, 105)');
  // Shift-click selects from the last card clicked; Ctrl-click toggles one.
  await card(2).click({ ...edge, modifiers: ['Shift'] });
  for (const n of [0, 1, 2]) await expect(card(n)).toHaveClass(/hand-selected/);
  await card(1).click({ ...edge, modifiers: ['Control'] });
  await expect(card(1)).not.toHaveClass(/hand-selected/);
  // The tray shows the same cards selected.
  await expect(tray(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(tray(1)).toHaveAttribute('aria-pressed', 'false');

  // A table piece joins them with Ctrl-click, and stays when Ctrl-click adds a card in the tray.
  const table = page.locator(`.table-piece[data-piece-id="${looseCard.id}"]`);
  await table.click({ modifiers: ['Control'] });
  await expect(table).toHaveClass(/selected/);
  await tray(1).click({ modifiers: ['Control'] });
  await expect(table).toHaveClass(/selected/);
  await expect(card(1)).toHaveClass(/hand-selected/);
  // Every piece shows where stacking puts it, in the order picked: hand cards too.
  const badges = page.locator('[data-seat-id="player-1"] .hand-order-badge');
  await expect(badges).toHaveCount(3);
  await expect(card(0).locator('[data-testid="stack-order"]')).toContainText('1');
  await expect(card(2).locator('[data-testid="stack-order"]')).toContainText('2');
  await expect(table.locator('[data-testid="stack-order"]')).toContainText('3');
  await expect(card(1).locator('[data-testid="stack-order"]')).toContainText('4');
  await expect(tray(1).locator('[data-testid="stack-order"]')).toContainText('4');
  await page.screenshot({ path: test.info().outputPath('mixed-selection.png') });

  // G stacks them all where the table piece is, in that order.
  await page.mouse.move(5, 5);
  await page.keyboard.press('g');
  await expect.poll(async () => {
    const p = await saved(page), stack = p.instances.find(item => item.id === looseCard.id)!.stack;
    return stack ? p.instances.filter(item => item.stack === stack).sort((a, b) => a.order - b.order).map(item => item.id) : [];
  }).toEqual([ids[0], ids[2], looseCard.id, ids[1]]);
  await expect(mini(page)).toHaveCount(0);
});

test('dragging a selected hand card drags the whole selection: cards land where it’s dropped, table pieces move with it', async ({ page }) => {
  const ids = await drawThree(page);
  const card = (n: number) => mini(page).nth(n);
  await card(0).click(edge);
  await card(1).click({ ...edge, modifiers: ['Control'] });
  await page.locator(`.table-piece[data-piece-id="${looseCard.id}"]`).click({ modifiers: ['Control'] });
  const before = await piece(page, looseCard.id);
  const from = (await card(1).boundingBox())!, viewport = (await page.locator('.table-viewport').boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(viewport.x + viewport.width * .3, viewport.y + viewport.height * .3, { steps: 10 });
  // The drag says how many pieces it carries, and the table piece follows the pointer.
  await expect(page.locator('.hand-drag-count')).toHaveText('3');
  await expect(card(0)).toHaveClass(/mini-drag-source/);
  // Alt passes over stacks, so they land on the table.
  await page.keyboard.down('Alt');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(async () => [(await piece(page, ids[0])).holder, (await piece(page, ids[1])).holder, (await piece(page, ids[2])).holder])
    .toEqual([null, null, 'player-1']);
  const after = await piece(page, looseCard.id);
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(50);
  await expect(mini(page)).toHaveCount(1);
});

test('dragging a table piece carries your selected hand cards, into the hand tray too, and a card drawn off a selected stack leaves the selection', async ({ page }) => {
  const ids = await drawThree(page);
  const table = page.locator(`.table-piece[data-piece-id="${looseCard.id}"]`);
  await table.click();
  await mini(page).nth(2).click({ ...edge, modifiers: ['Control'] });
  await expect(table).toHaveClass(/selected/);
  const box = (await table.boundingBox())!, tray = (await page.locator('.hand-tray').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(tray.x + tray.width / 2, tray.y + tray.height / 2, { steps: 10 });
  await expect(mini(page).nth(2)).toHaveClass(/mini-drag-source/);
  await page.mouse.up();
  await expect.poll(async () => (await saved(page)).instances.filter(item => item.holder === 'player-1').map(item => item.id).sort())
    .toEqual([...ids, looseCard.id].sort());

  // Drawing off a selected stack keeps the stack selected, not the card drawn, so dragging that card takes it alone.
  const deck = page.locator(`.table-piece[data-piece-id="${(await saved(page)).instances.filter(item => item.stack === 'starter-deck').sort((a, b) => b.order - a.order)[0].id}"]`);
  await deck.click();
  await deck.hover();
  await page.keyboard.press('1');
  await expect(page.locator('.hand-card')).toHaveCount(5);
  const drawn = (await saved(page)).instances.filter(item => item.holder === 'player-1').sort((a, b) => b.order - a.order)[0];
  await expect(page.locator(`.hand-card[data-hand-id="${drawn.id}"]`)).toHaveAttribute('aria-pressed', 'false');
  const top = (await saved(page)).instances.filter(item => item.stack === 'starter-deck').sort((a, b) => b.order - a.order)[0];
  await expect(page.locator(`.table-piece[data-piece-id="${top.id}"]`)).toHaveClass(/selected/);
});
