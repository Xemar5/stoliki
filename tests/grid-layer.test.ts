import { describe, expect, it } from 'vitest';
import { applyCommand, validateProject, type Project } from '../src/domain';
import { GRIDS_DEPTH, nudgeCommand, pieceDepth, pieceTree } from '../src/pieceGroups';
import { starterTable } from './fixtures';

const pieces = (p: Project, kind: string) => p.instances.filter(item => p.components.find(c => c.id === item.componentId)!.kind === kind && !item.stack);
const under = (p: Project, id: string) => p.instances.find(item => item.id === id)!.underGrids;
const keys = (p: Project) => pieceTree(p, new Set(), new Set(), 1).map(row => row.key);

describe('pieces under the table grids', () => {
  it('draw below the grids (boards first), while the others draw over them as before', () => {
    expect(pieceDepth(0, 10, true)).toBe(0);
    expect(pieceDepth(3, 10, false)).toBe(5);
    expect(pieceDepth(9, 10, false, true)).toBeLessThan(GRIDS_DEPTH);
    expect(pieceDepth(0, 10, true, true)).toBeLessThan(pieceDepth(0, 10, false, true));
    expect(GRIDS_DEPTH).toBeLessThan(pieceDepth(0, 10, true));
  });

  it('move under the grids at the Table grids row, with their stacks, and back over them', () => {
    const p = starterTable();
    const [board] = pieces(p, 'board'), tokens = pieces(p, 'token'), deck = p.instances.filter(item => item.stack === 'starter-deck');
    // Without pieces under them, the grids row is the bottom row: the table draws even its board over the grids.
    expect(keys(p).slice(-2)).toEqual([board.id, 'grids']);
    expect(pieceTree(p, new Set(), new Set()).some(row => row.kind === 'grids')).toBe(false);

    let next = applyCommand(p, { type: 'gridLayer', ids: [board.id, deck[3].id], groups: [], under: true });
    expect(under(next, board.id)).toBe(true);
    expect(deck.every(card => under(next, card.id))).toBe(true);
    expect(keys(next).slice(-3)).toEqual(['grids', 'starter-deck', board.id]);
    expect(pieceTree(next, new Set(), new Set(), 1).find(row => row.kind === 'grids')).toMatchObject({ depth: 0, count: 1, ids: [] });

    // Placed next to a piece under the grids, a piece goes under them too, right above it.
    next = applyCommand(next, { type: 'arrangePieces', parent: null, ids: [tokens[0].id], groups: [], target: deck.map(card => card.id), position: 'above' });
    expect(under(next, tokens[0].id)).toBe(true);
    expect(keys(next).slice(-4)).toEqual(['grids', tokens[0].id, 'starter-deck', board.id]);

    // Back over the grids: just above them, under every other piece.
    next = applyCommand(next, { type: 'gridLayer', ids: [tokens[0].id], groups: [], under: false });
    expect(under(next, tokens[0].id)).toBeUndefined();
    const rows = pieceTree(next, new Set(), new Set(), 1), at = rows.findIndex(row => row.kind === 'grids');
    expect(rows[at - 1].key).toBe(tokens[0].id);

    // Alt+Down past the grids row puts it back under them; Alt+Up from just under it brings it over.
    const tokenRow = rows[at - 1], deckRow = rows[at + 1];
    expect(nudgeCommand(next, rows, tokenRow, { ids: [tokens[0].id], groups: [] }, 1)).toEqual({ type: 'gridLayer', ids: [tokens[0].id], groups: [], under: true });
    expect(nudgeCommand(next, rows, deckRow, { ids: deckRow.ids, groups: [] }, -1)).toEqual({ type: 'gridLayer', ids: deckRow.ids, groups: [], under: false });
    expect(() => validateProject(next)).not.toThrow();
  });

  it('take whole groups along and keep their grouping', () => {
    const p = starterTable(), tokens = pieces(p, 'token');
    let next = applyCommand(p, { type: 'createGroup', id: 'g', name: 'Tokens', parent: null, ids: tokens.slice(0, 2).map(token => token.id), groups: [] });
    next = applyCommand(next, { type: 'gridLayer', ids: [], groups: ['g'], under: true });
    expect(tokens.slice(0, 2).map(token => [under(next, token.id), next.instances.find(item => item.id === token.id)!.group])).toEqual([[true, 'g'], [true, 'g']]);
    const rows = keys(next);
    expect(rows.indexOf('g')).toBeGreaterThan(rows.indexOf('grids'));
    expect(under(next, tokens[2].id)).toBeUndefined();
  });

  it('are shared by a stack from its bottom piece, and kept in a hand for when it\'s back', () => {
    const p = starterTable(), cards = pieces(p, 'card');
    let next = applyCommand(p, { type: 'gridLayer', ids: [cards[0].id], groups: [], under: true });
    next = applyCommand(next, { type: 'stack', ids: [cards[0].id, cards[1].id], stackId: 'pair' });
    expect([under(next, cards[0].id), under(next, cards[1].id)]).toEqual([true, true]);
    const held = applyCommand(applyCommand(p, { type: 'gridLayer', ids: [cards[2].id], groups: [], under: true }), { type: 'transferToHand', ids: [cards[2].id], playerId: 'player-1' }, 'player-1');
    expect(under(held, cards[2].id)).toBe(true);
    // Drawn from a stack, a card keeps the stack's layer too.
    const drawn = applyCommand(next, { type: 'draw', id: cards[1].id, playerId: 'player-1' }, 'player-1');
    expect(drawn.instances.filter(item => item.holder === 'player-1').every(item => item.underGrids)).toBe(true);
  });

  it('respect order locks', () => {
    const p = starterTable(), [token] = pieces(p, 'token');
    const locked = applyCommand(p, { type: 'move', ids: [token.id], patch: { orderLocked: true } });
    expect(() => applyCommand(locked, { type: 'gridLayer', ids: [token.id], groups: [], under: true })).toThrow('order is locked');
  });
});
