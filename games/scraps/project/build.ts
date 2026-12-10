// Builds the Scraps projects through the Stoliki CLI and rebuilds their live rooms:
//   Scraps · Boilerwrights, Scraps · Technocracy   one faction each, to look it over (a faction's own Set up button)
//   Scraps                                         the game: every faction side by side, linked from the faction projects
// Run from the repository root:  npx tsx games/scraps/project/build.ts [--zip] [--dry] [boilerwrights|technocracy|scraps …]
// Naming projects builds only those. Each project's room is the MCP address of a hosted table (Stoliki's AI access) in
// games/scraps/project/.env (which git ignores, as an address holds the room's key): TABLECRAFT_ROOM_BOILERWRIGHTS,
// TABLECRAFT_ROOM_TECHNOCRACY and TABLECRAFT_ROOM_SCRAPS (TABLECRAFT_ROOM is the Boilerwrights' too). --zip also writes
// each project's portable ZIP to import into Stoliki; --dry rebuilds no room and writes each
// room's batch to the temp folder instead. The combined game's ZIP is scraps.tablecraft.zip, a faction's
// scraps-<faction>.tablecraft.zip; the combined game's snapshot, scraps.tablecraft.json, feeds the contact sheet.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Component, Project } from '../../../src/domain';
import { createPortableZip, readPortableZip } from '../../../src/portable';
import {
  ID, INC, achievements, artLibrary, board, buildings, factionPopup, flammable, flammableSupply, fullActions, icons, incinerator, joinedActions,
  markerSupply, markers, operators, pieceSupply, pieceToken, playersPopup, reminder, resourceArt, resourceSupplies, resourceTokens, rulebook,
  setArtChunks, setupButton, usedArt, SIGN, signRows, signs, supports, TYPES, units, upgrades, useFaction, workers,
} from './src/components';
import { GAME, RARITIES, fullOf, joinedOf, type Action, type Faction, type Module } from './src/content';
import { FACTIONS } from './src/factions';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const dry = process.argv.includes('--dry');

function cli(...args: string[]): any {
  const stdout = execFileSync(process.execPath, [join(repo, 'node_modules/tsx/dist/cli.mjs'), join(repo, 'scripts/stoliki.ts'), ...args],
    { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'inherit'] });
  return JSON.parse(stdout);
}

type ProjectPlan = { key: string; name: string; factions: Faction[]; combined: boolean; env: string[] };
const projectName = (f: Faction) => `${GAME.name} · ${f.name}`;
const PROJECTS: ProjectPlan[] = [
  ...FACTIONS.map(f => ({ key: f.key, name: projectName(f), factions: [f], combined: false,
    env: [`TABLECRAFT_ROOM_${f.key.toUpperCase()}`, ...(f.key === 'boilerwrights' ? ['TABLECRAFT_ROOM'] : [])] })),
  { key: 'scraps', name: GAME.name, factions: FACTIONS, combined: true, env: ['TABLECRAFT_ROOM_SCRAPS'] },
];

// ---------------------------------------------------------------- components (dependencies first)
/**
 * A faction's components, only what it uses: its illustrations, resource art and icons first (the cards nest them), its
 * marker before the buttons that show it. They are built twice: with every illustration, to see which ones they use, and
 * then with only those.
 */
function factionComponents(f: Faction): Component[] {
  useFaction(f);
  setArtChunks(artLibrary());
  const art = artLibrary(usedArt(parts(f)));
  setArtChunks(art);
  const list = [...art, ...f.resources.map(resourceArt), icons(), ...parts(f), setupButton()];
  // Only action cards snap to the action grid: every other piece gets a grid tag of its own (untagged ones snap anywhere).
  const GRID_TAG: Partial<Record<Component['kind'], string>> = { token: 'token', board: 'board', card: 'card', book: 'book', bag: 'supply', button: 'button' };
  for (const c of list) if (!c.gridTags && GRID_TAG[c.kind]) c.gridTags = [GRID_TAG[c.kind]!];
  return list;
}
function parts(f: Faction): Component[] {
  return [
    markers(), rulebook(), reminder(), joinedActions(), fullActions(), supports(), signs(),
    ...f.boards.map(board), ...(f.incinerators ? [incinerator()] : []),
    workers(), markerSupply(), resourceTokens(), ...resourceSupplies(),
    ...f.pieces.flatMap(p => p.part === 'flammable' ? [flammable(), flammableSupply()] : [pieceToken(p), ...(p.count ? [] : [pieceSupply(p)])]),
    ...(f.upgrades ? [upgrades()] : []),
    units(), buildings(), achievements(), operators(),
  ];
}
const byFaction = new Map(FACTIONS.map(f => [f.key, factionComponents(f)]));

// ---------------------------------------------------------------- one faction's table
type Spawn = { id: string; componentId: string; row: number; x: number; y: number; rotation: number; scale: number; flipped: boolean; holder: null; stack: null; order: number; locked: boolean };
const CELL_W = 350, CELL_H = 250, PITCH_X = 400, PITCH_Y = 300, COLS = 6;  // 50 between actions; 6 cells a side in every tier
/** The Processing tier: each profession's half is a grid of 6 by 3 cells, whatever it holds (more cards add rows). */
const PROCESSING = { columns: COLS, rows: 3 };
const BAND_GAP = 140;  // the space between action types (Innovation, Processing, Production)
const rowWidth = (cells: number) => cells * PITCH_X - (PITCH_X - CELL_W);
const HALF = rowWidth(Math.max(COLS, PROCESSING.columns)), SPINE = SIGN.w + 60, RIGHT = HALF + SPINE, CX = HALF + SPINE / 2;
const chunk = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const byJoinedFirst = (list: Action[]) => [...list.filter(a => a.slot), ...list.filter(a => !a.slot)];

/**
 * Lays out a faction's table with its left edge at ox, as its own project shows it: the action grid (its first
 * profession's actions on the left, the second's on the right, Innovation above Processing, Production below both),
 * boards under their halves, supplies in the spine, decks and rules, and its player's workers and markers at the bottom.
 * Each cell is one sideways card: a joined action takes its left half, leaving the right half for a supporting action
 * from another faction.
 */
function layoutFaction(f: Faction, ox: number, withSetup: boolean) {
  useFaction(f);
  const components = byFaction.get(f.key)!, comp = (part: string) => components.find(c => c.id === ID.of(f, part))!;
  const spawn: Spawn[] = [], stacks: { ids: string[]; stackId: string }[] = [], bags: object[] = [];
  const pid = (part: string) => `piece-${f.key}-${part}`;
  const put = (id: string, componentId: string, row: number, x: number, y: number, extra: Partial<Spawn> = {}) => {
    spawn.push({ id, componentId, row, x, y, rotation: 0, scale: 1, flipped: false, holder: null, stack: null, order: 0, locked: false, ...extra });
    return id;
  };
  const joined = joinedOf(f), full = fullOf(f), SIGNS = signRows();
  const copies = (list: Action[]) => byJoinedFirst(list).flatMap(a => Array.from({ length: a.copies }, (_, copy) => ({ a, copy })));
  const actionsOf = (module: Module, special = false) => f.actions.filter(a => a.module === module && !!a.special === special);
  type Cells = ReturnType<typeof copies>;
  const cellRow = (cells: Cells, x0: number, y: number) => cells.map(({ a, copy }, c) => {
    const x = x0 + c * PITCH_X, cy = y + CELL_H / 2, id = pid(`action-${f.actions.indexOf(a) + 1}-${copy + 1}`);
    return a.slot ? put(id, ID.of(f, 'joined-actions'), joined.indexOf(a), x + CELL_W / 4, cy) : put(id, ID.of(f, 'actions'), full.indexOf(a), x + CELL_W / 2, cy);
  });
  const sign = (key: string, cx: number, cy: number) => put(pid(`sign-${key}`), ID.of(f, 'signs'), SIGNS.findIndex(s => s.key === key), cx, cy, { locked: true });

  const sections: [string, string, string[]][] = [];  // [key, Pieces panel name, piece ids]
  // Every cell of the action grid, filled or not, for its snap points: [point group, point id, left edge, top].
  const cells: [string, string, number, number][] = [];
  const addCells = (group: string, rows: number, x0: number, y: number, columns = COLS, first = 0) => {
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) cells.push([group, `${group}-${r + 1}-${first + c + 1}`, ox + x0 + c * PITCH_X, y + r * PITCH_Y]);
  };
  let top = 0;
  /**
   * A band of rows: `columns` cells on each side of the spine (at least `minRows` rows), the left cells and cards hugging
   * it; the band's sign in the spine.
   */
  const band = (key: string, leftCards: Cells, rightCards: Cells, columns = COLS, minRows = 1) => {
    const left = chunk(leftCards, columns), right = chunk(rightCards, columns), rows = Math.max(left.length, right.length, minRows), y = top;
    const placed = {
      left: left.flatMap((row, r) => cellRow(row, ox + HALF - rowWidth(row.length), y + r * PITCH_Y)),
      right: right.flatMap((row, r) => cellRow(row, ox + RIGHT, y + r * PITCH_Y)),
    };
    sign(key, ox + CX, y + (rows * PITCH_Y - (PITCH_Y - CELL_H)) / 2);
    top += rows * PITCH_Y + BAND_GAP;
    return { ...placed, rows, y, columns };
  };
  const [p0, p1] = f.professions;
  sign(p0.key, ox + HALF / 2, top + SIGN.h / 2);
  sign(p1.key, ox + RIGHT + HALF / 2, top + SIGN.h / 2);
  top += SIGN.h + 24;
  for (const [key, special] of [['innovation', true], ['processing', false]] as const) {
    const grid = key === 'processing' ? PROCESSING : { columns: COLS, rows: 1 };
    const { left, right, rows, y, columns } = band(key, copies(actionsOf(p0.key, special)), copies(actionsOf(p1.key, special)), grid.columns, grid.rows);
    const name = TYPES[key].title;
    sections.push([`${p0.key}-${key}`, `${p0.label} ${name} actions`, left], [`${p1.key}-${key}`, `${p1.label} ${name} actions`, right]);
    addCells(`${p0.key}-${key}`, rows, HALF - rowWidth(columns), y, columns);
    addCells(`${p1.key}-${key}`, rows, RIGHT, y, columns);
  }
  // Production actions below both, split between the two sides (every other copy on the right).
  const production = copies(actionsOf('production'));
  const prod = band('production', production.filter((_, i) => i % 2 === 0), production.filter((_, i) => i % 2 === 1));
  sections.push([`${f.key}-production`, 'Production actions', [...prod.left, ...prod.right]]);
  addCells(`${f.key}-production`, prod.rows, HALF - rowWidth(COLS), prod.y);
  addCells(`${f.key}-production`, prod.rows, RIGHT, prod.y, COLS, COLS);
  // The faction's Set up button in the spine, between the profession signs (not in the combined game, which has one for all).
  if (withSetup) put(pid('setup'), ID.of(f, 'setup'), 0, ox + CX, SIGN.h / 2, { locked: true });
  const gridBottom = top - BAND_GAP - (PITCH_Y - CELL_H);

  // Boards under their half, locked: the left ones in a column; on the right the Incinerators (side by side) and then the
  // right ones. The supplies stand in the spine.
  const boardsTop = gridBottom + 260;
  const boardIds: string[] = [];
  let leftY = boardsTop;
  for (const b of f.boards.filter(item => item.side === 'left')) {
    const c = comp(b.part);
    boardIds.push(put(pid(`board-${b.part}`), c.id, 0, ox + HALF / 2, leftY + c.height / 2, { locked: true }));
    leftY += c.height + 40;
  }
  const INC_GAP_X = 40, incCount = f.incinerators ?? 0, incBlock = incCount ? incCount * INC.w + (incCount - 1) * INC_GAP_X : 0;
  const rightW = Math.max(HALF, incBlock), incLeft = ox + RIGHT + (rightW - incBlock) / 2;
  let rightY = boardsTop;
  const incinerators = Array.from({ length: incCount }, (_, i) => put(pid(`incinerator-${i + 1}`), ID.of(f, 'incinerator'), 0, incLeft + i * (INC.w + INC_GAP_X) + INC.w / 2, boardsTop + INC.h / 2, { locked: true }));
  if (incCount) rightY += INC.h + 40;
  for (const b of f.boards.filter(item => item.side === 'right')) {
    const c = comp(b.part);
    boardIds.push(put(pid(`board-${b.part}`), c.id, 0, ox + RIGHT + rightW / 2, rightY + c.height / 2, { locked: true }));
    rightY += c.height + 40;
  }
  const width = RIGHT + rightW;
  const supplies = [...f.resources.map(r => `${f.key}-${r.key}`), ...f.pieces.filter(p => !p.count).map(p => p.part === 'flammable' ? 'flammable' : `${f.key}-${p.part}`)];
  supplies.forEach((key, i) => {
    const alone = i === supplies.length - 1 && i % 2 === 0;
    bags.push({ type: 'addBag', stackId: `bag-${key}`, componentId: ID.g(`supply-${key}`), x: ox + (alone ? CX : CX + (i % 2 ? 70 : -70)), y: boardsTop + 62 + Math.floor(i / 2) * 150 });
  });

  // Supporting-action decks (face down, by rarity), reminder card and rulebook in a row under the left boards; under the
  // right boards, the single tokens (the Resupplier) and the upgrade deck.
  const rulesTop = leftY + 50;
  const DECK_PITCH = 210, decksWidth = 2 * DECK_PITCH + 175;
  let rx = ox + (HALF - (decksWidth + 60 + 280 + 60 + 420)) / 2;
  RARITIES.forEach((rarity, d) => {
    const deck = f.supports.flatMap((s, row) => s.rarity === rarity ? Array.from({ length: s.copies }, (_, copy) =>
      put(pid(`support-${row + 1}-${copy + 1}`), ID.of(f, 'supports'), row, rx + d * DECK_PITCH + 175 / 2, rulesTop + 125, { flipped: true })) : []);
    if (deck.length) stacks.push({ stackId: `stack-${f.key}-supports-${rarity}`, ids: deck });
  });
  rx += decksWidth + 60;
  put(pid('reminder'), ID.of(f, 'reminder'), 0, rx + 140, rulesTop + 200);
  rx += 280 + 60;
  put(pid('rulebook'), ID.of(f, 'rulebook'), 0, rx + 210, rulesTop + 300);
  let extrasX = ox + RIGHT + 60;
  for (const p of f.pieces.filter(item => item.count)) {
    for (let n = 0; n < p.count!; n++) put(pid(`${p.part}-${n + 1}`), ID.of(f, p.part), 0, extrasX + 32 + n * 70, rightY + 40);
    extrasX += p.count! * 70 + 40;
  }
  for (const u of f.upgrades ?? []) {
    const deck = Array.from({ length: u.copies }, (_, n) => put(pid(`upgrade-${n + 1}`), ID.of(f, 'upgrades'), (f.upgrades ?? []).indexOf(u), extrasX + 125, rightY + 175, { flipped: true }));
    stacks.push({ stackId: `stack-${f.key}-upgrades`, ids: deck });
    extrasX += 300;
  }

  // The faction's player: its workers (a placeholder count until the core rules set one) in a stack and its markers in an
  // endless bag, on either side of the seat.
  const seatsTop = Math.max(rulesTop + 600, rightY + 400, boardsTop + Math.ceil(supplies.length / 2) * 150) + 100;
  const seat = { x: ox + width / 2, y: seatsTop + 150 };
  stacks.push({ stackId: `stack-${f.key}-workers`, ids: Array.from({ length: f.workers }, (_, w) => put(pid(`worker-${w + 1}`), ID.of(f, 'workers'), 0, seat.x - 110, seatsTop)) });
  bags.push({ type: 'addBag', stackId: `bag-${f.key}-markers`, componentId: ID.g(`supply-${f.key}-markers`), x: seat.x + 110, y: seatsTop });

  const ids = (prefix: string) => spawn.map(i => i.id).filter(id => id.startsWith(pid(prefix)));
  return {
    f, spawn, stacks, bags, sections, cells, width, seat, supplies, boardIds, incinerators,
    groups: {
      sections: sections.map(([key, name, pieces]) => ({ id: `group-grid-${key}`, name, pieces })),
      signs: ids('sign-'), supports: ids('support-'), rules: [pid('reminder'), pid('rulebook'), ...(withSetup ? [pid('setup')] : [])],
      extras: [...ids('upgrade-'), ...f.pieces.filter(p => p.count).flatMap(p => ids(`${p.part}-`))],
      player: ids('worker-'),
    },
  };
}

/**
 * A faction's table for the combined game's script, laid out from x = 0 (the script adds where its table goes): the pieces
 * in table order (boards first, the player's pieces last), the decks to stack, the bags, the action grid's cells and the
 * parts of the table, each an empty piece. Pieces and bags are named by key; the script maps keys to the ids it gets.
 */
function scriptLayout(f: Faction) {
  const l = layoutFaction(f, 0, false);
  const LAYER = ['boards', 'grid', 'supports', 'rules', 'supply', 'player'];
  const layerOf = new Map<string, string>();
  const mark = (layer: string, keys: string[]) => keys.forEach(key => layerOf.set(key, layer));
  mark('boards', [...l.boardIds, ...l.incinerators]);
  mark('grid', [...l.groups.signs, ...l.groups.sections.flatMap(section => section.pieces)]);
  mark('supports', [...l.groups.supports, ...l.groups.extras]);
  mark('rules', l.groups.rules);
  mark('player', l.groups.player);
  const pieces = [...l.spawn].sort((a, b) => LAYER.indexOf(layerOf.get(a.id) ?? 'grid') - LAYER.indexOf(layerOf.get(b.id) ?? 'grid'))
    .map(item => ({ k: item.id, c: item.componentId, r: item.row + 1, x: Math.round(item.x), y: Math.round(item.y), up: !item.flipped, lock: item.locked }));
  const bags = (l.bags as { stackId: string; componentId: string; x: number; y: number }[]).map(bag => ({ k: bag.stackId, c: bag.componentId, x: Math.round(bag.x), y: Math.round(bag.y) }));
  const markerBag = `bag-${f.key}-markers`;
  const node = (name: string, keys: string[], children: object[] = []) => ({ name, keys, children });
  return {
    width: Math.round(l.width), seat: { x: Math.round(l.seat.x), y: Math.round(l.seat.y) },
    pieces, bags, stacks: l.stacks.map(stack => stack.ids),
    cells: l.cells.map(([group, id, x, y]) => ({ g: group, id, x: Math.round(x), y: Math.round(y) })),
    pointGroups: l.sections.map(([key, name]) => ({ id: key, name: `${f.name} · ${name}` })),
    group: node(`${f.name} table`, [], [
      node('Boards', l.boardIds, l.incinerators.length ? [node('Incinerators', l.incinerators)] : []),
      node('Action grid', l.groups.signs, l.groups.sections.map(section => node(section.name, section.pieces))),
      node('Supporting actions', [...l.groups.supports, ...l.groups.extras]),
      node('Rules', l.groups.rules),
      node('Supply', bags.map(bag => bag.k).filter(key => key !== markerBag)),
      node(`${f.name} player`, [...l.groups.player, markerBag]),
    ]),
  };
}

// ---------------------------------------------------------------- a project
const lua = (value: unknown): string => Array.isArray(value) ? `{ ${value.map(lua).join(', ')} }`
  : value && typeof value === 'object' ? `{ ${Object.entries(value).map(([k, v]) => `${/^[A-Za-z_]\w*$/.test(k) ? k : `[${JSON.stringify(k)}]`} = ${lua(v)}`).join(', ')} }` : JSON.stringify(value) ?? 'nil';
const LAYOUT_GAP = 600;  // between the factions of the combined game

function projectCommands(plan: ProjectPlan, created: any) {
  const commands: object[] = created.project.players.map((player: { id: string }) => ({ type: 'removePlayer', playerId: player.id }));
  // Components: a faction's project has its own; the combined game links every faction's from that faction's project (by
  // name: the build can't know the projects' ids), all but its Set up button, and has its own button and popups.
  if (plan.combined) {
    const linked = (c: Component, f: Faction): Component => ({ ...c, source: { componentId: c.id, projectName: projectName(f) } });
    commands.push({ type: 'syncLinkedComponents', components: plan.factions.flatMap(f => byFaction.get(f.key)!.filter(c => c.id !== ID.of(f, 'setup')).map(c => linked(c, f))) });
    commands.push({ type: 'component', component: setupButton(plan.factions) });
    commands.push({ type: 'component', component: playersPopup() }, { type: 'component', component: factionPopup() });
  } else {
    for (const c of byFaction.get(plan.factions[0].key)!) commands.push({ type: 'component', component: c });
  }

  // A faction's project lays out its table and seats its one player. The combined game starts empty: no seats and no
  // tables. Its script adds the seats once the host has said how many play, and a faction's table once a player picks it
  // (LAYOUTS), to the right of the tables already there; SEAT_SPOTS is where the seats wait until then.
  let ox = 0;
  const layouts = plan.factions.map(f => { const layout = layoutFaction(f, ox, !plan.combined); ox += layout.width + LAYOUT_GAP; return layout; });
  const seatSpots = layouts.map(l => l.seat);
  if (!plan.combined) {
    commands.push(...layouts.flatMap(l => l.bags));
    commands.push({ type: 'player', player: { id: `seat-${plan.key}`, owner: 'local', name: plan.factions[0].name, color: plan.factions[0].secondary, x: seatSpots[0].x, y: seatSpots[0].y, rotation: 0 } });
    commands.push({ type: 'spawn', instances: layouts.flatMap(l => l.spawn) });
    layouts.flatMap(l => l.stacks).forEach(s => commands.push({ type: 'stack', ...s }));
  }

  // The action grid as three points grids, one per card type, each taking only its own cards: whole actions snap to the
  // middle of a cell, joined actions to its left half and supporting actions to its right half.
  // The combined game's grids start empty: picking a faction adds its cells.
  const cells = plan.combined ? [] : layouts.flatMap(l => l.cells), sections = layouts.flatMap(l => l.sections);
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

  // The setup script, with what it needs from the build ahead of src/setup.lua.
  const resourceInfo = (f: Faction) => f.resources.map((r, row) => ({ key: r.key, rarity: r.rarity, component: ID.of(f, 'resources'), row: row + 1 }));
  const costToken = plan.factions.flatMap(f => f.pieces.filter(p => p.part === 'cost-token').map(() => ID.of(f, 'cost-token')))[0];
  const prelude = [
    '-- Generated by build.ts.',
    `local FACTIONS = ${lua(plan.factions.map(f => ({ key: f.key, name: f.name, color: f.secondary, marker: ID.of(f, 'markers'), resources: resourceInfo(f) })))}`,
    `local COMBINED = ${plan.combined}`,
    `local COST_TOKEN = ${costToken ? JSON.stringify(costToken) : 'nil'}`,
    `local SEAT_SPOTS = ${lua(seatSpots)}`,
    `local POPUPS = ${lua({ players: ID.g('popup-players'), faction: ID.g('popup-faction') })}`,
    ...plan.combined ? [
      `local SETUP_BUTTON = ${lua({ component: ID.g('setup'), y: -SIGN.h * 1.5 })}`,
      `local CELL = ${lua({ ['grid-actions']: CELL_W / 2, ['grid-joined-actions']: CELL_W / 4, ['grid-supports']: CELL_W * 3 / 4, middle: CELL_H / 2 })}`,
      `local TABLE_GAP = ${LAYOUT_GAP}`,
      `local LAYOUTS = ${lua(Object.fromEntries(plan.factions.map(f => [f.key, scriptLayout(f)])))}`,
    ] : [],
    '', '',
  ].join('\n');
  commands.push({ type: 'script', script: { id: 'script-setup', name: 'Setup', source: prelude + readFileSync(join(here, 'src/setup.lua'), 'utf8') } });

  // The table's parts, each an empty piece (made around existing pieces or parts, so inner ones first), by layer. The
  // combined game's script makes each faction's as it lays its table out.
  if (!plan.combined) tableGroups(commands, layouts);
  commands.push({ type: 'settings', patch: { turns: true, turn: 0, grid: false } });
  // The combined game starts by asking how many play: everyone sees it, and the host, who needs no seat, answers.
  commands.push({ type: 'memory', changes: [{ path: [], value: plan.combined ? { phase: 'players' } : undefined }] });
  if (plan.combined) commands.push({ type: 'openPopup', popup: { id: 'popup-start', componentId: ID.g('popup-players'), row: 0 } });
  const description = plan.combined
    ? `${GAME.name}: a game built only from faction expansions. Each player plays one faction: ${plan.factions.map(f => f.name).join(', ')}.`
    : `${plan.factions[0].name}: ${plan.factions[0].theme} A faction of ${GAME.name}, a game built only from faction expansions. Set it up alone to look it over; play it in ${GAME.name}.`;
  commands.push({ type: 'projectInfo', name: plan.name, description });
  return commands;
}

/** A faction project's parts, as empty pieces in the table order: boards, the action grid, supports, rules, supplies, player. */
function tableGroups(commands: object[], [l]: ReturnType<typeof layoutFaction>[]) {
  const members = new Map<string, string[]>();
  // Each part is an empty piece holding its pieces and the parts inside it (made inside out).
  const group = (id: string, name: string, pieces: string[], groups: string[] = []) => {
    commands.push({ type: 'createEmpty', id, name, ids: [...pieces, ...groups] });
    members.set(id, [...pieces, ...groups.flatMap(g => members.get(g)!)]);
  };
  if (l.incinerators.length) group('group-boards-incinerators', 'Incinerators', l.incinerators);
  group('group-boards', 'Boards', l.boardIds, l.incinerators.length ? ['group-boards-incinerators'] : []);
  for (const s of l.groups.sections) group(s.id, s.name, s.pieces);
  group('group-grid', 'Action grid', l.groups.signs, l.groups.sections.map(s => s.id));
  group('group-supports', 'Supporting actions', [...l.groups.supports, ...l.groups.extras]);
  group('group-rules', 'Rules and setup', l.groups.rules);
  group('group-supply', 'Supply', l.supplies.map(key => `bag-${key}-1`));
  group('group-players', 'Players', [...l.groups.player, `bag-${l.f.key}-markers-1`]);
  // The table order, bottom first: boards, the action grid, supporting actions, rules, supplies, and the players' workers
  // and markers on top, so a card never covers them. Order locks keep it. Markers and tokens setup adds come in on top.
  const LAYERS = ['group-boards', 'group-grid', 'group-supports', 'group-rules', 'group-supply', 'group-players'];
  LAYERS.slice(1).forEach((id, i) => commands.push({ type: 'arrangePieces', parent: null, ids: [id], target: [LAYERS[i], ...members.get(LAYERS[i])!], position: 'above' }));
  commands.push({ type: 'move', ids: LAYERS, patch: { orderLocked: true, orderLockPlayers: [] } });
}

function buildProject(plan: ProjectPlan): Project {
  const work = join(tmpdir(), `scraps-build-${plan.key}`), archive = join(work, 'project.stoliki.zip');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const created = cli('new', '--out', archive, '--template', 'blank', '--name', plan.name, '--force');
  const commandFile = join(work, 'commands.json');
  writeFileSync(commandFile, JSON.stringify(projectCommands(plan, created)));
  cli('apply', '--file', archive, '--commands', commandFile);
  const portable = readPortableZip(readFileSync(archive));
  if (portable.kind !== 'archive') throw new Error('Expected the generated project archive.');
  const saved = portable.archive;
  console.log(`${plan.name}: ${JSON.stringify(cli('validate', '--file', archive))}`);
  console.log(`${plan.name}: components ${saved.projects[0].components.length}, pieces ${saved.projects[0].instances.length}, ${(JSON.stringify(saved).length / 1e6).toFixed(2)} MB`);
  const file = plan.combined ? 'scraps.tablecraft' : `scraps-${plan.key}.tablecraft`;
  // The combined game holds every component: its snapshot feeds the contact sheet (preview.html).
  if (plan.combined) writeFileSync(join(here, `${file}.json`), JSON.stringify(saved, null, 2) + '\n');
  // The ZIPs go next to the design documents, a folder up.
  if (process.argv.includes('--zip')) writeFileSync(join(here, '..', `${file}.zip`), createPortableZip(saved));
  rmSync(work, { recursive: true, force: true });
  return saved.projects[0];
}

const wanted = PROJECTS.filter(p => process.argv.includes(p.key));
const env = { ...envFile(join(here, '.env')), ...process.env } as Record<string, string | undefined>;
for (const plan of wanted.length ? wanted : PROJECTS) {
  const built = buildProject(plan);
  const room = plan.env.map(key => env[key]).find(Boolean);
  if (room) await rebuildRoom(room, built, plan);
  else console.log(`${plan.name}: no room (set ${plan.env[0]} in games/scraps/project/.env to a hosted table's MCP address to rebuild it).`);
}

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
 * Rebuilds a room's table in place, as the ZIP import would make it: the components that changed (dependencies first),
 * then one batch, applied completely or not at all, that clears the table, closes its popups, drops what the build no
 * longer makes and replays the project's table. Hands keep their cards. A player sitting in a seat the build doesn't make
 * moves to one of its seats first (move_player) while it is empty, so the build's seats end up the only ones: empty seats
 * the build doesn't make are removed. The tools can't edit a taken seat, so a taken seat stays where it is.
 */
async function rebuildRoom(url: string, built: Project, plan: ProjectPlan) {
  let current = await roomTool(url, 'get_state', { detail: 'project' }) as Project;
  const seatIds = new Set(built.players.map(seat => seat.id));
  for (const sitting of dry ? [] : current.players.filter(seat => seat.owner && !seatIds.has(seat.id))) {
    let free = current.players.find(seat => seatIds.has(seat.id) && !seat.owner);
    // A seat the room doesn't have yet is added, empty, to move them into.
    const missing = built.players.find(seat => !current.players.some(item => item.id === seat.id));
    if (!free && missing) {
      await roomTool(url, 'apply_commands', { commands: [{ type: 'player', player: { ...missing, owner: '' } }] });
      free = missing;
    }
    if (!free) break;
    await roomTool(url, 'move_player', { from: sitting.id, to: free.id });
    console.log(`${plan.name} room: moved ${sitting.name} from ${sitting.id} to ${free.id}`);
    current = await roomTool(url, 'get_state', { detail: 'project' }) as Project;
  }
  // Compares with sorted keys: the room may store a component's fields in another order.
  const sorted = (_key: string, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value;
  const same = (a: unknown, b: unknown) => JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
  const changed = built.components.filter(c => !same(current.components.find(item => item.id === c.id), c));
  // A component the room has as its own can't become a link in place: it goes, and comes back linked.
  const relinked = changed.filter(c => c.source && current.components.some(item => item.id === c.id && !item.source)).map(c => c.id);
  const command = (c: Component) => c.source ? { type: 'syncLinkedComponents', components: [c] } : { type: 'component', component: c };
  // Large changes go in several steps of up to about 400 KB; the last one goes with the table.
  const batches: object[][] = [[]];
  let bytes = 0;
  for (const component of changed.filter(c => !relinked.includes(c.id))) {
    const size = JSON.stringify(component).length;
    if (bytes + size > 400_000 && batches.at(-1)!.length) { batches.push([]); bytes = 0; }
    batches.at(-1)!.push(command(component));
    bytes += size;
  }
  if (!dry && batches.length > 1) {
    for (const batch of batches.slice(0, -1)) await roomTool(url, 'apply_commands', { commands: batch });
    // Those changes can add pieces (a bag that now hands out another component makes a new one): read the table again.
    current = await roomTool(url, 'get_state', { detail: 'project' }) as Project;
  }

  const table: object[] = [];
  const popups = (current as Project & { popups?: { id: string }[] }).popups ?? [];
  if (popups.length) table.push({ type: 'closePopup', ids: popups.map(p => p.id) });
  // Bags first (an infinite bag puts its piece back while it stands), then every table piece, empty pieces too.
  for (const record of current.stacks ?? []) table.push({ type: 'unpersistStack', stackId: record.id });
  const pieces = current.instances.filter(item => !item.holder).map(item => item.id);
  if (pieces.length) table.push({ type: 'delete', ids: pieces });
  // A component can't go while another uses it (a bag handing it out, a design nesting it), so users go first.
  let dropped = current.components.filter(c => (c.id.startsWith('sc-') && !built.components.some(item => item.id === c.id)) || relinked.includes(c.id));
  while (dropped.length) {
    const unused = dropped.filter(c => !dropped.some(other => other !== c && JSON.stringify(other).includes(`"${c.id}"`)));
    const next = unused.length ? unused : dropped;  // a cycle: let the room say what blocks it
    for (const c of next) table.push({ type: 'removeComponent', id: c.id });
    dropped = dropped.filter(c => !next.includes(c));
  }
  if (relinked.length) table.push({ type: 'syncLinkedComponents', components: built.components.filter(c => relinked.includes(c.id)) });
  table.push(...batches.at(-1)!);
  for (const grid of current.grids ?? []) if (!built.grids?.some(item => item.id === grid.id)) table.push({ type: 'removeGrid', id: grid.id });
  // The table as the project has it: its pieces, bags, stacks, grids, groups, script, memory and popups.
  const seats = new Map(current.players.map(seat => [seat.id, seat]));
  for (const seat of built.players) {
    const there = seats.get(seat.id);
    if (!there) table.push({ type: 'player', player: { ...seat, owner: '' } });
    else if (!there.owner) table.push({ type: 'player', player: { ...there, name: seat.name, color: seat.color, x: seat.x, y: seat.y, rotation: seat.rotation } });
  }
  for (const seat of current.players) if (!seat.owner && !seatIds.has(seat.id)) table.push({ type: 'removePlayer', playerId: seat.id });
  const replay = projectCommands(plan, { project: { players: [] } }).filter(c => {
    const type = (c as { type: string }).type;
    return !['component', 'syncLinkedComponents', 'player', 'removePlayer'].includes(type) && !(type === 'removeGrid' && current.grids);
  });
  table.push(...replay);
  if (dry) {
    const file = join(tmpdir(), `scraps-room-batch-${plan.key}.json`);
    writeFileSync(file, JSON.stringify(table, null, 2));
    console.log(`${plan.name} room: dry run, batch of ${table.length} commands in ${file}`);
    return;
  }
  const result = await roomTool(url, 'apply_commands', { commands: table });
  console.log(`${plan.name} room: ${changed.length} components updated, ${pieces.length} pieces replaced by ${built.instances.length} (${result.applied} commands)`);
}
