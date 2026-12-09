import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeInstance, makeNode, type Component, type Project } from '../../src/domain';
import { starterTable } from '../fixtures';

// A small marker, shown many times its size in the designer and when the table focuses it. Its layers sit at fractions
// of a pixel: a red shape whose middle is at x 10.3, and a blue frame whose middle is at x 10.55.
const SIZE = 30;
const marker: Component = { id: 'subpixel-marker', name: 'Marker', kind: 'token', width: SIZE, height: SIZE, color: '#ffffff', csv: '', rows: [], back: [],
  flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '',
  front: [
    makeNode('shape', { id: 'red-box', name: 'Red box', shapeKind: 'rectangle', x: 5.3, y: 6, width: 10, height: 8, fill: '#ff0000' }),
    makeNode('frame', { id: 'blue-bar', name: 'Blue bar', x: 5.55, y: 18, width: 10, height: 6, fill: '#0000ff' }),
  ] };
const base = starterTable();
const project: Project = { ...base, components: [...base.components, marker], instances: [...base.instances, makeInstance(marker.id, 0, 700, 1200)] };

/**
 * Where a colour's middle is across the face, in component pixels from its left edge, measured on screen along the row
 * at `y` (component pixels): each screen pixel counts by how much of the colour it shows.
 */
async function middleOf(page: Page, face: Locator, colour: 'red' | 'blue', y: number) {
  const box = (await face.boundingBox())!, zoom = box.width / SIZE;
  const clip = { x: Math.floor(box.x), y: Math.round(box.y + y * zoom) - 1, width: Math.ceil(box.width) + 1, height: 3 };
  const shot = (await page.screenshot({ clip })).toString('base64');
  const middle = await page.evaluate(async ({ png, colour }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: 'image/png' }));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data, row = Math.floor(bitmap.height / 2);
    let total = 0, weighted = 0;
    for (let x = 0; x < bitmap.width; x++) {
      const at = 4 * (row * bitmap.width + x), [r, g, b] = [data[at], data[at + 1], data[at + 2]];
      const share = Math.max(0, colour === 'red' ? (r - g) / 255 : (b - r) / 255);
      total += share; weighted += share * (x + .5);
    }
    return weighted / total;
  }, { png: shot, colour });
  return { at: (clip.x + middle - box.x) / zoom, zoom };
}

test.describe('layers placed at fractions of a pixel', () => {
  test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [
    { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [project] }) },
    { name: 'tablecraft.last-project', value: project.id },
    { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true }) },
  ] }] } });

  test('are drawn where they are, not rounded to whole pixels, in the designer and on the table', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Edit Marker', exact: true }).click();
    const face = page.locator('.artboard .component-face').first();
    await expect(face.locator('[data-node-id="red-box"]')).toBeVisible();
    for (let step = 0; step < 9; step++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await page.mouse.move(0, 0);

    // Rounded to whole pixels they'd be drawn at 10 and 11 (or 10), a whole zoomed pixel off.
    const red = await middleOf(page, face, 'red', 10), blue = await middleOf(page, face, 'blue', 21);
    expect(red.zoom).toBeGreaterThan(6);
    expect(red.at).toBeCloseTo(10.3, 1);
    expect(blue.at).toBeCloseTo(10.55, 1);

    // Moving a layer by a fraction of a pixel moves what's drawn by as much.
    await page.locator('.layer-row', { hasText: 'Red box' }).click();
    const x = page.getByLabel('X', { exact: true });
    await x.fill('5.6');
    await x.press('Enter');
    await page.mouse.move(0, 0);
    await expect.poll(async () => (await middleOf(page, face, 'red', 10)).at).toBeCloseTo(10.6, 1);

    // On the table, focused (and so zoomed in), too.
    await page.getByRole('button', { name: 'Playground', exact: true }).click();
    const piece = page.locator(`.table-viewport .table-piece[data-piece-id="${project.instances.at(-1)!.id}"]`);
    await piece.click();
    await page.locator('.action-grid').getByRole('button', { name: /^Focus/ }).click();
    await expect(page.locator('.table-world')).toHaveAttribute('data-settled', '');
    await page.keyboard.press('Escape');
    await page.mouse.move(0, 0);
    const tableFace = piece.locator('.component-face');
    const onTable = await middleOf(page, tableFace, 'red', 10);
    expect(onTable.zoom).toBeGreaterThan(4);
    expect(onTable.at).toBeCloseTo(10.6, 1);
    expect((await middleOf(page, tableFace, 'blue', 21)).at).toBeCloseTo(10.55, 1);
  });
});
