import { describe, expect, it } from 'vitest';
import { EMPTY_PIECE, applyCommand, componentOfPiece, upgradeGroups, validateProject, type Instance, type Project } from '../src/domain';
import { covers } from '../src/access';
import { buildFamily, combinedRootOf, followsOneOf, localPose, partOf, placePart } from '../src/pieceFamilies';
import { starterTable } from './fixtures';

const get = (p: Project, id: string) => p.instances.find(item => item.id === id)!;
const kindOf = (p: Project, item: Instance) => p.components.find(c => c.id === item.componentId)?.kind;
const tokens = (p: Project) => p.instances.filter(item => kindOf(p, item) === 'token');
const faceUpCards = (p: Project) => p.instances.filter(item => kindOf(p, item) === 'card' && !item.stack);
const close = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 4);
/** The starter table with its first two tokens wrapped in an empty piece "Pair" (id `pair`). */
function paired() {
  const p = starterTable(), [a, b] = tokens(p);
  return { p: applyCommand(p, { type: 'createEmpty', id: 'pair', name: 'Pair', parent: null, ids: [a.id, b.id] }), a: a.id, b: b.id };
}

describe('pose math', () => {
  it('places a part back where it was about a moved, turned, scaled and flipped reference', () => {
    const reference = { x: 100, y: 50, rotation: 30, scale: 2, flipped: false };
    const piece = { x: 140, y: 80, rotation: 45, scale: 1, flipped: false };
    const part = partOf(reference, piece);
    const back = placePart(reference, part);
    close(back.x, piece.x); close(back.y, piece.y); close(back.rotation, piece.rotation); close(back.scale, piece.scale);
    // Flipped, the reference mirrors its parts across its own axis and turns them over.
    const flipped = placePart({ ...reference, flipped: true }, part);
    expect(flipped.flipped).toBe(true);
    const local = localPose({ ...reference, flipped: true }, flipped), unflipped = localPose(reference, piece);
    close(local.x, -unflipped.x); close(local.y, unflipped.y);
  });
});

describe('pieces holding others', () => {
  it('wrap pieces in an empty piece in the middle of them, which is valid and holds them', () => {
    const { p, a, b } = paired();
    validateProject(p);
    const pair = get(p, 'pair');
    expect(pair).toMatchObject({ componentId: EMPTY_PIECE, empty: { name: 'Pair' } });
    close(pair.x, (get(p, a).x + get(p, b).x) / 2);
    expect([get(p, a).parent, get(p, b).parent]).toEqual(['pair', 'pair']);
    // The empty piece sits at the bottom of its block, right under what it holds.
    const at = p.instances.indexOf(pair);
    expect(p.instances.slice(at + 1, at + 3).map(item => item.id).sort()).toEqual([a, b].sort());
  });

  it('take what they hold along when they move, turn and flip', () => {
    const { p, a } = paired();
    const pair = get(p, 'pair'), token = get(p, a), dx = token.x - pair.x, dy = token.y - pair.y;
    const moved = applyCommand(p, { type: 'transform', ids: ['pair'], dx: 40, dy: -10 });
    close(get(moved, a).x, token.x + 40); close(get(moved, a).y, token.y - 10);
    // A quarter turn swings it round the empty piece's pivot and turns it too.
    const turned = applyCommand(p, { type: 'transform', ids: ['pair'], rotation: 90 });
    close(get(turned, a).x, pair.x - dy); close(get(turned, a).y, pair.y + dx);
    close(get(turned, a).rotation, 90);
    // Moving a held piece on its own leaves its holder where it is.
    const alone = applyCommand(p, { type: 'transform', ids: [a], dx: 25 });
    close(get(alone, 'pair').x, pair.x);
  });

  it('mirror and turn over what a flipped piece holds', () => {
    const p = starterTable(), [card, other] = faceUpCards(p);
    let next = applyCommand(p, { type: 'reparent', parent: card.id, ids: [other.id] });
    expect(get(next, other.id).parent).toBe(card.id);
    next = applyCommand(next, { type: 'transform', ids: [card.id], flip: true });
    expect(get(next, card.id).flipped).toBe(true);
    expect(get(next, other.id).flipped).toBe(true);
    const before = localPose({ ...card, rotation: card.rotation }, other), after = localPose(get(next, card.id), get(next, other.id));
    close(after.x, -before.x); close(after.y, before.y);
  });

  it('turn over every part of a combined piece flipped as one, but only the pieces that flip of a piece just holding them', () => {
    const p = starterTable(), [card] = faceUpCards(p), [token] = tokens(p);
    expect(componentOfPiece(p, token)?.flippable).toBe(false);
    const holding = applyCommand(p, { type: 'reparent', parent: card.id, ids: [token.id] });
    expect(get(applyCommand(holding, { type: 'transform', ids: [card.id], flip: true }), token.id).flipped).toBe(false);
    const combined = applyCommand(holding, { type: 'pieceFamily', ids: [card.id], combine: true });
    const flipped = applyCommand(combined, { type: 'transform', ids: [card.id], flip: true });
    expect(get(flipped, token.id).flipped).toBe(true);
    expect(get(applyCommand(flipped, { type: 'transform', ids: [card.id], flip: true }), token.id).flipped).toBe(false);
    // Turned over in a hand, it lands with its parts turned over too.
    const held = applyCommand(combined, { type: 'transferToHand', ids: [card.id], playerId: 'player-1' }, 'player-1');
    const turned = applyCommand(held, { type: 'transform', ids: [card.id], flip: true }, 'player-1');
    const played = applyCommand(turned, { type: 'releaseMany', ids: [card.id], x: 300, y: 300 }, 'player-1');
    expect([get(played, card.id).flipped, get(played, token.id).flipped]).toEqual([true, true]);
  });

  it('move a holder and its pieces once when both are transformed, and leave them when it is not followed', () => {
    const { p, a } = paired();
    const token = get(p, a);
    const both = applyCommand(p, { type: 'transform', ids: ['pair', a], dx: 30 });
    close(get(both, a).x, token.x + 30);
    expect(followsOneOf(buildFamily(p.instances), token, new Set(['pair']))).toBe(true);
    const loose = applyCommand(p, { type: 'pieceFamily', ids: ['pair'], follow: false });
    expect(followsOneOf(buildFamily(loose.instances), token, new Set(['pair']))).toBe(false);
    close(get(applyCommand(loose, { type: 'transform', ids: ['pair'], dx: 30 }), a).x, token.x);
  });

  it('move an empty piece along with its pieces when they all move the same way', () => {
    const { p, a, b } = paired();
    const pair = get(p, 'pair');
    const moved = applyCommand(p, { type: 'transform', ids: [a, b], dx: 15, dy: 5 });
    close(get(moved, 'pair').x, pair.x + 15); close(get(moved, 'pair').y, pair.y + 5);
    // One of them alone doesn't take it along.
    close(get(applyCommand(p, { type: 'transform', ids: [a], dx: 15 }), 'pair').x, pair.x);
  });

  it('cover what they hold with their hiding and locks', () => {
    const { p, a } = paired();
    const locked = applyCommand(p, { type: 'move', ids: ['pair'], patch: { locked: true, lockPlayers: [] } });
    expect(covers(get(locked, a), locked.instances, 'lock', 'player-1')).toBe(true);
    expect(() => applyCommand(locked, { type: 'transform', ids: [a], dx: 5 })).toThrow('Unlock the piece holding it first.');
    const hidden = applyCommand(p, { type: 'hide', ids: ['pair'], hidden: false, players: ['player-2'] });
    expect(covers(get(hidden, a), hidden.instances, 'hide', 'player-2')).toBe(true);
    expect(covers(get(hidden, a), hidden.instances, 'hide', 'player-1')).toBe(false);
  });

  it('carry what they hold out of sight into a hand, and put it back around them when played', () => {
    const p = starterTable(), [card, other] = faceUpCards(p);
    const held = applyCommand(applyCommand(p, { type: 'reparent', parent: card.id, ids: [other.id] }), { type: 'transferToHand', ids: [card.id], playerId: 'player-1' }, 'player-1');
    expect(get(held, card.id).holder).toBe('player-1');
    expect(held.instances.some(item => item.id === other.id)).toBe(false);
    expect(get(held, card.id).carried?.map(part => part.id)).toEqual([other.id]);
    validateProject(held);
    const played = applyCommand(held, { type: 'releaseMany', ids: [card.id], x: 300, y: 300 }, 'player-1');
    const back = get(played, card.id), part = get(played, other.id);
    expect(back.carried).toBeUndefined();
    expect(part.parent).toBe(card.id);
    const was = localPose(card, other), now = localPose(back, part);
    close(now.x, was.x); close(now.y, was.y);
  });

  it('take out what a piece holds, removing an empty one, and delete what a deleted piece holds', () => {
    const { p, a, b } = paired();
    const outer = applyCommand(p, { type: 'createEmpty', id: 'outer', name: 'Outer', parent: null, ids: ['pair'] });
    expect(get(outer, 'pair').parent).toBe('outer');
    const unwrapped = applyCommand(outer, { type: 'unwrap', ids: ['pair'] });
    expect(unwrapped.instances.some(item => item.id === 'pair')).toBe(false);
    expect([get(unwrapped, a).parent, get(unwrapped, b).parent]).toEqual(['outer', 'outer']);
    const deleted = applyCommand(outer, { type: 'delete', ids: ['outer'] });
    expect(deleted.instances.some(item => [a, b, 'pair'].includes(item.id))).toBe(false);
    // Nothing goes inside itself.
    expect(() => applyCommand(outer, { type: 'reparent', parent: 'pair', ids: ['outer'] })).toThrow();
  });
});

describe('empty pieces as components', () => {
  it('copy their topmost piece’s behaviour, a chosen one, or their own settings, and span what they hold', () => {
    const { p, a } = paired();
    const token = p.components.find(c => c.id === get(p, a).componentId)!;
    const own = componentOfPiece(p, get(p, 'pair'))!;
    expect(own).toMatchObject({ hand: token.hand, stackable: token.stackable, flippable: token.flippable });
    expect(own.width).toBeGreaterThan(token.width);
    const set = applyCommand(p, { type: 'emptyBehavior', id: 'pair', behavior: { flippable: true, hand: false, stackable: false } });
    expect(componentOfPiece(set, get(set, 'pair'))).toMatchObject({ flippable: true, hand: false, stackable: false });
    // Back to copying, and with nothing inside it behaves as a blank component.
    const copied = applyCommand(set, { type: 'emptyBehavior', id: 'pair', behavior: null });
    expect(componentOfPiece(copied, get(copied, 'pair'))).toMatchObject({ flippable: token.flippable });
    const lone = applyCommand(starterTable(), { type: 'createEmpty', id: 'lone', name: 'Lone', parent: null, ids: [], x: 10, y: 20 });
    expect(get(lone, 'lone')).toMatchObject({ x: 10, y: 20 });
    expect(componentOfPiece(lone, get(lone, 'lone'))).toMatchObject({ hand: true, stackable: true, width: 60, height: 60 });
  });

  it('make what a combined piece holds one piece with it', () => {
    const { p, a } = paired();
    const combined = applyCommand(p, { type: 'pieceFamily', ids: ['pair'], combine: true });
    const family = buildFamily(combined.instances);
    expect(combinedRootOf(family, get(combined, a))?.id).toBe('pair');
    expect(combinedRootOf(buildFamily(p.instances), get(p, a))).toBeUndefined();
  });

  it('leave empty pieces out of box selections unless they ask to be caught', () => {
    const { p, a } = paired();
    expect(get(p, 'pair').empty!.boxSelect).toBeUndefined();
    const caught = applyCommand(p, { type: 'pieceFamily', ids: ['pair'], boxSelect: true });
    expect(get(caught, 'pair').empty).toMatchObject({ boxSelect: true });
    expect(validateProject(caught)).toBeTruthy();
    expect(get(applyCommand(caught, { type: 'pieceFamily', ids: ['pair'], boxSelect: false }), 'pair').empty!.boxSelect).toBeUndefined();
    expect(() => applyCommand(p, { type: 'pieceFamily', ids: ['pair', a], boxSelect: true })).toThrow('Only empty pieces');
  });
});

describe('older saves', () => {
  it('turn Pieces-panel groups into empty pieces with the same ids, settings and members', () => {
    const p = starterTable(), [a, b, c] = tokens(p);
    const legacy = {
      ...p, groups: [{ id: 'g1', name: 'Tokens', parent: null, locked: true, hidden: true, hidePlayers: ['player-2'] }, { id: 'g2', name: 'Inner', parent: 'g1' }],
      instances: p.instances.map(item => item.id === a.id || item.id === b.id ? { ...item, group: 'g1' } : item.id === c.id ? { ...item, group: 'g2' } : item),
    };
    const upgraded = upgradeGroups(legacy);
    expect(upgraded.instances.some(item => item.group !== undefined)).toBe(false);
    expect(get(upgraded, 'g1')).toMatchObject({ componentId: EMPTY_PIECE, empty: { name: 'Tokens' }, locked: true, hidden: true, hidePlayers: ['player-2'] });
    expect(get(upgraded, 'g2').parent).toBe('g1');
    expect([get(upgraded, a.id).parent, get(upgraded, c.id).parent]).toEqual(['g1', 'g2']);
    validateProject({ ...upgraded, groups: undefined });
  });
});
