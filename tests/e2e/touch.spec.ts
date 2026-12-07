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
    /** Lifts the fingers once they rest where they are. Chromium's emulated touch flings on a quick lift (a real finger
     *  doesn't, over the table's touch-action: none), and the next tap would only stop that fling. */
    async lift(...points: Finger[]) {
      await page.waitForTimeout(300);
      await send('touchMove', points);
      await send('touchEnd', []);
    },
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
/** The collapsed table tools: on a phone they're one button showing the current tool. */
const collapsedTools = (page: Page) => page.getByRole('button', { name: /^Table tools: / });
/** A table tool, opening the collapsed tools first (and leaving them open). */
async function tableTool(page: Page, name: string) {
  if (await collapsedTools(page).isVisible()) await collapsedTools(page).tap();
  return page.getByRole('button', { name, exact: true });
}
/** A camera button: on a phone they're in the table tools' Camera submenu, which this opens (and leaves open). */
async function cameraButton(page: Page, name: string) {
  const button = page.getByRole('button', { name, exact: true });
  if (!await button.isVisible()) await (await tableTool(page, 'Camera')).tap();
  return button;
}
/** The camera's zoom, in percent (closing the phone's Camera submenu again if this opened it). */
async function zoomPercent(page: Page) {
  const shut = !await page.getByRole('button', { name: 'Fit table', exact: true }).isVisible();
  const value = Number((await (await cameraButton(page, 'Fit table')).innerText()).replace(/\D/g, ''));
  if (shut) { await page.getByRole('button', { name: 'Camera', exact: true }).tap(); await expect(page.getByRole('group', { name: 'Camera' })).toHaveCount(0); }
  return value;
}
/** A point of the empty table in view: no piece, tool or bar under it. */
const emptyTable = (page: Page) => page.evaluate(() => {
  const view = document.querySelector('.table-viewport')!.getBoundingClientRect();
  for (let y = view.top + 40; y < view.bottom - 40; y += 16) for (let x = view.left + 70; x < view.right - 70; x += 16) {
    const hit = document.elementFromPoint(x, y);
    if (hit?.closest('.table-viewport') && !hit.closest('.table-piece, button, [role="toolbar"], [role="group"], .floating-tools')) return { x, y };
  }
  throw new Error('No empty table in view');
});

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
  // The sheet scrolls its actions under its title, which shows whole.
  expect(await sheet.locator('.piece-context-menu-title').evaluate(title => title.clientHeight >= title.scrollHeight && title.clientHeight > 12)).toBe(true);
  // The lifting finger's click didn't close it, or pick an action from it.
  await page.waitForTimeout(400);
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  // A short tap selects; with Select several on, the next tap adds to the selection.
  // (The die was selected by the long press: a tap on it keeps it the only one.)
  await page.touchscreen.tap(die.x, die.y);
  await expect(page.locator('.table-piece.selected')).toHaveCount(1);
  await (await tableTool(page, 'Select several')).tap();
  await page.touchscreen.tap(token.x, token.y);
  await expect(page.locator('.table-piece.selected')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Actions for 2 pieces', exact: true })).toBeVisible();
  // A finger held on the empty table draws no selection box (dragged, it pans).
  const empty = await emptyTable(page);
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
    await page.getByRole('button', { name: 'Table tools: Select and move', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Camera', exact: true })).toBeVisible();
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
  await (await cameraButton(page, 'Rotate camera left')).tap();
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

test('on a phone, each designer layer\'s eye is always there (a finger has no hover)', async ({ page }) => {
  const dock = page.getByRole('navigation', { name: 'Panels' });
  await dock.getByRole('button', { name: 'Components' }).tap();
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).tap();
  await dock.getByRole('button', { name: 'Layers' }).tap();
  const panel = page.locator('#designer-layers-panel');
  const layers = await panel.locator('.layer-row[data-layer-id]').allInnerTexts();
  expect(layers.length).toBeGreaterThan(2);
  for (const name of layers) await expect(panel.getByRole('button', { name: `Hide ${name}`, exact: true })).toBeVisible();
});

test('one finger zooms as on a map: double-tap the empty table to zoom in, or tap, then hold and drag', async ({ page }) => {
  const touch = await fingers(page);
  const at = await emptyTable(page);
  const before = await zoomPercent(page);
  // A double tap zooms in a step about where it tapped.
  await page.touchscreen.tap(at.x, at.y);
  await page.touchscreen.tap(at.x, at.y);
  await expect.poll(() => zoomPercent(page)).toBeGreaterThan(before * 1.8);
  const stepped = await zoomPercent(page);
  expect(stepped).toBeLessThan(before * 2.2);
  // Tapped, then held: dragging down zooms in, about the point it pressed, which stays put.
  const board = await centre(page, 'Forest clearing');
  await page.touchscreen.tap(at.x, at.y);
  await touch.down(at);
  await touch.slide([at], [{ x: at.x + 30, y: at.y + 150 }]);
  await touch.lift({ x: at.x + 30, y: at.y + 150 });
  await expect.poll(() => zoomPercent(page)).toBeGreaterThan(stepped * 1.8);
  const ratio = await zoomPercent(page) / stepped;
  const zoomed = await centre(page, 'Forest clearing');
  expect(zoomed.x - at.x).toBeCloseTo((board.x - at.x) * ratio, -1.3);
  expect(zoomed.y - at.y).toBeCloseTo((board.y - at.y) * ratio, -1.3);
  // Dragged up, it zooms out, and selects nothing.
  const level = await zoomPercent(page);
  await page.touchscreen.tap(at.x, at.y);
  await touch.down(at);
  await touch.slide([at], [{ x: at.x, y: at.y - 150 }]);
  await touch.lift({ x: at.x, y: at.y - 150 });
  await expect.poll(() => zoomPercent(page)).toBeLessThan(level * .6);
  await expect(page.locator('.table-piece.selected')).toHaveCount(0);
});

test('on a phone the camera\'s buttons are a submenu of the slimmer table tools, at the top left', async ({ page }) => {
  await expect(page.locator('.zoom-control')).toHaveCount(0);
  const tools = (await page.locator('.floating-tools').boundingBox())!;
  expect(tools.width).toBeLessThanOrEqual(46);
  const menu = page.getByRole('group', { name: 'Camera' });
  await expect(menu).toHaveCount(0);
  await (await tableTool(page, 'Camera')).tap();
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThan(tools.x + tools.width);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  const level = Number((await menu.getByRole('button', { name: 'Fit table' }).innerText()).replace(/\D/g, ''));
  await menu.getByRole('button', { name: 'Zoom in', exact: true }).tap();
  await menu.getByRole('button', { name: 'Zoom in', exact: true }).tap();
  await expect.poll(async () => Number((await menu.getByRole('button', { name: 'Fit table' }).innerText()).replace(/\D/g, ''))).toBeGreaterThan(level);
  // A tap anywhere else closes it.
  const at = await emptyTable(page);
  await page.touchscreen.tap(at.x, at.y);
  await expect(menu).toHaveCount(0);
});

test('on a phone the table tools collapse into one button showing the current tool, which opens them', async ({ page }) => {
  const tools = page.locator('.floating-tools'), collapsed = collapsedTools(page);
  const collapse = page.getByRole('button', { name: 'Collapse table tools', exact: true });
  // Collapsed, they're one button: the current tool, with nothing else beside it.
  await expect(collapsed).toHaveAccessibleName('Table tools: Select and move');
  await expect(collapsed).toHaveAttribute('aria-expanded', 'false');
  await expect(tools.getByRole('button')).toHaveCount(1);
  const at = (await collapsed.boundingBox())!;
  // A tap opens them, with a button to collapse them again in its place.
  await collapsed.tap();
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  for (const name of ['Select and move', 'Pan table', 'Select several', 'Camera']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  const place = (await collapse.boundingBox())!;
  expect(Math.abs(place.x - at.x) + Math.abs(place.y - at.y)).toBeLessThan(2);
  // Picking a tool leaves them open; collapsed, the button shows it.
  await page.getByRole('button', { name: 'Pan table', exact: true }).tap();
  await expect(collapse).toBeVisible();
  await collapse.tap();
  await expect(collapsed).toHaveAccessibleName('Table tools: Pan table');
  await expect(page.getByRole('button', { name: 'Pan table', exact: true })).toHaveCount(0);
  // Select several shows as the tool while it's on.
  await collapsed.tap();
  await page.getByRole('button', { name: 'Select and move', exact: true }).tap();
  await page.getByRole('button', { name: 'Select several', exact: true }).tap();
  await collapse.tap();
  await expect(collapsed).toHaveAccessibleName('Table tools: Select several');
  // Collapsing them closes the Camera submenu too.
  await collapsed.tap();
  await page.getByRole('button', { name: 'Camera', exact: true }).tap();
  await expect(page.getByRole('group', { name: 'Camera' })).toBeVisible();
  await collapse.tap();
  await expect(page.getByRole('group', { name: 'Camera' })).toHaveCount(0);
  await collapsed.tap();
  await expect(page.getByRole('group', { name: 'Camera' })).toHaveCount(0);
});

test('a toggle a finger switches off doesn’t stay highlighted (a phone keeps :hover on what was tapped last)', async ({ page }) => {
  const background = (target: ReturnType<Page['locator']>) => target.evaluate(element => getComputedStyle(element).backgroundColor);
  const several = await tableTool(page, 'Select several');
  const untouched = await background(page.getByRole('button', { name: 'Pan table', exact: true }));
  await several.tap();
  await expect(several).toHaveAttribute('aria-pressed', 'true');
  await several.tap();
  await expect(several).toHaveAttribute('aria-pressed', 'false');
  expect(await several.evaluate(element => element.matches(':hover'))).toBe(true);
  await expect.poll(() => background(several)).toBe(untouched);
  // The Actions menu's switches alike.
  await page.getByRole('button', { name: 'Actions', exact: true }).tap();
  await page.getByRole('menuitem', { name: 'Visibility', exact: true }).tap();
  const grids = page.getByRole('menuitemcheckbox', { name: 'Grids', exact: true });
  const idle = await background(page.getByRole('menuitemcheckbox', { name: 'Player names on cursors', exact: true }));
  await grids.tap();
  await expect(grids).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => background(grids)).toBe(idle);
});

test('on a phone, a piece a finger picks or drags shows no preview; Fullscreen preview is in the selection bar', async ({ page }) => {
  const touch = await fingers(page);
  const die = await centre(page, 'Spirit die');
  await page.touchscreen.tap(die.x, die.y);
  const bar = page.getByRole('toolbar', { name: 'Selected pieces' });
  await expect(bar).toBeVisible();
  await expect(page.locator('.hover-preview')).toHaveCount(0);
  const moved = { x: die.x + 40, y: die.y + 30 };
  await touch.down(die);
  await touch.slide([die], [moved]);
  await expect(page.locator('.hover-preview')).toHaveCount(0);
  await touch.lift(moved);
  await bar.getByRole('button', { name: 'Fullscreen preview', exact: true }).tap();
  await expect(page.getByRole('dialog', { name: 'Fullscreen preview: Spirit die' })).toBeVisible();
});
