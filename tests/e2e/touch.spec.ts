import { expect, test, type Page } from '@playwright/test';

// A phone: a narrow screen, fingers for input, and the compact layout (src/compactLayout.ts).
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

type Finger = { x: number; y: number };

/** Real touch input (pointer events of type touch), as many fingers as given, through the DevTools protocol. */
async function fingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Finger[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id })) });
  return {
    down: (...points: Finger[]) => send('touchStart', points),
    move: (...points: Finger[]) => send('touchMove', points),
    up: () => send('touchEnd', []),
    /** Moves the fingers from where they are to where they go, in steps, as a hand would. */
    async slide(from: Finger[], to: Finger[], steps = 8) {
      for (let step = 1; step <= steps; step++) {
        await send('touchMove', from.map((p, i) => ({ x: p.x + (to[i].x - p.x) * step / steps, y: p.y + (to[i].y - p.y) * step / steps })));
      }
    },
  };
}

const centre = async (page: Page, name: string) => {
  const box = (await page.getByTestId('table-piece').and(page.getByLabel(name, { exact: true })).first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const zoomPercent = async (page: Page) => Number((await page.getByRole('button', { name: 'Fit table', exact: true }).innerText()).replace(/\D/g, ''));

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('table-piece').first()).toBeVisible();
});

test('phones get the compact layout: one drawer at a time, nothing off the side of the screen', async ({ page }) => {
  await expect(page.locator('html')).toHaveAttribute('data-layout', 'compact');
  // What reaches past the right edge of the screen, other than what a strip that scrolls sideways (or the table) clips.
  const offscreen = () => page.evaluate(() => [...document.querySelectorAll('body *')].filter(element => {
    const box = element.getBoundingClientRect();
    if (!box.width || box.right <= innerWidth + 1 || getComputedStyle(element).visibility === 'hidden') return false;
    for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowX !== 'visible' && parent.getBoundingClientRect().right <= innerWidth + 1) return false;
    }
    return true;
  }).map(element => `${element.tagName} ${element.getAttribute('class') ?? ''}`));
  // (Drawers slide in from the edges: what's off the screen is measured once they're in.)
  await expect.poll(offscreen).toEqual([]);
  const dock = page.getByRole('navigation', { name: 'Panels' });
  const library = page.locator('#component-library-panel'), pieces = page.locator('#playground-pieces-panel'), inspector = page.locator('#playground-inspector-panel');
  await expect(library).toBeHidden(); await expect(pieces).toBeHidden(); await expect(inspector).toBeHidden();
  await dock.getByRole('button', { name: 'Components' }).tap();
  await expect(library).toBeVisible();
  expect((await library.boundingBox())!.width).toBeLessThanOrEqual(360);
  await dock.getByRole('button', { name: 'Pieces' }).tap();
  await expect(pieces).toBeVisible(); await expect(library).toBeHidden();
  await expect(dock.getByRole('button', { name: 'Pieces' })).toHaveAttribute('aria-pressed', 'true');
  await dock.getByRole('button', { name: 'Inspector' }).tap();
  await expect(inspector).toBeVisible(); await expect(pieces).toBeHidden();
  await expect.poll(offscreen).toEqual([]);
  // Tapping beside the drawer closes it.
  await page.getByRole('button', { name: 'Close the panel' }).tap({ position: { x: 10, y: 300 } });
  await expect(inspector).toBeHidden();
  // The designer has its layers and inspector as drawers too.
  await page.getByRole('navigation', { name: 'Workspace mode' }).getByRole('button', { name: 'Component designer' }).tap();
  await dock.getByRole('button', { name: 'Layers' }).tap();
  await expect(page.locator('#designer-layers-panel')).toBeVisible();
  await expect.poll(offscreen).toEqual([]);
});

test('a tap in the library places the piece in the middle of the view, and its actions are a sheet away', async ({ page }) => {
  const tokens = page.getByTestId('table-piece').and(page.getByLabel('Amber token', { exact: true }));
  const before = await tokens.count();
  await page.getByRole('navigation', { name: 'Panels' }).getByRole('button', { name: 'Components' }).tap();
  await page.getByRole('button', { name: 'Place Amber token on the table', exact: true }).tap();
  await expect(tokens).toHaveCount(before + 1);
  await expect(page.locator('#component-library-panel')).toBeHidden();
  const view = (await page.locator('.table-viewport').boundingBox())!;
  const placed = (await page.locator('.table-piece.selected').boundingBox())!;
  expect(Math.abs(placed.x + placed.width / 2 - (view.x + view.width / 2))).toBeLessThan(30);
  expect(Math.abs(placed.y + placed.height / 2 - (view.y + view.height / 2))).toBeLessThan(30);
  await page.getByRole('button', { name: 'Actions for Amber token', exact: true }).tap();
  const sheet = page.getByRole('toolbar', { name: 'Actions for Amber token' });
  await expect(sheet).toBeVisible();
  // A sheet along the bottom of the screen (once it slid up).
  await expect.poll(async () => { const box = (await sheet.boundingBox())!; return [box.x, box.width, Math.round(box.y + box.height)]; }).toEqual([0, 390, 844]);
});

test('two fingers pinch the table about the point between them, and one finger pans it', async ({ page }) => {
  const touch = await fingers(page);
  const view = (await page.locator('.table-viewport').boundingBox())!;
  const zoom = await zoomPercent(page);
  const mid = { x: view.x + view.width / 2, y: view.y + view.height * 0.7 };
  const board = await centre(page, 'Forest clearing');
  await touch.down({ x: mid.x - 40, y: mid.y }, { x: mid.x + 40, y: mid.y });
  await touch.slide([{ x: mid.x - 40, y: mid.y }, { x: mid.x + 40, y: mid.y }], [{ x: mid.x - 80, y: mid.y }, { x: mid.x + 80, y: mid.y }]);
  await touch.up();
  await expect.poll(() => zoomPercent(page)).toBeGreaterThan(zoom * 1.8);
  expect(await zoomPercent(page)).toBeLessThan(zoom * 2.2);
  const zoomed = await centre(page, 'Forest clearing');
  expect(zoomed.x - mid.x).toBeCloseTo((board.x - mid.x) * 2, -1.3);
  expect(zoomed.y - mid.y).toBeCloseTo((board.y - mid.y) * 2, -1.3);
  // One finger on the table pans it, and selects nothing.
  const start = { x: view.x + 30, y: view.y + view.height - 30 };
  await touch.down(start);
  await touch.slide([start], [{ x: start.x + 60, y: start.y - 40 }]);
  await touch.up();
  const panned = await centre(page, 'Forest clearing');
  expect(panned.x - zoomed.x).toBeCloseTo(60, -1);
  expect(panned.y - zoomed.y).toBeCloseTo(-40, -1);
  await expect(page.locator('.table-piece.selected')).toHaveCount(0);
});

test('a long press opens a piece\'s actions, and taps add to the selection with Select several', async ({ page }) => {
  const touch = await fingers(page);
  const die = await centre(page, 'Spirit die'), token = await centre(page, 'Amber token');
  await touch.down(die);
  await page.waitForTimeout(800);
  await touch.up();
  const sheet = page.getByRole('toolbar', { name: 'Actions for Spirit die' });
  await expect(sheet).toBeVisible();
  // The lifting finger's click didn't close it, or pick an action from it.
  await page.waitForTimeout(400);
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  // A short tap selects; with Select several on, the next tap adds to the selection.
  // (The die was selected by the long press: a tap on it keeps it the only one.)
  await page.touchscreen.tap(die.x, die.y);
  await expect(page.locator('.table-piece.selected')).toHaveCount(1);
  await page.getByRole('button', { name: 'Select several', exact: true }).tap();
  await page.touchscreen.tap(token.x, token.y);
  await expect(page.locator('.table-piece.selected')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Actions for 2 pieces', exact: true })).toBeVisible();
  // A finger held on the empty table draws no selection box (dragged, it pans).
  const empty = await page.evaluate(() => {
    const view = document.querySelector('.table-viewport')!.getBoundingClientRect();
    for (let y = view.top + 40; y < view.bottom - 40; y += 16) for (let x = view.left + 16; x < view.right - 70; x += 16) {
      const hit = document.elementFromPoint(x, y);
      if (hit?.closest('.table-viewport') && !hit.closest('.table-piece, button, [role="toolbar"], .floating-tools')) return { x, y };
    }
    throw new Error('No empty table in view');
  });
  await touch.down(empty);
  await page.waitForTimeout(800);
  await touch.slide([empty], [{ x: empty.x + 60, y: empty.y + 60 }]);
  await expect(page.locator('.selection-marquee')).toHaveCount(0);
  await touch.up();
});

test.describe('without a touch screen', () => {
  test.use({ hasTouch: false, isMobile: false });

  test('a narrow window gets the phone layout, but no Select several: a mouse has Ctrl-click and box selection', async ({ page }) => {
    await expect(page.locator('html')).toHaveAttribute('data-layout', 'compact');
    await expect(page.getByRole('button', { name: 'Rotate camera left', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Select several', exact: true })).toBeHidden();
  });
});

test('fingers drag cards into the hand, double-tap the deck to draw, reorder the hand and play from it', async ({ page }) => {
  const touch = await fingers(page);
  const cards = page.locator('.hand-card');
  const order = () => cards.evaluateAll(elements => elements.map(element => element.getAttribute('data-hand-id')));
  const tray = async () => { const box = (await page.locator('.hand-cards-scroll').boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
  // A card on the table, dragged down into the hand.
  const card = await centre(page, 'Spirit cards');
  await touch.down(card);
  await touch.slide([card], [await tray()], 12);
  await touch.up();
  await expect(cards).toHaveCount(1);
  // A double tap on the deck draws its top card, as a double click does.
  const deck = await centre(page, 'Spirit cards, stack of 12');
  await page.touchscreen.tap(deck.x, deck.y);
  await page.touchscreen.tap(deck.x, deck.y);
  await expect(cards).toHaveCount(2);
  await expect(page.getByTestId('table-piece').and(page.getByLabel('Spirit cards, stack of 11', { exact: true }))).toHaveCount(1);
  // Lifted a little, the first card moves sideways past the second, and drops in its new place.
  const before = await order();
  const first = (await cards.first().boundingBox())!, second = (await cards.nth(1).boundingBox())!;
  const from = { x: first.x + first.width / 2, y: first.y + first.height / 2 }, lifted = { x: from.x, y: from.y - 20 };
  const past = { x: second.x + second.width * .8, y: second.y + second.height / 2 };
  await touch.down(from);
  await touch.slide([from], [lifted], 4);
  await touch.slide([lifted], [past], 8);
  await expect(page.locator('.hand-insert-end')).toHaveCount(1);
  await touch.up();
  await expect.poll(order).toEqual([before[1], before[0]]);
  // Dragged up onto the table, a card leaves the hand.
  const played = (await cards.first().boundingBox())!, start = { x: played.x + played.width / 2, y: played.y + played.height / 2 };
  const view = (await page.locator('.table-viewport').boundingBox())!;
  await touch.down(start);
  await touch.slide([start], [{ x: start.x, y: view.y + view.height / 2 }], 12);
  await touch.up();
  await expect(cards).toHaveCount(1);
  // A sideways swipe on a card scrolls the hand instead (the browser's own pan), and moves nothing.
  expect(await cards.first().evaluate(element => getComputedStyle(element).touchAction)).toBe('pan-x');
});

test.describe('on a tablet', () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test('a finger selects, moves and resizes designer layers, with handles bigger than they look', async ({ page }) => {
    await expect(page.locator('html')).not.toHaveAttribute('data-layout', 'compact');
    const touch = await fingers(page);
    const value = (label: string) => page.getByLabel(label, { exact: true }).inputValue().then(Number);
    await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).tap();
    await page.getByRole('button', { name: 'Add text', exact: true }).tap();
    await expect(page.locator('.transform-box')).toBeVisible();
    const zoom = Number((await page.locator('.canvas-bottom button').nth(1).textContent())!.replace('%', '')) / 100;
    const before = { x: await value('X'), y: await value('Y'), width: await value('Width') };
    // A tap on the empty canvas clears the selection; a tap on the layer selects it again.
    const node = (await page.locator('.transform-box').boundingBox())!;
    const middle = { x: node.x + node.width / 2, y: node.y + node.height / 2 };
    const stage = (await page.locator('.designer-stage').boundingBox())!;
    await page.touchscreen.tap(stage.x + 12, stage.y + 12);
    await expect(page.locator('.transform-box')).toHaveCount(0);
    await page.touchscreen.tap(middle.x, middle.y);
    await expect(page.locator('.transform-box')).toBeVisible();
    expect(await value('X')).toBe(before.x);
    // Dragged, it moves by as much as the finger did (in design pixels).
    await touch.down(middle);
    await touch.slide([middle], [{ x: middle.x + 40 * zoom, y: middle.y + 30 * zoom }]);
    await touch.up();
    await expect.poll(() => value('X')).toBe(before.x + 40);
    expect(await value('Y')).toBe(before.y + 30);
    // The corner handle catches a finger that lands just outside the handle drawn.
    const corner = (await page.getByRole('button', { name: 'Resize from bottom-right corner', exact: true }).boundingBox())!;
    expect(corner.width).toBeGreaterThanOrEqual(16);
    const near = { x: corner.x + corner.width + 10, y: corner.y + corner.height + 10 };
    await touch.down(near);
    await touch.slide([near], [{ x: near.x + 50 * zoom, y: near.y }]);
    await touch.up();
    await expect.poll(() => value('Width')).toBe(before.width + 50);
    expect(await value('X')).toBe(before.x + 40);
  });
});

test.describe('on a tablet, the designer canvas', () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test('pans under one finger and pinches with two', async ({ page }) => {
    const touch = await fingers(page);
    await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).tap();
    const zoomLabel = page.locator('.canvas-bottom button').nth(1);
    const zoom = async () => Number((await zoomLabel.textContent())!.replace('%', ''));
    const board = async () => (await page.locator('.artboard').boundingBox())!;
    const stage = (await page.locator('.designer-stage').boundingBox())!;
    // The canvas's pan, as the stage's content is moved by it.
    const pan = () => page.locator('.designer-stage-content').evaluate(element => (element as HTMLElement).style.transform);
    const start = { x: stage.x + 20, y: stage.y + stage.height - 20 };
    await expect.poll(pan).toBe('translate(0px, 0px)');
    await touch.down(start);
    await touch.slide([start], [{ x: start.x + 50, y: start.y - 30 }]);
    await touch.up();
    await expect.poll(pan).toBe('translate(50px, -30px)');
    const panned = await board();
    // Two fingers spread to twice as far apart double the zoom, about the point between them.
    const level = await zoom(), mid = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
    await touch.down({ x: mid.x - 40, y: mid.y }, { x: mid.x + 40, y: mid.y });
    await touch.slide([{ x: mid.x - 40, y: mid.y }, { x: mid.x + 40, y: mid.y }], [{ x: mid.x - 80, y: mid.y }, { x: mid.x + 80, y: mid.y }]);
    await touch.up();
    await expect.poll(zoom).toBeGreaterThan(level * 1.7);
    const zoomed = await board();
    expect(zoomed.x - mid.x).toBeCloseTo((panned.x - mid.x) * (await zoom()) / level, -1.3);
  });
});

test('two fingers turning together turn the table, which settles on the nearest quarter turn', async ({ page }) => {
  const touch = await fingers(page);
  const view = (await page.locator('.table-viewport').boundingBox())!;
  const mid = { x: view.x + view.width / 2, y: view.y + view.height * 0.7 };
  const board = () => page.getByTestId('table-piece').and(page.getByLabel('Forest clearing', { exact: true })).boundingBox().then(box => box!);
  const wide = await board();
  expect(wide.width).toBeGreaterThan(wide.height);
  const at = (degrees: number, radius = 60) => {
    const r = degrees * Math.PI / 180;
    return [{ x: mid.x - radius * Math.cos(r), y: mid.y - radius * Math.sin(r) }, { x: mid.x + radius * Math.cos(r), y: mid.y + radius * Math.sin(r) }];
  };
  // A small turn (under the threshold) while pinching leaves the table as it was.
  await touch.down(...at(0));
  for (let step = 1; step <= 6; step++) await touch.move(...at(step * 2));
  await touch.up();
  const still = await board();
  expect(still.width).toBeGreaterThan(still.height);
  // Turned by 80°, the table follows past the threshold, then settles on a quarter turn: the board stands upright.
  await touch.down(...at(0));
  for (let step = 1; step <= 10; step++) await touch.move(...at(step * 8));
  await touch.up();
  await expect.poll(async () => { const box = await board(); return box.height > box.width; }).toBe(true);
  const turned = await board();
  expect(turned.height).toBeCloseTo(wide.width, -1);
  // The rotate buttons step on from there.
  await page.getByRole('button', { name: 'Rotate camera left', exact: true }).tap();
  await expect.poll(async () => { const box = await board(); return box.width > box.height; }).toBe(true);
});

test.describe('on a tablet, the table', () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test('a selected piece gets a bar of its most used actions, with all of them behind its name', async ({ page }) => {
    const card = page.getByTestId('table-piece').and(page.getByLabel('Spirit cards', { exact: true })).first();
    const id = (await card.getAttribute('data-piece-id'))!;
    const saved = () => page.evaluate(id => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0].instances
      .find((item: { id: string }) => item.id === id) as { rotation: number; flipped: boolean }, id);
    const bar = page.getByRole('toolbar', { name: 'Selected pieces' });
    await expect(bar).toHaveCount(0);
    const at = (await card.boundingBox())!;
    await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
    await expect(bar).toBeVisible();
    const before = await saved();
    await bar.getByRole('button', { name: 'Rotate +90°' }).tap();
    await expect.poll(async () => (await saved()).rotation).toBe(before.rotation + 90);
    await bar.getByRole('button', { name: 'Flip' }).tap();
    await expect.poll(async () => (await saved()).flipped).toBe(!before.flipped);
    await bar.getByRole('button', { name: 'Actions for Spirit cards' }).tap();
    await expect(page.getByRole('toolbar', { name: 'Actions for Spirit cards' })).toBeVisible();
    await expect(bar).toHaveCount(0);
  });
});

test('a long press picks up a designer layer, and the finger carries it to its new place in the Layers panel', async ({ page }) => {
  const touch = await fingers(page);
  const dock = page.getByRole('navigation', { name: 'Panels' });
  await dock.getByRole('button', { name: 'Components' }).tap();
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).tap();
  await dock.getByRole('button', { name: 'Layers' }).tap();
  const panel = page.locator('#designer-layers-panel');
  await expect(panel).toBeVisible();
  // (The drawer slides in: rows are measured once it's in.)
  await panel.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
  const names = () => panel.locator('.layer-row[data-layer-id]').allInnerTexts();
  const before = await names();
  const carried = before.at(-2)!, target = before[0];
  const box = async (name: string) => (await panel.getByRole('button', { name, exact: true }).boundingBox())!;
  const from = await box(carried), onto = await box(target);
  const start = { x: from.x + 30, y: from.y + from.height / 2 }, end = { x: onto.x + 30, y: onto.y + 3 };
  // Without a hover, each layer's eye is always there for a finger.
  await expect(panel.getByRole('button', { name: `Hide ${carried}`, exact: true })).toBeVisible();
  // A finger that moves at once (a swipe, to scroll) picks nothing up.
  await touch.down(start);
  await touch.slide([start], [end]);
  await touch.up();
  await expect(page.locator('.touch-reorder-ghost')).toHaveCount(0);
  expect(await names()).toEqual(before);
  // Resting first, it picks the layer up: its name rides above the finger, and the drop indicator follows the finger.
  await touch.down(start);
  const ghost = page.locator('.touch-reorder-ghost');
  await expect(ghost).toHaveText(carried);
  await touch.slide([start], [end], 10);
  await expect(panel.locator('.layer-tree-item.drop-before > .layer-tree-row').getByRole('button', { name: target, exact: true })).toBeVisible();
  const label = (await ghost.boundingBox())!;
  expect(label.y + label.height).toBeLessThan(end.y);
  await touch.up();
  await expect(ghost).toHaveCount(0);
  await expect.poll(names).toEqual([carried, ...before.filter(name => name !== carried)]);
  await expect(panel.locator('.drop-before, .drop-after, .drop-inside, .is-carried')).toHaveCount(0);
});

test.describe('on a tablet, the designer\'s Layers panel', () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test('a long press reorders a component\'s grids as well', async ({ page }) => {
    const touch = await fingers(page);
    await page.getByRole('button', { name: 'Edit Forest clearing', exact: true }).tap();
    for (const shape of ['Square grid', 'Hex grid']) {
      await page.getByRole('button', { name: 'Add grid', exact: true }).tap();
      await page.getByRole('menuitem', { name: shape, exact: true }).tap();
    }
    const grids = page.locator('#designer-layers-panel').getByRole('group', { name: 'Grids' });
    const order = () => grids.locator('[data-grid-id]').allInnerTexts();
    await expect.poll(order).toEqual(['Square grid', 'Hex grid']);
    const hex = (await grids.getByRole('button', { name: 'Hex grid', exact: true }).boundingBox())!;
    const square = (await grids.getByRole('button', { name: 'Square grid', exact: true }).boundingBox())!;
    const start = { x: hex.x + 30, y: hex.y + hex.height / 2 }, end = { x: square.x + 30, y: square.y + 3 };
    await touch.down(start);
    await expect(page.locator('.touch-reorder-ghost')).toHaveText('Hex grid');
    await touch.slide([start], [end]);
    await expect(grids.locator('.layer-tree-item.drop-before')).toHaveCount(1);
    await touch.up();
    await expect.poll(order).toEqual(['Hex grid', 'Square grid']);
  });
});
