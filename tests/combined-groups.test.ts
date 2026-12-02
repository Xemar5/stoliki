import { describe, expect, it } from 'vitest';
import { applyCommand, validateProject, type Instance, type Project } from '../src/domain';
import { partOf, placePart, referenceFor, routeCombined, withCombined } from '../src/combinedGroups';
import { starterTable } from './fixtures';

const loose = (p: Project, kind: string) => p.instances.filter(item => p.components.find(c => c.id === item.componentId)!.kind === kind && !item.stack);
const at = (p: Project, id: string) => p.instances.find(item => item.id === id)!;
const close = (a: { x: number; y: number }, b: { x: number; y: number }) => { expect(a.x).toBeCloseTo(b.x, 4); expect(a.y).toBeCloseTo(b.y, 4); };

/** A card with two tokens beside it, grouped and combined around the card. */
function combinedTable() {
  const p = starterTable(), [card] = loose(p, 'card'), tokens = loose(p, 'token').slice(0, 2);
  let next = applyCommand(p, { type: 'move', ids: [card.id], patch: { x: 500, y: 500, rotation: 0, scale: 1, flipped: false } });
  next = applyCommand(next, { type: 'move', ids: [tokens[0].id], patch: { x: 600, y: 500, rotation: 0, scale: 1 } });
  next = applyCommand(next, { type: 'move', ids: [tokens[1].id], patch: { x: 500, y: 450, rotation: 0, scale: 1 } });
  next = applyCommand(next, { type: 'createGroup', id: 'g', name: 'Spirit with amber', parent: null, ids: [card.id, ...tokens.map(token => token.id)], groups: [] });
  next = applyCommand(next, { type: 'combineGroup', id: 'g', combined: true, reference: card.id });
  return { p: next, card: card.id, tokens: tokens.map(token => token.id) };
}

describe('combined groups', () => {
  it('place parts around their reference, and find the reference from a part', () => {
    const reference = { x: 100, y: 100, rotation: 90, scale: 2, flipped: false };
    const part = partOf(reference, { id: 'a', x: 100, y: 140, rotation: 120, scale: 1, flipped: true });
    expect(part).toMatchObject({ x: 20, y: 0, rotation: 30, scale: .5, flipped: true });
    expect(placePart(reference, part)).toMatchObject({ x: 100, y: 140, rotation: 120, scale: 1, flipped: true });
    // Flipping the reference mirrors the part across it.
    expect(placePart({ ...reference, flipped: true }, part)).toMatchObject({ x: 100, y: 60, rotation: 60, flipped: false });
    expect(referenceFor({ x: 100, y: 140, rotation: 120, scale: 1, flipped: true }, part, false)).toMatchObject(reference);
  });

  it('move, turn and flip together, whichever piece moves', () => {
    const { p, card, tokens } = combinedTable();
    expect(p.groups![0].combined).toMatchObject({ reference: card, parts: [{ id: tokens[0], x: 100, y: 0 }, { id: tokens[1], x: 0, y: -50 }] });
    // The reference moves: the parts follow.
    let next = applyCommand(p, { type: 'transform', ids: [card], dx: 10, dy: 20 });
    close(at(next, tokens[0]), { x: 610, y: 520 });
    // It turns: they turn around it.
    next = applyCommand(next, { type: 'transform', ids: [card], rotation: 90 });
    close(at(next, tokens[0]), { x: 510, y: 620 });
    expect(at(next, tokens[0]).rotation).toBe(90);
    // A part moves on its own: the reference and the other part come along.
    next = applyCommand(next, { type: 'transform', ids: [tokens[0]], dx: -10, dy: 0 });
    close(at(next, card), { x: 500, y: 520 });
    close(at(next, tokens[1]), { x: 550, y: 520 });
    // The (flippable) card turns over: the parts mirror across it.
    next = applyCommand(next, { type: 'transform', ids: [card], flip: true });
    expect(at(next, card).flipped).toBe(true);
    close(at(next, tokens[0]), { x: 500, y: 420 });
    expect(() => validateProject(next)).not.toThrow();
  });

  it('go into a hand and a stack as their reference, with the parts riding along', () => {
    const { p, card, tokens } = combinedTable();
    expect(routeCombined(p, { type: 'transferToHand', ids: [tokens[0], card], playerId: 'player-1' })).toMatchObject({ ids: [card] });
    expect(withCombined(p, [tokens[1]]).sort()).toEqual([card, ...tokens].sort());
    // Taking a part takes the card; the tokens leave the table with it, and the group waits for it.
    let next = applyCommand(p, { type: 'transferToHand', ids: [tokens[0]], playerId: 'player-1' }, 'player-1');
    expect(at(next, card).holder).toBe('player-1');
    expect(next.instances.some(item => tokens.includes(item.id))).toBe(false);
    expect(next.groups![0].combined!.stowed!.map(item => item.id).sort()).toEqual([...tokens].sort());
    expect(() => applyCommand(next, { type: 'combineGroup', id: 'g', combined: false })).toThrow('back on the table');
    // Played back onto the table, it brings them back around it.
    next = applyCommand(next, { type: 'releaseMany', ids: [card], x: 300, y: 300 }, 'player-1');
    expect(at(next, card)).toMatchObject({ holder: null, group: 'g', x: 300, y: 300 });
    close(at(next, tokens[0]), { x: 400, y: 300 });
    expect(at(next, tokens[1]).group).toBe('g');
    expect(next.groups![0].combined!.stowed).toBeUndefined();

    // Dropped on the deck, the card joins it and the tokens ride along; deleting it there takes them too.
    const deck = next.instances.filter(item => item.stack === 'starter-deck');
    next = applyCommand(next, { type: 'dropStack', ids: [tokens[1]], targetId: deck[0].id, stackId: 'starter-deck' });
    expect(at(next, card).stack).toBe('starter-deck');
    expect(next.groups![0].combined!.stowed).toHaveLength(2);
    next = applyCommand(next, { type: 'delete', ids: [card] });
    expect(next.groups?.some(group => group.id === 'g') ?? false).toBe(false);
    expect(next.instances.some(item => tokens.includes(item.id))).toBe(false);
  });

  it('take pieces that join the group, let pieces leave, and come apart again', () => {
    const { p, card, tokens } = combinedTable();
    const extra = loose(p, 'token')[3];
    let next = applyCommand(p, { type: 'moveToGroup', parent: 'g', ids: [extra.id], groups: [] });
    expect(next.groups![0].combined!.parts.map(part => part.id)).toContain(extra.id);
    next = applyCommand(next, { type: 'moveToGroup', parent: null, ids: [tokens[0]], groups: [] });
    expect(next.groups![0].combined!.parts.map(part => part.id)).not.toContain(tokens[0]);
    const before = at(next, tokens[0]);
    next = applyCommand(next, { type: 'transform', ids: [card], dx: 50, dy: 0 });
    expect(at(next, tokens[0]).x).toBe(before.x);
    // The reference can change, and the group can come apart.
    next = applyCommand(next, { type: 'combineGroup', id: 'g', combined: true, reference: tokens[1] });
    expect(next.groups![0].combined!.reference).toBe(tokens[1]);
    expect(() => applyCommand(next, { type: 'combineGroup', id: 'g', combined: true, reference: tokens[0] })).toThrow('reference');
    next = applyCommand(next, { type: 'combineGroup', id: 'g', combined: false });
    const apart: Instance = at(next, tokens[1]);
    next = applyCommand(next, { type: 'transform', ids: [card], dx: 50, dy: 0 });
    expect(at(next, tokens[1]).x).toBe(apart.x);
  });
});
