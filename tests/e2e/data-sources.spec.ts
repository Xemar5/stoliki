import { expect, test, type Locator, type Page } from '@playwright/test';
import { toggleHeader } from './headerMenus';

type Saved = { name: string; csv: string; rows: Record<string, string>[]; sheet?: { url: string; tab?: string; rules?: unknown[]; refreshedAt?: number; skipped?: number } };
const saved = (page: Page, name: string) => page.evaluate(component => (JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0].components as Saved[])
  .find(item => item.name === component)!, name);
const cell = (grid: Locator, r: number, c: number) => grid.locator(`[data-r="${r}"][data-c="${c}"]`);
/** Copies or pastes as the browser does on Ctrl+C / Ctrl+V, through the grid's clipboard events. */
const clipboard = (grid: Locator, type: 'copy' | 'cut' | 'paste', text = '') => grid.evaluate((element, [kind, value]) => {
  const data = new DataTransfer();
  if (kind === 'paste') data.setData('text/plain', value);
  element.dispatchEvent(new ClipboardEvent(kind, { clipboardData: data, bubbles: true, cancelable: true }));
  return data.getData('text/plain');
}, [type, text] as const);

async function openWindow(page: Page) {
  await page.goto('/');
  await toggleHeader(page, 'Data sources');
  const window = page.getByRole('region', { name: 'Data sources' });
  await expect(window).toBeVisible();
  return window;
}

test('the Data sources window lists components with data and edits them as a sheet, as spreadsheets do', async ({ page }) => {
  const window = await openWindow(page);
  const list = window.getByRole('navigation', { name: 'Components with data' });
  await expect(list.getByRole('button')).toContainText(['Spirit cards', 'Spirit die', 'Botanical artwork']);
  await list.getByRole('button', { name: /Spirit cards/ }).click();
  const grid = window.getByRole('grid', { name: 'Spirit cards data' });
  await expect(cell(grid, 0, 1)).toHaveText('name');
  await expect(cell(grid, 1, 1)).toHaveText('Forest guardian');

  // Typing replaces a cell; Enter keeps it and moves down.
  await cell(grid, 1, 1).click();
  await page.keyboard.type('Forest keeper');
  await page.keyboard.press('Enter');
  await expect(cell(grid, 1, 1)).toHaveText('Forest keeper');
  await expect(cell(grid, 2, 1)).toHaveClass(/active/);
  await expect.poll(async () => (await saved(page, 'Spirit cards')).rows[0].name).toBe('Forest keeper');

  // F2 edits in place and Escape cancels; a double-click edits too, and Tab keeps the edit and moves right.
  await page.keyboard.press('F2');
  await page.keyboard.type(' II');
  await page.keyboard.press('Escape');
  await expect(cell(grid, 2, 1)).toHaveText('Moonlit passage');
  await expect(window).toBeVisible();
  await cell(grid, 2, 1).dblclick();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await page.keyboard.press('Tab');
  await expect(cell(grid, 2, 1)).toHaveText('Moonlit passage!');
  await expect(cell(grid, 2, 2)).toHaveClass(/active/);

  // Arrows, Home/End and Ctrl+arrows move; Shift extends the selection, as does Shift-click.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Home');
  await expect(cell(grid, 1, 0)).toHaveClass(/active/);
  await page.keyboard.press('Control+ArrowDown');
  await expect(cell(grid, 6, 0)).toHaveClass(/active/);
  await page.keyboard.press('Control+Home');
  await expect(cell(grid, 0, 0)).toHaveClass(/active/);
  await cell(grid, 1, 0).click();
  await cell(grid, 2, 1).click({ modifiers: ['Shift'] });
  await expect(grid.locator('[role="gridcell"][aria-selected="true"]')).toHaveCount(4);

  // Ranges copy as tab-separated text, and paste back in from a spreadsheet.
  expect(await clipboard(grid, 'copy')).toBe('fern\tForest keeper\nmoon\tMoonlit passage!');
  await cell(grid, 1, 3).click();
  await clipboard(grid, 'paste', '9\t8\r\n7\t6\r\n');
  await expect(cell(grid, 1, 3)).toHaveText('9');
  await expect(cell(grid, 2, 4)).toHaveText('6');
  await expect.poll(async () => (await saved(page, 'Spirit cards')).rows.slice(0, 2).map(row => [row.cost, row.power])).toEqual([['9', '8'], ['7', '6']]);

  // Delete clears; Ctrl+Z and Ctrl+Y undo and redo in the sheet.
  await page.keyboard.press('Delete');
  await expect(cell(grid, 1, 3)).toHaveText('');
  await page.keyboard.press('Control+z');
  await expect(cell(grid, 1, 3)).toHaveText('9');
  await page.keyboard.press('Control+y');
  await expect(cell(grid, 1, 3)).toHaveText('');
  await page.keyboard.press('Control+z');

  // Ctrl+D fills down from the first row of the selection.
  await cell(grid, 1, 2).click();
  await cell(grid, 3, 2).click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+d');
  await expect(cell(grid, 3, 2)).toHaveText('WOODLAND SPIRIT');

  // Renaming a column is editing its name in the first row; two columns with one name aren't saved until fixed.
  await cell(grid, 0, 4).click();
  await page.keyboard.type('cost');
  await page.keyboard.press('Enter');
  await expect(window.getByRole('alert')).toContainText('both named “cost”');
  expect(Object.keys((await saved(page, 'Spirit cards')).rows[0])).toContain('power');
  await cell(grid, 0, 4).click();
  await page.keyboard.type('strength');
  await page.keyboard.press('Enter');
  await expect(window.getByRole('alert')).toHaveCount(0);
  await expect.poll(async () => Object.keys((await saved(page, 'Spirit cards')).rows[0])).toContain('strength');

  // Rows and columns are added, removed and moved from the toolbar; the empty row at the end adds a row by typing.
  await cell(grid, 7, 0).click();
  await page.keyboard.type('wind');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await saved(page, 'Spirit cards')).rows.length).toBe(7);
  await grid.locator('[role="rowheader"][data-r="7"]').click();
  await window.getByRole('button', { name: 'Move rows up' }).click();
  await expect(cell(grid, 6, 0)).toHaveText('wind');
  await window.getByRole('button', { name: 'Delete rows' }).click();
  await expect.poll(async () => (await saved(page, 'Spirit cards')).rows.map(row => row.id)).toEqual(['fern', 'moon', 'sun', 'oak', 'seed', 'night']);
  await grid.locator('.sheet-letter[data-c="0"]').click();
  await window.getByRole('button', { name: 'Insert columns right' }).click();
  await expect(cell(grid, 0, 1)).toHaveText('column 2');
  await cell(grid, 1, 1).click();
  await page.keyboard.type('x');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await saved(page, 'Spirit cards')).csv.split('\n')[0]).toBe('id,column 2,name,type,cost,strength,description,art');
  await grid.locator('.sheet-letter[data-c="1"]').click();
  await window.getByRole('button', { name: 'Move columns right' }).click();
  await expect(cell(grid, 0, 2)).toHaveText('column 2');
  await window.getByRole('button', { name: 'Delete columns' }).click();
  await expect.poll(async () => (await saved(page, 'Spirit cards')).csv.split('\n')[0]).toBe('id,name,type,cost,strength,description,art');

  // Dragging a selected row's number moves it; dragging a column's edge resizes it.
  await grid.locator('[role="rowheader"][data-r="1"]').click();
  await grid.locator('[role="rowheader"][data-r="1"]').dragTo(grid.locator('[role="rowheader"][data-r="3"]'), { targetPosition: { x: 10, y: 24 } });
  await expect.poll(async () => (await saved(page, 'Spirit cards')).rows.map(row => row.id)).toEqual(['moon', 'sun', 'fern', 'oak', 'seed', 'night']);
  const letter = grid.locator('.sheet-letter[data-c="1"]');
  const box = (await letter.boundingBox())!;
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 30, box.y + box.height / 2, { steps: 3 });
  await page.mouse.move(box.x + box.width + 60, box.y + box.height / 2, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => (await letter.boundingBox())!.width).toBeGreaterThan(box.width + 30);

  // The CSV text view shows the same data, and Open in designer jumps to the component.
  await window.getByRole('button', { name: 'CSV text', exact: true }).click();
  await expect(window.getByRole('textbox', { name: 'Spirit cards CSV' })).toHaveValue(/^id,name,type,cost,strength,description,art\nmoon,/);
  await window.getByRole('button', { name: 'Open in designer' }).click();
  await expect(page.getByRole('button', { name: 'Component designer' })).toHaveClass(/active/);
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Spirit cards');
});

test('a linked sheet’s rows come from its link, tab and rules on Refresh, which sends nothing but a plain GET', async ({ page }) => {
  const requests: { url: string; cookie?: string; body: string | null }[] = [];
  let answer = { status: 200, body: 'name,deck\nAmber,yes\nIdea,no\nResin,YES\n' };
  await page.route('https://docs.google.com/**', route => {
    const request = route.request();
    requests.push({ url: request.url(), cookie: request.headers().cookie, body: request.postData() });
    return route.fulfill({ status: answer.status, body: answer.body, headers: { 'content-type': answer.status === 200 ? 'text/csv' : 'text/html', 'access-control-allow-origin': '*' } });
  });
  const window = await openWindow(page);
  await window.getByRole('combobox', { name: 'Add data to a component' }).selectOption({ label: 'Amber token' });
  await window.getByRole('button', { name: 'Link a sheet' }).click();
  const panel = window.getByRole('region', { name: 'Linked sheet' });
  await panel.getByRole('textbox', { name: 'Sheet link' }).fill('https://docs.google.com/spreadsheets/d/abc123/edit#gid=0');
  await panel.getByRole('textbox', { name: 'Tab' }).fill('77');
  await panel.getByRole('button', { name: 'Add rule' }).click();
  const rule = panel.getByRole('group', { name: 'Rule 1' });
  // The column field suggests the data's columns.
  await rule.getByRole('combobox', { name: 'Column' }).fill('deck');
  await rule.getByRole('textbox', { name: 'Value' }).fill('no');
  await panel.getByRole('button', { name: 'Link and read rows' }).click();
  await expect(panel.getByRole('status')).toContainText('Refreshed just now: 2 rows, and 1 skipped by the rules.');
  let token = await saved(page, 'Amber token');
  expect(token.rows).toEqual([{ name: 'Amber', deck: 'yes' }, { name: 'Resin', deck: 'YES' }]);
  expect(token.sheet).toMatchObject({ url: 'https://docs.google.com/spreadsheets/d/abc123/edit#gid=0', tab: '77', skipped: 1, rules: [{ action: 'skip', field: 'deck', op: 'equals', value: 'no' }] });
  expect(requests).toEqual([{ url: 'https://docs.google.com/spreadsheets/d/abc123/export?format=csv&gid=77', cookie: undefined, body: null }]);
  await expect(window.getByRole('button', { name: /Amber token/ })).toContainText('Google Sheets');

  // A private sheet says so, and keeps the rows it had.
  answer = { status: 403, body: '<html></html>' };
  await panel.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('The sheet is private');
  expect((await saved(page, 'Amber token')).rows).toHaveLength(2);

  // Fixed, Refresh reads it again (also from the status line above the views).
  answer = { status: 200, body: 'name,deck\nSap,yes\n' };
  await window.getByRole('button', { name: 'Sheet', exact: true }).click();
  await window.locator('.data-link-summary').getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(async () => (await saved(page, 'Amber token')).rows).toEqual([{ name: 'Sap', deck: 'yes' }]);
  await expect(window.getByRole('grid', { name: 'Amber token data' }).locator('[data-r="1"][data-c="0"]')).toHaveText('Sap');

  // Unlinking keeps the rows.
  await window.getByRole('button', { name: 'Linked sheet' }).click();
  await panel.getByRole('button', { name: 'Unlink' }).click();
  await expect.poll(async () => (await saved(page, 'Amber token')).sheet).toBeUndefined();
  token = await saved(page, 'Amber token');
  expect(token.rows).toEqual([{ name: 'Sap', deck: 'yes' }]);
});

test('the designer’s data dialog edits the rows as a sheet, keeps CSV text editing, and links sheets', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Spirit cards', exact: true }).click();
  await page.getByRole('button', { name: /Connect your data/ }).click();
  const dialog = page.getByRole('dialog', { name: 'A little data. A whole deck.' });
  const grid = dialog.getByRole('grid', { name: 'Component data' });
  await cell(grid, 1, 1).click();
  await page.keyboard.type('Forest keeper');
  await page.keyboard.press('Enter');
  // The designer shows the edit at once (its preview is the first row).
  await expect(page.locator('.artboard')).toContainText('Forest keeper');
  await dialog.getByRole('button', { name: 'CSV text' }).click();
  await expect(dialog.getByRole('textbox', { name: 'CSV data' })).toHaveValue(/fern,Forest keeper,/);
  await dialog.getByRole('textbox', { name: 'CSV data' }).fill('name\nOnly one');
  await dialog.getByRole('button', { name: /Apply data/ }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: /Connect your data/ }).click();
  await dialog.getByRole('button', { name: 'Link a sheet' }).click();
  await expect(dialog.getByRole('region', { name: 'Linked sheet' }).getByRole('button', { name: 'Link and replace the 1 row' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Sheet', exact: true }).click();
  await expect(cell(grid, 1, 0)).toHaveText('Only one');
  // Escape outside a cell edit closes the dialog.
  await cell(grid, 1, 0).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  await expect.poll(async () => (await saved(page, 'Spirit cards')).rows).toEqual([{ name: 'Only one' }]);
});
