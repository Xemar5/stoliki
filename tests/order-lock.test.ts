import { describe, expect, it } from 'vitest';
import { applyCommand, makeInstance, withGroupLocks, type Command, type Component, type Project } from '../src/domain';
import { blankProject, template } from '../src/templates';

const token = (id: string): Component => ({ ...template('token'), id, name: id, stackTag: '', stackTags: [id] });
/** Four loose tokens, bottom (piece-a) to top (piece-d), the middle two in the empty piece "Pair" (piece-p) under them. */
function table(): Project {
  let p: Project = { ...blankProject(), components: ['a', 'b', 'c', 'd'].map(token),
    instances: ['a', 'b', 'c', 'd'].map((key, n) => ({ ...makeInstance(key, 0, n * 200, 0), id: `piece-${key}` })) };
  p = applyCommand(p, { type: 'createEmpty', id: 'piece-p', name: 'Pair', parent: null, ids: ['piece-b', 'piece-c'] });
  return p;
}
const order = (p: Project) => p.instances.map(item => item.id.slice(6)).join('');
const run = (p: Project, ...commands: Command[]) => commands.reduce((state, command) => applyCommand(state, command, 'player-1'), p);
const pair = (p: Project) => p.instances.find(item => item.id === 'piece-p')!;

describe('order locks', () => {
  it('keep a piece in its place in the order and in the piece holding it, while it still moves on the table', () => {
    let p = run(table(), { type: 'move', ids: ['piece-a'], patch: { orderLocked: true } });
    expect(order(p)).toBe('apbcd');
    expect(() => run(p, { type: 'zOrder', ids: ['piece-a'], move: 'front' })).toThrow('order is locked');
    expect(() => run(p, { type: 'arrangePieces', parent: null, ids: ['piece-a'], target: ['piece-d'], position: 'above' })).toThrow('order is locked');
    expect(() => run(p, { type: 'reparent', parent: 'piece-p', ids: ['piece-a'] })).toThrow('order is locked');
    expect(() => run(p, { type: 'createEmpty', id: 'solo', name: 'Solo', parent: null, ids: ['piece-a'] })).toThrow('order is locked');
    // Picking it up doesn't raise it, but it moves; other pieces still reorder around it.
    expect(order(run(p, { type: 'front', ids: ['piece-a', 'piece-d'] }))).toBe('apbcd');
    expect(run(p, { type: 'transform', ids: ['piece-a'], dx: 30, dy: 0 }).instances[0].x).toBe(30);
    expect(order(run(p, { type: 'zOrder', ids: ['piece-d'], move: 'back' }))).toBe('dapbc');
    // Unlocked, it reorders again.
    p = run(p, { type: 'move', ids: ['piece-a'], patch: { orderLocked: false } });
    expect(order(run(p, { type: 'zOrder', ids: ['piece-a'], move: 'front' }))).toBe('pbcda');
  });

  it('change even on pieces held in place, separately from that lock', () => {
    let p = run(table(), { type: 'move', ids: ['piece-a'], patch: { locked: true } });
    p = run(p, { type: 'move', ids: ['piece-a'], patch: { orderLocked: true } });
    expect(p.instances[0]).toMatchObject({ locked: true, orderLocked: true });
    expect(() => run(p, { type: 'move', ids: ['piece-a'], patch: { x: 5 } })).toThrow('Unlock this component first');
  });

  it('keep an order-locked piece, the pieces it holds and theirs in place in the hierarchy', () => {
    let p = run(table(), { type: 'move', ids: ['piece-p'], patch: { orderLocked: true } });
    expect(pair(p)).toMatchObject({ orderLocked: true, locked: false });
    expect(withGroupLocks(p).instances.filter(item => item.orderLocked).map(item => item.id)).toEqual(['piece-p', 'piece-b', 'piece-c']);
    expect(() => run(p, { type: 'zOrder', ids: ['piece-b'], move: 'forward' })).toThrow('order is locked');
    expect(() => run(p, { type: 'reparent', parent: null, ids: ['piece-c'] })).toThrow('order is locked');
    expect(() => run(p, { type: 'reparent', parent: 'piece-a', ids: ['piece-p'] })).toThrow('order is locked');
    expect(() => run(p, { type: 'createEmpty', id: 'outer', name: 'Outer', parent: null, ids: ['piece-p'] })).toThrow('order is locked');
    expect(() => run(p, { type: 'unwrap', ids: ['piece-p'] })).toThrow('order is locked');
    // A piece it held before the lock is held by it too.
    const nested = run(table(), { type: 'createEmpty', id: 'inner', name: 'Inner', parent: 'piece-p', ids: ['piece-c'] }, { type: 'move', ids: ['piece-p'], patch: { orderLocked: true } });
    expect(() => run(nested, { type: 'unwrap', ids: ['inner'] })).toThrow('order is locked');
    // Pieces outside still move into place around it, and it still moves on the table, with what it holds.
    expect(order(run(p, { type: 'zOrder', ids: ['piece-a'], move: 'front' }))).toBe('pbcda');
    expect(run(p, { type: 'transform', ids: ['piece-p'], dx: 30, dy: 0 }).instances.filter(item => item.id === 'piece-b' || item.id === 'piece-c').map(item => item.x)).toEqual([230, 430]);
    p = run(p, { type: 'move', ids: ['piece-p'], patch: { orderLocked: false } });
    expect(pair(p).orderLocked).toBeUndefined();
    expect(order(run(p, { type: 'zOrder', ids: ['piece-b'], move: 'front' }))).toBe('adpcb');
  });
  it('can be set on empty pieces by scripts, as can their lock, by name or id', () => {
    const source = `
      function hold() game.lockGroup("Pair") end
      function order() game.lockGroup("piece-p", true, true) end
      function release() game.lockGroup("Pair", false); game.lockGroup("Pair", false, true) end
      function missing() game.lockGroup("Nowhere") end`;
    const p = run(table(), { type: 'script', script: { id: 's', name: 'Rules', source } });
    const call = (project: Project, name: string) => run(project, { type: 'call', name, args: [], seed: 1 });
    const held = call(call(p, 'hold'), 'order');
    expect(pair(held)).toMatchObject({ locked: true, orderLocked: true });
    expect(withGroupLocks(held).instances.find(item => item.id === 'piece-b')).toMatchObject({ locked: true, orderLocked: true });
    const released = call(held, 'release');
    expect([pair(released).locked, pair(released).orderLocked]).toEqual([false, undefined]);
    expect(call(p, 'missing').scriptLog!.at(-1)!.text).toContain('There is no piece Nowhere.');
  });
});
