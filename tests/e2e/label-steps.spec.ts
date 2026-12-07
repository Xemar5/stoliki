import { expect, test, type Page } from '@playwright/test';
import { labelWidth } from '../../src/pieceLabels';

const slider = (page: Page, name: string) => page.getByRole('slider', { name, exact: true });
const steps = (page: Page) => page.getByRole('slider').evaluateAll(handles => handles.map(handle => Number(handle.getAttribute('aria-valuenow'))));
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('tablecraft.settings.v1')!).labelSteps as number[]);
/** Moves a handle to a value with the arrow keys, as a keyboard user would. */
async function setStep(page: Page, name: string, value: number) {
  const handle = slider(page, name);
  await handle.focus();
  for (let n = 0; n < 50; n++) {
    const now = Number(await handle.getAttribute('aria-valuenow'));
    if (now === value) return;
    await page.keyboard.press(now < value ? 'ArrowRight' : 'ArrowLeft');
  }
  throw new Error(`${name} didn't reach ${value}`);
}
const centre = async (page: Page, name: string) => { const box = (await slider(page, name).boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
async function drag(page: Page, from: { x: number; y: number }, dx: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y, { steps: 6 });
  await page.mouse.up();
}

test('Settings → Labels under pieces sets where labels shrink to an icon, a dot or nothing, on one slider with three handles', async ({ page }) => {
  await page.goto('/');
  // At 25% the deck (220 × 308 px cards at 72%) is 39.6 px across on screen, 98% of its "12" label's width.
  await page.locator('.zoom-control').getByRole('button', { name: 'Fit table' }).hover();
  await page.getByRole('button', { name: 'Zoom to 25%', exact: true }).click();
  const deck = page.locator('.table-world').getByRole('button', { name: 'Spirit cards, stack of 12', exact: true }), label = deck.locator('.piece-labels');
  expect(100 * Math.min(220, 308) * .72 * .25 / labelWidth(['12'])).toBeCloseTo(98.2, 0);
  // By default (icon from 40%, icon and text from 100%) it shows just its icon.
  await expect(label).toHaveClass(/compact/);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Labels under pieces' })).toBeVisible();
  expect(await steps(page)).toEqual([15, 40, 100]);
  await expect(page.locator('.threshold-legend small')).toHaveText(['below 15%', '15–40%', '40–100%', 'from 100%']);
  // Icon and text from 95%: the whole label.
  await setStep(page, 'Icon and text from', 95);
  await expect(label).not.toHaveClass(/compact|dots/);
  await expect(label).toContainText('12');
  // Icon from 100% (icon and text from 200%): a dot, its count kept for screen readers.
  await setStep(page, 'Icon and text from', 200);
  await setStep(page, 'Icon from', 100);
  await expect(label).toHaveClass(/dots/);
  await expect(label.locator('svg')).toHaveCount(0);
  await expect(label.locator('.visually-hidden')).toHaveText('12');
  // Dot from 100% too: no label (the piece still says its count).
  await setStep(page, 'Dot from', 100);
  await expect(label).toHaveCount(0);
  await expect(deck).toBeAttached();
  // Handles stop at their neighbours.
  await page.keyboard.press('End');
  expect(await steps(page)).toEqual([100, 100, 200]);
  expect(await saved(page)).toEqual([100, 100, 200]);
  await expect(page.locator('.threshold-legend small')).toHaveText(['below 100%', '100–100%', '100–200%', 'from 200%']);

  // The steps are saved in this browser.
  await page.reload();
  await expect(deck).toBeAttached();
  expect(await saved(page)).toEqual([100, 100, 200]);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  expect(await steps(page)).toEqual([100, 100, 200]);
  await page.getByRole('button', { name: 'Restore default steps', exact: true }).click();
  expect(await steps(page)).toEqual([15, 40, 100]);
  await expect(page.getByRole('button', { name: 'Restore default steps', exact: true })).toBeDisabled();

  // With the mouse: a press on a handle doesn't move it; dragging does, up to its neighbour.
  await page.mouse.click(...Object.values(await centre(page, 'Icon from')) as [number, number]);
  expect(await steps(page)).toEqual([15, 40, 100]);
  const track = (await page.locator('.threshold-track').boundingBox())!;
  await drag(page, await centre(page, 'Icon from'), track.width);
  expect(await steps(page)).toEqual([15, 100, 100]);
  // Where two handles meet, the way the drag goes picks one: left moves the lower, right the upper.
  const met = await centre(page, 'Icon from');
  await drag(page, met, -track.width * .1);
  const [, icon, full] = await steps(page);
  expect(icon).toBeLessThan(100);
  expect(full).toBe(100);
  await setStep(page, 'Icon from', 100);
  await drag(page, met, track.width * .1);
  const [, iconAfter, fullAfter] = await steps(page);
  expect(iconAfter).toBe(100);
  expect(fullAfter).toBeGreaterThan(100);
  // Pressing the track brings the nearest handle there.
  await page.mouse.click(track.x + 2, track.y + track.height / 2);
  expect((await steps(page))[0]).toBe(0);
  expect(await saved(page)).toEqual(await steps(page));
});
