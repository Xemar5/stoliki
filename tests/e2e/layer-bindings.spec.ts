import { expect, test } from '@playwright/test';
import { savedWorkspace } from './savedWorkspace';

const spiritCards = async (page: import('@playwright/test').Page) =>
  (await savedWorkspace(page)).projects[0].components.find(component => component.name === 'Spirit cards')!;

test('any layer property binds to the data through built-in and project converters', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  const inspector = page.locator('#designer-inspector-panel');
  const face = page.locator('.artboard .component-face').first();

  // A built-in converter: the cost badge's fill follows the cost, through a lookup.
  await page.locator('#designer-layers-panel').getByRole('button', { name: 'Cost badge', exact: true }).click();
  await inspector.getByRole('button', { name: 'Bind Fill color', exact: true }).click();
  const editor = inspector.getByRole('group', { name: 'Binding of Fill color' });
  await editor.getByLabel('Binding value', { exact: true }).fill('{{cost}}');
  await editor.getByRole('combobox', { name: 'Add a converter', exact: true }).selectOption('map');
  await editor.getByLabel('Converter 1 Pairs', { exact: true }).fill('3=#ff0000; 2=#0000ff');
  await editor.getByLabel('Converter 1 Fallback', { exact: true }).fill('#00ff00');
  await expect(editor.getByRole('status').or(editor.locator('output[aria-label="Bound value"]'))).toContainText('#ff0000');
  await expect.poll(async () => (await spiritCards(page)).front.find(node => node.name === 'Cost badge')?.bindings?.fill)
    .toEqual({ value: '{{cost}}', converters: [{ name: 'map', args: ['3=#ff0000; 2=#0000ff', '#00ff00'] }] });
  await expect.poll(async () => (await face.innerHTML()).toLowerCase()).toContain('#ff0000');
  await editor.getByRole('button', { name: 'Close binding', exact: true }).click();
  await expect(inspector.locator('.bindable.is-bound .binding-chip')).toContainText('{{cost}} → map');

  // A project's own Lua converter, made in the converters window.
  await page.locator('#designer-layers-panel').getByRole('button', { name: 'Card name', exact: true }).click();
  await inspector.getByRole('button', { name: 'Bind Text', exact: true }).click();
  await inspector.getByRole('button', { name: 'Your converters…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Your converters' });
  await dialog.getByRole('button', { name: 'New converter', exact: true }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('shout');
  await dialog.getByLabel('Lua', { exact: true }).fill('return value:upper() .. "!"');
  await dialog.getByLabel('Try it on a value', { exact: true }).fill('hi');
  await expect(dialog.locator('output[aria-label="Converter result"]')).toHaveText('HI!');
  await dialog.getByLabel('Lua', { exact: true }).fill('while true do end');
  await expect(dialog.getByRole('alert')).toContainText('ran too long');
  await dialog.getByLabel('Lua', { exact: true }).fill('return value:upper() .. "!"');
  await dialog.getByRole('button', { name: 'Add converter', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();

  const text = inspector.getByRole('group', { name: 'Binding of Text' });
  await text.getByLabel('Binding value', { exact: true }).fill('{{name}}');
  await text.getByRole('combobox', { name: 'Add a converter', exact: true }).selectOption('shout');
  await expect(text.locator('output[aria-label="Bound value"]')).toHaveText('FOREST GUARDIAN!');
  await expect(face).toContainText('FOREST GUARDIAN!');
  await expect.poll(async () => (await savedWorkspace(page)).projects[0].converters?.map(converter => converter.name)).toEqual(['shout']);

  // The Bindings section lists them, and binds properties without a field of their own.
  const section = inspector.locator('.bindings-section');
  await expect(section.getByRole('list', { name: 'Bound properties' })).toContainText('Text');
  await section.getByRole('combobox', { name: 'Bind a property', exact: true }).selectOption('textDecoration');
  await section.getByLabel('Binding value', { exact: true }).fill('underline');
  await expect.poll(async () => (await spiritCards(page)).front.find(node => node.name === 'Card name')?.bindings?.textDecoration).toEqual({ value: 'underline' });

  // Unbinding gives the layer its own value back.
  await section.getByRole('button', { name: /^Text/ }).click();
  await section.getByRole('button', { name: 'Unbind', exact: true }).click();
  await expect(face).not.toContainText('FOREST GUARDIAN!');
  await expect(face).toContainText('Forest guardian');
});
