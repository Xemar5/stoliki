import type { ReactNode } from 'react';
import { EyeOff, ListOrdered, LockKeyhole } from 'lucide-react';
import { appliesTo, toggleSeat, type AccessKind, type Scope } from './access';
import type { Player } from './domain';
import { Collapsible, Toggle } from './ui';

const KINDS: Record<AccessKind, { title: string; icon: ReactNode; on: string; off: string; hint: string }> = {
  hide: {
    title: 'Hidden from', icon: <EyeOff size={12} />, on: 'Show to', off: 'Hide from',
    hint: 'Seats it’s hidden from don’t see it on the table (stacks are hidden whole). Everyone hides it from every seat, seats that join later included, except the seats you leave out. Like hidden hands this is visual privacy: every player’s browser still receives the whole table. Show hidden pieces from Actions → Visibility.',
  },
  lock: {
    title: 'Locked for', icon: <LockKeyhole size={12} />, on: 'Unlock for', off: 'Lock for',
    hint: 'Seats it’s locked for can’t move, turn, flip or draw it. Everyone locks it for every seat, seats that join later and scripts included, except the seats you leave out.',
  },
  orderLock: {
    title: 'Order locked for', icon: <ListOrdered size={12} />, on: 'Unlock order for', off: 'Lock order for',
    hint: 'Seats its order is locked for can’t bring it forward, send it back, raise it by picking it up, or move it in the Pieces panel or into or out of a group; it can still move on the table. Everyone covers every seat, seats that join later and scripts included, except the seats you leave out.',
  },
};

const names = (players: Player[], ids: string[]) => ids.map(id => players.find(player => player.id === id)?.name ?? 'a removed seat').join(', ');
/** What a setting covers, in words. */
export function scopeSummary(scope: Scope, players: Player[]) {
  if (scope.all) return scope.players.length ? `Everyone but ${names(players, scope.players)}, and seats that join later` : 'Everyone, and seats that join later';
  return scope.players.length ? `Only ${names(players, scope.players)}` : 'No one';
}

/**
 * Hiding, locks and order locks for pieces or groups, all alike, each in a collapsible block summarising who it covers:
 * an Everyone switch, and a chip for each seat that shows whether the setting covers it now. With Everyone off, the
 * chips pick the seats it covers; with it on, it covers every seat (seats that join later too) but those whose chips are
 * turned off. Turning Everyone on or off starts afresh.
 */
export function AccessControls({ name, kinds, scopes, players, seat, disabled: blocked, onChange }: {
  /** Names the blocks (pieces' and groups' open separately). */
  name: string;
  kinds: AccessKind[]; scopes: Record<AccessKind, Scope>; players: Player[]; seat?: string;
  /** Why the controls can't be used (viewers), or why each kind's can't (one only game master mode changes). */
  disabled?: string | false | ((kind: AccessKind) => string | false | undefined);
  onChange: (kind: AccessKind, scope: Scope) => void;
}) {
  return <div className="access-controls">{kinds.map(kind => {
    const { title, icon, on, off, hint } = KINDS[kind], scope = scopes[kind];
    const disabled = typeof blocked === 'function' ? blocked(kind) : blocked;
    return <Collapsible key={kind} name={`${name}-${kind}`} title={title} hint={hint} summary={scopeSummary(scope, players)}>
      <div className={`field access-row access-${kind}`} role="group" aria-label={title}>
      <div className="access-seats">
        <button type="button" role="switch" aria-checked={scope.all} className={`access-everyone${scope.all ? ' on' : ''}`} aria-disabled={!!disabled || undefined}
          title={disabled || (scope.all ? `Covers every seat, seats that join later too, but those left out. Turn off to cover no one.` : 'Cover every seat, seats that join later too')}
          onClick={() => { if (!disabled) onChange(kind, { all: !scope.all, players: [] }); }}>{icon}Everyone</button>
        {players.map(player => {
          const covered = appliesTo(scope, player.id);
          return <button key={player.id} type="button" className={`hidden-seat access-seat${covered ? ' hidden' : ''}`} aria-pressed={covered} aria-disabled={!!disabled || undefined}
            aria-label={`${covered ? on : off} ${player.name}`} title={disabled || `${covered ? on : off} ${player.name}`}
            onClick={() => { if (!disabled) onChange(kind, toggleSeat(scope, player.id)); }}>
            <span className="mini-avatar" style={{ background: player.color }}>{player.name[0]}</span>{player.name}{player.id === seat && ' (you)'}{covered && icon}
          </button>;
        })}
      </div>
      </div>
    </Collapsible>;
  })}</div>;
}

/** The table settings that let players lock, order lock and hide pieces and groups; switched off, only game master mode does. */
export function PlayerPermissions({ lock, orderLock, hide, onChange }: {
  lock: boolean; orderLock: boolean; hide: boolean; onChange: (kind: AccessKind, on: boolean) => void;
}) {
  return <>
    <Toggle label="Players can lock pieces" description="Otherwise only game master mode locks and unlocks pieces and groups" checked={lock} onChange={on => onChange('lock', on)} />
    <Toggle label="Players can lock order" description="Otherwise only game master mode locks and unlocks their order" checked={orderLock} onChange={on => onChange('orderLock', on)} />
    <Toggle label="Players can hide pieces" description="Otherwise only game master mode hides and shows pieces and groups" checked={hide} onChange={on => onChange('hide', on)} />
  </>;
}
