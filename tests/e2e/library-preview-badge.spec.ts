import { expect, test } from '@playwright/test';

test('library cards have no add badge (pieces are dragged onto the table), and the spawn-all button highlights on hover', async ({ page }) => {
  await page.goto('/');
  const preview = page.locator('.library-preview').first();
  await preview.hover();
  await expect(page.locator('.library-preview .preview-add')).toHaveCount(0);
  await expect(preview.locator('.preview-hint')).toContainText('Drag');
  const spawnAll = page.locator('.preview-spawn-all').first();
  await spawnAll.hover();
  await expect(spawnAll).toHaveCSS('cursor', 'pointer');
  await expect(spawnAll).toHaveCSS('background-color', 'rgb(244, 248, 236)');
  await page.getByRole('button', { name: 'Component designer', exact: true }).click();
  await expect(page.locator('.preview-spawn-all')).toHaveCount(0);
});
