// Builds the portable ZIP through the Tablecraft CLI, and a JSON copy for the contact sheet.
// Run from the repository root:  npx tsx games/scraps/build.ts
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Component } from '../../src/domain';
import { createPortableZip, readPortableZip } from '../../src/portable';
import {
  ID, INC, achievements, artLibrary, buildings, engineBoard, engineeringBoard, flammable, flammableSupply, fullActions, gold, goldSupply,
  heatCell, icons, incinerator, joinedActions, operators, playerTokens, plasmaBoard, reminder, resourceArt, resourceSupplies, resourceTokens,
  rulebook, setArtChunks, SIGN, SIGNS, signs, socketButton, supports, trackCell, units, workers,
} from './src/components';
import { ACTIONS, FACTION, FULL, GAME, JOINED, PLAYER_COLORS, RARITIES, RESOURCES, SUPPORTS, type Action, type Module } from './src/content';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const archive = join(here, 'scraps.tablecraft.zip');
const work = join(tmpdir(), 'scraps-build');  // per-component JSON handed to the CLI

function cli(...args: string[]): any {
  const stdout = execFileSync(process.execPath, [join(repo, 'node_modules/tsx/dist/cli.mjs'), join(repo, 'scripts/tablecraft.ts'), ...args],
    { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'inherit'] });
  return JSON.parse(stdout);
}

// ---------------------------------------------------------------- components (dependencies first)
const art = artLibrary();
setArtChunks(art);
const shared: Component[] = [...RESOURCES.map(resourceArt), icons(), ...art];
const general: Component[] = [workers(), playerTokens(), gold(), goldSupply()];
const boards = { engine: engineBoard(), engineering: engineeringBoard(), plasma: plasmaBoard() };
const faction: Component[] = [
  rulebook(), reminder(), joinedActions(), fullActions(), supports(), signs(), socketButton(),
  boards.engine, boards.engineering, boards.plasma, incinerator(),
  resourceTokens(), ...resourceSupplies(), flammable(), flammableSupply(),
  units(), buildings(), achievements(), operators(),
];

// Only action cards snap to the action grid: every other piece gets a grid tag of its own (untagged ones snap anywhere).
const GRID_TAG: Partial<Record<Component['kind'], string>> = { token: 'token', board: 'board', card: 'card', book: 'book', bag: 'supply', button: 'button' };
for (const c of [...general, ...faction]) if (!c.gridTags && GRID_TAG[c.kind]) c.gridTags = [GRID_TAG[c.kind]!];

rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const created = cli('new', '--out', archive, '--template', 'blank', '--name', GAME.name, '--force');
let n = 0;
for (const c of [...shared, ...general, ...faction]) {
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

// The action grid. Engineering actions fill the left half and Incineration actions the right half, special actions above
// base ones, with a spine of signs between the halves; Production actions run in a centred row below both. Each cell is
// one sideways card: a joined action takes its left half, leaving the right half for a supporting action from another faction.
const CELL_W = 350, CELL_H = 250, PITCH_X = 370, PITCH_Y = 270, COLS = 5;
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
const addCells = (group: string, rows: number, x0: number, y: number, columns = COLS) => {
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) cells.push([group, `${group}-${r + 1}-${c + 1}`, x0 + c * PITCH_X, y + r * PITCH_Y]);
};
let top = 0;
sign('engineering', HALF / 2, top + SIGN.h / 2);
sign('incineration', RIGHT + HALF / 2, top + SIGN.h / 2);
top += SIGN.h + 24;
for (const [band, special] of [['special', true], ['base', false]] as const) {
  // Each half hugs the spine: the left half's rows end at it, the right half's rows start at it.
  const left = chunk(copies(actionsOf('engineering', special)), COLS), right = chunk(copies(actionsOf('incineration', special)), COLS);
  const rows = Math.max(left.length, right.length);
  sections.push([`engineering-${band}`, `Engineering ${band} actions`, left.flatMap((row, r) => cellRow(row, HALF - rowWidth(row.length), top + r * PITCH_Y))]);
  sections.push([`incineration-${band}`, `Incineration ${band} actions`, right.flatMap((row, r) => cellRow(row, RIGHT, top + r * PITCH_Y))]);
  addCells(`engineering-${band}`, rows, 0, top);
  addCells(`incineration-${band}`, rows, RIGHT, top);
  sign(band, CX, top + (rows * PITCH_Y - (PITCH_Y - CELL_H)) / 2);
  top += rows * PITCH_Y + 40;
}
top += 10;
sign('production', CX, top + SIGN.h / 2);
top += SIGN.h + 24;
// Production rows are twice as wide, centred under both halves; their actions sit in the middle cells.
const PROD_COLS = COLS * 2, prodLeft = CX - rowWidth(PROD_COLS) / 2;
sections.push(['production', 'Production actions', chunk(copies(actionsOf('production')), PROD_COLS).flatMap(row => {
  const placed = cellRow(row, prodLeft + Math.floor((PROD_COLS - row.length) / 2) * PITCH_X, top);
  addCells('production', 1, prodLeft, top, PROD_COLS);
  top += PITCH_Y;
  return placed;
})]);
// The Fill sockets button (the Setup script) in the spine, between the Engineering and Incineration signs.
put('piece-fill-sockets', ID.c('fill-sockets'), 0, CX, SIGN.h / 2, { locked: true });
const gridBottom = top - (PITCH_Y - CELL_H);

// Boards under their half: Engine and Engineering under the Engineering actions, Plasma and the six Incinerators (two
// columns, as wide as the Engine board) under the Incineration actions, all locked. The supplies stand in the spine.
// The Incinerators start at the spine and may reach past the action grid on the right.
const boardsTop = gridBottom + 90;
const at = (c: Component, x: number, y: number) => ({ x, y, w: c.width, h: c.height });
const engine = at(boards.engine, (HALF - boards.engine.width) / 2, boardsTop);
const engineering = at(boards.engineering, (HALF - boards.engineering.width) / 2, engine.y + engine.h + 40);
const INC_COLS = 2, INC_GAP_X = 40, INC_GAP_Y = 30, incBlock = INC_COLS * INC.w + (INC_COLS - 1) * INC_GAP_X, rightW = Math.max(HALF, incBlock);
const plasma = at(boards.plasma, RIGHT + (rightW - boards.plasma.width) / 2, boardsTop);
for (const [id, b] of [['engine', engine], ['engineering', engineering], ['plasma', plasma]] as const) put(`piece-${id}-board`, ID.c(id), 0, b.x + b.w / 2, b.y + b.h / 2, { locked: true });
const incLeft = RIGHT + (rightW - incBlock) / 2, incTop = plasma.y + plasma.h + 40;
const incinerators = Array.from({ length: 6 }, (_, i) => ({ x: incLeft + (i % INC_COLS) * (INC.w + INC_GAP_X), y: incTop + Math.floor(i / INC_COLS) * (INC.h + INC_GAP_Y) }));
const TABLE_W = RIGHT + rightW;
incinerators.forEach((b, i) => put(`piece-incinerator-${i + 1}`, ID.c('incinerator'), 0, b.x + INC.w / 2, b.y + INC.h / 2, { locked: true }));
const SUPPLIES = [...RESOURCES.map(r => r.key), 'flammable', 'gold'];
SUPPLIES.forEach((key, i) => {
  const alone = i === SUPPLIES.length - 1 && i % 2 === 0;
  commands.push({ type: 'addBag', stackId: `bag-${key}`, componentId: ID.g(`supply-${key}`), x: alone ? CX : CX + (i % 2 ? 70 : -70), y: boardsTop + 62 + Math.floor(i / 2) * 150 });
});

// Seats: the first four player colours. Player tokens start on 0 of every track; workers wait by the seat.
const SEATS = PLAYER_COLORS.slice(0, 4);
const tokenOffset = (i: number) => ({ x: (i % 2 ? 1 : -1) * 15, y: (i < 2 ? -1 : 1) * 15 });
SEATS.forEach((seat, i) => {
  const o = tokenOffset(i), key = seat.name.toLowerCase();
  for (const [track, b] of [['engine', engine], ['engineering', engineering], ['plasma', plasma]] as const) {
    const cell = trackCell(0);
    put(`piece-${key}-${track}`, ID.g('player-tokens'), i, b.x + cell.x + o.x, b.y + cell.y + o.y);
  }
  const heat = heatCell(0), inc = incinerators[i];
  put(`piece-${key}-heat`, ID.g('player-tokens'), i, inc.x + heat.x + o.x, inc.y + heat.y + o.y);
});

// Supporting-action decks (face down, by rarity), reminder card and rulebook in a row under the Engineering boards.
const rulesTop = engineering.y + engineering.h + 90;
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

// Seats along the bottom, each with four workers (worker count is a placeholder until the core rules set it).
const seatsTop = Math.max(rulesTop + 600, incinerators.at(-1)!.y + INC.h, boardsTop + Math.ceil(SUPPLIES.length / 2) * 150) + 100;
SEATS.forEach((seat, i) => {
  const cx = TABLE_W / 8 + i * TABLE_W / 4, key = seat.name.toLowerCase();
  for (let w = 0; w < 4; w++) put(`piece-${key}-worker-${w + 1}`, ID.g('workers'), i, cx - 75 + w * 50, seatsTop);
  commands.push({ type: 'player', player: { id: `seat-${key}`, owner: 'local', name: seat.name, color: seat.color, x: cx, y: seatsTop + 120, rotation: 0 } });
});

commands.push({ type: 'spawn', instances: spawn });
stacks.forEach(s => commands.push({ type: 'stack', ...s }));

// The action grid as three points grids, one per card type, each taking only its own cards: whole actions snap to the
// middle of a cell, joined actions to its left half and supporting actions to its right half.
const pointGroups = [...new Set(cells.map(c => c[0]))].map(id => ({ id, name: sections.find(s => s[0] === id)?.[1] ?? id, parent: null }));
const actionGrid = (id: string, name: string, tag: string, at: number, color: string) => commands.push({ type: 'grid', grid: {
  id, name, shape: 'points', visible: true, snap: true, size: 50, offsetX: 0, offsetY: 0, radius: 120, color,
  filter: { anyOf: [{ has: [tag], lacks: [] }] }, pointGroups,
  points: cells.map(([group, point, x, y]) => ({ id: point, x: x + at, y: y + CELL_H / 2, group })),
} });
actionGrid('grid-actions', 'Action grid · actions', 'action', CELL_W / 2, '#E39A5F');
actionGrid('grid-joined-actions', 'Action grid · joined actions', 'joined action', CELL_W / 4, '#7FC4C9');
actionGrid('grid-supports', 'Action grid · supporting actions', 'supporting action', CELL_W * 3 / 4, '#C9D3DC');
// The first grid command turns the template's old table grid into a layer of its own; the table needs only the above.
commands.push({ type: 'removeGrid', id: 'grid' });
commands.push({ type: 'script', script: { id: 'script-setup', name: 'Setup', source: readFileSync(join(here, 'src/setup.lua'), 'utf8') } });

// Pieces panel groups (a group is made around existing pieces or groups, so children come first).
const ids = (prefix: string) => spawn.map(i => i.id).filter(id => id.startsWith(prefix));
const group = (id: string, name: string, pieces: string[], groups: string[] = []) => commands.push({ type: 'createGroup', id, name, ids: pieces, groups });
const sectionOrder = ['engineering-special', 'engineering-base', 'incineration-special', 'incineration-base', 'production'];
sectionOrder.forEach(key => { const [, name, pieces] = sections.find(s => s[0] === key)!; group(`group-grid-${key}`, name, pieces); });
group('group-grid', 'Action grid', ids('piece-sign-'), sectionOrder.map(key => `group-grid-${key}`));
group('group-incinerators', 'Incinerators', ids('piece-incinerator-'));
group('group-boards', 'Boards', ['piece-engine-board', 'piece-engineering-board', 'piece-plasma-board'], ['group-incinerators']);
group('group-supports', 'Supporting actions', ids('piece-support-'));
group('group-supply', 'Supply', SUPPLIES.map(key => `bag-${key}-1`));
group('group-rules', 'Rules and setup', ['piece-reminder', 'piece-rulebook', 'piece-fill-sockets']);
SEATS.forEach(seat => group(`group-${seat.name.toLowerCase()}`, `${seat.name} player`, ids(`piece-${seat.name.toLowerCase()}-`)));
// Library: the faction first, player pieces next, shared icons and art last.
let last = faction.at(-1)!.id;
for (const c of [...general, ...shared]) { commands.push({ type: 'reorderComponent', id: c.id, targetId: last, position: 'after' }); last = c.id; }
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
rmSync(work, { recursive: true, force: true });
