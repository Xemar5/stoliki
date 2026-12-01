import { groupChain, scopeActive, scopeOf, type AccessKind, type Scope } from './access';
import type { Command, PieceGroup, Project } from './domain';

/** The words for each setting: switching it on or off, its state, who it covers ("for" or "from") and how to undo the group's. */
const WORDS: Record<AccessKind, { on: string; off: string; state: string; prep: 'for' | 'from'; fix: (plural: boolean) => string }> = {
  lock: { on: 'Locked', off: 'Unlocked', state: 'locked', prep: 'for', fix: plural => `Unlock the group${plural ? 's' : ''} to free` },
  orderLock: { on: 'Locked the order of', off: 'Unlocked the order of', state: 'order locked', prep: 'for', fix: plural => `Unlock the ${plural ? 'groups’' : 'group’s'} order to reorder` },
  hide: { on: 'Hid', off: 'Unhid', state: 'hidden', prep: 'from', fix: plural => `Unhide the group${plural ? 's' : ''} to show` },
};

/** The setting a command changes on pieces or groups, and who it now covers. */
function accessChange(command: Command): { kind: AccessKind; scope: Scope; ids: string[]; groups: string[] } | undefined {
  if (command.type === 'hide') return { kind: 'hide', scope: { all: command.hidden, players: command.players }, ids: command.ids, groups: [] };
  if (command.type === 'hideFrom') return { kind: 'hide', scope: { all: false, players: command.players }, ids: command.ids, groups: [] };
  if (command.type === 'move' && 'locked' in command.patch) return { kind: 'lock', scope: { all: !!command.patch.locked, players: command.patch.lockPlayers ?? [] }, ids: command.ids, groups: [] };
  if (command.type === 'move' && 'orderLocked' in command.patch) return { kind: 'orderLock', scope: { all: !!command.patch.orderLocked, players: command.patch.orderLockPlayers ?? [] }, ids: command.ids, groups: [] };
  if (command.type === 'lockGroups') return { kind: command.hide ? 'hide' : command.order ? 'orderLock' : 'lock', scope: { all: command.locked, players: command.players ?? [] }, ids: [], groups: command.ids };
  return undefined;
}

const list = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];

/**
 * What to tell the player who changed a piece's or a group's hiding, lock or order lock while a group around it has that
 * setting too: theirs changed, but the group's still covers it (switching theirs off doesn't free it). Nothing when no
 * group around the pieces or groups has the setting.
 */
export function groupHoldNotice(p: Project, command: Command): string | undefined {
  const change = accessChange(command);
  if (!change) return undefined;
  const { kind, scope } = change, words = WORDS[kind], all = p.groups ?? [];
  const holderOf = (start: string | null | undefined) => groupChain(all, start).find(group => scopeActive(scopeOf(group, kind)));
  // One unit per stack (its pieces share their group), and each group asked about; each with the group that holds it.
  const pieces = p.instances.filter(item => change.ids.includes(item.id));
  const units = [...new Map(pieces.map(item => [item.stack ?? item.id, item])).values()];
  const groups = all.filter(group => change.groups.includes(group.id));
  const targets: { container: string | null; holder?: PieceGroup }[] = groups.length
    ? groups.map(group => ({ container: group.parent, holder: holderOf(group.parent) }))
    : units.map(item => ({ container: item.group ?? null, holder: holderOf(item.group) }));
  const held = targets.filter(target => target.holder);
  if (!held.length) return undefined;

  const total = targets.length, one = total === 1;
  const nameOf = (componentId: string) => p.components.find(component => component.id === componentId)?.name ?? 'the piece';
  const subject = groups.length ? one ? `the group “${groups[0].name}”` : `${total} groups`
    : one ? units[0].stack ? `the ${nameOf(units[0].componentId)} stack` : nameOf(units[0].componentId) : `${total} pieces`;
  const holders = [...new Set(held.map(target => target.holder!))], holder = holders.length === 1 ? holders[0] : undefined;
  const whole = held.length === total, pronoun = one ? 'it' : 'them';
  const object = whole ? pronoun : `${held.length} of them`;
  // Who holds them: their own group (or parent group), a group further out, or several groups.
  const direct = whole && !!holder && held.every(target => target.container === holder.id);
  const holderText = !holder ? `the groups around ${pronoun}`
    : direct ? `${one ? 'its' : 'their'} ${groups.length ? 'parent group' : 'group'} “${holder.name}”`
    : whole ? `the group “${holder.name}” around ${pronoun}` : `the group “${holder.name}”`;
  const s = holder ? 's' : '';
  const verb = kind === 'lock' ? `lock${s} ${object}` : kind === 'hide' ? `hide${s} ${object}`
    : object === 'it' ? `lock${s} its order` : object === 'them' ? `lock${s} their order` : `lock${s} the order of ${object}`;
  let who = '';
  if (holder) {
    const group = scopeOf(holder, kind), names = group.players.map(id => p.players.find(player => player.id === id)?.name ?? 'a removed seat');
    who = ` ${words.prep} ${group.all ? names.length ? `everyone but ${list(names)}` : 'everyone' : list(names)}`;
  }
  const off = !scopeActive(scope), everyone = scope.all && !scope.players.length;
  const sentence = `${holderText} ${off || !everyone ? 'still' : 'already'} ${verb}${who}.`;
  if (off) return `${words.off} ${subject}, but ${sentence} ${words.fix(!holder)} ${whole ? pronoun : 'them'}.`;
  const action = everyone ? `${words.on} ${subject}` : `Changed who ${subject} is ${words.state} ${words.prep}`;
  return `${action}. ${sentence[0].toUpperCase()}${sentence.slice(1)}`;
}
