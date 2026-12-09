import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeInstance, makeNode, type Component, type Project } from '../../src/domain';
import { starterTable } from '../fixtures';
import { savedWorkspace } from './savedWorkspace';

// A 120 × 120 circle filling its box, with a 24 px centred stroke: it reaches 12 px past every side of the box.
const SIZE = 120, REACH = 12;
function ring(id: string, name: string, clipContent?: false): Component {
  return { id, name, kind: 'token', width: SIZE, height: SIZE, color: 'transparent', csv: '', rows: [], back: [], flippable: false, hand: false, hideInHand: false,
    stackable: false, shufflable: false, stackTag: '', ...clipContent === false ? { clipContent } : {},
    front: [makeNode('shape', { name: 'Disc', shapeKind: 'ellipse', x: 0, y: 0, width: SIZE, height: SIZE, fill: '#40c8e0', stroke: '#d0309a', strokeWidth: 24 })] };
}
const open = ring('open-ring', 'Open ring', false), clipped = ring('clipped-ring', 'Clipped ring');
const base = starterTable();
const rings: Project = { ...base, components: [open, clipped], instances: [makeInstance(open.id, 0, 700, 450), makeInstance(clipped.id, 0, 1150, 450)] };

/** What each pixel along a line across the screen is: the stroke's magenta, the selection ring's green, or anything else. */
async function line(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  const clip = { x: Math.round(Math.min(from.x, to.x)), y: Math.round(Math.min(from.y, to.y)), width: Math.max(1, Math.round(Math.abs(to.x - from.x))), height: Math.max(1, Math.round(Math.abs(to.y - from.y))) };
  const shot = (await page.screenshot({ clip })).toString('base64');
  const kinds = await page.evaluate(async ({ png, vertical }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: 'image/png' }));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data, count = vertical ? bitmap.height : bitmap.width;
    return Array.from({ length: count }, (_, i) => {
      const at = 4 * (vertical ? i * bitmap.width + Math.floor(bitmap.width / 2) : Math.floor(bitmap.height / 2) * bitmap.width + i);
      const [r, g, b] = [data[at], data[at + 1], data[at + 2]];
      return r > 150 && g < 110 && b > 100 ? 'stroke' : g > 120 && g - b > 40 && g - r > 15 ? 'ring' : 'other';
    });
  }, { png: shot, vertical: clip.height > clip.width });
  // Ordered from `from` to `to`.
  return (to.x < from.x || to.y < from.y) ? kinds.reverse() : kinds;
}

/** Focuses the camera on a piece (selecting it) and returns its box on screen and the screen pixels per table pixel. */
async function focus(page: Page, piece: Locator) {
  await piece.click();
  await page.locator('.action-grid').getByRole('button', { name: /^Focus/ }).click();
  await expect(page.locator('.table-world')).toHaveAttribute('data-settled', '');
  await page.mouse.move(0, 0);
  const box = (await piece.boundingBox())!;
  return { box, zoom: box.width / SIZE };
}

test.describe('content outside a component\'s bounds', () => {
  test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [
    { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [rings] }) },
    { name: 'tablecraft.last-project', value: rings.id },
    { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true }) },
  ] }] } });

  test('a thick stroke on a circle that fills its box shows whole with clipping off and is cut off with it on; the ring encloses it', async ({ page }) => {
    await page.goto('/');
    const table = page.locator('.table-viewport');
    const openPiece = table.locator(`.table-piece[data-piece-id="${rings.instances[0].id}"]`), clippedPiece = table.locator(`.table-piece[data-piece-id="${rings.instances[1].id}"]`);
    await expect(openPiece.locator('.component-face')).toHaveClass(/unclipped-face/);
    await expect(clippedPiece.locator('.component-face')).not.toHaveClass(/unclipped-face/);

    const { box, zoom } = await focus(page, openPiece);
    const reach = REACH * zoom, cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    expect(reach).toBeGreaterThan(20);
    await expect(openPiece).toHaveClass(/selected/);
    // Along each side's middle, from 2 × reach + 20 px outside the box to 6 px inside it.
    const sides = [
      { from: { x: box.x - reach * 2 - 20, y: cy }, to: { x: box.x + 6, y: cy } },
      { from: { x: box.x + box.width + reach * 2 + 20, y: cy }, to: { x: box.x + box.width - 6, y: cy } },
      { from: { x: cx, y: box.y - reach * 2 - 20 }, to: { x: cx, y: box.y + 6 } },
      { from: { x: cx, y: box.y + box.height + reach * 2 + 20 }, to: { x: cx, y: box.y + box.height - 6 } },
    ];
    for (const { from, to } of sides) {
      const kinds = await line(page, from, to), edge = kinds.length - 6; // The box's edge, counted from the outer end.
      // The stroke shows past the box (its whole outer half), and nothing cut it there.
      const outside = kinds.slice(Math.round(edge - reach + 3), edge);
      expect(outside.filter(kind => kind === 'stroke').length).toBeGreaterThan(outside.length * .9);
      // The selection ring goes round what the piece draws: outside the stroke, never across it.
      const firstStroke = kinds.indexOf('stroke'), lastRing = kinds.lastIndexOf('ring');
      expect(lastRing).toBeGreaterThan(-1);
      expect(lastRing).toBeLessThan(firstStroke);
      expect(firstStroke).toBeLessThan(edge - reach + 3);
    }

    // What it draws past its box takes the pointer: a click on the stroke outside the box selects it.
    await page.keyboard.press('Escape');
    await expect(openPiece).not.toHaveClass(/selected/);
    await page.mouse.click(box.x - reach / 2, cy);
    await expect(openPiece).toHaveClass(/selected/);

    // The same circle with clipping on is cut off at its box.
    await page.getByRole('button', { name: 'Fit table', exact: true }).click();
    const clippedView = await focus(page, clippedPiece);
    const clippedReach = REACH * clippedView.zoom, ccy = clippedView.box.y + clippedView.box.height / 2;
    const kinds = await line(page, { x: clippedView.box.x - clippedReach * 2 - 20, y: ccy }, { x: clippedView.box.x + 6, y: ccy });
    const edge = kinds.length - 6;
    expect(kinds.slice(0, edge - 1).filter(kind => kind === 'stroke')).toHaveLength(0);
    // ...but it still draws the stroke's inner half, as it always did.
    expect(kinds.slice(edge, edge + 5).filter(kind => kind === 'stroke').length).toBeGreaterThan(3);
  });
});

test('the designer sets a shape\'s stroke alignment, and whether a component clips its content', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Amber token', exact: true }).click();
  await page.getByRole('button', { name: 'Token face', exact: true }).click();
  const alignment = page.getByRole('radiogroup', { name: 'Stroke alignment', exact: true });
  await expect(alignment.getByRole('radio', { name: 'Stroke centered', exact: true })).toHaveAttribute('aria-checked', 'true');
  const face = page.locator('.artboard .component-face').first();
  await expect(face.locator('clipPath')).toHaveCount(0);

  await alignment.getByRole('radio', { name: 'Stroke inside', exact: true }).click();
  await expect(alignment.getByRole('radio', { name: 'Stroke inside', exact: true })).toHaveAttribute('aria-checked', 'true');
  // Inside: a stroke twice as wide, clipped to the shape.
  await expect(face.locator('clipPath')).toHaveCount(1);
  await expect(face.locator('path[stroke-width="4"]')).toHaveCount(1);
  await alignment.getByRole('radio', { name: 'Stroke outside', exact: true }).click();
  await expect(face.locator('clipPath')).toHaveCount(0);
  await expect(face.locator('path[stroke-width="4"]')).toHaveCount(1);

  // Whether it clips its content: on for a component made before the setting.
  await page.getByRole('button', { name: 'Behavior', exact: true }).click();
  const clip = page.getByRole('checkbox', { name: /Clip content to bounds/ });
  await expect(clip).toBeChecked();
  await expect(face).not.toHaveClass(/unclipped-face/);
  await clip.uncheck({ force: true });
  await expect(clip).not.toBeChecked();
  await expect(face).toHaveClass(/unclipped-face/);

  // Both are saved with the component, and its pieces on the table no longer clip.
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  await expect.poll(async () => {
    const token = (await savedWorkspace(page)).projects[0].components.find(component => component.name === 'Amber token')!;
    return [token.clipContent, token.front.find(node => node.name === 'Token face')?.strokeAlign];
  }).toEqual([false, 'outside']);
  await expect(page.locator('.table-viewport .table-piece .component-face.unclipped-face').first()).toBeVisible();
});

test('Edit design opens the designer on the variant the selected piece shows', async ({ page }) => {
  await page.goto('/');
  const project = await page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0]) as Project;
  const cards = project.components.find(component => component.name === 'Spirit cards')!;
  const table = page.locator('.table-viewport');
  const edit = page.getByRole('button', { name: /^Edit design/ });

  // A loose card showing its third row (Golden harvest) opens on that row, front up.
  const loose = project.instances.find(item => item.componentId === cards.id && !item.stack && item.row === 2)!;
  await table.locator(`.table-piece[data-piece-id="${loose.id}"]`).click();
  await edit.click();
  await expect(page.locator('.face-tabs button.active')).toHaveText('Front');
  await expect(page.locator('.artboard')).toContainText('Golden harvest');

  // The deck shows its cards' backs: its top card opens on the back.
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  await table.getByRole('button', { name: /^Spirit cards, stack of/ }).click();
  await edit.click();
  await expect(page.locator('.face-tabs button.active')).toHaveText('Back');
  await expect(page.locator('.artboard-label')).toContainText('/ back');

  // Opening another component, then this one again from the library, starts from the front.
  await page.getByRole('button', { name: 'Edit Amber token', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await expect(page.locator('.face-tabs button.active')).toHaveText('Front');
});
