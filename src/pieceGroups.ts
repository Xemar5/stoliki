import { uid, type Command, type Instance, type Project } from './domain';
import { ancestorsOf, combinedRootOf, familyOf } from './pieceFamilies';

export type PieceTreeRow =
  | { kind: 'piece'; key: string; item: Instance; depth: number; ids: string[]; count: number; expanded: boolean; member?: boolean;
    /** How many pieces it holds, listed under it when it's expanded (stacks list their members instead). */
    children: number;
    /** A combined piece ('root') or one of its parts ('part'). */
    combined?: 'root' | 'part';
    /** In a seat's hand, not on the table: listed (under its parent) only when the tree asks for held pieces. */
    held?: boolean }
  /** The table's grids, at the top level: the rows below it are drawn under them. `count` is how many grids. */
  | { kind: 'grids'; key: 'grids'; depth: 0; ids: string[]; count: number; expanded: false };

/**
 * A table piece's place in the drawing order, which the Pieces panel lists rows by: pieces in table order with boards
 * under them, and the pieces moved under the table's grids (`underGrids`) the same way below the grids (at 0).
 */
export function pieceDepth(index: number, count: number, board: boolean, under = false) {
  return under ? board ? -count - 2 : index - count - 1 : board ? 0 : index + 2;
}
/**
 * The z-index the table gives a piece: the layer of its `pieceDepth` only. Within a layer the pieces stack in the order
 * they're rendered in, which is the table's order, so raising a piece (or moving one in the order) restyles only it, not
 * every piece above its old place.
 */
export const pieceLayer = (board: boolean, under = false) => under ? board ? -3 : -2 : board ? 0 : 2;
/** Where the Table grids row sits in that order: between the pieces under the grids and the others. */
export const GRIDS_DEPTH = -1;

/** Table pieces that represent a stack or a single piece (the visible top of each stack). */
function topPieces(p: Project) {
  const stacks = new Map<string, Instance[]>();
  for (const item of p.instances) if (item.stack && !item.holder) {
    const members = stacks.get(item.stack);
    if (members) members.push(item); else stacks.set(item.stack, [item]);
  }
  for (const members of stacks.values()) members.sort((a, b) => a.order - b.order);
  const tops = p.instances.filter(item => !item.holder && (!item.stack || (item.stackReversed ? stacks.get(item.stack)![0] : stacks.get(item.stack)!.at(-1)) === item));
  return { tops, stacks };
}

/**
 * The Pieces panel tree: table pieces, topmost first at every level, each listing the pieces it holds (its children)
 * under it. A row sorts by the topmost piece of its family; expanded stacks list their members from the top down.
 * Pieces holding others are expanded unless `collapsed` has them. With `grids` (how many the table has), a Table grids
 * row sits at the top level between the pieces drawn over the grids and those under them. With `held` (game master
 * mode), the pieces in hands are listed too, under the pieces they keep as parents while held.
 */
export function pieceTree(p: Project, collapsed: ReadonlySet<string>, expandedStacks: ReadonlySet<string>, grids?: number, held = false): PieceTreeRow[] {
  const { tops, stacks } = topPieces(p);
  const family = familyOf(p.instances);
  const listed = held ? [...tops, ...p.instances.filter(item => item.holder)] : tops;
  // Only pieces listed on their own (not in a stack) list what they hold.
  const holders = new Set(listed.filter(item => !item.stack).map(item => item.id));
  const kinds = new Map(p.components.map(component => [component.id, component.kind]));
  const index = new Map(p.instances.map((item, position) => [item.id, position]));
  const rank = (item: Instance) => pieceDepth(index.get(item.id)!, p.instances.length, kinds.get(item.componentId) === 'board', item.underGrids);
  const children = new Map<string | null, Instance[]>();
  for (const item of listed) {
    const parent = item.parent && item.parent !== item.id && holders.has(item.parent) ? item.parent : null;
    const list = children.get(parent);
    if (list) list.push(item); else children.set(parent, [item]);
  }
  // A family sorts by its topmost piece.
  const ranks = new Map<string, number>();
  const blockRank = (item: Instance, seen = new Set<string>()): number => {
    const known = ranks.get(item.id);
    if (known !== undefined) return known;
    if (seen.has(item.id)) return rank(item);
    seen.add(item.id);
    const value = Math.max(rank(item), ...(children.get(item.id) ?? []).map(child => blockRank(child, seen)));
    ranks.set(item.id, value);
    return value;
  };
  const rows: PieceTreeRow[] = [];
  const visit = (parent: string | null, depth: number, path: Set<string>) => {
    const entries = [
      ...(children.get(parent) ?? []).map(item => ({ rank: blockRank(item), item })),
      ...grids !== undefined && parent === null ? [{ rank: GRIDS_DEPTH, item: undefined }] : [],
    ].sort((a, b) => b.rank - a.rank);
    for (const { item } of entries) {
      if (!item) { rows.push({ kind: 'grids', key: 'grids', depth: 0, ids: [], count: grids ?? 0, expanded: false }); continue; }
      if (path.has(item.id)) continue;
      const members = item.stack ? stacks.get(item.stack)! : [item], kids = item.stack ? [] : children.get(item.id) ?? [];
      const key = item.stack ?? item.id;
      const expanded = members.length > 1 ? expandedStacks.has(key) : kids.length > 0 && !collapsed.has(item.id);
      const root = combinedRootOf(family, item), combined = root ? root === item ? 'root' as const : 'part' as const : undefined;
      rows.push({ kind: 'piece', key, item, depth, ids: members.map(member => member.id), count: members.length, expanded, children: kids.length,
        ...combined ? { combined } : {}, ...item.holder ? { held: true } : {} });
      if (expanded && members.length > 1) for (const member of [...(item.stackReversed ? members : [...members].reverse())]) {
        rows.push({ kind: 'piece', key: member.id, item: member, depth: depth + 1, ids: [member.id], count: 1, expanded: false, children: 0, member: true, ...combined ? { combined } : {} });
      } else if (expanded) visit(item.id, depth + 1, new Set([...path, item.id]));
    }
  };
  visit(null, 0, new Set());
  return rows;
}

/** The selected table pieces (with their whole stacks) that aren't inside other selected pieces: what moves as one. */
export function selectionRoots(p: Project, selected: readonly string[]): Instance[] {
  const chosen = new Set(selected), family = familyOf(p.instances);
  const stacks = new Set(p.instances.filter(item => chosen.has(item.id) && item.stack && !item.holder).map(item => item.stack));
  const pieces = p.instances.filter(item => !item.holder && (chosen.has(item.id) || (!!item.stack && stacks.has(item.stack))));
  const ids = new Set(pieces.map(item => item.id));
  return pieces.filter(item => !ancestorsOf(family, item).some(at => ids.has(at.id)));
}

/**
 * What wrapping the selection in an empty piece takes: the selected table pieces (with their whole stacks, without
 * those inside other selected pieces), and the innermost piece that holds all of them, which the empty piece goes in.
 */
export function wrapSelection(p: Project, selected: readonly string[]): { ids: string[]; parent: string | null } | undefined {
  const roots = selectionRoots(p, selected), family = familyOf(p.instances);
  if (!roots.length) return undefined;
  const chains = roots.map(item => ancestorsOf(family, item).map(at => at.id));
  return { ids: roots.map(item => item.id), parent: chains[0].find(id => chains.every(chain => chain.includes(id))) ?? null };
}

export function nextEmptyName(p: Project) {
  const used = p.instances.map(item => item.empty && /^Empty (\d+)$/.exec(item.empty.name)?.[1]).filter(Boolean).map(Number);
  return `Empty ${Math.max(0, ...used) + 1}`;
}

/**
 * The createEmpty command wrapping the selection (see wrapSelection), or without one an empty piece holding nothing at
 * `at`; undefined when there's neither.
 */
export function createEmptyCommand(p: Project, selected: readonly string[], at?: { x: number; y: number }, name = nextEmptyName(p)): Extract<Command, { type: 'createEmpty' }> | undefined {
  const plan = wrapSelection(p, selected);
  if (!plan && !at) return undefined;
  return { type: 'createEmpty', id: uid('empty'), name, parent: plan?.parent ?? null, ids: plan?.ids ?? [], ...!plan && at ? { x: Math.round(at.x), y: Math.round(at.y) } : {} };
}

/**
 * Moves a row of the Pieces panel past the previous (direction -1, towards the front) or next row at its own level, as
 * an arrangePieces command (or, past the Table grids row, a gridLayer one): `ids` are the pieces that move with it.
 * Undefined when there is no such row.
 */
export function nudgeCommand(rows: PieceTreeRow[], row: PieceTreeRow, ids: string[], direction: -1 | 1): Extract<Command, { type: 'arrangePieces' | 'gridLayer' }> | undefined {
  let neighbour: PieceTreeRow | undefined;
  for (let at = rows.indexOf(row) + direction; at >= 0 && at < rows.length; at += direction) {
    const candidate = rows[at];
    if (candidate.depth < row.depth) break;
    if (candidate.depth === row.depth && !(candidate.kind === 'piece' && candidate.member)) { neighbour = candidate; break; }
  }
  if (!neighbour || row.kind === 'grids' || !ids.length) return undefined;
  if (neighbour.kind === 'grids') return { type: 'gridLayer', ids, under: direction > 0 };
  return { type: 'arrangePieces', parent: row.item.parent ?? null, ids, target: neighbour.ids, position: direction < 0 ? 'above' : 'below' };
}
