import { describe, expect, it } from 'vitest';
import { covers, scopeOf, seatsCovered } from '../src/access';
import { applyCommand, projectSchema, validateProject, withGroupLocks, type Instance, type Project } from '../src/domain';
import { GAME_PROJECTS, gameProject } from '../src/gameProjects';
import { hasOpenFace } from '../src/ComponentView';
import { applyBindings } from '../src/bindings';
import { snapToGrid } from '../src/playgroundPreview';
import { snapOf, snapTarget } from '../src/grids';
import { checkScriptSyntax, scriptFunctions } from '../src/scripting';
import { TIDEWATER_SCRIPT, TIDEWATER_SEATS } from '../src/tidewaterScript';
import { buildFamily, descendantsOf } from '../src/pieceFamilies';
import { applyPlaygroundCommand, emptyPlaygroundHistory, undoPlayground } from '../src/playgroundHistory';

const profile = { name: 'Tester', color: '#b7cc91' };
const build = (id: Parameters<typeof gameProject>[0]) => validateProject(projectSchema.parse(gameProject(id, 'Game', 'About the game', profile)));
const componentNamed = (project: Project, name: string) => project.components.find(component => component.name === name)!;
const piecesOf = (project: Project, name: string) => project.instances.filter(instance => instance.componentId === componentNamed(project, name).id);
const emptyNamed = (project: Project, name: string) => project.instances.find(instance => instance.empty?.name === name)!;
const count = (project: Project, name: string, row?: number) => project.instances.filter(instance =>
  project.components.find(component => component.id === instance.componentId)?.name === name && (row === undefined || instance.row === row)).length;

describe('game projects', () => {
  it('builds every listed game as a valid project seated with the profile first', () => {
    for (const { id } of GAME_PROJECTS) {
      const project = build(id);
      expect(project.name).toBe('Game');
      expect(project.players[0]).toMatchObject({ name: 'Tester', color: '#b7cc91' });
      // The board is placed and locked (by the empty piece holding it), so pieces can be box-selected over it.
      expect(withGroupLocks(project).instances[0].locked).toBe(true);
    }
  });

  it('files every piece in a named empty piece and locks the parts that never move', () => {
    /** The pieces a named empty piece holds, those of the empty pieces in it too. */
    const named = (project: Project, name: string) => {
      const empty = emptyNamed(project, name);
      expect(empty, name).toBeDefined();
      return descendantsOf(buildFamily(project.instances), empty.id).filter(item => !item.empty);
    };
    const kind = (project: Project, id: string) => project.components.find(component => component.id === id)!.kind;
    const lockedEmpties = (project: Project) => project.instances.filter(item => item.empty && item.locked).map(item => item.empty!.name);
    const heldByParent = (project: Project, items: Instance[]) => items.every(item => !item.locked && covers(item, project.instances, 'lock'));
    for (const { id } of GAME_PROJECTS) {
      const project = build(id);
      expect(project.instances.every(item => item.empty || project.instances.find(other => other.id === item.parent)?.empty)).toBe(true);
      // Boards are held in place by the lock of the empty piece holding them rather than their own, so unlocking it frees them.
      expect(heldByParent(project, project.instances.filter(item => !item.empty && kind(project, item.componentId) === 'board'))).toBe(true);
    }
    for (const id of ['chess', 'checkers', 'go'] as const) {
      const project = build(id);
      expect(lockedEmpties(project)).toEqual(['Board']);
      expect(named(project, 'Board')).toHaveLength(1);
    }
    const chess = build('chess');
    expect([named(chess, 'White pieces').length, named(chess, 'Black pieces').length]).toEqual([16, 16]);
    expect(named(chess, 'White pieces').every(item => chess.components[1].rows[item.row].side === 'white' && !item.locked)).toBe(true);
    const checkers = build('checkers');
    expect([named(checkers, 'Light checkers').length, named(checkers, 'Dark checkers').length]).toEqual([12, 12]);
    const wildwood = build('wildwood');
    expect(lockedEmpties(wildwood)).toEqual(['Clearing', 'Wanderer’s path']);
    // (The spirit cards include one hidden from everyone, which game master mode shows.)
    expect([named(wildwood, 'Spirit cards').length, named(wildwood, 'Amber and die').length, named(wildwood, 'Wanderers').length]).toEqual([16, 15, 2]);
    const go = build('go');
    const black = named(go, 'Black stones');
    expect(black.filter(item => item.locked).map(item => go.components.find(component => component.id === item.componentId)!.name)).toEqual(['Stone bowl']);
    expect(black.filter(item => !item.locked)).toHaveLength(181);

    const tidewater = build('tidewater');
    expect(lockedEmpties(tidewater)).toEqual(['Open sea', 'Island tiles', 'Tide markers', 'Harbors']);
    for (const name of ['Open sea', 'Island tiles', 'Tide markers', 'Harbors']) expect(heldByParent(tidewater, named(tidewater, name)), name).toBe(true);
    expect([named(tidewater, 'Island tiles').length, named(tidewater, 'Tide markers').length, named(tidewater, 'Harbors').length]).toEqual([19, 18, 9]);
    // The squall moves during play; the unlocked Island holds it beside the locked empty pieces in it.
    expect(named(tidewater, 'Island').filter(item => !covers(item, tidewater.instances, 'lock'))
      .map(item => tidewater.components.find(component => component.id === item.componentId)!.name)).toEqual(['Squall']);
    // The locked island parts players read during play still show their hover preview.
    expect(tidewater.components.filter(component => component.previewWhenLocked).map(component => component.name)).toEqual(['Island tile', 'Tide marker', 'Harbor', 'Award', 'Building costs', 'Scoreboard']);
    // In the supply only the award cards are locked: the rules script moves them to whoever holds them.
    expect(named(tidewater, 'Supply').filter(item => item.locked).map(item => tidewater.components.find(component => component.id === item.componentId)!.name)).toEqual(['Award', 'Award']);
    for (const { name } of [{ name: 'Crimson' }, { name: 'Azure' }, { name: 'Ivory' }, { name: 'Amber' }]) {
      const pieces = named(tidewater, `${name} pieces`);
      expect(pieces).toHaveLength(25);
      expect(pieces.filter(item => item.locked).map(item => tidewater.components.find(component => component.id === item.componentId)!.name)).toEqual(['Building costs']);
    }
  });

  it('sets up chess, checkers and go', () => {
    const chess = build('chess');
    expect(count(chess, 'Chess pieces')).toBe(32);
    expect([0, 1, 2, 3, 4, 5].map(row => count(chess, 'Chess pieces', row))).toEqual([1, 1, 2, 2, 2, 8]);
    expect(count(build('checkers'), 'Checker', 0)).toBe(12);
    expect(count(build('checkers'), 'Checker', 1)).toBe(12);
    const go = build('go');
    expect([count(go, 'Go stone', 0), count(go, 'Go stone', 1)]).toEqual([181, 180]);
    expect(new Set(go.instances.filter(instance => instance.stack).map(instance => instance.stack)).size).toBe(2);
  });

  it('lays out Tidewater Isles for up to four players, with only the host seated at first', () => {
    const game = build('tidewater');
    expect(game.players).toMatchObject([{ name: 'Tester', x: 980, y: 1060, rotation: 0 }]);
    const tiles = game.components.find(component => component.name === 'Island tile')!;
    const terrains = game.instances.filter(instance => instance.componentId === tiles.id).map(instance => tiles.rows[instance.row].terrain);
    expect([...terrains].sort()).toEqual(['clay', 'clay', 'clay', 'dunes', 'fish', 'fish', 'fish', 'fish', 'reed', 'reed', 'reed', 'reed', 'salt', 'salt', 'salt', 'salt', 'stone', 'stone', 'stone']);
    const markers = game.components.find(component => component.name === 'Tide marker')!;
    const numbers = game.instances.filter(instance => instance.componentId === markers.id).map(instance => Number(markers.rows[instance.row].number));
    expect([...numbers].sort((a, b) => a - b)).toEqual([2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12]);
    expect(count(game, 'Resource')).toBe(95);
    expect(count(game, 'Tide card')).toBe(25);
    expect([count(game, 'Hut'), count(game, 'Lighthouse'), count(game, 'Boardwalk'), count(game, 'Harbor'), count(game, 'Squall')]).toEqual([20, 16, 60, 9, 1]);
    expect(game.components.find(component => component.name === 'Tidewater rules')!.rows.length).toBeGreaterThan(3);
    // Seats go clockwise from the bottom: bottom, left, top, right. The top and bottom seats sit further out, so the
    // cards fanned above their table hands (up to about 95 px towards the table) stay clear of the pieces in front of them.
    expect(TIDEWATER_SEATS.map(seat => [seat.color, seat.x, seat.y, seat.rotation])).toEqual([['crimson', 980, 1060, 0], ['azure', 220, 550, 90], ['ivory', 980, 40, 180], ['amber', 1740, 550, -90]]);
    for (const seat of [TIDEWATER_SEATS[0], TIDEWATER_SEATS[2]]) {
      const pieces = game.instances.filter(item => item.parent === emptyNamed(game, `${seat.name} pieces`).id);
      // Huts, lighthouses, boardwalks and the costs card reach at most 44 px from their centres towards the seat.
      expect(Math.min(...pieces.map(item => Math.abs(item.y - seat.y))) - 44).toBeGreaterThan(115);
    }
  });

  it('holds the laid-out island in place until the empty piece holding it is unlocked', () => {
    const game = build('tidewater');
    const tile = piecesOf(game, 'Island tile')[0], tiles = emptyNamed(game, 'Island tiles');
    expect(tile.parent).toBe(tiles.id);
    const move = (project: Project) => applyCommand(project, { type: 'move', ids: [tile.id], patch: { x: tile.x + 40 } });
    expect(() => move(game)).toThrow('Unlock the piece holding it first.');
    const moved = move(applyCommand(game, { type: 'move', ids: [tiles.id], patch: { locked: false } }));
    expect(moved.instances.find(item => item.id === tile.id)!.x).toBe(tile.x + 40);
  });

  it('keeps boards, the island and reference pieces in their place in the order, under the pieces played on them', () => {
    const orderEmpties = (project: Project) => project.instances.filter(item => item.empty && item.orderLocked).map(item => item.empty!.name);
    const orderPieces = (project: Project) =>
      [...new Set(project.instances.filter(item => !item.empty && item.orderLocked).map(item => project.components.find(c => c.id === item.componentId)!.name))];
    for (const id of ['chess', 'checkers', 'go'] as const) expect(orderEmpties(build(id)), id).toEqual(['Board']);
    expect(orderPieces(build('go'))).toEqual(['Stone bowl']);
    expect(orderEmpties(build('wildwood'))).toEqual(['Clearing', 'Wanderer’s path', 'Guide and controls']);
    const game = build('tidewater');
    expect(orderEmpties(game)).toEqual(['Island', 'Controls']);
    expect(orderPieces(game)).toEqual(['Tidewater rules', 'Building costs']);
    // Picking up the squall (which raises the pieces picked up) leaves it under the huts and the table order as it was;
    // a hut still comes to the front.
    const squall = piecesOf(game, 'Squall')[0], hut = piecesOf(game, 'Hut')[0];
    const order = (project: Project) => project.instances.map(item => item.id);
    expect(order(applyCommand(game, { type: 'front', ids: [squall.id] }))).toEqual(order(game));
    expect(order(applyCommand(game, { type: 'front', ids: [hut.id] })).at(-1)).toBe(hut.id);
    expect(() => applyCommand(game, { type: 'zOrder', ids: [squall.id], move: 'front' })).toThrow('order is locked');
  });

  it("puts every tide marker, and the squall on the dunes, in its island tile's number slot", () => {
    const game = build('tidewater');
    const tile = componentNamed(game, 'Island tile'), slot = tile.front.find(node => node.name === 'Number slot')!;
    const offset = { x: slot.x + slot.width / 2 - tile.width / 2, y: slot.y + slot.height / 2 - tile.height / 2 };
    // The slot sits below the art and the resource name, clear of every layer but the tile outline and its own well.
    expect(offset.x).toBe(0);
    expect(offset.y).toBeGreaterThan(15);
    for (const node of tile.front.filter(node => !node.name.startsWith('Number slot') && node.shapeKind !== 'path')) expect(node.y + node.height, node.name).toBeLessThanOrEqual(slot.y);
    const slotted = [...piecesOf(game, 'Tide marker'), ...piecesOf(game, 'Squall')];
    const tiles = piecesOf(game, 'Island tile');
    for (const piece of tiles) {
      const inSlot = slotted.filter(item => item.x === piece.x + offset.x && item.y === piece.y + offset.y);
      expect(inSlot).toHaveLength(1);
      expect(inSlot[0].componentId === componentNamed(game, 'Squall').id).toBe(tile.rows[piece.row].terrain === 'dunes');
    }
    expect(slotted).toHaveLength(tiles.length);
  });

  it('turns each harbor pier out to sea, flush against a coastal edge with its posts on the two corners it serves', () => {
    const game = build('tidewater');
    const harbor = componentNamed(game, 'Harbor'), tiles = piecesOf(game, 'Island tile'), harbors = piecesOf(game, 'Harbor');
    // An open face shaped by its layers, not a round token.
    expect(harbor.kind).toBe('card');
    expect(hasOpenFace(harbor)).toBe(true);
    const corners = (tile: Instance) => [[0, -56], [48.5, -28], [48.5, 28], [0, 56], [-48.5, 28], [-48.5, -28]].map(([x, y]) => ({ x: tile.x + x, y: tile.y + y }));
    const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y) < .5;
    const posts = harbor.front.filter(node => node.name.endsWith('corner post'));
    expect(posts).toHaveLength(2);
    const served = new Set<string>();
    for (const piece of harbors) {
      const turn = piece.rotation * Math.PI / 180;
      const [left, right] = posts.map(post => {
        const x = post.x + post.width / 2 - harbor.width / 2, y = post.y + post.height / 2 - harbor.height / 2;
        return { x: piece.x + x * Math.cos(turn) - y * Math.sin(turn), y: piece.y + x * Math.sin(turn) + y * Math.cos(turn) };
      });
      // Both posts sit on corners of one tile, so the pier spans exactly one of its edges...
      const tile = tiles.find(item => [left, right].every(post => corners(item).some(corner => near(corner, post))));
      expect(tile, harbor.rows[piece.row].name).toBeDefined();
      const middle = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
      expect(Math.hypot(left.x - right.x, left.y - right.y)).toBeCloseTo(56, 0);
      // ...a coastal edge, with no tile across it...
      const across = { x: 2 * middle.x - tile!.x, y: 2 * middle.y - tile!.y };
      expect(tiles.some(item => near(item, across))).toBe(false);
      // ...and the pier reaches out from it, away from the tile.
      expect(Math.hypot(piece.x - tile!.x, piece.y - tile!.y)).toBeGreaterThan(Math.hypot(middle.x - tile!.x, middle.y - tile!.y));
      for (const post of [left, right]) {
        const key = `${Math.round(post.x)},${Math.round(post.y)}`;
        expect(served.has(key), 'no two harbors share a corner').toBe(false);
        served.add(key);
      }
    }
    expect(harbors).toHaveLength(9);
    // They are spread around the island: every sixth of the way round has one or two.
    const sectors = harbors.map(piece => Math.floor(((Math.atan2(piece.y - 550, piece.x - 980) * 180 / Math.PI) + 360) % 360 / 60));
    for (let sector = 0; sector < 6; sector++) expect(sectors.filter(item => item === sector).length).toBeGreaterThanOrEqual(1);
  });

  it('turns pieces in steps that suit each game', () => {
    const steps = (project: Project) => Object.fromEntries(project.components.filter(component => component.rotationStep).map(component => [component.name, component.rotationStep]));
    expect(steps(build('chess'))).toEqual({ 'Chess board': 180, 'Chess pieces': 180 });
    expect(steps(build('checkers'))).toEqual({ 'Checkers board': 180 });
    expect(steps(build('go'))).toEqual({});
    const game = build('tidewater');
    expect(steps(game)).toEqual({ 'Island tile': 60, Harbor: 60, Hut: 30, Lighthouse: 30, Boardwalk: 60 });
    // Hex pieces start on angles their steps keep on the grid: tiles upright, harbors and boardwalks along tile edges.
    const angle = (value: number) => ((value % 360) + 360) % 360;
    expect(piecesOf(game, 'Island tile').every(item => angle(item.rotation) % 60 === 0)).toBe(true);
    for (const name of ['Harbor', 'Boardwalk']) expect(piecesOf(game, name).every(item => angle(item.rotation) % 60 === 30), name).toBe(true);
    // Huts and lighthouses face their seat, which a 30 degree step reaches from any angle.
    for (const name of ['Hut', 'Lighthouse']) expect(piecesOf(game, name).every(item => angle(item.rotation) % 30 === 0), name).toBe(true);
  });

  it('keeps every starting pile as a persistent stack, which stays on the table once it runs out', () => {
    const piles = (project: Project) => new Set(project.instances.flatMap(item => item.stack ? [item.stack] : []));
    for (const { id } of GAME_PROJECTS) {
      const project = build(id);
      expect((project.stacks ?? []).map(record => record.id).sort(), id).toEqual([...piles(project)].sort());
      for (const record of project.stacks ?? []) {
        const bottom = project.instances.filter(item => item.stack === record.id).sort((a, b) => a.order - b.order)[0];
        expect(record).toMatchObject({ tag: '', x: bottom.x, y: bottom.y, rotation: bottom.rotation, componentId: bottom.componentId });
        // Its filter takes its own component's stack tags, so an empty pile only takes its own kind back.
        // Bags take any piece (an infinite one only its own back), so they need no filter.
        if (record.bag) continue;
        const tags = project.components.find(component => component.id === bottom.componentId)!.stackTags ?? [];
        expect(record.filter, record.id).toEqual({ anyOf: tags.map(tag => ({ has: [tag], lacks: [] })) });
      }
    }
    expect([build('chess'), build('checkers')].map(project => project.stacks)).toEqual([undefined, undefined]);
    expect(build('wildwood').stacks!.map(record => record.id)).toEqual(['starter-deck', 'amber-supply', 'amber-pouch']);
    expect(build('go').stacks).toHaveLength(2);
    // Tidewater: five resource piles, the tide card deck, and a hut, lighthouse and boardwalk pile per player.
    const game = build('tidewater');
    expect(game.stacks).toHaveLength(5 + 1 + 4 * 3);
    // Building every hut leaves the pile behind as an empty slot, which takes huts back.
    const huts = piecesOf(game, 'Hut').filter(item => item.stack === piecesOf(game, 'Hut')[0].stack).sort((a, b) => b.order - a.order);
    let next = game;
    huts.forEach((item, index) => { next = applyCommand(next, { type: 'extractMove', id: item.id, x: 980 + index * 30, y: 550 }); });
    const slot = next.stacks!.find(record => record.id === huts[0].stack)!;
    expect(next.instances.some(item => item.stack === slot.id)).toBe(false);
    expect(slot).toMatchObject({ x: huts[0].x, y: huts[0].y });
    next = applyCommand(next, { type: 'dropIntoStack', ids: [huts[0].id], stackId: slot.id });
    expect(next.instances.find(item => item.id === huts[0].id)).toMatchObject({ stack: slot.id, x: slot.x, y: slot.y });
    expect(() => applyCommand(next, { type: 'dropIntoStack', ids: [piecesOf(game, 'Lighthouse')[0].id], stackId: slot.id })).toThrow();
  });

  it("snaps Tidewater's tide markers and the squall to the tiles' number slots, and nothing else to them", () => {
    const game = build('tidewater');
    const slots = game.grids!.find(grid => grid.id === 'grid-slots')!;
    const tiles = piecesOf(game, 'Island tile');
    expect(slots.points).toHaveLength(tiles.length);
    // Every marker and the squall start snapped to a slot.
    for (const piece of [...piecesOf(game, 'Tide marker'), ...piecesOf(game, 'Squall')]) expect(snapOf(game, piece)?.grid).toBe('grid-slots');
    // Dropped near a slot, the squall lands on it; huts and resources ignore the slots.
    const point = slots.points![4];
    expect(snapTarget(game, componentNamed(game, 'Squall'), point.x + 12, point.y - 10)).toMatchObject({ grid: 'grid-slots', point: point.id, x: point.x, y: point.y });
    expect(snapTarget(game, componentNamed(game, 'Hut'), point.x, point.y)?.grid).not.toBe('grid-slots');
    expect(snapTarget(game, componentNamed(game, 'Resource'), point.x, point.y)).toBeUndefined();
  });

  // Each test here runs the whole rules script for every move (one rolls until it has seen every total), which takes a
  // few seconds on a slow CI runner, past vitest's 5-second default.
  describe("Tidewater's rules script", { timeout: 30_000 }, () => {
    const errors = (p: Project) => (p.scriptLog ?? []).filter(line => line.level === 'error').map(line => line.text);
    const resourcesOf = (p: Project, seat: number) => p.instances.filter(item => item.holder === p.players[seat].id && item.componentId === componentNamed(p, 'Resource').id);
    const hand = (p: Project, seat: number) => resourcesOf(p, seat).map(item => componentNamed(p, 'Resource').rows[item.row].terrain).sort();
    /** How many of each resource a seat holds. */
    const counts = (p: Project, seat: number) => {
      const result: Record<string, number> = { reed: 0, clay: 0, salt: 0, fish: 0, stone: 0 };
      for (const terrain of hand(p, seat)) result[terrain]++;
      return result;
    };
    const near = (a: { x: number; y: number }, b: { x: number; y: number }, distance: number, slack: number) => Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - distance) < slack;
    const terrainOf = (p: Project, item: Instance) => componentNamed(p, 'Island tile').rows[item.row].terrain;
    /** Tiles around a corner point that produce a resource. */
    const tilesAt = (p: Project, at: { x: number; y: number }) => piecesOf(p, 'Island tile').filter(tile => near(tile, at, 56, 1) && terrainOf(p, tile) !== 'dunes');
    const markerOn = (p: Project, tile: Instance) => piecesOf(p, 'Tide marker').filter(item => Math.hypot(item.x - tile.x, item.y - tile.y) < 45);
    const numberOn = (p: Project, tile: Instance) => {
      const [marker] = markerOn(p, tile);
      return marker ? Number(componentNamed(p, 'Tide marker').rows[marker.row].number) : undefined;
    };
    const call = (name: string, seed: number): Parameters<typeof applyCommand>[1] => ({ type: 'call', name, args: [], seed });
    /** The popups of a popup component, and who each is for. */
    const popupsOf = (p: Project, name: string) => (p.popups ?? []).filter(popup => popup.componentId === componentNamed(p, name).id);
    /** The latest note in the corner for a seat. */
    const notice = (p: Project, seat = p.players[0].id) => popupsOf(p, 'Notice').filter(popup => (!popup.to || popup.to.includes(seat)) && !popup.closed?.includes(seat)).at(-1)?.data;
    /** Clicks a layer of the open Game setup popup, as the host. */
    const choose = (p: Project, layer: string, seed = 1) =>
      applyCommand(p, { type: 'call', name: 'gameSetup', popup: popupsOf(p, 'Game setup')[0].id, args: [layer, [layer]], seed }, p.players[0].id);
    /** The banner a seat sees: its own (with its buttons), or the one for everyone else. */
    const banner = (p: Project, seat: number) => {
      const id = p.players[seat].id;
      return popupsOf(p, 'Status').find(popup => popup.to?.includes(id)) ?? popupsOf(p, 'Status').find(popup => !popup.to && !popup.closed?.includes(id));
    };
    /**
     * Clicks a button in a seat's own banner (End turn, Trade, Tide card), as that seat. A turn pass it asks for (End
     * turn) is taken, as the next player at a shared screen does.
     */
    const press = (p: Project, seat: number, layer: string, seed = 1) => {
      const next = applyCommand(p, { type: 'call', name: 'turnBar', popup: banner(p, seat)!.id, args: [layer, [layer]], seed }, p.players[seat].id);
      return next.turnPass ? applyCommand(next, { type: 'answerPass', accept: true }, p.players[seat].id) : next;
    };
    const colorOf = (p: Project, item: Instance) => p.components.find(c => c.id === item.componentId)!.rows[item.row].color;
    const piece = (p: Project, id: string) => p.instances.find(item => item.id === id)!;
    /** Moves the top piece of a colour's pile of a component to a point, as a seat. */
    const placeFrom = (p: Project, component: string, color: string, at: { x: number; y: number }, seat: string) => {
      const top = piecesOf(p, component).filter(item => item.stack === `${component.toLowerCase()}-${color}`).sort((a, b) => b.order - a.order)[0];
      return { p: applyCommand(p, { type: 'extractMove', id: top.id, x: at.x, y: at.y }, seat), id: top.id };
    };
    const moveTo = (p: Project, id: string, at: { x: number; y: number }, seat: string) => applyCommand(p, { type: 'move', ids: [id], patch: { x: at.x, y: at.y } }, seat);
    const corners = (p: Project) => p.grids!.find(grid => grid.id === 'grid-corners')!.points!;
    const edges = (p: Project) => p.grids!.find(grid => grid.id === 'grid-edges')!.points!;
    /** The edge points of the island beside a corner. */
    const edgesBeside = (p: Project, at: { x: number; y: number }) => edges(p).filter(point => near(point, at, 28, 1));
    /** The corners at the ends of an edge. */
    const endsOf = (p: Project, edge: { x: number; y: number }) => corners(p).filter(point => near(point, edge, 28, 1));
    /** The piece of a component standing on a point, if any. */
    const standing = (p: Project, at: { x: number; y: number }, component: string) =>
      p.instances.find(item => !item.stack && !item.holder && item.componentId === componentNamed(p, component).id && Math.hypot(item.x - at.x, item.y - at.y) < 1);
    /** A comparable picture of the island: each tile's terrain and number, and the harbors' rows, by position. */
    const islandOf = (p: Project) => ({
      tiles: piecesOf(p, 'Island tile').map(tile => `${tile.x},${tile.y} ${terrainOf(p, tile)} ${numberOn(p, tile) ?? '-'}`).sort(),
      harbors: piecesOf(p, 'Harbor').map(item => `${item.x},${item.y} ${item.row}`).sort(),
    });
    const COLORS = ['crimson', 'azure', 'ivory', 'amber'];
    /**
     * Corners for every colour's two huts, all far enough apart that no two share a tile: the first round's, and the
     * second round's (those touching the most producing tiles).
     */
    const hutSpots = (p: Project) => {
      const chosen: { x: number; y: number }[] = [];
      for (const corner of corners(p)) if (chosen.length < 8 && chosen.every(other => Math.hypot(other.x - corner.x, other.y - corner.y) > 113)) chosen.push(corner);
      expect(chosen).toHaveLength(8);
      chosen.sort((a, b) => tilesAt(p, b).length - tilesAt(p, a).length);
      return { first: chosen.slice(4), second: chosen.slice(0, 4) };
    };
    /**
     * Places a seat's hut on a corner and a boardwalk beside it, then ends the turn with End turn in its banner. The
     * seat is its colour's (by its place in the first round: the second round reverses the turn order).
     */
    const placePair = (p: Project, index: number, corner: { x: number; y: number }) => {
      const seat = (p.memory!.order as string[])[index];
      p = placeFrom(p, 'Hut', COLORS[index], corner, seat).p;
      p = placeFrom(p, 'Boardwalk', COLORS[index], edgesBeside(p, corner)[0], seat).p;
      return press(p, p.players.findIndex(item => item.id === seat), 'End turn');
    };
    /** The beginner island, dice on the button (unless `auto`), through the setup rounds into the game. */
    const playing = (auto = false) => {
      let p = choose(choose(build('tidewater'), 'Beginner island'), auto ? 'Automatic dice' : 'Dice button');
      p = choose(p, 'Start placing');
      const spots = hutSpots(p);
      for (const index of [0, 1, 2, 3]) p = placePair(p, index, spots.first[index]);
      for (const index of [3, 2, 1, 0]) p = placePair(p, index, spots.second[index]);
      return { p, spots };
    };
    /** Rolls with Roll dice as a seat, with the first seed that gives a 7 (when `seven`) or anything else. */
    const rollAs = (p: Project, seat: number, seven = false) => {
      for (let seed = 1; seed < 500; seed++) {
        const rolled = applyCommand(p, call('rollDice', seed), p.players[seat].id);
        if ((rolled.memory!.lastRoll === 7) === seven) return rolled;
      }
      throw new Error('No such roll.');
    };
    /** Gives a seat resource cards from the supply. */
    const stock = (p: Project, seat: number, wanted: Record<string, number>) => {
      for (const [terrain, count] of Object.entries(wanted)) {
        const cards = p.instances.filter(item => item.stack === `resource-${terrain}`).slice(0, count).map(item => item.id);
        p = applyCommand(p, { type: 'transferToHand', ids: cards, playerId: p.players[seat].id }, p.players[seat].id);
      }
      return p;
    };
    // (An empty list reads back from Lua as an empty table.)
    const built = (p: Project) => Object.values((p.memory!.built ?? []) as Record<string, { id: string }>).map(entry => entry.id);
    /**
     * Builds boardwalks in a line from a corner, as a seat, each on the first free edge (towards the middle of the
     * island) that the script accepts.
     */
    const extend = (p: Project, seat: number, from: { x: number; y: number }, count: number) => {
      let corner = from;
      const ids: string[] = [];
      for (let n = 0; n < count; n++) {
        const options = edgesBeside(p, corner).filter(edge => !standing(p, edge, 'Boardwalk'))
          .map(edge => ({ edge, next: endsOf(p, edge).find(end => Math.hypot(end.x - corner.x, end.y - corner.y) > 1)! }))
          .sort((a, b) => Math.hypot(a.next.x - 980, a.next.y - 550) - Math.hypot(b.next.x - 980, b.next.y - 550));
        const found = options.map(({ edge, next }) => ({ next, ...placeFrom(p, 'Boardwalk', COLORS[seat], edge, p.players[seat].id) }))
          .find(attempt => built(attempt.p).includes(attempt.id));
        if (!found) break;
        p = found.p;
        ids.push(found.id);
        corner = found.next;
      }
      return { p, ids, corner };
    };

    it('is valid Lua with the buttons, popups and events it promises, and starts in its setup phase', () => {
      expect(checkScriptSyntax(TIDEWATER_SCRIPT)).toBeUndefined();
      const game = build('tidewater');
      expect(scriptFunctions(game.scripts)).toEqual(expect.arrayContaining(['openSetup', 'gameSetup', 'rollDice', 'turnBar', 'trade', 'squallChoice', 'discard', 'pickResource']));
      for (const event of ['onTurnEnd', 'onTurnStart', 'onSnap', 'onMove', 'onStack', 'onPlay', 'onMemoryChanged']) expect(TIDEWATER_SCRIPT).toMatch(new RegExp(`^function ${event}\\(`, 'm'));
      expect(game.memory).toMatchObject({ colors: COLORS, playerCount: 4, inPlay: { crimson: true, amber: true }, phase: 'setup', host: game.players[0].id, randomIsland: false, goal: 10, autoRoll: true, round: 0 });
      expect(componentNamed(game, 'Game setup button')).toMatchObject({ kind: 'button', action: 'openSetup' });
      expect(componentNamed(game, 'Roll dice')).toMatchObject({ kind: 'button', action: 'rollDice' });
      expect(game.components.filter(item => item.kind === 'popup').map(item => [item.name, item.action])).toEqual([
        ['Game setup', 'gameSetup'], ['Notice', undefined], ['Status', 'turnBar'], ['Trade', 'trade'], ['Squall', 'squallChoice'], ['Discard', 'discard'], ['Pick resource', 'pickResource'], ['Victory', undefined],
      ]);
      // The host sees Game setup as soon as the table opens; everyone else sees whom they're waiting for.
      expect(popupsOf(game, 'Game setup').map(popup => popup.to)).toEqual([[game.players[0].id]]);
      expect(popupsOf(game, 'Status')).toMatchObject([{ closed: [game.players[0].id], data: { text: `Waiting for ${game.players[0].name} to choose the settings and deal the island.` } }]);
      expect(popupsOf(game, 'Status')[0].to).toBeUndefined();
      // The supply piles and the tide deck have the ids the script pays onto and buys from; the award cards are locked.
      expect(game.stacks!.map(record => record.id)).toEqual(expect.arrayContaining(['resource-reed', 'resource-stone', 'tide-deck']));
      expect(piecesOf(game, 'Award').every(item => item.locked)).toBe(true);
    });

    it('lets the host deal a shuffled island, deal it again or go back to the beginner island, and choose the goal and dice', () => {
      const game = build('tidewater'), beginner = islandOf(game);
      const red = (p: Project, tile: Instance) => [6, 8].includes(numberOn(p, tile) ?? 0);
      const shuffled = [3, 4].map(seed => choose(game, 'Random island', seed));
      for (const p of shuffled) {
        expect(errors(p)).toEqual([]);
        const island = islandOf(p);
        expect(island).not.toEqual(beginner);
        // The same tiles, numbers and harbors in other places.
        const parts = (list: string[], at: number) => list.map(line => line.split(' ')[at]).sort();
        for (const at of [1, 2]) expect(parts(island.tiles, at)).toEqual(parts(beginner.tiles, at));
        expect(parts(island.harbors, 1)).toEqual(parts(beginner.harbors, 1));
        // A marker on every tile but the dunes, which has the squall in its slot; no 6 or 8 beside another.
        const tiles = piecesOf(p, 'Island tile');
        for (const tile of tiles) expect(markerOn(p, tile)).toHaveLength(terrainOf(p, tile) === 'dunes' ? 0 : 1);
        const dunes = tiles.find(tile => terrainOf(p, tile) === 'dunes')!, squall = piecesOf(p, 'Squall')[0];
        expect([squall.x, squall.y]).toEqual([dunes.x, dunes.y + 23]);
        for (const a of tiles) for (const b of tiles) if (a !== b && red(p, a) && red(p, b)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(100);
        // The empty piece holding the tide markers is locked again.
        expect(emptyNamed(p, 'Tide markers').locked).toBe(true);
        expect(p.memory).toMatchObject({ randomIsland: true, shuffled: true });
      }
      expect(islandOf(shuffled[0])).not.toEqual(islandOf(shuffled[1]));
      expect(islandOf(choose(shuffled[0], 'Shuffle island', 9))).not.toEqual(islandOf(shuffled[0]));
      const back = choose(shuffled[0], 'Beginner island');
      expect(errors(back)).toEqual([]);
      expect(islandOf(back)).toEqual(beginner);
      expect(back.memory).toMatchObject({ randomIsland: false, shuffled: false });
      // The goal goes from 5 to 15; the dice roll by themselves or with the button.
      let p = game;
      for (let n = 0; n < 7; n++) p = choose(p, 'Fewer points');
      expect(p.memory!.goal).toBe(5);
      p = choose(choose(p, 'More points'), 'Dice button');
      expect(p.memory).toMatchObject({ goal: 6, autoRoll: false });
      // The island laid out at the start is the beginner one, and Game setup starts on Beginner: starting keeps it.
      expect(game.memory).toMatchObject({ randomIsland: false, shuffled: false });
      const started = choose(game, 'Start placing');
      expect(errors(started)).toEqual([]);
      expect(islandOf(started)).toEqual(beginner);
      expect(popupsOf(started, 'Game setup')).toEqual([]);
      // A random island that was never shuffled (set in the Memory window) is shuffled as the setup rounds start.
      const random = applyCommand(game, { type: 'memory', changes: [{ path: ['randomIsland'], value: true }] }, game.players[0].id);
      expect(islandOf(choose(random, 'Start placing'))).not.toEqual(beginner);
    });

    it('runs the setup rounds in turn order and back, letting the placer move their pair until they end their turn', () => {
      let p = choose(choose(build('tidewater'), 'Beginner island'), 'Dice button');
      p = choose(p, 'Start placing');
      const ids = p.players.map(seat => seat.id), names = p.players.map(seat => seat.name);
      expect(errors(p)).toEqual([]);
      // The other seats are added clockwise (left, top, right), empty for players to take.
      expect(p.players.map(seat => [seat.name, seat.x, seat.y, seat.rotation, seat.owner])).toEqual([
        ['Tester', 980, 1060, 0, 'local'], ['Player 2', 220, 550, 90, ''], ['Player 3', 980, 40, 180, ''], ['Player 4', 1740, 550, -90, ''],
      ]);
      expect(p.memory).toMatchObject({ phase: 'placing', step: 1, order: [...ids, ...[...ids].reverse()] });
      expect(p.settings.turn).toBe(0);
      expect(popupsOf(p, 'Status').map(popup => [popup.to, popup.closed, popup.data])).toEqual([
        [undefined, [ids[0]], { text: `${names[0]} is placing their first hut and boardwalk.`, buttons: 'none' }],
        [[ids[0]], undefined, { text: 'Your turn: place your first hut on a corner of the island.', buttons: 'none' }],
      ]);
      // Each colour's pieces are locked, and order-locked, for the other seats only (so the script can still move them).
      const azure = emptyNamed(p, 'Azure pieces'), others = { all: false, players: [ids[0], ids[2], ids[3]] };
      expect([scopeOf(azure, 'lock'), scopeOf(azure, 'orderLock')]).toEqual([others, others]);
      expect(() => placeFrom(p, 'Hut', 'crimson', hutSpots(p).first[0], ids[1])).toThrow();
      // The dice and the squall are locked for every seat while the setup rounds last.
      for (const name of ['Die', 'Squall']) expect(piecesOf(p, name).every(item => item.lockPlayers?.length === 4 && !item.locked), name).toBe(true);
      const spots = hutSpots(p);
      const backInPile = (project: Project, id: string, pile: string) => expect(piece(project, id).stack).toBe(pile);
      // Azure places out of turn: the hut goes back to its pile, with a note for Azure only.
      const early = placeFrom(p, 'Hut', 'azure', spots.first[1], ids[1]);
      expect(errors(early.p)).toEqual([]);
      backInPile(early.p, early.id, 'hut-azure');
      expect(notice(early.p, ids[1])).toEqual({ title: 'Not there', text: `It's ${names[0]}'s turn to place a hut and a boardwalk.` });
      expect(notice(early.p, ids[0])!.title).toBe('The setup rounds');
      // A boardwalk before the hut, then one away from the new hut, go back too.
      const walkFirst = placeFrom(p, 'Boardwalk', 'crimson', edgesBeside(p, spots.first[0])[0], ids[0]);
      backInPile(walkFirst.p, walkFirst.id, 'boardwalk-crimson');
      expect(notice(walkFirst.p)!.text).toBe('Place your hut first, then a boardwalk beside it.');
      const hut = placeFrom(p, 'Hut', 'crimson', spots.first[0], ids[0]);
      p = hut.p;
      expect(p.memory!.stepHut).toBe(hut.id);
      expect(banner(p, 0)!.data).toEqual({ text: 'Now place a boardwalk on an edge beside your hut.', buttons: 'none' });
      const away = placeFrom(p, 'Boardwalk', 'crimson', edgesBeside(p, spots.first[1])[0], ids[0]);
      backInPile(away.p, away.id, 'boardwalk-crimson');
      expect(notice(away.p)!.text).toBe('The boardwalk goes on an edge beside your new hut.');
      // A second hut goes back: the placer moves the one they placed instead.
      const second = placeFrom(p, 'Hut', 'crimson', spots.first[2], ids[0]);
      backInPile(second.p, second.id, 'hut-crimson');
      expect(notice(second.p)!.text).toBe('One hut per turn: move the hut you placed instead.');
      const walk = placeFrom(p, 'Boardwalk', 'crimson', edgesBeside(p, spots.first[0])[0], ids[0]);
      p = walk.p;
      expect(errors(p)).toEqual([]);
      // The pair is down, but the turn hasn't moved on: the placer can still move it, and has End turn.
      expect(p.memory).toMatchObject({ step: 1, stepHut: hut.id, stepWalk: walk.id });
      expect(p.settings.turn).toBe(0);
      expect([piece(p, hut.id).locked, piece(p, walk.id).locked]).toEqual([false, false]);
      expect(banner(p, 0)!.data).toEqual({ text: 'Move them if you like, then end your turn.', buttons: 'end' });
      expect(p.settings.turnLock).toBeUndefined();
      // Moving the hut elsewhere leaves the boardwalk behind: the turn is locked then, so the turn tracker's End turn
      // says why it can't end.
      p = moveTo(p, hut.id, spots.first[2], ids[0]);
      expect(errors(p)).toEqual([]);
      expect(banner(p, 0)!.data).toEqual({ text: 'Now place a boardwalk on an edge beside your hut.', buttons: 'none' });
      expect(p.settings.turnLock).toBe('Place a boardwalk on an edge beside your hut first.');
      expect(() => applyCommand(p, { type: 'endTurn' }, ids[0])).toThrow('Place a boardwalk on an edge beside your hut first.');
      p = moveTo(p, walk.id, edgesBeside(p, spots.first[2])[0], ids[0]);
      p = moveTo(moveTo(p, hut.id, spots.first[0], ids[0]), walk.id, edgesBeside(p, spots.first[0])[0], ids[0]);
      expect(errors(p)).toEqual([]);
      expect(banner(p, 0)!.data!.buttons).toBe('end');
      expect(p.settings.turnLock).toBeUndefined();
      // End turn in the banner asks Azure to take the turn, as the turn tracker's End turn does: nothing changes until
      // they do, and declining keeps the turn and the pair as they were.
      const asked = applyPlaygroundCommand(p, emptyPlaygroundHistory(), { type: 'call', name: 'turnBar', popup: banner(p, 0)!.id, args: ['End turn', ['End turn']], seed: 1 }, ids[0]);
      expect(errors(asked.project)).toEqual([]);
      expect([asked.project.turnPass, asked.project.memory, asked.project.settings.turn]).toEqual([{ to: ids[1] }, p.memory, 0]);
      const kept = applyCommand(asked.project, { type: 'answerPass', accept: false }, ids[0]);
      expect([kept.turnPass, kept.memory, kept.settings.turn, kept.popups]).toEqual([undefined, p.memory, 0, p.popups]);
      // Once Azure takes it, the pair is locked where it stands, and Azure places next.
      const taken = applyPlaygroundCommand(asked.project, asked.history, { type: 'answerPass', accept: true }, ids[0]);
      expect(taken.history.entries).toHaveLength(1);
      expect(undoPlayground(taken.project, taken.history).project.memory).toEqual(p.memory);
      p = taken.project;
      expect(errors(p)).toEqual([]);
      expect(p.memory).toMatchObject({ step: 2, placedPieces: [hut.id, walk.id] });
      expect(p.memory!.stepHut).toBeUndefined();
      expect(p.settings.turn).toBe(1);
      expect([piece(p, hut.id), piece(p, walk.id)].map(item => [item.x, item.y, item.locked])).toEqual([
        [spots.first[0].x, spots.first[0].y, true], [edgesBeside(p, spots.first[0])[0].x, edgesBeside(p, spots.first[0])[0].y, true],
      ]);
      // Azure's hut on a corner next to Crimson's goes back.
      const crowding = corners(p).find(corner => near(corner, spots.first[0], 56, 1))!;
      const close = placeFrom(p, 'Hut', 'azure', crowding, ids[1]);
      backInPile(close.p, close.id, 'hut-azure');
      expect(notice(close.p, ids[1])!.text).toBe('Too close: no hut may stand on a corner next to another hut.');
      // Ending the turn doesn't skip a placement: Azure's turn is locked until their pair is down.
      expect(() => applyCommand(p, { type: 'endTurn' }, ids[1])).toThrow('Place your hut on a corner of the island first.');
      // Lighthouses wait for the game.
      const tower = placeFrom(p, 'Lighthouse', 'azure', spots.first[1], ids[1]);
      backInPile(tower.p, tower.id, 'lighthouse-azure');
      // With the pair down, the turn tracker's End turn passes the turn too.
      p = placeFrom(p, 'Hut', 'azure', spots.first[1], ids[1]).p;
      p = placeFrom(p, 'Boardwalk', 'azure', edgesBeside(p, spots.first[1])[0], ids[1]).p;
      p = applyCommand(p, { type: 'endTurn' }, ids[1]);
      expect(errors(p)).toEqual([]);
      expect([p.settings.turn, p.memory!.step]).toEqual([2, 3]);
      expect(banner(p, 2)!.data!.text).toBe('Your turn: place your first hut on a corner of the island.');
    });

    it('plays with three players: the fourth colour is hidden, its seat never added and its scoreboard row gone', () => {
      let p = choose(choose(build('tidewater'), 'Three players'), 'Beginner island');
      expect(errors(p)).toEqual([]);
      expect(p.memory).toMatchObject({ playerCount: 3, colors: COLORS.slice(0, 3), inPlay: { crimson: true, azure: true, ivory: true, amber: false } });
      // The empty piece holding its pieces hides them.
      const amberHidden = (project: Project) => [...new Set(project.instances.filter(item => item.parent === emptyNamed(project, 'Amber pieces').id)
        .map(item => covers(item, project.instances, 'hide')))];
      expect(emptyNamed(p, 'Amber pieces').hidden).toBe(true);
      expect(amberHidden(p)).toEqual([true]);
      // Four players again shows it; three hides it once more.
      expect(amberHidden(choose(p, 'Four players'))).toEqual([false]);
      p = choose(p, 'Start placing');
      expect(p.players.map(seat => seat.rotation)).toEqual([0, 90, 180]);
      expect(p.memory!.order).toEqual([...p.players, ...[...p.players].reverse()].map(seat => seat.id));
      expect(emptyNamed(p, 'Amber pieces')).toMatchObject({ hidden: true, locked: true });
      const spots = hutSpots(p);
      const ids = p.players.map(seat => seat.id);
      for (const index of [0, 1]) p = placePair(p, index, spots.first[index]);
      expect(p.players.map(seat => seat.id)).toEqual(ids);
      // After the first round the turn order is reversed for the second, starting with the last placer (Ivory, again);
      // each seat keeps its colour.
      p = placePair(p, 2, spots.first[2]);
      expect(errors(p)).toEqual([]);
      expect(p.players.map(seat => seat.id)).toEqual([...ids].reverse());
      expect([p.players[p.settings.turn].id, p.memory!.seatColors]).toEqual([ids[2], { [ids[0]]: 'crimson', [ids[1]]: 'azure', [ids[2]]: 'ivory' }]);
      expect(banner(p, 0)!.data!.text).toBe('Your turn: place your second hut on a corner of the island.');
      p = placePair(p, 2, spots.second[2]);
      expect(p.players[p.settings.turn].id).toBe(ids[1]);
      // The turn tracker's End turn passes to the next placer too, now that the order is reversed.
      p = placeFrom(p, 'Hut', 'azure', spots.second[1], ids[1]).p;
      p = placeFrom(p, 'Boardwalk', 'azure', edgesBeside(p, spots.second[1])[0], ids[1]).p;
      p = applyCommand(p, { type: 'endTurn' }, ids[1]);
      expect(errors(p)).toEqual([]);
      expect([p.players[p.settings.turn].id, p.memory!.step]).toEqual([ids[0], 6]);
      // The game begins in the first round's order, with Crimson.
      p = placePair(p, 0, spots.second[0]);
      expect(errors(p)).toEqual([]);
      expect(p.players.map(seat => seat.id)).toEqual(ids);
      expect(p.settings.turn).toBe(0);
      expect(p.memory).toMatchObject({ phase: 'playing', points: { crimson: 2, azure: 2, ivory: 2 } });
      expect(p.memory!.points).not.toHaveProperty('amber');
    });

    it('begins the game after the last placement, with starting resources for the second huts', () => {
      const { p, spots } = playing();
      expect(errors(p)).toEqual([]);
      expect(p.memory).toMatchObject({ phase: 'playing', round: 1, rolled: false, points: { crimson: 2, azure: 2, ivory: 2, amber: 2 } });
      expect(p.settings.turn).toBe(0);
      // What was placed in the setup rounds stays locked; the banner tells the first player to roll.
      expect(p.instances.filter(item => (p.memory!.placedPieces as string[]).includes(item.id)).every(item => item.locked)).toBe(true);
      expect(banner(p, 0)!.data).toEqual({ text: 'Your turn: roll the dice.', buttons: 'play' });
      expect(banner(p, 1)!.data).toEqual({ text: `${p.players[0].name}'s turn.`, buttons: 'none' });
      // One resource for each tile touching each seat's second hut.
      for (const index of [0, 1, 2, 3]) expect(hand(p, index)).toEqual(tilesAt(p, spots.second[index]).map(tile => terrainOf(p, tile)).sort());
      expect(notice(p)).toMatchObject({ title: 'The game begins' });
      expect(notice(p)!.text).toMatch(new RegExp(`^Starting resources: ${p.players[0].name} takes .*\\. First to 10 points wins\\.$`));
    });

    it('hands out resources for the huts beside the tiles showing the roll, once a turn, and brings the squall on a 7', () => {
      const { p: started, spots } = playing();
      const seat = started.players[0].id, before = hand(started, 0).length;
      const rolls = new Map<number, Project>();
      for (let seed = 1; seed < 400 && rolls.size < 11; seed++) {
        const rolled = applyCommand(started, call('rollDice', seed), seat);
        const total = rolled.memory!.lastRoll as number;
        if (!rolls.has(total)) rolls.set(total, rolled);
      }
      expect([...rolls.keys()].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
      for (const [total, rolled] of rolls) {
        expect(errors(rolled), String(total)).toEqual([]);
        const expected = total === 7 ? 0 : [spots.first[0], spots.second[0]].flatMap(at => tilesAt(started, at)).filter(tile => numberOn(started, tile) === total).length;
        expect(hand(rolled, 0).length - before, `roll ${total}`).toBe(expected);
        expect(notice(rolled, started.players[2].id)!.title).toMatch(new RegExp(`^${started.players[0].name} rolled ${total} \\(\\d \\+ \\d\\)`));
        // Only the latest note stays open.
        expect(popupsOf(rolled, 'Notice')).toHaveLength(1);
      }
      expect(notice(rolls.get(7)!)).toMatchObject({ title: expect.stringMatching(/: the squall!$/), text: expect.stringMatching(/^Tester moves the squall to another tile/) });
      // The dice roll once a turn, and only for the seat whose turn it is.
      const once = rolls.get(8)!;
      const again = applyCommand(once, call('rollDice', 3), seat);
      expect([again.memory!.lastRoll, notice(again)]).toEqual([8, { title: 'Already rolled', text: 'The dice roll once a turn.' }]);
      expect(notice(applyCommand(started, call('rollDice', 3), started.players[1].id), started.players[1].id)!.title).toBe('Not your turn');
    });

    it('locks the dice for every seat, and the squall too except for the seat that rolled a 7 until it has moved it', () => {
      const { p, spots } = playing();
      const ids = p.players.map(seat => seat.id);
      for (const name of ['Die', 'Squall']) expect(piecesOf(p, name).every(item => JSON.stringify(item.lockPlayers) === JSON.stringify(ids)), name).toBe(true);
      // The turn is locked until it may end: first the dice must roll.
      expect(p.settings.turnLock).toBe('Roll the dice first.');
      // Crimson rolls a 7: the squall is Crimson's to move, and nothing else happens until it has moved.
      let seven = stock(rollAs(p, 0, true), 0, { reed: 1, clay: 1 });
      expect(seven.memory!.squallFor).toBe(ids[0]);
      expect(piecesOf(seven, 'Squall')[0].lockPlayers).toEqual(ids.slice(1));
      expect(banner(seven, 0)!.data!.text).toBe('Move the squall to another tile.');
      expect(seven.settings.turnLock).toBe('Move the squall to another tile first.');
      expect(() => applyCommand(seven, { type: 'endTurn' }, ids[0])).toThrow('Move the squall to another tile first.');
      const early = placeFrom(seven, 'Boardwalk', 'crimson', edgesBeside(seven, spots.first[0])[1], ids[0]);
      expect(piece(early.p, early.id).stack).toBe('boardwalk-crimson');
      expect(notice(early.p)!.text).toBe('Move the squall to another tile first.');
      const squall = piecesOf(seven, 'Squall')[0];
      expect(() => moveTo(seven, squall.id, { x: squall.x + 10, y: squall.y }, ids[1])).toThrow();
      // Onto a tile beside Azure's second hut (and no one else's): Crimson takes one of Azure's cards at random.
      const target = tilesAt(seven, spots.second[1]).find(tile => Math.hypot(tile.x - squall.x, tile.y - squall.y) > 60)!;
      const slot = seven.grids!.find(grid => grid.id === 'grid-slots')!.points!.find(point => Math.hypot(point.x - target.x, point.y - target.y) < 45)!;
      const azureBefore = hand(seven, 1).length, crimsonBefore = hand(seven, 0).length;
      seven = moveTo(seven, squall.id, slot, ids[0]);
      expect(errors(seven)).toEqual([]);
      expect([hand(seven, 0).length - crimsonBefore, hand(seven, 1).length - azureBefore]).toEqual([1, -1]);
      const where = componentNamed(seven, 'Island tile').rows[target.row].name;
      expect(notice(seven, ids[2])).toEqual({ title: `The squall settles on the ${where}`, text: `${seven.players[0].name} takes a card from ${seven.players[1].name}.` });
      expect(notice(seven, ids[0])!.title).toMatch(/^You take (reed|clay|salt|fish|stone)$/);
      expect(notice(seven, ids[1])!.title).toMatch(new RegExp(`^${seven.players[0].name} takes your `));
      expect(seven.memory!.squallFor).toBeUndefined();
      expect(piecesOf(seven, 'Squall')[0].lockPlayers).toEqual(ids);
      expect(banner(seven, 0)!.data!.text).toBe('Your turn: trade and build, then end your turn.');
      expect(seven.settings.turnLock).toBeUndefined();
    });

    it('has everyone holding more than 7 resource cards discard half on a 7 before the squall moves', () => {
      const { p: started } = playing();
      const ids = started.players.map(seat => seat.id);
      // Crimson and Azure hold more than 7 resource cards; Ivory and Amber don't.
      const many = (p: Project, seat: number) => stock(p, seat, Object.fromEntries(['reed', 'clay', 'salt', 'fish', 'stone'].map(terrain => [terrain, 2])));
      let p = rollAs(many(many(started, 0), 1), 0, true);
      expect(errors(p)).toEqual([]);
      const owed = (seat: number) => Math.floor(hand(p, seat).length / 2);
      expect(p.memory!.discards).toEqual({ [ids[0]]: owed(0), [ids[1]]: owed(1) });
      expect(popupsOf(p, 'Discard').map(popup => [popup.to, popup.data!.need, popup.data!.ready])).toEqual([[[ids[0]], String(owed(0)), 'no'], [[ids[1]], String(owed(1)), 'no']]);
      expect(notice(p)!.text).toMatch(new RegExp(`First, players holding more than 7 resource cards discard half: ${p.players[0].name} \\(${owed(0)} of ${hand(p, 0).length}\\), ${p.players[1].name}`));
      // Until everyone has discarded, the squall stays locked and Crimson can't end the turn.
      expect(piecesOf(p, 'Squall')[0].lockPlayers).toEqual(ids);
      expect(banner(p, 0)!.data!.text).toBe(`Waiting for ${p.players[0].name}, ${p.players[1].name} to discard.`);
      expect(() => applyCommand(p, { type: 'endTurn' }, ids[0])).toThrow('Wait until everyone holding more than 7 resource cards has discarded.');
      // Crimson picks with + and −: Discard shows once the choice is the half owed.
      const click = (project: Project, seat: number, layer: string) =>
        applyCommand(project, { type: 'call', name: 'discard', popup: popupsOf(project, 'Discard').find(popup => popup.to![0] === ids[seat])!.id, args: [layer, [layer]], seed: 2 }, ids[seat]);
      const need = owed(0), before = counts(p, 0);
      const order = ['reed', 'clay', 'salt', 'fish', 'stone'].flatMap(terrain => Array<string>(before[terrain]).fill(terrain)).slice(0, need);
      p = click(p, 0, 'More reed');
      p = click(p, 0, 'Less reed');
      expect(p.memory!.discarding).toMatchObject({ [ids[0]]: { reed: 0 } });
      for (const terrain of order) p = click(p, 0, `More ${terrain}`);
      // (More than owed isn't taken.)
      p = click(p, 0, 'More stone');
      const mine = popupsOf(p, 'Discard').find(popup => popup.to![0] === ids[0])!;
      expect(mine.data).toMatchObject({ ready: 'yes', left: `Discard these ${need} cards onto the supply.` });
      p = click(p, 0, 'Discard');
      expect(errors(p)).toEqual([]);
      const after = counts(p, 0);
      for (const terrain of ['reed', 'clay', 'salt', 'fish', 'stone']) expect(before[terrain] - after[terrain], terrain).toBe(order.filter(item => item === terrain).length);
      expect(piecesOf(p, 'Squall')[0].lockPlayers).toEqual(ids);
      // Azure discards at random: now the squall is Crimson's to move.
      const azure = hand(p, 1).length;
      p = click(p, 1, 'At random');
      expect(errors(p)).toEqual([]);
      expect(hand(p, 1).length).toBe(azure - Math.floor(azure / 2));
      expect(p.memory!.discards).toEqual({});
      expect(popupsOf(p, 'Discard')).toEqual([]);
      expect(piecesOf(p, 'Squall')[0].lockPlayers).toEqual(ids.slice(1));
      expect(banner(p, 0)!.data!.text).toBe('Move the squall to another tile.');
    });

    it('names a resource for Market day and Good catch, and gives other tide cards back when played out of turn', () => {
      const { p: started } = playing();
      const ids = started.players.map(seat => seat.id);
      /** Gives a seat the first tide card of a kind from the deck and plays it onto the table. */
      const play = (project: Project, seat: number, name: string) => {
        const row = componentNamed(project, 'Tide card').rows.findIndex(item => item.name === name);
        const card = project.instances.find(item => item.stack === 'tide-deck' && item.row === row)!;
        project = applyCommand(project, { type: 'transferToHand', ids: [card.id], playerId: ids[seat] }, ids[seat]);
        return { p: applyCommand(project, { type: 'releaseMany', ids: [card.id], x: 1200, y: 900 }, ids[seat]), id: card.id };
      };
      const pickAs = (project: Project, layer: string) =>
        applyCommand(project, { type: 'call', name: 'pickResource', popup: popupsOf(project, 'Pick resource')[0].id, args: [layer, [layer]], seed: 1 }, ids[0]);
      let p = stock(rollAs(started, 0), 1, { fish: 3 });
      p = stock(p, 2, { fish: 1 });
      // Market day: everyone else's fish go to Crimson.
      p = play(p, 0, 'Market day').p;
      expect(errors(p)).toEqual([]);
      expect(popupsOf(p, 'Pick resource')).toMatchObject([{ to: [ids[0]], data: { title: 'Market day' } }]);
      expect(banner(p, 0)!.data!.text).toBe('Choose a resource for your tide card.');
      expect(notice(press(p, 0, 'End turn'))).toEqual({ title: 'Not yet', text: 'Choose a resource for your tide card first.' });
      const fish = [0, 1, 2, 3].map(seat => counts(p, seat).fish);
      p = pickAs(p, 'Pick fish');
      expect(errors(p)).toEqual([]);
      expect([0, 1, 2, 3].map(seat => counts(p, seat).fish)).toEqual([fish[0] + fish[1] + fish[2] + fish[3], 0, 0, 0]);
      expect(popupsOf(p, 'Pick resource')).toEqual([]);
      expect(notice(p, ids[1])!.title).toBe(`${p.players[0].name} calls a market day for fish`);
      // Good catch: two picks from the supply.
      const before = counts(p, 0);
      p = play(p, 0, 'Good catch').p;
      p = pickAs(p, 'Pick stone');
      expect(popupsOf(p, 'Pick resource')[0].data!.text).toBe('Take a resource card from the supply (1 to take).');
      p = pickAs(p, 'Pick clay');
      expect(errors(p)).toEqual([]);
      expect(counts(p, 0)).toEqual({ ...before, stone: before.stone + 1, clay: before.clay + 1 });
      expect(p.memory!.picking).toBeUndefined();
      expect(notice(p)).toEqual({ title: `${p.players[0].name} has a good catch`, text: 'They take stone and clay from the supply.' });
      // Azure plays a shipwright on Crimson's turn: it goes back to Azure's hand.
      const early = play(p, 1, 'Shipwright');
      expect(errors(early.p)).toEqual([]);
      expect(piece(early.p, early.id).holder).toBe(ids[1]);
      expect(notice(early.p, ids[1])).toEqual({ title: 'Not now', text: "Play the shipwright on your own turn: it's back in your hand." });
      expect(early.p.memory!.freeWalks).toBe(0);
    });

    it('builds only where the rules allow and after the roll, takes the cost from the hand, and gives it back when taken back', () => {
      const { p: started, spots } = playing();
      const crimson = started.players[0].id;
      let p = stock(started, 0, { reed: 4, clay: 4, salt: 1, fish: 1 });
      const hut = spots.first[0], [free] = edgesBeside(p, hut).filter(edge => !standing(p, edge, 'Boardwalk'));
      // Before the roll, nothing can be built.
      const early = placeFrom(p, 'Boardwalk', 'crimson', free, crimson);
      expect(piece(early.p, early.id).stack).toBe('boardwalk-crimson');
      expect(notice(early.p)).toEqual({ title: 'Not there', text: 'Roll the dice first: you build after the roll.' });
      p = rollAs(p, 0);
      const before = counts(p, 0), supply = p.instances.filter(item => item.stack === 'resource-reed').length;
      // A boardwalk beside Crimson's hut: reed and clay go from Crimson's hand onto their supply piles.
      const walk = placeFrom(p, 'Boardwalk', 'crimson', free, crimson);
      p = walk.p;
      expect(errors(p)).toEqual([]);
      expect(built(p)).toEqual([walk.id]);
      expect(counts(p, 0)).toEqual({ ...before, reed: before.reed - 1, clay: before.clay - 1 });
      expect(p.instances.filter(item => item.stack === 'resource-reed').length).toBe(supply + 1);
      expect(notice(p, started.players[1].id)).toEqual({ title: `${p.players[0].name} builds a boardwalk`, text: 'For reed, clay. Taking it back this turn gives the cost back.' });
      // A boardwalk that joins nothing of Crimson's, and a hut next to Crimson's own, go back unpaid.
      const lonely = edges(p).find(edge => [...spots.first, ...spots.second].every(at => Math.hypot(edge.x - at.x, edge.y - at.y) > 90))!;
      const stray = placeFrom(p, 'Boardwalk', 'crimson', lonely, crimson);
      expect(piece(stray.p, stray.id).stack).toBe('boardwalk-crimson');
      expect(notice(stray.p)!.text).toMatch(/^A boardwalk must join one of your huts, lighthouses or boardwalks/);
      expect(counts(stray.p, 0)).toEqual(counts(p, 0));
      const crowded = placeFrom(p, 'Hut', 'crimson', endsOf(p, free).find(end => Math.hypot(end.x - hut.x, end.y - hut.y) > 1)!, crimson);
      expect(piece(crowded.p, crowded.id).stack).toBe('hut-crimson');
      expect(notice(crowded.p)!.text).toBe('Too close: no hut may stand on a corner next to another building.');
      // Taking the boardwalk back off the island returns it to its pile and its cost to the hand.
      const back = moveTo(p, walk.id, { x: 1200, y: 980 }, crimson);
      expect(errors(back)).toEqual([]);
      expect(piece(back, walk.id).stack).toBe('boardwalk-crimson');
      expect([built(back), counts(back, 0)]).toEqual([[], before]);
      // A line of two boardwalks and a hut at its end; taking back the first boardwalk takes back the rest with it.
      // (The second boardwalk leads to a corner with no building next to it.)
      const bend = endsOf(p, free).find(end => Math.hypot(end.x - hut.x, end.y - hut.y) > 1)!;
      const buildings = p.instances.filter(item => !item.stack && !item.holder && [componentNamed(p, 'Hut').id, componentNamed(p, 'Lighthouse').id].includes(item.componentId));
      const [onward] = edgesBeside(p, bend).filter(edge => !standing(p, edge, 'Boardwalk'))
        .map(edge => ({ edge, corner: endsOf(p, edge).find(end => Math.hypot(end.x - bend.x, end.y - bend.y) > 1)! }))
        .filter(({ corner }) => buildings.every(item => Math.hypot(item.x - corner.x, item.y - corner.y) > 60));
      const second = placeFrom(p, 'Boardwalk', 'crimson', onward.edge, crimson);
      p = second.p;
      const line = { ids: [second.id], corner: onward.corner };
      // Without the cards, a hut goes back, saying what's missing.
      const salt = resourcesOf(p, 0).filter(item => componentNamed(p, 'Resource').rows[item.row].terrain === 'salt').map(item => item.id);
      const broke = placeFrom(applyCommand(p, { type: 'dropIntoStack', ids: salt, stackId: 'resource-salt' }, crimson), 'Hut', 'crimson', line.corner, crimson);
      expect(piece(broke.p, broke.id).stack).toBe('hut-crimson');
      expect(notice(broke.p)!.text).toBe("A hut costs reed, clay, salt, fish: you're missing salt.");
      const hutAt = placeFrom(p, 'Hut', 'crimson', line.corner, crimson);
      p = hutAt.p;
      expect(errors(p)).toEqual([]);
      expect(built(p)).toEqual([walk.id, line.ids[0], hutAt.id]);
      expect(p.memory!.points).toMatchObject({ crimson: 3 });
      const undone = applyCommand(p, { type: 'dropIntoStack', ids: [walk.id], stackId: 'boardwalk-crimson' }, crimson);
      expect(errors(undone)).toEqual([]);
      expect([built(undone), counts(undone, 0)]).toEqual([[], before]);
      expect([walk.id, line.ids[0]].map(id => piece(undone, id).stack)).toEqual(['boardwalk-crimson', 'boardwalk-crimson']);
      expect(piece(undone, hutAt.id).stack).toBe('hut-crimson');
      expect(undone.memory!.points).toMatchObject({ crimson: 2 });
      // Ending the turn locks what was built this turn for good (once the next player takes it), and they can't use it.
      const ended = press(p, 0, 'End turn');
      expect(errors(ended)).toEqual([]);
      expect(ended.settings.turn).toBe(1);
      expect([walk.id, line.ids[0], hutAt.id].map(id => piece(ended, id).locked)).toEqual([true, true, true]);
      expect([built(ended), ended.memory!.rolled]).toEqual([[], false]);
      expect(() => moveTo(ended, hutAt.id, { x: 1200, y: 980 }, crimson)).toThrow();
    });

    it('turns a hut into a lighthouse, and puts the hut back when the lighthouse is taken back', () => {
      const { p: started, spots } = playing();
      const crimson = started.players[0].id;
      let p = rollAs(stock(started, 0, { fish: 2, stone: 3 }), 0);
      const before = counts(p, 0), hut = standing(p, spots.first[0], 'Hut')!;
      const tower = placeFrom(p, 'Lighthouse', 'crimson', spots.first[0], crimson);
      p = tower.p;
      expect(errors(p)).toEqual([]);
      expect(piece(p, hut.id).stack).toBe('hut-crimson');
      expect(counts(p, 0)).toEqual({ ...before, fish: before.fish - 2, stone: before.stone - 3 });
      expect(p.memory!.points).toMatchObject({ crimson: 3 });
      // A lighthouse that doesn't stand on a hut of Crimson's goes back.
      const stray = placeFrom(p, 'Lighthouse', 'crimson', spots.first[1], crimson);
      expect(piece(stray.p, stray.id).stack).toBe('lighthouse-crimson');
      expect(notice(stray.p)!.text).toBe('A lighthouse replaces one of your huts: put it on the corner of a hut of yours.');
      // Taken back, the lighthouse returns its cost, and a hut stands on the corner again, locked like before.
      const back = moveTo(p, tower.id, { x: 1200, y: 980 }, crimson);
      expect(errors(back)).toEqual([]);
      expect(counts(back, 0)).toEqual(before);
      expect(piece(back, tower.id).stack).toBe('lighthouse-crimson');
      expect(standing(back, spots.first[0], 'Hut')).toMatchObject({ locked: true });
      expect(back.memory!.points).toMatchObject({ crimson: 2 });
    });

    it('trades with the supply at its rates and sells tide cards from the banner', () => {
      const { p: started } = playing();
      const crimson = started.players[0].id;
      let p = stock(started, 0, { reed: 4, salt: 1, fish: 1, stone: 1 });
      // Not before the roll.
      expect(notice(press(p, 0, 'Trade'))).toEqual({ title: 'Not yet', text: 'Roll the dice first.' });
      p = rollAs(p, 0);
      p = press(p, 0, 'Trade');
      expect(errors(p)).toEqual([]);
      const [popup] = popupsOf(p, 'Trade');
      expect(popup.to).toEqual([crimson]);
      expect(p.memory!.trade).toMatchObject({ text: 'Choose what to give and what to take.', rates: expect.stringMatching(/^Your rates: reed [234]:1 · clay [234]:1/) });
      const click = (project: Project, layer: string) => applyCommand(project, { type: 'call', name: 'trade', popup: popup.id, args: [layer, [layer]], seed: 1 }, crimson);
      p = click(click(p, 'Give reed'), 'Take clay');
      const rate = Number((p.memory!.trade as { rates: string }).rates.match(/reed (\d):1/)![1]);
      expect(p.memory!.trade).toMatchObject({ give: 'reed', take: 'clay', text: expect.stringMatching(new RegExp(`^Give ${rate} reed for 1 clay \\(you have \\d+ reed\\)\\.$`)) });
      const before = counts(p, 0);
      p = click(p, 'Make trade');
      expect(errors(p)).toEqual([]);
      expect(counts(p, 0)).toEqual({ ...before, reed: before.reed - rate, clay: before.clay + 1 });
      expect(popupsOf(p, 'Trade')).toHaveLength(1);
      // A tide card for salt, fish and stone.
      const cards = (project: Project) => project.instances.filter(item => item.holder === crimson && item.componentId === componentNamed(project, 'Tide card').id).length;
      const bought = press(p, 0, 'Tide card');
      expect(errors(bought)).toEqual([]);
      expect(cards(bought)).toBe(1);
      expect(counts(bought, 0)).toEqual({ ...counts(p, 0), salt: counts(p, 0).salt - 1, fish: counts(p, 0).fish - 1, stone: counts(p, 0).stone - 1 });
      // Without them, the banner says what's missing.
      const stone = bought.instances.filter(item => item.holder === crimson && item.componentId === componentNamed(bought, 'Resource').id && componentNamed(bought, 'Resource').rows[item.row].terrain === 'stone').map(item => item.id);
      const poor = press(stone.length ? applyCommand(bought, { type: 'dropIntoStack', ids: stone, stackId: 'resource-stone' }, crimson) : bought, 0, 'Tide card');
      expect(cards(poor)).toBe(1);
      expect(notice(poor)).toEqual({ title: 'Not enough', text: expect.stringMatching(/^A tide card costs salt, fish, stone: you're missing (.+, )?stone\.$/) });
      // Ending the turn closes the trade.
      expect(popupsOf(press(p, 0, 'End turn'), 'Trade')).toEqual([]);
    });

    it('counts played tide cards, moves the award cards to their holders, and declares the winner on their turn', () => {
      const { p: started, spots } = playing();
      const crimson = started.players[0].id;
      /** Gives Crimson the first tide card of a kind from the deck and plays it onto the table. */
      const play = (project: Project, name: string) => {
        const row = componentNamed(project, 'Tide card').rows.findIndex(item => item.name === name);
        const card = project.instances.find(item => item.stack === 'tide-deck' && item.row === row)!;
        project = applyCommand(project, { type: 'transferToHand', ids: [card.id], playerId: crimson }, crimson);
        return applyCommand(project, { type: 'releaseMany', ids: [card.id], x: 1200, y: 900 }, crimson);
      };
      let p = rollAs(stock(started, 0, { reed: 2, clay: 2 }), 0);
      // A shipwright: two free boardwalks this turn.
      p = play(p, 'Shipwright');
      expect(errors(p)).toEqual([]);
      expect(p.memory!.freeWalks).toBe(2);
      const before = counts(p, 0);
      const line = extend(p, 0, spots.first[0], 4);
      expect(line.ids).toHaveLength(4);
      p = line.p;
      expect(counts(p, 0)).toEqual({ ...before, reed: before.reed - 2, clay: before.clay - 2 });
      // Five boardwalks in a line (the one from the setup rounds and four more) take the Longest boardwalk.
      expect(p.memory!.longest).toBe('crimson');
      const award = (project: Project, row: number) => piecesOf(project, 'Award').find(item => item.row === row)!;
      expect(award(p, 0)).toMatchObject({ x: TIDEWATER_SEATS[0].spots.awards[0].x, y: TIDEWATER_SEATS[0].spots.awards[0].y, locked: true });
      expect(p.memory!.points).toMatchObject({ crimson: 4 });
      // A relic is a point; three harbor guards take the Strongest guard; reaching the goal wins.
      p = applyCommand(play(p, 'Relic'), { type: 'memory', changes: [{ path: ['goal'], value: 7 }] }, crimson);
      expect(p.memory!.points).toMatchObject({ crimson: 5 });
      p = play(play(p, 'Harbor guard'), 'Harbor guard');
      expect(p.memory).toMatchObject({ guards: { crimson: 2 }, squallFor: crimson });
      expect(p.memory!.winner).toBeUndefined();
      p = play(p, 'Harbor guard');
      expect(errors(p)).toEqual([]);
      expect(p.memory).toMatchObject({ strongest: 'crimson', winner: 'crimson', points: { crimson: 7 } });
      expect(award(p, 1)).toMatchObject({ x: TIDEWATER_SEATS[0].spots.awards[1].x, y: TIDEWATER_SEATS[0].spots.awards[1].y });
      expect(popupsOf(p, 'Victory')).toMatchObject([{ data: { name: p.players[0].name, text: `${p.players[0].name} reaches 7 points (the goal is 7): 2 huts, 0 lighthouses, the longest boardwalk, the strongest guard, 1 relic.` } }]);
      // The game is over: the turn can't end any more.
      expect(p.settings.turnLock).toBe('The game is over.');
      expect(popupsOf(p, 'Status')).toEqual([]);
    });

    it('takes the award back to the supply when the line that won it is broken', () => {
      const { p: started, spots } = playing();
      let p = rollAs(stock(started, 0, { reed: 4, clay: 4 }), 0);
      const line = extend(p, 0, spots.first[0], 4);
      p = line.p;
      expect(p.memory!.longest).toBe('crimson');
      const back = moveTo(p, line.ids[0], { x: 1200, y: 980 }, p.players[0].id);
      expect(errors(back)).toEqual([]);
      expect(back.memory!.longest).toBeUndefined();
      expect(piecesOf(back, 'Award').find(item => item.row === 0)).toMatchObject({ x: 520, y: 460, rotation: 0, locked: true });
      expect(colorOf(back, standing(back, spots.first[0], 'Hut')!)).toBe('crimson');
    });

    it('shows only the buttons that apply: Game setup before the setup rounds, Roll dice until the seat whose turn it is has rolled', () => {
      // The seats a piece is hidden from now (hidden from everyone, or from some seats).
      const hiddenFrom = (p: Project, name: string) => seatsCovered(scopeOf(piecesOf(p, name)[0], 'hide'), p.players.map(player => player.id));
      const everyone = (p: Project) => p.players.map(player => player.id);
      const game = build('tidewater');
      // Game setup shows to the host alone (seats added later don't see it), Roll dice to no one yet.
      expect(piecesOf(game, 'Game setup button')[0]).toMatchObject({ hidden: true, hidePlayers: [game.players[0].id] });
      expect(piecesOf(game, 'Roll dice')[0]).toMatchObject({ hidden: true });
      expect(piecesOf(game, 'Roll dice')[0].hidePlayers).toBeUndefined();
      const placing = choose(game, 'Start placing');
      expect([hiddenFrom(placing, 'Game setup button'), hiddenFrom(placing, 'Roll dice')]).toEqual([everyone(placing), everyone(placing)]);
      // During the game, Roll dice shows only to the seat whose turn it is, until it has rolled, and follows the turn.
      const manual = playing().p;
      expect([hiddenFrom(manual, 'Game setup button'), hiddenFrom(manual, 'Roll dice')]).toEqual([everyone(manual), everyone(manual).slice(1)]);
      const rolled = rollAs(manual, 0);
      expect(hiddenFrom(rolled, 'Roll dice')).toEqual(everyone(rolled));
      const passed = press(rolled, 0, 'End turn');
      expect(errors(passed)).toEqual([]);
      expect(passed.settings.turn).toBe(1);
      expect(hiddenFrom(passed, 'Roll dice')).toEqual(everyone(passed).filter((_, index) => index !== 1));
      // Turning autoRoll on in memory hides Roll dice again; with it on from the start, Roll dice never shows.
      const auto = applyCommand(manual, { type: 'memory', changes: [{ path: ['autoRoll'], value: true }] }, manual.players[0].id);
      expect(errors(auto)).toEqual([]);
      expect(hiddenFrom(auto, 'Roll dice')).toEqual(everyone(auto));
      const automatic = playing(true).p;
      expect(hiddenFrom(automatic, 'Roll dice')).toEqual(everyone(automatic));
      // Game setup (the button) opens the popup again for the host.
      const closed = { ...game, popups: [] };
      const reopened = applyCommand(closed, { type: 'call', name: 'openSetup', piece: piecesOf(game, 'Game setup button')[0].id, args: [], seed: 1 }, game.players[0].id);
      expect(errors(reopened)).toEqual([]);
      expect(popupsOf(reopened, 'Game setup').map(popup => popup.to)).toEqual([[game.players[0].id]]);
    });

    it('rolls by itself as each turn starts once the game is on, and counts the rounds', () => {
      const { p: started } = playing(true);
      // Beginning rolls for the first player straight away.
      expect(notice(started)!.text).toMatch(new RegExp(`${started.players[0].name} rolled \\d+ \\(\\d \\+ \\d\\)`));
      expect(started.memory).toMatchObject({ rolled: true, round: 1 });
      let p = started;
      for (const seat of [0, 1, 2, 3]) {
        // A 7 needs the squall moved first; these rolls aren't 7s.
        expect(p.memory!.squallFor, `seat ${seat}`).toBeUndefined();
        p = applyCommand(p, { type: 'endTurn' }, p.players[seat].id);
        expect(errors(p)).toEqual([]);
        expect(notice(p)!.title).toMatch(new RegExp(`^${p.players[(seat + 1) % 4].name} rolled \\d+`));
      }
      expect([p.settings.turn, p.memory!.round]).toEqual([0, 2]);
    });
  });

  it('gives every component with a transparent background a back design, so no printed back comes out blank', () => {
    const backless: string[] = [];
    // Popups show on screen and bags only on the table, and neither is printed.
    for (const { id } of GAME_PROJECTS) for (const component of build(id).components.filter(item => hasOpenFace(item) && item.kind !== 'popup' && item.kind !== 'bag')) {
      // Every variant shows something on its back.
      const rows = component.rows.length ? component.rows : [{}];
      const shown = rows.every(row => component.back.some(node => applyBindings(node, row as Record<string, string>).visible !== false));
      if (!shown) backless.push(`${id}: ${component.name}`);
    }
    expect(backless).toEqual([]);
  });

  it('treats only fully transparent backgrounds as open faces shaped by their layers', () => {
    for (const color of ['transparent', '', '#0000', '#12345600', 'rgba(1, 2, 3, 0)', 'hsla(0 0% 0% / 0)']) expect(hasOpenFace({ color })).toBe(true);
    for (const color of ['#fff', '#e9e5d7', '#12345601', 'rgba(1, 2, 3, .5)', 'white']) expect(hasOpenFace({ color })).toBe(false);
    const tiles = gameProject('tidewater', 'Game', '', profile).components.find(component => component.name === 'Island tile')!;
    expect(hasOpenFace(tiles)).toBe(true);
  });

  it('turns on a snapping grid lined up with the squares or crossings of square boards only', () => {
    for (const [id, piece, size] of [['chess', 'Chess pieces', 60], ['checkers', 'Checker', 60], ['go', 'Go stone', 30]] as const) {
      const game = build(id);
      expect(game.settings).toMatchObject({ grid: true, snap: true, gridSize: size });
      const { gridOffsetX = 0, gridOffsetY = 0 } = game.settings;
      const board = game.instances.find(instance => game.components.find(component => component.id === instance.componentId)?.kind === 'board')!;
      // Every square centre (or line crossing) on the board is a snap point, and the starting pieces sit on them.
      for (const step of [0, 1, 7]) {
        const x = board.x - (id === 'go' ? 270 : 210) + step * size, y = board.y - (id === 'go' ? 270 : 210) + step * size;
        expect([snapToGrid(x, size, gridOffsetX), snapToGrid(y, size, gridOffsetY)]).toEqual([x, y]);
      }
      const placed = game.instances.filter(instance => !instance.stack && game.components.find(component => component.id === instance.componentId)?.name === piece);
      for (const instance of placed) expect([snapToGrid(instance.x, size, gridOffsetX), snapToGrid(instance.y, size, gridOffsetY)]).toEqual([instance.x, instance.y]);
    }
    expect(build('tidewater').settings).toMatchObject({ grid: false, snap: false });
  });

  it('snaps to grid points at the offset plus whole cells', () => {
    expect(snapToGrid(77, 60, 50)).toBe(50);
    expect(snapToGrid(81, 60, 50)).toBe(110);
    expect(snapToGrid(-31, 60, 50)).toBe(-10);
    expect(snapToGrid(13, 25)).toBe(25);
  });
});
