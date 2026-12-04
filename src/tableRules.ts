import type { AccessKind } from './access';
import type { Command, Project } from './domain';

/**
 * What only game master mode does at a table: change the table settings and the grids, reorder the players, and lock,
 * order lock or hide pieces and groups when the table settings keep that from players. The app asks for game master mode; a live room's
 * server, which can't see anyone's mode, lets only the host and seats the host marked as game masters do it.
 */

/** The table setting that lets players switch each kind outside game master mode (they may when it's absent). */
export const PLAYERS_MAY = { lock: 'playersLock', orderLock: 'playersOrderLock', hide: 'playersHide' } as const satisfies Record<AccessKind, keyof Project['settings']>;

/** Whether players may switch this kind on pieces and groups outside game master mode at this table. */
export const playersMay = (settings: Project['settings'], kind: AccessKind) => settings[PLAYERS_MAY[kind]] !== false;

/** The kinds a command switches on pieces or groups: lock, order lock or hiding. */
export function accessKindsOf(command: Command): AccessKind[] {
  if (command.type === 'hide' || command.type === 'hideFrom') return ['hide'];
  if (command.type === 'lockGroups') return [command.hide ? 'hide' : command.order ? 'orderLock' : 'lock'];
  if (command.type !== 'move') return [];
  const patch = command.patch, kinds: AccessKind[] = [];
  if ('locked' in patch || 'lockPlayers' in patch) kinds.push('lock');
  if ('orderLocked' in patch || 'orderLockPlayers' in patch) kinds.push('orderLock');
  return kinds;
}

/** What switching each kind does, in words. */
export const DOING: Record<AccessKind, string> = { lock: 'lock or unlock pieces', orderLock: 'lock or unlock the order of pieces', hide: 'hide or show pieces' };

/**
 * What a command would do that only game master mode may at this table, in words ("change the table settings"), or
 * nothing. Passing the turn on with the settings (`turn` alone, as a shared screen's curtain does) is anyone's to do.
 */
export function gameMasterOnly(p: Project, command: Command): string | undefined {
  if (command.type === 'settings') return Object.keys(command.patch).some(key => key !== 'turn') ? 'change the table settings' : undefined;
  if (command.type === 'reorderPlayers') return 'reorder the players';
  if (command.type === 'resetTable') return 'reset the table';
  if (command.type === 'grid' || command.type === 'removeGrid' || command.type === 'reorderGrids') return 'change the grids';
  const kind = accessKindsOf(command).find(kind => !playersMay(p.settings, kind));
  return kind && DOING[kind];
}
