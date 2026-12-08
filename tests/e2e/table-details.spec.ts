import { expect, test, type Page } from '@playwright/test';
import { makeInstance, type Component, type Project } from '../../src/domain';
import { templateBundle } from '../../src/templates';
import { starterTable } from '../fixtures';
import { closeHeaderMenu, expectHeaderChecked, openHeaderMenu, toggleHeader } from './headerMenus';
import { savedWorkspace } from './savedWorkspace';

const deckOf = (page: Page) => page.locator('.table-viewport .table-piece').filter({ has: page.locator('.stack-count') }).first();
const center = async (page: Page, selector: string) => { const box = (await page.locator(selector).first().boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };

test('stack labels stay upright on the stack\'s screen-bottom edge at a fixed size, shrinking to an icon, then a dot, on small stacks', async ({ page }) => {
  await page.goto('/');
  const deck = deckOf(page);
  const id = await deck.getAttribute('data-piece-id');
  const piece = page.locator(`.table-piece[data-piece-id="${id}"]`);
  await piece.click();
  await page.locator('.action-grid').getByRole('button', { name: /^Focus/ }).click();
  // Sizes kept steady on screen follow the zoom once the camera settles, or on every step of a zoom redrawn on every
  // step (see zoom-redraw.spec.ts).
  await expect(page.locator('.table-world')).toHaveAttribute('data-settled', '');
  const label = piece.locator('.piece-labels');
  await expect(label).not.toHaveClass(/compact/);
  await expect(label).toContainText('12');
  const size = async () => (await label.boundingBox())!;
  const before = await size();
  // Rotated a quarter turn, the label is still upright (wider than tall) and below the piece's middle.
  await page.locator('.action-grid').getByRole('button', { name: /^Rotate \+90/ }).click();
  await expect.poll(async () => { const box = (await piece.boundingBox())!, at = await size(); return at.y > box.y + box.height / 2 && at.width > at.height; }).toBe(true);
  // Zooming doesn't change its size on screen; zoomed out, it shrinks to just its icon, then (far out) a dot
  // (src/pieceLabels.ts), as each zoom settles.
  await page.locator('.zoom-control').getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => Math.round((await size()).width)).toBe(Math.round(before.width));
  const zoomOut = page.locator('.zoom-control').getByRole('button', { name: 'Zoom out' });
  const zoomOutTo = (mode: RegExp) => expect.poll(async () => { await zoomOut.click(); await page.waitForTimeout(250); return label.getAttribute('class'); }, { timeout: 30000, intervals: [50] }).toMatch(mode);
  await zoomOutTo(/compact/);
  // The count stays readable to screen readers.
  await expect(label.locator('svg')).toHaveCount(1);
  await expect(label.locator('.visually-hidden')).toHaveText('12');
  await zoomOutTo(/dots/);
  await expect(label.locator('svg')).toHaveCount(0);
  await expect(label.locator('.visually-hidden')).toHaveText('12');
});

test.describe('a table with bags and a book', () => {
  // The starter table (with its deck) and a pouch holding two amber tokens, an empty sack and a book.
  const base = starterTable();
  const [card, token] = base.components;
  const bag = (id: string, name: string): Component => ({ ...card, id, name, kind: 'bag', width: 120, height: 140, color: '#7b5a3a',
    csv: '', rows: [], flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, front: [], back: [] });
  const book = templateBundle('book').root;
  const tokens = base.instances.filter(item => item.componentId === token.id).slice(0, 2);
  const project: Project = {
    ...base,
    components: [...base.components, bag('pouch', 'Pouch'), bag('sack', 'Sack'), book],
    instances: [
      ...base.instances.map(item => tokens.some(t => t.id === item.id)
        ? { ...item, x: 300, y: 300, stack: 'pouch-1', order: tokens.findIndex(t => t.id === item.id), rotation: 0 } : item),
      { ...makeInstance(book.id, 0, 300, 650), id: 'guide' },
    ],
    stacks: [{ id: 'pouch-1', tag: '', x: 300, y: 300, rotation: 0, scale: 1, bag: 'pouch' }, { id: 'sack-1', tag: '', x: 1500, y: 300, rotation: 0, scale: 1, bag: 'sack' }],
  };
  test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [
    { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [project] }) },
    { name: 'tablecraft.last-project', value: project.id },
    { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true }) },
  ] }] } });

  test('Visibility → Labels under pieces hides the labels under stacks, bags and books on this screen', async ({ page }) => {
    await page.goto('/');
    const labels = page.locator('.table-world .piece-labels');
    const deck = labels.filter({ has: page.locator('.stack-count:not(.bag-count, .book-page-count, .hidden-count)') });
    const pouch = labels.filter({ has: page.locator('.bag-count') }), pages = labels.filter({ has: page.getByTestId('book-page') });
    // An empty bag shows the bag itself, with its count under it.
    const sack = page.getByRole('button', { name: 'Bag Sack, empty', exact: true }).locator('.bag-count');
    const all = [deck, pouch, pages, sack];
    await expect(deck).toContainText('12');
    await expect(pouch).toContainText('2');
    await expect(pages).toContainText('1 /');
    await expect(sack).toHaveText('0');
    for (const label of all) await expect(label).toBeVisible();
    await openHeaderMenu(page, 'Labels under pieces');
    await expect(page.getByRole('menuitemcheckbox', { name: 'Labels under pieces', exact: true })).toHaveAttribute('title', /On your screen only/);
    await closeHeaderMenu(page);
    await expectHeaderChecked(page, 'Labels under pieces', true);
    const table = async () => { const { instances, settings, stacks } = (await savedWorkspace(page)).projects[0]; return { instances, settings, stacks }; };
    const before = await table();

    await toggleHeader(page, 'Labels under pieces');
    await expectHeaderChecked(page, 'Labels under pieces', false);
    // None is left to take room or the pointer under a piece (the empty bag's count reached out of its slot)...
    for (const label of all) await expect(label).toBeHidden();
    expect(await labels.evaluateAll(found => found.filter(label => label.getClientRects().length > 0).length)).toBe(0);
    // ...and the pieces still say their count and page to screen readers.
    await expect(page.getByRole('button', { name: 'Bag Pouch, holds 2', exact: true })).toBeAttached();
    await expect(page.locator('.table-world .table-piece[data-piece-id="guide"]')).toHaveAttribute('aria-label', /, page 1 of \d+$/);
    // It's a view setting: the table is as it was.
    expect(await table()).toEqual(before);

    await toggleHeader(page, 'Labels under pieces');
    for (const label of all) await expect(label).toBeVisible();
  });
});

test('a table hand the pieces can\'t go into shows as blocked, with the reason', async ({ page }) => {
  await page.goto('/');
  const die = page.locator('.table-viewport').getByRole('button', { name: 'Spirit die', exact: true });
  const from = await center(page, '.table-viewport [aria-label="Spirit die"]');
  const to = await center(page, '.seat-marker.active .seat-badge');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y - 10, { steps: 8 });
  await expect(page.locator('.seat-marker.active .other-hand')).toHaveClass(/hand-drop-blocked/);
  const hint = page.locator('.hand-drop-blocked-hint');
  await expect(hint).toContainText("Can't go into");
  await expect(hint).toContainText("Spirit die can't be held in a hand");
  // The die shows as its overlay at the pointer while dragged.
  const dieBefore = (await page.locator('.board-drag-preview').boundingBox())!;
  await page.mouse.up();
  await expect(hint).toHaveCount(0);
  // Released over the blocked hand, the die drops where it was released, as if the hand weren't there.
  await expect.poll(async () => { const box = (await die.boundingBox())!; return Math.hypot(box.x + box.width / 2 - to.x, box.y + box.height / 2 - (to.y - 10)); }).toBeLessThan(8);
  expect(Math.round(dieBefore.y)).not.toBe(Math.round(from.y - dieBefore.height / 2));
});

test('the selection grid starts with rotation and shows only the actions a piece has', async ({ page }) => {
  await page.goto('/');
  const grid = page.locator('.action-grid');
  await deckOf(page).click();
  const labels = () => grid.getByRole('button').evaluateAll(buttons => buttons.map(button => button.querySelector('span')!.firstChild!.textContent!.trim()));
  expect((await labels()).slice(0, 2)).toEqual(['Rotate −90°', 'Rotate +90°']);
  expect(await labels()).toEqual(expect.arrayContaining(['Flip', 'Search stack', 'Shuffle', 'Spread stack']));
  await page.keyboard.press('Escape');
  await page.locator('.table-viewport').getByRole('button', { name: 'Spirit die', exact: true }).click();
  const die = await labels();
  expect(die.slice(0, 2)).toEqual(['Rotate −90°', 'Rotate +90°']);
  expect(die).toEqual(expect.arrayContaining(['Previous face', 'Next face', 'Roll die']));
  for (const missing of ['Flip', 'Search stack', 'Shuffle', 'Spread stack', 'Stack selected pieces']) expect(die).not.toContain(missing);
  await expect(page.locator('.page-status')).toContainText(/Face \d of 6/);
});

test('flip and entrance animations let go of what they animate once they end', async ({ page }) => {
  await page.goto('/');
  // An animation that holds its last frame keeps its element on a GPU layer of its own, and whatever is drawn over it.
  const held = (selector: string) => page.locator(selector).evaluateAll(elements => elements.reduce((count, element) => count + element.getAnimations().length, 0));
  await expect(page.locator('.library-item').first()).toBeVisible();
  await expect.poll(() => held('.library-item')).toBe(0);
  // Found by its id: flipped face up, it's no longer labelled by its back.
  const id = await page.getByTestId('table-piece').and(page.getByLabel('Spirit cards', { exact: true })).first().getAttribute('data-piece-id');
  const card = page.locator(`.table-viewport [data-piece-id="${id}"]`);
  await card.click();
  await page.locator('.action-grid').getByRole('button', { name: /^Flip/ }).click();
  await expect(card.locator('.component-face.face-flipped')).toHaveCount(1);
  await expect.poll(() => held('.table-viewport .component-face.face-flipped')).toBe(0);
  await page.locator('.table-viewport .table-piece').filter({ has: page.locator('.stack-count') }).first().click();
  await page.locator('.action-grid').getByRole('button', { name: /^Draw one/ }).click();
  await expect(page.locator('.hand-card')).toHaveCount(1);
  await expect.poll(() => held('.hand-card')).toBe(0);
});

test('a selected card\'s ring closes under the card, not around its shadow', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('.table-viewport').getByRole('button', { name: 'Spirit cards', exact: true }).first();
  await card.click();
  await page.locator('.action-grid').getByRole('button', { name: /^Focus/ }).click();
  await expect(page.locator('.table-world')).toHaveAttribute('data-settled', '');
  await page.mouse.move(0, 0);
  // The ring (#89a969) traces the card's face: it must cross the strip under the middle of the card's bottom edge. When
  // it traced the face's shadow too, it ran past the filter's area there and had no bottom edge.
  const box = (await page.locator('.table-viewport .table-piece.selected').boundingBox())!;
  const strip = { x: box.x + box.width / 2 - 20, y: box.y + box.height * .85, width: 40, height: box.height * .15 + 24 };
  const shot = (await page.screenshot({ clip: strip })).toString('base64');
  const ringPixels = await page.evaluate(async png => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: 'image/png' }));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let count = 0;
    // Bright green: neither the card's cream face nor the dark board under it.
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 1] > 120 && pixels[i + 1] - pixels[i + 2] > 40 && pixels[i + 1] - pixels[i] > 15) count++;
    return count;
  }, shot);
  expect(ringPixels).toBeGreaterThan(20);
});

test('the hover preview stays put while clicking a piece with the hand tool', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Pan table', exact: true }).click();
  const token = page.locator('.table-viewport').getByRole('button', { name: 'Amber token', exact: true }).first();
  await token.hover();
  const preview = page.locator('.hover-preview');
  await expect(preview).toBeVisible();
  // Record every time the preview disappears while pressing and releasing.
  await page.evaluate(() => {
    const w = window as unknown as { hidden: number };
    w.hidden = 0;
    new MutationObserver(() => { if (!document.querySelector('.hover-preview')) w.hidden++; }).observe(document.body, { childList: true, subtree: true });
  });
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(150);
  await expect(preview).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { hidden: number }).hidden)).toBe(0);
});

test('a component can show its hover preview while locked', async ({ page }) => {
  await page.goto('/');
  const id = await page.locator('.table-viewport').getByRole('button', { name: 'Amber token', exact: true }).first().getAttribute('data-piece-id');
  const token = page.locator(`.table-piece[data-piece-id="${id}"]`);
  await token.click();
  await page.locator('.action-grid').getByRole('button', { name: /^Lock(?! order)/ }).click();
  await page.keyboard.press('Escape');
  await page.mouse.move(5, 5);
  await token.hover();
  await expect(page.locator('.hover-preview')).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit Amber token', exact: true }).click();
  await page.getByRole('button', { name: 'Behavior', exact: true }).click();
  await page.getByRole('checkbox', { name: /^Preview when locked/ }).check();
  await page.getByRole('button', { name: /Playground/ }).click();
  await token.hover();
  await expect(page.locator('.hover-preview')).toBeVisible();
});

test('shuffling a stack plays the shuffle animation once', async ({ page }) => {
  await page.goto('/');
  const id = await deckOf(page).getAttribute('data-piece-id');
  await deckOf(page).click();
  // Watch the stack's top piece for the animation class (the top piece changes with the shuffle).
  await page.evaluate(() => {
    const w = window as unknown as { shuffled: number };
    w.shuffled = 0;
    new MutationObserver(() => { if (document.querySelector('.table-piece.shuffling .piece-face')) w.shuffled++; })
      .observe(document.querySelector('.table-world')!, { attributes: true, subtree: true, attributeFilter: ['class'] });
  });
  await page.locator('.action-grid').getByRole('button', { name: /^Shuffle/ }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { shuffled: number }).shuffled)).toBeGreaterThan(0);
  await expect(page.locator('.table-piece.shuffling')).toHaveCount(0, { timeout: 3000 });
  const saved = await page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0].instances);
  expect(saved.filter((item: { stack: string | null; shuffles?: number }) => item.stack === 'starter-deck').every((item: { shuffles?: number }) => item.shuffles === 1)).toBe(true);
  void id;
});

test('the grid tool looks like the other tools when it is on', async ({ page }) => {
  await page.goto('/');
  const tools = page.locator('.floating-tools');
  const select = tools.getByRole('button', { name: 'Select and move' }), grid = tools.getByRole('button', { name: 'Grid tool' });
  const background = (locator: typeof grid) => locator.evaluate(element => getComputedStyle(element).backgroundColor);
  const tool = await background(select);
  await grid.click();
  await expect(grid).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => background(grid)).toBe(tool);
  await expect.poll(() => background(select)).not.toBe(tool);
  await grid.click();
  await expect.poll(() => background(grid)).not.toBe(tool);
});

test('pieces dropped over a hand they can’t go into still stack onto what lies under it', async ({ page }) => {
  await page.goto('/');
  // Amber tokens can't be held in a hand.
  await page.getByRole('button', { name: 'Edit Amber token', exact: true }).click();
  await page.getByRole('button', { name: 'Behavior', exact: true }).click();
  await page.getByRole('checkbox', { name: /^Can be put in hand/ }).uncheck();
  await page.getByRole('button', { name: /Playground/ }).click();
  const tokens = page.locator('.table-viewport').getByRole('button', { name: 'Amber token', exact: true });
  const seat = await center(page, '.seat-marker.active .seat-badge');
  const dragTo = async (index: number, to: { x: number; y: number }, alt = false) => {
    const box = (await tokens.nth(index).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    if (alt) await page.keyboard.down('Alt');
    await page.mouse.move(to.x, to.y, { steps: 8 });
    return async () => { await page.mouse.up(); if (alt) await page.keyboard.up('Alt'); };
  };
  // Put one token under the hand, then drop another one on it there.
  await (await dragTo(0, seat, true))();
  await expect(page.locator('.seat-marker.active .other-hand')).not.toHaveClass(/hand-drop-blocked/);
  const release = await dragTo(1, { x: seat.x + 2, y: seat.y + 2 });
  await expect(page.locator('.seat-marker.active .other-hand')).toHaveClass(/hand-drop-blocked/);
  await expect(page.locator('.stack-drop-hint:not(.hand-drop-hint)')).toContainText('Release to add to stack');
  await expect(page.locator('.hand-drop-blocked-hint')).toHaveCount(0);
  await release();
  await expect(page.locator('.table-viewport').getByRole('button', { name: 'Amber token, stack of 2', exact: true })).toBeVisible();
});

