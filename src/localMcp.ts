/**
 * The local MCP server for tables that aren't hosted: a web page can't take connections, so `public/stoliki-mcp.mjs`
 * (a small Node.js server, run on the player's computer) takes them from AI tools and passes each request on to the
 * page, which keeps polling it (`linkLocalMcp`). The page answers with the same tools a hosted room's AI access offers
 * (src/agent.ts), run as the player at the screen, as the copy-paste bridge does: `answerMcp` runs each tool call on the
 * table as it is and applies its changes through the usual commands, so undo, saves and everything else work as for
 * the player's own actions. Nothing leaves this computer.
 */
import { AgentError, LOCAL_AGENT_GUIDE, mcpReply, runAgentTool, type AgentState, type AgentStep, type HttpReply } from './agent';
import { uid } from './domain';

export const LOCAL_MCP_PORT = 7357;
/** The local server's address (127.0.0.1: browsers let pages on any site reach it, and nothing else can). */
export const localMcpAddress = (port: number) => `http://127.0.0.1:${port}`;
/** The file the app serves for download, and its command. */
export const LOCAL_MCP_FILE = 'stoliki-mcp.mjs';
export const localMcpCommand = (port: number) => `node ${LOCAL_MCP_FILE}${port === LOCAL_MCP_PORT ? '' : ` --port ${port}`}`;
/** The configuration AI tools that start MCP servers themselves take (Claude Desktop, Claude Code, Cursor, LM Studio…). */
export const localMcpConfig = (port: number, path = `/path/to/${LOCAL_MCP_FILE}`) => JSON.stringify({ mcpServers: { stoliki: {
  command: 'node', args: [path, '--stdio', ...port === LOCAL_MCP_PORT ? [] : ['--port', String(port)]] } } }, null, 2);

/** What the page's table gives the tools: the table as it is now, and a way to apply what a tool did. */
export interface LocalTable {
  /** The open table and its undo history, after any change already applied has landed. */
  state(): AgentState | Promise<AgentState>;
  /** Applies a tool's changes in order; false when one was refused (the table says why). */
  apply(steps: AgentStep[]): Promise<boolean>;
  /** The seat played at the screen ('' for none): tools act as that player. */
  seat(): string;
  /** Hears each tool that ran, for the window's activity line. */
  onCall?(tool: string, ok: boolean): void;
}

type Outcome = { result: unknown } | { error: unknown };
const toolCall = (item: unknown): { name: string; input: unknown } | undefined => {
  const request = item as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: { name?: unknown; arguments?: unknown } } | null;
  return request && typeof request === 'object' && request.jsonrpc === '2.0' && request.method === 'tools/call' && request.id !== undefined && typeof request.params?.name === 'string'
    ? { name: request.params.name, input: request.params.arguments ?? {} } : undefined;
};

/** Runs one tool on the table as it is, and applies its changes. */
async function runTool(name: string, input: unknown, table: LocalTable): Promise<Outcome> {
  const steps: AgentStep[] = [];
  try {
    const state = await table.state();
    const outcome = runAgentTool(name, input, state, {
      id: prefix => uid(prefix), seed: () => Math.floor(Math.random() * 0x7fffffff), as: table.seat(), record: step => steps.push(step),
    });
    if (steps.length && !await table.apply(steps)) throw new AgentError('Stoliki refused one of the changes (the table says why); the ones before it stay.');
    table.onCall?.(name, true);
    return { result: outcome.result };
  } catch (error) {
    table.onCall?.(name, false);
    return { error };
  }
}

/**
 * Answers an MCP request (or a batch) for the local server: tool calls run one after another on the table (each sees
 * what the ones before it did), and everything else is answered as a room's route answers it.
 */
export async function answerMcp(raw: string, table: LocalTable): Promise<HttpReply> {
  let message: unknown;
  try { message = JSON.parse(raw); } catch { return mcpReply(raw, () => undefined, LOCAL_AGENT_GUIDE); }
  const items = Array.isArray(message) ? message : [message];
  const bodies: unknown[] = [];
  for (const item of items) {
    const call = toolCall(item);
    const outcome = call ? await runTool(call.name, call.input, table) : undefined;
    const reply = mcpReply(JSON.stringify(item), () => {
      if (!outcome) throw new AgentError('That tool call couldn’t be read.');
      if ('error' in outcome) throw outcome.error;
      return outcome.result;
    }, LOCAL_AGENT_GUIDE);
    if (reply.body !== undefined) bodies.push(reply.body);
  }
  if (!Array.isArray(message)) return bodies.length ? { status: 200, body: bodies[0] } : { status: 202 };
  return bodies.length ? { status: 200, body: bodies } : { status: 202 };
}

export type LocalMcpState = 'searching' | 'connected' | 'replaced' | 'off';
type Poll = { requests?: { id: string; body: string }[]; replaced?: boolean; error?: string };

/**
 * Keeps the page connected to the local server: each poll hands in the answers to the last requests and waits for the
 * next ones. While the server isn't running (or stops) it tries again every `retry` ms; another tab connecting takes
 * over (`replaced`), which ends the link. Returns a function that disconnects.
 */
export function linkLocalMcp({ port, name, answer, onState, fetcher = (input, init) => fetch(input, init), retry = 2000, tab = uid('tab') }: {
  port: number;
  /** The table's name, which the server shows. */
  name: () => string;
  answer: (raw: string) => Promise<HttpReply>;
  onState: (state: LocalMcpState) => void;
  fetcher?: (input: string, init: RequestInit) => Promise<Response>;
  retry?: number;
  tab?: string;
}): () => void {
  const address = `${localMcpAddress(port)}/table`;
  let stopped = false;
  let controller: AbortController | undefined;
  let replies: { id: string; status: number; body?: unknown }[] = [];
  let wake: (() => void) | undefined;
  const pause = () => new Promise<void>(resolve => { const timer = setTimeout(resolve, retry); wake = () => { clearTimeout(timer); resolve(); }; });
  // Sent as text, which browsers send without asking the server first (no CORS preflight); the server reads it as JSON.
  const post = (body: object, signal?: AbortSignal) => fetcher(address, { method: 'POST', body: JSON.stringify(body), signal, credentials: 'omit', cache: 'no-store' });
  void (async () => {
    let state: LocalMcpState | undefined;
    const set = (next: LocalMcpState) => { if (next !== state && !stopped) { state = next; onState(next); } };
    set('searching');
    while (!stopped) {
      let poll: Poll;
      try {
        controller = new AbortController();
        const response = await post({ tab, name: name(), replies }, controller.signal);
        if (!response.ok) throw new Error(String(response.status));
        poll = await response.json() as Poll;
      } catch {
        if (stopped) return;
        set('searching');
        await pause();
        continue;
      }
      replies = [];
      if (poll.replaced) { set('replaced'); stopped = true; return; }
      set('connected');
      for (const request of poll.requests ?? []) {
        let reply: HttpReply;
        try { reply = await answer(request.body); }
        catch (error) { reply = { status: 200, body: { jsonrpc: '2.0', id: null, error: { code: -32603, message: error instanceof Error ? error.message : String(error) } } }; }
        replies.push({ id: request.id, status: reply.status, body: reply.body });
      }
    }
  })();
  return () => {
    if (stopped) return;
    stopped = true;
    controller?.abort();
    wake?.();
    void post({ tab, leave: true, replies }).catch(() => undefined);
  };
}
