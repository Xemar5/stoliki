// Tools for AI assistants that build and change a live room's project, and the two ways they reach them: MCP (JSON-RPC
// over HTTP, which most AI providers' connectors speak) and a plain JSON API described by OpenAPI. Everything here is
// pure: the server module (server/src/index.ts) serves it from HTTP routes, opening the room the access key names, and
// saves the project when a tool changed it. Tools act as the room's host would, except for seats players have taken.
import { componentPivot } from './pieceGeometry';
import { z } from 'zod';
import { applyCommand, commandSchema, componentSchema, instanceSchema, makeInstance, playerSchema, projectSchema, type Command, type Component, type Instance, type Player, type Project } from './domain';
import { applyPlaygroundCommand, undoPlayground, type PlaygroundHistory } from './playgroundHistory';
import { SCRIPT_API, SCRIPT_HANDLERS, scriptFunctions, scriptsMention } from './scripting';
import { templateBundle, type TemplateKind } from './templates';
import { scriptingGuide } from './scriptingGuide';
import { SCRIPTING_GUIDE_RAW_URL, SCRIPTING_GUIDE_URL } from './links';

/** A tool's own failure (bad input, a refused command): said to the AI as the tool's result, not as a protocol error. */
export class AgentError extends Error {}

/**
 * The room's latest save request (the save tool) and what the host's Stoliki did with it: when it saved, and the notice
 * it showed (or why it couldn't). Times are ISO 8601; savedAt is missing while the host hasn't saved yet.
 */
export interface SaveStatus { name: string; requestedAt: string; savedAt?: string; result?: string }
/** A room's table and undo history, and in a live room its latest save request. */
export interface AgentState { project: Project; history: PlaygroundHistory; save?: SaveStatus }
/**
 * A change a tool made: a command applied as a seat (or none), an undo, or a save of the table as it was then (with the
 * snapshot's name, '' for Stoliki's own).
 */
export type AgentStep = { command: Command; actor?: string } | { undo: true } | { save: string; project: Project };
/**
 * What tools need from where they run: fresh ids and seeds for random commands. `as` runs them as the player using the
 * app (the copy-paste bridge, src/aiBridge.ts): their seat (an empty string for none) and their own permissions, in place
 * of an AI's seat rules. `record` hears each change a tool makes, in order.
 */
export interface AgentContext { id: (prefix: string) => string; seed: () => number; as?: string; record?: (step: AgentStep) => void }
/** The seat a tool acts as: the player's own when running as them, else an empty seat the input names, or none. */
const actorOf = (input: Record<string, unknown>, context: AgentContext) =>
  context.as !== undefined ? context.as || undefined : typeof input.actor === 'string' ? input.actor : undefined;
/** What a tool returns: its result, the room's new state when it changed it, and a save to ask the host for (a name, or ''). */
export interface ToolOutcome { result: unknown; state?: AgentState; save?: string }

type JsonSchema = Record<string, unknown>;
interface AgentTool {
  name: string; title: string; description: string; inputSchema: JsonSchema;
  /** Reads only (no changes). */
  readOnly: boolean;
  /** Works on the room the access key opens; the others are reference and need no key. */
  room: boolean;
  run: (input: Record<string, unknown>, state: AgentState | undefined, context: AgentContext) => ToolOutcome;
}

/** What a Stoliki project holds, and how to build one with the tools (shared by the connector and the bridge). */
export const PROJECT_GUIDE = `A project has:
- components: designs (cards, tokens, boards, dice, books, artwork, buttons, input fields, popups). Each has a size in pixels, front and back
  layers (text, shapes, images, nested components), and optional CSV data: each data row is a variant, and text like {{name}}
  shows that row's column. Behaviour flags say whether it flips, stacks, shuffles or goes into hands. Players type into
  input field pieces (component.input sets what they accept): the text stays on the piece (instance.inputs), or goes to
  memory when its text layer's text binding is {{memory.path}} with mode "twoWay" (or "oneWayToSource").
- pieces (instances): components placed on the table. x and y are table pixels at the piece's pivot, the point it turns
  about and that lands on grid points: its centre unless its component sets pivotX/pivotY (fractions of its size). A table
  usually spans about 0-2000 by 0-1100. row picks the variant, flipped shows the back, stack and order make decks, holder
  puts it in a hand. Any piece can hold others (parent): they move, turn, flip and scale with it, and go along into
  hands and stacks out of sight (carried), unless it has follow false. An empty piece (componentId "empty-piece", with
  empty { name, behavior, reference }) shows nothing and only holds others; combine true makes a piece one piece with
  everything it holds.
- players: the seats. Seats players have taken are theirs: act as an empty seat or none. move_player moves a player to an
  empty seat, or out of their seat to watch.
- grids (snapping), settings (turn tracker, grids, scripting options).
- scripts: Lua 5.3 run by the game engine, with a game API and persistent memory (see get_script_reference).

A good way to build:
1. get_state to see what's there.
2. add_component from a template (card, token, board, dice, book, artwork, button, input), with your own name and, for variants, CSV
   data. Then read it (get_state detail "component") to learn the layer format, and change it with apply_commands
   {"type":"component","component":{...the whole component...}}.
3. spawn_pieces to put pieces on the table (stack them into a deck, or one per variant).
4. set_script, then call_function to run a function as players would press it. get_script_reference with part "guide" gives
   the full scripting guide, with examples.
5. For anything else, apply_commands with commands from get_schema (what "command" lists them; add "type" for one).
6. save when the table is ready: Stoliki keeps it as a snapshot. A live room's table is lost with the room otherwise.
A batch either applies completely or not at all. Ids are any unique strings you choose (up to 100 characters).`;
export const AGENT_GUIDE = `Stoliki is a board game workshop. You are connected to one live room: its project is the table the
players see, and every change you make appears for them at once (they can undo each one).

${PROJECT_GUIDE}`;
/** What the local MCP server (src/localMcp.ts) tells an AI it's connected to. */
export const LOCAL_AGENT_GUIDE = `Stoliki is a board game workshop. You are connected to a table open in Stoliki on this computer (not
hosted online): its project is the table the player sees, and every change you make appears there at once (they can undo
each one). You act as the player at the screen.

${PROJECT_GUIDE}`;

const TEMPLATES = ['card', 'token', 'board', 'dice', 'book', 'artwork', 'button', 'input'] as const;
const commandOptions = (commandSchema as unknown as { options: z.ZodObject[] }).options;
const typeOf = (option: z.ZodObject) => (option.shape.type as unknown as { value: string }).value;
const COMMAND_TYPES = commandOptions.map(typeOf);
const optional = (schema: z.ZodType) => schema.safeParse(undefined).success;

const room = (state: AgentState | undefined) => {
  if (!state) throw new AgentError('This tool needs the room: connect with the address from the room’s AI access (it includes the key).');
  return state;
};
const text = (input: Record<string, unknown>, name: string, fallback?: string) => {
  const value = input[name] ?? fallback;
  if (typeof value !== 'string' || !value.trim()) throw new AgentError(`${name} should be a non-empty string.`);
  return value;
};
const number = (input: Record<string, unknown>, name: string, fallback: number, min: number, max: number) => {
  const value = input[name] ?? fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new AgentError(`${name} should be a number from ${min} to ${max}.`);
  return value;
};
const componentNamed = (project: Project, key: string) => {
  const found = project.components.find(component => component.id === key) ?? project.components.find(component => component.name.toLowerCase() === key.toLowerCase());
  if (!found) throw new AgentError(`There is no component ${key}. get_state lists them.`);
  return found;
};

/**
 * Seats players have taken belong to them: the AI acts as an empty seat or none, and edits or removes only empty seats,
 * never assigning a seat to anyone through commands (move_player moves players between seats) or choosing game masters.
 * The engine checks everything else.
 */
export function agentRefusal(project: Project, command: Command, actor?: string): string | undefined {
  if (command.type === 'tick') return 'In a live room, the server runs update(dt) by itself.';
  const seat = (id: string) => project.players.find(player => player.id === id);
  if (actor) {
    const acting = seat(actor);
    if (!acting) return `There is no seat ${actor}.`;
    if (acting.owner) return `${acting.name}'s seat belongs to a player: act as an empty seat or none.`;
  }
  if (command.type === 'player') {
    const target = seat(command.player.id);
    if (target?.owner) return `${target.name}'s seat belongs to a player.`;
    if (command.player.owner) return 'Seats you add or change stay empty for players to take (owner "").';
    if (!!command.player.gameMaster !== !!target?.gameMaster) return 'Only the host chooses game masters.';
  }
  if ((command.type === 'removePlayer' || command.type === 'handSettings') && seat(command.playerId)?.owner) return `${seat(command.playerId)!.name}'s seat belongs to a player.`;
}

/** Applies commands in order as one batch: each is its own undo step, and a failure leaves the room as it was. */
function applyAll(state: AgentState, raw: unknown[], actor: string | undefined, context: AgentContext): AgentState {
  let { project, history } = state;
  raw.forEach((item, index) => {
    // Random commands need a seed; the AI needn't invent one.
    const withSeed = item && typeof item === 'object' && !Array.isArray(item) && ['roll', 'shuffle', 'call'].includes(String((item as { type?: unknown }).type)) && (item as { seed?: unknown }).seed === undefined
      ? { ...item, seed: context.seed() } : item;
    const parsed = commandSchema.safeParse(withSeed);
    const at = raw.length > 1 ? `Command ${index + 1} (${String((item as { type?: unknown } | null)?.type ?? 'no type')}): ` : '';
    if (!parsed.success) throw new AgentError(`${at}${z.prettifyError(parsed.error)}`);
    const refused = context.as === undefined && agentRefusal(project, parsed.data, actor);
    if (refused) throw new AgentError(at + refused);
    try { ({ project, history } = applyPlaygroundCommand(project, history, parsed.data, actor)); }
    catch (error) { throw new AgentError(at + (error instanceof Error ? error.message : String(error))); }
    context.record?.({ command: parsed.data, ...(actor ? { actor } : {}) });
  });
  return { project, history };
}

/** What a batch changed, by id, so the AI can refer to what it made. */
function changes(before: Project, after: Project) {
  const added = <T extends { id: string }>(from: T[] | undefined, to: T[] | undefined) => { const ids = new Set((from ?? []).map(item => item.id)); return (to ?? []).filter(item => !ids.has(item.id)); };
  const pieces = added(before.instances, after.instances);
  const removedPieces = added(after.instances, before.instances);
  const result: Record<string, unknown> = {};
  const components = added(before.components, after.components).map(component => ({ id: component.id, name: component.name, kind: component.kind }));
  if (components.length) result.addedComponents = components;
  const goneComponents = added(after.components, before.components).map(component => component.name);
  if (goneComponents.length) result.removedComponents = goneComponents;
  if (pieces.length) result.addedPieces = { count: pieces.length, ids: pieces.slice(0, 200).map(piece => piece.id) };
  if (removedPieces.length) result.removedPieces = removedPieces.length;
  const players = added(before.players, after.players).map(player => ({ id: player.id, name: player.name }));
  if (players.length) result.addedSeats = players;
  const scripts = added(before.scripts, after.scripts).map(script => script.name);
  if (scripts.length) result.addedScripts = scripts;
  const empties = pieces.filter(item => item.empty).map(item => ({ id: item.id, name: item.empty!.name }));
  if (empties.length) result.addedEmptyPieces = empties;
  const seq = before.scriptLog?.at(-1)?.seq ?? 0;
  const log = (after.scriptLog ?? []).filter(line => line.seq > seq).map(line => `${line.level === 'error' ? 'Error: ' : ''}${line.text}`);
  if (log.length) result.scriptLog = log.slice(-50);
  return result;
}

const piece = (item: Instance) => ({ id: item.id, componentId: item.componentId, row: item.row, x: item.x, y: item.y, rotation: item.rotation, scale: item.scale,
  flipped: item.flipped, stack: item.stack, order: item.order, holder: item.holder, locked: item.locked,
  ...item.parent ? { parent: item.parent } : {}, ...item.empty ? { empty: item.empty } : {}, ...item.combine ? { combine: true } : {}, ...item.follow === false ? { follow: false } : {},
  ...item.carried?.length ? { carried: item.carried.length } : {} });
function summary(project: Project) {
  const counts = new Map<string, number>();
  for (const item of project.instances) counts.set(item.componentId, (counts.get(item.componentId) ?? 0) + 1);
  return {
    name: project.name, description: project.description,
    players: project.players.map(player => ({ id: player.id, name: player.name, color: player.color, seat: player.owner ? 'taken by a player' : 'empty', ...(player.gameMaster ? { gameMaster: true } : {}) })),
    components: project.components.map(component => ({ id: component.id, name: component.name, kind: component.kind, width: component.width, height: component.height,
      ...(component.pivotX !== undefined || component.pivotY !== undefined ? { pivot: componentPivot(component) } : {}),
      variants: Math.max(1, component.rows.length), pieces: counts.get(component.id) ?? 0 })),
    pieces: { onTable: project.instances.filter(item => !item.holder).length, inHands: project.instances.filter(item => item.holder).length,
      stacks: new Set(project.instances.flatMap(item => item.stack ? [item.stack] : [])).size },
    emptyPieces: project.instances.filter(item => item.empty).map(item => ({ id: item.id, name: item.empty!.name, ...item.parent ? { parent: item.parent } : {} })),
    grids: (project.grids ?? []).length,
    scripts: (project.scripts ?? []).map(script => ({ id: script.id, name: script.name, lines: script.source.split('\n').length })),
    functions: scriptFunctions(project.scripts),
    memory: Object.keys(project.memory ?? {}),
    settings: project.settings,
    recentLog: (project.scriptLog ?? []).slice(-10).map(line => `${line.level === 'error' ? 'Error: ' : ''}${line.text}`),
  };
}

const object = (properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema => ({ type: 'object', properties, required, additionalProperties: false });
/**
 * A seat by id, or by name (any case). Seats can share a name (a seat keeps its player's name when they leave it), so
 * among those the ones `preferred` picks win; still more than one, and the id is needed.
 */
function seatNamed(project: Project, key: unknown, label: string, preferred: (seat: Player) => boolean): Player {
  if (typeof key !== 'string' || !key.trim()) throw new AgentError(`${label} should be a seat's id or name.`);
  const byId = project.players.find(seat => seat.id === key);
  if (byId) return byId;
  const named = project.players.filter(seat => seat.name.trim().toLowerCase() === key.trim().toLowerCase());
  const picked = named.filter(preferred).length ? named.filter(preferred) : named;
  if (!picked.length) throw new AgentError(`There is no seat ${key}. get_state lists the seats.`);
  if (picked.length > 1) throw new AgentError(`Several seats are called ${key}: name it by id (get_state lists them).`);
  return picked[0];
}
export const AGENT_TOOLS: AgentTool[] = [
  {
    name: 'get_guide', title: 'How Stoliki works', readOnly: true, room: false,
    description: 'Explains Stoliki projects (components, pieces, seats, scripts) and the best way to build one with these tools. Read it first.',
    inputSchema: object({}),
    run: () => ({ result: AGENT_GUIDE }),
  },
  {
    name: 'get_schema', title: 'Schemas', readOnly: true, room: false,
    description: 'JSON Schemas for what the tools take. what "command" without type lists every command type with its fields; with type, that command\'s schema. Also "component", "instance", "player" and "project".',
    inputSchema: object({ what: { type: 'string', enum: ['command', 'component', 'instance', 'player', 'project'] }, type: { type: 'string', description: 'One command type, for what "command".' } }, ['what']),
    run: input => {
      const what = text(input, 'what');
      if (what === 'command') {
        if (input.type === undefined) return { result: { types: commandOptions.map(option => {
          const shape = option.shape as Record<string, z.ZodType>;
          const fields = Object.keys(shape).filter(key => key !== 'type');
          return { type: typeOf(option), required: fields.filter(key => !optional(shape[key])), optional: fields.filter(key => optional(shape[key])) };
        }), hint: 'Call get_schema with what "command" and a type for its full schema.' } };
        const option = commandOptions.find(item => typeOf(item) === input.type);
        if (!option) throw new AgentError(`There is no command type ${String(input.type)}. Types: ${COMMAND_TYPES.join(', ')}.`);
        return { result: z.toJSONSchema(option, { io: 'input' }) };
      }
      const schemas = { component: componentSchema, instance: instanceSchema, player: playerSchema, project: projectSchema } as Record<string, z.ZodType>;
      if (!schemas[what]) throw new AgentError('what should be command, component, instance, player or project.');
      return { result: z.toJSONSchema(schemas[what], { io: 'input' }) };
    },
  },
  {
    name: 'get_script_reference', title: 'Lua scripting reference', readOnly: true, room: false,
    description: 'The Lua API scripts use: part "api" (default) lists the event handlers the game calls and the game functions (pieces, hands, stacks, turns, popups, memory); part "guide" is the full scripting guide in Markdown: how scripts run, the values they see, examples and a checklist. Scripts are Lua 5.3 without file, network or clock access.',
    inputSchema: object({ part: { type: 'string', enum: ['api', 'guide'] } }),
    run: input => {
      if (input.part === 'guide') return { result: scriptingGuide() };
      if (input.part !== undefined && input.part !== 'api') throw new AgentError('part should be api or guide.');
      return { result: { handlers: SCRIPT_HANDLERS, api: SCRIPT_API, guide: SCRIPTING_GUIDE_URL, rawGuide: SCRIPTING_GUIDE_RAW_URL,
        notes: 'Global functions are buttons players can press (call_function runs one); a pressed function gets (piece, player, ...args). memory is a table that persists with the project. Scripts run in order on every change; onLoad runs when they are saved. Lua sees piece.row counting from 1. part "guide" has examples.' } };
    },
  },
  {
    name: 'get_state', title: 'Read the room', readOnly: true, room: true,
    description: 'Reads the room\'s project. detail "summary" (default) lists seats, components, counts, scripts and settings, and in a live room the latest save; "component" gives one component in full (id or name); "pieces" lists pieces (offset, limit); "scripts" the scripts with their source; "memory"; "log" the script console; "project" everything (can be large).',
    inputSchema: object({ detail: { type: 'string', enum: ['summary', 'component', 'pieces', 'scripts', 'memory', 'log', 'project'] }, id: { type: 'string', description: 'Component id or name, for detail "component".' },
      offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 1000 } }),
    run: (input, state) => {
      const current = room(state), { project } = current;
      const detail = input.detail ?? 'summary';
      if (detail === 'summary') return { result: { ...summary(project), ...(current.save ? { save: current.save } : {}) } };
      if (detail === 'component') return { result: componentNamed(project, text(input, 'id')) };
      if (detail === 'pieces') {
        const offset = number(input, 'offset', 0, 0, 1e6), limit = number(input, 'limit', 200, 1, 1000);
        return { result: { total: project.instances.length, offset, pieces: project.instances.slice(offset, offset + limit).map(piece) } };
      }
      if (detail === 'scripts') return { result: project.scripts ?? [] };
      if (detail === 'memory') return { result: project.memory ?? {} };
      if (detail === 'log') return { result: project.scriptLog ?? [] };
      if (detail === 'project') return { result: project };
      throw new AgentError('detail should be summary, component, pieces, scripts, memory, log or project.');
    },
  },
  {
    name: 'add_component', title: 'Add a component', readOnly: false, room: true,
    description: 'Adds a component made from a template, with a name and optional fields to override (for example csv with a header row for variants, width, height, flippable). Returns the whole component, to change with apply_commands {"type":"component"}.',
    inputSchema: object({ template: { type: 'string', enum: [...TEMPLATES] }, name: { type: 'string', maxLength: 100 },
      fields: { type: 'object', description: 'Component fields to set, as in get_schema what "component" (not id).', additionalProperties: true } }, ['template']),
    run: (input, state, context) => {
      const current = room(state);
      const kind = text(input, 'template') as TemplateKind;
      if (!(TEMPLATES as readonly string[]).includes(kind)) throw new AgentError(`template should be one of ${TEMPLATES.join(', ')}.`);
      const fields = input.fields ?? {};
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new AgentError('fields should be an object.');
      const root = templateBundle(kind).root;
      const parsed = componentSchema.safeParse({ ...root, ...fields, id: context.id('component'), ...(input.name ? { name: text(input, 'name') } : {}) });
      if (!parsed.success) throw new AgentError(z.prettifyError(parsed.error));
      // CSV text becomes the variants' rows, as the designer reads it.
      let component: Component = parsed.data;
      if (parsed.data.csv && !(fields as { rows?: unknown }).rows) {
        try { component = { ...parsed.data, rows: csvRows(parsed.data.csv) }; } catch (error) { throw new AgentError(error instanceof Error ? error.message : String(error)); }
      }
      const next = applyAll(current, [{ type: 'component', component }], actorOf(input, context), context);
      return { result: next.project.components.find(item => item.id === component.id), state: next };
    },
  },
  {
    name: 'spawn_pieces', title: 'Put pieces on the table', readOnly: false, room: true,
    description: 'Places pieces of a component on the table: count of one variant (row), or one of every variant (everyVariant), spread out in rows, or stacked into one deck (stack, optionally face down).',
    inputSchema: object({ component: { type: 'string', description: 'Component id or name.' }, count: { type: 'integer', minimum: 1, maximum: 1000 }, row: { type: 'integer', minimum: 0 },
      everyVariant: { type: 'boolean' }, x: { type: 'number' }, y: { type: 'number' }, stack: { type: 'boolean' }, faceDown: { type: 'boolean' }, actor: { type: 'string', description: 'An empty seat to act as.' } }, ['component']),
    run: (input, state, context) => {
      const current = room(state);
      const component = componentNamed(current.project, text(input, 'component'));
      const rows = input.everyVariant ? Array.from({ length: Math.max(1, component.rows.length) }, (_, n) => n)
        : Array.from({ length: number(input, 'count', 1, 1, 1000) }, () => number(input, 'row', 0, 0, 9999));
      const x = number(input, 'x', 700, -1e6, 1e6), y = number(input, 'y', 450, -1e6, 1e6);
      const stack = input.stack ? context.id('stack') : null;
      const instances = rows.map((row, n) => ({
        ...makeInstance(component.id, row, stack ? x : x + (n % 10) * (component.width + 12), stack ? y : y + Math.floor(n / 10) * (component.height + 12)),
        id: context.id('piece'), stack, order: stack ? n : 0, flipped: !!input.faceDown,
      }));
      // A new deck comes in as pasted pieces: spawn only places loose pieces.
      const next = applyAll(current, [{ type: stack ? 'paste' : 'spawn', instances }], actorOf(input, context), context);
      return { result: { ...changes(current.project, next.project), ...(stack ? { stack } : {}) }, state: next };
    },
  },
  {
    name: 'set_script', title: 'Write a script', readOnly: false, room: true,
    description: 'Adds a Lua script, or replaces the one with that name. Its onLoad runs at once. Returns the global functions (buttons) and any errors.',
    inputSchema: object({ name: { type: 'string', maxLength: 100 }, source: { type: 'string' } }, ['name', 'source']),
    run: (input, state, context) => {
      const current = room(state);
      const name = text(input, 'name');
      if (typeof input.source !== 'string') throw new AgentError('source should be the Lua source as a string.');
      const existing = (current.project.scripts ?? []).find(script => script.name.toLowerCase() === name.toLowerCase());
      const next = applyAll(current, [{ type: 'script', script: { id: existing?.id ?? context.id('script'), name, source: input.source } }], actorOf(input, context), context);
      return { result: { functions: scriptFunctions(next.project.scripts), ...changes(current.project, next.project) }, state: next };
    },
  },
  {
    name: 'call_function', title: 'Run a script function', readOnly: false, room: true,
    description: 'Runs a global Lua function as if a player pressed it (as an empty seat, or none). The function gets (piece, player, ...args): the piece or popup it was pressed on (nil here unless piece is given), the seat (nil without actor), then args. Returns memory and the console lines it wrote; a script error fails the call and changes nothing.',
    inputSchema: object({ name: { type: 'string' }, args: { type: 'array', maxItems: 20 }, piece: { type: 'string' }, actor: { type: 'string', description: 'An empty seat to act as.' } }, ['name']),
    run: (input, state, context) => {
      const current = room(state);
      const next = applyAll(current, [{ type: 'call', name: text(input, 'name'), args: input.args ?? [], ...(input.piece ? { piece: input.piece } : {}) }],
        actorOf(input, context), context);
      const result = changes(current.project, next.project);
      const failure = (result.scriptLog as string[] | undefined)?.find(line => line.startsWith('Error: '));
      if (failure) throw new AgentError(failure.slice(7));
      return { result: { memory: next.project.memory ?? {}, ...result }, state: next };
    },
  },
  {
    name: 'apply_commands', title: 'Apply commands', readOnly: false, room: true,
    description: 'Applies commands (the same ones players\' actions make) in order, all or none. get_schema what "command" lists them. roll, shuffle and call get a seed when they have none. Returns what was added or removed.',
    inputSchema: object({ commands: { type: 'array', minItems: 1, maxItems: 500, items: { type: 'object', properties: { type: { type: 'string', enum: COMMAND_TYPES } }, required: ['type'], additionalProperties: true } },
      actor: { type: 'string', description: 'An empty seat to act as (some commands need a seat).' } }, ['commands']),
    run: (input, state, context) => {
      const current = room(state);
      if (!Array.isArray(input.commands) || !input.commands.length || input.commands.length > 500) throw new AgentError('commands should be a list of 1 to 500 commands.');
      const next = applyAll(current, input.commands, actorOf(input, context), context);
      return { result: { applied: input.commands.length, ...changes(current.project, next.project) }, state: next };
    },
  },
  {
    name: 'move_player', title: 'Move a player to another seat', readOnly: false, room: true,
    description: 'Moves the player sitting in a seat (from) to an empty seat (to), or, without to, takes them out of their seat: they stay in the room as a viewer and can take a seat again. As when players change seats themselves: seats keep their hands, colours and places at the table, the seat they move to takes their name, the scripts’ onSeat runs for it, and it isn’t undone by undo. Who is a game master doesn’t change: a player moves only between seats that are both game masters’ seats, or both not. Seats by id or name; get_state lists them.',
    inputSchema: object({ from: { type: 'string', description: 'The seat the player sits in (id or name).' },
      to: { type: 'string', description: 'An empty seat to move them to (id or name). Leave it out to take them out of their seat.' } }, ['from']),
    run: (input, state, context) => {
      const current = room(state), project = current.project;
      if (context.as !== undefined) throw new AgentError('Only an AI connected with the room’s AI access can move players between seats; players change seats themselves in Stoliki.');
      const from = seatNamed(project, input.from, 'from', seat => !!seat.owner);
      if (!from.owner) throw new AgentError(`Nobody sits in ${from.name}'s seat.`);
      if (input.to !== undefined && typeof input.to !== 'string') throw new AgentError('to should be a seat’s id or name.');
      const to = input.to?.toString().trim() ? seatNamed(project, input.to, 'to', seat => !seat.owner) : undefined;
      if (to?.id === from.id) throw new AgentError(`They already sit in ${from.name}'s seat.`);
      if (to?.owner) throw new AgentError(`${to.name}'s seat is taken by another player.`);
      if (to && !!to.gameMaster !== !!from.gameMaster) throw new AgentError(`Only the host chooses game masters: ${from.gameMaster ? `${from.name} is one, and ${to.name}'s seat isn't a game master's` : `${to.name}'s seat is a game master's`}.`);
      // The player's identity leaves one seat and takes the other, with their name, as the take_seat reducer does.
      let next: Project = { ...project, players: project.players.map(seat => seat.id === from.id ? { ...seat, owner: '' }
        : seat.id === to?.id ? { ...seat, owner: from.owner, name: from.name } : seat) };
      if (to && scriptsMention(next.scripts, 'onSeat')) {
        try { next = applyCommand(next, { type: 'interact', event: 'seat', ids: [], previous: from.id, seed: context.seed() }, to.id); }
        catch (error) { throw new AgentError(error instanceof Error ? error.message : String(error)); }
      }
      return { result: to ? { moved: from.name, from: from.id, to: to.id, ...changes(project, next) }
        : { unseated: from.name, seat: from.id, note: 'They watch as a viewer now, and can take a seat again.', ...changes(project, next) },
        state: { project: next, history: current.history } };
    },
  },
  {
    name: 'save', title: 'Save the table', readOnly: false, room: true,
    description: 'Saves the table as a snapshot, as Save in Stoliki does: to the session being played, or as a new draft snapshot (the project\'s latest version). In a live room the host\'s Stoliki keeps the snapshots: it saves within moments while it has the room open (or when it opens it again), and get_state\'s save says when. Save when the table is ready: a live room\'s table is lost with the room otherwise. name names the snapshot (default: the project\'s name and the time).',
    inputSchema: object({ name: { type: 'string', maxLength: 100, description: 'The snapshot\'s name.' } }),
    run: (input, state, context) => {
      const current = room(state);
      if (input.name !== undefined && typeof input.name !== 'string') throw new AgentError('name should be a string.');
      const name = (input.name ?? '').trim();
      if (name.length > 100) throw new AgentError('name should be at most 100 characters.');
      context.record?.({ save: name, project: current.project });
      const shown = name || 'the project\'s name and the time';
      return { result: context.as === undefined
        ? { saving: shown, note: 'The host\'s Stoliki saves it within moments while it has the room open; get_state\'s save says when it did.' }
        : { saving: shown, note: 'Stoliki saves it when it applies your calls.' }, save: name };
    },
  },
  {
    name: 'undo', title: 'Undo', readOnly: false, room: true,
    description: 'Undoes the latest change in the room (yours or a player\'s), as Undo does for players.',
    inputSchema: object({}),
    run: (_input, state, context) => {
      const current = room(state);
      const undone = undoPlayground(current.project, current.history);
      if (!undone.undone && !current.history.entries.length) throw new AgentError(current.history.notice || 'Nothing to undo.');
      context.record?.({ undo: true });
      return { result: { undone: true, ...changes(current.project, undone.project) }, state: { project: undone.project, history: undone.history } };
    },
  },
];

/**
 * CSV text (a header row, then one row per variant) as component rows, checked as the designer checks it (src/csv.ts uses
 * papaparse, which the server module can't bundle). Quoted cells may hold commas, quotes and line breaks.
 */
export function csvRows(csv: string): Record<string, string>[] {
  const lines: string[][] = [];
  let cell = '', line: string[] = [], quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    if (quoted) {
      if (char === '"' && csv[i + 1] === '"') { cell += '"'; i++; } else if (char === '"') quoted = false; else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { line.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') { if (char === '\r' && csv[i + 1] === '\n') i++; line.push(cell); lines.push(line); line = []; cell = ''; }
    else cell += char;
  }
  if (quoted) throw new Error('CSV: a quoted cell is never closed.');
  if (cell || line.length) { line.push(cell); lines.push(line); }
  const [headers, ...rows] = lines.filter(row => row.some(value => value.trim()));
  if (!headers) return [];
  if (headers.some(header => !header.trim())) throw new Error('CSV needs a non-empty name for every header column.');
  if (new Set(headers).size !== headers.length) throw new Error('CSV header names must be unique.');
  return rows.map((row, index) => {
    if (row.length !== headers.length) throw new Error(`CSV row ${index + 2} has ${row.length} cells; expected ${headers.length}. Quote cells containing commas or line breaks.`);
    return Object.fromEntries(headers.map((header, column) => [header, row[column]]));
  });
}

/** Runs a tool by name; room tools get the room's state, and say if they changed it. */
export function runAgentTool(name: string, input: unknown, state: AgentState | undefined, context: AgentContext): ToolOutcome {
  const tool = AGENT_TOOLS.find(item => item.name === name);
  if (!tool) throw new AgentError(`There is no tool ${name}.`);
  if (input !== undefined && input !== null && (typeof input !== 'object' || Array.isArray(input))) throw new AgentError('Tool input should be a JSON object.');
  return tool.run((input ?? {}) as Record<string, unknown>, state, context);
}
export const agentToolNeedsRoom = (name: string) => !!AGENT_TOOLS.find(tool => tool.name === name)?.room;

// MCP (Streamable HTTP, answered with plain JSON: the module's routes can't stream, which the protocol allows).
export const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export interface HttpReply { status: number; body?: unknown }
type Call = (name: string, input: unknown) => unknown;
/** Tools that only add (pieces, a component, a snapshot), which MCP clients needn't confirm as destructive. */
const ADDITIVE_TOOLS = new Set(['spawn_pieces', 'add_component', 'save']);
const failure = (error: unknown) => error instanceof AgentError ? error.message : error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : String(error);
const instructions = (guide: string) => `${guide}\n\nStart with get_state. Tools: ${AGENT_TOOLS.map(tool => tool.name).join(', ')}.`;

/**
 * Answers one MCP request (or a batch of them). `call` runs a tool; it throws for the tool's own failures. `guide` is
 * what `initialize` tells the AI it's connected to (a live room, unless the local MCP server passes its own).
 */
export function mcpReply(raw: string, call: Call, guide = AGENT_GUIDE): HttpReply {
  let message: unknown;
  try { message = JSON.parse(raw); } catch { return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: send a JSON-RPC message.' } } }; }
  if (Array.isArray(message)) {
    const replies = message.map(item => mcpMessage(item, call, guide)).filter(reply => reply !== undefined);
    return replies.length ? { status: 200, body: replies } : { status: 202 };
  }
  const reply = mcpMessage(message, call, guide);
  return reply === undefined ? { status: 202 } : { status: 200, body: reply };
}
function mcpMessage(message: unknown, call: Call, guide: string): unknown {
  const request = message as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: Record<string, unknown> } | null;
  if (!request || typeof request !== 'object' || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    return { jsonrpc: '2.0', id: request && typeof request === 'object' && 'id' in request ? request.id : null, error: { code: -32600, message: 'Invalid request.' } };
  }
  // Notifications (no id) and responses to us get no reply.
  if (!('id' in request) || request.id === undefined) return undefined;
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: request.id, result });
  const error = (code: number, text: string) => ({ jsonrpc: '2.0', id: request.id, error: { code, message: text } });
  switch (request.method) {
    case 'initialize': {
      const asked = String(request.params?.protocolVersion ?? '');
      return ok({ protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[0], capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'stoliki', title: 'Stoliki', version: '1.0.0' }, instructions: instructions(guide) });
    }
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: AGENT_TOOLS.map(tool => ({ name: tool.name, title: tool.title, description: tool.description, inputSchema: tool.inputSchema,
      annotations: { title: tool.title, readOnlyHint: tool.readOnly, destructiveHint: !tool.readOnly && !ADDITIVE_TOOLS.has(tool.name), idempotentHint: tool.readOnly, openWorldHint: false } })) });
    case 'tools/call': {
      const name = String(request.params?.name ?? '');
      if (!AGENT_TOOLS.some(tool => tool.name === name)) return error(-32602, `Unknown tool: ${name}.`);
      try {
        const result = call(name, request.params?.arguments ?? {});
        return ok({ content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }], isError: false });
      } catch (thrown) { return ok({ content: [{ type: 'text', text: failure(thrown) }], isError: true }); }
    }
    case 'resources/list': return ok({ resources: [] });
    case 'prompts/list': return ok({ prompts: [] });
    default: return error(-32601, `Method not found: ${request.method}.`);
  }
}

/** Answers the plain JSON API: POST a tool's input as JSON, get { result } or { error }. */
export function apiReply(name: string, raw: string, call: Call): HttpReply {
  if (!AGENT_TOOLS.some(tool => tool.name === name)) return { status: 404, body: { error: `There is no tool ${name}. Tools: ${AGENT_TOOLS.map(tool => tool.name).join(', ')}.` } };
  let input: unknown = {};
  if (raw.trim()) { try { input = JSON.parse(raw); } catch { return { status: 400, body: { error: 'Send the tool\'s input as a JSON object.' } }; } }
  try { return { status: 200, body: { result: call(name, input) } }; }
  catch (thrown) { return { status: thrown instanceof AgentError && /key|room is closed/i.test(thrown.message) ? 401 : 400, body: { error: failure(thrown) } }; }
}

/** An OpenAPI description of the JSON API, for AI tools that take one (served at …/route/openapi). */
export function openApiSpec(base: string) {
  return {
    openapi: '3.1.0',
    info: { title: 'Stoliki room', version: '1.0.0', description: AGENT_GUIDE },
    servers: [{ url: base }],
    components: { securitySchemes: { key: { type: 'apiKey', in: 'query', name: 'key' }, bearer: { type: 'http', scheme: 'bearer' } } },
    security: [{ key: [] }, { bearer: [] }],
    paths: Object.fromEntries(AGENT_TOOLS.map(tool => [`/api/${tool.name}`, { post: {
      operationId: tool.name, summary: tool.title, description: tool.description,
      requestBody: { required: false, content: { 'application/json': { schema: tool.inputSchema } } },
      responses: {
        200: { description: 'The result.', content: { 'application/json': { schema: { type: 'object', properties: { result: {} } } } } },
        400: { description: 'The tool refused or failed; error says why.', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' } } } } } },
        401: { description: 'The key doesn\'t open a room.' },
      },
    } }])),
  };
}
