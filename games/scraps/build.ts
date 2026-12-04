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
  rulebook, setArtChunks, SIGN, SIGNS, signs, supports, trackCell, units, workers,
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
  rulebook(), reminder(), joinedActions(), fullActions(), supports(), signs(),
  boards.engine, boards.engineering, boards.plasma, incinerator(),
  resourceTokens(), ...resourceSupplies(), flammable(), flammableSupply(),
  units(), buildings(), achievements(), operators(),
];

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
  sign(band, CX, top + (rows * PITCH_Y - (PITCH_Y - CELL_H)) / 2);
  top += rows * PITCH_Y + 40;
}
top += 10;
sign('production', CX, top + SIGN.h / 2);
top += SIGN.h + 24;
sections.push(['production', 'Production actions', chunk(copies(actionsOf('production')), COLS * 2).flatMap(row => {
  const placed = cellRow(row, CX - rowWidth(row.length) / 2, top);
  top += PITCH_Y;
  return placed;
})]);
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
group('group-rules', 'Rules', ['piece-reminder', 'piece-rulebook']);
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
