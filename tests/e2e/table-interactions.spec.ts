import { expect, test, type Page } from '@playwright/test';
import type { Archive, Project } from '../../src/domain';
import { template } from '../../src/templates';
import { starterTable } from '../fixtures';
import { toggleHeader } from './headerMenus';

/** Opens the app on the starter table, changed first by `edit`. */
async function open(page: Page, edit: (project: Project) => void) {
  const project = starterTable();
  edit(project);
  await page.addInitScript(([workspace, id]) => {
    localStorage.setItem('tablecraft.workspace.v1', workspace);
    localStorage.setItem('tablecraft.last-project', id);
  }, [JSON.stringify({ format: 'tablecraft', version: 1, projects: [project] }), project.id]);
  await page.goto('/');
  return project;
}
const saved = async (page: Page) => (await page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!)) as Archive).projects[0];
/** The two topmost table pieces on their own (not stacked, held or locked), so nothing covers them. */
const loose = (project: Project) => project.instances.filter(item => !item.holder && !item.stack && !item.locked && !item.group).slice(-2).reverse();

test('shortcuts work while a popup stays open, and act on the selection before the hovered piece', async ({ page }) => {
  const project = await open(page, p => {
    const notice = { ...template('popup'), name: 'Notice', popup: { anchor: 'top-right' as const, blur: false, closable: false, draggable: false } };
    p.components.push(notice);
    p.popups = [{ id: 'notice', componentId: notice.id, row: 0 }];
  });
  await expect(page.locator('.table-popup')).toBeVisible();
  const [a, b] = loose(project);
  const pieceA = page.locator(`[data-piece-id="${a.id}"]`), pieceB = page.locator(`[data-piece-id="${b.id}"]`);
  // A is selected, the pointer rests on B: L locks A.
  await pieceA.click();
  await pieceB.hover();
  await page.keyboard.press('l');
  await expect.poll(async () => (await saved(page)).instances.find(item => item.id === a.id)?.locked).toBe(true);
  expect((await saved(page)).instances.find(item => item.id === b.id)?.locked ?? false).toBe(false);
  // With nothing selected, the hovered piece.
  await page.keyboard.press('Escape');
  await pieceB.hover();
  await page.keyboard.press('l');
  await expect.poll(async () => (await saved(page)).instances.find(item => item.id === b.id)?.locked).toBe(true);
});

test('clicks, pick-ups and hovers reach the scripts, locked pieces included', async ({ page }) => {
  const project = await open(page, p => {
    p.scripts = [{ id: 'events', name: 'Events', source: [
      'function onClick(piece, player) memory.clicked = piece.id end',
      'function onPickUp(pieces, player) memory.picked = pieces[1].id end',
      'function onHover(piece, player) memory.hovered = piece.id end',
    ].join('\n') }];
    loose(p)[0].locked = true;
  });
  const [locked, free] = loose({ ...project, instances: project.instances.map(item => ({ ...item, locked: false })) });
  await page.locator(`[data-piece-id="${locked.id}"]`).click();
  await expect.poll(async () => (await saved(page)).memory?.clicked).toBe(locked.id);
  const piece = page.locator(`[data-piece-id="${free.id}"]`);
  await piece.hover();
  await expect.poll(async () => (await saved(page)).memory?.hovered).toBe(free.id);
  const box = (await piece.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 20, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await saved(page)).memory?.picked).toBe(free.id);
});

test('the table keeps its camera when you come back to it, and the script list reads from the left', async ({ page }) => {
  await open(page, () => undefined);
  const world = page.locator('.table-world');
  const transform = () => world.evaluate(element => getComputedStyle(element).transform);
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.getByRole('button', { name: 'Rotate camera right', exact: true }).click();
  await expect.poll(transform).not.toBe('none');
  await page.waitForTimeout(300);
  const before = await transform();
  await page.getByRole('button', { name: /Component designer/ }).click();
  await expect(world).toHaveCount(0);
  await page.getByRole('button', { name: /^Playground$/ }).click();
  await expect.poll(transform).toBe(before);

  await toggleHeader(page, 'Scripts');
  const scripts = page.getByRole('region', { name: 'Scripts', exact: true });
  await scripts.getByRole('button', { name: 'Create a script', exact: true }).click();
  // The name starts right after its icon, at the item's left, however wide the list is.
  const [item, name] = await Promise.all([scripts.locator('.script-name').boundingBox(), scripts.locator('.script-name span').boundingBox()]);
  expect(name!.x - item!.x).toBeLessThan(40);
  expect(item!.width - name!.width).toBeGreaterThan(60);
});
