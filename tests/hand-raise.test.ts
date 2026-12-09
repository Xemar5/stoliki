import { describe, expect, it } from 'vitest';
import { applyCommand, type Command, type Project } from '../src/domain';
import { starterTable } from './fixtures';

const run = (p: Project, ...commands: Command[]) => commands.reduce((state, command) => applyCommand(state, command, 'player-1'), p);
const ids = (p: Project) => p.instances.map(item => item.id);
/** The starter table's three loose, face-up cards. */
const looseCards = (p: Project) => p.instances.filter(item => !item.stack && p.components.find(c => c.id === item.componentId)!.kind === 'card');
const take = (id: string): Command => ({ type: 'transferToHand', ids: [id], playerId: 'player-1' });

describe('pieces played from a hand', () => {
  it('land on top of the table, as pieces picked up there are raised', () => {
    const p = starterTable(), [card, other] = looseCards(p);
    const played = run(p, take(card.id), { type: 'release', id: card.id, x: 300, y: 300 });
    expect(ids(played).at(-1)).toBe(card.id);
    // Several at once keep their order, on top.
    const many = run(p, take(card.id), take(other.id), { type: 'releaseMany', ids: [card.id, other.id], x: 300, y: 300 });
    expect(ids(many).slice(-2)).toEqual([card.id, other.id]);
    // Dropped onto a stack, the stack comes to the top with it.
    const deck = p.instances.filter(item => item.stack === 'starter-deck');
    const stacked = run(p, take(card.id), { type: 'dropFromHand', id: card.id, targetId: deck[0].id, stackId: 'again' });
    expect(ids(stacked).at(-1)).toBe(card.id);
    expect(stacked.instances.filter(item => item.stack === 'again')).toHaveLength(13);
  });

  it('stay in their place in the order when it (or the stack they join) is locked', () => {
    const p = starterTable(), [card] = looseCards(p), at = ids(p).indexOf(card.id);
    const locked = run(p, { type: 'move', ids: [card.id], patch: { orderLocked: true } }, take(card.id), { type: 'release', id: card.id, x: 300, y: 300 });
    expect(ids(locked).indexOf(card.id)).toBe(at);
    const deck = p.instances.filter(item => item.stack === 'starter-deck');
    const lockedDeck = run(p, { type: 'move', ids: deck.map(item => item.id), patch: { orderLocked: true } }, take(card.id),
      { type: 'dropFromHand', id: card.id, targetId: deck[0].id, stackId: 'again' });
    expect(ids(lockedDeck).indexOf(card.id)).toBe(at);
  });

  it('raise the empty piece they return to, unless its order is locked', () => {
    let p = starterTable();
    const [card, mate] = looseCards(p);
    p = run(p, { type: 'createEmpty', id: 'pair', name: 'Pair', parent: null, ids: [card.id, mate.id] });
    const played = run(p, take(card.id), { type: 'release', id: card.id, x: 300, y: 300 });
    expect(played.instances.find(item => item.id === card.id)!.parent).toBe('pair');
    // The empty piece comes up too, right under what it holds.
    expect(ids(played).slice(-3)).toEqual(['pair', mate.id, card.id]);
    const locked = run(p, { type: 'move', ids: ['pair'], patch: { orderLocked: true } }, take(card.id), { type: 'release', id: card.id, x: 300, y: 300 });
    expect(ids(locked)).toEqual(ids(p));
  });
});
