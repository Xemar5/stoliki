import { expect, test, type Page } from '@playwright/test';

// Pieces away from the view skip drawing their faces (data-far, see useFarFace), so a big table costs what is on screen.
// Every piece the view shows, even part of, draws its face: on every step of a pan, not just once the camera settles.
const faces = (page: Page) => page.evaluate(() => {
  const view = document.querySelector('.table-viewport')!.getBoundingClientRect();
  const pieces = [...document.querySelectorAll<HTMLElement>('.table-world > .table-piece')];
  const shown = pieces.filter(piece => {
    const box = piece.getBoundingClientRect();
    return box.right > view.left && box.left < view.right && box.bottom > view.top && box.top < view.bottom;
  });
  return {
    far: pieces.filter(piece => piece.hasAttribute('data-far')).length, shown: shown.length,
    shownFar: shown.filter(piece => piece.hasAttribute('data-far')).map(piece => piece.dataset.pieceId),
    shownHidden: shown.filter(piece => !piece.querySelector(':scope > .piece-face > .component-face')!.checkVisibility()).map(piece => piece.dataset.pieceId),
  };
});

test('pieces away from the view skip their faces, and draw them as the view reaches them', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.table-piece').first()).toBeVisible();
  // The whole table in view: every face is drawn.
  await page.getByRole('button', { name: 'Fit table', exact: true }).click();
  await expect.poll(() => faces(page)).toMatchObject({ far: 0, shownFar: [], shownHidden: [] });

  const zoomIn = page.locator('.zoom-control').getByRole('button', { name: 'Zoom in' });
  for (let i = 0; i < 20; i++) await zoomIn.click();
  await expect.poll(async () => (await faces(page)).far).toBeGreaterThan(0);
  expect(await faces(page)).toMatchObject({ shownFar: [], shownHidden: [] });

  // Across the table and back, checked on every step while the pan is still going.
  const view = (await page.locator('.table-viewport').boundingBox())!;
  const x = view.x + view.width / 2, y = view.y + view.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'middle' });
  const seen = new Set<number>();
  for (const [dx, dy] of [...Array.from({ length: 12 }, (_, i) => [-(i + 1) * 90, -(i + 1) * 40]), ...Array.from({ length: 12 }, (_, i) => [-(11 - i) * 90, -(11 - i) * 40])]) {
    await page.mouse.move(x + dx, y + dy);
    const now = await faces(page);
    expect(now).toMatchObject({ shownFar: [], shownHidden: [] });
    seen.add(now.far);
  }
  await page.mouse.up({ button: 'middle' });
  // The pan re-picked which pieces draw their faces.
  expect(seen.size).toBeGreaterThan(1);
  await expect.poll(() => faces(page)).toMatchObject({ shownFar: [], shownHidden: [] });
});
