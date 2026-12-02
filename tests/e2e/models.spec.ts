import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { choose } from './searchSelect';
import { pawnBundle } from '../unityFixture';

const HOUSE = readFileSync(new URL('../fixtures-models/house.obj', import.meta.url));
type Stored = { components: { name: string; kind: string; id: string; model?: { materials: { name: string; color?: string }[]; snapshots: { name: string; mime: string; width: number; height: number; data: string }[] } }[] };
const storedProject = (page: import('@playwright/test').Page) => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0]) as Promise<Stored>;

test('An OBJ mesh is a 3D model: turned in the designer, recoloured, and its snapshot shown by an image layer', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add component', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('dialog').getByRole('tab', { name: 'Assets', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^3D models/ }).click();
  await (await chooser).setFiles({ name: 'House.obj', mimeType: 'text/plain', buffer: HOUSE });

  // The model opens in its designer: a 3D view, the mesh's materials, and no snapshots yet.
  const view = page.getByRole('img', { name: '3D view of House: drag its rings to turn it, scroll to zoom', exact: true });
  await expect(view).toBeVisible();
  const settings = page.getByRole('complementary', { name: 'Model settings', exact: true });
  await expect(settings).toContainText('House.obj · OBJ · 48 vertices');
  await expect(settings.locator('.model-material summary')).toHaveText(['walls', 'roof']);
  await expect(page.getByRole('button', { name: 'Edit House', exact: true })).toBeVisible();
  // The library offers a Models filter once the project has a model.
  await expect(page.locator('.library-filters').getByRole('button', { name: 'Models', exact: true })).toBeVisible();

  // Its angles can be typed: level it.
  const angle = (axis: string) => settings.getByLabel(`${axis} angle (°)`, { exact: true });
  for (const axis of ['X', 'Y', 'Z']) { await angle(axis).fill('0'); await angle(axis).press('Enter'); }
  await expect(angle('X')).toHaveValue('0');
  await expect(angle('Y')).toHaveValue('0');
  // Drag the gizmo's outer ring (about the line of sight) a little over a quarter of the way round, holding Ctrl: the
  // turn snaps to 15° steps.
  const box = (await view.boundingBox())!;
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 }, ring = box.height / 2 * 0.9;
  await page.mouse.move(centre.x, centre.y - ring);
  await page.keyboard.down('Control');
  await expect(settings.getByRole('status')).toHaveText('Snapping to 15°.');
  await page.mouse.down();
  for (const degrees of [10, 20, 30, 40]) await page.mouse.move(centre.x + ring * Math.sin(degrees * Math.PI / 180), centre.y - ring * Math.cos(degrees * Math.PI / 180));
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expect(settings.getByRole('status')).toHaveCount(0);
  await expect(angle('Z')).toHaveValue(/^-?45$/);
  await expect(angle('X')).toHaveValue('0');
  // The buttons turn by quarter and half turns: turn it over.
  await page.getByRole('button', { name: 'Flip about X', exact: true }).click();
  await expect(angle('X')).toHaveValue(/^-?180$/);
  // The view has an undo of its own: Ctrl+Z steps back through the flip and the drag, Ctrl+Y and the button step forward.
  const undo = page.getByRole('button', { name: 'Undo view change', exact: true }), redo = page.getByRole('button', { name: 'Redo view change', exact: true });
  await expect(redo).toBeDisabled();
  await page.keyboard.press('Control+z');
  await expect(angle('X')).toHaveValue('0');
  await expect(angle('Z')).toHaveValue(/^-?45$/);
  await page.keyboard.press('Control+z');
  await expect(angle('Z')).toHaveValue('0');
  await page.keyboard.press('Control+y');
  await expect(angle('Z')).toHaveValue(/^-?45$/);
  await redo.click();
  await expect(angle('X')).toHaveValue(/^-?180$/);
  await expect(redo).toBeDisabled();
  await expect(undo).toBeEnabled();
  await settings.getByLabel('Name', { exact: true }).fill('Underside');
  await settings.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await expect(settings.getByRole('textbox', { name: 'Name of snapshot Underside', exact: true })).toBeVisible();
  let stored = await storedProject(page);
  const house = stored.components.find(item => item.name === 'House')!;
  expect(house.model!.snapshots).toHaveLength(1);
  const [shot] = house.model!.snapshots;
  expect(shot).toMatchObject({ name: 'Underside', mime: 'image/png' });
  expect(Math.max(shot.width, shot.height)).toBe(1024);
  // The picture has a transparent background: its corner pixel is see-through.
  const corner = await page.evaluate(async data => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, 1, 1).data[3];
  }, shot.data);
  expect(corner).toBe(0);

  // Recolour the roof.
  await settings.locator('.model-material summary', { hasText: 'roof' }).click();
  const roof = settings.locator('.model-material', { hasText: 'roof' });
  await roof.getByLabel('Roughness', { exact: true }).fill('0.2');
  await roof.getByLabel('Roughness', { exact: true }).blur();
  await expect.poll(async () => (await storedProject(page)).components.find(item => item.name === 'House')!.model!.materials).toEqual([expect.objectContaining({ name: 'roof', roughness: 0.2 })]);

  // An image layer on the cards shows the snapshot.
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await page.getByRole('button', { name: 'Add image', exact: true }).click();
  await choose(page, page, 'Imported texture or model', 'House');
  await expect(page.getByLabel('Snapshot', { exact: true })).toHaveAttribute('placeholder', 'Underside');
  await page.getByLabel('Snapshot', { exact: true }).fill('Underside');
  await expect(page.locator('.designer-canvas .node-image img').last()).toHaveAttribute('src', /^data:image\/png;base64,/);
  stored = await storedProject(page);
  expect(stored.components.find(item => item.name === 'House')!.kind).toBe('model');
});

test('A Unity asset bundle imports as a 3D model with its materials and their textures', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add component', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('dialog').getByRole('tab', { name: 'Assets', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^3D models/ }).click();
  await (await chooser).setFiles({ name: 'pawn.unity3d', mimeType: 'application/octet-stream', buffer: Buffer.from(pawnBundle({ compression: 2 })) });
  await expect(page.getByRole('img', { name: '3D view of pawn: drag its rings to turn it, scroll to zoom', exact: true })).toBeVisible();
  const settings = page.getByRole('complementary', { name: 'Model settings', exact: true });
  await expect(settings).toContainText('pawn.obj · OBJ · 6 vertices');
  await expect(settings.locator('.model-material summary')).toHaveText(['Wood']);
  // The material uses the bundle's texture, imported beside the model.
  await expect(page.getByRole('button', { name: 'Edit Wood grain', exact: true })).toBeVisible();
  const stored = await storedProject(page);
  const pawn = stored.components.find(item => item.name === 'pawn')!, grain = stored.components.find(item => item.name === 'Wood grain')!;
  expect(pawn.kind).toBe('model');
  expect(pawn.model!.materials).toEqual([expect.objectContaining({ name: 'Wood', color: '#ff8000', texture: grain.id })]);
  await settings.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await expect(settings.getByRole('textbox', { name: 'Name of snapshot View 1', exact: true })).toBeVisible();
  // Another bundle with the same texture (as a set's pieces share theirs) uses the texture the project has.
  await page.getByRole('button', { name: 'Add component', exact: true }).click();
  const again = page.waitForEvent('filechooser');
  await page.getByRole('dialog').getByRole('tab', { name: 'Assets', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^3D models/ }).click();
  await (await again).setFiles({ name: 'rook.unity3d', mimeType: 'application/octet-stream', buffer: Buffer.from(pawnBundle()) });
  await expect(page.getByRole('img', { name: '3D view of rook: drag its rings to turn it, scroll to zoom', exact: true })).toBeVisible();
  const both = await storedProject(page);
  expect(both.components.filter(item => item.kind === 'texture').map(item => item.name)).toEqual(['Wood grain']);
  expect(both.components.find(item => item.name === 'rook')!.model!.materials).toEqual([expect.objectContaining({ texture: grain.id })]);
});
