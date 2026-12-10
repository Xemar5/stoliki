import { expect, test, type Locator, type Page } from '@playwright/test';
import { starterTable } from '../fixtures';
import { setHeader } from './headerMenus';
import { savedWorkspace } from './savedWorkspace';

type Saved = { id: string; x: number; y: number; flipped?: boolean; parent?: string; combine?: true; empty?: { name: string; behavior?: Record<string, unknown>; boxSelect?: true } };
const saved = async (page: Page) => (await savedWorkspace(page)).projects[0] as { instances: Saved[] };
const pieceAt = async (page: Page, id: string) => (await saved(page)).instances.find(item => item.id === id);
/** A piece's face and the layers of its parts, in drawing order (bottom first). */
const layers = (target: Locator) => target.evaluate(element => [...element.children].map(child => child.classList.contains('face-parts') ? 'parts' : child.classList.contains('component-face') ? 'face' : child.className));
const centre = async (target: Locator) => { const box = (await target.boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await page.mouse.up();
}
/** Picks the first two amber tokens in the Pieces panel and wraps them in an empty piece (G over the panel). */
async function wrapTwoTokens(page: Page) {
  await page.goto('/');
  // Drafts start in game master mode; this is standard play.
  await setHeader(page, 'Game master mode', false);
  const panel = page.locator('#playground-pieces-panel');
  const tokens = panel.getByRole('button', { name: /^Amber token/ });
  await tokens.nth(0).click();
  await tokens.nth(1).click({ modifiers: ['Control'] });
  await panel.hover();
  await page.keyboard.press('g');
  await expect(panel.getByRole('button', { name: /^Empty piece Empty 1, holding 2 pieces/ })).toBeVisible();
  const project = await saved(page), empty = project.instances.find(item => item.empty)!;
  const ids = project.instances.filter(item => item.parent === empty.id).map(item => item.id);
  expect(ids).toHaveLength(2);
  return { panel, empty: empty.id, ids };
}

test('an empty piece wraps pieces, takes them along when dragged, has its own behaviour settings and unwraps', async ({ page }) => {
  const { empty, ids } = await wrapTwoTokens(page);
  const inspector = page.locator('.selected-inspector');
  await expect(inspector.locator('h3')).toHaveText('Empty piece selected');
  await expect(inspector.getByRole('textbox', { name: 'Empty piece name' })).toHaveValue('Empty 1');
  // Selected, it shows a dashed box round what it holds; dragging it takes them along.
  const box = page.locator(`.table-piece.empty-piece[data-piece-id="${empty}"]`);
  await expect(box).toHaveClass(/selected/);
  const before = await Promise.all(ids.map(id => pieceAt(page, id)));
  await drag(page, await centre(box), 60, 30);
  await expect.poll(async () => (await pieceAt(page, ids[0]))!.x).not.toBe(before[0]!.x);
  const after = await Promise.all(ids.map(id => pieceAt(page, id)));
  expect(after[1]!.x - before[1]!.x).toBeCloseTo(after[0]!.x - before[0]!.x, 3);
  expect(after[1]!.y - before[1]!.y).toBeCloseTo(after[0]!.y - before[0]!.y, 3);

  // It copies the topmost piece's Behavior settings, or keeps its own.
  await expect(inspector.getByLabel('Copy settings from')).toBeVisible();
  await inspector.getByLabel('Empty piece behavior').selectOption('own');
  await expect.poll(async () => (await pieceAt(page, empty))!.empty!.behavior).toBeTruthy();
  await inspector.locator('.toggle-row', { hasText: 'Can be put in hand' }).click();
  await expect.poll(async () => (await pieceAt(page, empty))!.empty!.behavior!.hand).toBe(false);

  // Unwrapping takes its pieces out, and it goes.
  await page.getByRole('button', { name: 'Unwrap selected pieces', exact: true }).click();
  await expect.poll(async () => await pieceAt(page, empty)).toBeUndefined();
  for (const id of ids) expect((await pieceAt(page, id))!.parent).toBeUndefined();
});

test('a box selection passes over an empty piece, catching what it holds, until it is set to pick it', async ({ page }) => {
  const { empty, ids } = await wrapTwoTokens(page);
  const toggle = page.locator('.selected-inspector .toggle-row', { hasText: 'Box selection picks it' });
  await expect(toggle.locator('input')).not.toBeChecked();
  // A box from just above and left of the two tokens to just below and right of them.
  const boxOver = async () => {
    const boxes = await Promise.all(ids.map(id => page.locator(`.table-piece[data-piece-id="${id}"]`).boundingBox()));
    const left = Math.min(...boxes.map(b => b!.x)), top = Math.min(...boxes.map(b => b!.y));
    const right = Math.max(...boxes.map(b => b!.x + b!.width)), bottom = Math.max(...boxes.map(b => b!.y + b!.height));
    await page.locator('.table-viewport').click({ position: { x: 5, y: 5 } });
    await expect(page.locator('.table-piece.selected')).toHaveCount(0);
    await page.mouse.move(left - 12, top - 12);
    await page.mouse.down();
    await page.mouse.move(right + 6, bottom + 6, { steps: 6 });
    await expect(page.locator('.selection-marquee')).toBeVisible();
    await page.mouse.up();
  };
  await boxOver();
  for (const id of ids) await expect(page.locator(`.table-piece[data-piece-id="${id}"]`)).toHaveClass(/selected/);
  await expect(page.locator(`.table-piece[data-piece-id="${empty}"]`)).not.toHaveClass(/selected/);

  // Switched on, the box picks the empty piece too.
  await page.locator('#playground-pieces-panel').getByRole('button', { name: /^Empty piece Empty 1/ }).click();
  await toggle.click();
  await expect.poll(async () => (await pieceAt(page, empty))?.empty).toMatchObject({ boxSelect: true });
  await boxOver();
  await expect(page.locator(`.table-piece[data-piece-id="${empty}"]`)).toHaveClass(/selected/);
  for (const id of ids) await expect(page.locator(`.table-piece[data-piece-id="${id}"]`)).toHaveClass(/selected/);
});

test('Combine and Separate are among the Selection tab’s actions and in the right-click menu of a piece holding others', async ({ page }) => {
  const { empty, ids } = await wrapTwoTokens(page);
  const actions = page.locator('.selected-inspector .action-grid');
  await actions.getByRole('button', { name: 'Combine', exact: true }).click();
  await expect.poll(async () => (await pieceAt(page, empty))!.combine).toBe(true);
  await expect(actions.getByRole('button', { name: 'Separate', exact: true })).toBeVisible();

  // Right-clicking one of its parts opens its menu, which separates it.
  const menu = page.getByRole('toolbar', { name: /^Actions for / });
  await page.keyboard.press('Escape');
  await page.locator(`.table-piece[data-piece-id="${empty}"] [data-part-id="${ids[0]}"]`).click({ button: 'right' });
  await menu.getByRole('button', { name: 'Separate', exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await pieceAt(page, empty))!.combine).toBeUndefined();

  // A piece holding nothing has neither.
  await page.keyboard.press('Escape');
  await page.locator(`.table-piece[data-piece-id="${ids[0]}"]`).click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('button', { name: /^(Combine|Separate)$/ })).toHaveCount(0);
});

test('a combined piece is picked, outlined and dragged as one, and its parts stay reachable in the Pieces panel', async ({ page }) => {
  const { panel, empty, ids } = await wrapTwoTokens(page);
  await page.locator('.selected-inspector .action-grid').getByRole('button', { name: 'Combine', exact: true }).click();
  await expect.poll(async () => (await pieceAt(page, empty))!.combine).toBe(true);
  // Its row is tinted and folded; opened, it lists its parts, tinted too.
  const root = panel.locator('.playground-piece.combined-root');
  await expect(root).toHaveCount(1);
  await expect(panel.locator('.playground-piece.combined-part')).toHaveCount(0);
  await root.locator('.tree-disclosure').click();
  await expect(panel.locator('.playground-piece.combined-part')).toHaveCount(2);

  // On the table its parts are drawn as part of it: clicking one picks the combined piece, with one outline round all.
  await page.keyboard.press('Escape');
  const piece = page.locator(`.table-piece[data-piece-id="${empty}"]`), part = piece.locator(`[data-part-id="${ids[1]}"]`);
  await expect(piece.locator('.face-part')).toHaveCount(2);
  await part.click();
  await expect(piece).toHaveClass(/selected/);
  await expect(page.locator('.selected-inspector h3')).toHaveText('Empty piece selected');
  const before = await Promise.all(ids.map(id => pieceAt(page, id)));
  await drag(page, await centre(part), 50, 40);
  await expect.poll(async () => (await pieceAt(page, ids[1]))!.x).not.toBe(before[1]!.x);
  const after = await Promise.all(ids.map(id => pieceAt(page, id)));
  expect(after[0]!.x - before[0]!.x).toBeCloseTo(after[1]!.x - before[1]!.x, 3);

  // Picked in the panel, a part is a piece of its own again for as long as it's selected, and moves alone.
  await panel.locator('.playground-piece.combined-part .layer-row').first().click();
  const own = (await page.locator('.table-piece.selected').getAttribute('data-piece-id'))!;
  expect(ids).toContain(own);
  const other = ids.find(id => id !== own)!, otherBefore = (await pieceAt(page, other))!;
  // (Up: the hand tray is just below the tokens.)
  await drag(page, await centre(page.locator(`.table-piece[data-piece-id="${own}"]`)), 0, -60);
  await expect.poll(async () => (await pieceAt(page, own))!.y).toBeLessThan(after[ids.indexOf(own)]!.y - 20);
  expect((await pieceAt(page, other))!.x).toBe(otherBefore.x);
});

test.describe('dragging under', () => {
  // A token lying on a face-up card (tokens come later in table order, so it's on top).
  const project = starterTable();
  const cards = project.instances.filter(item => !item.stack && project.components.find(c => c.id === item.componentId)?.kind === 'card');
  const card = cards[0], token = project.instances.find(item => project.components.find(c => c.id === item.componentId)?.kind === 'token')!;
  token.x = card.x; token.y = card.y;
  test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [
    { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [project] }) },
    { name: 'tablecraft.last-project', value: project.id },
    { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true, stackDragTakesTop: false }) },
  ] }] } });

  test('a selected piece drags from under another, and a click that doesn’t move picks the one on top', async ({ page }) => {
    await page.goto('/');
    await setHeader(page, 'Game master mode', false);
    const cardPiece = page.locator(`.table-piece[data-piece-id="${card.id}"]`), tokenPiece = page.locator(`.table-piece[data-piece-id="${token.id}"]`);
    // The card's top edge is clear of the token.
    const cardBox = (await cardPiece.boundingBox())!;
    await page.mouse.click(cardBox.x + cardBox.width / 2, cardBox.y + 8);
    await expect(cardPiece).toHaveClass(/selected/);
    // Pressing the token over it drags the card, which stays selected; the token stays put.
    await drag(page, await centre(tokenPiece), 70, 20);
    await expect.poll(async () => (await pieceAt(page, card.id))!.x).toBeGreaterThan(card.x + 30);
    expect((await pieceAt(page, token.id))!.x).toBe(token.x);
    await expect(cardPiece).toHaveClass(/selected/);
    await expect(tokenPiece).not.toHaveClass(/selected/);
    // A click on the token without moving picks it.
    await page.mouse.click(...Object.values(await centre(tokenPiece)) as [number, number]);
    await expect(tokenPiece).toHaveClass(/selected/);
    await expect(cardPiece).not.toHaveClass(/selected/);
  });
});

test('a combined piece goes into a hand as one piece showing its parts, and comes back with them round it', async ({ page }) => {
  const { empty, ids } = await wrapTwoTokens(page);
  await page.locator('.selected-inspector .action-grid').getByRole('button', { name: 'Combine', exact: true }).click();
  await expect.poll(async () => (await pieceAt(page, empty))!.combine).toBe(true);
  const before = await Promise.all([empty, ...ids].map(id => pieceAt(page, id)));
  await page.locator('.selected-inspector').getByRole('button', { name: /^Draw to hand/ }).click();
  // In the hand it's one card, its parts drawn on it; they're off the table, carried by it.
  const card = page.locator(`[data-hand-id="${empty}"]`);
  await expect(card.locator('.face-part')).toHaveCount(2);
  await expect(page.locator('.table-piece[data-piece-id]').filter({ has: page.locator(`[data-part-id="${ids[0]}"]`) })).toHaveCount(0);
  for (const id of ids) expect(await pieceAt(page, id)).toBeUndefined();
  // Played back onto the table, its parts are round it as they were.
  const table = (await page.locator('.table-viewport').boundingBox())!;
  await drag(page, await centre(card), table.x + table.width / 2 - (await centre(card)).x, table.y + table.height / 2 - (await centre(card)).y);
  await expect.poll(async () => (await pieceAt(page, ids[0]))?.parent).toBe(empty);
  const after = await Promise.all([empty, ...ids].map(id => pieceAt(page, id)));
  for (const n of [1, 2]) {
    expect(after[n]!.x - after[0]!.x).toBeCloseTo(before[n]!.x - before[0]!.x, 3);
    expect(after[n]!.y - after[0]!.y).toBeCloseTo(before[n]!.y - before[0]!.y, 3);
  }
  await expect(page.locator(`.table-piece[data-piece-id="${empty}"] .face-part`)).toHaveCount(2);
});

test.describe('a card combined with a token past its edge', () => {
  const project = starterTable();
  const card = project.instances.find(item => !item.stack && project.components.find(c => c.id === item.componentId)?.kind === 'card')!;
  const token = project.instances.find(item => project.components.find(c => c.id === item.componentId)?.kind === 'token')!;
  Object.assign(token, { x: card.x + 150, y: card.y + 200, parent: card.id });
  Object.assign(card, { combine: true });
  test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [
    { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [project] }) },
    { name: 'tablecraft.last-project', value: project.id },
    { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true }) },
  ] }] } });

  test('shows the token inside its Selection tab picture', async ({ page }) => {
    await page.goto('/');
    await page.locator(`.table-piece[data-piece-id="${card.id}"]`).click({ position: { x: 10, y: 10 } });
    const picture = page.locator('.selected-inspector .component-thumbnail').first();
    await expect(picture.locator('.face-part')).toHaveCount(1);
    const box = (await picture.boundingBox())!, part = (await picture.locator('.face-part').boundingBox())!;
    expect(part.x).toBeGreaterThanOrEqual(box.x - 1);
    expect(part.y).toBeGreaterThanOrEqual(box.y - 1);
    expect(part.x + part.width).toBeLessThanOrEqual(box.x + box.width + 1);
    expect(part.y + part.height).toBeLessThanOrEqual(box.y + box.height + 1);
  });

  test('is outlined while the pointer is over the token, and picked by clicking it', async ({ page }) => {
    await page.goto('/');
    const piece = page.locator(`.table-piece[data-piece-id="${card.id}"]`), part = piece.locator(`[data-part-id="${token.id}"]`);
    const at = await centre(part), face = (await piece.boundingBox())!;
    expect(at.y).toBeGreaterThan(face.y + face.height);
    // What's under the pointer there is the token, drawn as part of the card (not the table past the card's box).
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-part-id]')?.getAttribute('data-part-id'), [at.x, at.y])).toBe(token.id);
    await page.mouse.move(at.x, at.y);
    await expect(piece.locator('.piece-face')).toHaveAttribute('style', /filter: url\("?#piece-ring-/);
    await page.mouse.click(at.x, at.y);
    await expect(piece).toHaveClass(/selected/);
  });

  test('is picked by a box drawn over the token alone', async ({ page }) => {
    await page.goto('/');
    const piece = page.locator(`.table-piece[data-piece-id="${card.id}"]`);
    const part = (await piece.locator(`[data-part-id="${token.id}"]`).boundingBox())!, face = (await piece.boundingBox())!;
    // From a clear spot just past one of the token's corners (below the card) to its middle.
    expect(part.y + part.height / 2).toBeGreaterThan(face.y + face.height);
    const corners = [[part.x + part.width + 12, part.y + part.height + 12], [part.x - 12, part.y + part.height + 12], [part.x + part.width + 12, part.y + part.height / 2]];
    const clear = await page.evaluate(points => points.find(([x, y]) => !document.elementFromPoint(x, y)?.closest('[data-piece-id],[data-part-id]')), corners);
    expect(clear).toBeTruthy();
    await page.mouse.move(clear![0], clear![1]);
    await page.mouse.down();
    await page.mouse.move(part.x + part.width / 2, part.y + part.height / 2, { steps: 6 });
    await expect(page.locator('.selection-marquee')).toBeVisible();
    await expect(piece).toHaveClass(/selected/);
    await page.mouse.up();
    await expect(piece).toHaveClass(/selected/);
  });
  test('flips over as one piece: the token turns over too, under the card, while its place in the order stays', async ({ page }) => {
    await page.goto('/');
    const piece = page.locator(`.table-piece[data-piece-id="${card.id}"]`), face = piece.locator('.piece-face');
    await piece.click({ position: { x: 10, y: 10 } });
    await expect.poll(() => layers(face)).toEqual(['face', 'parts']);
    const order = async () => (await saved(page)).instances.map(item => item.id);
    const before = await order();
    await page.keyboard.press('f');
    await expect.poll(() => layers(face)).toEqual(['parts', 'face']);
    await expect.poll(async () => (await pieceAt(page, token.id))?.flipped).toBe(true);
    expect(await order()).toEqual(before);
    await page.keyboard.press('f');
    await expect.poll(() => layers(face)).toEqual(['face', 'parts']);
    await expect.poll(async () => (await pieceAt(page, token.id))?.flipped).toBe(false);
  });

  test('shows whole in the fullscreen preview, and flips over as one piece', async ({ page }) => {
    await page.goto('/');
    await page.locator(`.table-piece[data-piece-id="${card.id}"]`).click({ position: { x: 10, y: 10 } });
    await page.keyboard.press('z');
    const dialog = page.getByRole('dialog', { name: /^Fullscreen preview/ }), art = dialog.locator('.piece-preview-art');
    const face = art.locator('.piece-preview-face > .component-face'), part = art.locator(`.face-part[data-part-id="${token.id}"]`);
    await expect(part).toHaveCount(1);
    // The token past the card's edge is inside the preview's art (which is fitted and panned as a whole), not cut off.
    const box = (await art.boundingBox())!, at = (await part.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(box.x - 1);
    expect(at.y).toBeGreaterThanOrEqual(box.y - 1);
    expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width + 1);
    expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height + 1);
    // Right of the card's middle and below it; flipped over (F), the token is mirrored to the left, as on the table.
    const offset = async () => { const a = await centre(part), b = await centre(face); return { x: Math.round(a.x - b.x), y: Math.round(a.y - b.y) }; };
    const before = await offset();
    expect(before.x).toBeGreaterThan(0);
    expect(before.y).toBeGreaterThan(0);
    expect(await layers(art.locator('.piece-preview-face'))).toEqual(['face', 'parts']);
    await page.keyboard.press('f');
    await expect(art).toHaveAttribute('data-back', 'true');
    // Turned over, the token is under the card.
    await expect.poll(() => layers(art.locator('.piece-preview-face'))).toEqual(['parts', 'face']);
    await expect.poll(async () => { const after = await offset(); return [Math.abs(after.x + before.x) <= 2, Math.abs(after.y - before.y) <= 2]; }).toEqual([true, true]);
  });
});
