import type { Instance, Project } from './domain';

/**
 * Piece families. Any table piece can hold others (`Instance.parent`), and an empty piece (`Instance.empty`) is a piece
 * with nothing to show of its own: an invisible pivot its children move, turn, scale and flip with. Children follow
 * their parent (unless it says `follow: false`): when it moves, turns, scales or flips, they keep their places around it,
 * mirrored across it and turned over when it flips. A parent going into a hand or a stack takes its children along out
 * of sight (`carried`, placed relative to it), and brings them back around itself once it's on the table again. A
 * piece set to `combine` is one piece with everything in it (its parts): see the table, the Pieces panel and access.
 * Flipped, it turns all its parts over (those that don't flip on their own too), and draws them in reverse under it.
 */

/** Where a piece is: its pivot, turn, scale and side. Parts and carried pieces hold one relative to their parent. */
export type Pose = Pick<Instance, 'x' | 'y' | 'rotation' | 'scale' | 'flipped'>;

const RAD = Math.PI / 180;
const round = (value: number) => Math.round(value * 1e6) / 1e6;
const angle = (value: number) => { const turned = round(value % 360); return turned === 0 ? 0 : turned; };

/** A piece's place around a reference, from where both are now (offset unturned, at scale 1, unflipped). */
export function partOf(reference: Pose, piece: Pose): Pose {
  const f = reference.flipped ? -1 : 1, t = reference.rotation * RAD, s = reference.scale;
  const dx = (piece.x - reference.x) / s, dy = (piece.y - reference.y) / s;
  const x = dx * Math.cos(t) + dy * Math.sin(t), y = -dx * Math.sin(t) + dy * Math.cos(t);
  return { x: round(x * f), y: round(y), rotation: angle(f * (piece.rotation - reference.rotation)), scale: piece.scale / s, flipped: piece.flipped !== reference.flipped };
}

/** Where a part goes for its reference's place: flipping the reference mirrors the parts across it. */
export function placePart(reference: Pose, part: Pose): Pose {
  const f = reference.flipped ? -1 : 1, t = reference.rotation * RAD, s = reference.scale, x = part.x * f;
  return {
    x: round(reference.x + s * (x * Math.cos(t) - part.y * Math.sin(t))), y: round(reference.y + s * (x * Math.sin(t) + part.y * Math.cos(t))),
    rotation: angle(reference.rotation + f * part.rotation), scale: round(s * part.scale), flipped: reference.flipped !== part.flipped,
  };
}

/**
 * Where a piece is in another one's box as drawn: its offset from the other's pivot unturned and at its scale (not
 * mirrored: a flipped piece shows its back, it doesn't mirror), its turn and scale relative to it, and its own side.
 */
export function localPose(reference: Pose, piece: Pose): Pose {
  const t = reference.rotation * RAD, s = reference.scale;
  const dx = (piece.x - reference.x) / s, dy = (piece.y - reference.y) / s;
  return { x: dx * Math.cos(t) + dy * Math.sin(t), y: -dx * Math.sin(t) + dy * Math.cos(t), rotation: piece.rotation - reference.rotation, scale: piece.scale / s, flipped: piece.flipped };
}

const poseOf = (item: Pose): Pose =>({ x: item.x, y: item.y, rotation: item.rotation, scale: item.scale, flipped: item.flipped });
const samePose = (a: Pose, b: Pose) => a.x === b.x && a.y === b.y && a.rotation === b.rotation && a.scale === b.scale && a.flipped === b.flipped;

/** Pieces by id, and each piece's children (in table order), for one list of pieces. */
export type Family = { byId: Map<string, Instance>; children: Map<string, Instance[]> };

/** The family lookups of a list of pieces (fresh: commands change pieces in place). */
export function buildFamily(instances: readonly Instance[]): Family {
  const byId = new Map(instances.map(item => [item.id, item])), children = new Map<string, Instance[]>();
  for (const item of instances) if (item.parent && item.parent !== item.id && byId.has(item.parent)) {
    const list = children.get(item.parent);
    if (list) list.push(item); else children.set(item.parent, [item]);
  }
  return { byId, children };
}

// The app replaces (never changes) its pieces array when the table changes, so lookups are kept per array.
const families = new WeakMap<readonly Instance[], Family>();
/** The family lookups of a table's pieces, kept per array (never use it on a list a command is still changing). */
export function familyOf(instances: readonly Instance[]): Family {
  let family = families.get(instances);
  if (!family) families.set(instances, family = buildFamily(instances));
  return family;
}

/** The pieces holding a piece, innermost first (a broken loop stops the chain). */
export function ancestorsOf(family: Family, item: Pick<Instance, 'id' | 'parent'>): Instance[] {
  const chain: Instance[] = [], seen = new Set([item.id]);
  for (let at = item.parent ? family.byId.get(item.parent) : undefined; at && !seen.has(at.id); at = at.parent ? family.byId.get(at.parent) : undefined) {
    seen.add(at.id); chain.push(at);
  }
  return chain;
}

/** Everything a piece holds (its children, theirs, and so on), parents before their children. */
export function descendantsOf(family: Family, id: string): Instance[] {
  const found: Instance[] = [], seen = new Set([id]);
  const visit = (key: string) => {
    for (const child of family.children.get(key) ?? []) if (!seen.has(child.id)) { seen.add(child.id); found.push(child); visit(child.id); }
  };
  visit(id);
  return found;
}

/** Whether `ancestor` holds `item`, directly or further up. */
export const isInside = (family: Family, item: Pick<Instance, 'id' | 'parent'>, ancestor: string) => ancestorsOf(family, item).some(at => at.id === ancestor);

/**
 * Whether a piece goes along when one of these pieces holding it moves, turns or flips (see followParents): what
 * holds it follows on up to that one (a piece set not to be followed keeps what it holds where it is).
 */
export function followsOneOf(family: Family, item: Pick<Instance, 'id' | 'parent'>, holders: ReadonlySet<string>) {
  for (const at of ancestorsOf(family, item)) {
    if (at.follow === false) return false;
    if (holders.has(at.id)) return true;
  }
  return false;
}

/**
 * The combined piece a piece is a part of: its outermost ancestor set to combine (or itself, set to combine with no
 * such ancestor). Clicking a part selects it, and its settings stand for all of them.
 */
export function combinedRootOf(family: Family, item: Instance): Instance | undefined {
  let root = item.combine ? item : undefined;
  for (const at of ancestorsOf(family, item)) if (at.combine) root = at;
  return root;
}

/**
 * Empty pieces whose children all moved the same way move with them (when the empty piece didn't move itself), so
 * dragging everything in an empty piece keeps its pivot with them. Deepest first, so empty pieces in empty pieces go too.
 */
export function emptiesFollowChildren(before: Project, p: Project) {
  const old = new Map(before.instances.map(item => [item.id, item]));
  const family = buildFamily(p.instances);
  const depth = (item: Instance) => ancestorsOf(family, item).length;
  const empties = p.instances.filter(item => item.empty && !item.holder && family.children.has(item.id)).sort((a, b) => depth(b) - depth(a));
  for (const empty of empties) {
    const was = old.get(empty.id);
    if (!was || was.holder || !samePose(was, empty)) continue;
    const children = family.children.get(empty.id)!.filter(child => !child.holder);
    let shift: { x: number; y: number } | undefined;
    const same = children.length > 0 && children.every(child => {
      const before = old.get(child.id);
      if (!before || before.holder || before.parent !== child.parent || before.rotation !== child.rotation || before.scale !== child.scale || before.flipped !== child.flipped) return false;
      const dx = child.x - before.x, dy = child.y - before.y;
      if (!shift) shift = { x: dx, y: dy };
      return Math.abs(dx - shift.x) < 1e-6 && Math.abs(dy - shift.y) < 1e-6;
    });
    if (same && shift && (shift.x || shift.y)) { empty.x = round(empty.x + shift.x); empty.y = round(empty.y + shift.y); }
  }
}

type Rules = { flippable: (item: Instance) => boolean; clampScale: (scale: number) => number };

/**
 * Puts a piece where a pose says: a piece that doesn't flip keeps its side (unless it's a part of a combined piece,
 * which turns over with it as one piece), and its scale stays in range.
 */
function place(item: Instance, pose: Pose, rules: Rules, part = false) {
  item.x = pose.x; item.y = pose.y; item.rotation = pose.rotation; item.scale = rules.clampScale(pose.scale);
  if (part || rules.flippable(item)) item.flipped = pose.flipped;
}

/**
 * Children follow their parents after a command (`before` is the project it started from; `p` is changed in place): a
 * table piece the command didn't move or move to another parent keeps its place around a parent that moved, turned,
 * scaled or flipped (whether the command or its own parent moved it), unless that parent says `follow: false`.
 */
export function followParents(before: Project, p: Project, rules: Rules) {
  const old = new Map(before.instances.map(item => [item.id, item]));
  const family = buildFamily(p.instances);
  const moved = new Map<string, { from: Pose; to: Pose }>();
  const visit = (item: Instance, seen: Set<string>) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    const was = old.get(item.id), parent = item.parent ? family.byId.get(item.parent) : undefined;
    const change = parent && parent.follow !== false ? moved.get(parent.id) : undefined;
    if (was && !was.holder && !item.holder && change && was.parent === item.parent && samePose(was, item)) {
      place(item, placePart(change.to, partOf(change.from, was)), rules, ancestorsOf(family, item).some(at => at.combine));
    }
    if (was && !was.holder && !item.holder && !samePose(was, item)) moved.set(item.id, { from: poseOf(was), to: poseOf(item) });
    for (const child of family.children.get(item.id) ?? []) visit(child, seen);
  };
  const seen = new Set<string>();
  for (const item of p.instances) if (!item.parent || !family.byId.has(item.parent)) visit(item, seen);
  // Pieces in a loop of parents (never valid, but kept safe) are visited from wherever the loop is entered.
  for (const item of p.instances) visit(item, seen);
}

/**
 * Parents in a hand or a stack carry their table descendants along, out of sight, and bring them back around themselves
 * once they're on the table again (`before` is the project the command started from; `p` is changed in place). A parent
 * that says `follow: false` leaves its children behind instead, with its own parent as theirs.
 */
export function carryChildren(before: Project, p: Project, rules: Rules) {
  // Back on the table: what it carried lands around it, on top of it.
  if (p.instances.some(item => item.carried)) {
    const next: Instance[] = [];
    for (const item of p.instances) {
      next.push(item);
      if (!item.carried) continue;
      if (item.holder || item.stack) continue;
      for (const part of item.carried) {
        const landed: Instance = { ...part, holder: null, stack: null };
        place(landed, placePart(item, part), rules, !!item.combine);
        next.push(landed);
      }
      delete item.carried;
    }
    p.instances = next;
  }
  const old = new Map(before.instances.map(item => [item.id, item]));
  let family = buildFamily(p.instances);
  const leaving = new Set<string>();
  for (const item of p.instances) {
    if ((!item.holder && !item.stack) || !family.children.has(item.id) || leaving.has(item.id)) continue;
    const riders = descendantsOf(family, item.id).filter(child => !child.holder && !leaving.has(child.id));
    if (!riders.length) continue;
    if (item.follow === false) {
      for (const child of family.children.get(item.id)!) if (!child.holder) { if (item.parent) child.parent = item.parent; else delete child.parent; }
      family = buildFamily(p.instances);
      continue;
    }
    // Their places around it where it was on the table (a stacked piece is still on it).
    const was = old.get(item.id), frame = !item.holder ? item : was && !was.holder ? was : item;
    item.carried = [...item.carried ?? [], ...riders.map(rider => ({ ...rider, ...partOf(frame, rider) }))];
    riders.forEach(rider => leaving.add(rider.id));
  }
  if (leaving.size) p.instances = p.instances.filter(item => !leaving.has(item.id));
}

/**
 * Keeps parents consistent after a command: a parent must be another piece of the table (held pieces keep theirs for
 * when they're played back), loops are broken, and a stack shares its bottom piece's parent.
 */
export function normalizeParents(p: Project) {
  const byId = new Map(p.instances.map(item => [item.id, item]));
  for (const item of p.instances) {
    if (item.parent && (item.parent === item.id || !byId.has(item.parent))) delete item.parent;
  }
  // Break loops at the piece that closes them.
  for (const item of p.instances) {
    const seen = new Set([item.id]);
    for (let at = item.parent ? byId.get(item.parent) : undefined; at; at = at.parent ? byId.get(at.parent) : undefined) {
      if (seen.has(at.id)) { delete at.parent; break; }
      seen.add(at.id);
    }
  }
  const bottoms = new Map<string, Instance>();
  for (const item of p.instances) if (item.stack && !item.holder && (!bottoms.has(item.stack) || item.order < bottoms.get(item.stack)!.order)) bottoms.set(item.stack, item);
  for (const item of p.instances) if (item.stack && !item.holder) {
    const parent = bottoms.get(item.stack)!.parent;
    if (parent && parent !== item.id) item.parent = parent; else delete item.parent;
  }
}

/**
 * Table order in which every parent sits right under what it holds, the way the Pieces panel lists them: each family
 * (and each loose stack or piece) takes the place of its topmost piece, and so does each child's family inside its
 * parent's. Boards and held pieces keep their places first; they don't take part in table order.
 */
export function gatherFamilies(p: Pick<Project, 'instances'>, isBoard: (item: Instance) => boolean): Instance[] {
  if (!p.instances.some(item => item.parent)) return p.instances;
  const position = new Map(p.instances.map((item, index) => [item, index]));
  const rest: Instance[] = [], units = new Map<string, Instance[]>(), unitOf = new Map<string, string>();
  for (const item of p.instances) {
    if (item.holder || isBoard(item)) { rest.push(item); continue; }
    const key = item.stack ?? item.id;
    units.set(key, [...units.get(key) ?? [], item]);
    unitOf.set(item.id, key);
  }
  const children = new Map<string | null, string[]>();
  for (const [key, members] of units) {
    const parent = members[0].parent ? unitOf.get(members[0].parent) ?? null : null;
    const at = parent === key ? null : parent;
    children.set(at, [...children.get(at) ?? [], key]);
  }
  type Block = { top: number; items: Instance[] };
  const block = (key: string, seen: Set<string>): Block => {
    seen.add(key);
    const inner = (children.get(key) ?? []).filter(child => !seen.has(child)).map(child => block(child, seen)).sort((a, b) => a.top - b.top);
    const own = units.get(key)!;
    return { top: Math.max(...own.map(item => position.get(item)!), ...inner.map(entry => entry.top)), items: [...own, ...inner.flatMap(entry => entry.items)] };
  };
  const seen = new Set<string>();
  const roots = (children.get(null) ?? []).map(key => block(key, seen));
  // Units in a loop of parents (never valid) keep their places at the end.
  for (const key of units.keys()) if (!seen.has(key)) roots.push(block(key, seen));
  const ordered = [...rest, ...roots.sort((a, b) => a.top - b.top).flatMap(entry => entry.items)];
  return ordered.every((item, index) => item === p.instances[index]) ? p.instances : ordered;
}
