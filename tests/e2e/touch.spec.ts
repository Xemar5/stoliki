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
});
