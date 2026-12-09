import { Fragment, memo, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Circle, Combine, Eye, EyeOff, Folder, FolderOpen, Grid3x3, Hand, Layers, ListOrdered, LockKeyhole, MousePointerClick, TextCursorInput, Palette, Square, UnlockKeyhole } from 'lucide-react';
import type { Command, Component, Instance, Player, Project } from './domain';
import { covers, scopeActive, scopeOf, type AccessKind } from './access';
import { scopeSummary } from './AccessControls';
import { variantLabels } from './csv';
import { projectGrids } from './grids';
import { ancestorsOf, descendantsOf, familyOf } from './pieceFamilies';
import { nudgeCommand, pieceTree, selectionRoots, type PieceTreeRow } from './pieceGroups';

const kindIcon = (component?: Component) => component?.kind === 'card' ? <Layers size={14} /> : component?.kind === 'token' ? <Circle size={14} />
  : component?.kind === 'artwork' ? <Palette size={14} /> : component?.kind === 'book' ? <BookOpen size={14} /> : component?.kind === 'button' ? <MousePointerClick size={14} />
  : component?.kind === 'input' ? <TextCursorInput size={14} /> : <Square size={14} />;
const DRAG_TYPE = 'application/x-stoliki-pieces';

type DropMode = 'above' | 'below' | 'inside';
type ItemRow = Exclude<PieceTreeRow, { kind: 'grids' }>;

/**
 * Lists the pieces on the table, topmost first, each with the pieces it holds (its children) under it. Stacks expand
 * into their members; pieces holding others expand into them. Empty pieces (see Instance.empty) are listed by name, like
 * folders. The standard click / Ctrl-click / Shift-click selection applies to all rows. Empty pieces are renamed by
 * double-clicking them. Dragging a row onto the top or bottom of another row places it above or below that row, in
 * the same parent and in render order on the table (a piece moves as one block with what it holds); dropping on the
 * middle of a piece puts it inside. Alt+Up/Down moves the focused row past its neighbour. A row whose order is locked
 * (its own lock or that of a piece holding it) keeps its place: it can't be dragged, and the engine refuses to move it.
 * A Table grids row stands for the table's grids: pieces dropped below it (or moved past it with Alt+Down) are drawn
 * under the grid lines, and the ones above it over them. A combined piece (see Instance.combine) and its parts are
 * tinted; combining one collapses its row, and its parts can still be opened and picked here.
 *
 * Pieces hidden from the seat looking (their own hiding or that of a piece holding them) are left out, as on the
 * table, unless game master mode is on (then they show in red) or they're selected: a selected piece, with what it
 * holds, stays, faded, so hiding it doesn't take it away while it's being set up. Rows hidden from anyone show an eye
 * icon (empty pieces: their Hide button stays shown).
 *
 * Pieces in hands keep their parents (and settings) for when they're played back onto the table. Like hidden pieces,
 * they're listed only in game master mode: tinted, with a hand icon, under their parents. They can't be dragged or
 * dropped on.
 */
// Memoized: it lists every piece, and the table renders far more often than they change. Each row is memoized too (see
// PieceTreeItem), so a new selection re-renders only the rows it selects or leaves, even with a thousand rows.
export const PlaygroundPieces = memo(function PlaygroundPieces({ project: p, selected, onSelect, dispatch, readOnly = false, seat, gameMaster = false, masterOnly = never, onOpenGrids }: {
  project: Project; selected: string[];
  /** The seat looking: locks, order locks and hiding for it (its own or its parents') show and hold rows here. */
  seat?: string;
  /** Game master mode: rows hidden from the seat show (in red) instead of being left out. */
  gameMaster?: boolean;
  /** Why only game master mode may switch empty pieces' lock, order lock or hiding at this table, if only it may. */
  masterOnly?: (kind: AccessKind) => string | false;
  onSelect: (ids: string[]) => void;
  dispatch: (command: Command) => Promise<boolean>; readOnly?: boolean;
  /** Opens the grid tool (game master mode): the Table grids row does when clicked. */
  onOpenGrids?: () => void;
}) {
  const [expandedStacks, setExpandedStacks] = useState<ReadonlySet<string>>(() => new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [renaming, setRenaming] = useState<string>();
  const [dragging, setDragging] = useState<string[]>();
  // null is the list itself (out of every piece); otherwise a row and where the drop lands on it.
  const [dropTarget, setDropTarget] = useState<{ key: string; mode: DropMode } | null>();
  const anchor = useRef<string>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const labels = useMemo(() => Object.fromEntries(p.components.map(component => [component.id, component.rows.length > 1 ? variantLabels(component.csv, component.rows) : []])), [p.components]);
  const chosen = useMemo(() => new Set(selected), [selected]);
  // A piece that becomes combined folds up: its parts are one piece now (they can still be opened).
  const combinedIds = useMemo(() => p.instances.filter(item => item.combine).map(item => item.id), [p.instances]);
  const wasCombined = useRef<ReadonlySet<string>>(new Set(combinedIds));
  useEffect(() => {
    const fresh = combinedIds.filter(id => !wasCombined.current.has(id));
    wasCombined.current = new Set(combinedIds);
    if (fresh.length) setCollapsed(current => new Set([...current, ...fresh]));
  }, [combinedIds]);
  // The project as the panel lists it for this seat: without the pieces hidden from it (see above).
  const shown = useMemo(() => {
    if (gameMaster || !p.instances.some(item => covers(item, p.instances, 'hide', seat))) return p;
    const family = familyOf(p.instances);
    const keep = new Set(p.instances.filter(item => !covers(item, p.instances, 'hide', seat) || chosen.has(item.id) || ancestorsOf(family, item).some(at => chosen.has(at.id))));
    // The pieces holding a row that stays stay too, so it keeps its place in the tree.
    for (const item of [...keep]) if (!item.holder) ancestorsOf(family, item).forEach(at => keep.add(at));
    return { ...p, instances: p.instances.filter(item => keep.has(item)) };
  }, [p, gameMaster, seat, chosen]);
  // The Table grids row shows while there are table pieces and grids (or pieces still under grids that were removed).
  const gridCount = projectGrids(p).length;
  const gridRow = shown.instances.some(item => !item.holder) && (gridCount > 0 || p.instances.some(item => item.underGrids)) ? gridCount : undefined;
  const rows = useMemo(() => pieceTree(shown, collapsed, expandedStacks, gridRow, gameMaster), [shown, collapsed, expandedStacks, gridRow, gameMaster]);
  const runs = useMemo(() => rowRuns(rows), [rows]);
  const components = useMemo(() => new Map(p.components.map(component => [component.id, component])), [p.components]);
  // Whether hiding covers anyone at all (a seat, or viewers and scripts), for the eye icon.
  const watchers = useMemo(() => [undefined, ...p.players.map(player => player.id)], [p.players]);
  // Hiding an empty piece in the panel picks it, so (out of game master mode) it stays, faded, until something else is picked.
  const hidePiece = (id: string, hidden: boolean) => void dispatch({ type: 'hide', ids: [id], hidden, players: [] }).then(ok => {
    if (ok && hidden && !gameMaster && !chosen.has(id)) onSelect([id]);
  });
  const isActive = (row: PieceTreeRow) => row.kind === 'piece' && row.ids.length > 0 && row.ids.every(id => chosen.has(id));
  // A new selection (on the table too) shows in the panel: pieces closed around it open, and the list scrolls to its
  // first row, or to the stack holding a picked piece. Once per selection, so closing a piece around it later stays.
  const revealed = useRef('');
  useEffect(() => {
    const key = JSON.stringify(selected);
    if (revealed.current === key) return;
    const family = familyOf(p.instances);
    const around = new Set(selected.flatMap(id => { const item = family.byId.get(id); return item ? ancestorsOf(family, item).map(at => at.id) : []; }));
    if ([...around].some(id => collapsed.has(id))) {
      setCollapsed(current => new Set([...current].filter(id => !around.has(id))));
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
      onSelect([...new Set([...(toggle ? selected : []), ...range.flatMap(item => item.kind === 'piece' ? item.ids : [])])]);
      return;
    }
    anchor.current = row.key;
    if (toggle) onSelect(isActive(row) ? selected.filter(id => !row.ids.includes(id)) : [...new Set([...selected, ...row.ids])]);
    else onSelect(row.ids);
  };
  const toggle = (set: (update: (current: ReadonlySet<string>) => ReadonlySet<string>) => void, key: string) =>
    set(current => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next; });
  // A selected row drags the whole selection (without pieces inside other selected ones); otherwise just that row.
  const dragUnits = (row: ItemRow) => isActive(row) ? selectionRoots(p, selected).map(item => item.id) : row.ids;
  // Pieces can't go into themselves, what they hold, a stack or a hand.
  const canDrop = (ids: string[] | undefined, parent: string | null) => {
    if (!ids) return false;
    if (!parent) return true;
    const family = familyOf(p.instances), target = family.byId.get(parent);
    if (!target || target.holder || target.stack) return false;
    return !ids.some(id => id === parent || descendantsOf(family, id).includes(target));
  };
  const parentOf = (row: PieceTreeRow) => row.kind === 'piece' ? row.item.parent ?? null : null;
  // A piece on its own (not a stack, a stack's member or a held piece) takes drops in its middle; the outer parts
  // place the drop above or below.
  const holds = (row: PieceTreeRow) => row.kind === 'piece' && row.count === 1 && !row.member && !row.held && !row.item.stack;
  const modeAt = (event: DragEvent, row: PieceTreeRow): DropMode => {
    const box = event.currentTarget.getBoundingClientRect(), at = (event.clientY - box.top) / Math.max(1, box.height);
    return holds(row) ? at < .28 ? 'above' : at > .72 ? 'below' : 'inside' : at < .5 ? 'above' : 'below';
  };
  const dropParent = (row: PieceTreeRow, mode: DropMode) => mode === 'inside' && row.kind === 'piece' ? row.item.id : parentOf(row);
  // On the Table grids row, the drop goes under the grids (below it) or over them (above it), keeping its parents.
  const place = (ids: string[], row: PieceTreeRow, mode: DropMode) => row.kind === 'grids'
    ? dispatch({ type: 'gridLayer', ids, under: mode === 'below' })
    : mode === 'inside'
    ? dispatch({ type: 'reparent', parent: row.item.id, ids })
    : dispatch({ type: 'arrangePieces', parent: parentOf(row), ids, target: row.ids, position: mode === 'below' ? 'below' : 'above' });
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
    if (!dragging?.length || !canDrop(dragging, row && mode ? dropParent(row, mode) : null)) return;
    event.preventDefault(); event.stopPropagation();
    void (row && mode ? place(dragging, row, mode) : dispatch({ type: 'reparent', parent: null, ids: dragging }));
    setDragging(undefined); setDropTarget(undefined);
  };
  // Alt+Up/Down: past the previous or next row at the same level (topmost first, so up is towards the front).
  const nudge = (row: ItemRow, direction: -1 | 1) => {
    const command = nudgeCommand(rows, rows[indexOf(row)] as ItemRow | undefined ?? row, dragUnits(row), direction);
    if (!command) return;
    void dispatch(command).then(ok => {
      if (ok) requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(row.key)}"]`)?.focus());
    });
  };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>, row: ItemRow) => {
    if (readOnly || !event.altKey || event.ctrlKey || event.metaKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    if (row.member || row.held) return;
    event.preventDefault(); event.stopPropagation();
    nudge(row, event.key === 'ArrowUp' ? -1 : 1);
  };
  // The rows get one handler object that stays the same between renders and calls the latest handlers.
  const events = useRef<RowEvents>(null!);
  events.current = {
    select, over, drop, keyDown, hidePiece, dispatch, rename: setRenaming,
    dragStart: (event, row) => { event.dataTransfer.setData(DRAG_TYPE, row.key); event.dataTransfer.effectAllowed = 'move'; setDragging(dragUnits(row)); },
    dragEnd: () => { setDragging(undefined); setDropTarget(undefined); },
    toggleChildren: id => toggle(setCollapsed, id), toggleStack: key => toggle(setExpandedStacks, key),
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
          <div className="layer-row table-grids-label" title={`The table's grids (${label}). Pieces below this row are drawn under the grid lines; drag a piece below it to put it under them, or above it to draw it on top again.${onOpenGrids ? ' Click to edit the grids with the grid tool.' : ''}`}>
            <Grid3x3 size={14} aria-hidden="true" /><span>Table grids</span><small className="playground-piece-count">{row.count}</small>
          </div>
        </div>;
      }
      return <PieceTreeItem key={row.key} row={row} active={isActive(row)} target={target} renaming={renaming === row.item.id}
        pieces={p.instances} players={p.players} stacks={p.stacks} components={components} labels={labels} watchers={watchers}
        seat={seat} gameMaster={gameMaster} readOnly={readOnly} masterOnly={masterOnly} events={events} />;
    })}</Fragment>)}
    {!rows.length && <p className="empty-note">No pieces on the table yet.</p>}
  </div>;
});

/**
 * The rows in runs, each rendered as its own keyed list. React reorders a list by moving every row that stays before
 * one that came from further down, so with one list, raising a piece (it goes to the top) would move every row above
 * its old place. A run starts at a row whose key happens to hash to a boundary (about one row in 32), so runs keep
 * their keys and rows while rows around them come and go: a raise changes two runs, and only their rows move.
 */
export function rowRuns(rows: PieceTreeRow[]) {
  const runs: { key: string; rows: PieceTreeRow[] }[] = [{ key: '', rows: [] }];
  for (const row of rows) {
    const key = row.key;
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
  toggleChildren: (id: string) => void;
  toggleStack: (key: string) => void;
  rename: (id: string | undefined) => void;
  hidePiece: (id: string, hidden: boolean) => void;
  dispatch: (command: Command) => Promise<boolean>;
};

type RowProps = {
  row: ItemRow; active: boolean; target: DropMode | undefined; renaming: boolean;
  pieces: Instance[]; players: Player[]; stacks: Project['stacks']; components: Map<string, Component>; labels: Record<string, string[]>; watchers: (string | undefined)[];
  seat: string | undefined; gameMaster: boolean; readOnly: boolean; masterOnly: (kind: AccessKind) => string | false; events: RefObject<RowEvents>;
};

/** The same row, rebuilt: the tree is rebuilt whenever what it lists changes, but most of its rows stay as they were. */
const sameRow = (a: ItemRow, b: ItemRow) => a === b || a.key === b.key && a.depth === b.depth && a.count === b.count && a.expanded === b.expanded && a.item === b.item
  && a.member === b.member && a.held === b.held && a.children === b.children && a.combined === b.combined
  && a.ids.length === b.ids.length && a.ids.every((id, index) => id === b.ids[index]);
// The pieces list changes with every move; a row only needs it again when its locks or hiding could have changed.
const samePieces = (a: RowProps, b: RowProps) => a.pieces === b.pieces || !a.row.item.parent && !b.row.item.parent;
const sameRowProps = (a: RowProps, b: RowProps) => (Object.keys(a) as (keyof RowProps)[])
  .every(key => key === 'row' ? sameRow(a.row, b.row) : key === 'pieces' ? samePieces(a, b) : Object.is(a[key], b[key]));

/** One piece (or stack) row of the Pieces panel. */
const PieceTreeItem = memo(function PieceTreeItem({ row, active, target, renaming, pieces, players, stacks, components, labels, watchers, seat, gameMaster, readOnly, masterOnly, events }: RowProps) {
  const item = row.item;
  // The saved project: whether a row's order lock (or lock) covers this seat, by its own setting or a piece holding it.
  const orderLocked = covers(item, pieces, 'orderLock', seat);
  const pieceLocked = covers(item, pieces, 'lock', seat);
  // Hidden from you: red in game master mode, faded while selected otherwise; hidden from anyone: the eye icon.
  const hiddenFrom = (watcher: string | undefined) => covers(item, pieces, 'hide', watcher);
  const hiddenFromYou = hiddenFrom(seat);
  const hidden = hiddenFromYou || watchers.some(hiddenFrom);
  // In a seat's hand (listed in game master mode only).
  const held = row.held;
  const empty = item.empty && !row.member ? item.empty : undefined;
  const rowProps = {
    role: 'treeitem', 'aria-level': row.depth + 1, 'aria-selected': active,
    'aria-expanded': row.children > 0 || row.count > 1 ? row.expanded : undefined,
    className: `layer-tree-row playground-piece${empty ? ' piece-group' : ''}${row.combined ? ` combined-${row.combined}` : ''}${active ? ' active' : ''}${hiddenFromYou ? gameMaster ? ' gm-hidden' : ' hidden-kept' : ''}${held ? ' in-hand' : ''}${target === 'inside' ? ' group-drop-target' : target ? ` piece-drop-${target}` : ''}`,
    style: { paddingLeft: 8 + row.depth * 14 },
    onDragOver: (event: DragEvent) => events.current.over(event, row), onDrop: (event: DragEvent) => events.current.drop(event, row),
  };
  const dragProps = readOnly || orderLocked || row.member || row.held ? {} : {
    draggable: true,
    onDragStart: (event: DragEvent) => events.current.dragStart(event, row),
    onDragEnd: () => events.current.dragEnd(),
  };
  // A bag lists as the bag (with what it holds as its members), never as the piece on top.
  const bag = !row.member && item.stack ? stacks?.find(record => record.id === item.stack && record.bag) : undefined;
  const component = bag ? components.get(bag.bag!) : components.get(item.componentId);
  const variant = bag || empty ? undefined : labels[item.componentId]?.[item.row];
  const name = empty ? empty.name : `${bag ? 'Bag: ' : ''}${component?.name ?? 'Missing component'}${row.member || row.count === 1 ? variant ? ` · ${variant}` : '' : ''}`;
  const hand = held ? item.holder === seat ? 'your hand' : `${players.find(player => player.id === item.holder)?.name ?? 'a removed seat'}’s hand` : '';
  const combinedText = row.combined === 'root' ? ', combined' : row.combined === 'part' ? ', part of a combined piece' : '';
  const disclosure = row.count > 1
    ? <button className="tree-disclosure" aria-label={`${row.expanded ? 'Collapse' : 'Expand'} ${component?.name ?? 'stack'} stack`} onClick={() => events.current.toggleStack(row.key)}>
      {row.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
    </button>
    : row.children > 0
    ? <button className="tree-disclosure" aria-label={`${row.expanded ? 'Collapse' : 'Expand'} ${name}`} onClick={() => events.current.toggleChildren(item.id)}>
      {row.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
    </button>
    : <span className="tree-disclosure-spacer" aria-hidden="true" />;
  if (empty) {
    const scope = (kind: AccessKind) => scopeOf(item, kind);
    return <div {...rowProps}>
      {disclosure}
      {renaming ? <GroupNameEditor name={name} label="Empty piece name" onDone={next => {
        events.current.rename(undefined);
        if (next && next !== name) void events.current.dispatch({ type: 'renameEmpty', id: item.id, name: next });
      }} /> : <button className={`layer-row ${active ? 'active' : ''}`} aria-pressed={active} title={`${name} · Empty piece · Double-click to rename${orderLocked ? ' · Its order is locked' : ''}`}
        aria-label={`Empty piece ${name}, holding ${row.children} piece${row.children === 1 ? '' : 's'}${combinedText}${hidden ? ', hidden' : ''}${pieceLocked ? ', locked' : ''}${orderLocked ? ', order locked' : ''}`} {...dragProps}
        onClick={event => events.current.select(row, event)} onDoubleClick={() => { if (!readOnly) events.current.rename(item.id); }}
        data-row-key={row.key} onKeyDown={event => { if (event.key === 'F2' && !readOnly) { event.preventDefault(); events.current.rename(item.id); } else events.current.keyDown(event, row); }}>
        {item.combine ? <Combine size={14} /> : row.expanded ? <FolderOpen size={14} /> : <Folder size={14} />}<span>{name}</span>
        <small className="playground-piece-count">{row.children}</small>
      </button>}
      {/* Combining makes what it holds one piece with it: they move, turn, flip and go into hands and stacks together. */}
      <button className={`group-lock group-combine${item.combine ? ' is-locked' : ''}`} aria-pressed={!!item.combine} disabled={readOnly}
        aria-label={`${item.combine ? 'Separate' : 'Combine'} ${name}`}
        title={item.combine ? 'Separate: what it holds can be picked on its own again' : 'Combine: what it holds is one piece with it, in hands, stacks and bags too'}
        onClick={() => void events.current.dispatch({ type: 'pieceFamily', ids: [item.id], combine: !item.combine })}>
        <Combine size={13} />
      </button>
      {/* Hiding it hides everything it holds without changing each piece's own hiding. */}
      <button className={`group-lock group-hide${scopeActive(scope('hide')) ? ' is-locked' : ''}${item.hidden ? '' : ' partly'}`} aria-pressed={!!item.hidden} disabled={readOnly}
        aria-label={`${item.hidden ? 'Unhide' : 'Hide'} ${name}`} aria-disabled={!!masterOnly('hide') || undefined}
        title={`${masterOnly('hide') || (item.hidden ? 'Unhide: show what it holds again (pieces hidden on their own stay hidden)' : 'Hide: hide everything it holds from everyone')} · Hidden from: ${scopeSummary(scope('hide'), players)}`}
        onClick={() => events.current.hidePiece(item.id, !item.hidden)}>
        {scopeActive(scope('hide')) ? <EyeOff size={13} /> : <Eye size={13} />}
      </button>
      {/* Its own lock holds everything it holds in place without changing each piece's lock. */}
      {/* Each button switches its lock for everyone (choose seats in the Selection tab); one set for some seats only stays shown. */}
      <button className={`group-lock${scopeActive(scope('lock')) ? ' is-locked' : ''}${item.locked ? '' : ' partly'}`} aria-pressed={!!item.locked} disabled={readOnly}
        aria-label={`${item.locked ? 'Unlock' : 'Lock'} ${name}`} aria-disabled={!!masterOnly('lock') || undefined}
        title={`${masterOnly('lock') || (item.locked ? 'Unlock: what it holds can move again (pieces locked on their own stay locked)' : 'Lock: hold it and everything it holds in place')} · Locked for: ${scopeSummary(scope('lock'), players)}`}
        onClick={() => void events.current.dispatch({ type: 'move', ids: [item.id], patch: { locked: !item.locked, lockPlayers: [] } })}>
        {scopeActive(scope('lock')) ? <LockKeyhole size={13} /> : <UnlockKeyhole size={13} />}
      </button>
      {/* Its order lock keeps it and what it holds in their places in this list (and the table order). */}
      <button className={`group-lock group-order-lock${scopeActive(scope('orderLock')) ? ' is-locked' : ''}${item.orderLocked ? '' : ' partly'}`} aria-pressed={!!item.orderLocked} disabled={readOnly}
        aria-label={`${item.orderLocked ? 'Unlock order of' : 'Lock order of'} ${name}`} aria-disabled={!!masterOnly('orderLock') || undefined}
        title={`${masterOnly('orderLock') || (item.orderLocked ? 'Unlock order: it and what it holds can be reordered and moved into other pieces again' : 'Lock order: keep it and what it holds in their places in this list')} · Order locked for: ${scopeSummary(scope('orderLock'), players)}`}
        onClick={() => void events.current.dispatch({ type: 'move', ids: [item.id], patch: { orderLocked: !item.orderLocked, orderLockPlayers: [] } })}>
        <ListOrdered size={13} />
      </button>
    </div>;
  }
  return <div {...rowProps}>
    {disclosure}
    <button className={`layer-row ${active ? 'active' : ''}`} aria-pressed={active} {...dragProps}
      title={`${name}${held ? ` · In ${hand}: played back onto the table, it returns to its parent with its settings` : ''}${row.combined === 'root' ? ' · Combined with what it holds' : row.combined === 'part' ? ' · Part of a combined piece' : ''}${orderLocked ? ' · Its order is locked' : ''}`}
      aria-label={`${name}${held ? `, in ${hand}` : ''}${row.count > 1 ? `, stack of ${row.count}` : ''}${row.children ? `, holding ${row.children} piece${row.children === 1 ? '' : 's'}` : ''}${combinedText}${hidden ? ', hidden' : ''}${pieceLocked ? ', locked' : ''}${orderLocked ? ', order locked' : ''}${item.underGrids ? ', under the grids' : ''}`} onClick={event => events.current.select(row, event)}
      data-row-key={row.key} onKeyDown={event => events.current.keyDown(event, row)}>
      {row.combined === 'root' ? <Combine size={14} /> : kindIcon(component)}<span>{name}</span>
      {row.count > 1 && <small className="playground-piece-count">{row.count}</small>}
      {held && <Hand size={11} className="playground-piece-lock playground-piece-held" aria-hidden="true" />}
      {item.underGrids && <Grid3x3 size={11} className="playground-piece-lock playground-piece-under" aria-hidden="true" />}
      {hidden && <EyeOff size={11} className="playground-piece-lock playground-piece-hidden" aria-hidden="true" />}

      {orderLocked && <ListOrdered size={11} className="playground-piece-lock" aria-hidden="true" />}
      {pieceLocked && <LockKeyhole size={11} className="playground-piece-lock" aria-hidden="true" />}
    </button>
  </div>;
}, sameRowProps);

export function GroupNameEditor({ name, onDone, label = 'Group name' }: { name: string; onDone: (name?: string) => void; label?: string }) {
  const [value, setValue] = useState(name);
  const finished = useRef(false);
  const finish = (next?: string) => { if (!finished.current) { finished.current = true; onDone(next); } };
  return <input className="group-name-input" aria-label={label} autoFocus maxLength={100} value={value}
    onFocus={event => event.currentTarget.select()} onChange={event => setValue(event.target.value)}
    onBlur={() => finish(value.trim())}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Enter') finish(value.trim());
      else if (event.key === 'Escape') finish();
    }} />;
}
