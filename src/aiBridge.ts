// The copy-paste bridge to any AI chat (Gemini, ChatGPT, Claude, …), for when an AI can't connect to the room itself:
// the app writes a prompt (how Tablecraft works, the tools, the table as it is, what the player wants), the AI replies
// with tool calls in a JSON block, and the app runs them with the same tools AI connectors use (src/agent.ts), as the
// player, then writes the results to paste back. Nothing leaves the browser but what the player copies.
import { AGENT_TOOLS, AgentError, PROJECT_GUIDE, runAgentTool, type AgentContext, type AgentState, type AgentStep } from './agent';
import type { Project } from './domain';
import { emptyPlaygroundHistory } from './playgroundHistory';
import { scriptingGuide } from './scriptingGuide';
import { templateBundle } from './templates';

export interface BridgeCall { tool: string; input: Record<string, unknown> }
export interface BridgeRun { results: { tool: string; result: unknown }[]; steps: AgentStep[]; state: AgentState }
/** One of the calls failed (by its place in the reply); none of them were applied. */
export class BridgeFailure extends Error {
  constructor(readonly index: number, readonly tool: string, message: string) { super(message); }
}

const REPLY_EXAMPLE = `\`\`\`json
{"calls": [
  {"tool": "add_component", "input": {"template": "card", "name": "Spell", "fields": {"csv": "name,cost\\nFire,2\\nIce,3"}}},
  {"tool": "spawn_pieces", "input": {"component": "Spell", "everyVariant": true, "stack": true}}
]}
\`\`\``;

/** The prompt to paste into an AI chat: how to reply, how Tablecraft works, the tools, the table now and the request. */
export function bridgePrompt({ project, request, guide }: { project: Project; request: string; guide: boolean }): string {
  const context: AgentContext = { id: prefix => `${prefix}-preview`, seed: () => 1 };
  const state = { project, history: emptyPlaygroundHistory() };
  const summary = runAgentTool('get_state', {}, state, context).result;
  const commands = (runAgentTool('get_schema', { what: 'command' }, undefined, context).result as { types: { type: string; required: string[]; optional: string[] }[] }).types;
  const tools = AGENT_TOOLS.filter(tool => tool.name !== 'get_guide');
  return [
    'I’m making a board game in Tablecraft, a board game workshop, and I’d like your help. You can’t reach my table directly, so we work by copy and paste: you reply with tool calls, I run them in Tablecraft and paste the results back to you.',
    '',
    '## How to reply',
    'Say briefly what you’ll do, then give ONE fenced JSON block of calls, like this:',
    REPLY_EXAMPLE,
    '- A program reads the block, so keep it strict JSON: balanced brackets (count them in long calls), double quotes, no comments and no trailing commas.',
    '- The calls run in order, all or none: if one fails, nothing changes and I paste you the error to fix.',
    '- They run as me, with my seat and permissions.',
    '- To look at something (a component’s full design, the pieces, scripts, a command’s exact fields), call get_state or get_schema: I paste the results back and you continue.',
    '- New components get their ids when the calls run: refer to them by name where a tool takes one (spawn_pieces does), or read them with get_state in the next round.',
    '',
    '## About Tablecraft',
    PROJECT_GUIDE,
    '',
    '## Tools',
    ...tools.map(tool => `- ${tool.name}: ${tool.description}\n  input: ${JSON.stringify(tool.inputSchema)}`),
    '',
    '## Command types (for apply_commands; get_schema with what "command" and a type gives its exact fields)',
    ...commands.map(command => `- ${command.type}: ${[...command.required, ...command.optional.map(field => `${field}?`)].join(', ') || '(no fields)'}`),
    '',
    '## An example component (the card template), to show the design format',
    JSON.stringify(templateBundle('card').root),
    '',
    '## My table now',
    JSON.stringify(summary),
    ...guide ? ['', '## Scripting guide (for Lua scripts)', scriptingGuide()] : [],
    '',
    '## What I want',
    request.trim() || 'I’ll tell you in my next message. Reply that you’re ready.',
  ].join('\n');
}

/**
 * Mends the bracket slips AIs make writing long JSON: a closing bracket that closes nothing open (dropped), brackets left
 * open at the end (closed), and commas before a closing bracket (dropped). Text inside strings is left alone. Says what it
 * changed, by line and column, so the player and the AI can see it.
 */
export function repairJson(text: string): { text: string; fixes: string[] } {
  const open: string[] = [];
  const out: string[] = [];
  const fixes: string[] = [];
  let inString = false, escaped = false, line = 1, column = 0;
  for (const char of text) {
    if (char === '\n') { line++; column = 0; } else column++;
    if (inString) {
      out.push(char);
      if (escaped) escaped = false; else if (char === '\\') escaped = true; else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{' || char === '[') open.push(char === '{' ? '}' : ']');
    else if (char === '}' || char === ']') {
      if (open.at(-1) !== char) { fixes.push(`removed a stray ${char} at line ${line}, column ${column}`); continue; }
      open.pop();
      // A comma right before a closing bracket.
      let at = out.length - 1;
      while (at >= 0 && /\s/.test(out[at])) at--;
      if (out[at] === ',') { out.splice(at, 1); fixes.push(`removed a comma before the ${char} at line ${line}, column ${column}`); }
    }
    out.push(char);
  }
  if (!inString && open.length) {
    fixes.push(`added the missing ${open.slice().reverse().join('')} at the end`);
    out.push(...open.reverse());
  }
  return { text: out.join(''), fixes };
}

/** The calls in an AI's reply, and how its JSON was mended to read them (empty when it needed nothing). */
export interface BridgeReply { calls: BridgeCall[]; repairs: string[] }

/**
 * Reads the calls from an AI's reply: a fenced JSON block (or bare JSON) of {"calls": [...]}, a list of calls, or one call.
 * JSON with bracket slips is mended (see repairJson); JSON that still doesn't read is reported with where it breaks.
 */
export function readBridgeReply(text: string): BridgeReply {
  const blocks = [...text.matchAll(/```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)```/g)].map(match => match[1]);
  const start = text.search(/[[{]/), end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (start >= 0 && end > start) blocks.push(text.slice(start, end + 1));
  let found = false;
  let broken = '';
  for (const block of blocks) {
    let value: unknown;
    let repairs: string[] = [];
    try { value = JSON.parse(block); }
    catch (error) {
      const repaired = repairJson(block);
      try { value = JSON.parse(repaired.text); repairs = repaired.fixes; }
      catch { if (!broken) broken = brokenAt(block, error); continue; }
    }
    const list = Array.isArray(value) ? value : value && typeof value === 'object' && Array.isArray((value as { calls?: unknown }).calls) ? (value as { calls: unknown[] }).calls
      : value && typeof value === 'object' && ('tool' in value || 'name' in value) ? [value] : undefined;
    if (!list) continue;
    found = true;
    if (!list.length) throw new Error('The reply’s calls are empty.');
    return { repairs, calls: list.map((item, index) => {
      const call = (item ?? {}) as { tool?: unknown; name?: unknown; input?: unknown; arguments?: unknown; args?: unknown };
      const tool = String(call.tool ?? call.name ?? '');
      if (!AGENT_TOOLS.some(entry => entry.name === tool)) throw new Error(`Call ${index + 1} names no tool Tablecraft has (${tool || 'none'}). Tools: ${AGENT_TOOLS.map(entry => entry.name).join(', ')}.`);
      const input = call.input ?? call.arguments ?? call.args ?? {};
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error(`Call ${index + 1} (${tool}): its input should be a JSON object.`);
      return { tool, input: input as Record<string, unknown> };
    }) };
  }
  if (found) throw new Error('The reply has no calls.');
  if (broken) throw new Error(`The reply’s JSON is broken, so Tablecraft can’t read its calls: ${broken}`);
  throw new Error('The reply has no tool calls: it should include a JSON block like {"calls": [{"tool": "…", "input": {…}}]}.');
}
/** Just the calls (see readBridgeReply). */
export const parseBridgeReply = (text: string) => readBridgeReply(text).calls;

/** Where JSON stops reading, as the browser says it, with the text around that spot when it gives a position. */
function brokenAt(text: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const position = Number(/position (\d+)/.exec(message)?.[1]);
  if (!Number.isFinite(position)) return message;
  const near = text.slice(Math.max(0, position - 40), position + 20).replace(/\s+/g, ' ');
  return `${message}, near “${near}”`;
}

/** Runs the calls on a copy of the table, as the player (`as`, their seat or ''): all of them, or a BridgeFailure. */
export function runBridge(calls: BridgeCall[], state: AgentState, context: Omit<AgentContext, 'record'> & { as: string }): BridgeRun {
  const steps: AgentStep[] = [];
  const results: BridgeRun['results'] = [];
  let current = state;
  calls.forEach((call, index) => {
    try {
      const outcome = runAgentTool(call.tool, call.input, current, { ...context, record: step => steps.push(step) });
      if (outcome.state) current = outcome.state;
      results.push({ tool: call.tool, result: outcome.result });
    } catch (error) {
      throw new BridgeFailure(index, call.tool, error instanceof AgentError || error instanceof Error ? error.message : String(error));
    }
  });
  return { results, steps, state: current };
}

/** What to paste back to the AI after its calls ran (with how its JSON was mended, so it can mind its brackets). */
export function resultsText(run: BridgeRun, repairs: string[] = []) {
  return [`Tablecraft ran your ${run.results.length} call${run.results.length === 1 ? '' : 's'}:`, '',
    ...repairs.length ? [`(Your JSON had slips Tablecraft fixed first: ${repairs.join('; ')}. Please check your brackets.)`, ''] : [],
    ...run.results.map((item, index) => `${index + 1}. ${item.tool}: ${typeof item.result === 'string' ? item.result : JSON.stringify(item.result)}`), '',
    'Continue with another JSON block of calls, or say you’re done.'].join('\n');
}
/** What to paste back when the calls couldn't run. */
export function failureText(error: unknown) {
  const why = error instanceof BridgeFailure ? `Call ${error.index + 1} (${error.tool}) failed: ${error.message}` : error instanceof Error ? error.message : String(error);
  return `Tablecraft didn’t apply your calls. ${why}\nNothing changed. Send a corrected JSON block of calls.`;
}
