import { mkdtempSync } from 'node:fs';
import { request as httpRequest, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createRelay, createRelayServer, type Relay } from '../../public/stoliki-mcp.mjs';
import { toggleHeader } from './headerMenus';

const pieces = async (page: Page) => Number((await page.getByText(/^\d+ pieces on the table$/).textContent())!.split(' ')[0]);

/** Stoliki's local MCP server, as `node stoliki-mcp.mjs` runs it, on a free port. */
async function startServer() {
  const relay = createRelay({ cacheFile: join(mkdtempSync(join(tmpdir(), 'stoliki-mcp-e2e-')), 'tools.json'), timings: { tableWait: 1000 } });
  const server = createRelayServer(relay);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return { relay, server, port: typeof address === 'object' && address ? address.port : 0 };
}
/** What an AI tool sends: an MCP tool call over HTTP. */
const callTool = (port: number, name: string, input: object, id = 1) => new Promise<{ isError: boolean; text: string }>((resolve, reject) => {
  const req = httpRequest({ host: '127.0.0.1', port, method: 'POST', path: '/mcp', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } }, res => {
    let data = '';
    res.on('data', chunk => { data += chunk; });
    res.on('end', () => {
      const reply = JSON.parse(data) as { result: { isError: boolean; content: { text: string }[] } };
      resolve({ isError: reply.result.isError, text: reply.result.content[0].text });
    });
  });
  req.on('error', reject);
  req.end(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: input } }));
});

let local: { relay: Relay; server: Server; port: number } | undefined;
test.afterEach(async () => {
  local?.relay.close();
  local?.server.closeAllConnections();
  await new Promise(resolve => local ? local.server.close(resolve) : resolve(undefined));
  local = undefined;
});

test('a local AI tool builds on a table that isn’t hosted, through Stoliki’s local MCP server', async ({ page }) => {
  local = await startServer();
  const { port, relay } = local;
  await page.goto('/');
  // The server comes with the app, to download.
  const script = await page.request.get('/stoliki-mcp.mjs');
  expect(script.ok()).toBe(true);
  expect(await script.text()).toContain('export function createRelay');

  await toggleHeader(page, 'Build with any AI');
  const window = page.locator('.floating-window').filter({ hasText: 'Build with any AI' });
  await window.getByRole('tab', { name: 'Local AI (MCP)' }).click();
  await expect(window.getByRole('link', { name: 'Download stoliki-mcp.mjs' })).toHaveAttribute('href', /\/stoliki-mcp\.mjs$/);
  await expect(window.getByLabel('Then run it in a terminal, where you saved it', { exact: true })).toHaveValue('node stoliki-mcp.mjs');

  // Its port, then Connect: the table connects, and the AI tool's address and setup follow the port.
  await window.getByLabel('Port', { exact: true }).fill(String(port));
  await window.getByRole('button', { name: 'Connect' }).click();
  await expect(window.locator('.local-ai-status')).toContainText('Connected. AI tools on this computer can use this table now.');
  await expect(window.getByLabel('MCP server address (HTTP)', { exact: true })).toHaveValue(`http://127.0.0.1:${port}/mcp`);
  await expect(window.getByLabel('Or, for AI tools that start servers themselves', { exact: true })).toHaveValue(new RegExp(`"--stdio",\\s*"--port",\\s*"${port}"`));
  expect(relay.status().table).toEqual({ connected: true, name: 'Wildwood' });

  // Tool calls run on the table as the player at the screen, and undo like the player's own actions.
  const before = await pieces(page);
  const state = JSON.parse((await callTool(port, 'get_state', {})).text) as { name: string; components: { name: string }[] };
  expect(state.name).toBe('Wildwood');
  expect(await callTool(port, 'spawn_pieces', { component: 'Amber token', count: 2, x: 400, y: 300 }, 2)).toMatchObject({ isError: false });
  await expect(page.getByText(`${before + 2} pieces on the table`, { exact: true })).toBeVisible();
  expect(await callTool(port, 'spawn_pieces', { component: 'Dragon' }, 3)).toEqual({ isError: true, text: expect.stringContaining('no component Dragon') });
  await expect(window.locator('.local-ai-status')).toContainText('3 calls so far; the last, spawn_pieces, failed.');
  await page.locator('.table-viewport').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await expect(page.getByText(`${before} pieces on the table`, { exact: true })).toBeVisible();

  // A reload connects again by itself (the tab remembers), even with the window closed.
  await page.reload();
  await expect(page.getByText(`${before} pieces on the table`, { exact: true })).toBeVisible();
  await expect.poll(async () => (await callTool(port, 'get_state', {}, 4)).isError).toBe(false);

  // Disconnect, and AI tools are told to connect a table.
  await toggleHeader(page, 'Build with any AI');
  await expect(window.getByRole('tab', { name: 'Local AI (MCP)' })).toHaveAttribute('aria-selected', 'true');
  await window.getByRole('button', { name: 'Disconnect' }).click();
  await expect(window.locator('.local-ai-status')).toContainText('Not connected.');
  await expect.poll(() => relay.connected()).toBe(false);
  expect((await callTool(port, 'get_state', {}, 5)).text).toMatch(/^No Stoliki table is connected/);
});
