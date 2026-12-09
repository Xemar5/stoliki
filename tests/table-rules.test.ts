import { describe, expect, it } from 'vitest';
import type { Command, Project } from '../src/domain';
import { accessKindsOf, gameMasterOnly, playersMay } from '../src/tableRules';
import { starterTable } from './fixtures';

const withSettings = (patch: Partial<Project['settings']>) => { const p = starterTable(); return { ...p, settings: { ...p.settings, ...patch } }; };

describe('table rules', () => {
  it('keeps table settings and the order of players for game master mode, but lets anyone pass the turn', () => {
    const p = starterTable();
    expect(gameMasterOnly(p, { type: 'settings', patch: { hands: false } })).toBe('change the table settings');
    expect(gameMasterOnly(p, { type: 'settings', patch: { turns: true, turn: 1 } })).toBe('change the table settings');
    expect(gameMasterOnly(p, { type: 'settings', patch: { playersLock: false } })).toBe('change the table settings');
    expect(gameMasterOnly(p, { type: 'settings', patch: { turn: 1 } })).toBeUndefined();
    expect(gameMasterOnly(p, { type: 'reorderPlayers', ids: p.players.map(player => player.id).reverse() })).toBe('reorder the players');
    expect(gameMasterOnly(p, { type: 'endTurn' })).toBeUndefined();
    expect(gameMasterOnly(p, { type: 'removeGrid', id: 'table-grid' })).toBe('change the grids');
    expect(gameMasterOnly(p, { type: 'reorderGrids', ids: [] })).toBe('change the grids');
    // Snapping a piece to a grid point is play.
    expect(gameMasterOnly(p, { type: 'snapTo', ids: [p.instances[0].id], grid: 'table-grid', point: 'a' })).toBeUndefined();
  });

  it('lets players lock, order lock and hide unless the table settings keep each for game master mode', () => {
    const id = starterTable().instances[0].id;
    const lock: Command = { type: 'move', ids: [id], patch: { locked: true, lockPlayers: [] } };
    const order: Command = { type: 'move', ids: [id], patch: { orderLocked: true, orderLockPlayers: [] } };
    const hide: Command = { type: 'hide', ids: [id], hidden: true, players: [] };
    // Empty pieces lock, order lock and hide with these same commands, and switching a setting off counts too.
    const show: Command = { type: 'hide', ids: ['empty'], hidden: false, players: [] };
    for (const command of [lock, order, hide, show]) expect(gameMasterOnly(starterTable(), command)).toBeUndefined();

    const noLocks = withSettings({ playersLock: false });
    expect(playersMay(noLocks.settings, 'lock')).toBe(false);
    expect(playersMay(noLocks.settings, 'hide')).toBe(true);
    expect(gameMasterOnly(noLocks, lock)).toBe('lock or unlock pieces');
    expect(gameMasterOnly(noLocks, { type: 'move', ids: ['empty'], patch: { locked: false, lockPlayers: [] } })).toBe('lock or unlock pieces');
    expect(gameMasterOnly(noLocks, order)).toBeUndefined();
    expect(gameMasterOnly(noLocks, hide)).toBeUndefined();
    // Moving a piece isn't locking it.
    expect(gameMasterOnly(noLocks, { type: 'move', ids: [id], patch: { x: 10, y: 20 } })).toBeUndefined();

    expect(gameMasterOnly(withSettings({ playersOrderLock: false }), order)).toBe('lock or unlock the order of pieces');
    expect(gameMasterOnly(withSettings({ playersOrderLock: false }), { type: 'move', ids: ['empty'], patch: { orderLocked: false, orderLockPlayers: ['player-2'] } })).toBe('lock or unlock the order of pieces');
    const noHiding = withSettings({ playersHide: false });
    expect(gameMasterOnly(noHiding, hide)).toBe('hide or show pieces');
    expect(gameMasterOnly(noHiding, { type: 'hideFrom', ids: [id], players: [] })).toBe('hide or show pieces');
    expect(gameMasterOnly(noHiding, show)).toBe('hide or show pieces');
    expect(gameMasterOnly(noHiding, lock)).toBeUndefined();
  });

  it('reads which settings a command switches', () => {
    expect(accessKindsOf({ type: 'move', ids: ['a'], patch: { lockPlayers: ['p'], orderLocked: true } })).toEqual(['lock', 'orderLock']);
    expect(accessKindsOf({ type: 'move', ids: ['a'], patch: { rotation: 90 } })).toEqual([]);
    expect(accessKindsOf({ type: 'delete', ids: ['a'] })).toEqual([]);
  });
});
