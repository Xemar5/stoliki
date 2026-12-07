// Stoliki's local MCP server: lets AI tools on this computer build and change a table open in Stoliki that isn't hosted
// online. A web page can't take connections, so this small server (Node.js 18 or later, nothing to install) stands
// between them: AI tools connect to it (MCP over HTTP at http://127.0.0.1:7357/mcp, or over stdio with --stdio), and
// the Stoliki page connects to it too (Build with any AI → Local AI → Connect) and runs each request with the same tools
// a hosted room's AI access offers, as the player at the screen. The table and everything on it stay in the browser.
//
//   node stoliki-mcp.mjs                  serve http://127.0.0.1:7357/mcp
//   node stoliki-mcp.mjs --port 8000      on another port (set the same port in Stoliki)
//   node stoliki-mcp.mjs --stdio          for AI tools that start MCP servers themselves (it serves the page too, or
//                                         passes requests on to a server already running on the port)
//   node stoliki-mcp.mjs --origin https://example.org   also let Stoliki served from that site connect
//
// Only this computer can reach it (it listens on 127.0.0.1), and web pages other than Stoliki's can't use it: requests
// from browsers must come from Stoliki's site or from this computer, and must name this computer as the host.
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '1.0.0';
export const DEFAULT_PORT = 7357;
/** Where Stoliki itself is served; pages on this computer (localhost) may always connect. */
export const APP_ORIGINS = ['https://xemar5.github.io'];
/** MCP versions it speaks, newest first (as src/agent.ts's MCP_VERSIONS). */
export const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const REQUEST_LIMIT = 16 * 1024 * 1024;
const NO_TABLE = 'No Stoliki table is connected. Open the table in Stoliki (it must not be hosted online), choose Actions → Scripting → Build with any AI → Local AI, and press Connect; then try again.';
const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;
const LOOPBACK_ORIGIN = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]|[\w-]+\.localhost)(?::\d+)?$/i;

/** Whether a browser page at this origin may use the server. */
export const allowedOrigin = (origin, extra = []) => LOOPBACK_ORIGIN.test(origin) || APP_ORIGINS.includes(origin) || extra.includes(origin);

/**
 * The relay between AI tools and the table: `mcp` answers an MCP request (JSON-RPC text) by passing it to the connected
 * table, and `table` takes the page's long poll (its answers in, the next requests out). Without a table it answers
 * what it can itself (initialize, ping, the tool list the last table gave) and says how to connect one.
 */
export function createRelay({ timings = {}, cacheFile = join(tmpdir(), 'stoliki-mcp-tools.json'), log = () => {} } = {}) {
  const t = { pollWait: 20_000, tableGone: 45_000, closedGone: 5_000, answerWait: 120_000, tableWait: 8_000, ...timings };
  /** The connected page: its tab id, the table's name, when it last polled, and its waiting poll. */
  let table = null;
  const queue = [];
  const waiting = new Map();
  const tableWaiters = new Set();
  const listeners = new Set();
  let tools = readCache(cacheFile);

  const connected = () => !!table && (!!table.poll || Date.now() - table.seen < table.gone);
  const status = () => ({ name: 'stoliki-mcp', version: VERSION, table: connected() ? { connected: true, name: table.name } : { connected: false } });
  const tell = () => { for (const listener of listeners) listener(connected()); };
  const flush = () => {
    if (!table?.poll || !queue.length) return;
    const poll = table.poll;
    table.poll = null;
    poll({ requests: queue.splice(0) });
  };
  // A table that stopped polling is gone: its unanswered requests fail rather than wait.
  const sweep = setInterval(() => {
    if (connected() || !table) return;
    log(`Table disconnected${table.name ? `: ${table.name}` : ''}.`);
    table = null;
    for (const [id, entry] of waiting) { waiting.delete(id); entry.resolve(undefined); }
    tell();
  }, 1000);
  sweep.unref?.();

  /** The page's poll: takes its answers, then hands it the next requests (or none after a while). */
  function poll(input, onClose) {
    const tab = typeof input?.tab === 'string' ? input.tab : '';
    for (const reply of Array.isArray(input?.replies) ? input.replies : []) {
      const entry = waiting.get(reply?.id);
      if (!entry) continue;
      waiting.delete(reply.id);
      entry.resolve({ status: Number(reply.status) || 200, body: reply.body });
    }
    if (input?.leave) {
      if (table?.tab === tab) { table.poll?.({ requests: [] }); table = null; log('Table disconnected.'); tell(); }
      return Promise.resolve({ left: true });
    }
    if (!tab) return Promise.resolve({ error: 'Send the tab\'s id.' });
    const fresh = !connected() || table.tab !== tab;
    if (table && table.tab !== tab) { table.poll?.({ replaced: true }); log(`Another Stoliki tab took over: ${input.name || 'a table'}.`); }
    if (!table || table.tab !== tab) table = { tab, name: '', seen: 0, gone: t.tableGone, poll: null };
    table.name = typeof input.name === 'string' ? input.name.slice(0, 200) : '';
    table.seen = Date.now();
    table.gone = t.tableGone;
    table.poll?.({ requests: [] });
    if (fresh) {
      log(`Table connected: ${table.name || 'untitled'}.`);
      for (const resolve of tableWaiters) resolve();
      tableWaiters.clear();
      tell();
      // A new table hears at once that it's connected (with anything already waiting), then polls again.
      return Promise.resolve({ requests: queue.splice(0) });
    }
    const current = table;
    return new Promise(resolve => {
      const timer = setTimeout(() => { if (current.poll === done) { current.poll = null; current.seen = Date.now(); } resolve({ requests: [] }); }, t.pollWait);
      const done = answer => { clearTimeout(timer); current.seen = Date.now(); resolve(answer); };
      current.poll = done;
      onClose?.(() => {
        if (current.poll !== done) return;
        clearTimeout(timer);
        current.poll = null;
        // The page went away (or will poll again at once): it's gone unless it's back within moments.
        current.seen = Date.now();
        current.gone = t.closedGone;
      });
      flush();
    });
  }

  const waitForTable = wait => connected() ? Promise.resolve() : new Promise(resolve => {
    const timer = setTimeout(() => { tableWaiters.delete(done); resolve(); }, wait);
    const done = () => { clearTimeout(timer); resolve(); };
    tableWaiters.add(done);
  });

  /** Passes a request to the table and waits for its answer (undefined without a table). */
  async function forward(raw) {
    if (!connected()) await waitForTable(t.tableWait);
    if (!connected()) return undefined;
    const id = randomUUID();
    return new Promise(resolve => {
      const timer = setTimeout(() => { if (waiting.delete(id)) resolve({ status: 200, body: failure(raw, 'The table didn\'t answer in time: is Stoliki still open?') }); }, t.answerWait);
      waiting.set(id, { resolve: reply => { clearTimeout(timer); resolve(reply); } });
      queue.push({ id, body: raw });
      flush();
    });
  }

  /** Answers one MCP request (or a batch). */
  async function mcp(raw) {
    let message;
    try { message = JSON.parse(raw); } catch { return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: send a JSON-RPC message.' } } }; }
    const items = Array.isArray(message) ? message : [message];
    // Without a table, what it can answer itself is answered at once (an AI tool starting up needn't wait).
    const reply = !connected() && items.every(item => item?.id === undefined || ['initialize', 'ping', 'tools/list'].includes(item?.method)) && (tools || items.every(item => item?.method !== 'tools/list'))
      ? undefined : await forward(raw);
    if (!reply) return local(message);
    for (const answer of Array.isArray(reply.body) ? reply.body : [reply.body]) {
      const asked = items.find(item => item?.id !== undefined && item?.id === answer?.id);
      if (asked?.method === 'tools/list' && Array.isArray(answer?.result?.tools)) { tools = answer.result.tools; writeCache(cacheFile, tools); }
      // The relay tells stdio clients when a table connects, so the tool list can change.
      if (asked?.method === 'initialize' && answer?.result?.capabilities?.tools) answer.result.capabilities.tools.listChanged = true;
    }
    return reply;
  }

  function local(message) {
    const one = item => {
      if (!item || typeof item !== 'object' || item.jsonrpc !== '2.0' || typeof item.method !== 'string') return { jsonrpc: '2.0', id: item?.id ?? null, error: { code: -32600, message: 'Invalid request.' } };
      if (item.id === undefined) return undefined;
      const ok = result => ({ jsonrpc: '2.0', id: item.id, result });
      if (item.method === 'initialize') {
        const asked = String(item.params?.protocolVersion ?? '');
        return ok({ protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[0], capabilities: { tools: { listChanged: true } },
          serverInfo: { name: 'stoliki', title: 'Stoliki (local)', version: VERSION }, instructions: `Stoliki is a board game workshop; these tools build and change the table open in Stoliki on this computer. ${NO_TABLE}` });
      }
      if (item.method === 'ping') return ok({});
      if (item.method === 'tools/list') return ok({ tools: tools ?? [] });
      if (item.method === 'tools/call') return ok({ content: [{ type: 'text', text: NO_TABLE }], isError: true });
      if (item.method === 'resources/list') return ok({ resources: [] });
      if (item.method === 'prompts/list') return ok({ prompts: [] });
      return { jsonrpc: '2.0', id: item.id, error: { code: -32601, message: `Method not found: ${item.method}.` } };
    };
    if (Array.isArray(message)) {
      const replies = message.map(one).filter(reply => reply !== undefined);
      return replies.length ? { status: 200, body: replies } : { status: 202 };
    }
    const reply = one(message);
    return reply === undefined ? { status: 202 } : { status: 200, body: reply };
  }

  return {
    mcp, poll, status, connected,
    /** Hears when a table connects or goes. */
    onTable: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    close: () => { clearInterval(sweep); table?.poll?.({ requests: [] }); for (const [, entry] of waiting) entry.resolve(undefined); waiting.clear(); },
  };
}

/** A JSON-RPC error answering each request in `raw`. */
function failure(raw, text) {
  let message;
  try { message = JSON.parse(raw); } catch { return { jsonrpc: '2.0', id: null, error: { code: -32603, message: text } }; }
  const one = item => ({ jsonrpc: '2.0', id: item?.id ?? null, error: { code: -32603, message: text } });
  return Array.isArray(message) ? message.filter(item => item?.id !== undefined).map(one) : one(message);
}
function readCache(file) {
  try { const tools = JSON.parse(readFileSync(file, 'utf8')); return Array.isArray(tools) ? tools : undefined; } catch { return undefined; }
}
function writeCache(file, tools) {
  try { writeFileSync(file, JSON.stringify(tools)); } catch { /* it's only for answering before a table connects */ }
}

/** The HTTP server: /mcp for AI tools, /table for the Stoliki page, / for its status. */
export function createRelayServer(relay, { origins = [] } = {}) {
  return createServer((req, res) => {
    const origin = req.headers.origin;
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { ...cors, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const cors = origin ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
    // Pages from other sites, and addresses that only look like this computer (DNS rebinding), are turned away.
    if (!LOOPBACK_HOST.test(req.headers.host ?? '')) { send(403, { error: 'Use this server through 127.0.0.1 or localhost.' }); return; }
    if (origin && !allowedOrigin(origin, origins)) { send(403, { error: `Pages from ${origin} can't use this server. Start it with --origin ${origin} to let them.` }); return; }
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (req.method === 'OPTIONS') {
      send(204, undefined, { 'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS', 'access-control-allow-private-network': 'true', 'access-control-max-age': '600',
        'access-control-allow-headers': 'content-type, authorization, accept, mcp-session-id, mcp-protocol-version, last-event-id' });
      return;
    }
    const body = () => new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', chunk => { size += chunk.length; if (size > REQUEST_LIMIT) { reject(new Error('too large')); req.destroy(); } else chunks.push(chunk); });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
    if (path === '/' && req.method === 'GET') { send(200, relay.status()); return; }
    if (path === '/table' && req.method === 'POST') {
      body().then(text => {
        let input;
        try { input = JSON.parse(text); } catch { send(400, { error: 'Send JSON.' }); return; }
        return relay.poll(input, closed => res.on('close', () => { if (!res.writableFinished) closed(); })).then(answer => { if (!res.writableEnded) send(200, answer); });
      }).catch(() => send(413, { error: 'That request is too large.' }));
      return;
    }
    if (path === '/mcp') {
      if (req.method === 'POST') {
        body().then(text => relay.mcp(text)).then(({ status, body: reply }) => send(status, reply), () => send(413, { error: 'That request is too large.' }));
        return;
      }
      if (req.method === 'DELETE') { send(200, {}); return; }
      send(405, { error: 'Send MCP JSON-RPC messages with POST (this server has no event stream).' }, { allow: 'POST' });
      return;
    }
    send(404, { error: 'Not found. AI tools connect to /mcp.' });
  });
}

function options(argv) {
  const read = { port: DEFAULT_PORT, stdio: false, origins: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--stdio') read.stdio = true;
    else if (arg === '--port') read.port = Number(argv[++i]);
    else if (arg.startsWith('--port=')) read.port = Number(arg.slice(7));
    else if (arg === '--origin') read.origins.push(String(argv[++i]).replace(/\/+$/, ''));
    else if (arg.startsWith('--origin=')) read.origins.push(arg.slice(9).replace(/\/+$/, ''));
    else if (arg === '--help' || arg === '-h') read.help = true;
    else throw new Error(`Unknown option ${arg}. Try --help.`);
  }
  if (!Number.isInteger(read.port) || read.port < 1 || read.port > 65535) throw new Error('--port takes a port number.');
  return read;
}

/** Serves stdio: one JSON-RPC message per line in and out (logs go to stderr). */
function serveStdio(answer, { onTable } = {}) {
  let initialized = false;
  let pending = 0;
  let closed = false;
  const write = message => process.stdout.write(`${JSON.stringify(message)}\n`);
  const lines = createInterface({ input: process.stdin });
  lines.on('line', line => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error.' } }); return; }
    if (message?.method === 'notifications/initialized') initialized = true;
    pending++;
    void answer(line).then(({ body }) => { if (body !== undefined) write(body); }).finally(() => { pending--; if (closed && !pending) process.exit(0); });
  });
  // When the AI tool closes its end, the answers still on their way go out first.
  lines.on('close', () => { closed = true; if (!pending) process.exit(0); });
  onTable?.(() => { if (initialized) write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }); });
}

async function main() {
  const read = options(process.argv.slice(2));
  const say = read.stdio ? text => process.stderr.write(`${text}\n`) : text => console.log(text);
  if (read.help) { say(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 16).map(line => line.replace(/^\/\/ ?/, '')).join('\n')); return; }
  const relay = createRelay({ log: say });
  const server = createRelayServer(relay, read);
  const address = `http://127.0.0.1:${read.port}`;
  const listening = await new Promise(resolve => {
    server.once('error', error => resolve(error));
    server.listen(read.port, '127.0.0.1', () => resolve(true));
  });
  if (listening !== true) {
    if (!read.stdio || listening.code !== 'EADDRINUSE') throw listening.code === 'EADDRINUSE' ? new Error(`Port ${read.port} is in use (another Stoliki MCP server?). Choose another with --port, and the same port in Stoliki.`) : listening;
    // A server already runs on the port: pass this AI tool's requests on to it, and say when its table connects or goes.
    say(`Passing requests on to the Stoliki MCP server at ${address}.`);
    const answer = async raw => {
      try {
        const response = await fetch(`${address}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
        return { status: response.status, body: response.status === 202 ? undefined : await response.json() };
      } catch { return { status: 200, body: failure(raw, `The Stoliki MCP server at ${address} stopped.`) }; }
    };
    let last;
    const listeners = new Set();
    setInterval(() => void fetch(`${address}/`).then(response => response.json()).then(state => {
      const now = !!state?.table?.connected;
      if (last !== undefined && now !== last) for (const listener of listeners) listener(now);
      last = now;
    }, () => undefined), 3000).unref();
    serveStdio(answer, { onTable: listener => listeners.add(listener) });
    return;
  }
  say(`Stoliki MCP server at ${address}/mcp (MCP over HTTP${read.stdio ? ', and over stdio' : ''}).`);
  say('Open the table in Stoliki, choose Actions → Scripting → Build with any AI → Local AI and press Connect. Stop with Ctrl+C.');
  if (read.stdio) serveStdio(raw => relay.mcp(raw), { onTable: listener => relay.onTable(listener) });
}

const invoked = (() => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (invoked) main().catch(error => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exit(1); });
