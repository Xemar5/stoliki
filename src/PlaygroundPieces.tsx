import { Fragment, memo, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Circle, Combine, Eye, EyeOff, Folder, FolderOpen, Grid3x3, Hand, Layers, ListOrdered, LockKeyhole, MousePointerClick, TextCursorInput, Palette, Square, UnlockKeyhole } from 'lucide-react';
import { groupAncestors, groupOrderLocked, type Command, type Component, type PieceGroup, type Player, type Project } from './domain';
import { covers, groupCovers, scopeActive, scopeOf, type AccessKind } from './access';
import { scopeSummary } from './AccessControls';
import { variantLabels } from './csv';
import { projectGrids } from './grids';
import { groupSelection, nudgeCommand, pieceTree, type PieceTreeRow } from './pieceGroups';

const kindIcon = (component?: Component) => component?.kind === 'card' ? <Layers size={14} /> : component?.kind === 'token' ? <Circle size={14} />
  : component?.kind === 'artwork' ? <Palette size={14} /> : component?.kind === 'book' ? <BookOpen size={14} /> : component?.kind === 'button' ? <MousePointerClick size={14} />
  : component?.kind === 'input' ? <TextCursorInput size={14} /> : <Square size={14} />;
const DRAG_TYPE = 'application/x-stoliki-pieces';

type DropMode = 'above' | 'below' | 'inside';
type ItemRow = Exclude<PieceTreeRow, { kind: 'grids' }>;

/**
 * Lists the pieces on the table, topmost first, inside their (nestable) groups. Stacks expand into their members.
 * Clicking a group selects the group itself, not its pieces (the Selection tab can select those); the standard click /
 * Ctrl-click / Shift-click selection applies to all rows, and groups and pieces can be selected together.
 * Groups are renamed by double-clicking them. Dragging a row onto the top or bottom of another row places it above or
 * below that row, in the same group and in render order on the table (a group moves as one block); dropping on the
 * middle of a group puts it inside. Alt+Up/Down moves the focused row past its neighbour. A row whose order is locked
 * (its own lock or a group's around it) keeps its place: it can't be dragged, and the engine refuses to move it.
 * A Table grids row stands for the table's grids: pieces dropped below it (or moved past it with Alt+Down) are drawn
 * under the grid lines, and the ones above it over them. A group's Combine button makes its pieces one object (see
 * src/combinedGroups.ts).
 *
 * Pieces and groups hidden from the seat looking (their own hiding or a group's around them) are left out, as on the
 * table, unless game master mode is on (then they show in red) or they're selected: a selected piece, or a picked group
 * with what's in it, stays, faded, so hiding it doesn't take it away while it's being set up. Rows hidden from anyone
 * show an eye icon (groups: their Hide button stays shown).
 *
 * Pieces in hands keep their groups (and settings) for when they're played back onto the table. Like hidden pieces,
 * they're listed only in game master mode: tinted, with a hand icon, in their groups. They can't be dragged or dropped
 * on; a group whose pieces are all in hands is listed only then.
 */
// Memoized: it lists every piece and group, and the table renders far more often than they change. Each row is memoized
// too (see PieceTreeItem), so a new selection re-renders only the rows it selects or leaves, even with a thousand rows.
export const PlaygroundPieces = memo(function PlaygroundPieces({ project: p, selected, groups = [], onSelect, dispatch, readOnly = false, seat, gameMaster = false, masterOnly = never, onOpenGrids }: {
  project: Project; selected: string[];
  /** The seat looking: locks, order locks and hiding for it (its own or its groups') show and hold rows here. */
  seat?: string;
  /** Game master mode: rows hidden from the seat show (in red) instead of being left out. */
  gameMaster?: boolean;
  /** Why only game master mode may switch groups' lock, order lock or hiding at this table, if only it may. */
  masterOnly?: (kind: AccessKind) => string | false;
  /** The selected groups, as groups (not their pieces). */
  groups?: string[];
  onSelect: (ids: string[], groups: string[]) => void;
  dispatch: (command: Command) => Promise<boolean>; readOnly?: boolean;
  /** Opens the grid tool (game master mode): the Table grids row does when clicked. */
  onOpenGrids?: () => void;
}) {
  const [expandedStacks, setExpandedStacks] = useState<ReadonlySet<string>>(() => new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [renaming, setRenaming] = useState<string>();
  const [dragging, setDragging] = useState<{ ids: string[]; groups: string[] }>();
  // null is the list itself (out of every group); otherwise a row and where the drop lands on it.
  const [dropTarget, setDropTarget] = useState<{ key: string; mode: DropMode } | null>();
  const anchor = useRef<string>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const allGroups = p.groups ?? NO_GROUPS;
  const labels = useMemo(() => Object.fromEntries(p.components.map(component => [component.id, component.rows.length > 1 ? variantLabels(component.csv, component.rows) : []])), [p.components]);
  const chosen = useMemo(() => new Set(selected), [selected]);
  // The project as the panel lists it for this seat: without the pieces and groups hidden from it (see above).
  const shown = useMemo(() => {
    const all = p.groups ?? [];
    if (gameMaster || !p.instances.some(item => covers(item, all, 'hide', seat)) && !all.some(group => groupCovers(all, group.id, 'hide', seat))) return p;
    const inPicked = (group: string | null | undefined) => groupAncestors(all, group).some(id => groups.includes(id));
    const instances = p.instances.filter(item => !covers(item, all, 'hide', seat) || chosen.has(item.id) || inPicked(item.group));
    const keep = new Set(all.filter(group => !groupCovers(all, group.id, 'hide', seat) || inPicked(group.id)).map(group => group.id));
    // The groups around a row that stays stay too, so it keeps its place in the tree.
    for (const group of [...keep]) groupAncestors(all, group).forEach(id => keep.add(id));
    for (const item of instances) if (!item.holder) groupAncestors(all, item.group).forEach(id => keep.add(id));
    return { ...p, instances, groups: all.filter(group => keep.has(group.id)) };
  }, [p, gameMaster, seat, chosen, groups]);
  // The Table grids row shows while there are table pieces and grids (or pieces still under grids that were removed).
  const gridCount = projectGrids(p).length;
  const gridRow = shown.instances.some(item => !item.holder) && (gridCount > 0 || p.instances.some(item => item.underGrids)) ? gridCount : undefined;
  const rows = useMemo(() => pieceTree(shown, collapsedGroups, expandedStacks, gridRow, gameMaster), [shown, collapsedGroups, expandedStacks, gridRow, gameMaster]);
  const runs = useMemo(() => rowRuns(rows), [rows]);
  const components = useMemo(() => new Map(p.components.map(component => [component.id, component])), [p.components]);
  // Whether hiding covers anyone at all (a seat, or viewers and scripts), for the eye icon.
  const watchers = useMemo(() => [undefined, ...p.players.map(player => player.id)], [p.players]);
  // Hiding a group in the panel picks it, so (out of game master mode) it stays, faded, until something else is picked.
  const hideGroup = (id: string, hidden: boolean) => void dispatch({ type: 'lockGroups', ids: [id], locked: hidden, hide: true }).then(ok => {
    if (ok && hidden && !gameMaster && !groups.includes(id)) onSelect([], [id]);
  });
  const isActive = (row: PieceTreeRow) => row.kind === 'group' ? groups.includes(row.group.id) : row.kind === 'piece' && row.ids.length > 0 && row.ids.every(id => chosen.has(id));
  // A new selection (on the table too) shows in the panel: groups closed around it open, and the list scrolls to its
  // first row, or to the stack holding a picked piece. Once per selection, so closing a group around it later stays.
  const revealed = useRef('');
  useEffect(() => {
    const key = JSON.stringify([selected, groups]);
    if (revealed.current === key) return;
    const all = p.groups ?? [];
    const around = new Set([
      ...selected.flatMap(id => groupAncestors(all, p.instances.find(item => item.id === id)?.group)),
      ...groups.flatMap(id => groupAncestors(all, all.find(group => group.id === id)?.parent)),
    ]);
    if ([...around].some(id => collapsedGroups.has(id))) {
      setCollapsedGroups(current => new Set([...current].filter(id => !around.has(id))));
      return;
    }
    revealed.current = key;
    const target = rows.find(isActive) ?? rows.find(row => row.kind === 'piece' && row.ids.some(id => chosen.has(id)));
    if (target) list.current?.querySelector(`[data-row-key="${CSS.escape(target.key)}"]`)?.scrollIntoView({ block: 'nearest' });
  });
  // Rows keep their last props while the tree around them is rebuilt (see PieceTreeItem), so handlers find a row's
  // current place in the tree by its key.
  const indexOf = (row: PieceTreeRow) => rows.findIndex(item => item.key === row.key);
  const select = (row: ItemRow, event: MouseEvent) => {
    const toggle = event.ctrlKey || event.metaKey;
    const from = event.shiftKey ? rows.findIndex(item => item.key === anchor.current) : -1;
    if (from >= 0) {
      const to = indexOf(row), range = rows.slice(Math.min(from, to), Math.max(from, to) + 1);
      const ids = range.flatMap(item => item.kind === 'piece' ? item.ids : []), picked = range.flatMap(item => item.kind === 'group' ? [item.group.id] : []);
      onSelect([...new Set([...(toggle ? selected : []), ...ids])], [...new Set([...(toggle ? groups : []), ...picked])]);
      return;
    }
    anchor.current = row.key;
    if (row.kind === 'group') {
      const id = row.group.id;
      if (toggle) onSelect(selected, groups.includes(id) ? groups.filter(other => other !== id) : [...groups, id]);
      else onSelect([], [id]);
    } else if (toggle) onSelect(isActive(row) ? selected.filter(id => !row.ids.includes(id)) : [...new Set([...selected, ...row.ids])], groups);
    else onSelect(row.ids, []);
  };
  const toggle = (set: (update: (current: ReadonlySet<string>) => ReadonlySet<string>) => void, key: string) =>
    set(current => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next; });
  // A selected row drags the whole selection (its fully selected groups and loose pieces); otherwise just that row.
  const dragUnits = (row: ItemRow) => {
    if (isActive(row)) { const plan = groupSelection(p, selected, groups); if (plan) return { ids: plan.ids, groups: plan.groups }; }
    return row.kind === 'group' ? { ids: [], groups: [row.group.id] } : { ids: row.ids, groups: [] };
  };
  const canDrop = (units: { groups: string[] } | undefined, parent: string | null) => !!units && !units.groups.some(id => groupAncestors(p.groups ?? [], parent).includes(id));
  const parentOf = (row: PieceTreeRow) => row.kind === 'group' ? row.group.parent : row.kind === 'piece' ? row.item.group ?? null : null;
  // Groups take drops in their middle; the outer quarters (or halves, on pieces) place the drop above or below.
  const modeAt = (event: DragEvent, row: PieceTreeRow): DropMode => {
    const box = event.currentTarget.getBoundingClientRect(), at = (event.clientY - box.top) / Math.max(1, box.height);
    return row.kind === 'group' ? at < .28 ? 'above' : at > .72 ? 'below' : 'inside' : at < .5 ? 'above' : 'below';
  };
  const dropParent = (row: PieceTreeRow, mode: DropMode) => mode === 'inside' && row.kind === 'group' ? row.group.id : parentOf(row);
  // On the Table grids row, the drop goes under the grids (below it) or over them (above it), keeping its groups.
  const place = (units: { ids: string[]; groups: string[] }, row: PieceTreeRow, mode: DropMode) => row.kind === 'grids'
    ? dispatch({ type: 'gridLayer', ids: units.ids, groups: units.groups, under: mode === 'below' })
    : mode === 'inside' && row.kind === 'group'
    ? dispatch({ type: 'moveToGroup', parent: row.group.id, ids: units.ids, groups: units.groups })
    : dispatch({ type: 'arrangePieces', parent: parentOf(row), ids: units.ids, groups: units.groups, target: row.ids, position: mode === 'below' ? 'below' : 'above' });
  // A piece in a hand takes no drops (nor does the list behind it).
  const heldRow = (event: DragEvent, row?: PieceTreeRow) => { if (row?.kind !== 'piece' || !row.held) return false; event.stopPropagation(); return true; };
  const over = (event: DragEvent, row?: PieceTreeRow) => {
    if (heldRow(event, row)) return;
    const mode = row && modeAt(event, row);
    if (!canDrop(dragging, row && mode ? dropParent(row, mode) : null)) return;
    event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move';
    // Only a change of target renders (dragover fires many times a second).
    setDropTarget(current => row && mode ? current?.key === row.key && current.mode === mode ? current : { key: row.key, mode } : null);
  };
  const drop = (event: DragEvent, row?: PieceTreeRow) => {
    if (heldRow(event, row)) return;
    const mode = row && modeAt(event, row);
    if (!dragging || !canDrop(dragging, row && mode ? dropParent(row, mode) : null)) return;
    event.preventDefault(); event.stopPropagation();
    void (row && mode ? place(dragging, row, mode) : dispatch({ type: 'moveToGroup', parent: null, ids: dragging.ids, groups: dragging.groups }));
    setDragging(undefined); setDropTarget(undefined);
  };
  // Alt+Up/Down: past the previous or next row at the same level (topmost first, so up is towards the front).
  const nudge = (row: ItemRow, direction: -1 | 1) => {
    const command = nudgeCommand(p, rows, rows[indexOf(row)] as ItemRow | undefined ?? row, dragUnits(row), direction);
    if (!command) return;
    void dispatch(command).then(ok => {
      if (ok) requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(row.key)}"]`)?.focus());
    });
  };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>, row: ItemRow) => {
    if (readOnly || !event.altKey || event.ctrlKey || event.metaKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    if (row.kind === 'piece' && (row.member || row.held)) return;
    event.preventDefault(); event.stopPropagation();
    nudge(row, event.key === 'ArrowUp' ? -1 : 1);
  };
  // The rows get one handler object that stays the same between renders and calls the latest handlers.
  const events = useRef<RowEvents>(null!);
  events.current = {
    select, over, drop, keyDown, hideGroup, dispatch, rename: setRenaming,
    dragStart: (event, row) => { event.dataTransfer.setData(DRAG_TYPE, row.key); event.dataTransfer.effectAllowed = 'move'; setDragging(dragUnits(row)); },
    dragEnd: () => { setDragging(undefined); setDropTarget(undefined); },
    toggleGroup: id => toggle(setCollapsedGroups, id), toggleStack: key => toggle(setExpandedStacks, key),
  };
  return <div ref={list} className={`layer-list piece-tree${dropTarget === null ? ' drop-root' : ''}`} role="tree" aria-label="Table pieces" aria-multiselectable="true"
    onDragOver={event => over(event)} onDrop={event => drop(event)}
    onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(undefined); }}>
    {runs.map(run => <Fragment key={run.key}>{run.rows.map(row => {
      const target = dropTarget?.key === row.key ? dropTarget.mode : undefined;
      if (row.kind === 'grids') {
        const label = `${row.count} grid${row.count === 1 ? '' : 's'}`;
        // In game master mode, clicking it (or Enter on it) opens the grid tool.
        return <div key="grids" role="treeitem" aria-level={1} aria-selected={false} aria-label={`Table grids, ${label}: the pieces below are drawn under them${onOpenGrids ? '. Opens the grid tool' : ''}`}
          className={`layer-tree-row playground-piece table-grids-row${onOpenGrids ? ' opens-grids' : ''}${target ? ` piece-drop-${target}` : ''}`} style={{ paddingLeft: 8 }}
          tabIndex={onOpenGrids ? 0 : undefined} onClick={onOpenGrids}
          onKeyDown={onOpenGrids ? event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onOpenGrids(); } } : undefined}
          onDragOver={event => over(event, row)} onDrop={event => drop(event, row)}>
          <span className="tree-disclosure-spacer" aria-hidden="true" />
          <div className="layer-row table-grids-label" title={`The table's grids (${label}). Pieces below this row are drawn under the grid lines; drag a piece or group below it to put it under them, or above it to draw it on top again.${onOpenGrids ? ' Click to edit the grids with the grid tool.' : ''}`}>
            <Grid3x3 size={14} aria-hidden="true" /><span>Table grids</span><small className="playground-piece-count">{row.count}</small>
          </div>
        </div>;
      }
      return <PieceTreeItem key={rowKey(row)} row={row} active={isActive(row)} target={target} renaming={row.kind === 'group' && renaming === row.group.id}
        groups={allGroups} players={p.players} stacks={p.stacks} components={components} labels={labels} watchers={watchers}
        seat={seat} gameMaster={gameMaster} readOnly={readOnly} masterOnly={masterOnly} events={events} />;
    })}</Fragment>)}
    {!rows.length && <p className="empty-note">No pieces on the table yet.</p>}
  </div>;
});

const NO_GROUPS: PieceGroup[] = [];
const rowKey = (row: PieceTreeRow) => row.kind === 'group' ? `group:${row.key}` : row.key;
/**
 * The rows in runs, each rendered as its own keyed list. React reorders a list by moving every row that stays before
 * one that came from further down, so with one list, raising a piece (it goes to the top) would move every row above
 * its old place. A run starts at a row whose key happens to hash to a boundary (about one row in 32), so runs keep
 * their keys and rows while rows around them come and go: a raise changes two runs, and only their rows move.
 */
export function rowRuns(rows: PieceTreeRow[]) {
  const runs: { key: string; rows: PieceTreeRow[] }[] = [{ key: '', rows: [] }];
  for (const row of rows) {
    const key = rowKey(row);
    let hash = 2166136261;
    for (let index = 0; index < key.length; index++) hash = Math.imul(hash ^ key.charCodeAt(index), 16777619);
    if (runs.at(-1)!.rows.length && (hash >>> 0) % 32 === 0) runs.push({ key, rows: [] });
    runs.at(-1)!.rows.push(row);
  }
  return runs;
}
const never = () => false as const;

/** What a row does, from the panel's latest render (see PlaygroundPieces). */
type RowEvents = {
  select: (row: ItemRow, event: MouseEvent) => void;
  over: (event: DragEvent, row: PieceTreeRow) => void;
  drop: (event: DragEvent, row: PieceTreeRow) => void;
  keyDown: (event: KeyboardEvent<HTMLButtonElement>, row: ItemRow) => void;
  dragStart: (event: DragEvent, row: ItemRow) => void;
  dragEnd: () => void;
  toggleGroup: (id: string) => void;
  toggleStack: (key: string) => void;
  rename: (id: string | undefined) => void;
  hideGroup: (id: string, hidden: boolean) => void;
  dispatch: (command: Command) => Promise<boolean>;
};

type RowProps = {
  row: ItemRow; active: boolean; target: DropMode | undefined; renaming: boolean;
  groups: PieceGroup[]; players: Player[]; stacks: Project['stacks']; components: Map<string, Component>; labels: Record<string, string[]>; watchers: (string | undefined)[];
  seat: string | undefined; gameMaster: boolean; readOnly: boolean; masterOnly: (kind: AccessKind) => string | false; events: RefObject<RowEvents>;
};

/** The same row, rebuilt: the tree is rebuilt whenever what it lists changes, but most of its rows stay as they were. */
const sameRow = (a: ItemRow, b: ItemRow) => a === b || a.kind === b.kind && a.key === b.key && a.depth === b.depth && a.count === b.count && a.expanded === b.expanded
  && (a.kind === 'group' ? a.group === (b as typeof a).group : a.item === (b as typeof a).item && a.member === (b as typeof a).member && a.held === (b as typeof a).held)
  && a.ids.length === b.ids.length && a.ids.every((id, index) => id === b.ids[index]);
const sameRowProps = (a: RowProps, b: RowProps) => (Object.keys(a) as (keyof RowProps)[]).every(key => key === 'row' ? sameRow(a.row, b.row) : Object.is(a[key], b[key]));

/** One group or piece (or stack) row of the Pieces panel. */
const PieceTreeItem = memo(function PieceTreeItem({ row, active, target, renaming, groups, players, stacks, components, labels, watchers, seat, gameMaster, readOnly, masterOnly, events }: RowProps) {
  // The saved project: whether a row's order lock (or lock) covers this seat, by its own setting or a group around it.
  const orderLocked = row.kind === 'group' ? groupOrderLocked(groups, row.group.id, seat) : covers(row.item, groups, 'orderLock', seat);
  const pieceLocked = row.kind === 'piece' && covers(row.item, groups, 'lock', seat);
  // Hidden from you: red in game master mode, faded while selected otherwise; hidden from anyone: the eye icon.
  const hiddenFrom = (watcher: string | undefined) => row.kind === 'group' ? groupCovers(groups, row.group.id, 'hide', watcher) : covers(row.item, groups, 'hide', watcher);
  const hiddenFromYou = hiddenFrom(seat);
  const hidden = hiddenFromYou || watchers.some(hiddenFrom);
  // In a seat's hand (listed in game master mode only).
  const held = row.kind === 'piece' && row.held;
  const rowProps = {
    role: 'treeitem', 'aria-level': row.depth + 1, 'aria-selected': active,
    'aria-expanded': row.kind === 'group' || row.count > 1 ? row.expanded : undefined,
    className: `layer-tree-row playground-piece${row.kind === 'group' ? ' piece-group' : ''}${active ? ' active' : ''}${hiddenFromYou ? gameMaster ? ' gm-hidden' : ' hidden-kept' : ''}${held ? ' in-hand' : ''}${target === 'inside' ? ' group-drop-target' : target ? ` piece-drop-${target}` : ''}`,
    style: { paddingLeft: 8 + row.depth * 14 },
    onDragOver: (event: DragEvent) => events.current.over(event, row), onDrop: (event: DragEvent) => events.current.drop(event, row),
  };
  const dragProps = readOnly || orderLocked || row.kind === 'piece' && (row.member || row.held) ? {} : {
    draggable: true,
    onDragStart: (event: DragEvent) => events.current.dragStart(event, row),
    onDragEnd: () => events.current.dragEnd(),
  };
  if (row.kind === 'group') {
    const group = row.group, name = group.name;
    return <div {...rowProps}>
      <button className="tree-disclosure" aria-label={`${row.expanded ? 'Collapse' : 'Expand'} ${name}`} onClick={() => events.current.toggleGroup(group.id)}>
        {row.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>
      {renaming ? <GroupNameEditor name={name} onDone={next => {
        events.current.rename(undefined);
        if (next && next !== name) void events.current.dispatch({ type: 'renameGroup', id: group.id, name: next });
      }} /> : <button className={`layer-row ${active ? 'active' : ''}`} aria-pressed={active} title={`${name} · Double-click to rename${orderLocked ? ' · Its order is locked' : ''}`}
        aria-label={`Group ${name}, ${row.count} piece${row.count === 1 ? '' : 's'}${group.combined ? ', combined' : ''}${hidden ? ', hidden' : ''}${group.locked ? ', locked' : ''}${orderLocked ? ', order locked' : ''}`} {...dragProps}
        onClick={event => events.current.select(row, event)} onDoubleClick={() => { if (!readOnly) events.current.rename(group.id); }}
        data-row-key={row.key} onKeyDown={event => { if (event.key === 'F2' && !readOnly) { event.preventDefault(); events.current.rename(group.id); } else events.current.keyDown(event, row); }}>
        {group.combined ? <Combine size={14} /> : row.expanded ? <FolderOpen size={14} /> : <Folder size={14} />}<span>{name}</span>
        <small className="playground-piece-count">{row.count}</small>
      </button>}
      {/* Combining makes its pieces one object: they move, turn, flip and go into hands and stacks together. */}
      <button className={`group-lock group-combine${group.combined ? ' is-locked' : ''}`} aria-pressed={!!group.combined} disabled={readOnly}
        aria-label={`${group.combined ? 'Separate' : 'Combine'} group ${name}`}
        title={group.combined ? 'Separate: its pieces move on their own again' : 'Combine: move, turn, flip and put the group in a hand or a stack as one piece, around its topmost piece'}
        onClick={() => void events.current.dispatch({ type: 'combineGroup', id: group.id, combined: !group.combined })}>
        <Combine size={13} />
      </button>
      {/* Hiding the group hides all its pieces without changing each piece's own hiding. */}

      <button className={`group-lock group-hide${scopeActive(scopeOf(group, 'hide')) ? ' is-locked' : ''}${group.hidden ? '' : ' partly'}`} aria-pressed={!!group.hidden} disabled={readOnly}
        aria-label={`${group.hidden ? 'Unhide' : 'Hide'} group ${name}`} aria-disabled={!!masterOnly('hide') || undefined}
        title={`${masterOnly('hide') || (group.hidden ? 'Unhide group: show its pieces again (pieces hidden on their own stay hidden)' : 'Hide group: hide all its pieces from everyone')} · Hidden from: ${scopeSummary(scopeOf(group, 'hide'), players)}`}
        onClick={() => events.current.hideGroup(group.id, !group.hidden)}>
        {scopeActive(scopeOf(group, 'hide')) ? <EyeOff size={13} /> : <Eye size={13} />}
      </button>
      {/* The group's own lock holds all its pieces in place without changing each piece's lock. */}
      {/* Each button switches its lock for everyone (choose seats in the Selection tab); one set for some seats only stays shown. */}
      <button className={`group-lock${scopeActive(scopeOf(group, 'lock')) ? ' is-locked' : ''}${group.locked ? '' : ' partly'}`} aria-pressed={!!group.locked} disabled={readOnly}
        aria-label={`${group.locked ? 'Unlock' : 'Lock'} group ${name}`} aria-disabled={!!masterOnly('lock') || undefined}
        title={`${masterOnly('lock') || (group.locked ? 'Unlock group: its pieces can move again (pieces locked on their own stay locked)' : 'Lock group: hold all its pieces in place')} · Locked for: ${scopeSummary(scopeOf(group, 'lock'), players)}`}
        onClick={() => void events.current.dispatch({ type: 'lockGroups', ids: [group.id], locked: !group.locked })}>
        {scopeActive(scopeOf(group, 'lock')) ? <LockKeyhole size={13} /> : <UnlockKeyhole size={13} />}
      </button>
      {/* Its order lock keeps it, its subgroups and its pieces in their places in this list (and the table order). */}
      <button className={`group-lock group-order-lock${scopeActive(scopeOf(group, 'orderLock')) ? ' is-locked' : ''}${group.orderLocked ? '' : ' partly'}`} aria-pressed={!!group.orderLocked} disabled={readOnly}
        aria-label={`${group.orderLocked ? 'Unlock order of' : 'Lock order of'} group ${name}`} aria-disabled={!!masterOnly('orderLock') || undefined}
        title={`${masterOnly('orderLock') || (group.orderLocked ? 'Unlock order: the group and its pieces can be reordered and regrouped again' : 'Lock order: keep the group, its subgroups and its pieces in their places in this list')} · Order locked for: ${scopeSummary(scopeOf(group, 'orderLock'), players)}`}
        onClick={() => void events.current.dispatch({ type: 'lockGroups', ids: [group.id], locked: !group.orderLocked, order: true })}>
        <ListOrdered size={13} />
      </button>
    </div>;
  }
  // A bag lists as the bag (with what it holds as its members), never as the piece on top.
  const bag = !row.member && row.item.stack ? stacks?.find(record => record.id === row.item.stack && record.bag) : undefined;
  const component = bag ? components.get(bag.bag!) : components.get(row.item.componentId);
  const variant = bag ? undefined : labels[row.item.componentId]?.[row.item.row];
  const name = `${bag ? 'Bag: ' : ''}${component?.name ?? 'Missing component'}${row.member || row.count === 1 ? variant ? ` · ${variant}` : '' : ''}`;
  const hand = held ? row.item.holder === seat ? 'your hand' : `${players.find(player => player.id === row.item.holder)?.name ?? 'a removed seat'}’s hand` : '';
  return <div {...rowProps}>
    {row.count > 1 ? <button className="tree-disclosure" aria-label={`${row.expanded ? 'Collapse' : 'Expand'} ${component?.name ?? 'stack'} stack`}
      onClick={() => events.current.toggleStack(row.key)}>
      {row.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
    </button> : <span className="tree-disclosure-spacer" aria-hidden="true" />}
    <button className={`layer-row ${active ? 'active' : ''}`} aria-pressed={active} {...dragProps}
      title={`${name}${held ? ` · In ${hand}: played back onto the table, it returns to its group with its settings` : ''}${orderLocked ? ' · Its order is locked' : ''}`}
      aria-label={`${name}${held ? `, in ${hand}` : ''}${row.count > 1 ? `, stack of ${row.count}` : ''}${hidden ? ', hidden' : ''}${pieceLocked ? ', locked' : ''}${orderLocked ? ', order locked' : ''}${row.item.underGrids ? ', under the grids' : ''}`} onClick={event => events.current.select(row, event)}
      data-row-key={row.key} onKeyDown={event => events.current.keyDown(event, row)}>
      {kindIcon(component)}<span>{name}</span>
      {row.count > 1 && <small className="playground-piece-count">{row.count}</small>}
      {held && <Hand size={11} className="playground-piece-lock playground-piece-held" aria-hidden="true" />}
      {row.item.underGrids && <Grid3x3 size={11} className="playground-piece-lock playground-piece-under" aria-hidden="true" />}
      {hidden && <EyeOff size={11} className="playground-piece-lock playground-piece-hidden" aria-hidden="true" />}

      {orderLocked && <ListOrdered size={11} className="playground-piece-lock" aria-hidden="true" />}
      {pieceLocked && <LockKeyhole size={11} className="playground-piece-lock" aria-hidden="true" />}
    </button>
  </div>;
}, sameRowProps);

export function GroupNameEditor({ name, onDone }: { name: string; onDone: (name?: string) => void }) {
  const [value, setValue] = useState(name);
  const finished = useRef(false);
  const finish = (next?: string) => { if (!finished.current) { finished.current = true; onDone(next); } };
  return <input className="group-name-input" aria-label="Group name" autoFocus maxLength={100} value={value}
    onFocus={event => event.currentTarget.select()} onChange={event => setValue(event.target.value)}
    onBlur={() => finish(value.trim())}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Enter') finish(value.trim());
      else if (event.key === 'Escape') finish();
    }} />;
}
