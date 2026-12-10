import { expect, test, type Page } from '@playwright/test';
import type { Component, Project } from '../../src/domain';
import { starterTable } from '../fixtures';

// The starter table with two bags: "Pouch" holding four amber tokens (bags, like stacks, hold stackable pieces only), and
// "Spring", an infinite bag that hands out amber. Dragging a bag takes a piece out (the default setting).
const project = starterTable();
const [card, token] = project.components;
const bag = (id: string, name: string, extra: Partial<Component> = {}): Component => ({ ...card, id, name, kind: 'bag', width: 120, height: 140, color: '#7b5a3a',
  csv: '', rows: [], flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, front: [], back: [], ...extra });
const tokens = project.instances.filter(item => item.componentId === token.id).slice(0, 4);
const pouchAt = { x: 300, y: 300 }, springAt = { x: 300, y: 620 };
const withBags: Project = {
  ...project,
  components: [...project.components, bag('pouch', 'Pouch'), bag('spring', 'Spring', { bag: { infinite: { componentId: token.id, row: 0 } } })],
  instances: [
    ...project.instances.map(item => tokens.some(t => t.id === item.id)
      ? { ...item, ...pouchAt, stack: 'pouch-1', order: tokens.findIndex(t => t.id === item.id), rotation: 0 } : item),
    { ...tokens[0], id: 'spring-1-1', ...springAt, stack: 'spring-1', order: 0 },
  ],
  stacks: [{ id: 'pouch-1', tag: '', ...pouchAt, rotation: 0, scale: 1, bag: 'pouch' }, { id: 'spring-1', tag: '', ...springAt, rotation: 0, scale: 1, bag: 'spring' }],
};
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [
  { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [withBags] }) },
  { name: 'tablecraft.last-project', value: withBags.id },
  { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true }) },
] }] } });

type Saved = Pick<Project, 'instances' | 'stacks'>;
const saved = (page: Page) => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0]) as Promise<Saved>;
const inBag = async (page: Page, id: string) => (await saved(page)).instances.filter(item => item.stack === id);
const dragFrom = async (page: Page, name: string, by: { x: number; y: number }) => {
  // The hover preview of the piece just dropped can open over the bag; move away until it closes.
  const viewport = (await page.locator('.table-viewport').boundingBox())!;
  await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height - 20);
  await expect(page.locator('.hover-preview')).toHaveCount(0);
  const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 6 });
  await page.mouse.up();
};

test('bags show themselves, not what they hold; taking from one takes a piece, and an infinite bag never runs out', async ({ page }) => {
  await page.goto('/');
  // The pouch shows the bag and how many it holds, never its top piece.
  const pouch = page.getByRole('button', { name: 'Bag Pouch, holds 4', exact: true });
  await expect(pouch).toBeVisible();
  await expect(pouch.locator('.bag-count')).toHaveText('4');
  await expect(page.getByRole('button', { name: 'Bag Spring, never runs out', exact: true })).toContainText('∞');
  await expect(page.getByRole('tree', { name: 'Table pieces', exact: true })).toContainText('Bag: Pouch');

  // Dragging the pouch takes one piece out.
  await dragFrom(page, 'Bag Pouch, holds 4', { x: 220, y: 0 });
  await expect.poll(async () => (await inBag(page, 'pouch-1')).length).toBe(3);
  await expect(page.getByRole('button', { name: 'Bag Pouch, holds 3', exact: true })).toBeVisible();

  // Dragging amber out of the spring leaves another; dropping it back in takes it back.
  await dragFrom(page, 'Bag Spring, never runs out', { x: 260, y: 0 });
  await expect.poll(async () => (await saved(page)).instances.some(item => item.id === 'spring-1-1' && !item.stack)).toBe(true);
  expect((await inBag(page, 'spring-1')).map(item => item.id)).toEqual(['spring-1-2']);
});

test('an emptied bag stays on the table as the bag, and pieces dropped on it go in', async ({ page }) => {
  await page.goto('/');
  for (let left = 4; left > 0; left--) {
    await dragFrom(page, `Bag Pouch, holds ${left}`, { x: 200 + left * 40, y: 120 });
    await expect.poll(async () => (await inBag(page, 'pouch-1')).length).toBe(left - 1);
  }
  const empty = page.getByRole('button', { name: 'Bag Pouch, empty', exact: true });
  await expect(empty).toBeVisible();
  await expect(empty.locator('.bag-face')).toBeVisible();
  // A spirit card dragged onto the empty bag goes in.
  const target = (await empty.boundingBox())!;
  const cardBox = (await page.locator('.table-viewport').getByRole('button', { name: 'Spirit cards', exact: true }).first().boundingBox())!;
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await inBag(page, 'pouch-1')).length).toBe(1);
  await expect(page.getByRole('button', { name: 'Bag Pouch, holds 1', exact: true })).toBeVisible();
});

test('a bag or a stack looks as it does on the table while dragged, and a piece taken from a bag leaves the bag in place', async ({ page }) => {
  await page.goto('/');
  const overlay = page.locator('.board-drag-preview');
  const midDrag = async (name: RegExp, shift: boolean, check: () => Promise<void>) => {
    const box = (await page.locator('.table-viewport').getByRole('button', { name }).first().boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.down();
    await page.mouse.move(from.x + 200, from.y + 30, { steps: 6 });
    await check();
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
  };
  // Taking a piece out (a plain drag): the piece follows the pointer, and the bag stays where it is.
  await midDrag(/^Bag Pouch, holds 4/, false, async () => {
    await expect(overlay.locator(':scope > .component-face')).toHaveClass(/component-token/);
    await expect(page.getByRole('button', { name: 'Bag Pouch, holds 3', exact: true })).not.toHaveClass(/drag-source/);
  });
  // Moving the whole bag (Shift): the bag itself follows the pointer.
  await midDrag(/^Bag Pouch, holds 3/, true, async () => {
    await expect(overlay.locator(':scope > .component-face')).toHaveClass(/component-bag/);
    await expect(overlay.locator('.component-token')).toHaveCount(0);
  });
  // Moving a whole stack: its top piece with the pieces under it.
  await midDrag(/, stack of \d+$/, true, async () => {
    await expect(overlay.locator(':scope > .stack-shadow')).toHaveCount(2);
  });
});
