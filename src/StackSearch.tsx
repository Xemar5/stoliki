import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, FlipHorizontal2, LayoutGrid, LayoutList, Maximize2, Minimize2, Search } from 'lucide-react';
import { ComponentThumbnail } from './ComponentView';
import { visibleBack, type Command, type Component, type Instance } from './domain';
import { Modal, Toggle } from './ui';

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
 * Inside a stack: its pieces from bottom to top, to search, reorder or draw one. Flippable pieces can be turned over
 * here to see their other side (all of them with **Show the other side**, the stack's setting, or one at a time with F
 * or their flip button); the pieces in the stack stay as they are.
 */
export function StackSearch({ items, components, componentOf, viewer, drawable, flipAll, onFlipAll, dispatch, actor, onClose }: {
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
  // F turns over the flippable piece under the pointer, or the one whose controls have focus (not while typing).
  const pointed = useRef<string | undefined>(undefined);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 'f') return;
      const target = e.target as HTMLElement;
      if (target.closest('input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable]:not([contenteditable="false"])')) return;
      const id = pointed.current ?? target.closest<HTMLElement>('[data-turn]')?.dataset.turn;
      if (id) { e.preventDefault(); turn(id); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const byId = new Map(components.map(c => [c.id, c]));
  const comps = new Map(items.map(i => [i.id, componentOf?.(i) ?? byId.get(i.componentId)]));
  const grid = view.view === 'grid';
  const box = grid ? view.fullscreen ? 180 : 108 : view.fullscreen ? 64 : 43;
  const flippable = items.some(i => comps.get(i.id)?.flippable);
  const needle = query.toLowerCase();
  return <Modal title="Inside the stack" wide fullscreen={view.fullscreen} onClose={onClose}
    subtitle={`Search, draw a specific card, or reorder from bottom to top.${flippable ? ' Press F over a piece (or use its flip button) to see its other side, just here.' : ''}`}>
    <div className={`stack-search ${grid ? 'grid' : 'list'}`}>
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
      <div className="stack-search-list" style={{ '--tile': `${box + 24}px`, '--tile-box': `${box}px` } as CSSProperties}>
        {!items.length && <p className="empty-note">Every card has found a hand. This stack is empty.</p>}
        {items.map((i, index, all) => {
          const comp = comps.get(i.id)!;
          const name = comp.rows[i.row]?.name ?? comp.name;
          if (!`${name} ${comp.name}`.toLowerCase().includes(needle)) return null;
          const reorder = (offset: number) => { const ids = all.map(i => i.id); [ids[index], ids[index + offset]] = [ids[index + offset], ids[index]]; void dispatch({ type: 'reorder', ids: i.stackReversed ? ids.reverse() : ids }); };
          const draw = () => {
            const ids = all.map(item => item.id).filter(id => id !== i.id); ids.push(i.id);
            if (i.stack) void dispatch({ type: 'reorder', ids: i.stackReversed ? ids.reverse() : ids }).then(ok => { if (ok) void dispatch({ type: 'draw', id: i.id, playerId: actor }); });
            else void dispatch({ type: 'draw', id: i.id, playerId: actor });
          };
          // The side shown: the one up in the stack, or the other for a flippable piece turned over here.
          const back = visibleBack(i) !== (!!comp.flippable && allTurned !== turned.includes(i.id));
          const hover = comp.flippable ? { 'data-turn': i.id, onPointerEnter: () => { pointed.current = i.id; }, onPointerLeave: () => { if (pointed.current === i.id) pointed.current = undefined; } } : {};
          const face = <div className={`stack-search-face${comp.flippable ? ' turnable' : ''}`} title={comp.flippable ? 'Click or press F to see its other side' : undefined}
            onClick={comp.flippable ? () => turn(i.id) : undefined}><ComponentThumbnail component={comp} components={components} row={i.row} back={back} width={fitWidth(comp, box)} piece={i.id} inputs={i.inputs} /></div>;
          const flip = comp.flippable && <button type="button" className="icon-button" aria-label={`Turn ${name} over`} title="See its other side, just here (F); it stays as it is in the stack" onClick={() => turn(i.id)}><FlipHorizontal2 size={16} /></button>;
          const down = <button type="button" className="icon-button" aria-label={`Move ${name} down`} disabled={viewer || !index || !i.stack} onClick={() => reorder(-1)}>{grid ? <ChevronLeft size={16} /> : <ArrowDown size={16} />}</button>;
          const up = <button type="button" className="icon-button" aria-label={`Move ${name} up`} disabled={viewer || index === all.length - 1 || !i.stack} onClick={() => reorder(1)}>{grid ? <ChevronRight size={16} /> : <ArrowUp size={16} />}</button>;
          const take = <button type="button" className="button" disabled={viewer || !drawable || !comp.hand} onClick={draw}>Draw</button>;
          const where = index === all.length - 1 ? 'Top of stack' : `Position ${index + 1}`;
          return grid
            ? <div className="stack-search-tile" key={i.id} {...hover}>{face}<strong title={name}>{name}</strong><small>{where}</small><div className="stack-search-tile-actions">{down}{flip}{up}{take}</div></div>
            : <div className="stack-search-row" key={i.id} {...hover}>{face}<div><strong>{name}</strong><small>{where} · {comp.name}</small></div>{flip}{down}{up}{take}</div>;
        })}
      </div>
    </div>
  </Modal>;
}
