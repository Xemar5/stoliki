import { expect, test, type Page } from '@playwright/test';

// Settings → Performance → Redraw while zooming (on by default): a zoom redraws the table on every step, as a plain
// transform without will-change (data-sharp), where it would otherwise be stretched on the compositor until it settles.
// Panning alone always moves on the compositor. See useCompositedTransform.
const world = (page: Page) => page.locator('.table-world');

/**
 * How the camera was drawn on each frame of a wheel zoom, a step a frame: redrawn on that step (`sharp`), stretched on
 * the compositor (`stretched`), or `settled` (a busy machine can take longer than the settle delay between two steps).
 */
const zoomFrames = (page: Page) => page.evaluate(async () => {
  const table = document.querySelector<HTMLElement>('.table-world')!, view = table.parentElement!.getBoundingClientRect();
  const frames: ('sharp' | 'stretched' | 'settled' | string)[] = [];
  for (let i = 0; i < 5; i++) {
    table.parentElement!.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: view.left + view.width / 2, clientY: view.top + view.height / 2, bubbles: true, cancelable: true }));
    await new Promise(resolve => requestAnimationFrame(resolve));
    const sharp = table.hasAttribute('data-sharp'), animated = table.getAnimations().length > 0, settled = table.hasAttribute('data-settled');
    const willChange = getComputedStyle(table).willChange;
    frames.push(sharp && !animated && !settled && willChange === 'auto' ? 'sharp' : animated && !sharp && !settled && willChange === 'transform' ? 'stretched'
      : settled && !sharp && !animated && willChange === 'auto' ? 'settled' : JSON.stringify({ sharp, animated, settled, willChange }));
  }
  return frames;
});

/** Pans the table with a middle drag and says whether the camera moved on the compositor meanwhile. */
async function panOnCompositor(page: Page) {
  const view = (await page.locator('.table-viewport').boundingBox())!;
  const x = view.x + 40, y = view.y + view.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'middle' });
  const seen: boolean[] = [];
  for (let i = 1; i <= 4; i++) {
    await page.mouse.move(x + i * 30, y + i * 10);
    seen.push(await world(page).evaluate(table => table.getAnimations().length > 0 && !table.hasAttribute('data-sharp')));
  }
  await page.mouse.up({ button: 'middle' });
  return seen;
}

test('a zoom redraws the table on every step, unless turned off in Settings; a pan stays on the compositor', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.table-piece').first()).toBeVisible();
  await expect(world(page)).toHaveAttribute('data-settled', '');

  // On by default: every step is drawn sharp, with nothing stretched on the compositor.
  const redrawn = await zoomFrames(page);
  expect(redrawn).toContain('sharp');
  for (const frame of redrawn) expect(['sharp', 'settled']).toContain(frame);
  // Once it stops, the camera settles as before (sizes that stay steady on screen follow then).
  await expect(world(page)).toHaveAttribute('data-settled', '');
  await expect(world(page)).not.toHaveAttribute('data-sharp');
  expect(await panOnCompositor(page)).toEqual([true, true, true, true]);
  await expect(world(page)).toHaveAttribute('data-settled', '');

  // Turned off: the zoom is stretched on the compositor until it settles.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const toggle = page.getByRole('dialog').getByRole('checkbox', { name: /Redraw while zooming/ });
  await expect(toggle).toBeChecked();
  await toggle.uncheck({ force: true });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tablecraft.settings.v1')!).zoomRedraw)).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const stretched = await zoomFrames(page);
  expect(stretched).toContain('stretched');
  for (const frame of stretched) expect(['stretched', 'settled']).toContain(frame);
  await expect(world(page)).toHaveAttribute('data-settled', '');
  await expect(world(page)).toHaveCSS('will-change', 'auto');

  // The choice stays after a reload.
  await page.reload();
  await expect(page.locator('.table-piece').first()).toBeVisible();
  await expect(world(page)).toHaveAttribute('data-settled', '');
  expect(await zoomFrames(page)).toContain('stretched');
});

/**
 * Zooms out a step a frame and says, for each frame, how the camera was drawn (as zoomFrames does) and the class and
 * on-screen height of the deck's label (the labels under pieces, src/pieceLabels.ts), and the table's --table-zoom.
 */
const labelFrames = (page: Page, steps: number) => page.evaluate(async steps => {
  const table = document.querySelector<HTMLElement>('.table-world')!, view = table.parentElement!.getBoundingClientRect();
  const deck = [...table.querySelectorAll<HTMLElement>(':scope > .table-piece')].find(piece => piece.querySelector('.stack-count'))!;
  const frames: { way: string; mode: string; height?: number; tableZoom: string }[] = [];
  for (let i = 0; i < steps; i++) {
    table.parentElement!.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, clientX: view.left + view.width / 2, clientY: view.top + view.height / 2, bubbles: true, cancelable: true }));
    await new Promise(resolve => requestAnimationFrame(resolve));
    const label = deck.querySelector('.piece-labels');
    frames.push({
      way: table.hasAttribute('data-sharp') ? 'sharp' : table.hasAttribute('data-settled') ? 'settled' : 'stretched',
      mode: !label ? 'none' : label.classList.contains('dots') ? 'dot' : label.classList.contains('compact') ? 'icon' : 'full',
      height: label?.getBoundingClientRect().height,
      tableZoom: table.style.getPropertyValue('--table-zoom'),
    });
  }
  return frames;
}, steps);

test('the labels under pieces keep their size and change mode on every redrawn zoom step; a stretched zoom scales them until it settles', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.table-piece').first()).toBeVisible();
  await expect(world(page)).toHaveAttribute('data-settled', '');
  const label = page.locator('.table-world > .table-piece').filter({ has: page.locator('.stack-count') }).first().locator('.piece-labels');
  await expect(label).not.toHaveClass(/compact|dots/);

  // Redrawn (the default): the label stays the same size on screen through the zoom, and shrinks to its icon, then a
  // dot, while the table is still zooming.
  const redrawn = await labelFrames(page, 40);
  const sharp = redrawn.filter(frame => frame.way === 'sharp');
  expect(sharp.length).toBeGreaterThan(20);
  for (const mode of ['full', 'icon']) {
    const heights = sharp.filter(frame => frame.mode === mode).map(frame => frame.height!);
    expect(heights.length, `frames showing the ${mode} label`).toBeGreaterThan(1);
    expect(Math.max(...heights) - Math.min(...heights), `${mode} label heights ${heights}`).toBeLessThan(.5);
  }
  expect(sharp.map(frame => frame.mode)).toContain('dot');
  // What else keeps a steady size (selection rings, order badges) still follows the zoom once it settles: changing
  // --table-zoom restyles every piece.
  expect(new Set(sharp.map(frame => frame.tableZoom)).size).toBe(1);
  await expect(world(page)).toHaveAttribute('data-settled', '');

  // Turned off (and reloaded, back at the starting zoom): the label scales with the stretched table and keeps its mode
  // until the zoom settles.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('dialog').getByRole('checkbox', { name: /Redraw while zooming/ }).uncheck({ force: true });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.table-piece').first()).toBeVisible();
  await expect(world(page)).toHaveAttribute('data-settled', '');
  await expect(label).not.toHaveClass(/compact|dots/);
  const stretched = (await labelFrames(page, 20)).filter(frame => frame.way === 'stretched');
  expect(stretched.length).toBeGreaterThan(10);
  for (const frame of stretched) expect(frame.mode).toBe('full');
  expect(stretched.at(-1)!.height!).toBeLessThan(stretched[0].height! * .5);
  await expect(world(page)).toHaveAttribute('data-settled', '');
  await expect(label).toHaveClass(/compact|dots/);
});
