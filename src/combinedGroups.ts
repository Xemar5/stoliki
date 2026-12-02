import type { Command, Instance, PieceGroup, Project } from './domain';

/**
 * Combined groups. A Pieces-panel group can be combined into one object: its pieces keep their places around one of
 * them, the reference (by default the topmost), whose settings (position, turn, scale, flip, hand, stack) are the
 * object's. Moving, turning, scaling or flipping any of them moves all of them (the others follow whichever moved);
 * putting it in a hand or a stack takes the reference there and the other pieces, its parts, ride along out of sight
 * (`stowed` on the group) until it is back on the table. See `syncCombined`, which runs after every command.
 */

/** A part's place in its reference's frame: offset (unturned, at scale 1, unflipped), turn, scale ratio and flip. */
export type CombinedPart = { id: string; x: number; y: number; rotation: number; scale: number; flipped: boolean };
type Pose = Pick<Instance, 'x' | 'y' | 'rotation' | 'scale' | 'flipped'>;

const RAD = Math.PI / 180;
const round = (value: number) => Math.round(value * 1e6) / 1e6;
const angle = (value: number) => { const turned = round(value % 360); return turned === 0 ? 0 : turned; };

/** A part's place around its reference, from where both are now. */
export function partOf(reference: Pose, piece: Pose & { id: string }): CombinedPart {
  const f = reference.flipped ? -1 : 1, t = reference.rotation * RAD, s = reference.scale;
  const dx = (piece.x - reference.x) / s, dy = (piece.y - reference.y) / s;
  const x = dx * Math.cos(t) + dy * Math.sin(t), y = -dx * Math.sin(t) + dy * Math.cos(t);
  return { id: piece.id, x: round(x * f), y: round(y), rotation: angle(f * (piece.rotation - reference.rotation)), scale: piece.scale / s, flipped: piece.flipped !== reference.flipped };
}

/** Where a part goes for its reference's place: flipping the reference mirrors the parts across it. */
export function placePart(reference: Pose, part: CombinedPart): Pose {
  const f = reference.flipped ? -1 : 1, t = reference.rotation * RAD, s = reference.scale, x = part.x * f;
  return {
    x: round(reference.x + s * (x * Math.cos(t) - part.y * Math.sin(t))), y: round(reference.y + s * (x * Math.sin(t) + part.y * Math.cos(t))),
    rotation: angle(reference.rotation + f * part.rotation), scale: round(s * part.scale), flipped: reference.flipped !== part.flipped,
  };
}

/** Where the reference goes so that a part sits where it is now (with the reference `flipped` or not). */
export function referenceFor(piece: Pose, part: CombinedPart, flipped: boolean): Pose {
  const f = flipped ? -1 : 1, rotation = angle(piece.rotation - f * part.rotation), s = piece.scale / part.scale, t = rotation * RAD, x = part.x * f;
  return { x: round(piece.x - s * (x * Math.cos(t) - part.y * Math.sin(t))), y: round(piece.y - s * (x * Math.sin(t) + part.y * Math.cos(t))), rotation, scale: round(s), flipped };
}

const inside = (groups: PieceGroup[], group: PieceGroup, item: Instance) => {
  for (let at: string | null | undefined = item.group, seen = 0; at && seen < 100; seen++) {
    if (at === group.id) return true;
    at = groups.find(other => other.id === at)?.parent;
  }
  return false;
};

/** A combined group's pieces on the table (its subgroups' included), reference first. */
export function combinedMembers(p: Project, group: PieceGroup): Instance[] {
  const groups = p.groups ?? [];
  const members = p.instances.filter(item => !item.holder && inside(groups, group, item));
  const reference = members.find(item => item.id === group.combined?.reference);
  return reference ? [reference, ...members.filter(item => item !== reference)] : members;
}

/** The topmost of a group's table pieces (the last in table order): the reference a combined group gets by default. */
export function defaultReference(p: Project, group: PieceGroup): Instance | undefined {
  const groups = p.groups ?? [];
  return p.instances.filter(item => !item.holder && inside(groups, group, item)).at(-1);
}

/** Selected pieces with the whole of each combined object any of them is in, so they're always picked together. */
export function withCombined(p: Project, ids: string[]): string[] {
  const combined = (p.groups ?? []).filter(group => group.combined);
  if (!combined.length || !ids.length) return ids;
  const chosen = new Set(ids), extra: string[] = [];
  for (const group of combined) {
    const members = combinedMembers(p, group);
    if (members.some(item => chosen.has(item.id))) for (const item of members) if (!chosen.has(item.id)) { chosen.add(item.id); extra.push(item.id); }
  }
  return extra.length ? [...ids, ...extra] : ids;
}

const ROUTED = new Set<Command['type']>(['stack', 'dropStack', 'drawSelection', 'transferToHand']);
/**
 * Hands, stacks and drawing take a combined object as its reference: those commands' parts become their references
 * (once each), so the reference goes and the parts ride along. Other commands are unchanged.
 */
export function routeCombined(p: Project, command: Command): Command {
  if (!ROUTED.has(command.type) || !p.groups?.some(group => group.combined)) return command;
  const references = new Map<string, string>();
  for (const group of p.groups) if (group.combined) for (const part of group.combined.parts) references.set(part.id, group.combined.reference);
  const route = (ids: string[]) => [...new Set(ids.map(key => references.get(key) ?? key))];
  if (command.type === 'dropStack') return { ...command, ids: route(command.ids), targetId: references.get(command.targetId) ?? command.targetId };
  if (command.type === 'stack' || command.type === 'drawSelection' || command.type === 'transferToHand') return { ...command, ids: route(command.ids) };
  return command;
}

const MOVED = ['x', 'y', 'rotation', 'scale', 'flipped'] as const;
/**
 * Keeps every combined group together after a command (`before` is the project it started from; `p` is changed in
 * place). The parts follow the reference when it moved, turned, scaled or flipped; otherwise the first part that did
 * takes the reference (and the others) along. A reference in a hand or a stack stows its parts on the group, and
 * brings them back around it once it is on the table again. Pieces moved into the group join it where they are;
 * pieces moved out leave it. A group whose reference is gone, or was moved out of it, is no longer combined.
 */
export function syncCombined(before: Project, p: Project, flippable: (item: Instance) => boolean) {
  const combinedGroups = (p.groups ?? []).filter(group => group.combined);
  if (!combinedGroups.length) return;
  const old = new Map(before.instances.map(item => [item.id, item]));
  const groups = p.groups!;
  for (const group of combinedGroups) {
    const combined = group.combined!;
    const reference = p.instances.find(item => item.id === combined.reference);
    // Gone, with whatever rode along.
    if (!reference) { delete group.combined; continue; }
    const known = new Map(combined.parts.map(part => [part.id, part]));
    if (reference.holder || reference.stack) {
      const riding = p.instances.filter(item => item !== reference && !item.holder && known.has(item.id) && inside(groups, group, item));
      if (riding.length) {
        combined.stowed = [...combined.stowed ?? [], ...riding.map(({ group: _, ...item }) => item)];
        p.instances = p.instances.filter(item => !riding.includes(item));
      }
      continue;
    }
    const was = old.get(reference.id);
    const returning = !!combined.stowed?.length || !!was?.holder || !!was?.stack;
    if (!inside(groups, group, reference)) {
      if (!returning) { delete group.combined; delete combined.stowed; continue; }
      reference.group = group.id;
    }
    if (combined.stowed?.length) {
      p.instances.push(...combined.stowed.map(item => ({ ...item, group: group.id, holder: null, stack: null })));
      delete combined.stowed;
    }
    const members = combinedMembers(p, group).slice(1);
    const moved = (item: Instance) => { const previous = old.get(item.id); return !previous || MOVED.some(key => previous[key] !== item[key]); };
    if (was && !returning && !moved(reference)) {
      const driver = members.find(item => known.has(item.id) && moved(item));
      if (driver) {
        const turnedOver = flippable(driver) && flippable(reference) && old.get(driver.id)?.flipped !== driver.flipped;
        Object.assign(reference, referenceFor(driver, known.get(driver.id)!, turnedOver ? !reference.flipped : reference.flipped));
      }
    }
    combined.parts = members.map(item => known.get(item.id) ?? partOf(reference, item));
    for (const [index, item] of members.entries()) {
      const pose = placePart(reference, combined.parts[index]);
      for (const key of ['x', 'y', 'rotation', 'scale'] as const) if (Math.abs(item[key] - pose[key]) > 1e-6) item[key] = pose[key];
      if (flippable(item) && item.flipped !== pose.flipped) item.flipped = pose.flipped;
    }
  }
}
