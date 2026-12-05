import { expect, test } from '@playwright/test';
import { savedWorkspace } from './savedWorkspace';
import { toggleHeader } from './headerMenus';

test('layer and group visibility controls preserve the design and support undo', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await page.getByRole('button', { name: 'Create group', exact: true }).click();
  await page.getByLabel('Layer name', { exact: true }).fill('Visibility group');
  await page.getByRole('button', { name: 'Add text', exact: true }).click();
  await page.getByLabel('Layer name', { exact: true }).fill('Visibility child');
  await page.getByLabel('Text / binding', { exact: true }).fill('Unique child text');
  const face = page.locator('.artboard .component-face').first();
  const groupRow = page.locator('.layer-tree-row').filter({ has: page.getByRole('button', { name: 'Visibility group', exact: true }) });
  const childRow = page.locator('.layer-tree-row').filter({ has: page.getByRole('button', { name: 'Visibility child', exact: true }) });
  const stored = async () => {
    const archive = await savedWorkspace(page);
    return archive.projects[0].components[0].front.filter(node => node.name.startsWith('Visibility '));
  };
  await expect(face).toContainText('Unique child text');
  await expect.poll(async () => (await stored()).length).toBe(2);
  // Typing reaches the saved design after a short pause.
  await expect.poll(async () => (await stored()).find(node => node.name === 'Visibility child')?.text).toBe('Unique child text');
  const before = await stored();
  await groupRow.hover();
  await groupRow.getByRole('button', { name: 'Hide Visibility group' }).click();
  await expect(face).not.toContainText('Unique child text');
  await expect(groupRow.getByRole('button', { name: 'Show Visibility group' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Visible', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // The visibility rule is joined to the eye button, not a section of its own: Bindings is the last section.
  await expect(page.locator('#designer-inspector-panel .design-section').last()).toHaveClass(/bindings-section/);
  await expect(page.locator('#designer-inspector-panel .visibility-rules')).toHaveCount(0);
  await page.getByRole('button', { name: 'Visibility rule', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Visibility rule', exact: true }).getByLabel('Show when', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Visibility rule', exact: true }).click();
  await expect(page.locator('#designer-inspector-panel .visibility-rules')).toHaveCount(0);
  await expect.poll(async () => (await stored()).find(node => node.name === 'Visibility group')?.visible).toBe(false);
  const after = await stored();
  expect(after).toEqual(before.map(node => node.name === 'Visibility group' ? { ...node, visible: false } : node));
  await groupRow.getByRole('button', { name: 'Show Visibility group' }).click();
  await expect(face).toContainText('Unique child text');
  await page.getByRole('button', { name: 'Visible', exact: true }).click();
  await expect(face).not.toContainText('Unique child text');
  await expect(childRow.getByRole('button', { name: 'Show Visibility child' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo design edit' }).click();
  await expect(face).toContainText('Unique child text');
  await childRow.hover();
  await childRow.getByRole('button', { name: 'Hide Visibility child' }).click();
  await expect(face).not.toContainText('Unique child text');
  await expect(page.getByRole('button', { name: 'Visible', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Visible', exact: true }).click();
  await expect(face).toContainText('Unique child text');
});

test('the eye button’s visibility rule holds a layer’s condition and Visible’s binding in one place', async ({ page }) => {
  await page.goto('/');
  // The botanical artwork shows each drawing for its own art variant.
  await page.getByRole('button', { name: 'Edit Botanical artwork', exact: true }).click();
  await page.locator('#designer-layers-panel').getByRole('button', { name: 'Stem', exact: true }).click();
  const inspector = page.locator('#designer-inspector-panel');
  const chip = inspector.locator('.visibility-rule-chip');
  await expect(chip).toHaveText('Shown when art = fern');
  await expect(inspector.getByRole('button', { name: 'Visibility rule', exact: true })).toHaveClass(/is-set/);
  await page.screenshot({ path: test.info().outputPath('rule-closed.png'), clip: (await inspector.boundingBox())! });
  await chip.click();
  const rules = inspector.getByRole('group', { name: 'Visibility rule', exact: true });
  await expect(rules.getByLabel('Show when', { exact: true })).toHaveValue('art');
  await expect(rules.getByLabel('Equals value', { exact: true })).toHaveValue('fern');
  // It suggests the CSV fields (and memory values, as memory.path).
  await expect(inspector.locator('#visibility-fields option[value="art"]')).toHaveCount(1);
  // Any other rule binds Visible itself, in the same place.
  await rules.getByRole('button', { name: 'Bind Visible', exact: true }).click();
  const editor = rules.getByRole('group', { name: 'Binding of Visible', exact: true });
  await editor.getByLabel('Binding value', { exact: true }).fill('{{memory.gathered}}');
  await expect.poll(async () => (await savedWorkspace(page)).projects[0].components.find(c => c.name === 'Botanical artwork')!.front
    .find(node => node.name === 'Stem')?.bindings?.visible).toEqual({ value: '{{memory.gathered}}' });
  await page.screenshot({ path: test.info().outputPath('rule-open.png'), clip: (await inspector.boundingBox())! });
  await inspector.getByRole('button', { name: 'Visibility rule', exact: true }).click();
  await expect(chip).toHaveText('Shown when art = fern · Visible: {{memory.gathered}}');
  // The Bindings section lists it but opens it in the rule, and its picker leaves visibility to the rule.
  const section = inspector.locator('.bindings-section');
  await section.getByRole('button', { name: /^Visible/ }).click();
  await expect(editor).toBeVisible();
  await section.getByRole('button', { name: /^Properties to bind/ }).click();
  const picker = page.getByRole('listbox', { name: 'Properties to bind', exact: true });
  await expect(picker.getByRole('group', { name: 'Position and size', exact: true })).toBeVisible();
  await expect(picker.getByRole('group', { name: 'Visibility', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('a layer can show only while a memory value equals a value, and follows memory as it changes', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Forest clearing', exact: true }).click();
  await page.locator('#designer-layers-panel').getByRole('button', { name: 'Board title', exact: true }).click();
  await page.getByRole('button', { name: 'Visibility rule', exact: true }).click();
  const rules = page.getByRole('group', { name: 'Visibility rule', exact: true });
  // One field reads a CSV field, or a memory value with memory. before its path.
  await rules.getByLabel('Show when', { exact: true }).fill('memory.season');
  await rules.getByLabel('Equals value', { exact: true }).fill('spring');
  await expect.poll(async () => (await savedWorkspace(page)).projects[0].components.find(c => c.name === 'Forest clearing')!.front
    .find(node => node.name === 'Board title')).toMatchObject({ visibilityField: 'memory.season', visibilityValue: 'spring' });
  // Closed, it shows as a chip under the layer name.
  await page.getByRole('button', { name: 'Visibility rule', exact: true }).click();
  await expect(page.locator('#designer-inspector-panel .visibility-rule-chip')).toHaveText('Shown when memory.season = spring');
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  const board = page.locator('[data-testid="table-piece"][aria-label="Forest clearing"]');
  // Memory has no season yet, so the title is hidden; setting it shows the title at once, and changing it hides it again.
  await expect(board).not.toContainText('THE CLEARING');
  await toggleHeader(page, 'Memory');
  const memory = page.getByRole('region', { name: 'Memory', exact: true });
  await memory.getByRole('button', { name: 'Add value', exact: true }).click();
  await page.keyboard.insertText('season');
  await page.keyboard.press('Enter');
  const value = memory.getByRole('textbox', { name: 'Value of season', exact: true });
  await value.fill('spring');
  await value.press('Enter');
  await expect(board).toContainText('THE CLEARING');
  await value.fill('winter');
  await value.press('Enter');
  await expect(board).not.toContainText('THE CLEARING');
});
