import { describe, expect, it } from 'vitest';
import { applyCommand, type Command, type Project } from '../src/domain';
import { groupHoldNotice } from '../src/groupHold';
import { starterTable } from './fixtures';

const run = (p: Project, command: Command) => applyCommand(p, command, 'player-1');
const tokens = (p: Project) => p.instances.filter(item => p.components.find(c => c.id === item.componentId)?.kind === 'token' && !item.stack);
const name = (p: Project, id: string) => p.components.find(c => c.id === p.instances.find(item => item.id === id)!.componentId)!.name;
const lock = (ids: string[], locked = true): Command => ({ type: 'move', ids, patch: { locked, lockPlayers: [] } });

/** Two tokens in the empty piece "Pair", inside the empty piece "Outer"; a third token loose. */
function nested() {
  let p = starterTable();
  const [first, second, third] = tokens(p);
  p = run(p, { type: 'createEmpty', id: 'pair', name: 'Pair', parent: null, ids: [first.id, second.id] });
  p = run(p, { type: 'createEmpty', id: 'outer', name: 'Outer', parent: null, ids: ['pair'] });
  return { p, first, second, third };
}

describe('groupHoldNotice', () => {
  it('says nothing when no piece holding them has the setting, or for other commands', () => {
    const { p, first, third } = nested();
    expect(groupHoldNotice(p, lock([first.id]))).toBeUndefined();
    expect(groupHoldNotice(p, { type: 'hide', ids: [third.id], hidden: true, players: [] })).toBeUndefined();
    const locked = run(p, lock(['pair']));
    expect(groupHoldNotice(locked, lock([third.id], false))).toBeUndefined();
    expect(groupHoldNotice(locked, { type: 'move', ids: [first.id], patch: { x: 5 } })).toBeUndefined();
  });

  it('tells that a piece switched off stays covered by the piece holding it, and how to free it', () => {
    const { p, first, third } = nested();
    const token = name(p, first.id);
    const locked = run(p, lock(['pair']));
    expect(groupHoldNotice(locked, lock([first.id], false)))
      .toBe(`Unlocked ${token}, but its parent “Pair” still locks it for everyone. Unlock that piece to free it.`);
    const hidden = run(p, { type: 'hide', ids: ['outer'], hidden: false, players: ['player-2'] });
    expect(groupHoldNotice(hidden, { type: 'hide', ids: [first.id], hidden: false, players: [] }))
      .toBe(`Unhid ${token}, but “Outer” around it still hides it from Player 2. Unhide that piece to show it.`);
    const ordered = run(p, { type: 'move', ids: ['pair'], patch: { orderLocked: true, orderLockPlayers: ['player-2'] } });
    expect(groupHoldNotice(ordered, { type: 'move', ids: [first.id], patch: { orderLocked: false, orderLockPlayers: [] } }))
      .toBe(`Unlocked the order of ${token}, but its parent “Pair” still locks its order for everyone but Player 2. Unlock the order of that piece to reorder it.`);
    // Any piece can hold others: one that isn't empty goes by its component's name.
    const held = run(run(p, { type: 'reparent', parent: third.id, ids: [first.id] }), lock([third.id]));
    expect(groupHoldNotice(held, lock([first.id], false)))
      .toBe(`Unlocked ${token}, but its parent ${name(p, third.id)} still locks it for everyone. Unlock that piece to free it.`);
  });

  it('tells that the piece holding it already covers a piece switched on, or one changed for some seats', () => {
    const { p, first } = nested();
    const token = name(p, first.id);
    const locked = run(p, lock(['pair']));
    expect(groupHoldNotice(locked, lock([first.id])))
      .toBe(`Locked ${token}. Its parent “Pair” already locks it for everyone.`);
    expect(groupHoldNotice(locked, { type: 'move', ids: [first.id], patch: { locked: false, lockPlayers: ['player-2'] } }))
      .toBe(`Changed who ${token} is locked for. Its parent “Pair” still locks it for everyone.`);
  });

  it('counts the pieces of a selection a piece holds, and covers empty pieces held by another', () => {
    const { p, first, second, third } = nested();
    const locked = run(p, lock(['pair']));
    expect(groupHoldNotice(locked, lock([first.id, second.id], false)))
      .toBe('Unlocked 2 pieces, but their parent “Pair” still locks them for everyone. Unlock that piece to free them.');
    expect(groupHoldNotice(locked, lock([first.id, third.id], false)))
      .toBe('Unlocked 2 pieces, but “Pair” still locks 1 of them for everyone. Unlock that piece to free them.');
    const outer = run(p, { type: 'hide', ids: ['outer'], hidden: true, players: [] });
    expect(groupHoldNotice(outer, { type: 'hide', ids: ['pair'], hidden: false, players: [] }))
      .toBe('Unhid “Pair”, but its parent “Outer” still hides it from everyone. Unhide that piece to show it.');
    expect(groupHoldNotice(outer, { type: 'hide', ids: ['outer'], hidden: false, players: [] })).toBeUndefined();
  });
});
