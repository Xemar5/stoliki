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
  // Its picker lists them by section, says which are bound, and searches labels, sections and bound values.
  await section.getByRole('button', { name: /^Properties to bind/ }).click();
  const picker = page.getByRole('listbox', { name: 'Properties to bind', exact: true });
  const search = page.getByRole('combobox', { name: 'Search properties to bind', exact: true });
  await expect(search).toBeFocused();
  await expect(picker.getByRole('group', { name: 'Typography', exact: true })).toBeVisible();
  await expect(picker.getByRole('option').filter({ hasText: 'Bound:' })).toHaveCount(1);
  await expect(picker.getByRole('option').filter({ hasText: 'Bound:' })).toContainText('{{name}} → shout');
  await page.screenshot({ path: test.info().outputPath('binding-picker.png') });
  await search.fill('shout');
  await expect(picker.getByRole('option')).toHaveCount(1);
  await search.fill('typography');
  await expect(picker.getByRole('group')).toHaveCount(1);
  await search.fill('decor');
  await expect(picker.getByRole('option')).toHaveText(['Decoration']);
  await search.press('Enter');
  await expect(picker).toHaveCount(0);
  await section.getByLabel('Binding value', { exact: true }).fill('underline');
  await expect.poll(async () => (await spiritCards(page)).front.find(node => node.name === 'Card name')?.bindings?.textDecoration).toEqual({ value: 'underline' });

  // Unbinding gives the layer its own value back.
  await section.getByRole('button', { name: /^Text/ }).click();
  await section.getByRole('button', { name: 'Unbind', exact: true }).click();
  await expect(face).not.toContainText('FOREST GUARDIAN!');
  await expect(face).toContainText('Forest guardian');
});

test('a text binding has a direction, and says what writing back needs', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  const inspector = page.locator('#designer-inspector-panel');
  // Other properties have no direction: only a text layer's text is typed into.
  await page.locator('#designer-layers-panel').getByRole('button', { name: 'Cost badge', exact: true }).click();
  await inspector.getByRole('button', { name: 'Bind Fill color', exact: true }).click();
  await expect(inspector.getByRole('combobox', { name: 'Binding direction', exact: true })).toHaveCount(0);
  await inspector.getByRole('button', { name: 'Close binding', exact: true }).click();

  await page.locator('#designer-layers-panel').getByRole('button', { name: 'Card name', exact: true }).click();
  await inspector.getByRole('button', { name: 'Bind Text', exact: true }).click();
  const editor = inspector.getByRole('group', { name: 'Binding of Text' });
  await editor.getByLabel('Binding value', { exact: true }).fill('Hi {{memory.name}}');
  const direction = editor.getByRole('combobox', { name: 'Binding direction', exact: true });
  await expect(direction).toHaveValue('oneWay');
  await direction.selectOption('twoWay');
  await expect(editor.getByRole('alert')).toContainText('one {{memory.path}} or {{piece.path}} placeholder');
  await editor.getByLabel('Binding value', { exact: true }).fill('{{memory.name}}');
  await editor.getByRole('combobox', { name: 'Add a converter', exact: true }).selectOption('upper');
  await expect(editor.getByRole('alert')).toHaveCount(0);
  await expect(editor).toContainText('can’t run backwards');
  await expect.poll(async () => (await spiritCards(page)).front.find(node => node.name === 'Card name')?.bindings?.text)
    .toEqual({ value: '{{memory.name}}', converters: [{ name: 'upper', args: [] }], mode: 'twoWay' });
  await editor.getByRole('button', { name: 'Close binding', exact: true }).click();
  await expect(inspector.locator('.bindable.is-bound .binding-chip')).toContainText('(two way)');
});
