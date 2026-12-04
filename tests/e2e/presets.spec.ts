import { expect, test, type Page } from '@playwright/test';
import { samplePdf } from '../pdf-fixture';
import { spawnFromLibrary } from './librarySpawn';

const saved = (page: Page) => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0]);
const addComponent = async (page: Page, tab: 'Predefined' | 'Basic' | 'Assets') => {
  await page.getByRole('button', { name: 'Add component', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: tab, exact: true }).click();
  return dialog;
};

test('Add component sorts components into Basic, Assets and Predefined tabs', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add component', exact: true }).click();
  const dialog = page.getByRole('dialog');
  // It opens on Basic: one component of a kind.
  await expect(dialog.getByRole('tab')).toHaveText(['Basic', 'Assets', 'Predefined']);
  await expect(dialog.getByRole('tab', { name: 'Basic', exact: true })).toHaveAttribute('aria-selected', 'true');
  const titles = (panel: string) => dialog.getByRole('tabpanel', { name: panel }).locator('.template-card strong');
  await expect(titles('Basic')).toHaveText(['Cards', 'Tokens', 'Boards', 'Dice', 'Books', 'Artwork', 'Buttons', 'Input fields', 'Popups', 'Bags']);
  await dialog.getByRole('tab', { name: 'Assets', exact: true }).click();
  await expect(titles('Assets')).toHaveText(['Textures', 'Fonts', '3D models', 'PDF', 'Scripts']);
  await dialog.getByRole('tab', { name: 'Predefined', exact: true }).click();
  await expect(titles('Predefined')).toHaveText(['PDF book', 'Counter', 'End turn button', 'Roll dice button', 'Draw button']);

  // A PDF asset is the document alone, which image layers show pages of.
  await dialog.getByRole('tab', { name: 'Assets', exact: true }).click();
  await page.locator('input[data-import="pdf"]').setInputFiles({ name: 'Map.pdf', mimeType: 'application/pdf', buffer: Buffer.from(samplePdf(2)) });
  await expect(page.getByRole('heading', { name: 'Imported PDF', exact: true })).toBeVisible();
  const pdfs = (await saved(page)).components.filter((component: { name: string }) => component.name.startsWith('Map'));
  expect(pdfs.map((component: { kind: string; asset: { mime: string } }) => [component.kind, component.asset.mime])).toEqual([['texture', 'application/pdf']]);
});

test('predefined components share their parts, and a counter counts for each piece', async ({ page }) => {
  await page.goto('/');
  let dialog = await addComponent(page, 'Predefined');
  const counterCard = dialog.getByRole('button', { name: /^Counter A number/ });
  await expect(counterCard.locator('.template-parts > span')).toHaveText(['Counter button', 'Button plate artwork', 'Table buttons script']);
  await counterCard.click();
  await expect(page.locator('.toast').last()).toContainText('Added Counter. Drag it onto the table to use it.');
  let project = await saved(page);
  expect(project.components.filter((component: { preset?: string }) => component.preset).map((component: { name: string }) => component.name)).toEqual(['Button plate', 'Counter']);
  expect(project.scripts.map((script: { name: string }) => script.name)).toEqual(['Table buttons']);

  // The End turn button reuses the plate and the script, which gets its function; its card says so first.
  dialog = await addComponent(page, 'Predefined');
  const endTurn = dialog.getByRole('button', { name: /^End turn button/ });
  await expect(endTurn.locator('.template-parts > span.in-project')).toHaveText(['Button plate artwork, in project', 'Table buttons script, in project']);
  await endTurn.click();
  await expect(page.locator('.toast').last()).toContainText('It reuses Button plate, already in this project.');
  project = await saved(page);
  expect(project.components.filter((component: { preset?: string }) => component.preset === 'button-plate')).toHaveLength(1);
  expect(project.scripts).toHaveLength(1);
  expect(project.scripts[0].source).toContain('function counterPress');
  expect(project.scripts[0].source).toContain('function endTurnPress');
  // Adding the counter again adds nothing.
  dialog = await addComponent(page, 'Predefined');
  await dialog.getByRole('button', { name: /^Counter A number/ }).click();
  await expect(page.locator('.toast').last()).toContainText('Counter is already in this project');
  expect((await saved(page)).components.length).toBe(project.components.length);

  // On the table its − and + count, each counter for itself.
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  await spawnFromLibrary(page, 'Counter');
  await page.keyboard.press('Escape');
  const counter = page.locator('.table-viewport .table-piece.button-piece').filter({ hasText: '−' });
  await expect(counter).toHaveCount(1);
  const value = counter.locator('.design-node.node-text').filter({ hasNotText: /[−+]/ });
  await expect(value).toHaveText('0');
  const area = async (name: '−' | '+') => counter.locator('.design-node.node-text', { hasText: name }).click();
  await area('+'); await expect(value).toHaveText('1');
  await area('+'); await expect(value).toHaveText('2');
  await area('−'); await expect(value).toHaveText('1');
  // Pressing the number itself changes nothing.
  await value.click();
  await expect(value).toHaveText('1');
  const id = await counter.getAttribute('data-piece-id');
  expect((await saved(page)).memory).toEqual({ pieces: { [id!]: { value: 1 } } });
  await expect(counter).not.toHaveClass(/selected/);
});
