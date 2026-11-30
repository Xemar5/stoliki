import { expect, test, type Page } from '@playwright/test';
import { toggleHeader } from './headerMenus';

const pieces = async (page: Page) => Number((await page.getByText(/^\d+ pieces on the table$/).textContent())!.split(' ')[0]);
/** The clipboard's text (Windows hands it back with \r\n line breaks). */
const clipboard = async (page: Page) => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');

test('any AI chat builds on the table by copy and paste: copy a prompt, apply its reply, undo it, and send errors back', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await toggleHeader(page, 'Build with any AI');
  const bridge = page.locator('.floating-window').filter({ hasText: 'Build with any AI' });
  await expect(bridge).toBeVisible();

  // The prompt carries the reply format, the tools, the table and the request (and the scripting guide when asked).
  await bridge.getByLabel('What should the AI build or change?').fill('A deck of omens.');
  await bridge.getByRole('button', { name: 'Copy prompt' }).click();
  await expect(bridge.getByRole('button', { name: /Copied/ })).toBeVisible();
  const prompt = await clipboard(page);
  expect(prompt).toContain('{"calls": [');
  expect(prompt).toContain('- spawn_pieces: ');
  expect(prompt).toContain('# Tablecraft scripting guide');
  expect(prompt.trimEnd().endsWith('## What I want\nA deck of omens.')).toBe(true);

  // Its reply runs as this player: a component with three variants, then a deck of them.
  const before = await pieces(page);
  await bridge.getByLabel("The AI's reply").fill('Here you go.\n```json\n{"calls": [\n {"tool": "add_component", "input": {"template": "card", "name": "Omen", "fields": {"csv": "name\\nRaven\\nOwl\\nFox"}}},\n {"tool": "spawn_pieces", "input": {"component": "Omen", "everyVariant": true, "stack": true, "faceDown": true}}\n]}\n```');
  await bridge.getByRole('button', { name: 'Apply' }).click();
  await expect(bridge.getByRole('status')).toContainText('Applied 2 calls (2 changes).');
  await expect(page.getByText(`${before + 3} pieces on the table`, { exact: true })).toBeVisible();
  await bridge.getByRole('button', { name: 'Copy results for the AI' }).click();
  expect(await clipboard(page)).toMatch(/^Tablecraft ran your 2 calls:\n\n1\. add_component: \{"id":"component-[^"]+","name":"Omen"/);

  // Each table change is an ordinary action: undo takes the deck back.
  await page.locator('.table-viewport').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await expect(page.getByText(`${before} pieces on the table`, { exact: true })).toBeVisible();

  // A reply that can't run changes nothing and says why, to send back.
  await bridge.getByLabel("The AI's reply").fill('```json\n{"calls": [{"tool": "spawn_pieces", "input": {"component": "Dragon"}}]}\n```');
  await bridge.getByRole('button', { name: 'Apply' }).click();
  await expect(bridge.getByRole('status')).toContainText('Call 1 (spawn_pieces): There is no component Dragon.');
  await bridge.getByRole('button', { name: 'Copy the error for the AI' }).click();
  expect(await clipboard(page)).toContain('Nothing changed. Send a corrected JSON block of calls.');
  await expect(page.getByText(`${before} pieces on the table`, { exact: true })).toBeVisible();
});
