import { expect, test, type Page } from '@playwright/test';
import { makeInstance, makeNode, type Archive, type Component, type Instance, type Project } from '../../src/domain';
import { template } from '../../src/templates';
import { starterTable } from '../fixtures';
import { savedWorkspace } from './savedWorkspace';

const SCRIPTS = `function named(piece, player, value) memory.named = value end
function nestedPress(piece, player, layer) memory.pressed = (memory.pressed or 0) + 1 end
function panelRun(piece) memory.panel = true end`;

function inputComponent(id: string, input: Component['input'], action?: string): Component {
  return { ...template('input'), id, name: id, input: { placeholder: 'Type here…', ...input }, ...action ? { action } : {} };
}

/** A table with a live field, a delayed one, a multiline one, and a panel with a button and a field nested in it. */
async function seed(page: Page, typed: Record<string, Instance['inputs']> = {}) {
  const project: Project = starterTable();
  const live = inputComponent('live', {}, 'named'), delayed = inputComponent('delayed', { delayed: true }), notes = inputComponent('notes', { multiline: true });
  const button: Component = { ...template('button'), id: 'press', name: 'Press', action: 'nestedPress' };
  const panel: Component = { ...template('artwork'), id: 'panel', name: 'Panel', kind: 'card', width: 300, height: 200, color: '#e9e5d7', action: 'panelRun',
    front: [
      makeNode('component', { id: 'slot-button', componentId: button.id, x: 20, y: 20, width: 170, height: 56 }),
      makeNode('component', { id: 'slot-field', componentId: live.id, x: 20, y: 120, width: 240, height: 52 }),
    ] };
  project.components = [...project.components, live, delayed, notes, button, panel];
  const place = (componentId: string, id: string, x: number, y: number): Instance => ({ ...makeInstance(componentId, 0, x, y), id, ...typed[id] ? { inputs: typed[id] } : {} });
  // Only these pieces, apart from one another.
  project.instances = [place('live', 'live-piece', 500, 300), place('delayed', 'delayed-piece', 500, 420), place('notes', 'notes-piece', 500, 540),
    place('press', 'button-piece', 900, 300), place('panel', 'panel-piece', 900, 520)];
  project.scripts = [{ id: 'rules', name: 'Rules', source: SCRIPTS }];
  project.settings.snap = false;
  const archive: Archive = { format: 'tablecraft', version: 1, projects: [project] };
  await page.addInitScript(({ archive, id }) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('tablecraft.workspace.v1', JSON.stringify(archive));
    localStorage.setItem('tablecraft.last-project', id);
  }, { archive, id: project.id });
  await page.goto('/');
  await expect(page.locator('[data-piece-id="live-piece"]')).toBeVisible();
}
const saved = async (page: Page) => (await savedWorkspace(page)).projects[0];
const inputsOf = async (page: Page, id: string) => (await saved(page)).instances.find(item => item.id === id)?.inputs;
const piece = (page: Page, id: string) => page.locator(`.table-viewport [data-piece-id="${id}"]`);
const cursor = (page: Page, selector: string) => page.locator(selector).first().evaluate(element => getComputedStyle(element).cursor);

test('buttons and input fields show their cursors, also when nested in another piece', async ({ page }) => {
  await seed(page);
  expect(await cursor(page, '.table-viewport [data-piece-id="button-piece"]')).toBe('pointer');
  expect(await cursor(page, '.table-viewport [data-piece-id="live-piece"]')).toBe('text');
  expect(await cursor(page, '.table-viewport [data-piece-id="panel-piece"]')).toBe('grab');
  expect(await cursor(page, '.table-viewport [data-piece-id="panel-piece"] .control-button')).toBe('pointer');
  expect(await cursor(page, '.table-viewport [data-piece-id="panel-piece"] .control-input')).toBe('text');
});

test('a live field applies as it’s typed, Escape puts the value back, and undo goes back to before it was pressed', async ({ page }) => {
  await seed(page);
  const field = piece(page, 'live-piece');
  await expect(field).toContainText('Type here…');
  await field.click();
  const editor = field.locator('.field-editor');
  await expect(editor).toBeFocused();
  // While it's typed into, its face is laid out at its own size, not at LAYOUT_SCALE times it scaled down, which would
  // shrink the caret (a layout pixel wide) to nothing.
  const layoutZoom = () => field.locator('.face-layers').evaluate(element => getComputedStyle(element).zoom);
  await expect.poll(layoutZoom).toBe('1');
  // Table shortcuts (f flips, q and e turn, s searches) stay out of the way while typing.
  await page.keyboard.type('Fresque');
  await expect.poll(() => inputsOf(page, 'live-piece')).toEqual({ '': { text: 'Fresque' } });
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect.poll(layoutZoom).toBe('20');
  await expect(field).toContainText('Type here…');
  await expect.poll(() => inputsOf(page, 'live-piece')).toBeUndefined();

  await field.click();
  await expect(editor).toBeFocused();
  await page.keyboard.type('Grace');
  await page.keyboard.press('Enter');
  await expect(editor).toHaveCount(0);
  await expect(field).toHaveText('Grace');
  // Submitting ran its action, and it never selected the piece.
  await expect.poll(async () => (await saved(page)).memory?.named).toBe('Grace');
  await expect(field).not.toHaveClass(/selected/);
  // Again, from Grace: undo goes back to Grace, then to before the first edit.
  await field.click();
  await expect(editor).toBeFocused();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Ada');
  await page.keyboard.press('Enter');
  await expect(field).toHaveText('Ada');
  await page.keyboard.press('Control+Z');
  await expect(field).toHaveText('Grace');
  await page.keyboard.press('Control+Z');
  await expect(field).toContainText('Type here…');
  await expect.poll(async () => (await saved(page)).memory?.named).toBeUndefined();
});

test('a delayed field shows what’s typed but applies it only when submitted, and Escape drops it', async ({ page }) => {
  await seed(page);
  const field = piece(page, 'delayed-piece');
  await field.click();
  await page.keyboard.type('Hello');
  await expect(field.locator('.field-editor')).toHaveValue('Hello');
  await page.waitForTimeout(300);
  expect(await inputsOf(page, 'delayed-piece')).toBeUndefined();
  await page.keyboard.press('Enter');
  await expect(field).toHaveText('Hello');
  await expect.poll(() => inputsOf(page, 'delayed-piece')).toEqual({ '': { text: 'Hello' } });
  await field.click();
  await page.keyboard.type(' there');
  await page.keyboard.press('Escape');
  await expect(field).toHaveText('Hello');
  await page.keyboard.press('Control+Z');
  await expect(field).toContainText('Type here…');
});

test('a multiline field takes Enter as a new line and submits when it’s left', async ({ page }) => {
  await seed(page);
  const field = piece(page, 'notes-piece');
  await field.click();
  await page.keyboard.type('first');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second');
  await expect(field.locator('textarea.field-editor')).toHaveValue('first\nsecond');
  // Leaving it (pressing the table) submits.
  const box = (await page.locator('.table-viewport').boundingBox())!;
  await page.mouse.click(box.x + 40, box.y + box.height - 40);
  await expect(field.locator('.field-editor')).toHaveCount(0);
  await expect.poll(() => inputsOf(page, 'notes-piece')).toEqual({ '': { text: 'first\nsecond' } });
});

test('a button and a field nested in a piece act on their own, and only they do', async ({ page }) => {
  await seed(page);
  const panel = piece(page, 'panel-piece');
  await panel.locator('.control-button').click();
  await expect.poll(async () => (await saved(page)).memory?.pressed).toBe(1);
  // Pressing the nested button neither selects nor drags the panel, nor runs the panel's own action.
  await expect(panel).not.toHaveClass(/selected/);
  expect((await saved(page)).memory?.panel).toBeUndefined();
  await panel.locator('.control-input').click();
  const editor = panel.locator('.field-editor');
  await expect(editor).toBeFocused();
  await page.keyboard.type('Nested');
  await page.keyboard.press('Enter');
  await expect(panel.locator('.control-input')).toHaveText('Nested');
  await expect.poll(() => inputsOf(page, 'panel-piece')).toEqual({ 'slot-field': { text: 'Nested' } });
  // Its own field's action ran with the nested value; the panel's own field (it has none) and other pieces are untouched.
  await expect.poll(async () => (await saved(page)).memory?.named).toBe('Nested');
  expect(await inputsOf(page, 'live-piece')).toBeUndefined();
  // Elsewhere on the panel, it's a piece as ever: a click selects it.
  const box = (await panel.boundingBox())!;
  await page.mouse.click(box.x + box.width - 12, box.y + box.height / 2 - 20);
  await expect(panel).toHaveClass(/selected/);
});

test('what’s typed shows wherever the piece does: previews, while dragged and in the inspector', async ({ page }) => {
  await seed(page, { 'live-piece': { '': { text: 'Hello there' } }, 'panel-piece': { 'slot-field': { text: 'Nested words' } } });
  const field = piece(page, 'live-piece');
  await expect(field).toContainText('Hello there');
  // The hover preview and the fullscreen preview.
  await field.hover();
  await expect(page.locator('.hover-preview')).toContainText('Hello there');
  await page.keyboard.press('z');
  const fullscreen = page.getByRole('dialog', { name: 'Fullscreen preview: live' });
  await expect(fullscreen).toContainText('Hello there');
  await page.keyboard.press('Escape');
  await expect(fullscreen).toHaveCount(0);
  await page.mouse.move(0, 0);
  await piece(page, 'panel-piece').hover();
  await expect(page.locator('.hover-preview')).toContainText('Nested words');
  await page.mouse.move(0, 0);
  // Dragged, the piece above the panels shows it too.
  const box = (await field.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 6 });
  await expect(page.locator('.board-drag-preview')).toContainText('Hello there');
  await page.mouse.up();
  await expect(page.locator('.board-drag-preview')).toHaveCount(0);
  // Selected, the inspector's picture of it.
  await page.locator('#playground-pieces-panel').getByRole('button', { name: /^live/ }).click();
  await expect(page.locator('.selected-component')).toContainText('Hello there');
});
