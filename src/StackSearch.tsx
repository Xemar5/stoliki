import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { FlipHorizontal2, GripVertical, LayoutGrid, LayoutList, Maximize2, Minimize2, Search } from 'lucide-react';
import { ComponentThumbnail } from './ComponentView';
import { visibleBack, type Command, type Component, type Instance } from './domain';
import { PiecePreview } from './PiecePreview';
import { hoverPreviewSize } from './playgroundPreview';
import { Modal, Toggle } from './ui';
import { cssPx } from './uiScale';
import './stackSearch.css';

type SearchView = { view: 'list' | 'grid'; fullscreen: boolean };
const VIEW_KEY = 'tablecraft.stackSearchView.v1';
/** The search's view and size, remembered in this browser. */
function storedView(): SearchView {
  try {
    const saved = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') as Partial<SearchView>;
    return { view: saved.view === 'grid' ? 'grid' : 'list', fullscreen: saved.fullscreen === true };
  } catch { return { view: 'list', fullscreen: false }; }
}
/** The width that fits a component's thumbnail in a square `box`, keeping its shape. */
const fitWidth = (component: Component, box: number) => Math.min(box, box * component.width / component.height);

/**
 * Inside a stack: its pieces from bottom to top, to search, reorder (drag a piece, or its handle's arrow keys) or draw
 * one. Flippable pieces can be turned over here to see their other side (all of them with **Show the other side**, the
 * stack's setting, or one at a time with F or their flip button); the pieces in the stack stay as they are. Hovering a
 * piece previews it at the side, and Z shows it fullscreen, where Shift+Q/E steps through the pieces shown.
 */
export function StackSearch({ items, components, componentOf, viewer, drawable, flipAll, onFlipAll, dispatch, actor, onClose, previewScale = 1 }: {
  /** The stack's pieces on the table, bottom to top. */
  items: Instance[]; components: Component[];
  /** A piece's component as its bindings set it (see pieceComponent); its own component when left out. */
  componentOf?: (item: Instance) => Component | undefined;
  /** A viewer only looks: no reordering or drawing. */
  viewer: boolean;
  /** Whether pieces can be drawn into a hand here (a seat, and hands on); each component must allow it too. */
  drawable: boolean;
  /** The stack's setting: whether searching it shows flippable pieces turned over. */
  flipAll: boolean;
  /** Changes the stack's setting; without it (a viewer), the switch is only for this search. */
  onFlipAll?: (flip: boolean) => Promise<boolean>;
  dispatch: (command: Command) => Promise<boolean>;
  actor: string;
  onClose: () => void;
  /** The hover preview's size, as a factor of its default (the Hover preview size setting), for the piece preview. */
  previewScale?: number;
}) {
  const [query, setQuery] = useState('');
  const [view, setView] = useState(storedView);
  const choose = (patch: Partial<SearchView>) => setView(current => {
    const next = { ...current, ...patch };
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(next)); } catch { /* the choice just isn't remembered */ }
    return next;
  });
  // Pieces turned over one by one, and this search's own choice to turn them all (when it can't change the stack's).
  const [turned, setTurned] = useState<string[]>([]);
  const [ownFlipAll, setOwnFlipAll] = useState<boolean>();
  const allTurned = ownFlipAll ?? flipAll;
  const setAllTurned = (flip: boolean) => {
    if (!onFlipAll) { setOwnFlipAll(flip); return; }
    setOwnFlipAll(undefined);
    void onFlipAll(flip).then(ok => { if (!ok) setOwnFlipAll(flip); });
  };
  const turn = (id: string) => setTurned(ids => ids.includes(id) ? ids.filter(other => other !== id) : [...ids, id]);
  // The piece under the pointer, previewed at the side away from it (left when the pointer is in the right half).
  const [hovered, setHovered] = useState<{ id: string; left: boolean }>();
  const hover = (id: string, x: number) => setHovered(current => {
    const left = x > window.innerWidth / 2;
    return current?.id === id && current.left === left ? current : { id, left };
  });
  // The piece shown fullscreen (Z), and the pointer's last position, so each piece stepped to pans as the last one did.
  const [full, setFull] = useState<string>();
  const closeFull = () => setFull(undefined);
  const lastPointer = useRef<{ x: number; y: number }>(undefined);
  // The piece being dragged to a new place, and where it would go.
  const [drag, setDrag] = useState<string>();
  const [drop, setDrop] = useState<{ id: string; position: 'before' | 'after' }>();
  const refocus = useRef<string>(undefined);
  const list = useRef<HTMLDivElement>(null);

  const byId = new Map(components.map(c => [c.id, c]));
  const comps = new Map(items.map(i => [i.id, componentOf?.(i) ?? byId.get(i.componentId)]));
  const grid = view.view === 'grid';
  const box = grid ? view.fullscreen ? 180 : 108 : view.fullscreen ? 64 : 43;
  const flippable = items.some(i => comps.get(i.id)?.flippable);
  const needle = query.toLowerCase();
  const nameOf = (i: Instance) => { const comp = comps.get(i.id)!; return comp.rows[i.row]?.name ?? comp.name; };
  // The pieces the search shows, bottom to top.
  const shown = items.filter(i => { const comp = comps.get(i.id); return !!comp && `${nameOf(i)} ${comp.name}`.toLowerCase().includes(needle); });
  // The side shown: the one up in the stack, or the other for a flippable piece turned over here.
  const backOf = (i: Instance) => visibleBack(i) !== (!!comps.get(i.id)?.flippable && allTurned !== turned.includes(i.id));
  const reorderable = !viewer && items.length > 1 && items.every(i => i.stack);

  // F turns over the flippable piece under the pointer, or the one whose controls have focus; Z shows it fullscreen
  // (not while typing).
  const live = useRef({ hovered, comps });
  live.current = { hovered, comps };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key !== 'f' && key !== 'z') return;
      const target = e.target as HTMLElement;
      if (target.closest('input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable]:not([contenteditable="false"])')) return;
      const id = live.current.hovered?.id ?? target.closest<HTMLElement>('[data-piece]')?.dataset.piece;
      if (!id) return;
      if (key === 'f') { if (live.current.comps.get(id)?.flippable) { e.preventDefault(); turn(id); } }
      else if (!e.repeat) { e.preventDefault(); setFull(id); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  /** Moves a piece before or after another, as the stack's order (bottom to top) shows them. */
  const move = (id: string, targetId: string, position: 'before' | 'after') => {
    const ids = items.map(item => item.id).filter(other => other !== id);
    ids.splice(ids.indexOf(targetId) + (position === 'after' ? 1 : 0), 0, id);
    if (ids.every((other, index) => other === items[index].id)) return;
    void dispatch({ type: 'reorder', ids: items[0].stackReversed ? ids.reverse() : ids });
  };
  // A piece moved with its handle's arrow keys keeps the focus once the stack has its new order.
  useEffect(() => {
    if (!refocus.current) return;
    list.current?.querySelector<HTMLElement>(`[data-reorder="${CSS.escape(refocus.current)}"]`)?.focus();
    refocus.current = undefined;
  }, [items]);
  // The list reorders up and down; the grid across (the left and right halves of a tile).
  const dropSide = (e: DragEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return (grid ? e.clientX < rect.left + rect.width / 2 : e.clientY < rect.top + rect.height / 2) ? 'before' as const : 'after' as const;
  };
  const endDrag = () => { setDrag(undefined); setDrop(undefined); };
  const dragProps = (i: Instance) => !reorderable ? {} : {
    draggable: true,
    onDragStart: (e: DragEvent<HTMLDivElement>) => { e.dataTransfer.setData('text/plain', i.id); e.dataTransfer.effectAllowed = 'move'; setDrag(i.id); setHovered(undefined); },
    onDragEnd: endDrag,
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!drag || drag === i.id) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      const position = dropSide(e);
      if (drop?.id !== i.id || drop.position !== position) setDrop({ id: i.id, position });
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDrop(current => current?.id === i.id ? undefined : current);
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      if (!drag) return;
      e.preventDefault();
      if (drag !== i.id) move(drag, i.id, dropSide(e));
      endDrag();
    },
  };

  const previewed = hovered && !drag && !full ? shown.find(i => i.id === hovered.id) : undefined;
  const fullIndex = shown.findIndex(i => i.id === full);
  const fullItem = shown[fullIndex], fullComp = fullItem && comps.get(fullItem.id);
  return <Modal title="Inside the stack" wide fullscreen={view.fullscreen} onClose={onClose}
    subtitle={`Search, draw a specific card, or drag to reorder from bottom to top. Hover a piece to preview it, and press Z for fullscreen.${flippable ? ' Press F over a piece (or use its flip button) to see its other side, just here.' : ''}`}>
    <div className={`stack-search ${grid ? 'grid' : 'list'}`} onPointerMove={e => { lastPointer.current = { x: e.clientX, y: e.clientY }; }}>
      <div className="stack-search-tools">
        <div className="search-input"><Search size={16} /><input placeholder="Find a component..." aria-label="Find a component" value={query} onChange={e => setQuery(e.target.value)} /></div>
        <div className="stack-search-options">
          {flippable && <Toggle label="Show the other side" checked={allTurned} onChange={setAllTurned} />}
          <span className="library-views" role="radiogroup" aria-label="Stack view">{([['list', 'List view', LayoutList], ['grid', 'Grid view', LayoutGrid]] as const).map(([value, label, Icon]) =>
            <button key={value} type="button" role="radio" aria-checked={view.view === value} aria-label={label} title={label} className={view.view === value ? 'active' : ''} onClick={() => choose({ view: value })}><Icon size={15} /></button>)}</span>
          <button type="button" className="icon-button" aria-pressed={view.fullscreen} aria-label="Full screen" title={view.fullscreen ? 'Leave full screen' : 'Full screen'}
            onClick={() => choose({ fullscreen: !view.fullscreen })}>{view.fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
        </div>
      </div>
      <div ref={list} className="stack-search-list" style={{ '--tile': `${box + 24}px`, '--tile-box': `${box}px` } as CSSProperties}>
        {!items.length && <p className="empty-note">Every card has found a hand. This stack is empty.</p>}
        {shown.map(i => {
          const index = items.indexOf(i), all = items;
          const comp = comps.get(i.id)!;
          const name = nameOf(i);
          const draw = () => {
            const ids = all.map(item => item.id).filter(id => id !== i.id); ids.push(i.id);
            if (i.stack) void dispatch({ type: 'reorder', ids: i.stackReversed ? ids.reverse() : ids }).then(ok => { if (ok) void dispatch({ type: 'draw', id: i.id, playerId: actor }); });
            else void dispatch({ type: 'draw', id: i.id, playerId: actor });
          };
          const back = backOf(i);
          const pointer = {
            'data-piece': i.id,
            onPointerEnter: (e: PointerEvent) => hover(i.id, e.clientX),
            onPointerMove: (e: PointerEvent) => hover(i.id, e.clientX),
            onPointerLeave: () => setHovered(current => current?.id === i.id ? undefined : current),
          };
          const className = `${drag === i.id ? ' dragging' : ''}${drop?.id === i.id ? ` stack-search-drop-${drop.position}` : ''}`;
          const face = <div className={`stack-search-face${comp.flippable ? ' turnable' : ''}`} title={comp.flippable ? 'Click or press F to see its other side' : undefined}
            onClick={comp.flippable ? () => turn(i.id) : undefined}><ComponentThumbnail component={comp} components={components} row={i.row} back={back} width={fitWidth(comp, box)} piece={i.id} inputs={i.inputs} /></div>;
          const flip = comp.flippable && <button type="button" className="icon-button" aria-label={`Turn ${name} over`} title="See its other side, just here (F); it stays as it is in the stack" onClick={() => turn(i.id)}><FlipHorizontal2 size={16} /></button>;
          // The handle shows the piece can be dragged, and moves it with the arrow keys.
          const grip = reorderable && <button type="button" className="icon-button stack-search-grip" data-reorder={i.id} aria-label={`Reorder ${name}`}
            title="Drag to reorder; use the arrow keys when focused" onKeyDown={e => {
              const earlier = e.key === 'ArrowUp' || e.key === 'ArrowLeft', later = e.key === 'ArrowDown' || e.key === 'ArrowRight';
              if (!earlier && !later) return;
              e.preventDefault();
              const target = all[index + (earlier ? -1 : 1)];
              if (target) { refocus.current = i.id; move(i.id, target.id, earlier ? 'before' : 'after'); }
            }}><GripVertical size={14} /></button>;
          const take = <button type="button" className="button" disabled={viewer || !drawable || !comp.hand} onClick={draw}>Draw</button>;
          const where = index === all.length - 1 ? 'Top of stack' : `Position ${index + 1}`;
          return grid
            ? <div className={`stack-search-tile${className}`} key={i.id} {...pointer} {...dragProps(i)}>{grip}{face}<strong title={name}>{name}</strong><small>{where}</small><div className="stack-search-tile-actions">{flip}{take}</div></div>
            : <div className={`stack-search-row${className}`} key={i.id} {...pointer} {...dragProps(i)}>{grip}{face}<div className="stack-search-name"><strong>{name}</strong><small>{where} · {comp.name}</small></div>{flip}{take}</div>;
        })}
      </div>
      {previewed && <StackPiecePreview item={previewed} component={comps.get(previewed.id)!} components={components} name={nameOf(previewed)}
        back={backOf(previewed)} left={hovered!.left} flippable={!!comps.get(previewed.id)?.flippable} reorderable={reorderable} scale={previewScale} />}
      {/* The search shows either side of a piece already, so its fullscreen view can turn any piece over. */}
      {fullItem && fullComp && <PiecePreview key={fullItem.id} item={{ ...fullItem, flipped: backOf(fullItem), stackReversed: false }} component={fullComp}
        components={components} actor={actor} viewer={false} pointer={lastPointer.current} onClose={closeFull}
        stack={{ position: fullIndex, count: shown.length, onStep: delta => setFull(shown[Math.max(0, Math.min(shown.length - 1, fullIndex + delta))].id) }} />}
    </div>
  </Modal>;
}

/** The hovered piece, larger, at the side of the window away from the pointer; it never takes the pointer. */
function StackPiecePreview({ item, component, components, name, back, left, flippable, reorderable, scale }: {
  item: Instance; component: Component; components: Component[]; name: string; back: boolean;
  /** Shown at the left of the window (the pointer is in its right half). */
  left: boolean; flippable: boolean; reorderable: boolean;
  /** Its size, as a factor of the default, as the table's hover preview takes it (fitted to the window). */
  scale: number;
}) {
  const rows = 1 + (flippable ? 1 : 0) + (reorderable ? 1 : 0);
  const size = hoverPreviewSize(scale, component.height / component.width, { width: cssPx(window.innerWidth), height: cssPx(window.innerHeight) }, 44 + rows * 18);
  return createPortal(<div className="stack-search-preview" role="img" aria-label={`Preview ${name}`} data-side={left ? 'left' : 'right'}
    style={{ width: size.width, ...left ? { left: 16 } : { right: 16 } }}>
    <ComponentThumbnail component={component} components={components} row={item.row} back={back} width={size.art} piece={item.id} inputs={item.inputs} />
    <strong>{name}</strong>
    <table className="preview-shortcuts" aria-hidden="true"><tbody>
      {flippable && <tr><th scope="row">Turn over, just here</th><td><kbd>F</kbd></td></tr>}
      <tr><th scope="row">Fullscreen preview</th><td><kbd>Z</kbd></td></tr>
      {reorderable && <tr><th scope="row">Reorder</th><td>Drag</td></tr>}
    </tbody></table>
  </div>, document.body);
}
