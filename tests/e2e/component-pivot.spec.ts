import { expect, test, type Page } from '@playwright/test';

type Box = { x: number; y: number; width: number; height: number };
const field = (page: Page, name: string) => page.getByRole('spinbutton', { name, exact: true });
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
const centre = (at: Box) => ({ x: at.x + at.width / 2, y: at.y + at.height / 2 });
const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const sameBox = (a: Box, b: Box) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
/** The box of the first match once the canvas has stopped zooming to fit (it settles just after opening). */
const settled = async (page: Page, selector: string) => {
  let last = await box(page, selector);
  for (;;) {
    await page.waitForTimeout(150);
    const next = await box(page, selector);
    if (sameBox(next, last) < .01) return next;
    last = next;
  }
};
type Stored = { components: { id: string; name: string; pivotX?: number; pivotY?: number }[]; instances: { id: string; componentId: string; x: number; y: number; rotation: number; stack?: string }[] };
const project = (page: Page): Promise<Stored> => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0]);

test('a component pivot is set in the designer, keeps its pieces in place, and they turn about it on the table', async ({ page }) => {
  await page.goto('/');
  const start = await project(page);
  const cards = start.components.find(component => component.name === 'Spirit cards')!;
  // The middle loose spirit card lies straight (the sample turns its neighbours a little).
  const card = start.instances.find(item => item.componentId === cards.id && !item.stack && item.x === 995 && item.y === 482)!;
  expect(card.rotation).toBe(0);
  const piece = `.table-piece[data-piece-id="${card.id}"]`, deck = page.locator('.table-piece').filter({ has: page.locator('.stack-count') }).first();
  const before = await box(page, piece), deckBefore = (await deck.boundingBox())!;

  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).first().click();
  // With no layer selected, the Component section edits the pivot, and the canvas marks it: the centre by default.
  const marker = page.locator('.component-pivot');
  await expect(page.getByRole('radio', { name: 'Component pivot center', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(field(page, 'Pivot X')).toHaveValue('0.5');
  const artboard = await settled(page, '.artboard');
  expect(near(centre(await box(page, '.component-pivot')), centre(artboard))).toBeLessThan(1.5);

  // Dragged near a corner, it snaps there.
  await marker.hover();
  await page.mouse.down();
  await page.mouse.move(artboard.x + 4, artboard.y + 3, { steps: 6 });
  await page.mouse.up();
  await expect(field(page, 'Pivot X')).toHaveValue('0');
  await expect(field(page, 'Pivot Y')).toHaveValue('0');
  await expect(page.getByRole('radio', { name: 'Component pivot top left', exact: true })).toHaveAttribute('aria-checked', 'true');
  expect(near(centre(await box(page, '.component-pivot')), { x: artboard.x, y: artboard.y })).toBeLessThan(1.5);

  // Its feet: the bottom middle.
  await page.getByRole('radio', { name: 'Component pivot bottom', exact: true }).click();
  await expect(field(page, 'Pivot X')).toHaveValue('0.5');
  await expect(field(page, 'Pivot Y')).toHaveValue('1');
  expect(near(centre(await box(page, '.component-pivot')), { x: artboard.x + artboard.width / 2, y: artboard.y + artboard.height })).toBeLessThan(1.5);
  // Selecting a layer hides the component's marker for the layer's own.
  await page.getByRole('button', { name: 'Card name', exact: true }).click();
  await expect(marker).toHaveCount(0);

  // On the table nothing moved, though X/Y now place each card's bottom middle (the card is 308 tall at 72%).
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  await expect.poll(async () => sameBox(await box(page, piece), before)).toBeLessThan(1);
  expect(sameBox((await deck.boundingBox())!, deckBefore)).toBeLessThan(1);
  const stored = await project(page);
  expect(stored.components.find(component => component.id === cards.id)).toMatchObject({ pivotX: .5, pivotY: 1 });
  const moved = stored.instances.find(item => item.id === card.id)!;
  expect(moved.x).toBeCloseTo(995, 1);
  expect(moved.y).toBeCloseTo(482 + 154 * .72, 1);
  for (const item of stored.instances.filter(item => item.stack === 'starter-deck')) expect(item.y).toBeCloseTo(400 + 154 * .72, 1);

  // A quarter turn swings it about its feet: it now lies to their right, centred on them.
  const feet = { x: before.x + before.width / 2, y: before.y + before.height };
  await page.locator(piece).hover();
  await page.keyboard.press('e');
  await expect.poll(async () => (await project(page)).instances.find(item => item.id === card.id)!.rotation).toBe(90);
  // (Once the turn has finished animating.)
  await expect.poll(async () => {
    const turned = await box(page, piece);
    return Math.max(Math.abs(turned.x - feet.x), Math.abs(turned.width - before.height), Math.abs(centre(turned).y - feet.y));
  }).toBeLessThan(1.5);
});
