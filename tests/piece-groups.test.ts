import { describe, expect, it } from 'vitest';
import { EMPTY_PIECE, applyCommand, makeInstance, validateProject, withGroupLocks, type Command, type Project } from '../src/domain';
import { covers, groupChain } from '../src/access';
import { applyPlaygroundCommand, emptyPlaygroundHistory, undoPlayground } from '../src/playgroundHistory';
import { descendantsOf, familyOf } from '../src/pieceFamilies';
import { createEmptyCommand, nextEmptyName, pieceTree, selectionRoots, wrapSelection } from '../src/pieceGroups';
import { starterTable } from './fixtures';

const ids = (p: Project) => {
  const card = p.components.find(c => c.kind === 'card')!.id, token = p.components.find(c => c.kind === 'token')!.id;
  return {
    deck: p.instances.filter(i => i.stack === 'starter-deck').map(i => i.id),
    cards: p.instances.filter(i => i.componentId === card && !i.stack).map(i => i.id),
    tokens: p.instances.filter(i => i.componentId === token).map(i => i.id),
  };
};
const piece = (p: Project, id: string) => p.instances.find(i => i.id === id)!;
/** Wraps table pieces (whole stacks, and what they hold) in a new empty piece. */
const wrap = (p: Project, id: string, name: string, pieces: string[], parent: string | null = null) =>
  applyCommand(p, { type: 'createEmpty', id, name, parent, ids: pieces });
const boardOf = (p: Project) => p.components.find(c => c.kind === 'board')!.id;
// Bottom-to-top table units (stacks once, empty pieces included, boards excluded since they always render underneath).
const units = (p: Project) => [...new Set(p.instances.filter(i => !i.holder && i.componentId !== boardOf(p)).map(i => i.stack ?? i.id))];

describe('empty pieces and pieces holding others', () => {
  it('arranges pieces, with what they hold, above or below a row as one block in render order', () => {
    const p = starterTable(), { cards, tokens } = ids(p);
    const board = p.instances.find(i => i.componentId === boardOf(p))!;
    const amber = ['amber', ...tokens.slice(0, 2)];
    let next = wrap(p, 'amber', 'Amber', tokens.slice(0, 2));
    next = applyCommand(next, { type: 'arrangePieces', parent: null, ids: ['amber'], target: [cards[0]], position: 'above' });
    // The empty piece sits at the bottom of its block, right under what it holds.
    let order = units(next), at = order.indexOf(cards[0]);
    expect(order.slice(at + 1, at + 4)).toEqual(amber);
    next = applyCommand(next, { type: 'arrangePieces', parent: null, ids: ['amber'], target: [tokens[2]], position: 'below' });
    order = units(next); at = order.indexOf(tokens[2]);
    expect(order.slice(at - 3, at)).toEqual(amber);
    // Above a piece holding others is above what it holds too, and below it is below it.
    const above = applyCommand(next, { type: 'arrangePieces', parent: null, ids: [cards[1]], target: ['amber'], position: 'above' });
    order = units(above);
    expect(order.slice(order.indexOf('amber'), order.indexOf('amber') + 4)).toEqual([...amber, cards[1]]);
    const below = applyCommand(next, { type: 'arrangePieces', parent: null, ids: [cards[1]], target: ['amber'], position: 'below' });
    order = units(below);
    expect(order.slice(order.indexOf(cards[1]), order.indexOf(cards[1]) + 4)).toEqual([cards[1], ...amber]);
    // Dropping a piece on a held piece moves it into the piece holding that one, right above it.
    next = applyCommand(next, { type: 'arrangePieces', parent: 'amber', ids: [cards[0]], target: [tokens[0]], position: 'above' });
    expect(piece(next, cards[0]).parent).toBe('amber');
    order = units(next);
    expect(order[order.indexOf(tokens[0]) + 1]).toBe(cards[0]);
    // The panel lists what it holds topmost first.
    const rows = pieceTree(next, new Set(), new Set()).filter(row => row.kind === 'piece' && row.item.parent === 'amber').map(row => row.key);
    expect(rows.indexOf(cards[0])).toBe(rows.indexOf(tokens[0]) - 1);
    // A board target (always underneath) only changes the parent; the card leaves the empty piece's block, just below it.
    const moved = applyCommand(next, { type: 'arrangePieces', parent: null, ids: [cards[0]], target: [board.id], position: 'above' });
    expect(piece(moved, cards[0]).parent).toBeUndefined();
    order = units(moved);
    expect(order.slice(order.indexOf(cards[0]) + 1, order.indexOf(cards[0]) + 4)).toEqual(amber);
    expect(() => applyCommand(next, { type: 'arrangePieces', parent: null, ids: [cards[0]], target: ['missing'], position: 'above' })).toThrow('no longer exists');
    // A piece can't go into itself or into a piece it holds.
    expect(() => applyCommand(next, { type: 'arrangePieces', parent: 'amber', ids: ['amber'], target: [], position: 'above' })).toThrow('into itself');
    expect(() => applyCommand(next, { type: 'arrangePieces', parent: tokens[0], ids: ['amber'], target: [], position: 'above' })).toThrow('into itself');
    expect(() => validateProject(next)).not.toThrow();
  });

  it('wraps whole stacks in empty pieces, renames, nests and unwraps them without moving anything on the table', () => {
    const p = starterTable(), { deck, cards, tokens } = ids(p);
    // Where the pieces lie, whatever their table order (wrapping gathers scattered pieces together in it).
    const places = (project: Project) => project.instances.filter(i => !i.empty)
      .map(({ id, x, y, rotation, scale, flipped }) => ({ id, x, y, rotation, scale, flipped })).sort((a, b) => a.id.localeCompare(b.id));
    let next = wrap(p, 'tokens', 'Amber', tokens.slice(0, 2));
    next = wrap(next, 'deck', 'Deck', [deck[3]]);
    expect(next.instances.filter(i => i.stack === 'starter-deck').every(i => i.parent === 'deck')).toBe(true);
    expect(piece(next, 'deck')).toMatchObject({ componentId: EMPTY_PIECE, empty: { name: 'Deck' } });
    expect(next.instances.filter(i => !i.empty).map(({ parent: _parent, ...rest }) => rest)).toEqual(p.instances);
    // Empty pieces are pieces, so they nest like any other.
    next = wrap(next, 'outer', 'Supplies', [cards[0], 'tokens', 'deck']);
    expect(['tokens', 'deck', cards[0], 'outer'].map(id => piece(next, id).parent)).toEqual(['outer', 'outer', 'outer', undefined]);
    expect(descendantsOf(familyOf(next.instances), 'outer').map(i => i.id).sort()).toEqual(['tokens', 'deck', ...tokens.slice(0, 2), ...deck, cards[0]].sort());
    expect(places(next)).toEqual(places(p));
    next = applyCommand(next, { type: 'renameEmpty', id: 'outer', name: '  Market  ' });
    expect(piece(next, 'outer').empty!.name).toBe('Market');
    // Unwrapping hands what it held to its own parent and removes the empty piece.
    const inner = applyCommand(next, { type: 'unwrap', ids: ['tokens'] });
    expect(inner.instances.some(i => i.id === 'tokens')).toBe(false);
    expect(tokens.slice(0, 2).map(id => piece(inner, id).parent)).toEqual(['outer', 'outer']);
    next = applyCommand(next, { type: 'unwrap', ids: ['outer'] });
    expect(next.instances.some(i => i.id === 'outer')).toBe(false);
    expect(['tokens', 'deck', cards[0]].map(id => piece(next, id).parent)).toEqual([undefined, undefined, undefined]);
    expect(places(next)).toEqual(places(p));
    expect(() => applyCommand(next, { type: 'renameEmpty', id: 'missing', name: 'x' })).toThrow('no longer exists');
    expect(() => applyCommand(next, { type: 'renameEmpty', id: 'deck', name: '   ' })).toThrow();
    expect(() => applyCommand(next, { type: 'renameEmpty', id: cards[0], name: 'Card' })).toThrow('Only empty pieces');
  });

  it('moves pieces between the pieces holding them, into any table piece, and rejects cycles', () => {
    const p = starterTable(), { deck, cards, tokens } = ids(p);
    let next = wrap(p, 'a', 'A', [cards[0]]);
    next = wrap(next, 'b', 'B', [cards[1]], 'a');
    expect(() => applyCommand(next, { type: 'reparent', parent: 'b', ids: ['a'] })).toThrow('into itself');
    expect(() => applyCommand(next, { type: 'createEmpty', id: 'c', name: 'C', parent: 'b', ids: ['a'] })).toThrow('into itself');
    next = applyCommand(next, { type: 'reparent', parent: 'b', ids: [tokens[0]] });
    expect(piece(next, tokens[0]).parent).toBe('b');
    // Any table piece can hold others, though not while it's in a stack.
    next = applyCommand(next, { type: 'reparent', parent: cards[2], ids: [tokens[1]] });
    expect(piece(next, tokens[1]).parent).toBe(cards[2]);
    expect(() => applyCommand(next, { type: 'reparent', parent: deck[0], ids: [tokens[2]] })).toThrow('can’t hold others');
    // An empty piece left holding nothing stays: it's a piece of its own.
    next = applyCommand(next, { type: 'reparent', parent: null, ids: [cards[0], 'b'] });
    expect(piece(next, 'b').parent).toBeUndefined();
    expect(piece(next, 'a')).toMatchObject({ componentId: EMPTY_PIECE, empty: { name: 'A' } });
    expect(next.instances.filter(i => i.parent === 'a')).toEqual([]);
    // Deleting a piece deletes what it holds; unwrapping one that isn't empty only lets go of what it holds.
    const deleted = applyCommand(next, { type: 'delete', ids: ['b'] });
    expect(['b', cards[1], tokens[0]].filter(id => deleted.instances.some(i => i.id === id))).toEqual([]);
    const unwrapped = applyCommand(next, { type: 'unwrap', ids: [cards[2]] });
    expect([piece(unwrapped, cards[2]).id, piece(unwrapped, tokens[1]).parent]).toEqual([cards[2], undefined]);
    // An empty piece that holds nothing needs a place of its own.
    expect(() => applyCommand(p, { type: 'createEmpty', id: 'x', name: 'X', parent: null, ids: [] })).toThrow('Choose where');
    expect(piece(applyCommand(p, { type: 'createEmpty', id: 'x', name: 'X', parent: null, ids: [], x: 10, y: 20 }), 'x')).toMatchObject({ x: 10, y: 20, empty: { name: 'X' } });
  });

  it('keeps a stack under one parent, keeps held pieces\' parents for when they\'re back and validates references', () => {
    const p = starterTable(), { deck, cards } = ids(p);
    let next = wrap(p, 'played', 'Played', [cards[0]]);
    // Stacking adopts the parent of the bottom piece.
    next = applyCommand(next, { type: 'stack', ids: [cards[1], cards[0]], stackId: 'pile' });
    expect(next.instances.filter(i => i.stack === 'pile').map(i => i.parent)).toEqual([undefined, undefined]);
    next = wrap(next, 'pile-parent', 'Pile', [cards[0]]);
    expect(next.instances.filter(i => i.stack === 'pile').every(i => i.parent === 'pile-parent')).toBe(true);
    next = applyCommand(next, { type: 'drawSelection', ids: next.instances.filter(i => i.stack === 'pile').map(i => i.id), playerId: 'player-1' }, 'player-1');
    // Held pieces keep their parent, which stays on the table; the panel lists them under it only with held pieces.
    const held = next.instances.filter(i => i.holder);
    expect(held.map(i => i.parent)).toEqual(['pile-parent', 'pile-parent']);
    expect(() => validateProject(next)).not.toThrow();
    expect(pieceTree(next, new Set(), new Set()).find(row => row.key === 'pile-parent')).toMatchObject({ depth: 0, children: 0, expanded: false });
    const listed = pieceTree(next, new Set(), new Set(), undefined, true);
    expect(listed.find(row => row.key === 'pile-parent')).toMatchObject({ depth: 0, children: 2, expanded: true });
    expect(listed.filter(row => row.kind === 'piece' && row.held && row.depth === 1).map(row => row.key).sort()).toEqual(held.map(i => i.id).sort());
    expect(() => wrap(next, 'h', 'Hand', [held[0].id])).toThrow('Only table pieces');
    // Played back onto the table, it returns to its parent.
    const played = applyCommand(next, { type: 'release', id: held[0].id, x: 40, y: 40 }, 'player-1');
    expect(piece(played, held[0].id)).toMatchObject({ holder: null, parent: 'pile-parent' });
    const first = (patch: object) => ({ ...p, instances: p.instances.map((i, n) => n ? i : { ...i, ...patch }) });
    expect(() => validateProject(first({ parent: 'nope' }))).toThrow('missing parent');
    expect(() => validateProject(first({ parent: p.instances[0].id }))).toThrow('hold themselves');
    const split = p.instances.map(i => i.id === deck[0] ? { ...i, parent: cards[0] } : i);
    expect(() => validateProject({ ...p, instances: split })).toThrow('share its parent');
    // Older saves' groups are upgraded to empty pieces before they're used.
    expect(() => validateProject({ ...p, groups: [{ id: 'g', name: 'G', parent: null }] })).toThrow('upgradeGroups');
  });

  it('undoes wrapping and renaming with the rest of the table', () => {
    const p = starterTable(), { tokens } = ids(p);
    const result = applyPlaygroundCommand(p, emptyPlaygroundHistory(), { type: 'createEmpty', id: 'g', name: 'Tokens', parent: null, ids: tokens }, 'player-1');
    const renamed = applyPlaygroundCommand(result.project, result.history, { type: 'renameEmpty', id: 'g', name: 'Amber' }, 'player-1');
    const back = undoPlayground(renamed.project, renamed.history);
    expect(piece(back.project, 'g').empty).toEqual({ name: 'Tokens' });
    expect(undoPlayground(back.project, back.history).project).toEqual(p);
  });

  it('plans wrapping from the selection: what selected pieces hold goes along, in the innermost piece holding them all', () => {
    const p = starterTable(), { deck, cards, tokens } = ids(p);
    let next = wrap(p, 'outer', 'Outer', [cards[0]]);
    next = wrap(next, 'inner', 'Inner', tokens.slice(0, 2), 'outer');
    const inOrder = (list: string[]) => [...list].sort((a, b) => next.instances.findIndex(i => i.id === a) - next.instances.findIndex(i => i.id === b));
    expect(selectionRoots(next, tokens.slice(0, 2)).map(i => i.id)).toEqual(tokens.slice(0, 2));
    // Pieces inside other selected pieces go along with them.
    expect(selectionRoots(next, ['inner', tokens[0]]).map(i => i.id)).toEqual(['inner']);
    expect(selectionRoots(next, ['outer', 'inner', cards[0]]).map(i => i.id)).toEqual(['outer']);
    expect(wrapSelection(next, [...tokens.slice(0, 2), cards[1]])).toEqual({ ids: inOrder([...tokens.slice(0, 2), cards[1]]), parent: null });
    expect(wrapSelection(next, [tokens[0]])).toEqual({ ids: [tokens[0]], parent: 'inner' });
    expect(wrapSelection(next, ['inner'])).toEqual({ ids: ['inner'], parent: 'outer' });
    expect(wrapSelection(next, [tokens[0], cards[0]])).toEqual({ ids: inOrder([cards[0], tokens[0]]), parent: 'outer' });
    // A selected stack member brings the whole stack.
    expect(wrapSelection(next, [deck[0]])!.ids).toEqual(deck);
    expect(wrapSelection(next, [])).toBeUndefined();
    expect(nextEmptyName(next)).toBe('Empty 1');
    const command = createEmptyCommand(next, [cards[1]])!;
    expect(command).toMatchObject({ type: 'createEmpty', name: 'Empty 1', ids: [cards[1]], parent: null });
    expect(nextEmptyName(applyCommand(next, command))).toBe('Empty 2');
    // Without a selection, an empty piece holding nothing goes where it's asked for, on whole pixels.
    expect(createEmptyCommand(next, [], { x: 10.4, y: 20.6 })).toMatchObject({ type: 'createEmpty', ids: [], parent: null, x: 10, y: 21 });
    expect(createEmptyCommand(next, [])).toBeUndefined();
  });

  it('lists pieces topmost first, each under the piece holding it, collapsible and with expandable stacks', () => {
    const p = starterTable(), { deck, cards, tokens } = ids(p);
    const next = wrap(p, 'g', 'Tokens', tokens);
    const rows = pieceTree(next, new Set(), new Set());
    const holder = rows.findIndex(row => row.key === 'g');
    expect(rows[holder]).toMatchObject({ kind: 'piece', depth: 0, count: 1, children: tokens.length, expanded: true });
    expect(rows.slice(holder + 1, holder + 1 + tokens.length).map(row => row.kind === 'piece' && row.item.id)).toEqual([...tokens].reverse());
    expect(rows.slice(holder + 1, holder + 1 + tokens.length).every(row => row.depth === 1)).toBe(true);
    const collapsed = pieceTree(next, new Set(['g']), new Set(['starter-deck']));
    expect(collapsed.find(row => row.key === 'g')).toMatchObject({ children: tokens.length, expanded: false });
    expect(collapsed.filter(row => row.kind === 'piece' && row.depth === 1).map(row => row.kind === 'piece' && row.item.id)).toEqual([...deck].reverse());
    expect(collapsed.some(row => row.kind === 'piece' && tokens.includes(row.item.id))).toBe(false);
    // The board is always the bottom row.
    expect(rows.at(-1)).toMatchObject({ kind: 'piece', item: { componentId: boardOf(p) } });
    const extra = applyCommand(next, { type: 'spawn', instances: [makeInstance(p.components.find(c => c.kind === 'token')!.id)] });
    expect(pieceTree(extra, new Set(), new Set())[0]).toMatchObject({ kind: 'piece', depth: 0 });
    // A piece that isn't empty lists what it holds too (a stack as one row), and a combined one marks its parts.
    let combined = applyCommand(next, { type: 'reparent', parent: cards[0], ids: [deck[0]] });
    combined = applyCommand(combined, { type: 'pieceFamily', ids: [cards[0]], combine: true });
    const tree = pieceTree(combined, new Set(), new Set()), card = tree.findIndex(row => row.key === cards[0]);
    expect(tree[card]).toMatchObject({ children: 1, expanded: true, combined: 'root' });
    expect(tree[card + 1]).toMatchObject({ key: 'starter-deck', depth: tree[card].depth + 1, count: deck.length, combined: 'part' });
    expect(tree.find(row => row.key === 'g')).not.toHaveProperty('combined');
  });

  it('keeps every family together in table order, so raising a held piece raises the pieces holding it', () => {
    const p = starterTable(), { cards, tokens } = ids(p);
    const family = ['outer', tokens[0], cards[2], 'inner', tokens[4]];
    // Scattered pieces gather at the topmost one when wrapped, with the piece holding them at the bottom.
    let next = wrap(p, 'outer', 'Outer', [tokens[0], cards[2]]);
    next = wrap(next, 'inner', 'Inner', [tokens[4]]);
    next = applyCommand(next, { type: 'reparent', parent: 'outer', ids: ['inner'] });
    let order = units(next);
    const block = family.map(id => order.indexOf(id)).sort((a, b) => a - b);
    expect(block.at(-1)! - block[0]).toBe(family.length - 1);
    expect(order[block[0]]).toBe('outer');
    // Clicking a held piece brings its whole family to the front, with the clicked piece on top inside it.
    next = applyCommand(next, { type: 'front', ids: [tokens[0]] });
    order = units(next);
    expect(order.slice(-family.length).sort()).toEqual([...family].sort());
    expect(order.at(-1)).toBe(tokens[0]);
    // A nested piece rises inside its parent first, so the parent's family stays together.
    next = applyCommand(next, { type: 'front', ids: [tokens[4]] });
    order = units(next);
    expect(order.slice(-2)).toEqual(['inner', tokens[4]]);
    expect(order.slice(-family.length).sort()).toEqual([...family].sort());
    // The Pieces panel lists the same order, topmost first (a piece holding others is listed above what it holds).
    const shown = order.filter(id => !piece(next, id)?.empty);
    const rows = pieceTree(next, new Set(), new Set()).filter(row => row.kind === 'piece' && !row.item.empty).map(row => row.key);
    expect(rows.filter(key => shown.includes(key))).toEqual([...shown].reverse().filter(key => rows.includes(key)));
    // The same goes for a piece held by one that isn't empty.
    const held = applyCommand(applyCommand(p, { type: 'reparent', parent: cards[0], ids: [tokens[0]] }), { type: 'front', ids: [tokens[0]] });
    expect(units(held).slice(-2)).toEqual([cards[0], tokens[0]]);
    // Tables without families keep their order untouched.
    expect(applyCommand(p, { type: 'front', ids: [tokens[0]] }).instances.map(i => i.id).slice(0, -1)).toEqual(p.instances.filter(i => i.id !== tokens[0]).map(i => i.id));
  });

  it('locks a piece separately from what it holds: it holds them in place and unlocking it restores their own locks', () => {
    const p = starterTable(), { cards, tokens } = ids(p);
    let next = wrap(p, 'outer', 'Outer', [tokens[0], tokens[1]]);
    next = wrap(next, 'inner', 'Inner', [tokens[1]], 'outer');
    next = applyCommand(next, { type: 'move', ids: [tokens[1]], patch: { locked: true } });
    next = applyCommand(next, { type: 'move', ids: ['outer'], patch: { locked: true } });
    expect(piece(next, 'outer').locked).toBe(true);
    // Pieces keep their own flags; play sees every piece the locked one holds (nested ones too) as locked.
    expect(piece(next, tokens[0]).locked).toBe(false);
    const played = withGroupLocks(next);
    expect(['inner', tokens[0], tokens[1]].map(id => piece(played, id).locked)).toEqual([true, true, true]);
    expect(piece(played, cards[0]).locked).toBe(false);
    const blocked: Command[] = [
      { type: 'transform', ids: [tokens[0]], dx: 10, dy: 0 },
      { type: 'move', ids: [tokens[0]], patch: { rotation: 90 } },
      { type: 'draw', id: tokens[0], playerId: p.players[0].id },
      { type: 'transform', ids: ['outer'], dx: 10, dy: 0 },
    ];
    for (const command of blocked) expect(() => applyCommand(next, command)).toThrow();
    expect(() => applyCommand(next, blocked[0])).toThrow('Unlock the piece holding it first.');
    // A piece's own lock can still be changed while the piece holding it is locked.
    next = applyCommand(next, { type: 'move', ids: [tokens[1]], patch: { locked: false } });
    next = applyCommand(next, { type: 'move', ids: [tokens[1]], patch: { locked: true } });
    next = applyCommand(next, { type: 'move', ids: ['outer'], patch: { locked: false } });
    expect(piece(next, 'outer').locked).toBe(false);
    expect(() => applyCommand(next, { type: 'transform', ids: [tokens[0]], dx: 10, dy: 0 })).not.toThrow();
    expect(() => applyCommand(next, { type: 'transform', ids: [tokens[1]], dx: 10, dy: 0 })).toThrow('Unlock this component first');
    expect(withGroupLocks(next)).toBe(next);
    // Undo restores the lock.
    let history = emptyPlaygroundHistory(), state = next;
    ({ project: state, history } = applyPlaygroundCommand(state, history, { type: 'move', ids: ['inner'], patch: { locked: true } }));
    expect(piece(state, 'inner').locked).toBe(true);
    ({ project: state } = undoPlayground(state, history));
    expect(piece(state, 'inner').locked).toBe(false);
  });

  it('keeps family lookups current as the table changes', () => {
    const p = starterTable(), { deck, cards, tokens } = ids(p);
    const inside = (project: Project, id: string) => descendantsOf(familyOf(project.instances), id).map(i => i.id).sort();
    let next = wrap(p, 'tokens', 'Amber', tokens.slice(0, 2));
    next = wrap(next, 'outer', 'Supplies', [cards[0], 'tokens']);
    const before = next;
    expect(inside(before, 'outer')).toEqual(['tokens', ...tokens.slice(0, 2), cards[0]].sort());
    // Lookups are worked out again for a changed table, and the earlier table's stay as they were.
    next = applyCommand(next, { type: 'unwrap', ids: ['tokens'] });
    expect(inside(next, 'outer')).toEqual([...tokens.slice(0, 2), cards[0]].sort());
    expect(inside(next, 'tokens')).toEqual([]);
    next = wrap(next, 'deck', 'Deck', [deck[0]], 'outer');
    expect(inside(next, 'outer')).toEqual(['deck', ...tokens.slice(0, 2), cards[0], ...deck].sort());
    expect(inside(before, 'outer')).toEqual(['tokens', ...tokens.slice(0, 2), cards[0]].sort());
    expect(inside(before, 'tokens')).toEqual(tokens.slice(0, 2).sort());
    // Commands change their working copy in place: a piece pushed onto the same array, a parent changed on a piece.
    const pieces = structuredClone(before.instances);
    expect(groupChain(pieces, 'tokens').map(i => i.id)).toEqual(['tokens', 'outer']);
    pieces.push({ ...makeInstance(EMPTY_PIECE), id: 'top', empty: { name: 'Top' } });
    pieces.find(i => i.id === 'outer')!.parent = 'top';
    expect(groupChain(pieces, 'tokens').map(i => i.id)).toEqual(['tokens', 'outer', 'top']);
    // So locks see the new piece holding them.
    const token = pieces.find(i => i.id === tokens[0])!;
    expect(covers(token, pieces, 'lock')).toBe(false);
    pieces.find(i => i.id === 'top')!.locked = true;
    expect(covers(token, pieces, 'lock')).toBe(true);
  });
});
