// Builds the project through the Tablecraft CLI, writes a JSON copy for the contact sheet and rebuilds the live room's table.
// Run from the repository root:  npx tsx games/scraps/build.ts [--zip]
// The room is the MCP address of a hosted table (Tablecraft's AI access), in TABLECRAFT_ROOM or games/scraps/.env (which git
// ignores, as the address holds the room's key). --zip also writes the portable scraps.tablecraft.zip.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Component, Project } from '../../src/domain';
import { createPortableZip, readPortableZip } from '../../src/portable';
import {
  ID, INC, achievements, artLibrary, buildings, engineBoard, efficiencyBoard, flammable, flammableSupply, fullActions,
  heatCell, icons, incinerator, joinedActions, operators, plasmaBoard, reminder, resourceArt, resourceSupplies, resourceTokens,
  markerSupply, markers, rulebook, setArtChunks, setupButton, SIGN, SIGNS, signs, supports, trackCell, TYPES, units, workers,
} from './src/components';
import { ACTIONS, FACTION, FULL, GAME, JOINED, RARITIES, RESOURCES, SUPPORTS, type Action, type Module } from './src/content';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const work = join(tmpdir(), 'scraps-build');  // per-component JSON and the project file handed to the CLI
const archive = join(work, 'scraps.tablecraft.zip');

function cli(...args: string[]): any {
  const stdout = execFileSync(process.execPath, [join(repo, 'node_modules/tsx/dist/cli.mjs'), join(repo, 'scripts/tablecraft.ts'), ...args],
    { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'inherit'] });
  return JSON.parse(stdout);
}

// ---------------------------------------------------------------- components (dependencies first)
const art = artLibrary();
setArtChunks(art);
const shared: Component[] = [...RESOURCES.map(resourceArt), icons(), ...art];
const boards = { engine: engineBoard(), efficiency: efficiencyBoard(), plasma: plasmaBoard() };
const faction: Component[] = [
  markers(), rulebook(), reminder(), joinedActions(), fullActions(), supports(), signs(), setupButton(),
  boards.engine, boards.efficiency, boards.plasma, incinerator(),
  workers(), markerSupply(), resourceTokens(), ...resourceSupplies(), flammable(), flammableSupply(),
  units(), buildings(), achievements(), operators(),
];

// Only action cards snap to the action grid: every other piece gets a grid tag of its own (untagged ones snap anywhere).
const GRID_TAG: Partial<Record<Component['kind'], string>> = { token: 'token', board: 'board', card: 'card', book: 'book', bag: 'supply', button: 'button' };
for (const c of faction) if (!c.gridTags && GRID_TAG[c.kind]) c.gridTags = [GRID_TAG[c.kind]!];

rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const created = cli('new', '--out', archive, '--template', 'blank', '--name', GAME.name, '--force');
let n = 0;
for (const c of [...shared, ...faction]) {
  const file = join(work, `${String(++n).padStart(2, '0')}-${c.id}.json`);
  writeFileSync(file, JSON.stringify(c, null, 2));
  cli('generate', '--file', archive, '--template', 'blank', '--data', file);
  console.log(`generated ${c.id} (${c.front.length + c.back.length} layers, ${c.rows.length} rows)`);
}

// ---------------------------------------------------------------- table
type Spawn = { id: string; componentId: string; row: number; x: number; y: number; rotation: number; scale: number; flipped: boolean; holder: null; stack: null; order: number; locked: boolean };
const commands: unknown[] = created.project.players.map((player: { id: string }) => ({ type: 'removePlayer', playerId: player.id }));
const spawn: Spawn[] = [];
const stacks: { ids: string[]; stackId: string }[] = [];
const put = (id: string, componentId: string, row: number, x: number, y: number, extra: Partial<Spawn> = {}) => {
  spawn.push({ id, componentId, row, x, y, rotation: 0, scale: 1, flipped: false, holder: null, stack: null, order: 0, locked: false, ...extra });
  return id;
};

// The action grid. Harnessing actions fill the left half and Incineration actions the right half, Innovation actions
// above Processing ones, with a spine of signs between the halves; Production actions run below both, one copy of each on either side.
// Each cell is one sideways card: a joined action takes its left half, leaving the right half for a supporting action from
// another faction.
const CELL_W = 350, CELL_H = 250, PITCH_X = 400, PITCH_Y = 300, COLS = 5;  // 50 between actions
const rowWidth = (cells: number) => cells * PITCH_X - (PITCH_X - CELL_W);
const HALF = rowWidth(COLS), SPINE = SIGN.w + 60, RIGHT = HALF + SPINE, CX = HALF + SPINE / 2;
const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '-');
const byJoinedFirst = (list: Action[]) => [...list.filter(a => a.slot), ...list.filter(a => !a.slot)];
const copies = (list: Action[]) => byJoinedFirst(list).flatMap(a => Array.from({ length: a.copies }, (_, copy) => ({ a, copy })));
const chunk = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const actionsOf = (module: Module, special = false) => ACTIONS.filter(a => a.module === module && !!a.special === special);
/** One row of cells starting at x0 (left edge) and y (top); returns the piece ids. */
const cellRow = (cells: ReturnType<typeof copies>, x0: number, y: number) => cells.map(({ a, copy }, c) => {
  const x = x0 + c * PITCH_X, cy = y + CELL_H / 2, id = `piece-${slug(a.name)}-${copy + 1}`;
  return a.slot ? put(id, ID.c('joined-actions'), JOINED.indexOf(a), x + CELL_W / 4, cy) : put(id, ID.c('actions'), FULL.indexOf(a), x + CELL_W / 2, cy);
});
const sign = (key: string, cx: number, cy: number) => put(`piece-sign-${key}`, ID.c('signs'), SIGNS.findIndex(s => s.key === key), cx, cy, { locked: true });

const sections: [string, string, string[]][] = [];  // [key, Pieces panel name, piece ids]
// Every cell of the action grid, filled or not, for its snap points: [point group, point id, left edge, top].
const cells: [string, string, number, number][] = [];
const addCells = (group: string, rows: number, x0: number, y: number, columns = COLS, first = 0) => {
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) cells.push([group, `${group}-${r + 1}-${first + c + 1}`, x0 + c * PITCH_X, y + r * PITCH_Y]);
};
type Cells = ReturnType<typeof copies>;
const BAND_GAP = 140;  // the space between action types (Innovation, Processing, Production)
let top = 0;
/**
 * A band of rows with the same cells as every other: five on each side of the spine. The left cards hug the spine from
 * the left and the right cards start at it; the band's sign sits in the spine, halfway down.
 */
const band = (key: string, leftCards: Cells, rightCards: Cells) => {
  const left = chunk(leftCards, COLS), right = chunk(rightCards, COLS), rows = Math.max(left.length, right.length), y = top;
  const placed = {
    left: left.flatMap((row, r) => cellRow(row, HALF - rowWidth(row.length), y + r * PITCH_Y)),
    right: right.flatMap((row, r) => cellRow(row, RIGHT, y + r * PITCH_Y)),
  };
  sign(key, CX, y + (rows * PITCH_Y - (PITCH_Y - CELL_H)) / 2);
  top += rows * PITCH_Y + BAND_GAP;
  return { ...placed, rows, y };
};
sign('harnessing', HALF / 2, top + SIGN.h / 2);
sign('incineration', RIGHT + HALF / 2, top + SIGN.h / 2);
top += SIGN.h + 24;
for (const [key, special] of [['innovation', true], ['processing', false]] as const) {
  const { left, right, rows, y } = band(key, copies(actionsOf('harnessing', special)), copies(actionsOf('incineration', special)));
  const name = TYPES[key].title;
  sections.push([`harnessing-${key}`, `Harnessing ${name} actions`, left], [`incineration-${key}`, `Incineration ${name} actions`, right]);
  addCells(`harnessing-${key}`, rows, 0, y);
  addCells(`incineration-${key}`, rows, RIGHT, y);
}
// Production actions below both: one copy of each card on either side of the spine (the first copies on the left).
const production = copies(actionsOf('production'));
const prod = band('production', production.filter(c => c.copy % 2 === 0), production.filter(c => c.copy % 2 === 1));
sections.push(['production', 'Production actions', [...prod.left, ...prod.right]]);
addCells('production', prod.rows, 0, prod.y);
addCells('production', prod.rows, RIGHT, prod.y, COLS, COLS);
// The Setup button (the Setup script) in the spine, between the Harnessing and Incineration signs.
put('piece-setup', ID.c('setup'), 0, CX, SIGN.h / 2, { locked: true });
const gridBottom = top - BAND_GAP - (PITCH_Y - CELL_H);

// Boards under their half: Engine and Efficiency under the Harnessing actions, the two Incinerators (side by side, as
// wide as the Engine board) and the Plasma board below them under the Incineration actions, all locked. The supplies
// stand in the spine. The Incinerators start at the spine and may reach past the action grid on the right.
const boardsTop = gridBottom + 260;  // the boards keep well clear of the action grid
const at = (c: Component, x: number, y: number) => ({ x, y, w: c.width, h: c.height });
const engine = at(boards.engine, (HALF - boards.engine.width) / 2, boardsTop);
const efficiency = at(boards.efficiency, (HALF - boards.efficiency.width) / 2, engine.y + engine.h + 40);
const INC_COLS = 2, INC_GAP_X = 40, INC_GAP_Y = 30, incBlock = INC_COLS * INC.w + (INC_COLS - 1) * INC_GAP_X, rightW = Math.max(HALF, incBlock);
const incLeft = RIGHT + (rightW - incBlock) / 2;
const INCINERATORS = 2;
const incinerators = Array.from({ length: INCINERATORS }, (_, i) => ({ x: incLeft + (i % INC_COLS) * (INC.w + INC_GAP_X), y: boardsTop + Math.floor(i / INC_COLS) * (INC.h + INC_GAP_Y) }));
const plasma = at(boards.plasma, RIGHT + (rightW - boards.plasma.width) / 2, incinerators.at(-1)!.y + INC.h + 40);
for (const [id, b] of [['engine', engine], ['efficiency', efficiency], ['plasma', plasma]] as const) put(`piece-${id}-board`, ID.c(id), 0, b.x + b.w / 2, b.y + b.h / 2, { locked: true });
const TABLE_W = RIGHT + rightW;
incinerators.forEach((b, i) => put(`piece-incinerator-${i + 1}`, ID.c('incinerator'), 0, b.x + INC.w / 2, b.y + INC.h / 2, { locked: true }));
const SUPPLIES = [...RESOURCES.map(r => r.key), 'flammable'];
SUPPLIES.forEach((key, i) => {
  const alone = i === SUPPLIES.length - 1 && i % 2 === 0;
  commands.push({ type: 'addBag', stackId: `bag-${key}`, componentId: ID.g(`supply-${key}`), x: alone ? CX : CX + (i % 2 ? 70 : -70), y: boardsTop + 62 + Math.floor(i / 2) * 150 });
});

// Where the Setup button puts the faction's markers: 0 of the Engine, Efficiency and Plasma tracks and of every
// Incinerator's Heat track, relative to the centre of each board (the table starts without them).
const MARKER_STARTS = [
  ...[ID.c('engine'), ID.c('efficiency'), ID.c('plasma')].map((board, i) => {
    const b = [boards.engine, boards.efficiency, boards.plasma][i], cell = trackCell(0);
    return { board, dx: cell.x - b.width / 2, dy: cell.y - b.height / 2 };
  }),
  { board: ID.c('incinerator'), dx: heatCell(0).x - INC.w / 2, dy: heatCell(0).y - INC.h / 2 },
];

// Supporting-action decks (face down, by rarity), reminder card and rulebook in a row under the Engine and Efficiency boards.
const rulesTop = efficiency.y + efficiency.h + 90;
const DECK_PITCH = 210, decksWidth = 2 * DECK_PITCH + 175;
let rx = (HALF - (decksWidth + 60 + 280 + 60 + 420)) / 2;
RARITIES.forEach((rarity, d) => {
  const deck = SUPPORTS.flatMap((s, row) => s.rarity === rarity ? Array.from({ length: s.copies }, (_, copy) =>
    put(`piece-support-${slug(s.name)}-${copy + 1}`, ID.c('supports'), row, rx + d * DECK_PITCH + 175 / 2, rulesTop + 125, { flipped: true })) : []);
  stacks.push({ stackId: `stack-supports-${rarity}`, ids: deck });
});
rx += decksWidth + 60;
put('piece-reminder', ID.c('reminder'), 0, rx + 140, rulesTop + 200);
rx += 280 + 60;
put('piece-rulebook', ID.c('rulebook'), 0, rx + 210, rulesTop + 300);

// One seat: a faction is played by one player. Its 16 workers (a placeholder until the core rules set a number) wait in a
// stack and its markers in an endless bag, on either side of the seat.
const seatsTop = Math.max(rulesTop + 600, plasma.y + plasma.h, boardsTop + Math.ceil(SUPPLIES.length / 2) * 150) + 100;
const WORKERS = 16, SEAT = { id: `seat-${FACTION.key}`, x: TABLE_W / 2 };
stacks.push({ stackId: 'stack-workers', ids: Array.from({ length: WORKERS }, (_, w) => put(`piece-worker-${w + 1}`, ID.c('workers'), 0, SEAT.x - 110, seatsTop)) });
commands.push({ type: 'addBag', stackId: `bag-${FACTION.key}-markers`, componentId: ID.g(`supply-${FACTION.key}-markers`), x: SEAT.x + 110, y: seatsTop });
commands.push({ type: 'player', player: { id: SEAT.id, owner: 'local', name: FACTION.name, color: FACTION.secondary, x: SEAT.x, y: seatsTop + 150, rotation: 0 } });

commands.push({ type: 'spawn', instances: spawn });
stacks.forEach(s => commands.push({ type: 'stack', ...s }));

// The action grid as three points grids, one per card type, each taking only its own cards: whole actions snap to the
// middle of a cell, joined actions to its left half and supporting actions to its right half. Their colours are 40%
// opaque, so the grid stays faint under the cards.
const pointGroups = [...new Set(cells.map(c => c[0]))].map(id => ({ id, name: sections.find(s => s[0] === id)?.[1] ?? id, parent: null }));
const actionGrid = (id: string, name: string, tag: string, at: number, color: string) => commands.push({ type: 'grid', grid: {
  id, name, shape: 'points', visible: true, snap: true, size: 50, offsetX: 0, offsetY: 0, radius: 120, color,
  filter: { anyOf: [{ has: [tag], lacks: [] }] }, pointGroups,
  points: cells.map(([group, point, x, y]) => ({ id: point, x: x + at, y: y + CELL_H / 2, group })),
} });
actionGrid('grid-actions', 'Action grid · actions', 'action', CELL_W / 2, '#E39A5F66');
actionGrid('grid-joined-actions', 'Action grid · joined actions', 'joined action', CELL_W / 4, '#7FC4C966');
actionGrid('grid-supports', 'Action grid · supporting actions', 'supporting action', CELL_W * 3 / 4, '#C9D3DC66');
// The first grid command turns the template's old table grid into a layer of its own; the table needs only the above.
commands.push({ type: 'removeGrid', id: 'grid' });
// The script gets the marker and its starting places from the build, ahead of src/setup.lua.
const lua = (value: unknown): string => Array.isArray(value) ? `{ ${value.map(lua).join(', ')} }`
  : value && typeof value === 'object' ? `{ ${Object.entries(value).map(([k, v]) => `${k} = ${lua(v)}`).join(', ')} }` : JSON.stringify(value);
const prelude = `-- Generated by build.ts.\nlocal MARKER = ${lua(ID.c('markers'))}\nlocal MARKER_STARTS = ${lua(MARKER_STARTS)}\n\n`;
commands.push({ type: 'script', script: { id: 'script-setup', name: 'Setup', source: prelude + readFileSync(join(here, 'src/setup.lua'), 'utf8') } });

// Pieces panel groups (a group is made around existing pieces or groups, so children come first). Every piece is in one.
const ids = (prefix: string) => spawn.map(i => i.id).filter(id => id.startsWith(prefix));
const members = new Map<string, string[]>();  // group id: its pieces, subgroups' included
const group = (id: string, name: string, pieces: string[], groups: string[] = []) => {
  commands.push({ type: 'createGroup', id, name, ids: pieces, groups });
  members.set(id, [...pieces, ...groups.flatMap(g => members.get(g)!)]);
};
const sectionOrder = ['harnessing-innovation', 'harnessing-processing', 'incineration-innovation', 'incineration-processing', 'production'];
sectionOrder.forEach(key => { const [, name, pieces] = sections.find(s => s[0] === key)!; group(`group-grid-${key}`, name, pieces); });
group('group-grid', 'Action grid', ids('piece-sign-'), sectionOrder.map(key => `group-grid-${key}`));
group('group-incinerators', 'Incinerators', ids('piece-incinerator-'));
group('group-boards', 'Boards', ['piece-engine-board', 'piece-efficiency-board', 'piece-plasma-board'], ['group-incinerators']);
group('group-supports', 'Supporting actions', ids('piece-support-'));
group('group-supply', 'Supply', SUPPLIES.map(key => `bag-${key}-1`));
group('group-rules', 'Rules and setup', ['piece-reminder', 'piece-rulebook', 'piece-setup']);
group(`group-${FACTION.key}`, `${FACTION.name} player`, [...ids('piece-worker-'), `bag-${FACTION.key}-markers-1`]);
// The table order, bottom first: boards, the action grid, supporting actions, rules, supplies, and the player's workers
// and markers on top, so a card never covers them. Order locks keep it: picking a piece up doesn't raise its group.
// Markers the Setup button or a player takes from the bag come in on top.
const LAYERS = ['group-boards', 'group-grid', 'group-supports', 'group-rules', 'group-supply', `group-${FACTION.key}`];
LAYERS.slice(1).forEach((id, i) => commands.push({ type: 'arrangePieces', parent: null, ids: [], groups: [id], target: members.get(LAYERS[i])!, position: 'above' }));
commands.push({ type: 'lockGroups', ids: LAYERS, locked: true, order: true });
// Library: the faction first, shared icons and art last.
let last = faction.at(-1)!.id;
for (const c of shared) { commands.push({ type: 'reorderComponent', id: c.id, targetId: last, position: 'after' }); last = c.id; }
commands.push({ type: 'settings', patch: { turns: true, turn: 0, grid: false } });
const commandFile = join(work, 'table-setup.commands.json');
writeFileSync(commandFile, JSON.stringify(commands, null, 2));
cli('apply', '--file', archive, '--commands', commandFile);

const portable = readPortableZip(readFileSync(archive));
if (portable.kind !== 'archive') throw new Error('Expected the generated project archive.');
const saved = portable.archive;
saved.projects[0].description = `${FACTION.name}: ${FACTION.theme} The first faction of ${GAME.name}, a game built only from faction expansions.`;
writeFileSync(archive, createPortableZip(saved));
writeFileSync(join(here, 'scraps.tablecraft.json'), JSON.stringify(saved, null, 2) + '\n');
console.log(JSON.stringify(cli('validate', '--file', archive)));
console.log(`components: ${saved.projects[0].components.length}, pieces: ${saved.projects[0].instances.length}, size: ${(JSON.stringify(saved).length / 1e6).toFixed(2)} MB`);
if (process.argv.includes('--zip')) writeFileSync(join(here, 'scraps.tablecraft.zip'), readFileSync(archive));
rmSync(work, { recursive: true, force: true });

// ---------------------------------------------------------------- the live room
const room = process.env.TABLECRAFT_ROOM ?? envFile(join(here, '.env')).TABLECRAFT_ROOM;
if (room) await rebuildRoom(room, saved.projects[0]);
else console.log('No room: set TABLECRAFT_ROOM (or games/scraps/.env) to a hosted table\'s MCP address to rebuild it.');

function envFile(file: string): Record<string, string> {
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, 'utf8').split(/\r?\n/).flatMap(line => {
    const match = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    return match ? [[match[1], match[2]]] : [];
  }));
}

/** Runs one of the room's AI tools (see src/agent.ts) through its MCP route. */
async function roomTool(url: string, name: string, args: object): Promise<any> {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  if (!response.ok) throw new Error(`The room answered ${name} with ${response.status}: ${await response.text()}`);
  const reply = await response.json() as { result?: { isError?: boolean; content?: { text: string }[] }; error?: { message: string } };
  const text = reply.result?.content?.[0]?.text ?? '';
  if (reply.error || reply.result?.isError) throw new Error(`The room refused ${name}: ${reply.error?.message ?? text}`);
  return JSON.parse(text);
}

/**
 * Rebuilds the room's table in place, as the ZIP import would make it: the components that changed (dependencies first),
 * then one batch, applied completely or not at all, that clears the table, drops what the build no longer makes and
 * replays the table commands above. Hands keep their cards. A player sitting in a seat the build doesn't make moves to
 * the faction's seat first (move_player) while it is empty, so the build's seats end up the only ones: empty seats the
 * build doesn't make are removed. The tools can't edit a taken seat, so if the faction's seat is taken somewhere else,
 * its workers and markers move to wherever it is.
 */
async function rebuildRoom(url: string, built: Project) {
  let current = await roomTool(url, 'get_state', { detail: 'project' }) as Project;
  const seatIds = new Set(built.players.map(seat => seat.id));
  const dry = process.argv.includes('--dry');
  for (const sitting of dry ? [] : current.players.filter(seat => seat.owner && !seatIds.has(seat.id))) {
    let free = current.players.find(seat => seatIds.has(seat.id) && !seat.owner);
    // A seat the room doesn't have yet (a renamed faction's) is added, empty, to move them into.
    const missing = built.players.find(seat => !current.players.some(item => item.id === seat.id));
    if (!free && missing) {
      await roomTool(url, 'apply_commands', { commands: [{ type: 'player', player: { ...missing, owner: '' } }] });
      free = missing;
    }
    if (!free) break;
    await roomTool(url, 'move_player', { from: sitting.id, to: free.id });
    console.log(`room: moved ${sitting.name} from ${sitting.id} to ${free.id}`);
    current = await roomTool(url, 'get_state', { detail: 'project' }) as Project;
  }
  // Compares with sorted keys: the room may store a component's fields in another order.
  const sorted = (_key: string, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value;
  const same = (a: unknown, b: unknown) => JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
  const generated = [...shared, ...faction].map(c => c.id), rank = (id: string) => (generated.indexOf(id) + 1 || Infinity);
  const changed = [...built.components].sort((a, b) => rank(a.id) - rank(b.id))
    .filter(c => !same(current.components.find(item => item.id === c.id), c));
  // Large changes go in several steps of up to about 400 KB; the last one goes with the table.
  const batches: object[][] = [[]];
  let bytes = 0;
  for (const component of changed) {
    const size = JSON.stringify(component).length;
    if (bytes + size > 400_000 && batches.at(-1)!.length) { batches.push([]); bytes = 0; }
    batches.at(-1)!.push({ type: 'component', component });
    bytes += size;
  }
  if (!dry && batches.length > 1) {
    for (const batch of batches.slice(0, -1)) await roomTool(url, 'apply_commands', { commands: batch });
    // Those changes can add pieces (a bag that now hands out another component makes a new one): read the table again.
    current = await roomTool(url, 'get_state', { detail: 'project' }) as Project;
  }

  const table: object[] = [];
  // Bags first (an infinite bag puts its piece back while it stands), then every table piece, which empties the groups.
  for (const record of current.stacks ?? []) table.push({ type: 'unpersistStack', stackId: record.id });
  const pieces = current.instances.filter(item => !item.holder).map(item => item.id);
  if (pieces.length) table.push({ type: 'delete', ids: pieces });
  table.push(...batches.at(-1)!);
  for (const grid of current.grids ?? []) if (!built.grids?.some(item => item.id === grid.id)) table.push({ type: 'removeGrid', id: grid.id });
  // A component can't go while another uses it (a bag handing it out, a design nesting it), so users go first.
  let dropped = current.components.filter(c => c.id.startsWith('sc-') && !built.components.some(item => item.id === c.id));
  while (dropped.length) {
    const unused = dropped.filter(c => !dropped.some(other => other !== c && JSON.stringify(other).includes(`"${c.id}"`)));
    const next = unused.length ? unused : dropped;  // a cycle: let the room say what blocks it
    for (const c of next) table.push({ type: 'removeComponent', id: c.id });
    dropped = dropped.filter(c => !next.includes(c));
  }
  const seats = new Map(current.players.map(seat => [seat.id, seat]));
  const planned = (commands as { type: string; player?: { id: string; x: number; y: number } }[]).filter(c => c.type === 'player').map(c => c.player!);
  const taken = current.players.find(seat => seat.owner && planned.some(p => p.id === seat.id));
  const at = planned.find(p => p.id === taken?.id);
  const dx = taken && at ? taken.x - at.x : 0, dy = taken && at ? taken.y - at.y : 0;
  const own = (id: string) => id.startsWith('piece-worker-');
  for (const command of commands as { type: string; [key: string]: any }[]) {
    if (command.type === 'removePlayer') continue;
    // Only a room still on the old single grid turns it into the layer this removes.
    if (command.type === 'removeGrid' && current.grids) continue;
    if (command.type === 'player') {
      // A seat a player has taken stays as it is; the tools may only move empty seats, and add seats left empty.
      const seat = seats.get(command.player.id);
      if (!seat) table.push({ ...command, player: { ...command.player, owner: '' } });
      else if (!seat.owner) table.push({ type: 'player', player: { ...seat, name: command.player.name, color: command.player.color, x: command.player.x, y: command.player.y, rotation: command.player.rotation } });
      continue;
    }
    if (command.type === 'spawn' && (dx || dy)) {
      table.push({ ...command, instances: command.instances.map((item: Spawn) => own(item.id) ? { ...item, x: item.x + dx, y: item.y + dy } : item) });
      continue;
    }
    if (command.type === 'addBag' && command.stackId === `bag-${FACTION.key}-markers` && (dx || dy)) {
      table.push({ ...command, x: command.x + dx, y: command.y + dy });
      continue;
    }
    table.push(command);
  }
  for (const seat of current.players) if (!seat.owner && !planned.some(p => p.id === seat.id)) table.push({ type: 'removePlayer', playerId: seat.id });
  table.push({ type: 'projectInfo', description: built.description });
  if (dry) {
    writeFileSync(join(tmpdir(), 'scraps-room-batch.json'), JSON.stringify(table, null, 2));
    console.log(`room: dry run, batch of ${table.length} commands in ${join(tmpdir(), 'scraps-room-batch.json')}`);
    return;
  }
  const result = await roomTool(url, 'apply_commands', { commands: table });
  console.log(`room: ${changed.length} components updated, ${pieces.length} pieces replaced by ${built.instances.length} (${result.applied} commands)`);
}
