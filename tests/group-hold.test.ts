import { describe, expect, it } from 'vitest';
import { applyCommand, type Command, type Project } from '../src/domain';
import { groupHoldNotice } from '../src/groupHold';
import { starterTable } from './fixtures';

const run = (p: Project, command: Command) => applyCommand(p, command, 'player-1');
const tokens = (p: Project) => p.instances.filter(item => p.components.find(c => c.id === item.componentId)?.kind === 'token' && !item.stack);
const name = (p: Project, id: string) => p.components.find(c => c.id === p.instances.find(item => item.id === id)!.componentId)!.name;

/** Two tokens in "Pair", inside "Outer"; a third token loose. */
function grouped() {
  let p = starterTable();
  const [first, second, third] = tokens(p);
  p = run(p, { type: 'createGroup', id: 'pair', name: 'Pair', parent: null, ids: [first.id, second.id], groups: [] });
  p = run(p, { type: 'createGroup', id: 'outer', name: 'Outer', parent: null, ids: [], groups: ['pair'] });
  return { p, first, second, third };
}

describe('groupHoldNotice', () => {
  it('says nothing when no group around has the setting, or for other commands', () => {
    const { p, first, third } = grouped();
    expect(groupHoldNotice(p, { type: 'move', ids: [first.id], patch: { locked: true, lockPlayers: [] } })).toBeUndefined();
    expect(groupHoldNotice(p, { type: 'hide', ids: [third.id], hidden: true, players: [] })).toBeUndefined();
    const locked = run(p, { type: 'lockGroups', ids: ['pair'], locked: true });
    expect(groupHoldNotice(locked, { type: 'move', ids: [third.id], patch: { locked: false, lockPlayers: [] } })).toBeUndefined();
    expect(groupHoldNotice(locked, { type: 'move', ids: [first.id], patch: { x: 5 } })).toBeUndefined();
  });

  it('tells that a piece switched off stays covered by its group, and how to free it', () => {
    const { p, first } = grouped();
    const token = name(p, first.id);
    const locked = run(p, { type: 'lockGroups', ids: ['pair'], locked: true });
    expect(groupHoldNotice(locked, { type: 'move', ids: [first.id], patch: { locked: false, lockPlayers: [] } }))
      .toBe(`Unlocked ${token}, but its group “Pair” still locks it for everyone. Unlock the group to free it.`);
    const hidden = run(p, { type: 'lockGroups', ids: ['outer'], locked: false, hide: true, players: ['player-2'] });
    expect(groupHoldNotice(hidden, { type: 'hide', ids: [first.id], hidden: false, players: [] }))
      .toBe(`Unhid ${token}, but the group “Outer” around it still hides it from Player 2. Unhide the group to show it.`);
    const ordered = run(p, { type: 'lockGroups', ids: ['pair'], locked: true, order: true, players: ['player-2'] });
    expect(groupHoldNotice(ordered, { type: 'move', ids: [first.id], patch: { orderLocked: false, orderLockPlayers: [] } }))
      .toBe(`Unlocked the order of ${token}, but its group “Pair” still locks its order for everyone but Player 2. Unlock the group’s order to reorder it.`);
  });

  it('tells that a group already covers a piece switched on, or one changed for some seats', () => {
    const { p, first } = grouped();
    const token = name(p, first.id);
    const locked = run(p, { type: 'lockGroups', ids: ['pair'], locked: true });
    expect(groupHoldNotice(locked, { type: 'move', ids: [first.id], patch: { locked: true, lockPlayers: [] } }))
      .toBe(`Locked ${token}. Its group “Pair” already locks it for everyone.`);
    expect(groupHoldNotice(locked, { type: 'move', ids: [first.id], patch: { locked: false, lockPlayers: ['player-2'] } }))
      .toBe(`Changed who ${token} is locked for. Its group “Pair” still locks it for everyone.`);
  });

  it('counts the pieces of a selection a group holds, and covers subgroups held by a parent group', () => {
    const { p, first, second, third } = grouped();
    const locked = run(p, { type: 'lockGroups', ids: ['pair'], locked: true });
    expect(groupHoldNotice(locked, { type: 'move', ids: [first.id, second.id], patch: { locked: false, lockPlayers: [] } }))
      .toBe('Unlocked 2 pieces, but their group “Pair” still locks them for everyone. Unlock the group to free them.');
    expect(groupHoldNotice(locked, { type: 'move', ids: [first.id, third.id], patch: { locked: false, lockPlayers: [] } }))
      .toBe('Unlocked 2 pieces, but the group “Pair” still locks 1 of them for everyone. Unlock the group to free them.');
    const outer = run(p, { type: 'lockGroups', ids: ['outer'], locked: true, hide: true });
    expect(groupHoldNotice(outer, { type: 'lockGroups', ids: ['pair'], locked: false, hide: true }))
      .toBe('Unhid the group “Pair”, but its parent group “Outer” still hides it from everyone. Unhide the group to show it.');
    expect(groupHoldNotice(outer, { type: 'lockGroups', ids: ['outer'], locked: false, hide: true })).toBeUndefined();
  });
});
