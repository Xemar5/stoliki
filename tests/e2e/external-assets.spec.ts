import { expect, test, type Page } from '@playwright/test';
import { toggleHeader } from './headerMenus';

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
type Saved = { id: string; name: string; kind: string; asset?: { mime: string }; front: { name: string; text: string; textureId?: string }[] };
const components = (page: Page) => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0].components as Saved[]);

async function addImage(page: Page, url: string) {
  await page.getByRole('button', { name: 'Add image', exact: true }).click();
  const address = page.getByLabel('Image URL / binding', { exact: true });
  await address.fill(url);
  await address.blur();
}

test('the External assets window lists what loads from the internet, as a grid or a list, and downloads it into the project', async ({ page }) => {
  // One host allows downloads from the page (CORS), the other only shows its pictures.
  await page.route('https://assets.example.test/**', route => route.fulfill({ body: PNG, headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*' } }));
  await page.route('https://closed.example.test/**', route => route.request().resourceType() === 'image'
    ? route.fulfill({ body: PNG, headers: { 'content-type': 'image/png' } }) : route.abort('accessdenied'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await addImage(page, 'https://assets.example.test/art/Forest%20Spirit.png');
  await addImage(page, 'https://closed.example.test/Moss.png');
  // (Designer edits wait in a draft; the window sees them, and saving a download commits them.)
  await expect(page.locator('.designer-canvas .node-image img[src="https://closed.example.test/Moss.png"]')).toHaveCount(1);

  await toggleHeader(page, 'External assets');
  const window = page.getByRole('region', { name: 'External assets' });
  await expect(window).toBeVisible();
  // The grid shows each picture, its size once it loads, its host and where it's used.
  const card = window.getByRole('listitem').filter({ hasText: 'Forest Spirit' });
  await expect(card.locator('img')).toHaveAttribute('src', 'https://assets.example.test/art/Forest%20Spirit.png');
  await expect(card).toContainText('Picture · 1 × 1 px · assets.example.test');
  await expect(card).toContainText('Used by Spirit cards');
  await expect(window.getByRole('listitem').filter({ hasText: 'Moss' })).toBeVisible();

  // The list shows the same, with the full address; the choice is kept.
  await window.getByRole('radio', { name: 'List', exact: true }).click();
  const row = window.getByRole('row').filter({ hasText: 'Forest Spirit' });
  await expect(row).toContainText('https://assets.example.test/art/Forest%20Spirit.png');
  await expect(window.getByRole('radio', { name: 'List', exact: true })).toHaveAttribute('aria-checked', 'true');
  await window.getByRole('radio', { name: /^Pictures \d+$/ }).click();
  await expect(window.getByRole('row')).toHaveCount(3);

  // A host that doesn't allow it says what to do instead, and nothing changes.
  await window.getByRole('button', { name: 'Make Moss local', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('doesn’t let the browser download it');
  await page.locator('.toast').getByRole('button', { name: 'Dismiss notification' }).click();

  // Making a picture local imports it as a texture, and the layer that showed its address shows the texture.
  await window.getByRole('button', { name: 'Make Forest Spirit local', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('Forest Spirit is in the project now');
  await expect(row).toHaveCount(0);
  const saved = await components(page);
  const texture = saved.find(item => item.name === 'Forest Spirit')!;
  expect(texture).toMatchObject({ kind: 'texture', asset: { mime: 'image/png' } });
  expect(saved.find(item => item.name === 'Spirit cards')!.front.find(node => node.textureId === texture.id)).toMatchObject({ text: '' });
  await expect(page.locator('.designer-canvas .node-image img[src^="data:image/png;base64,"]')).not.toHaveCount(0);
});
