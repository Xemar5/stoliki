import { groupChain, scopeActive, scopeOf, type AccessKind, type Scope } from './access';
import type { Command, Instance, Project } from './domain';

/** The words for each setting: switching it on or off, its state, who it covers ("for" or "from") and how to undo the holder's. */
const WORDS: Record<AccessKind, { on: string; off: string; state: string; prep: 'for' | 'from'; fix: (plural: boolean) => string }> = {
  lock: { on: 'Locked', off: 'Unlocked', state: 'locked', prep: 'for', fix: plural => `Unlock ${plural ? 'those pieces' : 'that piece'} to free` },
  orderLock: { on: 'Locked the order of', off: 'Unlocked the order of', state: 'order locked', prep: 'for', fix: plural => `Unlock the order of ${plural ? 'those pieces' : 'that piece'} to reorder` },
  hide: { on: 'Hid', off: 'Unhid', state: 'hidden', prep: 'from', fix: plural => `Unhide ${plural ? 'those pieces' : 'that piece'} to show` },
};

/** The setting a command changes on pieces, and who it now covers. */
function accessChange(command: Command): { kind: AccessKind; scope: Scope; ids: string[] } | undefined {
  if (command.type === 'hide') return { kind: 'hide', scope: { all: command.hidden, players: command.players }, ids: command.ids };
  if (command.type === 'hideFrom') return { kind: 'hide', scope: { all: false, players: command.players }, ids: command.ids };
  if (command.type === 'move' && 'locked' in command.patch) return { kind: 'lock', scope: { all: !!command.patch.locked, players: command.patch.lockPlayers ?? [] }, ids: command.ids };
  if (command.type === 'move' && 'orderLocked' in command.patch) return { kind: 'orderLock', scope: { all: !!command.patch.orderLocked, players: command.patch.orderLockPlayers ?? [] }, ids: command.ids };
  return undefined;
}

const list = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];

/**
 * What to tell the player who changed a piece's hiding, lock or order lock while a piece holding it has that setting
 * too: theirs changed, but the holder's still covers it (switching theirs off doesn't free it). Nothing when no piece
 * holding them has the setting.
 */
export function groupHoldNotice(p: Project, command: Command): string | undefined {
  const change = accessChange(command);
  if (!change) return undefined;
  const { kind, scope } = change, words = WORDS[kind];
  // The pieces whose settings count for what a piece holds: a combined piece's parts go by the combined piece.
  const holderOf = (start: string | null | undefined) => {
    const chain = groupChain(p.instances, start), root = chain.reduce((at, holder, index) => holder.combine ? index : at, -1);
    return chain.slice(Math.max(0, root)).find(holder => scopeActive(scopeOf(holder, kind)));
  };
  // One unit per stack (its pieces share their parent), each with the piece that holds it.
  const pieces = p.instances.filter(item => change.ids.includes(item.id) && !item.holder);
  const units = [...new Map(pieces.map(item => [item.stack ?? item.id, item])).values()];
  const targets: { container: string | null; holder?: Instance }[] = units.map(item => ({ container: item.parent ?? null, holder: holderOf(item.parent) }));
  const held = targets.filter(target => target.holder);
  if (!held.length) return undefined;

  const total = targets.length, one = total === 1;
  const nameOf = (item: Instance) => item.empty ? `“${item.empty.name}”` : p.components.find(component => component.id === item.componentId)?.name ?? 'the piece';
  const subject = one ? units[0].stack ? `the ${nameOf(units[0])} stack` : nameOf(units[0]) : `${total} pieces`;
  const holders = [...new Set(held.map(target => target.holder!))], holder = holders.length === 1 ? holders[0] : undefined;
  const whole = held.length === total, pronoun = one ? 'it' : 'them';
  const object = whole ? pronoun : `${held.length} of them`;
  // Who holds them: their own parent, a piece further out, or several pieces.
  const direct = whole && !!holder && held.every(target => target.container === holder.id);
  const holderText = !holder ? `the pieces holding ${pronoun}`
    : direct ? `${one ? 'its' : 'their'} parent ${nameOf(holder)}`
    : whole ? `${nameOf(holder)} around ${pronoun}` : nameOf(holder);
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
