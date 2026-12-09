import { componentTags, makeInstance, makeNode, nextSeatPlacement, uid, upgradeGroups, type Component, type DesignNode, type Instance, type PersistentStack, type PieceGroup, type Player, type Project } from './domain';
import { visibleWhen } from './bindings';
import { hexCorners, type Grid } from './grids';
import { filterFromTags } from './tags';
import { TIDEWATER_AWARDS, TIDEWATER_COLORS, TIDEWATER_ISLAND, TIDEWATER_SCRIPT, TIDEWATER_SEATS } from './tidewaterScript';
import { WILDWOOD, wildwoodProject } from './wildwood';

/**
 * Ready-to-play projects offered under **New project**: Wildwood (the sample tour of Stoliki, src/wildwood.ts),
 * three classic public-domain board games and Tidewater Isles, an original hex-island trading game. Everything is built from ordinary components, so every piece stays editable.
 * Each side's or player's pieces sit in a named group in the Pieces panel. Parts that never move during play are
 * locked so pieces can be dragged and box-selected over them: whole groups (each board, the laid-out island) through
 * the group's lock, and single pieces among moving ones (Go's stone bowls, reference cards) through their own.
 */
export type GameProjectId = 'wildwood' | 'chess' | 'checkers' | 'go' | 'tidewater';
export const GAME_PROJECTS: readonly { id: GameProjectId; name: string; summary: string; description: string }[] = [
  { id: 'wildwood', name: WILDWOOD.name, summary: '2 players · a tour of what Stoliki can do',
    description: `${WILDWOOD.description} A sample of cards, linked art, grids, scripts and memory; the Wanderer’s guide explains each part.` },
  { id: 'chess', name: 'Chess', summary: '2 players · board and 32 pieces',
    description: 'The classic game of kings. White moves first; checkmate the opposing king to win.' },
  { id: 'checkers', name: 'Checkers', summary: '2 players · board and 24 checkers',
    description: 'Jump and capture on the dark squares. Flip a checker that reaches the far row to crown it king.' },
  { id: 'go', name: 'Go', summary: '2 players · 19×19 board and stone bowls',
    description: 'Place stones to surround territory. Shift-drag a stone off its bowl to play it.' },
  { id: 'tidewater', name: 'Tidewater Isles', summary: '3–4 players · hex islands, trading and building',
    description: 'Settle a tidal archipelago: roll for resources, trade with your rivals and build huts, lighthouses and boardwalks. The host deals the island and sets the points to win; rules are in the book.' },
];

type Row = Record<string, string>;
type Profile = { name: string; color: string };
const CENTER = { x: 980, y: 550 };

function csv(rows: Row[]): string {
  if (!rows.length) return '';
  const fields = Object.keys(rows[0]);
  const cell = (value: string) => /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  return [fields, ...rows.map(row => fields.map(field => row[field] ?? ''))].map(line => line.map(cell).join(',')).join('\n');
}
function component(name: string, kind: Component['kind'], width: number, height: number, values: Partial<Component> = {}): Component {
  const item: Component = { id: uid('component'), name, kind, width, height, color: 'transparent', front: [], back: [], csv: '', rows: [],
    flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '', ...values };
  return { ...item, csv: csv(item.rows) };
}
const shape = (name: string, values: Partial<DesignNode>) => makeNode('shape', { name, ...values });
const label = (name: string, values: Partial<DesignNode>) => makeNode('text', { name, align: 'center', verticalAlign: 'center', ...values });
const when = (field: string, value: string): Partial<DesignNode> => ({ bindings: { visible: visibleWhen(field, value) } });
const outline = (points: [number, number][]) => points.map(([x, y]) => ({ x, y, inX: 0, inY: 0, outX: 0, outY: 0 }));
const round = (value: number) => Math.round(value * 100) / 100;

const place = (item: Component, row: number, x: number, y: number, values: Partial<Instance> = {}): Instance =>
  ({ ...makeInstance(item.id, row, round(x), round(y)), ...values });
/** A stack of pieces at one spot; the last row is on top. */
function pile(item: Component, rows: number[], x: number, y: number, values: Partial<Instance> = {}, stack = uid('stack')): Instance[] {
  return rows.map((row, order) => ({ ...place(item, row, x, y, values), stack, order }));
}
function seats(profile: Profile, colors: string[]): Player[] {
  const players: Player[] = [];
  colors.forEach((color, index) => players.push({ id: uid('player'), owner: 'local', name: index ? `Player ${index + 1}` : profile.name,
    color: index ? color : profile.color, ...nextSeatPlacement(players) }));
  return players;
}
/**
 * Piece groups for the Pieces panel: `add` creates a group, `into` files pieces (whole stacks) under one. A locked
 * group holds its pieces in place, so unlocking the group in the Pieces panel frees them all. An order-locked group
 * keeps its place in the order: picking up its pieces doesn't raise them over the pieces played on top of them, and
 * the group doesn't jump to the top of the Pieces panel.
 */
function grouping() {
  const groups: PieceGroup[] = [];
  const add = (name: string, parent: string | null = null, locked = false, orderLocked = false) => {
    const id = uid('group'); groups.push({ id, name, parent, ...locked ? { locked } : {}, ...orderLocked ? { orderLocked } : {} }); return id;
  };
  const into = (group: string, items: Instance[]) => items.map(item => ({ ...item, group }));
  return { groups, add, into };
}
/** A shown, snapping grid of `size` with a point at `at` (a square's centre or a line crossing on the board). */
const boardGrid = (size: number, at: { x: number; y: number }): Partial<Project['settings']> =>
  ({ grid: true, snap: true, gridSize: size, gridOffsetX: ((at.x % size) + size) % size, gridOffsetY: ((at.y % size) + size) % size });
/**
 * Every starting pile (decks, supply piles, each player's pieces, stones) is a persistent stack that keeps its place on
 * the table as a slot when it runs down to one piece or none. Its filter takes its own component's stack tags, so an
 * empty hut pile only takes huts back, a resource pile only resources, and so on.
 */
function persistentStacks(instances: Instance[], components: Component[]): PersistentStack[] {
  const bottoms = new Map<string, Instance>();
  for (const item of instances) if (item.stack && (bottoms.get(item.stack)?.order ?? Infinity) > item.order) bottoms.set(item.stack, item);
  return [...bottoms].map(([id, { x, y, rotation, scale, componentId }]) => {
    const tags = componentTags(components.find(component => component.id === componentId)!);
    return { id, tag: '', ...tags.length ? { filter: filterFromTags(tags) } : {}, x, y, rotation, scale, componentId };
  });
}
/** A grid filter that takes only pieces with this grid tag. */
const onlyTag = (tag: string) => ({ anyOf: [{ has: [tag], lacks: [] }] });
function project(name: string, description: string, components: Component[], instances: Instance[], players: Player[], groups: PieceGroup[], hands = false,
  grid: Partial<Project['settings']> = {}): Project {
  const stacks = persistentStacks(instances, components);
  // The groups are set up as older saves had them, and become empty pieces holding their pieces (see upgradeGroups).
  return upgradeGroups({ id: uid('project'), name, description, components, instances, players, groups, ...stacks.length ? { stacks } : {},
    settings: { grid: false, snap: false, gridSize: 25, hands, turns: true, turn: 0, ...grid } });
}

/**
 * Tidewater's grids: tiles snap to the island's hex cells, huts and lighthouses to the cells' corners, boardwalks to
 * their edges (turned along them), and tide markers and the squall to the tiles' number slots. Each grid takes only its
 * pieces (by grid tags).
 */
function islandGrids(): Grid[] {
  const cells = ISLAND.flat().map(cell => ({ x: CENTER.x + cell.x, y: CENTER.y + cell.y }));
  const key = (at: { x: number; y: number }) => `${Math.round(at.x)},${Math.round(at.y)}`;
  const corners = new Map<string, { x: number; y: number }>(), edges = new Map<string, { x: number; y: number; rotation: number }>();
  for (const cell of cells) {
    const around = hexCorners({ size: HEX.width, orientation: 'pointy' }, cell.x, cell.y);
    around.forEach((corner, n) => {
      const next = around[(n + 1) % 6], middle = { x: (corner.x + next.x) / 2, y: (corner.y + next.y) / 2 };
      corners.set(key(corner), { x: Math.round(corner.x * 10) / 10, y: Math.round(corner.y * 10) / 10 });
      edges.set(key(middle), { x: Math.round(middle.x * 10) / 10, y: Math.round(middle.y * 10) / 10,
        rotation: Math.round(((Math.atan2(next.y - corner.y, next.x - corner.x) * 180 / Math.PI) + 360) % 180) });
    });
  }
  const only = onlyTag;
  return [
    { id: 'grid-corners', name: 'Corners', shape: 'points', visible: false, snap: true, size: 50, offsetX: 0, offsetY: 0, radius: 24, filter: only('corner'),
      points: [...corners.values()].map((at, n) => ({ id: `corner-${n + 1}`, ...at })) },
    { id: 'grid-edges', name: 'Edges', shape: 'points', visible: false, snap: true, size: 50, offsetX: 0, offsetY: 0, radius: 24, filter: only('edge'),
      points: [...edges.values()].map((at, n) => ({ id: `edge-${n + 1}`, ...at })) },
    { id: 'grid-slots', name: 'Number slots', shape: 'points', visible: false, snap: true, size: 50, offsetX: 0, offsetY: 0, radius: 30, filter: only('slot'),
      points: cells.map((cell, n) => ({ id: `slot-${n + 1}`, x: cell.x + SLOT.x - HEX.width / 2, y: cell.y + SLOT.y - HEX.height / 2 })) },
    { id: 'grid-island', name: 'Island', shape: 'hex', orientation: 'pointy', visible: false, snap: true, size: HEX.width, offsetX: CENTER.x, offsetY: CENTER.y, filter: only('tile') },
  ];
}

/** A die showing pips. */
function pipDie(name: string, body: string, pip: string, size = 48): Component {
  const spots: Record<string, [number, number][]> = {
    1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]], 4: [[0, 0], [2, 0], [0, 2], [2, 2]],
    5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]], 6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]],
  };
  const dot = size * .18, step = size * .26, start = size / 2 - step - dot / 2;
  return component(name, 'dice', size, size, {
    color: body, rows: [1, 2, 3, 4, 5, 6].map(value => ({ value: String(value) })),
    front: Object.entries(spots).flatMap(([value, cells]) => cells.map(([column, row], index) => shape(`Pip ${value}.${index + 1}`, {
      shapeKind: 'ellipse', x: start + column * step, y: start + row * step, width: dot, height: dot, fill: pip, ...when('value', value),
    }))),
  });
}

/** An 8×8 board with file and rank labels. a1 is a dark square at the bottom left, so it turns in half turns. */
function squareBoard(name: string, colors: { light: string; dark: string; frame: string; ink: string }): Component {
  const size = 60, margin = 40, side = size * 8;
  const front: DesignNode[] = [
    shape('Frame', { x: 0, y: 0, width: side + margin * 2, height: side + margin * 2, fill: colors.frame, radius: 16 }),
    shape('Light squares', { x: margin, y: margin, width: side, height: side, fill: colors.light }),
  ];
  for (let rank = 0; rank < 8; rank++) for (let file = 0; file < 8; file++) {
    if ((rank + file) % 2 === 0) front.push(shape(`${'abcdefgh'[file]}${rank + 1}`, { x: margin + file * size, y: margin + (7 - rank) * size, width: size, height: size, fill: colors.dark }));
  }
  for (let index = 0; index < 8; index++) {
    front.push(label(`File ${'abcdefgh'[index]}`, { x: margin + index * size, y: margin + side + 6, width: size, height: 28, text: 'abcdefgh'[index], fontSize: 14, color: colors.ink }));
    front.push(label(`Rank ${index + 1}`, { x: 6, y: margin + (7 - index) * size, width: 28, height: size, text: String(index + 1), fontSize: 14, color: colors.ink }));
  }
  front.push(shape('Edge', { x: margin - 2, y: margin - 2, width: side + 4, height: side + 4, fill: 'transparent', stroke: colors.ink, strokeWidth: 2 }));
  return component(name, 'board', side + margin * 2, side + margin * 2, { color: colors.frame, front, rotationStep: 180 });
}
/** Centre of a board square, with the board centred on the table. */
const square = (file: number, rank: number) => ({ x: CENTER.x - 280 + 70 + file * 60, y: CENTER.y - 280 + 70 + (7 - rank) * 60 });

export function chessProject(name: string, description: string, profile: Profile): Project {
  const board = squareBoard('Chess board', { light: '#eedcbc', dark: '#a17a55', frame: '#4b3424', ink: '#e8d5b0' });
  const kinds = [['King', '♚'], ['Queen', '♛'], ['Rook', '♜'], ['Bishop', '♝'], ['Knight', '♞'], ['Pawn', '♟']];
  const glyph = (side: string, values: Partial<DesignNode>) => label(`${side} piece`, {
    x: 0, y: 0, width: 56, height: 56, text: '{{glyph}}', font: 'Noto Sans Symbols 2', fontSize: 46, lineHeight: 1,
    textShadow: '#00000055', textShadowY: 2, textShadowBlur: 2, ...when('side', side.toLowerCase()), ...values,
  });
  // The same glyph on both sides, so a printed piece has a back.
  const glyphs = () => [
    glyph('White', { color: '#f7f1e3', textStroke: '#3b2c1e', textStrokeWidth: 1.2 }),
    glyph('Black', { color: '#241c16', textStroke: '#d6c4a0', textStrokeWidth: .8 }),
  ];
  const pieces = component('Chess pieces', 'token', 56, 56, {
    rotationStep: 180,
    rows: ['White', 'Black'].flatMap(side => kinds.map(([kind, symbol]) => ({ name: `${side} ${kind.toLowerCase()}`, side: side.toLowerCase(), glyph: `${symbol}︎` }))),
    front: glyphs(), back: glyphs(),
  });
  const backRank = [2, 4, 3, 1, 0, 3, 4, 2];
  const { groups, add, into } = grouping();
  const army = (offset: number, back: number, pawns: number) => [
    ...backRank.map((row, file) => place(pieces, row + offset, square(file, back).x, square(file, back).y)),
    ...Array.from({ length: 8 }, (_, file) => place(pieces, 5 + offset, square(file, pawns).x, square(file, pawns).y)),
  ];
  const instances = [
    ...into(add('Board', null, true, true), [place(board, 0, CENTER.x, CENTER.y)]),
    ...into(add('White pieces'), army(0, 0, 1)), ...into(add('Black pieces'), army(6, 7, 6)),
  ];
  return project(name, description, [board, pieces], instances, seats(profile, ['#f1ead8', '#3a3029']), groups, false, boardGrid(60, square(0, 0)));
}

/** A round checker, with an optional king's star. */
function checkerFaces(size: number, sides: { side: string; fill: string; edge: string }[], crown: boolean): DesignNode[] {
  return sides.flatMap(({ side, fill, edge }) => [
    shape(`${side} disc`, { shapeKind: 'ellipse', x: 2, y: 2, width: size - 4, height: size - 4, fill, stroke: edge, strokeWidth: 2, ...when('side', side) }),
    shape(`${side} ring`, { shapeKind: 'ellipse', x: size * .22, y: size * .22, width: size * .56, height: size * .56, fill: 'transparent', stroke: edge, strokeWidth: 1.5, ...when('side', side) }),
    ...(crown ? [shape(`${side} crown`, { shapeKind: 'star', sides: 5, innerRadius: .45, x: size * .26, y: size * .24, width: size * .48, height: size * .48, fill: '#e2b94e', stroke: edge, strokeWidth: 1, ...when('side', side) })] : []),
  ]);
}

export function checkersProject(name: string, description: string, profile: Profile): Project {
  const board = squareBoard('Checkers board', { light: '#efe4c9', dark: '#4f7a5a', frame: '#2f3d33', ink: '#d9e3c8' });
  const sides = [{ side: 'light', fill: '#f1e6cc', edge: '#9d8a5f' }, { side: 'dark', fill: '#a8382e', edge: '#5f1d17' }];
  const checker = component('Checker', 'token', 50, 50, {
    flippable: true, rows: [{ name: 'Light checker', side: 'light' }, { name: 'Dark checker', side: 'dark' }],
    front: checkerFaces(50, sides, false), back: checkerFaces(50, sides, true),
  });
  const { groups, add, into } = grouping();
  const side = (row: number, ranks: number[]) => ranks.flatMap(rank => Array.from({ length: 8 }, (_, file) => file)
    .filter(file => (rank + file) % 2 === 0).map(file => place(checker, row, square(file, rank).x, square(file, rank).y)));
  const instances = [
    ...into(add('Board', null, true, true), [place(board, 0, CENTER.x, CENTER.y)]),
    ...into(add('Light checkers'), side(0, [0, 1, 2])), ...into(add('Dark checkers'), side(1, [5, 6, 7])),
  ];
  return project(name, description, [board, checker], instances, seats(profile, ['#f1e6cc', '#a8382e']), groups, false, boardGrid(60, square(0, 0)));
}

export function goProject(name: string, description: string, profile: Profile): Project {
  const spacing = 30, first = 30, last = first + spacing * 18;
  const front: DesignNode[] = [];
  for (let line = 0; line < 19; line++) {
    const edge = line === 0 || line === 18, width = edge ? 2 : 1, at = first + line * spacing - width / 2;
    front.push(shape(`Row ${line + 1}`, { x: first, y: at, width: last - first, height: width, fill: '#3b2a17' }));
    front.push(shape(`Column ${line + 1}`, { x: at, y: first, width, height: last - first, fill: '#3b2a17' }));
  }
  for (const row of [3, 9, 15]) for (const column of [3, 9, 15]) {
    front.push(shape(`Star point ${row + 1}-${column + 1}`, { shapeKind: 'ellipse', x: first + column * spacing - 4, y: first + row * spacing - 4, width: 8, height: 8, fill: '#3b2a17' }));
  }
  const board = component('Go board', 'board', 600, 600, { color: '#dcb36b', front });
  // Stones look the same from both sides.
  const stoneFace = () => [
    shape('Black stone', { shapeKind: 'ellipse', x: 0, y: 0, width: 28, height: 28, fill: '#1d1d1f', ...when('side', 'black') }),
    shape('Black shine', { shapeKind: 'ellipse', x: 7, y: 5, width: 8, height: 5, fill: '#ffffff30', rotation: -25, ...when('side', 'black') }),
    shape('White stone', { shapeKind: 'ellipse', x: .5, y: .5, width: 27, height: 27, fill: '#f4f2ec', stroke: '#b9b3a4', strokeWidth: 1, ...when('side', 'white') }),
  ];
  const stone = component('Go stone', 'token', 28, 28, {
    stackable: true, stackTags: ['stone'], rows: [{ name: 'Black stone', side: 'black' }, { name: 'White stone', side: 'white' }],
    front: stoneFace(), back: stoneFace(),
  });
  const bowl = component('Stone bowl', 'token', 96, 96, { color: '#6b4a2b',
    front: [shape('Hollow', { shapeKind: 'ellipse', x: 10, y: 10, width: 76, height: 76, fill: '#8a6440', stroke: '#5a3d22', strokeWidth: 2 })] });
  const { groups, add, into } = grouping();
  // Each player's stones sit in their bowl, which is locked so the stones can be dragged off it, and order-locked so it
  // stays under them.
  const stones = (row: number, count: number, x: number, y: number) => [place(bowl, 0, x, y, { locked: true, orderLocked: true }), ...pile(stone, Array<number>(count).fill(row), x, y)];
  const instances = [
    ...into(add('Board', null, true, true), [place(board, 0, CENTER.x, CENTER.y)]),
    ...into(add('Black stones'), stones(0, 181, CENTER.x - 390, CENTER.y + 200)),
    ...into(add('White stones'), stones(1, 180, CENTER.x + 390, CENTER.y - 200)),
  ];
  // Stones snap onto the line crossings.
  return project(name, description, [board, stone, bowl], instances, seats(profile, ['#1d1d1f', '#f4f2ec']), groups, false,
    boardGrid(spacing, { x: CENTER.x - 300 + first, y: CENTER.y - 300 + first }));
}

// Tidewater Isles: an original game of settling tidal islands. Pointy-top hex tiles 97 wide and 112 tall (sides of
// 56) tile at 97 across and 84 down.
const HEX = { width: 97, height: 112 };
const HEX_OUTLINE = outline([[48.5, 0], [97, 28], [97, 84], [48.5, 112], [0, 84], [0, 28]]);
/** The round slot on each island tile, below its art, that holds the tide marker (or the squall). */
const SLOT = { x: 48.5, y: 79, size: 40 };
/** Edge directions of a pointy-top hex, in degrees anticlockwise from east; a neighbour lies 97 away across each. */
const HEX_SIDES = [0, 60, 120, 180, 240, 300];
/** Harbor piers: 56 wide between the corner posts, with the shore line `shore` below the top edge. */
const HARBOR = { width: 64, height: 52, shore: 8 };
/** Tile centres of the island's rows of 3, 4, 5, 4 and 3, relative to its middle. */
const ISLAND = [3, 4, 5, 4, 3].map((length, row) => Array.from({ length }, (_, column) => ({ x: (column - (length - 1) / 2) * HEX.width, y: (row - 2) * 84 })));
/**
 * The island's outer tile edges in order around it, clockwise from the top: each is a tile centre (relative to the
 * middle) and the direction it faces, with no tile across it.
 */
function coastEdges() {
  const cells = ISLAND.flat(), toward = (angle: number) => ({ x: Math.cos(angle * Math.PI / 180), y: -Math.sin(angle * Math.PI / 180) });
  const edges = cells.flatMap(cell => HEX_SIDES.filter(angle => !cells.some(other =>
    Math.hypot(other.x - cell.x - toward(angle).x * HEX.width, other.y - cell.y - toward(angle).y * HEX.width) < 1)).map(angle => ({ cell, angle })));
  const bearing = ({ cell, angle }: { cell: { x: number; y: number }; angle: number }) =>
    (Math.atan2(cell.x + toward(angle).x * 48.5, -(cell.y + toward(angle).y * 48.5)) + 2 * Math.PI) % (2 * Math.PI);
  return edges.sort((a, b) => bearing(a) - bearing(b)).map(edge => ({ ...edge, normal: toward(edge.angle) }));
}
const TERRAINS = [
  { terrain: 'reed', name: 'Reed marsh', resource: 'Reed', fill: '#7f9d55' },
  { terrain: 'clay', name: 'Clay banks', resource: 'Clay', fill: '#b9704a' },
  { terrain: 'salt', name: 'Salt flats', resource: 'Salt', fill: '#e2ded0' },
  { terrain: 'fish', name: 'Fishing shoals', resource: 'Fish', fill: '#4a92a6' },
  { terrain: 'stone', name: 'Sea cliffs', resource: 'Stone', fill: '#7d7f86' },
  { terrain: 'dunes', name: 'Dunes', resource: 'Nothing grows', fill: '#d9bf7f' },
];
const PLAYER_COLORS = TIDEWATER_COLORS;

/** Small drawings of each resource, laid out in a box of `size` at (x, y). */
function resourceArt(field: string, x: number, y: number, size: number): DesignNode[] {
  const s = size / 40, at = (dx: number, dy: number) => ({ x: x + dx * s, y: y + dy * s });
  const art = (name: string, value: string, values: Partial<DesignNode>) => shape(name, { ...values, ...when(field, value) });
  return [
    ...[6, 14, 22, 30].map((dx, index) => art(`Reed ${index + 1}`, 'reed', { ...at(dx, 8 + (index % 2) * 4), width: 2.5 * s, height: (28 - (index % 2) * 4) * s, fill: '#3f5a26', rotation: (index - 1.5) * 6 })),
    ...[6, 14, 22, 30].map((dx, index) => art(`Cattail ${index + 1}`, 'reed', { shapeKind: 'ellipse', ...at(dx - 1.5, 4 + (index % 2) * 4), width: 5.5 * s, height: 10 * s, fill: '#6b4a2b' })),
    ...[[2, 22], [20, 22], [11, 12]].map(([dx, dy], index) => art(`Brick ${index + 1}`, 'clay', { ...at(dx, dy), width: 18 * s, height: 9 * s, fill: '#8e4b2e', radius: 1.5 * s, stroke: '#f0c9a8', strokeWidth: .8 })),
    ...[[6, 10, 14], [22, 6, 12], [14, 22, 12]].map(([dx, dy, w], index) => art(`Crystal ${index + 1}`, 'salt', { shapeKind: 'polygon', sides: 4, ...at(dx, dy), width: w * s, height: w * s, fill: '#ffffff', stroke: '#a9a38c', strokeWidth: 1 })),
    ...[[4, 8], [16, 22]].flatMap(([dx, dy], index) => [
      art(`Fish ${index + 1}`, 'fish', { shapeKind: 'ellipse', ...at(dx, dy), width: 16 * s, height: 8 * s, fill: '#e7eef0' }),
      art(`Fish tail ${index + 1}`, 'fish', { shapeKind: 'polygon', sides: 3, ...at(dx + 14, dy), width: 8 * s, height: 8 * s, rotation: 90, fill: '#e7eef0' }),
    ]),
    ...[[2, 14, 20, 6], [18, 6, 18, 5], [12, 20, 22, 6]].map(([dx, dy, w, sides], index) => art(`Rock ${index + 1}`, 'stone', { shapeKind: 'polygon', sides, ...at(dx, dy), width: w * s, height: w * s, fill: index === 1 ? '#a3a5ab' : '#55575e' })),
    ...[[0, 18], [14, 10], [22, 24]].map(([dx, dy], index) => art(`Dune ${index + 1}`, 'dunes', { shapeKind: 'ellipse', ...at(dx, dy), width: 22 * s, height: 9 * s, fill: '#c3a35c' })),
  ];
}

const TIDE_CARDS = [
  { name: 'Harbor guard', count: 14, text: 'Move the squall to another tile and take a random card from a player beside it.' },
  { name: 'Shipwright', count: 2, text: 'Build two boardwalks for free.' },
  { name: 'Good catch', count: 2, text: 'Take any two resource cards from the supply.' },
  { name: 'Market day', count: 2, text: 'Name a resource. Every other player gives you all of theirs.' },
  { name: 'Relic', count: 5, text: 'Worth 1 point. Keep it hidden until it wins you the game.' },
];
const RULES = [
  { page: '1', title: 'Tidewater Isles', text: 'The tide has gone out on an unclaimed archipelago. Settle its islands, trade what the sea gives you and be the first to reach 10 points.\n\nTurn pages with Q and E.' },
  { page: '2', title: 'Setting up', text: 'The host chooses the settings in Game setup: the beginner island or a shuffled one, the points to win and whether the dice roll by themselves. The squall starts on the dunes.\n\nEach player takes the huts, lighthouses and boardwalks of one colour. In turn order, place a hut on a corner and a boardwalk beside it, then end your turn; then, in reverse order, a second pair. Take one resource for each tile touching your second hut, and the game begins.' },
  { page: '3', title: 'Your turn', text: 'Roll both dice. Every hut on a corner of a tile showing that tide marker takes one of its resource; a lighthouse takes two.\n\nThen trade: with other players on any terms, or with the supply (Trade in your banner) at 4 for 1, or 3 for 1 and 2 for 1 at harbors you have built beside. Then build, and end your turn.' },
  { page: '4', title: 'Building', text: 'Boardwalk: reed and clay. Lay it on a tile edge joined to your own pieces.\n\nHut: reed, clay, salt and fish. Build on a corner joined to your boardwalks, with no other hut on a neighbouring corner.\n\nLighthouse: two fish and three stone. It replaces one of your huts.\n\nTide card: salt, fish and stone.\n\nThe cost leaves your hand as you build; take a piece back the same turn to get it back.' },
  { page: '5', title: 'The squall', text: 'A roll of 7 brings the squall. Anyone holding more than 7 cards discards half of them, rounded down. Move the squall to another tile; it produces nothing while the squall is there. Take a random card from a player with a hut or lighthouse beside it.' },
  { page: '6', title: 'Winning', text: 'Huts are worth 1 point, lighthouses 2 and relics 1. The longest unbroken line of 5 or more boardwalks and the most harbor guards played (at least 3) are worth 2 points each, and pass to whoever beats them. Reach 10 points (or the goal the host chose) on your turn to win.' },
];

/**
 * Tidewater's popups, which its rules script shows on players' screens:
 * - Game setup: the host's settings (3 or 4 players, beginner or shuffled island, points to win, how the dice roll), at the left of
 *   the table view so the island stays in sight while it's dealt. Clicking a choice runs gameSetup with its layer's
 *   name; the chosen options light up by memory conditions.
 * - Notice: a note in the top-right corner (rolls, the squall, a piece placed out of turn) that closes by itself.
 * - Status: the banner at the bottom (above the zoom controls) saying whose turn it is. The banner of the seat whose
 *   turn it is says what to do next and has its buttons (by its data field buttons): End turn in the setup rounds, and
 *   Trade, Tide card and End turn during the game. Clicking one runs turnBar.
 * - Trade: trading with the supply, for the seat whose turn it is: what to give and what to take (lit by memory.trade),
 *   its rates and Make the trade. Clicking runs trade.
 * - Squall: whom to take a card from when the squall settles beside several players. Clicking runs squallChoice.
 * - Discard: after a 7, for each player holding more than 7 resource cards, which half to discard. Clicking runs discard.
 * - Pick resource: the resource a Market day or Good catch names. Clicking runs pickResource.
 * - Victory: over the blurred table once a player reaches the goal, closed for everyone at once.
 */
function tidewaterPopups() {
  const ink = '#24414b', teal = '#2d6f86', paper = '#f4ecd8', muted = '#4e5b4f';
  const text = (name: string, values: Partial<DesignNode>) => label(name, { color: ink, ...values });
  /** A choice: an outlined pill, lit while `chosen` (a memory condition) holds; its label, named `name`, is what's clicked. */
  const pill = (name: string, caption: string, x: number, y: number, width: number, chosen?: [string, string], height = 28) => [
    ...(chosen ? [shape(`${name} chosen`, { x, y, width, height, fill: '#cfe3e6', radius: height / 2, ...when(...chosen) })] : []),
    shape(`${name} edge`, { x, y, width, height, fill: 'transparent', stroke: teal, strokeWidth: 1.2, radius: height / 2 }),
    text(name, { x, y, width, height, text: caption, fontSize: 11.5, fontWeight: 600 }),
  ];
  const row = (name: string, y: number) => text(name, { x: 24, y, width: 110, height: 28, text: name, fontSize: 12, fontWeight: 600, align: 'start' });
  const setup = component('Game setup', 'popup', 360, 396, {
    action: 'gameSetup',
    popup: { anchor: 'left', margin: 24, fit: 'shrink', closable: false, dismiss: 'all' },
    front: [
      shape('Card', { x: 0, y: 0, width: 360, height: 396, fill: paper, stroke: '#c9bf9f', strokeWidth: 1, radius: 16 }),
      text('Kicker', { x: 24, y: 20, width: 312, height: 12, text: 'GAME SETUP', fontSize: 8, letterSpacing: 1.6, color: teal, align: 'start' }),
      text('Title', { x: 24, y: 34, width: 312, height: 30, text: 'Prepare the isles', font: 'Lora', fontSize: 21, align: 'start' }),
      text('Intro', { x: 24, y: 68, width: 312, height: 40, text: 'Choose how to play. The other players’ seats are added clockwise when the setup rounds start; then, in turn and back again, each places a hut and a boardwalk.',
        fontSize: 10.5, lineHeight: 1.4, color: muted, align: 'start', verticalAlign: 'start' }),
      row('Players', 122), ...pill('Three players', '3 players', 150, 122, 90, ['memory.playerCount', '3']), ...pill('Four players', '4 players', 246, 122, 90, ['memory.playerCount', '4']),
      row('Island', 166), ...pill('Beginner island', 'Beginner', 150, 166, 90, ['memory.randomIsland', 'false']), ...pill('Random island', 'Shuffled', 246, 166, 90, ['memory.randomIsland', 'true']),
      // Only for a shuffled island: deal it (again) now.
      shape('Shuffle island edge', { x: 246, y: 200, width: 90, height: 22, fill: 'transparent', stroke: teal, strokeWidth: 1, radius: 11, ...when('memory.randomIsland', 'true') }),
      text('Shuffle island', { x: 246, y: 200, width: 90, height: 22, text: 'Shuffle now', fontSize: 9.5, color: teal, ...when('memory.randomIsland', 'true') }),
      row('Points to win', 240), ...pill('Fewer points', '−', 150, 240, 40),
      text('Goal', { x: 196, y: 240, width: 44, height: 28, text: '{{memory.goal}}', font: 'Lora', fontSize: 18, fontWeight: 700 }),
      ...pill('More points', '+', 246, 240, 40),
      row('Dice', 284), ...pill('Automatic dice', 'Automatic', 150, 284, 90, ['memory.autoRoll', 'true']), ...pill('Dice button', 'With button', 246, 284, 90, ['memory.autoRoll', 'false']),
      text('Dice hint', { x: 150, y: 316, width: 186, height: 12, text: 'Automatic dice roll as each turn starts.', fontSize: 8, color: muted, align: 'start' }),
      shape('Start placing button', { x: 24, y: 338, width: 312, height: 38, fill: ink, radius: 10 }),
      text('Start placing', { x: 24, y: 338, width: 312, height: 38, text: 'Start the setup rounds', fontSize: 13, fontWeight: 600, color: '#f2ead6' }),
    ],
  });
  const notice = component('Notice', 'popup', 320, 92, {
    rows: [{ title: 'Player 2 rolled 8 (3 + 5)', text: 'Player 2 takes 1 reed; Player 3 takes 2 fish.' }],
    popup: { anchor: 'top-right', margin: 16, fit: 'shrink', duration: 6 },
    front: [
      shape('Card', { x: 0, y: 0, width: 320, height: 92, fill: paper, stroke: '#c9bf9f', strokeWidth: 1, radius: 12 }),
      shape('Accent', { x: 0, y: 14, width: 4, height: 64, fill: teal, radius: 2 }),
      text('Title', { x: 18, y: 12, width: 270, height: 20, text: '{{title}}', font: 'Lora', fontSize: 14, fontWeight: 700, align: 'start', autoFontSize: true, minFontSize: 9 }),
      text('Text', { x: 18, y: 34, width: 290, height: 48, text: '{{text}}', fontSize: 10.5, lineHeight: 1.35, color: muted, align: 'start', verticalAlign: 'start', autoFontSize: true, minFontSize: 7 }),
    ],
  });
  /** A small button in a popup: a filled pill whose label, named `name`, is what's clicked; shown while `shown` holds. */
  const button = (name: string, caption: string, x: number, y: number, width: number, height: number, fill: string, color: string, shown?: [string, string]) => [
    shape(`${name} button`, { x, y, width, height, fill, radius: height / 2, ...shown ? when(...shown) : {} }),
    label(name, { x, y, width, height, text: caption, fontSize: 11, fontWeight: 600, color, ...shown ? when(...shown) : {} }),
  ];
  const cream = '#f2ead6';
  const banner = component('Status', 'popup', 600, 40, {
    action: 'turnBar',
    rows: [{ text: 'Player 2 is placing their first hut and boardwalk.', buttons: 'none' }],
    popup: { anchor: 'bottom', margin: 12, y: -52, fit: 'shrink', closable: false },
    front: [
      shape('Pill', { x: 0, y: 0, width: 600, height: 40, fill: ink, radius: 20 }),
      // The text takes the room the buttons leave.
      text('Text', { x: 20, y: 0, width: 560, height: 40, text: '{{text}}', fontSize: 12.5, fontWeight: 600, color: cream, autoFontSize: true, minFontSize: 8, ...when('buttons', 'none') }),
      text('Text before End turn', { x: 20, y: 0, width: 440, height: 40, text: '{{text}}', fontSize: 12.5, fontWeight: 600, color: cream, autoFontSize: true, minFontSize: 8, align: 'start', ...when('buttons', 'end') }),
      text('Text before the buttons', { x: 20, y: 0, width: 290, height: 40, text: '{{text}}', fontSize: 12, fontWeight: 600, color: cream, autoFontSize: true, minFontSize: 8, align: 'start', ...when('buttons', 'play') }),
      ...button('End turn', 'End turn', 476, 6, 110, 28, '#d99a2b', ink, ['buttons', 'end']),
      ...button('Trade', 'Trade', 318, 6, 80, 28, cream, ink, ['buttons', 'play']),
      ...button('Tide card', 'Tide card', 404, 6, 90, 28, cream, ink, ['buttons', 'play']),
      ...button('End turn', 'End turn', 500, 6, 86, 28, '#d99a2b', ink, ['buttons', 'play']),
    ],
  });
  // Trading with the supply: five choices to give, five to take, the player's rates and the trade they'd make.
  const choices = (verb: string, y: number) => TERRAINS.slice(0, 5).flatMap(({ terrain, resource }, index) =>
    pill(`${verb} ${terrain}`, resource, 24 + index * 63.5, y, 58, [`memory.trade.${verb.toLowerCase()}`, terrain], 26));
  const trade = component('Trade', 'popup', 360, 272, {
    action: 'trade',
    popup: { anchor: 'left', margin: 24, fit: 'shrink', closable: true, dismiss: 'all' },
    front: [
      shape('Card', { x: 0, y: 0, width: 360, height: 272, fill: paper, stroke: '#c9bf9f', strokeWidth: 1, radius: 16 }),
      text('Kicker', { x: 24, y: 20, width: 280, height: 12, text: 'TRADE WITH THE SUPPLY', fontSize: 8, letterSpacing: 1.6, color: teal, align: 'start' }),
      text('Title', { x: 24, y: 34, width: 280, height: 26, text: 'Trade', font: 'Lora', fontSize: 19, align: 'start' }),
      text('Give title', { x: 24, y: 66, width: 312, height: 12, text: 'GIVE', fontSize: 8, letterSpacing: 1.2, color: muted, align: 'start' }),
      ...choices('Give', 80),
      text('Rates', { x: 24, y: 110, width: 312, height: 12, text: '{{memory.trade.rates}}', fontSize: 8, color: muted, align: 'start', autoFontSize: true, minFontSize: 6 }),
      text('Take title', { x: 24, y: 132, width: 312, height: 12, text: 'TAKE', fontSize: 8, letterSpacing: 1.2, color: muted, align: 'start' }),
      ...choices('Take', 146),
      text('Offer', { x: 24, y: 180, width: 312, height: 30, text: '{{memory.trade.text}}', fontSize: 10.5, lineHeight: 1.35, align: 'start', verticalAlign: 'start', autoFontSize: true, minFontSize: 7 }),
      shape('Make trade button', { x: 24, y: 216, width: 312, height: 36, fill: ink, radius: 10 }),
      text('Make trade', { x: 24, y: 216, width: 312, height: 36, text: 'Make the trade', fontSize: 13, fontWeight: 600, color: cream }),
    ],
  });
  // Whom to take a card from when the squall settles beside several players (up to three).
  const steal = component('Squall', 'popup', 340, 150, {
    action: 'squallChoice',
    rows: [{ text: 'The squall settles on the Reed marsh. Take a random card from:', show1: 'yes', name1: 'Player 2', show2: 'yes', name2: 'Player 3', show3: 'no', name3: '' }],
    popup: { anchor: 'center', margin: 60, fit: 'shrink', closable: false, dismiss: 'all' },
    front: [
      shape('Card', { x: 0, y: 0, width: 340, height: 150, fill: paper, stroke: '#4b5560', strokeWidth: 2, radius: 16 }),
      text('Kicker', { x: 24, y: 18, width: 292, height: 12, text: 'THE SQUALL', fontSize: 8, letterSpacing: 1.6, color: teal, align: 'start' }),
      text('Text', { x: 24, y: 34, width: 292, height: 48, text: '{{text}}', fontSize: 11.5, lineHeight: 1.4, align: 'start', verticalAlign: 'start', autoFontSize: true, minFontSize: 8 }),
      ...[1, 2, 3].flatMap(index => button(`Choice ${index}`, `{{name${index}}}`, 24 + (index - 1) * 99, 98, 94, 32, ink, cream, [`show${index}`, 'yes'])),
    ],
  });
  // Discarding half your resource cards after a 7: how many of each to discard (− and +), then Discard, or At random.
  const discard = component('Discard', 'popup', 360, 300, {
    action: 'discard',
    rows: [{ need: '4', left: 'Choose 4 more of the 4 cards to discard.', ready: 'no', have_reed: '3', reed: '0', have_clay: '2', clay: '0', have_salt: '1', salt: '0', have_fish: '2', fish: '0', have_stone: '1', stone: '0' }],
    popup: { anchor: 'center', margin: 40, fit: 'shrink', closable: false },
    front: [
      shape('Card', { x: 0, y: 0, width: 360, height: 300, fill: paper, stroke: '#4b5560', strokeWidth: 2, radius: 16 }),
      text('Kicker', { x: 24, y: 18, width: 312, height: 12, text: 'THE SQUALL', fontSize: 8, letterSpacing: 1.6, color: teal, align: 'start' }),
      text('Title', { x: 24, y: 32, width: 312, height: 26, text: 'Discard {{need}} cards', font: 'Lora', fontSize: 19, align: 'start' }),
      ...TERRAINS.slice(0, 5).flatMap(({ terrain, resource }, index) => {
        const y = 68 + index * 32;
        return [
          text(`${resource} name`, { x: 24, y, width: 80, height: 26, text: resource, fontSize: 12, fontWeight: 600, align: 'start' }),
          text(`${resource} held`, { x: 104, y, width: 80, height: 26, text: `of {{have_${terrain}}}`, fontSize: 10.5, color: muted, align: 'start' }),
          ...pill(`Less ${terrain}`, '−', 196, y, 30, undefined, 26),
          text(`${resource} chosen`, { x: 230, y, width: 40, height: 26, text: `{{${terrain}}}`, font: 'Lora', fontSize: 16, fontWeight: 700 }),
          ...pill(`More ${terrain}`, '+', 274, y, 30, undefined, 26),
        ];
      }),
      text('Left', { x: 24, y: 230, width: 312, height: 14, text: '{{left}}', fontSize: 10, color: muted, align: 'start', autoFontSize: true, minFontSize: 7 }),
      ...button('At random', 'At random', 24, 252, 110, 32, cream, ink),
      ...button('Discard', 'Discard', 142, 252, 194, 32, ink, cream, ['ready', 'yes']),
    ],
  });
  // A resource to name for a tide card (Market day takes it from everyone else; Good catch takes it from the supply).
  const pick = component('Pick resource', 'popup', 360, 160, {
    action: 'pickResource',
    rows: [{ title: 'Market day', text: 'Name a resource: every other player gives you all of theirs.' }],
    popup: { anchor: 'center', margin: 40, fit: 'shrink', closable: false },
    front: [
      shape('Card', { x: 0, y: 0, width: 360, height: 160, fill: paper, stroke: '#c9bf9f', strokeWidth: 1, radius: 16 }),
      text('Kicker', { x: 24, y: 18, width: 312, height: 12, text: 'TIDE CARD', fontSize: 8, letterSpacing: 1.6, color: teal, align: 'start' }),
      text('Title', { x: 24, y: 32, width: 312, height: 26, text: '{{title}}', font: 'Lora', fontSize: 19, align: 'start' }),
      text('Text', { x: 24, y: 62, width: 312, height: 32, text: '{{text}}', fontSize: 10.5, lineHeight: 1.35, color: muted, align: 'start', verticalAlign: 'start', autoFontSize: true, minFontSize: 7 }),
      ...TERRAINS.slice(0, 5).flatMap(({ terrain, resource }, index) => button(`Pick ${terrain}`, resource, 24 + index * 63.5, 108, 58, 30, ink, cream)),
    ],
  });
  const victory = component('Victory', 'popup', 380, 220, {
    rows: [{ name: 'Crimson', text: "Crimson's huts and lighthouses alone are worth 10 points, reaching the goal of 10." }],
    popup: { anchor: 'center', margin: 60, fit: 'shrink', blur: true, dismiss: 'all' },
    front: [
      shape('Card', { x: 0, y: 0, width: 380, height: 220, fill: ink, stroke: '#d99a2b', strokeWidth: 2, radius: 18 }),
      shape('Beam', { shapeKind: 'polygon', sides: 3, x: 150, y: 18, width: 80, height: 46, rotation: 180, fill: '#d99a2b40' }),
      shape('Light', { shapeKind: 'ellipse', x: 178, y: 24, width: 24, height: 24, fill: '#f2cf4a' }),
      text('Kicker', { x: 30, y: 70, width: 320, height: 12, text: 'VICTORY', fontSize: 9, letterSpacing: 2, color: '#d99a2b' }),
      text('Title', { x: 30, y: 86, width: 320, height: 40, text: '{{name}} wins!', font: 'Lora', fontSize: 28, color: '#f2ead6', autoFontSize: true, minFontSize: 14 }),
      text('Text', { x: 40, y: 134, width: 300, height: 60, text: '{{text}}', fontSize: 12, lineHeight: 1.4, color: '#cfe3e6', autoFontSize: true, minFontSize: 8 }),
    ],
  });
  return { setup, notice, banner, trade, steal, discard, pick, victory };
}

export function tidewaterProject(name: string, description: string, profile: Profile): Project {
  const terrainRows = TERRAINS.map(({ terrain, name, resource }) => ({ name, terrain, resource }));
  const tile = component('Island tile', 'card', HEX.width, HEX.height, {
    flippable: true, stackable: true, stackTags: ['tile'], gridTags: ['tile'], shufflable: true, previewWhenLocked: true, rotationStep: 60, rows: terrainRows,
    front: [
      ...TERRAINS.map(({ terrain, name, fill }) => shape(name, { shapeKind: 'path', x: 0, y: 0, ...HEX, points: HEX_OUTLINE, fill, stroke: '#1f2b2633', strokeWidth: 1.5, ...when('terrain', terrain) })),
      // The art and resource name fill the upper half, leaving the number slot free below them.
      ...resourceArt('terrain', 31.5, 11, 34),
      label('Resource', { x: 8, y: 45, width: 81, height: 12, text: '{{resource}}', fontSize: 6.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: '#1f2b26cc' }),
      shape('Number slot', { shapeKind: 'ellipse', x: SLOT.x - SLOT.size / 2, y: SLOT.y - SLOT.size / 2, width: SLOT.size, height: SLOT.size, fill: '#f6efdc66', stroke: '#1f2b2666', strokeWidth: 1.5 }),
      shape('Number slot well', { shapeKind: 'ellipse', x: SLOT.x - 13, y: SLOT.y - 13, width: 26, height: 26, fill: '#1f2b2614' }),
    ],
    back: [
      shape('Sea', { shapeKind: 'path', x: 0, y: 0, ...HEX, points: HEX_OUTLINE, fill: '#2d6f86', stroke: '#1f4c5c', strokeWidth: 1.5 }),
      ...[38, 52, 66].map((y, index) => shape(`Wave ${index + 1}`, { x: 22 + (index % 2) * 10, y, width: 44, height: 3, radius: 2, fill: '#ffffff40' })),
    ],
  });
  const numbers = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12];
  const marker = component('Tide marker', 'token', 38, 38, {
    color: '#efe3c4', stackable: true, stackTags: ['marker'], gridTags: ['slot'], shufflable: true, previewWhenLocked: true,
    rows: numbers.map(number => ({ number: String(number), pips: '•'.repeat(6 - Math.abs(7 - number)), hot: number === 6 || number === 8 ? 'yes' : 'no' })),
    front: [
      label('Number', { x: 0, y: 4, width: 38, height: 20, text: '{{number}}', font: 'Lora', fontSize: 17, fontWeight: 700, color: '#2c2a24', ...when('hot', 'no') }),
      label('Hot number', { x: 0, y: 4, width: 38, height: 20, text: '{{number}}', font: 'Lora', fontSize: 17, fontWeight: 700, color: '#b23a2c', ...when('hot', 'yes') }),
      label('Pips', { x: 0, y: 22, width: 38, height: 10, text: '{{pips}}', fontSize: 8, letterSpacing: -1, color: '#6d6450' }),
    ],
  });
  const sea = component('Open sea', 'board', 720, 620, {
    color: '#2a6a80',
    front: [
      // Shallows and a narrow beach follow the island's coast, so the harbor piers reach out over the water.
      ...[{ part: 'Shallows', radius: 74, fill: '#3f8a9c' }, { part: 'Beach', radius: 63, fill: '#d8c48f' }].flatMap(({ part, radius, fill }) => ISLAND.flat().map((cell, index) =>
        shape(`${part} ${index + 1}`, { shapeKind: 'polygon', sides: 6, x: 360 + cell.x - radius, y: 310 + cell.y - radius, width: radius * 2, height: radius * 2, fill }))),
      ...[[40, 90], [610, 120], [70, 520], [600, 540], [330, 590]].map(([x, y], index) => shape(`Swell ${index + 1}`, { x, y, width: 50, height: 4, radius: 2, fill: '#ffffff26' })),
      label('Title', { x: 18, y: 14, width: 240, height: 22, text: 'TIDEWATER ISLES', font: 'Lora', fontSize: 15, letterSpacing: 2, align: 'start', color: '#d7ecef' }),
    ],
  });
  const harbors = [{ good: 'Any', ratio: '3:1' }, ...TERRAINS.slice(0, 5).map(({ resource }) => ({ good: resource, ratio: '2:1' }))];
  // A pier drawn pointing down from a coastal tile edge along its top (HARBOR.shore), as wide as the edge, with a
  // post on each of the two corners it serves. It is rotated to face out from its edge.
  const wood = { fill: '#b98a52', stroke: '#5e4128', strokeWidth: 1 };
  const pier = () => [
    shape('Left gangway', { shapeKind: 'path', x: 4, y: 8, width: 22, height: 21, points: outline([[1, 0], [8, 0], [22, 17], [16, 21]]), ...wood }),
    shape('Right gangway', { shapeKind: 'path', x: 38, y: 8, width: 22, height: 21, points: outline([[21, 0], [14, 0], [0, 17], [6, 21]]), ...wood }),
    shape('Pier', { x: 10, y: 24, width: 44, height: 27, radius: 4, ...wood, fill: '#c99a5c', strokeWidth: 1.2 }),
  ];
  const posts = () => [0, HARBOR.width - 8].map((x, index) => shape(`${index ? 'Right' : 'Left'} corner post`, { shapeKind: 'ellipse', x, y: HARBOR.shore - 4, width: 8, height: 8, fill: '#f1e7cf', stroke: '#5e4128', strokeWidth: 1.5 }));
  const harbor = component('Harbor', 'card', HARBOR.width, HARBOR.height, {
    previewWhenLocked: true, rotationStep: 60, rows: harbors.map(({ good, ratio }) => ({ name: `${good} ${ratio}`, ratio, good })),
    front: [
      ...pier(),
      shape('Sign', { x: 14, y: 27, width: 36, height: 21, radius: 3, fill: '#f1e7cf', stroke: '#5e412866', strokeWidth: .8 }),
      label('Ratio', { x: 14, y: 27, width: 36, height: 13, text: '{{ratio}}', fontSize: 10, fontWeight: 700, color: '#2c4650' }),
      label('Good', { x: 14, y: 38, width: 36, height: 9, text: '{{good}}', fontSize: 5.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: .5, color: '#55707a' }),
      ...posts(),
    ],
    // The back is the bare pier, planked, without its trade sign.
    back: [...pier(), ...[21, 32, 43].map((x, index) => shape(`Plank gap ${index + 1}`, { x, y: 25, width: 1, height: 25, fill: '#5e412855' })), ...posts()],
  });
  const colorRows = PLAYER_COLORS.map(({ color, name }) => ({ name, color }));
  const colored = (part: string, values: (fill: string, edge: string) => Partial<DesignNode>) =>
    PLAYER_COLORS.map(({ color, name, fill, edge }) => shape(`${name} ${part}`, { ...values(fill, edge), ...when('color', color) }));
  // Huts, lighthouses and boardwalks look the same from both sides, so a printed piece has a back.
  const hutFace = () => colored('hut', (fill, edge) => ({ shapeKind: 'path', x: 0, y: 0, width: 26, height: 26, points: outline([[13, 1], [25, 11], [25, 25], [1, 25], [1, 11]]), fill, stroke: edge, strokeWidth: 1.5 }));
  const hut = component('Hut', 'card', 26, 26, { stackable: true, stackTags: ['hut'], gridTags: ['corner'], rotationStep: 30, rows: colorRows, front: hutFace(), back: hutFace() });
  const lighthouseFace = () => [
    shape('Lamp', { x: 8, y: 1, width: 10, height: 9, radius: 2, fill: '#f6dc84', stroke: '#6d5a1f', strokeWidth: 1 }),
    ...colored('tower', (fill, edge) => ({ shapeKind: 'path', x: 0, y: 0, width: 26, height: 38, points: outline([[6, 10], [20, 10], [24, 37], [2, 37]]), fill, stroke: edge, strokeWidth: 1.5 })),
    shape('Band', { x: 5, y: 22, width: 16, height: 3, fill: '#00000033' }),
  ];
  const lighthouse = component('Lighthouse', 'card', 26, 38, { stackable: true, stackTags: ['lighthouse'], gridTags: ['corner'], rotationStep: 30, rows: colorRows, front: lighthouseFace(), back: lighthouseFace() });
  // Boardwalks lie along tile edges (at 30, 90 or 150 degrees), so they turn in sixths from an edge angle.
  const boardwalkFace = () => [
    ...colored('boardwalk', (fill, edge) => ({ x: 0, y: 5, width: 44, height: 10, radius: 2, fill, stroke: edge, strokeWidth: 1.2 })),
    ...[11, 22, 33].map((x, index) => shape(`Plank gap ${index + 1}`, { x, y: 6, width: 1.2, height: 8, fill: '#00000040' })),
  ];
  const boardwalk = component('Boardwalk', 'card', 44, 20, { stackable: true, stackTags: ['boardwalk'], gridTags: ['edge'], rotationStep: 60, rows: colorRows, front: boardwalkFace(), back: boardwalkFace() });
  const resource = component('Resource', 'card', 64, 90, {
    color: '#f4ecd8', flippable: true, hand: true, hideInHand: true, stackable: true, stackTags: ['resource'], shufflable: true,
    rows: TERRAINS.slice(0, 5).map(({ terrain, resource }) => ({ name: resource, terrain })),
    front: [
      ...TERRAINS.slice(0, 5).map(({ terrain, fill }) => shape(`${terrain} panel`, { x: 5, y: 5, width: 54, height: 58, radius: 6, fill, ...when('terrain', terrain) })),
      ...resourceArt('terrain', 12, 14, 40),
      label('Name', { x: 0, y: 66, width: 64, height: 18, text: '{{name}}', font: 'Lora', fontSize: 11, color: '#2c3a33' }),
    ],
    back: [
      shape('Back', { x: 0, y: 0, width: 64, height: 90, radius: 8, fill: '#2d6f86' }),
      label('Back title', { x: 0, y: 30, width: 64, height: 30, text: 'TIDE\nWATER', font: 'Lora', fontSize: 10, letterSpacing: 2, color: '#d7ecef' }),
    ],
  });
  const tideCard = component('Tide card', 'card', 80, 112, {
    color: '#f2ead6', flippable: true, hand: true, hideInHand: true, stackable: true, stackTags: ['tide card'], shufflable: true,
    rows: TIDE_CARDS.map(({ name, text }) => ({ name, text })),
    front: [
      shape('Header', { x: 0, y: 0, width: 80, height: 30, fill: '#2d6f86' }),
      label('Title', { x: 4, y: 0, width: 72, height: 30, text: '{{name}}', font: 'Lora', fontSize: 10, color: '#f2ead6' }),
      label('Rules', { x: 7, y: 36, width: 66, height: 68, text: '{{text}}', fontSize: 7, lineHeight: 1.35, verticalAlign: 'start', color: '#3a4741' }),
    ],
    back: [
      shape('Back', { x: 0, y: 0, width: 80, height: 112, radius: 8, fill: '#1f4f60' }),
      shape('Swirl', { shapeKind: 'ellipse', x: 22, y: 38, width: 36, height: 36, fill: 'transparent', stroke: '#d7ecef80', strokeWidth: 2 }),
      label('Back title', { x: 0, y: 80, width: 80, height: 18, text: 'TIDE CARD', fontSize: 8, letterSpacing: 2, color: '#d7ecef' }),
    ],
  });
  const award = component('Award', 'card', 100, 64, {
    color: '#e9dcb6', flippable: false, previewWhenLocked: true,
    rows: [{ name: 'Longest boardwalk', text: '2 points · an unbroken line of 5 or more boardwalks' }, { name: 'Strongest guard', text: '2 points · 3 or more harbor guards played' }],
    front: [
      label('Title', { x: 4, y: 6, width: 92, height: 18, text: '{{name}}', font: 'Lora', fontSize: 10, color: '#3b3424' }),
      label('Rule', { x: 6, y: 26, width: 88, height: 32, text: '{{text}}', fontSize: 6.5, lineHeight: 1.3, color: '#5d5540' }),
    ],
  });
  const costs = component('Building costs', 'card', 130, 86, {
    color: '#f4ecd8', previewWhenLocked: true,
    front: [
      label('Title', { x: 0, y: 4, width: 130, height: 16, text: 'BUILDING COSTS', fontSize: 7.5, letterSpacing: 1.5, color: '#2d6f86' }),
      label('Costs', { x: 8, y: 22, width: 114, height: 58, align: 'start', verticalAlign: 'start', fontSize: 7, lineHeight: 1.55, color: '#33403a',
        text: 'Boardwalk — reed, clay\nHut — reed, clay, salt, fish\nLighthouse — 2 fish, 3 stone\nTide card — salt, fish, stone' }),
    ],
  });
  const squall = component('Squall', 'token', 46, 46, {
    color: '#4b5560', gridTags: ['slot'],
    front: [
      shape('Cloud left', { shapeKind: 'ellipse', x: 7, y: 16, width: 18, height: 14, fill: '#d6dde3' }),
      shape('Cloud top', { shapeKind: 'ellipse', x: 14, y: 10, width: 20, height: 18, fill: '#e7ecf0' }),
      shape('Cloud right', { shapeKind: 'ellipse', x: 23, y: 16, width: 16, height: 13, fill: '#d6dde3' }),
      shape('Bolt', { shapeKind: 'path', x: 18, y: 26, width: 10, height: 14, points: outline([[6, 0], [0, 8], [4, 8], [2, 14], [10, 5], [6, 5]]), fill: '#f2cf4a' }),
    ],
  });
  const book = component('Tidewater rules', 'book', 240, 320, {
    color: '#f3eedf', rows: RULES,
    front: [
      shape('Page edge', { x: 8, y: 8, width: 224, height: 304, fill: 'transparent', stroke: '#c9bf9f', strokeWidth: 1.5, radius: 6 }),
      label('Title', { x: 20, y: 24, width: 200, height: 34, text: '{{title}}', font: 'Lora', fontSize: 19, color: '#24414b' }),
      label('Body', { x: 24, y: 68, width: 192, height: 210, text: '{{text}}', fontSize: 9.5, lineHeight: 1.45, align: 'start', verticalAlign: 'start', color: '#4e5b4f' }),
      label('Page number', { x: 90, y: 282, width: 60, height: 18, text: '{{page}}', fontSize: 9, color: '#9a9172' }),
    ],
  });
  const die = pipDie('Die', '#f4efe2', '#2b2622', 44);
  // Buttons run the rules script (src/tidewaterScript.ts); the scoreboard shows its memory.
  const button = (name: string, text: string, action: string, color: string) => component(name, 'button', 140, 40, {
    color, action, front: [label('Label', { x: 0, y: 0, width: 140, height: 40, text, color: '#f2ead6', fontSize: 14, fontWeight: 600 })],
  });
  const setupButton = button('Game setup button', 'Game setup', 'openSetup', '#24414b');
  const rollButton = button('Roll dice', 'Roll dice', 'rollDice', '#2d6f86');
  const scoreboard = component('Scoreboard', 'card', 160, 112, {
    color: '#f4ecd8', previewWhenLocked: true,
    front: [
      label('Last roll title', { x: 0, y: 6, width: 160, height: 10, text: 'LAST ROLL', fontSize: 7, letterSpacing: 1.5, color: '#2d6f86' }),
      label('Last roll', { x: 0, y: 16, width: 160, height: 26, text: '{{memory.lastRoll}}', font: 'Lora', fontSize: 22, fontWeight: 700, color: '#24414b' }),
      label('Round', { x: 0, y: 42, width: 160, height: 11, text: 'Round {{memory.round}} · first to {{memory.goal}} points', fontSize: 6.5, color: '#6d6450' }),
      // A colour's row shows while it's in play (the host can choose 3 players).
      ...PLAYER_COLORS.flatMap(({ color, name, fill, edge }, index) => [
        shape(`${name} dot`, { shapeKind: 'ellipse', x: 34, y: 60 + index * 12, width: 8, height: 8, fill, stroke: edge, strokeWidth: 1, ...when(`memory.inPlay.${color}`, 'true') }),
        label(`${name} name`, { x: 48, y: 57 + index * 12, width: 60, height: 14, text: name, fontSize: 8, align: 'start', color: '#33403a', ...when(`memory.inPlay.${color}`, 'true') }),
        label(`${name} points`, { x: 96, y: 57 + index * 12, width: 30, height: 14, text: `{{memory.points.${color}}}`, fontSize: 8, fontWeight: 700, align: 'end', color: '#33403a', ...when(`memory.inPlay.${color}`, 'true') }),
      ]),
    ],
  });

  const { setup, notice, banner, trade, steal, discard, pick, victory } = tidewaterPopups();

  // The beginner island (see TIDEWATER_ISLAND): rows of 3, 4, 5, 4 and 3 tiles, with no 6 and 8 markers next to each
  // other. The host can deal a shuffled one in Game setup.
  const { terrains: layout, markers } = TIDEWATER_ISLAND;
  // The island is laid out in locked groups: the sea, tiles, tide markers and harbors stay put while huts, boardwalks
  // and the squall are placed on them (tiles, markers and harbors still show their hover preview). Unlock a group in the Pieces panel to rearrange it, for example to deal a
  // random island. The whole island has its order locked, so moving the squall doesn't raise it over the huts and
  // boardwalks or move the island up the Pieces panel.
  const { groups, add, into } = grouping();
  const island = add('Island', null, false, true), tiles: Instance[] = [], tides: Instance[] = [], harborPieces: Instance[] = [];
  let storm: Instance | undefined;
  layout.forEach((row, rowIndex) => row.forEach((terrain, column) => {
    const x = CENTER.x + ISLAND[rowIndex][column].x, y = CENTER.y + ISLAND[rowIndex][column].y;
    tiles.push(place(tile, TERRAINS.findIndex(item => item.terrain === terrain), x, y));
    // The marker (or the squall, on the dunes) sits in the tile's number slot.
    const number = markers[rowIndex][column], slotX = x + SLOT.x - HEX.width / 2, slotY = y + SLOT.y - HEX.height / 2;
    if (number) tides.push(place(marker, numbers.indexOf(number), slotX, slotY));
    else storm = place(squall, 0, slotX, slotY);
  }));
  // Nine harbors spread around the 30 coastal edges, 3, 3 and 4 edges apart, each pier flush against its edge
  // (the edge's middle is 48.5 from the tile centre) and turned so it points out to sea.
  const coast = coastEdges();
  TIDEWATER_ISLAND.harbors.forEach((row, index) => {
    const { cell, angle, normal } = coast[1 + Math.floor(index / 3) * 10 + [0, 3, 6][index % 3]];
    const reach = 48.5 + HARBOR.height / 2 - HARBOR.shore;
    harborPieces.push(place(harbor, row, CENTER.x + cell.x + normal.x * reach, CENTER.y + cell.y + normal.y * reach, { rotation: (270 - angle + 360) % 360 }));
  });
  const instances: Instance[] = [
    ...into(add('Open sea', island, true), [place(sea, 0, CENTER.x, CENTER.y)]),
    ...into(add('Island tiles', island, true), tiles), ...into(add('Tide markers', island, true), tides),
    ...into(add('Harbors', island, true), harborPieces), ...into(island, [storm!]),
  ];
  const supply = add('Supply');
  // The supply piles have ids the rules script knows: it pays building costs onto resource-reed, ... and buys tide
  // cards from tide-deck.
  instances.push(...into(add('Resources', supply), TERRAINS.slice(0, 5).flatMap(({ terrain }, row) => pile(resource, Array<number>(19).fill(row), 1450, 330 + row * 100, {}, `resource-${terrain}`))));
  const deck = TIDE_CARDS.flatMap(({ count }, row) => Array<number>(count).fill(row));
  for (let index = deck.length - 1; index > 0; index--) { const swap = Math.floor(Math.random() * (index + 1)); [deck[index], deck[swap]] = [deck[swap], deck[index]]; }
  instances.push(...into(supply, [
    ...pile(tideCard, deck, 520, 330, { flipped: true }, 'tide-deck'),
    // The award cards are locked: the rules script moves them to whoever holds them.
    ...TIDEWATER_AWARDS.map((spot, row) => place(award, row, spot.x, spot.y, { locked: true })),
    place(die, 2, 495, 603, { rotation: 8 }), place(die, 4, 550, 607, { rotation: -6 }),
    place(book, 0, 520, 810, { scale: .55, orderLocked: true }),
  ]));
  // The buttons and scoreboard stay put (buttons still press while locked) and keep their place in the order.
  instances.push(...into(add('Controls', null, false, true), [
    place(setupButton, 0, 520, 105, { locked: true }), place(scoreboard, 0, 520, 190, { locked: true }), place(rollButton, 0, 520, 665, { locked: true }),
  ]));

  // Each colour's pieces lie in front of its seat, clockwise from the bottom, at the seat's spots (see TIDEWATER_SEATS).
  TIDEWATER_SEATS.forEach(({ color, name, ring: { rotation }, spots }, index) => {
    // The piles have ids the rules script knows (hut-crimson, ...): it sends pieces placed wrongly back, and pieces
    // taken back go there.
    instances.push(...into(add(`${name} pieces`), [
      ...pile(hut, Array<number>(5).fill(index), spots.hut.x, spots.hut.y, { rotation }, `hut-${color}`),
      ...pile(lighthouse, Array<number>(4).fill(index), spots.lighthouse.x, spots.lighthouse.y, { rotation }, `lighthouse-${color}`),
      // Across the seat, turned to the nearest tile-edge angle.
      ...pile(boardwalk, Array<number>(15).fill(index), spots.boardwalk.x, spots.boardwalk.y, { rotation: (30 + 60 * Math.floor((rotation + 60) / 60) + 360) % 360 }, `boardwalk-${color}`),
      // The building costs card is a reference, so it is locked in front of its player, its order too (it still shows
      // its preview).
      place(costs, 0, spots.costs.x, spots.costs.y, { rotation, locked: true, orderLocked: true }),
    ]));
  });
  // The table starts with the host's seat alone, at the bottom; the rules script adds the others' seats (left, top and
  // right, so turns go clockwise) once the host has chosen how many play. The top and bottom seats sit a little further
  // out than the default ring, so the cards fanned out above their table hands stay clear of the pieces in front of them.
  const { x, y, rotation } = TIDEWATER_SEATS[0];
  const players: Player[] = [{ id: uid('player'), owner: 'local', name: profile.name, color: profile.color, x, y, rotation }];
  const host = players[0].id;
  // The other colours' pieces are locked for the host (and their place in the order) until the setup rounds give them
  // to their players; the dice and the squall are locked for the host until the game begins. These locks name the
  // seats they cover, so the rules script can still move the pieces.
  for (const group of groups) if (PLAYER_COLORS.slice(1).some(color => group.name === `${color.name} pieces`)) Object.assign(group, { lockPlayers: [host], orderLockPlayers: [host] });
  for (const item of instances) if (item.componentId === die.id || item.componentId === squall.id) item.lockPlayers = [host];
  // Only the host sees Game setup.
  for (const item of instances) if (item.componentId === setupButton.id) Object.assign(item, { hidden: true, hidePlayers: [host] });
  // Roll dice starts hidden from everyone (seats that join later too): the rules script shows it once the game starts,
  // if the dice don't roll by themselves, and hides Game setup once the setup rounds start.
  for (const item of instances) if (item.componentId === rollButton.id) item.hidden = true;
  // Only tiles, buildings, boardwalks, tide markers and the squall snap; everything else moves freely.
  const components = [sea, tile, marker, squall, harbor, hut, lighthouse, boardwalk, resource, tideCard, award, costs, die, book, setupButton, rollButton, scoreboard]
    .map(item => item.gridTags ? item : { ...item, snapToGrid: false });
  // The rules script runs the setup and the game; its memory starts here, since onLoad only runs when scripts are saved.
  // The game starts in its setup phase, with the first seat as host.
  const memory = {
    colors: PLAYER_COLORS.map(item => item.color), playerCount: 4, inPlay: Object.fromEntries(PLAYER_COLORS.map(item => [item.color, true])),
    phase: 'setup', host, randomIsland: false, shuffled: false, goal: 10,
    autoRoll: true, round: 0, lastRoll: '–', points: Object.fromEntries(PLAYER_COLORS.map(item => [item.color, 0])),
  };
  // The host sees Game setup as soon as the table opens; everyone else (watchers, and seats as they're added) sees whom
  // they're waiting for: that banner is shown to everyone but closed for the host.
  const popups = [
    { id: uid('popup'), componentId: setup.id, row: 0, to: [host] },
    { id: uid('popup'), componentId: banner.id, row: 0, data: { text: `Waiting for ${profile.name} to choose the settings and deal the island.` }, closed: [host] },
  ];
  return { ...project(name, description, [...components, setup, notice, banner, trade, steal, discard, pick, victory], instances, players, groups, true), grids: islandGrids(),
    scripts: [{ id: 'tidewater-rules', name: 'Tidewater rules', source: TIDEWATER_SCRIPT }], memory, popups };
}

export function gameProject(id: GameProjectId, name: string, description: string, profile: Profile): Project {
  const build = { wildwood: wildwoodProject, chess: chessProject, checkers: checkersProject, go: goProject, tidewater: tidewaterProject }[id];
  return build(name, description, profile);
}
