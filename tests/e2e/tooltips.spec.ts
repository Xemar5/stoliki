import { expect, test } from '@playwright/test';
import { wildwoodProject } from '../../src/wildwood';
import { savedWorkspace } from './savedWorkspace';
import { choose } from './searchSelect';

// The Wildwood sample, for its spirit cards and its Amber milestone popup ("{{name}} has gathered {{count}} amber.").
const project = wildwoodProject();
test.use({ storageState: async ({ baseURL }, use) => use({ cookies: [], origins: [{ origin: new URL(baseURL!).origin, localStorage: [
  { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [project] }) },
  { name: 'tablecraft.last-project', value: project.id },
  { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true }) },
] }] }) });

test('Wildwood’s pieces show their tooltips: a card its name and type, the die what it shows', async ({ page }) => {
  await page.goto('/');
  const saved = (await savedWorkspace(page)).projects[0];
  const byName = (name: string) => saved.components.find(component => component.name === name)!;
  const cards = byName('Spirit cards'), die = byName('Spirit die');
  const card = saved.instances.find(item => item.componentId === cards.id && !item.stack && !item.flipped && !item.hidden && !item.holder)!;
  const tooltip = page.getByRole('tooltip', { name: 'Piece tip' });
  const rest = async (id: string) => {
    const box = (await page.locator(`.table-piece[data-piece-id="${id}"]`).boundingBox())!;
    await page.mouse.move(5, 5);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  };
  await rest(card.id);
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText(cards.rows[card.row].name);
  await expect(tooltip).toContainText(/Woodland spirit|Ancient magic|Seasonal ritual/);
  await page.screenshot({ path: test.info().outputPath('wildwood-tooltip.png') });
  const piece = saved.instances.find(item => item.componentId === die.id)!;
  await rest(piece.id);
  await expect(tooltip).toContainText(`Spirit dieShowing ${die.rows[piece.row].value}.`);
});

test('a component’s hover tooltip shows its popup beside the pointer, filled from the piece’s data', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await page.getByRole('button', { name: 'Behavior', exact: true }).click();
  const inspector = page.locator('#designer-inspector-panel');
  const section = inspector.locator('.tooltip-settings');

  // The Amber milestone popup says "{{name}} has gathered {{count}} amber.": name comes from each card, count is bound.
  await choose(page, section, 'Tooltip popup', 'Amber milestone');
  const fields = section.getByRole('list', { name: 'Tooltip fields' });
  await expect(fields.getByRole('button')).toHaveText([/^name.*the piece’s name$/, /^count.*the popup’s own$/]);
  await fields.getByRole('button', { name: /^count/ }).click();
  await section.getByRole('group', { name: 'Binding of count' }).getByLabel('Binding value', { exact: true }).fill('{{cost}}');
  await expect(fields.getByRole('button', { name: /^count/ })).toContainText('{{cost}}');
  await page.getByRole('button', { name: 'Playground', exact: true }).click();

  const project = (await savedWorkspace(page)).projects[0];
  const cards = project.components.find(component => component.name === 'Spirit cards')!;
  expect(cards.tooltip).toMatchObject({ popup: project.components.find(component => component.name === 'Amber milestone')!.id, fields: { count: { value: '{{cost}}' } } });
  const card = project.instances.find(item => item.componentId === cards.id && !item.stack && !item.flipped && !item.hidden && !item.holder)!;
  const row = cards.rows[card.row];

  // Resting on a face-up card shows the tooltip with that card's name and cost; pressing hides it.
  const piece = page.locator(`.table-piece[data-piece-id="${card.id}"]`);
  const box = (await piece.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const tooltip = page.getByRole('tooltip', { name: 'Amber milestone' });
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText(`${row.name} has gathered ${row.cost} amber.`);
  const shown = (await tooltip.boundingBox())!;
  expect(shown.x).toBeGreaterThan(box.x + box.width / 2);
  await page.mouse.down();
  await expect(tooltip).toHaveCount(0);
  await page.mouse.up();

  // It stays away while the pointer stays on the piece (as native tooltips do), and comes back once it rests there again.
  await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2 + 2);
  await page.waitForTimeout(800);
  await expect(tooltip).toHaveCount(0);
  await page.mouse.move(5, 5);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(tooltip).toBeVisible();
  // Leaving the piece hides it.
  await page.mouse.move(5, 5);
  await expect(tooltip).toHaveCount(0);
});

test('a tooltip’s field bindings fit the Design panel, summaries and open editors alike', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await page.getByRole('button', { name: 'Behavior', exact: true }).click();
  const section = page.locator('#designer-inspector-panel .tooltip-settings');
  const fields = section.getByRole('list', { name: 'Tooltip fields' });
  // Wildwood's cards fill their tip through three converters: a long summary, cut short with an ellipsis.
  const overflow = () => section.evaluate(element => {
    const list = element.querySelector('.tooltip-fields')!.getBoundingClientRect();
    return [element.scrollWidth - element.clientWidth, ...[...element.querySelectorAll('.tooltip-fields > li, .tooltip-fields .binding-editor')]
      .map(item => Math.round(item.getBoundingClientRect().right - list.right))].filter(excess => excess > 0);
  });
  await expect(fields.getByRole('button', { name: /^tip/ })).toContainText('→');
  expect(await overflow()).toEqual([]);
  await fields.getByRole('button', { name: /^tip/ }).click();
  await expect(section.getByRole('group', { name: 'Binding of tip' })).toBeVisible();
  expect(await overflow()).toEqual([]);
});

test.describe('tooltips on flipped pieces', () => {
  // Wildwood with its die and a face-up card turned over.
  const flippedTable = wildwoodProject();
  const kindOf = (id: string) => flippedTable.components.find(component => component.id === id)!.kind;
  const flippedCard = flippedTable.instances.find(item => kindOf(item.componentId) === 'card' && !item.stack && !item.flipped && !item.hidden && !item.holder)!;
  const flippedDie = flippedTable.instances.find(item => kindOf(item.componentId) === 'dice')!;
  flippedCard.flipped = true; flippedDie.flipped = true;
  test.use({ storageState: async ({ baseURL }, use) => use({ cookies: [], origins: [{ origin: new URL(baseURL!).origin, localStorage: [
    { name: 'tablecraft.workspace.v1', value: JSON.stringify({ format: 'tablecraft', version: 1, projects: [flippedTable] }) },
    { name: 'tablecraft.last-project', value: flippedTable.id },
    { name: 'tablecraft.settings.v1', value: JSON.stringify({ name: 'Player 1', color: '#b7cc91', onboarded: true }) },
  ] }] }) });

  test('show for other kinds by default, and for cards once their tooltip shows when flipped', async ({ page }) => {
    await page.goto('/');
    const tooltip = page.getByRole('tooltip', { name: 'Piece tip' });
    const rest = async (id: string) => {
      const box = (await page.locator(`.table-piece[data-piece-id="${id}"]`).boundingBox())!;
      await page.mouse.move(5, 5);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    };
    await rest(flippedDie.id);
    await expect(tooltip).toContainText('Spirit die');
    // A card showing its back keeps its front's data to itself.
    await rest(flippedCard.id);
    await page.waitForTimeout(900);
    await expect(tooltip).toHaveCount(0);

    await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
    await page.getByRole('button', { name: 'Behavior', exact: true }).click();
    const toggle = page.locator('#designer-inspector-panel .tooltip-settings').getByRole('checkbox', { name: /^Show when flipped/ });
    await expect(toggle).not.toBeChecked();
    await toggle.check({ force: true });
    await expect(toggle).toBeChecked();
    await expect.poll(async () => (await savedWorkspace(page)).projects[0].components.find(component => component.name === 'Spirit cards')!.tooltip?.flipped).toBe(true);
    await page.getByRole('button', { name: 'Playground', exact: true }).click();
    await rest(flippedCard.id);
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText(flippedTable.components.find(component => component.id === flippedCard.componentId)!.rows[flippedCard.row].name);
  });
});
