import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { fillServer, pickSeat, setProfileName } from './liveSeat';

const open = async (page: Page, code: string, host: boolean) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Host online', exact: true }).click();
  await fillServer(page);
  await page.getByLabel('Room code', { exact: true }).fill(code);
  await page.getByRole('button', { name: host ? 'Host this table' : 'Join room', exact: true }).click();
  if (host) await expect(page.locator('.connection-badge')).toHaveText('Live session', { timeout: 20000 });
  else await pickSeat(page);
};
/** One MCP tool call, as an AI client makes it: a JSON-RPC message POSTed to the connector address. */
const callTool = async (request: APIRequestContext, address: string, name: string, args: unknown) => {
  const response = await request.post(address, { data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } });
  expect(response.status()).toBe(200);
  const result = (await response.json()).result as { content: { text: string }[]; isError: boolean };
  const text = result.content[0].text;
  let data: unknown = text;
  try { data = JSON.parse(text); } catch { /* plain text */ }
  return { isError: result.isError, data };
};
const pieces = async (page: Page) => Number((await page.getByText(/^\d+ pieces on the table$/).textContent())!.split(' ')[0]);

test('the host gives AI tools an address that builds on the table over MCP or a JSON API, and can take it back', async ({ browser, storageState, request }) => {
  const first = await browser.newContext({ storageState }), second = await browser.newContext({ storageState });
  const host = await first.newPage(), guest = await second.newPage();
  try {
    await setProfileName(host, 'Alice');
    await setProfileName(guest, 'Bob');
    const code = `AI-${Date.now()}`;
    await open(host, code, true);
    await open(guest, code, false);

    // Only the host sees AI access; turning it on shows the address with its key.
    await guest.locator('.connection-badge').click();
    await expect(guest.getByText('Let AI tools edit this room')).toHaveCount(0);
    await guest.keyboard.press('Escape');
    await host.locator('.connection-badge').click();
    await host.getByRole('checkbox', { name: /Let AI tools edit this room/ }).check({ force: true });
    const field = host.getByLabel('AI connector address');
    await expect(field).toHaveValue(/\/v1\/database\/[^/]+\/route\/mcp\?key=[A-Za-z0-9_-]{32}$/);
    const address = await field.inputValue();
    await host.keyboard.press('Escape');

    // An MCP client connects and builds: a component with three variants, then a face-down deck of them.
    const init = await request.post(address, { data: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } } });
    expect((await init.json()).result.serverInfo.name).toBe('tablecraft');
    const before = await pieces(host);
    const added = await callTool(request, address, 'add_component', { template: 'card', name: 'Omen', fields: { csv: 'name\nRaven\nOwl\nFox' } });
    expect(added).toMatchObject({ isError: false, data: { name: 'Omen', rows: [{ name: 'Raven' }, { name: 'Owl' }, { name: 'Fox' }] } });
    expect(await callTool(request, address, 'spawn_pieces', { component: 'Omen', everyVariant: true, stack: true, faceDown: true })).toMatchObject({ isError: false, data: { addedPieces: { count: 3 } } });
    // Everyone sees it live.
    await expect(host.getByText(`${before + 3} pieces on the table`, { exact: true })).toBeVisible();
    await expect(guest.getByText(`${before + 3} pieces on the table`, { exact: true })).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Omen, stack of 3' }).first()).toBeVisible();
    // Players' seats stay theirs.
    expect(await callTool(request, address, 'apply_commands', { commands: [{ type: 'removePlayer', playerId: 'player-1' }] })).toMatchObject({ isError: true });

    // The JSON API takes the same key as a bearer token; undo takes the deck away again.
    const api = address.replace(/\/mcp\?key=(.*)$/, '/api/undo');
    const key = address.split('key=')[1];
    const undone = await request.post(api, { headers: { authorization: `Bearer ${key}` }, data: {} });
    expect(await undone.json()).toEqual({ result: { undone: true, removedPieces: 3 } });
    await expect(guest.getByText(`${before} pieces on the table`, { exact: true })).toBeVisible();
    const spec = await (await request.get(address.replace(/\/mcp\?.*$/, '/openapi'))).json();
    expect(Object.keys(spec.paths)).toContain('/api/spawn_pieces');

    // A new address cuts off the old one, and turning access off cuts off all.
    await host.locator('.connection-badge').click();
    await host.getByRole('button', { name: /New address/ }).click();
    await expect(field).not.toHaveValue(address);
    const renewed = await field.inputValue();
    expect(await callTool(request, address, 'get_state', {})).toMatchObject({ isError: true, data: expect.stringContaining('doesn’t open a room') });
    expect(await callTool(request, renewed, 'get_state', {})).toMatchObject({ isError: false });
    await host.getByRole('checkbox', { name: /Let AI tools edit this room/ }).uncheck({ force: true });
    await expect(field).toHaveCount(0);
    await expect.poll(async () => (await callTool(request, renewed, 'get_state', {})).isError).toBe(true);
  } finally {
    await first.close(); await second.close();
  }
});

test('AI access turned on in the Host online window opens the live dialog with its address, which keeps working while the host is on Home', async ({ page, request }) => {
  await setProfileName(page, 'Alice');
  await page.goto('/');
  await page.getByRole('button', { name: 'Host online', exact: true }).click();
  await fillServer(page);
  await page.getByLabel('Room code', { exact: true }).fill(`AIHOST-${Date.now()}`);
  const toggle = page.getByRole('checkbox', { name: /Let AI tools edit this room/ });
  await expect(toggle).not.toBeChecked();
  await toggle.check({ force: true });
  await page.getByRole('button', { name: 'Host this table', exact: true }).click();
  await expect(page.locator('.connection-badge')).toHaveText('Live session', { timeout: 20000 });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Your table is live.');
  const field = dialog.getByLabel('AI connector address');
  await expect(field).toHaveValue(/\/v1\/database\/[^/]+\/route\/mcp\?key=[A-Za-z0-9_-]{32}$/);
  const address = await field.inputValue();
  await expect.poll(async () => (await callTool(request, address, 'get_state', {})).isError).toBe(false);
  await page.keyboard.press('Escape');

  // On Home the room carries on: what the AI builds reaches the project's card.
  await page.getByRole('link', { name: 'Tablecraft home' }).click();
  const card = page.locator('.home-project-open');
  await expect(card.locator('.history-badge.live')).toHaveText('Live session');
  const count = async () => Number(/(\d+) pieces/.exec(await card.textContent() ?? '')?.[1]);
  const before = await count();
  expect(await callTool(request, address, 'add_component', { template: 'card', name: 'Omen', fields: { csv: 'name\nRaven' } })).toMatchObject({ isError: false });
  expect(await callTool(request, address, 'spawn_pieces', { component: 'Omen', everyVariant: true })).toMatchObject({ isError: false });
  await expect.poll(count).toBe(before + 1);

  // Closing the project leaves the room (which closes with it, as set by default), so the address stops working.
  await page.getByRole('button', { name: /^Close project / }).click();
  const unsaved = page.getByRole('dialog', { name: 'Unsaved changes' });
  const closed = page.getByText(/^Closed .* and its live room\. Your table is saved locally\.$/);
  await expect(unsaved.or(closed)).toBeVisible();
  if (await unsaved.count()) await unsaved.getByRole('button', { name: 'Save snapshot' }).click();
  await expect(closed).toBeVisible();
  await expect.poll(async () => (await callTool(request, address, 'get_state', {})).isError).toBe(true);
});
