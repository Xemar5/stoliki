import { expect, test, type Page } from '@playwright/test';
import { savedWorkspace } from './savedWorkspace';

const spiritCards = async (page: Page) => (await savedWorkspace(page)).projects[0].components.find(component => component.name === 'Spirit cards')!;
const pickSpiritCard = (page: Page) => page.locator('#playground-pieces-panel').getByRole('button', { name: /^Spirit cards/ }).first().click();
const flipButton = (page: Page) => page.locator('.action-grid').getByRole('button', { name: /^Flip/ });

test('the component’s own background and Behavior settings bind to data, and the table follows them', async ({ page }) => {
  await page.goto('/');
  await pickSpiritCard(page);
  await expect(flipButton(page)).toHaveCount(1);

  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  const inspector = page.locator('#designer-inspector-panel');
  // With no layer picked, the Design tab binds the component's background.
  await inspector.getByRole('button', { name: 'Bind Component background', exact: true }).click();
  const background = inspector.getByRole('group', { name: 'Binding of Component background' });
  await background.getByLabel('Binding value', { exact: true }).fill('#123456');
  await expect.poll(async () => (await spiritCards(page)).bindings?.color).toEqual({ value: '#123456' });
  await expect.poll(() => page.locator('.artboard .component-face').first().evaluate(face => getComputedStyle(face).backgroundColor)).toBe('rgb(18, 52, 86)');
  await background.getByRole('button', { name: 'Close binding', exact: true }).click();
  // Its Bindings section lists the component's own bindings.
  const bound = inspector.getByRole('list', { name: 'Bound component settings' });
  await expect(bound.getByRole('button')).toHaveText([/Component background/]);

  // The Behavior tab binds its settings: these cards can't be flipped any more.
  await inspector.getByRole('button', { name: 'Behavior', exact: true }).click();
  await inspector.getByRole('button', { name: 'Bind Flippable', exact: true }).click();
  const flippable = inspector.getByRole('group', { name: 'Binding of Flippable' });
  await flippable.getByLabel('Binding value', { exact: true }).fill('no');
  await expect.poll(async () => (await spiritCards(page)).bindings?.flippable).toEqual({ value: 'no' });
  await flippable.getByRole('button', { name: 'Close binding', exact: true }).click();
  await expect(inspector.locator('.bindable.is-bound .binding-chip')).toContainText('no');
  // Stack and grid tags fold into blocks with an info button at the right: the bind button sits just before it,
  // centred in the block's title row, never over it.
  for (const label of ['Stack tags', 'Grid tags']) {
    const block = inspector.locator('.bindable').filter({ has: page.locator('.collapsible-title', { hasText: label }) });
    await block.locator('summary').hover();
    const bind = (await block.getByRole('button', { name: `Bind ${label}`, exact: true }).boundingBox())!;
    const info = (await block.locator('summary .info-tip').boundingBox())!;
    const summary = (await block.locator('summary').boundingBox())!;
    expect(bind.x + bind.width, JSON.stringify({ bind, info })).toBeLessThanOrEqual(info.x);
    expect(info.x - (bind.x + bind.width)).toBeLessThan(8);
    expect(Math.abs(bind.y + bind.height / 2 - (summary.y + summary.height / 2)), JSON.stringify({ bind, summary })).toBeLessThan(3);
    expect(bind.x + bind.width).toBeLessThanOrEqual(summary.x + summary.width);
  }
  // A toggle's bind button sits just before its switch, centred on it, clear of its label: bound or not, with a
  // description or without.
  for (const label of ['Flippable', 'Can be put in hand', 'Hide front in hand']) {
    const field = inspector.locator('.bindable-toggle').filter({ has: page.locator('.toggle-row > span:first-child', { hasText: label }) }).first();
    await field.hover();
    const bind = (await field.locator(':scope > .bind-button').boundingBox())!;
    const track = (await field.locator('.toggle-track').boundingBox())!;
    const text = (await field.locator('.toggle-row > span:first-child').boundingBox())!;
    expect(bind.x + bind.width, JSON.stringify({ label, bind, track })).toBeLessThanOrEqual(track.x);
    expect(track.x - (bind.x + bind.width), label).toBeLessThan(10);
    expect(Math.abs(bind.y + bind.height / 2 - (track.y + track.height / 2)), JSON.stringify({ label, bind, track })).toBeLessThan(1.5);
    expect(text.x + text.width, label).toBeLessThanOrEqual(bind.x);
  }
  await page.screenshot({ path: test.info().outputPath('tags.png'), clip: (await inspector.boundingBox())! });
  // The Behavior tab has the Bindings section too, which binds any of its settings.
  await expect(bound.getByRole('button')).toHaveText([/Component background/, /Flippable/]);
  await inspector.getByRole('button', { name: /^Settings to bind/ }).click();
  await page.getByRole('combobox', { name: 'Search settings to bind', exact: true }).fill('rotation step');
  await page.getByRole('option', { name: /^Rotation step/ }).click();
  await inspector.getByRole('group', { name: 'Binding of Rotation step (°)' }).getByLabel('Binding value', { exact: true }).fill('45');
  await expect.poll(async () => (await spiritCards(page)).bindings?.rotationStep).toEqual({ value: '45' });
  await expect(bound.getByRole('button')).toHaveText([/Component background/, /Flippable/, /Rotation step/]);
  // Input, popup and tooltip settings have bind buttons too.
  await expect(inspector.getByRole('button', { name: 'Bind Hover tooltip popup', exact: true })).toBeVisible();
  await expect(inspector.getByRole('button', { name: 'Bind Script action', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  await pickSpiritCard(page);
  await expect(page.locator('.action-grid')).toBeVisible();
  await expect(flipButton(page)).toHaveCount(0);
});
