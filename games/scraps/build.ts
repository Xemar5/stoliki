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
  rulebook, setArtChunks, supports, trackCell, units, workers,
} from './src/components';
import { ACTIONS, FACTION, FULL, GAME, JOINED, PLAYER_COLORS, RARITIES, RESOURCES, SUPPORTS, type Action } from './src/content';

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
  rulebook(), reminder(), joinedActions(), fullActions(), supports(),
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

// The action grid: cells of one sideways card, special actions on top, then Engineering, Incineration and Production.
// A joined action takes the left half of its cell; the right half is left for a supporting action from another faction.
const CELL_W = 350, CELL_H = 250, PITCH_X = 370, PITCH_Y = 270;
const copies = (list: Action[]) => list.flatMap(a => Array.from({ length: a.copies }, (_, copy) => ({ a, copy })));
const byJoinedFirst = (list: Action[]) => [...list.filter(a => a.slot), ...list.filter(a => !a.slot)];
const gridRows = [
  byJoinedFirst(ACTIONS.filter(a => a.special)),
  byJoinedFirst(ACTIONS.filter(a => !a.special && a.module === 'engineering')),
  byJoinedFirst(ACTIONS.filter(a => !a.special && a.module === 'incineration')),
  ACTIONS.filter(a => a.module === 'production'),
].map(copies);
const gridIds = gridRows.map((cells, r) => cells.map(({ a, copy }, c) => {
  const x = c * PITCH_X, y = r * PITCH_Y + CELL_H / 2, key = a.name.toLowerCase().replace(/[^a-z]+/g, '-');
  return a.slot ? put(`piece-${key}-${copy + 1}`, ID.c('joined-actions'), JOINED.indexOf(a), x + CELL_W / 4, y)
    : put(`piece-${key}-${copy + 1}`, ID.c('actions'), FULL.indexOf(a), x + CELL_W / 2, y);
}));
const gridBottom = gridRows.length * PITCH_Y;

// Boards: Engine, Engineering and Plasma in a row, the six Incinerators below.
const boardsTop = gridBottom + 60;
const place = (c: Component, x: number) => ({ x, y: boardsTop, w: c.width, h: c.height });
const engine = place(boards.engine, 0);
const engineering = place(boards.engineering, engine.x + engine.w + 60);
const plasma = place(boards.plasma, engineering.x + engineering.w + 60);
for (const [id, b] of [['engine', engine], ['engineering', engineering], ['plasma', plasma]] as const) put(`piece-${id}-board`, ID.c(id), 0, b.x + b.w / 2, b.y + b.h / 2, { locked: true });
const incTop = boardsTop + engineering.h + 50;
const incinerators = Array.from({ length: 6 }, (_, i) => ({ x: i * (INC.w + 40), y: incTop }));
incinerators.forEach((b, i) => put(`piece-incinerator-${i + 1}`, ID.c('incinerator'), 0, b.x + INC.w / 2, b.y + INC.h / 2));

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
  put(`piece-${key}-heat`, ID.g('player-tokens'), i, inc.x + heat.x, inc.y + heat.y);
});

// Supplies, supporting-action decks (face down, by rarity), reminder card and rulebook.
const supplyTop = incTop + INC.h + 80;
[...RESOURCES.map(r => r.key), 'flammable', 'gold'].forEach((key, i) =>
  commands.push({ type: 'addBag', stackId: `bag-${key}`, componentId: ID.g(`supply-${key}`), x: 70 + i * 150, y: supplyTop + 62 }));
RARITIES.forEach((rarity, d) => {
  const ids = SUPPORTS.flatMap((s, row) => s.rarity === rarity ? Array.from({ length: s.copies }, (_, copy) =>
    put(`piece-support-${s.name.toLowerCase().replace(/[^a-z]+/g, '-')}-${copy + 1}`, ID.c('supports'), row, 1150 + d * 210, supplyTop + 125, { flipped: true })) : []);
  stacks.push({ stackId: `stack-supports-${rarity}`, ids });
});
put('piece-reminder', ID.c('reminder'), 0, 1880, supplyTop + 200);
put('piece-rulebook', ID.c('rulebook'), 0, 2260, supplyTop + 300);

// Seats along the bottom, each with four workers (worker count is a placeholder until the core rules set it).
const seatsTop = supplyTop + 640;
SEATS.forEach((seat, i) => {
  const cx = 400 + i * 800, key = seat.name.toLowerCase();
  for (let w = 0; w < 4; w++) put(`piece-${key}-worker-${w + 1}`, ID.g('workers'), i, cx - 75 + w * 50, seatsTop);
  commands.push({ type: 'player', player: { id: `seat-${key}`, owner: 'local', name: seat.name, color: seat.color, x: cx, y: seatsTop + 120, rotation: 0 } });
});

commands.push({ type: 'spawn', instances: spawn });
stacks.forEach(s => commands.push({ type: 'stack', ...s }));

// Pieces panel groups (a group is made around existing pieces or groups, so children come first).
const ids = (prefix: string) => spawn.map(i => i.id).filter(id => id.startsWith(prefix));
const group = (id: string, name: string, pieces: string[], groups: string[] = []) => commands.push({ type: 'createGroup', id, name, ids: pieces, groups });
['Special actions', 'Engineering actions', 'Incineration actions', 'Production actions'].forEach((name, r) => group(`group-grid-${r}`, name, gridIds[r]));
group('group-grid', 'Action grid', [], gridRows.map((_, r) => `group-grid-${r}`));
group('group-incinerators', 'Incinerators', ids('piece-incinerator-'));
group('group-boards', 'Boards', ['piece-engine-board', 'piece-engineering-board', 'piece-plasma-board'], ['group-incinerators']);
group('group-supports', 'Supporting actions', ids('piece-support-'));
group('group-supply', 'Supply', [...RESOURCES.map(r => r.key), 'flammable', 'gold'].map(key => `bag-${key}-1`));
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
