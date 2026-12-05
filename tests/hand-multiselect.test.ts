import { describe, expect, it } from 'vitest';
import { applyCommand, type Command, type Project } from '../src/domain';
import { stackPlan } from '../src/stackOrder';
import { starterTable } from './fixtures';

const run = (p: Project, ...commands: Command[]) => commands.reduce((state, command) => applyCommand(state, command, 'player-1'), p);
const get = (p: Project, id: string) => p.instances.find(item => item.id === id)!;
/** The starter table's three loose, face-up cards, and its deck. */
const looseCards = (p: Project) => p.instances.filter(item => !item.stack && p.components.find(c => c.id === item.componentId)!.kind === 'card');
const deck = (p: Project) => p.instances.filter(item => item.stack === 'starter-deck');
const take = (...ids: string[]): Command => ({ type: 'transferToHand', ids, playerId: 'player-1' });
const members = (p: Project, stack: string) => p.instances.filter(item => item.stack === stack).sort((a, b) => a.order - b.order).map(item => item.id);

describe('a selection of hand cards and table pieces', () => {
  it('plays the cards where it is dropped and moves the table pieces with the drag, in one step', () => {
    const p = starterTable(), [card, other, onTable] = looseCards(p);
    const played = run(p, take(card.id, other.id), { type: 'releaseMany', ids: [card.id, onTable.id, other.id], x: 300, y: 300, dx: 40, dy: -10 });
    expect([get(played, card.id), get(played, other.id)].map(item => [item.holder, item.x, item.y])).toEqual([[null, 300, 300], [null, 324, 324]]);
    expect([get(played, onTable.id).x, get(played, onTable.id).y]).toEqual([onTable.x + 40, onTable.y - 10]);
    // The cards come to the top of the table.
    expect(played.instances.slice(-2).map(item => item.id)).toEqual([card.id, other.id]);
  });

  it('needs a held card to play, and whole stacks among the table pieces', () => {
    const p = starterTable(), [card, onTable] = looseCards(p);
    expect(() => run(p, { type: 'releaseMany', ids: [onTable.id], x: 300, y: 300, dx: 10, dy: 10 })).toThrow(/held components/);
    expect(() => run(p, take(card.id), { type: 'releaseMany', ids: [card.id, deck(p)[0].id], x: 300, y: 300, dx: 10, dy: 10 })).toThrow(/entire stack/);
  });

  it('drops onto a stack together, cards from the hand included', () => {
    const p = starterTable(), [card, onTable] = looseCards(p), target = deck(p)[0];
    const dropped = run(p, take(card.id), { type: 'dropStack', ids: [card.id, onTable.id], targetId: target.id, stackId: 'again' });
    expect(members(dropped, 'again')).toEqual([...deck(p).map(item => item.id), card.id, onTable.id]);
    expect(get(dropped, card.id).holder).toBeNull();
    // A stack in a hand isn't a target.
    expect(() => run(p, take(onTable.id), { type: 'dropStack', ids: [card.id], targetId: onTable.id, stackId: 'again' })).toThrow(/tabletop/);
  });

  it('stacks where its first table piece is, in the order picked', () => {
    const p = starterTable(), [card, other, onTable] = looseCards(p);
    const stacked = run(p, take(card.id, other.id), { type: 'stack', ids: [card.id, onTable.id, other.id], stackId: 'pile' });
    expect(members(stacked, 'pile')).toEqual([card.id, onTable.id, other.id]);
    expect([card.id, other.id].map(id => [get(stacked, id).holder, get(stacked, id).x, get(stacked, id).y])).toEqual([[null, onTable.x, onTable.y], [null, onTable.x, onTable.y]]);
    // Hand cards alone stay in the hand, and someone else's can't be taken.
    expect(() => run(p, take(card.id, other.id), { type: 'stack', ids: [card.id, other.id], stackId: 'pile' })).toThrow(/tabletop/);
    const theirs = applyCommand(p, { type: 'transferToHand', ids: [card.id], playerId: 'player-2' }, 'player-2');
    expect(() => run(theirs, { type: 'stack', ids: [card.id, onTable.id], stackId: 'pile' })).toThrow();
  });

  it('shows stacking badges for your own cards beside a table piece', () => {
    const table = starterTable(), [card, other, onTable] = looseCards(table).map(item => item.id), p = run(table, take(card, other));
    expect(stackPlan(p, [card, onTable, other], 'player-1')).toEqual({ units: [card, onTable, other] });
    // Not without a table piece, not for someone else, and not when no seat is asking.
    expect(stackPlan(p, [card, other], 'player-1')).toBeUndefined();
    expect(stackPlan(p, [card, onTable], 'player-2')).toBeUndefined();
    expect(stackPlan(p, [card, onTable])).toBeUndefined();
  });
});
