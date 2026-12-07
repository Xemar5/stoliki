// @vitest-environment node
import { request as httpRequest, type Server } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_ORIGINS, MCP_VERSIONS as RELAY_VERSIONS, allowedOrigin, createRelay, createRelayServer, type Relay } from '../public/stoliki-mcp.mjs';
import { MCP_VERSIONS, type AgentStep } from '../src/agent';
import { answerMcp, linkLocalMcp, localMcpCommand, localMcpConfig, LOCAL_MCP_PORT, type LocalMcpState, type LocalTable } from '../src/localMcp';
import { applyPlaygroundCommand, emptyPlaygroundHistory, undoPlayground } from '../src/playgroundHistory';
import { wildwoodProject } from '../src/wildwood';

const cacheFile = () => join(mkdtempSync(join(tmpdir(), 'stoliki-mcp-test-')), 'tools.json');
const rpc = (id: number | undefined, method: string, params?: unknown) => JSON.stringify({ jsonrpc: '2.0', ...id === undefined ? {} : { id }, method, ...params === undefined ? {} : { params } });
const text = (reply: { body?: unknown }) => (reply.body as { result: { content: { text: string }[] } }).result.content[0].text;

/** The table as the page keeps it: commands applied through the playground history, as App's dispatch does. */
function fakeTable(seat = 'player-1') {
  const table = {
    project: wildwoodProject(),
    history: emptyPlaygroundHistory(),
    applied: [] as AgentStep[],
    refuse: false,
    calls: [] as { tool: string; ok: boolean }[],
  };
  const local: LocalTable = {
    state: () => ({ project: table.project, history: table.history }),
    apply: async steps => {
      if (table.refuse) return false;
      for (const step of steps) {
        table.applied.push(step);
        if ('undo' in step) ({ project: table.project, history: table.history } = undoPlayground(table.project, table.history));
        else if ('command' in step) ({ project: table.project, history: table.history } = applyPlaygroundCommand(table.project, table.history, step.command, step.actor ?? seat));
      }
      return true;
    },
    seat: () => seat,
    onCall: (tool, ok) => table.calls.push({ tool, ok }),
  };
  return { table, local };
}
const pieces = (project: ReturnType<typeof wildwoodProject>, name: string) => {
  const component = project.components.find(item => item.name === name);
  return project.instances.filter(piece => piece.componentId === component?.id).length;
};

describe('the local MCP server’s answers, from the page', () => {
  it('runs each tool on the table as it is, as the player at the screen, and applies its changes', async () => {
    const { table, local } = fakeTable();
    const before = pieces(table.project, 'Amber token');
    const spawn = await answerMcp(rpc(1, 'tools/call', { name: 'spawn_pieces', arguments: { component: 'Amber token', count: 3 } }), local);
    expect(spawn.status).toBe(200);
    expect(JSON.parse(text(spawn))).toMatchObject({ addedPieces: { count: 3 } });
    expect(pieces(table.project, 'Amber token')).toBe(before + 3);
    expect(table.applied.every(step => 'command' in step && step.actor === 'player-1')).toBe(true);
    // A batch runs in order, each call seeing what the one before it did.
    const batch = await answerMcp(JSON.stringify([
      JSON.parse(rpc(2, 'tools/call', { name: 'undo', arguments: {} })),
      JSON.parse(rpc(3, 'tools/call', { name: 'get_state', arguments: {} })),
      JSON.parse(rpc(undefined, 'notifications/initialized')),
    ]), local);
    const [undo, state] = batch.body as { id: number; result: { content: { text: string }[] } }[];
    expect((batch.body as unknown[]).length).toBe(2);
    expect(undo.id).toBe(2);
    expect(JSON.parse(state.result.content[0].text).components.find((item: { name: string }) => item.name === 'Amber token').pieces).toBe(before);
    expect(table.calls.map(call => call.tool)).toEqual(['spawn_pieces', 'undo', 'get_state']);
  });

  it('reports a tool’s failure and a refused change to the AI, and answers the rest as a room does', async () => {
    const { table, local } = fakeTable();
    const missing = await answerMcp(rpc(1, 'tools/call', { name: 'spawn_pieces', arguments: { component: 'Nope' } }), local);
    expect(missing.body).toMatchObject({ result: { isError: true } });
    expect(text(missing)).toMatch(/no component Nope/);
    table.refuse = true;
    const refused = await answerMcp(rpc(2, 'tools/call', { name: 'spawn_pieces', arguments: { component: 'Amber token' } }), local);
    expect(text(refused)).toMatch(/refused one of the changes/);
    expect(table.calls).toEqual([{ tool: 'spawn_pieces', ok: false }, { tool: 'spawn_pieces', ok: false }]);
    const init = await answerMcp(rpc(3, 'initialize', { protocolVersion: '2025-06-18' }), local);
    expect(init.body).toMatchObject({ result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } });
    expect((init.body as { result: { instructions: string } }).result.instructions).toMatch(/table open in Stoliki on this computer/);
    expect(await answerMcp(rpc(undefined, 'notifications/initialized'), local)).toEqual({ status: 202 });
    expect(await answerMcp('{oops', local)).toMatchObject({ status: 400 });
    // A table that can't be read (Home is open) fails the call with the reason.
    const closed = await answerMcp(rpc(4, 'tools/call', { name: 'get_state', arguments: {} }), { ...local, state: () => Promise.reject(new Error('No table is open in Stoliki.')) });
    expect(text(closed)).toBe('No table is open in Stoliki.');
  });

  it('speaks the same MCP versions as rooms, and gives the commands to start it', () => {
    expect(RELAY_VERSIONS).toEqual(MCP_VERSIONS);
    expect(localMcpCommand(LOCAL_MCP_PORT)).toBe('node stoliki-mcp.mjs');
    expect(localMcpCommand(8000)).toBe('node stoliki-mcp.mjs --port 8000');
    expect(JSON.parse(localMcpConfig(8000, '/home/me/stoliki-mcp.mjs'))).toEqual({ mcpServers: { stoliki: { command: 'node', args: ['/home/me/stoliki-mcp.mjs', '--stdio', '--port', '8000'] } } });
  });
});

describe('the local MCP relay', () => {
  const relays: Relay[] = [];
  afterEach(() => { for (const relay of relays.splice(0)) relay.close(); });
  const relay = (timings = {}) => { const made = createRelay({ cacheFile: cacheFile(), timings: { tableWait: 30, ...timings } }); relays.push(made); return made; };

  it('answers an AI tool starting up by itself while no table is connected, and says how to connect one', async () => {
    const server = relay();
    const init = await server.mcp(rpc(1, 'initialize', { protocolVersion: '2024-11-05' }));
    expect(init.body).toMatchObject({ result: { protocolVersion: '2024-11-05', capabilities: { tools: { listChanged: true } } } });
    expect(await server.mcp(rpc(2, 'tools/list'))).toMatchObject({ body: { result: { tools: [] } } });
    expect(await server.mcp(rpc(3, 'ping'))).toMatchObject({ body: { result: {} } });
    const call = await server.mcp(rpc(4, 'tools/call', { name: 'get_state', arguments: {} }));
    expect(call.body).toMatchObject({ result: { isError: true } });
    expect(text(call)).toMatch(/No Stoliki table is connected.*Local AI.*Connect/);
    expect(await server.mcp(rpc(undefined, 'notifications/initialized'))).toEqual({ status: 202 });
    expect(await server.mcp('{oops')).toMatchObject({ status: 400 });
    expect(server.status()).toMatchObject({ name: 'stoliki-mcp', table: { connected: false } });
  });

  it('passes requests to the connected table’s poll and its answers back, and keeps the tool list for later', async () => {
    const file = cacheFile();
    const server = createRelay({ cacheFile: file, timings: { tableWait: 30 } });
    relays.push(server);
    const heard: boolean[] = [];
    server.onTable(connected => heard.push(connected));
    // A new table hears at once that it's connected.
    expect(await server.poll({ tab: 'a', name: 'Wildwood', replies: [] })).toEqual({ requests: [] });
    expect(server.status().table).toEqual({ connected: true, name: 'Wildwood' });
    const asked = server.mcp(rpc(1, 'tools/list'));
    const poll = await server.poll({ tab: 'a', name: 'Wildwood' });
    expect('requests' in poll && poll.requests.map(item => JSON.parse(item.body).method)).toEqual(['tools/list']);
    const id = 'requests' in poll ? poll.requests[0].id : '';
    const next = server.poll({ tab: 'a', name: 'Wildwood', replies: [{ id, status: 200, body: { jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'get_state' }] } } }] });
    expect(await asked).toEqual({ status: 200, body: { jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'get_state' }] } } });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual([{ name: 'get_state' }]);
    // The table's own initialize answer gets listChanged, so stdio clients hear when a table comes and goes.
    const init = server.mcp(rpc(2, 'initialize', {}));
    const waiting = await next;
    const initId = 'requests' in waiting ? waiting.requests[0].id : '';
    void server.poll({ tab: 'a', replies: [{ id: initId, status: 200, body: { jsonrpc: '2.0', id: 2, result: { capabilities: { tools: {} } } } }] });
    expect((await init).body).toMatchObject({ result: { capabilities: { tools: { listChanged: true } } } });
    // Leaving disconnects it, and the next relay remembers the tools.
    expect(await server.poll({ tab: 'a', leave: true })).toEqual({ left: true });
    expect(server.connected()).toBe(false);
    expect(heard).toEqual([true, false]);
    const later = createRelay({ cacheFile: file, timings: { tableWait: 10 } });
    relays.push(later);
    expect(await later.mcp(rpc(3, 'tools/list'))).toMatchObject({ body: { result: { tools: [{ name: 'get_state' }] } } });
  });

  it('lets another tab take over, and forgets a table that stops polling', async () => {
    const server = relay({ closedGone: 20, tableGone: 40, pollWait: 5000 });
    await server.poll({ tab: 'a', name: 'One' });
    const waitingA = server.poll({ tab: 'a', name: 'One' });
    await server.poll({ tab: 'b', name: 'Two' });
    expect(await waitingA).toEqual({ replaced: true });
    expect(server.status().table).toEqual({ connected: true, name: 'Two' });
    // b's poll is closed by its page (the tab went away) and it doesn't come back.
    let close = () => {};
    void server.poll({ tab: 'b', name: 'Two' }, closed => { close = closed; });
    close();
    await new Promise(resolve => setTimeout(resolve, 1300));
    expect(server.connected()).toBe(false);
  });

  it('fails a request the table doesn’t answer in time', async () => {
    const server = relay({ answerWait: 30, pollWait: 5000 });
    await server.poll({ tab: 'a' });
    const reply = await server.mcp(rpc(1, 'tools/call', { name: 'get_state', arguments: {} }));
    expect(reply.body).toMatchObject({ jsonrpc: '2.0', id: 1, error: { message: expect.stringMatching(/didn't answer in time/) } });
  });

  it('only lets Stoliki’s own pages and this computer use it', () => {
    expect(APP_ORIGINS).toContain('https://xemar5.github.io');
    for (const origin of ['https://xemar5.github.io', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://[::1]:8080', 'http://stoliki.localhost:5173']) expect(allowedOrigin(origin)).toBe(true);
    for (const origin of ['https://example.org', 'http://127.0.0.1.evil.example', 'https://xemar5.github.io.evil.example', 'null']) expect(allowedOrigin(origin)).toBe(false);
    expect(allowedOrigin('https://example.org', ['https://example.org'])).toBe(true);
  });
});

describe('the local MCP server over HTTP, with the page connected', () => {
  let server: Server | undefined;
  let relay: Relay | undefined;
  let stop: (() => void) | undefined;
  afterEach(async () => {
    stop?.();
    relay?.close();
    server?.closeAllConnections();
    await new Promise(resolve => server ? server.close(resolve) : resolve(undefined));
    server = undefined; relay = undefined; stop = undefined;
  });
  const start = async () => {
    relay = createRelay({ cacheFile: cacheFile(), timings: { tableWait: 2000 } });
    server = createRelayServer(relay);
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    return typeof address === 'object' && address ? address.port : 0;
  };
  /** A request with the headers browsers and AI tools send (fetch can't set Host). */
  const send = (port: number, method: string, path: string, { body, headers = {} }: { body?: string; headers?: Record<string, string> } = {}) =>
    new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }>((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { ...body ? { 'content-type': 'application/json' } : {}, ...headers } }, res => {
        let data = '';
        res.on('data', chunk => { data += chunk; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }));
      });
      req.on('error', reject);
      req.end(body);
    });

  it('serves MCP to AI tools and runs it on the page’s table', async () => {
    const port = await start();
    const { table, local } = fakeTable();
    const states: LocalMcpState[] = [];
    stop = linkLocalMcp({ port, name: () => 'Wildwood', answer: raw => answerMcp(raw, local), onState: state => states.push(state), retry: 50 });
    const before = pieces(table.project, 'Amber token');
    const spawn = await send(port, 'POST', '/mcp', { body: rpc(1, 'tools/call', { name: 'spawn_pieces', arguments: { component: 'Amber token', count: 2 } }) });
    expect(spawn.status).toBe(200);
    expect(JSON.parse(spawn.body)).toMatchObject({ id: 1, result: { isError: false } });
    expect(pieces(table.project, 'Amber token')).toBe(before + 2);
    expect(states).toEqual(['searching', 'connected']);
    expect(JSON.parse((await send(port, 'GET', '/')).body)).toMatchObject({ table: { connected: true, name: 'Wildwood' } });
    // Disconnecting says goodbye, so the next call is told to connect a table.
    stop();
    stop = undefined;
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(relay!.connected()).toBe(false);
  });

  it('turns away other sites and addresses that only claim to be this computer, and answers the browser’s preflight', async () => {
    const port = await start();
    const foreign = await send(port, 'POST', '/mcp', { body: rpc(1, 'ping'), headers: { origin: 'https://example.org' } });
    expect(foreign.status).toBe(403);
    expect(foreign.body).toMatch(/--origin https:\/\/example.org/);
    expect((await send(port, 'POST', '/mcp', { body: rpc(1, 'ping'), headers: { host: 'rebound.example:7357' } })).status).toBe(403);
    const app = await send(port, 'POST', '/mcp', { body: rpc(1, 'ping'), headers: { origin: 'https://xemar5.github.io' } });
    expect(app.status).toBe(200);
    expect(app.headers['access-control-allow-origin']).toBe('https://xemar5.github.io');
    const preflight = await send(port, 'OPTIONS', '/mcp', { headers: { origin: 'https://xemar5.github.io', 'access-control-request-method': 'POST', 'access-control-request-private-network': 'true' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-private-network']).toBe('true');
    expect(preflight.headers['access-control-allow-headers']).toMatch(/mcp-protocol-version/);
    expect((await send(port, 'GET', '/mcp')).status).toBe(405);
    expect((await send(port, 'GET', '/elsewhere')).status).toBe(404);
  });
});

describe('the page’s link to the local MCP server', () => {
  /** A server in memory, as fetch sees it: each poll gets the next answer queued (or fails while "stopped"). */
  function fakeServer() {
    const posts: Record<string, unknown>[] = [];
    const answers: unknown[] = [];
    let waiting: ((value: unknown) => void) | undefined;
    const fetcher = async (_input: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      posts.push(body);
      if (body.leave) return new Response('{"left":true}');
      const answer = answers.shift() ?? await new Promise(resolve => {
        waiting = resolve;
        init.signal?.addEventListener('abort', () => resolve(new DOMException('aborted', 'AbortError')));
      });
      if (answer instanceof Error || answer instanceof DOMException) throw answer;
      return new Response(JSON.stringify(answer));
    };
    return { posts, fetcher, queue: (answer: unknown) => { if (waiting) { const resolve = waiting; waiting = undefined; resolve(answer); } else answers.push(answer); } };
  }
  const tick = () => new Promise(resolve => setTimeout(resolve, 5));

  it('keeps looking while the server isn’t running, answers its requests in the next poll, and says goodbye', async () => {
    const server = fakeServer();
    const states: LocalMcpState[] = [];
    server.queue(new TypeError('Failed to fetch'));
    server.queue({ requests: [] });
    server.queue({ requests: [{ id: 'r1', body: rpc(7, 'ping') }] });
    const stop = linkLocalMcp({ port: 7357, name: () => 'Wildwood', tab: 'tab-1', retry: 10, fetcher: server.fetcher,
      answer: async raw => ({ status: 200, body: { jsonrpc: '2.0', id: JSON.parse(raw).id, result: {} } }), onState: state => states.push(state) });
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(states).toEqual(['searching', 'connected']);
    expect(server.posts.slice(0, 4)).toEqual([
      { tab: 'tab-1', name: 'Wildwood', replies: [] }, { tab: 'tab-1', name: 'Wildwood', replies: [] }, { tab: 'tab-1', name: 'Wildwood', replies: [] },
      { tab: 'tab-1', name: 'Wildwood', replies: [{ id: 'r1', status: 200, body: { jsonrpc: '2.0', id: 7, result: {} } }] },
    ]);
    stop();
    await tick();
    expect(server.posts.at(-1)).toMatchObject({ tab: 'tab-1', leave: true });
  });

  it('stops when another tab takes the server over', async () => {
    const server = fakeServer();
    const states: LocalMcpState[] = [];
    server.queue({ requests: [] });
    server.queue({ replaced: true });
    linkLocalMcp({ port: 7357, name: () => '', tab: 'tab-1', retry: 10, fetcher: server.fetcher, answer: async () => ({ status: 202 }), onState: state => states.push(state) });
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(states).toEqual(['searching', 'connected', 'replaced']);
    expect(server.posts).toHaveLength(2);
  });
});
