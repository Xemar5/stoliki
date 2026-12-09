import { expect, test, type Page } from '@playwright/test';
import { openBlock } from './blocks';
import { setHeader } from './headerMenus';

type Saved = { id: string; parent?: string; hidden?: boolean; locked?: boolean; empty?: { name: string } };
const saved = (page: Page) => page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects[0]) as Promise<{ instances: Saved[] }>;
const emptyPiece = async (page: Page) => (await saved(page)).instances.find(item => item.empty)!;

/** Wraps the first two Amber tokens in an empty piece in the Pieces panel; returns the panel, its row, the tokens' ids and its name. */
async function groupTwoTokens(page: Page) {
  const panel = page.locator('#playground-pieces-panel');
  const tokens = panel.getByRole('button', { name: /^Amber token/ });
  await tokens.nth(0).click();
  await tokens.nth(1).click({ modifiers: ['Control'] });
  await panel.hover();
  await page.keyboard.press('g');
  const groupRow = panel.locator('.piece-group');
  await expect(groupRow).toHaveCount(1);
  const ids = (await saved(page)).instances.filter(item => item.parent).map(item => item.id);
  expect(ids).toHaveLength(2);
  return { panel, groupRow, ids, groupName: (await emptyPiece(page)).empty!.name };
}

test('an empty piece hides from the Pieces panel and the table with what it holds, stays while picked, and shows in red in game master mode', async ({ page }) => {
  await page.goto('/');
  // Drafts start in game master mode; this is standard play.
  await setHeader(page, 'Game master mode', false);
  const { panel, groupRow, ids, groupName } = await groupTwoTokens(page);
  const pieces = ids.map(id => page.locator(`.table-piece[data-piece-id="${id}"]`));
  const memberRows = panel.locator('.piece-group ~ .playground-piece:not(.piece-group)').filter({ has: page.locator(`[aria-label^="Amber token"]`) });

  // Hiding it from its row picks it: it stays in the panel, faded, with what it holds, and its eye stays shown.
  await groupRow.hover();
  await panel.getByRole('button', { name: `Hide ${groupName}`, exact: true }).click();
  await expect.poll(async () => (await emptyPiece(page)).hidden).toBe(true);
  await expect(groupRow).toHaveClass(/hidden-kept/);
  await expect(groupRow.locator('.layer-row')).toHaveAttribute('aria-label', /, hidden/);
  await page.mouse.move(5, 5);
  await expect(panel.getByRole('button', { name: `Unhide ${groupName}`, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Empty piece selected' })).toBeVisible();
  await expect(page.locator('.selected-inspector .action-grid').getByRole('button', { name: /^Unhide/ })).toBeVisible();
  for (const piece of pieces) await expect(piece).toHaveCount(0);

  // Picking something else takes it and its pieces out of the panel too.
  await page.locator('.table-viewport').click({ position: { x: 5, y: 5 } });
  await expect(groupRow).toHaveCount(0);
  await expect(memberRows).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /^Amber token/ })).not.toHaveCount(0);

  // Game master mode shows it in red, with its pieces (each with an eye icon) and on the table.
  await setHeader(page, 'Game master mode', true);
  await expect(groupRow).toHaveClass(/gm-hidden/);
  await expect(groupRow.locator('.layer-row')).toHaveCSS('color', 'rgb(192, 57, 43)');
  const member = panel.locator('.playground-piece.gm-hidden:not(.piece-group)');
  await expect(member).toHaveCount(2);
  await expect(member.first().locator('.playground-piece-hidden')).toBeVisible();
  for (const piece of pieces) await expect(piece).toHaveClass(/hidden-from-you/);

  // Unhiding it from the Selection tab shows it to everyone again.
  await groupRow.locator('.layer-row').click();
  await page.locator('.selected-inspector .action-grid').getByRole('button', { name: /^Unhide/ }).click();
  await expect.poll(async () => (await emptyPiece(page)).hidden).toBeFalsy();
  await expect(groupRow).not.toHaveClass(/gm-hidden/);
  await setHeader(page, 'Game master mode', false);
  await expect(groupRow).toHaveCount(1);
  for (const piece of pieces) await expect(piece).toBeVisible();
});

test('rows hidden from other seats only stay in the Pieces panel with an eye icon', async ({ page }) => {
  await page.goto('/');
  // Drafts start in game master mode; this is standard play.
  await setHeader(page, 'Game master mode', false);
  const panel = page.locator('#playground-pieces-panel');
  await panel.getByRole('button', { name: /^Amber token/ }).first().click();
  await openBlock(page, 'Hidden from');
  await page.locator('.playground-inspector').getByRole('group', { name: 'Hidden from', exact: true }).getByRole('button', { name: 'Hide from Player 2', exact: true }).click();
  await page.locator('.table-viewport').click({ position: { x: 5, y: 5 } });
  const hidden = panel.locator('.playground-piece').filter({ has: page.locator('.playground-piece-hidden') });
  await expect(hidden).toHaveCount(1);
  await expect(hidden).not.toHaveClass(/gm-hidden|hidden-kept/);
  await expect(hidden.locator('.layer-row')).toHaveAttribute('aria-label', /, hidden/);
});

test('changing a piece’s lock or hiding while the piece holding it has it says that its parent still covers it', async ({ page }) => {
  await page.goto('/');
  // Drafts start in game master mode; this is standard play.
  await setHeader(page, 'Game master mode', false);
  const { panel, groupRow, groupName } = await groupTwoTokens(page);
  await groupRow.hover();
  await panel.getByRole('button', { name: `Lock ${groupName}`, exact: true }).click();
  await expect.poll(async () => (await emptyPiece(page)).locked).toBe(true);
  // Pick one of its pieces in the panel and switch its own lock with L: on, then off.
  const member = panel.locator('.playground-piece:not(.piece-group)').filter({ has: page.locator('[aria-label*=", locked"]') }).first();
  await member.locator('.layer-row').click();
  // It's a warning: the change was made, but its parent's setting still applies.
  const toast = page.locator('.toast');
  await page.keyboard.press('l');
  await expect(toast).toContainText(`Its parent “${groupName}” already locks it for everyone.`);
  await expect(toast).toHaveClass(/toast-warning/);
  await expect(toast).toHaveAttribute('role', 'alert');
  await page.keyboard.press('l');
  await expect(toast).toContainText(`but its parent “${groupName}” still locks it for everyone. Unlock that piece to free it.`);
  // Hiding it says the same about a hidden parent.
  await groupRow.hover();
  await panel.getByRole('button', { name: `Hide ${groupName}`, exact: true }).click();
  await member.locator('.layer-row').click();
  await page.locator('.selected-inspector .action-grid').getByRole('button', { name: /^Hide/ }).click();
  await expect(toast).toContainText(`Its parent “${groupName}” already hides it from everyone.`);
});
