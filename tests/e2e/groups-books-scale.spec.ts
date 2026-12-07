import { expect, test } from '@playwright/test';
import type { Project } from '../../src/domain';
import { spawnFromLibrary } from './librarySpawn';

test('pieces can be grouped, nested, renamed, selected and ungrouped while pointing at the Pieces panel', async ({ page }) => {
  await page.goto('/');
  const panel = page.locator('#playground-pieces-panel');
  const tokens = panel.getByRole('button', { name: 'Amber token', exact: true });
  await tokens.nth(0).click();
  await tokens.nth(1).click({ modifiers: ['Control'] });
  await panel.hover();
  await page.keyboard.press('g');
  const group = panel.getByRole('button', { name: /^Group Group 1, 2 pieces/ });
  await expect(group).toBeVisible();
  await expect(panel.locator('[role=treeitem][aria-level="2"]')).toHaveCount(2);

  await group.dblclick();
  await panel.getByLabel('Group name', { exact: true }).fill('Amber');
  await page.keyboard.press('Enter');
  const amber = panel.getByRole('button', { name: /^Group Amber, 2 pieces/ });
  await expect(amber).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(amber).toHaveAttribute('aria-pressed', 'false');
  // Clicking a group selects the group itself, not its pieces; its Selection tab can select them.
  await amber.click();
  await expect(amber).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.table-piece.selected')).toHaveCount(0);
  const inspector = page.locator('.group-inspector');
  await expect(inspector.locator('h3')).toHaveText('Group selected');
  await expect(inspector).toContainText('2 pieces');
  await inspector.getByRole('button', { name: /^Select pieces/ }).click();
  await expect(page.locator('.table-piece.selected')).toHaveCount(2);
  await expect(amber).toHaveAttribute('aria-pressed', 'false');
  await amber.click();

  // A whole group plus another piece nests the group in a new one.
  await panel.getByRole('button', { name: /^Spirit die/ }).click({ modifiers: ['Control'] });
  await panel.hover();
  await page.keyboard.press('g');
  await expect(panel.getByRole('button', { name: /^Group Group 1, 3 pieces/ })).toBeVisible();
  await expect(panel.locator('[role=treeitem][aria-level="3"]')).toHaveCount(2);
  // The new group is selected. Inside it, Amber moves down past the die and up again, and out of the group and back.

  await expect(inspector).toContainText('Group 1');
  await amber.click();
  await expect(inspector).toContainText('in Group 1');
  const level2 = () => panel.locator('[role=treeitem][aria-level="2"] .layer-row').evaluateAll(rows => rows.map(row => row.getAttribute('aria-label')));
  const order = await level2();
  const moveDown = inspector.getByRole('button', { name: /^Move down/ }), moveUp = inspector.getByRole('button', { name: /^Move up/ });
  const [first] = order[0]!.startsWith('Group Amber') ? [moveDown] : [moveUp];
  await first.click();
  await expect.poll(level2).toEqual([...order].reverse());
  // At the end of its group it can't go further, and says why.
  await expect(first).toHaveAttribute('aria-disabled', 'true');
  await expect(first).toHaveAttribute('title', /already at the (top|bottom)/);
  await (first === moveDown ? moveUp : moveDown).click();
  await expect.poll(level2).toEqual(order);
  await inspector.getByRole('button', { name: /^Out of group/ }).click();
  await expect(panel.getByRole('button', { name: /^Group Group 1, 1 piece/ })).toBeVisible();
  await expect(inspector).not.toContainText('in Group 1');
  await page.keyboard.press('Control+z');
  await expect(panel.getByRole('button', { name: /^Group Group 1, 3 pieces/ })).toBeVisible();
  await panel.getByRole('button', { name: /^Group Group 1/ }).click();
  await page.keyboard.press('Shift+G');
  await expect(panel.getByRole('button', { name: /^Group Group 1/ })).toHaveCount(0);
  await expect(amber).toBeVisible();

  // Away from the panel, G still stacks the selection; the stack stays in its group.
  await amber.click();
  await page.locator('.group-inspector').getByRole('button', { name: /^Select pieces/ }).click();
  await page.locator('.table-viewport').hover({ position: { x: 20, y: 20 } });
  await page.keyboard.press('g');
  await expect(panel.getByRole('button', { name: 'Amber token, stack of 2', exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Group Amber, 2 pieces/ })).toBeVisible();
});

test('books turn pages with Q and E and rotate with Shift, and dice step faces with Shift+Q and Shift+E', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add component', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Books Rules, journals/ }).click();
  await page.getByRole('button', { name: /Playground/ }).click();
  await spawnFromLibrary(page, 'Field guide');
  await expect(page.getByRole('button', { name: 'Field guide, page 1 of 3', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Field guide, page 1 of 3', exact: true }).hover();
  await page.keyboard.press('e');
  await page.keyboard.press('e');
  await page.keyboard.press('e');
  await expect(page.getByRole('button', { name: 'Field guide, page 3 of 3', exact: true })).toBeVisible();
  await page.keyboard.press('q');
  await expect(page.getByRole('button', { name: 'Field guide, page 2 of 3', exact: true })).toBeVisible();
  // With Shift the book turns instead, keeping its page.
  const bookRotation = () => page.evaluate(() => {
    const project = JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0] as Project;
    const guide = project.components.find(component => component.name === 'Field guide')!;
    return project.instances.find(item => item.componentId === guide.id)!.rotation;
  });
  const before = await bookRotation();
  await page.keyboard.press('Shift+E');
  await expect.poll(bookRotation).toBe((before + 90) % 360);
  await expect(page.getByRole('button', { name: 'Field guide, page 2 of 3', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Show Field guide variants/ })).toHaveCount(0);

  await page.locator('#playground-pieces-panel').getByRole('button', { name: /^Spirit die/ }).click();
  const face = async () => (await page.locator('.table-piece.selected').innerText()).trim();
  const start = Number(await face());
  await page.locator('.table-piece.selected').hover();
  await page.keyboard.press('Shift+E');
  await expect.poll(face).toBe(String(start % 6 + 1));
  await page.keyboard.press('Shift+Q');
  await page.keyboard.press('Shift+Q');
  await expect.poll(face).toBe(String((start + 4) % 6 + 1));
});

test('a book’s fullscreen preview turns its own pages with Q/E and buttons, leaving the table unchanged', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add component', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Books Rules, journals/ }).click();
  await page.getByRole('button', { name: /Playground/ }).click();
  await spawnFromLibrary(page, 'Field guide');
  const book = page.getByRole('button', { name: 'Field guide, page 1 of 3', exact: true });
  await book.hover();
  await page.keyboard.press('z');
  const dialog = page.getByRole('dialog', { name: 'Fullscreen preview: Field guide' });
  const pages = dialog.getByRole('group', { name: 'Book pages' });
  await expect(pages).toContainText('Page 1 of 3');
  await expect(pages.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await expect(pages.getByRole('button', { name: 'Next page' })).toHaveText('E');
  await expect(dialog).toContainText('Q / E · Turn page');
  await expect(dialog).toContainText('Shift+Q / Shift+E · Rotate');
  await page.keyboard.press('e');
  await page.keyboard.press('e');
  await expect(pages).toContainText('Page 3 of 3');
  await expect(pages.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await page.keyboard.press('q');
  await expect(pages).toContainText('Page 2 of 3');
  await pages.getByRole('button', { name: 'Previous page' }).click();
  await expect(pages).toContainText('Page 1 of 3');
  await expect(dialog).toBeVisible();
  // Shift+Q/E rotate the book's preview, keeping its page.
  await page.keyboard.press('Shift+E');
  await expect(dialog.locator('.piece-preview-art')).toHaveAttribute('data-rotation', '90');
  await expect(pages).toContainText('Page 1 of 3');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(book).toBeVisible();
});

test('the interface scale zooms the page without page scrolling, and pieces still follow the pointer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'Interface scale' }).getByRole('radio', { name: '125%', exact: true }).click();
  await expect(page.locator('html')).toHaveCSS('zoom', '1.25');
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect.poll(() => page.evaluate(() => [document.documentElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth])).toEqual([0, 0]);

  const piece = page.locator('.table-viewport').getByRole('button', { name: 'Spirit die', exact: true });
  // The small view at 125% can put the die under the zoom controls; focus the camera on it first.
  await page.locator('#playground-pieces-panel').getByRole('button', { name: /^Spirit die/ }).click();
  await page.locator('.action-grid').getByRole('button', { name: /^Focus/ }).click();
  await page.keyboard.press('Escape');
  const before = (await piece.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 40, before.y + before.height / 2 - 30, { steps: 4 });
  await page.mouse.up();
  const after = (await piece.boundingBox())!;
  expect(after.x - before.x).toBeCloseTo(40, 0);
  expect(after.y - before.y).toBeCloseTo(-30, 0);

  await page.reload();
  await expect(page.locator('html')).toHaveCSS('zoom', '1.25');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'Interface scale' }).getByRole('radio', { name: '100%', exact: true }).click();
  await expect(page.locator('html')).toHaveCSS('zoom', '1');
});

test('hand cards fill the tray height and keep their aspect ratio', async ({ page }) => {
  await page.goto('/');
  await page.locator('.table-viewport').getByRole('button', { name: /^Spirit cards, stack of/ }).dblclick();
  const thumbnail = page.locator('.hand-card .component-thumbnail').first();
  // Layout sizes: hand cards are slightly rotated, which would inflate their bounding boxes.
  const size = () => thumbnail.evaluate(element => ({ width: (element as HTMLElement).offsetWidth, height: (element as HTMLElement).offsetHeight }));
  const tray = await page.locator('#hand-tray-panel').evaluate(element => (element as HTMLElement).offsetHeight);
  const first = await size();
  expect(first.height).toBeGreaterThan(tray - 40);
  expect(first.width / first.height).toBeCloseTo(220 / 308, 1);
  await page.getByRole('separator', { name: 'Resize hand tray' }).focus();
  await page.keyboard.press('Shift+ArrowUp');
  await expect.poll(async () => (await size()).height).toBeGreaterThan(first.height + 40);
  const taller = await size();
  expect(taller.width / taller.height).toBeCloseTo(220 / 308, 1);
});

test('the font chooser lists the app’s fonts, the device’s own and every suggested Google font under its field', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await page.getByRole('button', { name: 'Add text', exact: true }).click();
  const input = page.getByLabel('Font / binding', { exact: true });
  await page.getByRole('button', { name: 'Show fonts', exact: true }).click();
  const list = page.getByRole('listbox', { name: 'Font / binding suggestions' });
  // The fonts that ship with the app, then the device's own (generic families on every device, then its system fonts
  // this browser has: Windows' on the test machines), then the suggested Google fonts.
  const group = (name: string) => list.getByRole('group', { name, exact: true });
  await expect(group('In the app · work offline').getByRole('option')).toHaveText(['DM Sans', 'Lora', 'Noto Sans Symbols 2']);
  const device = group('On this device');
  await expect(device.getByRole('option').first()).toHaveText('system-ui');
  for (const font of ['serif', 'monospace', 'cursive']) await expect(device.getByRole('option', { name: font, exact: true })).toBeVisible();
  if (process.platform === 'win32') for (const font of ['Arial', 'Georgia', 'Segoe UI']) await expect(device.getByRole('option', { name: font, exact: true })).toBeVisible();
  await expect(device.getByRole('option', { name: 'Zapfino', exact: true })).toHaveCount(process.platform === 'darwin' ? 1 : 0);
  await expect(group('Google fonts · load from the web').getByRole('option')).toHaveCount(40);
  // Each is shown in its own typeface; a generic family as its keyword.
  await expect(device.getByRole('option', { name: 'serif', exact: true })).toHaveCSS('font-family', 'serif');
  const field = (await input.boundingBox())!, popup = (await list.boundingBox())!;
  expect(Math.abs(popup.x - field.x)).toBeLessThan(2);
  expect(popup.y).toBeGreaterThanOrEqual(field.y + field.height);
  expect(popup.y - (field.y + field.height)).toBeLessThan(10);
  await list.getByRole('option', { name: 'Cinzel', exact: true }).click();
  await expect(input).toHaveValue('Cinzel');
  await expect(page.locator('.designer-canvas .node-text').last()).toHaveCSS('font-family', /Cinzel/);
  // A device's font is used as it is, never asked of Google; typing filters every group.
  await page.getByRole('button', { name: 'Show fonts', exact: true }).click();
  await input.fill('mono');
  await expect(list.getByRole('option').first()).toHaveText('monospace');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('monospace');
  await expect(page.locator('.designer-canvas .node-text').last()).toHaveCSS('font-family', 'monospace');
  await expect(page.locator('link[href*="fonts.googleapis.com"][href*="monospace"]')).toHaveCount(0);
});

test('stacks, persistent stacks, bags, books and hidden pieces are labelled in tints of their own', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.table-world')).toBeVisible();
  const tints = await page.evaluate(() => ['stack-count', 'stack-count persistent', 'stack-count persistent bag-count', 'stack-count book-page-count', 'stack-count hidden-count']
    .map(className => {
      const label = document.createElement('span');
      label.className = className;
      document.querySelector('.table-world')!.append(label);
      const tint = getComputedStyle(label).backgroundColor;
      label.remove();
      return tint;
    }));
  expect(new Set(tints).size).toBe(tints.length);
});
