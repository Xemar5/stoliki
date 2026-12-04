import { expect, test } from '@playwright/test';
import { makeInstance, makeNode, type Archive, type Component, type Project } from '../../src/domain';
import { template } from '../../src/templates';
import { starterTable } from '../fixtures';
import { chooseHeader } from './headerMenus';

test('Screenshot table saves every piece, also outside the view, at the current zoom, without the table under them', async ({ page }) => {
  const project: Project = starterTable();
  const square: Component = { ...template('blank'), id: 'square', name: 'Square', width: 100, height: 100, color: '#cc3333', flippable: false,
    front: [makeNode('text', { name: 'Label', x: 0, y: 30, width: 100, height: 40, text: 'Hi', font: 'Lora', fontSize: 20, color: '#ffffff', align: 'center' })] };
  project.components = [...project.components, square];
  // One piece in view and one far beyond it.
  project.instances = [{ ...makeInstance('square', 0, 300, 300), id: 'near' }, { ...makeInstance('square', 0, 6000, 4000), id: 'far' }];
  const archive: Archive = { format: 'tablecraft', version: 1, projects: [project] };
  await page.addInitScript(({ archive, id }) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('tablecraft.workspace.v1', JSON.stringify(archive));
      localStorage.setItem('tablecraft.last-project', id);
    }
    // The save dialog, as the player answering it: keep what's written.
    const shots = window as unknown as { savedPicture?: Blob; suggestedName?: string };
    (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = async (options: { suggestedName: string }) => {
      shots.suggestedName = options.suggestedName;
      return { createWritable: async () => ({ write: async (blob: Blob) => { shots.savedPicture = blob; }, close: async () => {} }) };
    };
  }, { archive, id: project.id });
  await page.goto('/');
  await expect(page.locator('[data-piece-id="near"]')).toBeVisible();
  // Selected, it still shows without its selection ring.
  await page.locator('[data-piece-id="near"]').click();
  await chooseHeader(page, 'Screenshot table');
  await expect(page.locator('.toast')).toContainText(/Saved a|Couldn/, { timeout: 30_000 });
  await expect(page.locator('.toast')).toContainText('Saved a');
  const shot = await page.evaluate(async () => {
    const saved = (window as unknown as { savedPicture?: Blob; suggestedName?: string });
    if (!saved.savedPicture) return undefined;
    const picture = await createImageBitmap(saved.savedPicture);
    const canvas = document.createElement('canvas');
    canvas.width = picture.width; canvas.height = picture.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(picture, 0, 0);
    const alpha = (x: number, y: number) => context.getImageData(Math.round(x), Math.round(y), 1, 1).data;
    const zoom = Number(getComputedStyle(document.querySelector('.table-world')!).getPropertyValue('--table-zoom'));
    return { name: saved.suggestedName, type: saved.savedPicture.type, width: picture.width, height: picture.height, zoom, ratio: devicePixelRatio,
      corner: [...alpha(1, 1)], near: [...alpha(52 * zoom * devicePixelRatio, 52 * zoom * devicePixelRatio)],
      far: [...alpha(picture.width - 52 * zoom * devicePixelRatio, picture.height - 52 * zoom * devicePixelRatio)],
      between: [...alpha(picture.width / 2, picture.height / 2)] };
  });
  expect(shot).toBeDefined();
  expect(shot!.name).toBe('Wildwood table.png');
  expect(shot!.type).toBe('image/png');
  // From one piece to the other (5800 by 3800 table pixels) and a margin of 32 around, at the zoom it's seen at.
  const scale = shot!.zoom * shot!.ratio;
  expect(shot!.width).toBeCloseTo((5800 + 64) * scale, -1);
  expect(shot!.height).toBeCloseTo((3800 + 64) * scale, -1);
  // The pieces are drawn, in their colour; the table between and around them is left out.
  expect(shot!.corner[3]).toBe(0);
  expect(shot!.between[3]).toBe(0);
  expect(shot!.near.slice(0, 4)).toEqual([204, 51, 51, 255]);
  expect(shot!.far.slice(0, 4)).toEqual([204, 51, 51, 255]);
});
