import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Check, ChevronDown, Dices, Download, FileArchive, FolderPlus, GripVertical, HardDrive, History as HistoryIcon, LayoutGrid, LayoutList, Link2, ListChecks, LoaderCircle, Pencil, Play, Plus, RadioTower, Search, Trash2, TriangleAlert, Upload, Users, X } from 'lucide-react';
import { ComponentThumbnail } from './ComponentView';
import { type Project } from './domain';
import { GAME_PROJECTS, type GameProjectId } from './gameProjects';
import { emptyHistory, type History } from './projectHistory';
import { ProjectProgressBar, type ProgressView } from './ProjectProgress';
import './newProject.css';
import './home.css';
import { Field, Modal } from './ui';
import { DescriptionField, ProjectPreview } from './projectLook';
import { ProjectSettings, type ProjectInfo } from './ProjectSettings';
import { RoomsWindow } from './RoomList';
import { browserStorage, formatSize, projectStorageSize } from './storageUsage';
import { useCompactLayout } from './compactLayout';
import { dropIndex, moved, selectionToDelete, type ImportOutcome } from './homeBatch';

/** Where this browser remembers whether Home lists projects or shows them as a grid of tiles. */
const HOME_VIEW_KEY = 'tablecraft.home-view';
type HomeView = 'list' | 'grid';
function storedView(): HomeView {
  try { return localStorage.getItem(HOME_VIEW_KEY) === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
}
/** Whether a project matches a search: its name, description or one of its components' names contains the words. */
export function projectMatches(project: Pick<Project, 'name' | 'description' | 'components'>, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = [project.name, project.description, ...project.components.map(component => component.name)].join('\n').toLowerCase();
  return words.every(word => text.includes(word));
}

/**
 * Import projects, with a dropdown for the other sources: the button imports Stoliki ZIPs as it always did, and its
 * arrow also offers Tabletop Simulator saves and mods (the TTS window, src/TtsImport.tsx).
 */
function ImportButton({ onImport, onImportTts }: { onImport: () => void; onImportTts: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!(event.target instanceof Node && root.current?.contains(event.target))) setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus());
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  const choose = (action: () => void) => { setOpen(false); action(); };
  return <div className="home-import" ref={root} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); root.current?.querySelector<HTMLButtonElement>('.home-import-more')?.focus(); }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && open) {
      event.preventDefault();
      const items = [...menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []];
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
  }}>
    <button className="button home-import-main" onClick={onImport} title="Import Stoliki project ZIPs (.stoliki.zip): pick several to import them in an order you choose"><Upload size={16} /> Import projects</button>
    <button className="button home-import-more" aria-label="More ways to import" title="More ways to import" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}><ChevronDown size={14} /></button>
    {open && <div ref={menu} className="header-menu-list home-import-menu" role="menu" aria-label="Import projects from">
      <button type="button" role="menuitem" onClick={() => choose(onImport)}><span className="header-menu-icon" aria-hidden="true"><FileArchive size={15} /></span><span className="header-menu-label">Stoliki projects (.zip)…</span><span /></button>
      <button type="button" role="menuitem" onClick={() => choose(onImportTts)}><span className="header-menu-icon" aria-hidden="true"><Dices size={15} /></span><span className="header-menu-label">Tabletop Simulator saves and mods…</span><span /></button>
    </div>}
  </div>;
}

/**
 * Several project ZIPs picked at once, imported one at a time from the top, each once the one before has finished (each
 * file's projects go to the top of Home, so the order is theirs there too). Browsers hand picked files over in their file
 * picker's order, not the order they were picked in, so the window shows that order to be changed before importing. A file
 * that fails doesn't stop the ones after it: each row says how its file went, and the window stays open until closed.
 */
function ImportQueue({ files, onImport, onClose }: {
  files: File[]; onClose: () => void;
  onImport: (files: File[], report: (index: number, outcome: ImportOutcome) => void) => Promise<void>;
}) {
  // Indexes into `files`, in the order they'll be imported.
  const [order, setOrder] = useState(() => files.map((_, index) => index));
  const [outcomes, setOutcomes] = useState<(ImportOutcome | undefined)[]>();
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const rowOf = (key: number) => list.current?.querySelector<HTMLElement>(`[data-file="${key}"]`);
  // The file being dragged: where its row was taken (from the row's top) and where the pointer is now.
  const drag = useRef<{ key: number; grab: number; y: number }>(undefined);
  const [dragging, setDragging] = useState<number>();
  const stopDrag = useRef<() => void>(undefined);
  // A file moved with its grip's arrow keys keeps the focus once the list has its new order.
  const refocus = useRef<number>(undefined);
  // The dragged row follows the pointer, between the places it moves to as it passes the middle of the rows around it.
  const follow = () => {
    const taken = drag.current, row = taken && rowOf(taken.key);
    if (!row) return;
    row.style.transform = '';
    row.style.transform = `translateY(${taken.y - taken.grab - row.getBoundingClientRect().top}px)`;
  };
  useLayoutEffect(() => {
    follow();
    if (refocus.current !== undefined) rowOf(refocus.current)?.querySelector<HTMLElement>('.home-import-grip')?.focus();
    refocus.current = undefined;
  }, [order]);
  useEffect(() => () => stopDrag.current?.(), []);
  const take = (event: ReactPointerEvent<HTMLLIElement>, key: number) => {
    if (outcomes || event.button !== 0 || drag.current) return;
    const target = event.target as Element, grip = target.closest('.home-import-grip');
    // A finger drags by the grip, so the list still scrolls under it elsewhere; a mouse anywhere on the row but its ✕.
    if (event.pointerType === 'touch' ? !grip : !grip && target.closest('button')) return;
    event.preventDefault();
    drag.current = { key, grab: event.clientY - event.currentTarget.getBoundingClientRect().top, y: event.clientY };
    setDragging(key); setNote('');
    const pointer = event.pointerId;
    const move = (e: PointerEvent) => {
      const taken = drag.current, box = list.current;
      if (e.pointerId !== pointer || !taken || !box) return;
      taken.y = e.clientY;
      // Near the list's top or bottom it scrolls, when it has more files than it shows.
      const edges = box.getBoundingClientRect();
      if (e.clientY < edges.top + 24) box.scrollTop -= 12; else if (e.clientY > edges.bottom - 24) box.scrollTop += 12;
      const rows = [...box.querySelectorAll<HTMLElement>('[data-file]')], self = rowOf(key)!;
      const middle = e.clientY - taken.grab + self.offsetHeight / 2;
      const to = dropIndex(rows.filter(row => row !== self).map(row => { const r = row.getBoundingClientRect(); return r.top + r.height / 2; }), middle);
      setOrder(current => current.indexOf(key) === to ? current : moved(current, current.indexOf(key), to));
      follow();
    };
    const stop = (e?: PointerEvent) => {
      if (e && e.pointerId !== pointer) return;
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop);
      const row = rowOf(key);
      if (row) row.style.transform = '';
      drag.current = undefined; stopDrag.current = undefined; setDragging(undefined);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', stop); window.addEventListener('pointercancel', stop);
    stopDrag.current = stop;
  };
  // Up and Down on a file's grip move it a place, and say where it is now.
  const step = (event: ReactKeyboardEvent, index: number) => {
    const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (!by) return;
    event.preventDefault();
    const to = index + by;
    if (to < 0 || to >= order.length) return;
    refocus.current = order[index];
    setOrder(moved(order, index, to));
    setNote(`${files[order[index]].name} is now ${to + 1} of ${order.length}.`);
  };
  const start = async () => {
    setRunning(true); setOutcomes(order.map(() => undefined));
    try { await onImport(order.map(index => files[index]), (index, outcome) => setOutcomes(current => current?.map((item, n) => n === index ? outcome : item))); }
    finally { setRunning(false); }
  };
  const finished = !running && !!outcomes;
  const failures = outcomes?.filter(outcome => outcome?.state === 'failed').length ?? 0;
  const current = outcomes?.findIndex(outcome => outcome?.state === 'importing') ?? -1;
  // It can't close while files are importing: the rest would still import, with nothing showing how they went.
  const close = () => { if (!running) onClose(); };
  return <Modal title="Import projects" subtitle="One file at a time, from the top, each once the one before has finished. Each file’s projects go to the top of your projects, so the last file’s end up first." onClose={close}>
    <div className="home-import-queue">
      {!outcomes && <p className="home-import-note">Your browser lists the files in its own order, which may not be the order you picked them in: drag them into the order you want. If a file can’t be imported, the ones after it still are.</p>}
      <ol ref={list} className={dragging === undefined ? undefined : 'dragging'} aria-label="Files to import, in order">{order.map((key, index) => {
        const file = files[key], outcome = outcomes?.[index];
        const state = outcome?.state ?? (outcomes ? 'waiting' : 'ready');
        return <li key={key} data-file={key} className={`home-import-file ${state}${dragging === key ? ' dragging' : ''}`} onPointerDown={event => take(event, key)}>
          {!outcomes && <button type="button" className="icon-button home-import-grip" aria-label={`Reorder ${file.name}`} title="Drag to change the order; Up/Down when focused"
            onKeyDown={event => step(event, index)}><GripVertical size={15} /></button>}
          <span className="home-import-index" aria-hidden="true">{index + 1}</span>
          <span className="home-import-name"><strong>{file.name}</strong>
            <small>{outcome && outcome.state !== 'importing' ? outcome.message : state === 'importing' ? 'Importing…' : state === 'waiting' ? 'Waiting' : formatSize(file.size)}</small></span>
          {state === 'importing' && <LoaderCircle className="spin" size={16} aria-hidden="true" />}
          {state === 'done' && <Check size={16} aria-hidden="true" />}
          {state === 'failed' && <TriangleAlert size={16} aria-hidden="true" />}
          {!outcomes && <button type="button" className="icon-button home-import-leave" aria-label={`Leave out ${file.name}`} title="Don't import it" disabled={order.length === 1}
            onClick={() => { setOrder(order.filter(item => item !== key)); setNote(''); }}><X size={15} /></button>}
        </li>;
      })}</ol>
      <p className="home-import-status" role="status">{running ? `Importing ${current + 1} of ${order.length}…`
        : finished ? failures ? `${order.length - failures} of ${order.length} files imported. ${failures === 1 ? 'One' : failures} couldn’t be: ${failures === 1 ? 'its row says' : 'their rows say'} why.` : `All ${order.length} files imported.` : note}</p>
      <div className="modal-actions">{finished
        // It takes the focus from Import, which it replaces.
        ? <button type="button" className="button primary" autoFocus onClick={onClose}>Close</button>
        : <><button type="button" className="button" disabled={running} onClick={close}>Cancel</button>
          <button type="button" className="button primary" disabled={running} onClick={() => void start()}><Upload size={15} /> Import {order.length} file{order.length === 1 ? '' : 's'}</button></>}</div>
    </div>
  </Modal>;
}

/**
 * How much of this browser's storage the projects (with their snapshots) and settings take, against the most it keeps
 * for this site: measured after each change (and the cap once per page load), so it never holds up the page.
 */
function StorageMeter({ projects, histories }: { projects: Project[]; histories: Record<string, History> }) {
  const [usage, setUsage] = useState<{ used: number; quota?: number }>();
  useEffect(() => {
    // After the app has saved what changed.
    let live = true;
    const timer = window.setTimeout(() => {
      browserStorage().then(usage => { if (live) setUsage(usage); }, () => { if (live) setUsage(undefined); });
    }, 50);
    return () => { live = false; window.clearTimeout(timer); };
  }, [projects, histories]);
  if (!usage) return null;
  const share = usage.quota ? Math.min(1, usage.used / usage.quota) : undefined;
  const level = share === undefined ? '' : share >= 0.9 ? ' full' : share >= 0.75 ? ' filling' : '';
  return <div className={`home-storage${level}`} role="group" aria-label="Browser storage"
    title="Projects, their snapshots and settings are kept in this browser's storage, which the browser limits for each site (a share of the disk). Export projects to keep backups; deleting projects or snapshots makes room.">
    <HardDrive size={14} aria-hidden="true" /><span>Browser storage</span>
    {share !== undefined && <span className="home-storage-bar" role="meter" aria-label="Browser storage used" aria-valuemin={0} aria-valuemax={usage.quota} aria-valuenow={usage.used}
      aria-valuetext={`${formatSize(usage.used)} of ${formatSize(usage.quota!)}`}><span style={{ width: `${share * 100}%` }} /></span>}
    <span className="home-storage-text">{usage.quota ? `${formatSize(usage.used)} of ${formatSize(usage.quota)} (${Math.round(share! * 100)}%)` : `${formatSize(usage.used)} used`}</span>
    {share !== undefined && share >= 0.9 && <strong>Almost full: export, then delete projects or snapshots to make room.</strong>}
  </div>;
}

/**
 * The workshop: the loaded project (continue or close it) apart from the projects that can be loaded. Loading another
 * project closes the loaded one. A search box narrows the projects, and they show as a list or a grid of tiles. Your
 * rooms opens a window of the live rooms this browser opened on the multiplayer server (`rooms`), to rejoin or close.
 * The loaded project's live room carries on while Home shows; closing the project (or loading another) leaves it.
 * Select (in the toolbar) puts a check box on every project, to export or delete several together.
 */
export function Home({ projects, open, live, progress, histories, onLoad, onContinue, onCloseProject, onHistory, onDelete, onReorder, onCreate, onUpdate, onStatus, onImport, importQueue, onImportFiles, onImportClosed, onImportTts, onExport, onExportSelected, onExportAll, onJoin, rooms, onRejoin, onCloseRoom, notify }: {
  projects: Project[]; open?: { id: string; context: string; dirty: boolean }; histories: Record<string, History>;
  /**
   * The open project's live room, which carries on while Home shows (closing the project leaves it): its code, the badge
   * on its card, and why its table settings can't be changed from here (as at the table), if they can't.
   */
  live?: { code: string; label: string; settingsLocked?: string };
  /** Closes the live room for everyone (from Your rooms). */
  onCloseRoom: () => Promise<void>;
  /** A project loading or closing: its card shows the progress, and no other project can load or close until it's done. */
  progress?: ProgressView;
  onLoad: (id: string) => void; onContinue: () => void; onCloseProject: () => void; onHistory: (id: string) => void;
  /** Deletes projects (one, or the selection's), never the open one. */
  onDelete: (ids: string[]) => void;
  onReorder: (id: string, targetId: string, after: boolean) => void; onCreate: (name: string, description: string, game?: GameProjectId) => void;
  /** Saves the project settings of a project (loaded or not): its name, description and icon, and changed settings. */
  onUpdate: (id: string, info: ProjectInfo, settings: Partial<Project['settings']>) => void;
  onStatus: (id: string, status: History['status'], baseId?: string) => void;
  onImport: () => void; onImportTts: () => void; onExport: (project: Project) => void; onExportAll: () => void; onJoin: () => void;
  /** Project ZIPs picked together, for the import window to order; `onImportFiles` imports them in turn, reporting each. */
  importQueue?: File[]; onImportClosed: () => void;
  onImportFiles: (files: File[], report: (index: number, outcome: ImportOutcome) => void) => Promise<void>;
  /** Exports the selected projects as one ZIP. */
  onExportSelected: (ids: string[]) => void;
  rooms: { uri: string; database: string }; onRejoin: (code: string) => void; notify: (message: string, error?: boolean) => void;
}) {
  const [dragged, setDragged] = useState<string>();
  const [drop, setDrop] = useState<{ id: string; after: boolean }>();
  const [deleting, setDeleting] = useState<Project>();
  const [roomsOpen, setRoomsOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  // New projects start blank or from a ready-to-play game; picking a game fills in its name and description until edited.
  const [start, setStart] = useState<GameProjectId | ''>('');
  const [touched, setTouched] = useState({ name: false, description: false });
  const blankName = `Untitled project ${projects.length + 1}`;
  const choose = (id: GameProjectId | '') => {
    const game = GAME_PROJECTS.find(item => item.id === id);
    setStart(id);
    if (!touched.name) setName(game?.name ?? blankName);
    if (!touched.description) setDescription(game?.description ?? '');
  };
  const [editing, setEditing] = useState<string>();
  const edited = editing ? projects.find(project => project.id === editing) : undefined;
  const [query, setQuery] = useState('');
  const [view, setView] = useState<HomeView>(storedView);
  const chooseView = (next: HomeView) => { setView(next); try { localStorage.setItem(HOME_VIEW_KEY, next); } catch { /* the choice just isn't remembered */ } };
  const searching = !!query.trim();
  const loaded = open && projects.find(project => project.id === open.id);
  const others = projects.filter(project => project !== loaded);
  const shownLoaded = loaded && projectMatches(loaded, query) ? loaded : undefined;
  const shownOthers = others.filter(project => projectMatches(project, query));
  // A phone shows the tiles: a list row has no room there for a project's details beside its name.
  const compact = useCompactLayout();
  const grid = compact || view === 'grid';
  // Selecting: projects picked to export or delete together, in Home's order. A search doesn't drop them, and the
  // confirmation names every one; deleted projects drop out by themselves.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const selectMode = selecting && projects.length > 0;
  const chosen = projects.filter(project => selected.has(project.id));
  const shown = [...shownLoaded ? [shownLoaded] : [], ...shownOthers];
  const allShown = shown.length > 0 && shown.every(project => selected.has(project.id));
  const someShown = shown.some(project => selected.has(project.id));
  const pick = (ids: string[], on: boolean) => setSelected(current => {
    const next = new Set(current);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    return next;
  });
  const stopSelecting = () => { setSelecting(false); setSelected(new Set()); setConfirmDelete(false); };
  // The open project (loaded, loading or live) stays, as its own card offers no delete: it's closed first.
  const { deleting: doomed, kept } = selectionToDelete(chosen, loaded ? loaded.id : undefined);
  const status = (id: string) => {
    const history = histories[id];
    const snapshots = history?.snapshots.length ?? 0, sessions = history?.sessions.length ?? 0;
    return <><span className={`history-badge${history?.status === 'finished' ? ' base' : ''}`}>{history?.status === 'finished' ? 'Finished' : 'Draft'}</span>
      <small>{snapshots} snapshot{snapshots === 1 ? '' : 's'}{sessions ? ` · ${sessions} session${sessions === 1 ? '' : 's'}` : ''}</small></>;
  };
  const heading = <div className="home-heading"><div><p>YOUR WORKSHOP</p><h1>Projects</h1><p>Design, collect, and play.</p></div>
      <div className="home-actions"><ImportButton onImport={onImport} onImportTts={onImportTts} />
        <button className="button" onClick={onExportAll} disabled={!projects.length}><Download size={16} /> Export all projects</button>
        <button className="button" title="The live rooms you opened that are still open, to rejoin or close" onClick={() => setRoomsOpen(true)}><RadioTower size={16} /> Your rooms</button>
        <button className="button" onClick={onJoin}><Users size={16} /> Join a table</button>
        <button className="button primary" onClick={() => { setName(blankName); setDescription(''); setStart(''); setTouched({ name: false, description: false }); setCreating(true); }}><Plus size={16} /> New project</button></div>
    </div>;
  const card = (project: Project, index: number) => {
    const isOpen = project === loaded;
    const isSelected = selectMode && selected.has(project.id);
    return <article key={project.id}
      className={`home-project${isOpen ? ' home-project-open' : ''}${isSelected ? ' home-project-selected' : ''}${drop?.id === project.id ? drop.after ? ' library-drop-after' : ' library-drop-before' : ''}`}
      // While selecting, a click anywhere on a card but its buttons and links picks it (a big target for a finger).
      onClick={selectMode ? event => {
        if (!(event.target instanceof Element && event.target.closest('button, a, input, label, details'))) pick([project.id], !selected.has(project.id));
      } : undefined}
      onDragOver={event => {
        if (!dragged || dragged === project.id || isOpen) return;
        event.preventDefault();
        // Tiles in a grid drop beside each other, list rows above or below.
        const rect = event.currentTarget.getBoundingClientRect();
        setDrop({ id: project.id, after: grid ? event.clientX > rect.left + rect.width / 2 : event.clientY > rect.top + rect.height / 2 });
      }} onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDrop(undefined);
      }} onDrop={event => {
        event.preventDefault();
        if (dragged && drop?.id === project.id) onReorder(dragged, project.id, drop.after);
        setDragged(undefined); setDrop(undefined);
      }}>
      <div className="home-project-heading">
        {selectMode && <label className="home-project-check" title={isSelected ? 'Selected: click to leave it out' : 'Select it to export or delete with others'}>
          <input type="checkbox" aria-label={`Select project ${project.name}`} checked={isSelected} onChange={event => pick([project.id], event.target.checked)} /></label>}
        {grid && <ProjectPreview project={project} grid />}
        {/* The order is the whole list's, so it can't be changed while a search hides some projects. */}
        {!isOpen && !searching && <button className="icon-button home-project-grip" aria-label={`Reorder project ${project.name}`} title={grid ? 'Drag to reorder; arrow keys when focused' : 'Drag to reorder; Up/Down when focused'} draggable
          onDragStart={event => { event.dataTransfer.setData('text/plain', project.id); event.dataTransfer.effectAllowed = 'move'; setDragged(project.id); }}
          onDragEnd={() => { setDragged(undefined); setDrop(undefined); }}
          onKeyDown={event => {
            const back = event.key === 'ArrowUp' || (grid && event.key === 'ArrowLeft'), forward = event.key === 'ArrowDown' || (grid && event.key === 'ArrowRight');
            if (!back && !forward) return;
            event.preventDefault();
            const target = others[index + (back ? -1 : 1)];
            if (target) onReorder(project.id, target.id, forward);
          }}><GripVertical size={18} /></button>}
        {!grid && <ProjectPreview project={project} grid={false} />}
        <div className="home-project-text"><h2>{project.name}</h2>{project.description && <p className="home-project-description">{project.description}</p>}
          <p className="home-project-status">{status(project.id)}{isOpen && open!.context !== 'Draft' && <span className="history-badge loaded">{open!.context}</span>}{isOpen && live && <span className="history-badge live" title="Its room carries on while you're on Home: Continue goes back to it, Close leaves it"><span className="live-dot" />{live.label}</span>}{isOpen && open!.dirty && <span className="home-unsaved">Unsaved changes</span>}</p>
          <p>{project.components.length} components · {project.instances.filter(item => !item.empty).length} pieces · {project.players.length} players · {(() => {
            const size = projectStorageSize(project, histories[project.id]);
            return <span className="home-project-size" title={`Kept in this browser: ${formatSize(size.project)} for the project and ${formatSize(size.snapshots)} for its snapshots and sessions`}>{formatSize(size.total)}</span>;
          })()}</p></div>
        <div className="home-project-actions">{isOpen
          ? <><button className="button primary" aria-label={`Continue project ${project.name}`} disabled={!!progress} onClick={onContinue}><Play size={15} /> Continue</button>
            <button className="button" aria-label={`Close project ${project.name}`} title={`Close it${live ? ' and leave its live room' : ''}${open!.dirty ? ' (asks to save the unsaved changes first)' : ''}`} disabled={!!progress} onClick={onCloseProject}><X size={15} /> Close</button></>
          : <button className="button primary" aria-label={`Load project ${project.name}`} title={loaded ? `Load it (closes ${loaded.name})` : undefined} disabled={!!progress} onClick={() => onLoad(project.id)}>Load</button>}
          <button className="icon-button" aria-label={`Snapshots and sessions of ${project.name}`} title="Snapshots and sessions" onClick={() => onHistory(project.id)}><HistoryIcon size={17} /></button>
          <button className="icon-button" aria-label={`Edit project ${project.name}`} title="Project settings: name, description, icon, status, table and scripts" onClick={() => setEditing(project.id)}><Pencil size={16} /></button>
          <button className="icon-button" aria-label={`Export project ${project.name}`} title="Export…" onClick={() => onExport(project)}><Download size={17} /></button>
          {!isOpen && <button className="icon-button" aria-label={`Delete project ${project.name}`} disabled={!!progress} onClick={() => setDeleting(project)}><Trash2 size={17} /></button>}</div>
      </div>
      {progress?.id === project.id && <ProjectProgressBar name={project.name} view={progress} />}
      {!grid && <details><summary>Components ({project.components.length})</summary><ul className="home-components">
        {project.components.map(component => <li key={component.id}><div className="home-component-image"><ComponentThumbnail component={component} components={project.components} width={44} /></div>
          <span><strong>{component.name}</strong><small>{component.kind} · {Math.max(1, component.rows.length)} variants {component.source && <><Link2 size={11} /> Read-only link</>}</small></span></li>)}
      </ul>{!project.components.length && <p>No components yet.</p>}</details>}
    </article>;
  };
  const listClass = `home-projects${grid ? ' home-grid' : ''}`;
  return <section className="home-screen" aria-label="Project home">
    {heading}
    <StorageMeter projects={projects} histories={histories} />
    {projects.length > 0 && <div className="home-toolbar">
      <label className="home-search"><Search size={15} aria-hidden="true" />
        <input type="search" aria-label="Search projects" placeholder="Search projects by name, description or component" value={query}
          onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); } }} />
        {query && <button type="button" className="icon-button" aria-label="Clear search" title="Clear search" onClick={() => setQuery('')}><X size={14} /></button>}
      </label>
      <button type="button" className={`button home-select-toggle${selectMode ? ' active' : ''}`} aria-pressed={selectMode}
        title={selectMode ? 'Stop selecting' : 'Select several projects to export or delete together'} onClick={() => selectMode ? stopSelecting() : setSelecting(true)}><ListChecks size={16} /> Select</button>
      {!compact && <span className="library-views home-views" role="radiogroup" aria-label="Project view">{([['list', 'List view', LayoutList], ['grid', 'Grid view', LayoutGrid]] as const).map(([value, label, Icon]) =>
        <button key={value} type="button" role="radio" aria-checked={view === value} aria-label={label} title={label} className={view === value ? 'active' : ''} onClick={() => chooseView(value)}><Icon size={16} /></button>)}</span>}
    </div>}
    {/* Stays in sight while the list scrolls. */}
    {selectMode && <div className="home-selection" role="toolbar" aria-label="Selected projects"
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); stopSelecting(); } }}>
      <label className="home-selection-all" title={searching ? 'Select or clear the projects the search shows' : 'Select or clear every project'}>
        <input type="checkbox" aria-label={searching ? 'Select all matching projects' : 'Select all projects'} checked={allShown} disabled={!shown.length}
          ref={element => { if (element) element.indeterminate = someShown && !allShown; }} onChange={event => pick(shown.map(project => project.id), event.target.checked)} />
        <span>{chosen.length} selected</span></label>
      <span className="home-selection-actions">
        <button type="button" className="button" disabled={!chosen.length} title="One ZIP with the selected projects, each with all its snapshots and sessions"
          onClick={() => onExportSelected(chosen.map(project => project.id))}><Download size={15} /> Export selected</button>
        <button type="button" className="button danger" disabled={!doomed.length || !!progress}
          title={kept && !doomed.length ? `${kept.name} is open: close it to delete it` : 'Delete the selected projects from this browser (asks first)'}
          onClick={() => setConfirmDelete(true)}><Trash2 size={15} /> Delete selected</button>
        <button type="button" className="icon-button" aria-label="Stop selecting" title="Stop selecting (Esc)" onClick={stopSelecting}><X size={16} /></button>
      </span>
    </div>}
    {shownLoaded && <section className="home-open" aria-label="Open project"><h2 className="home-section-title">Open project</h2><div className={listClass}>{card(shownLoaded, -1)}</div></section>}
    {shownLoaded && (shownOthers.length > 0 || !searching) && <h2 className="home-section-title">Other projects</h2>}
    {!projects.length && <p className="empty-note">No projects yet. Create a project or import a Stoliki export.</p>}
    {searching && !shownLoaded && !shownOthers.length && <p className="empty-note">No projects match “{query.trim()}”.</p>}
    {loaded && !others.length && !searching && <p className="empty-note">No other projects. Create a project or import a Stoliki export.</p>}
    <div className={listClass} aria-label={searching ? 'Matching projects' : undefined}>{shownOthers.map((project, index) => card(project, index))}</div>
    {/* Rejoining closes the window first: joining may ask to save the loaded project's changes in a window of its own. */}
    {roomsOpen && <RoomsWindow uri={rooms.uri} database={rooms.database} notify={notify} onClose={() => setRoomsOpen(false)} live={live?.code} onCloseLive={onCloseRoom}
      onRejoin={code => { setRoomsOpen(false); onRejoin(code); }} />}
    {deleting && <Modal title={`Delete ${deleting.name}?`} subtitle="This removes the project from this browser. Export it first to keep a backup. Other projects keep their last linked snapshots." onClose={() => setDeleting(undefined)}>
      <div className="modal-actions"><button className="button" onClick={() => setDeleting(undefined)}>Cancel</button><button className="button danger" onClick={() => { onDelete([deleting.id]); setDeleting(undefined); }}>Delete project</button></div>
    </Modal>}
    {confirmDelete && selectMode && doomed.length > 0 && <Modal title={doomed.length === 1 ? `Delete ${doomed[0].name}?` : `Delete ${doomed.length} projects?`}
      subtitle={`This removes ${doomed.length === 1 ? 'the project' : 'them'} from this browser. Export ${doomed.length === 1 ? 'it' : 'them'} first to keep a backup. Other projects keep their last linked snapshots.`} onClose={() => setConfirmDelete(false)}>
      <div className="home-delete-many">
        <ul aria-label="Projects to delete">{doomed.map(project => <li key={project.id}><Trash2 size={14} aria-hidden="true" /><span>{project.name}</span></li>)}</ul>
        {kept && <p>{kept.name} is open, so it stays: close it to delete it.</p>}
      </div>
      <div className="modal-actions"><button className="button" onClick={() => setConfirmDelete(false)}>Cancel</button>
        <button className="button danger" onClick={() => { onDelete(doomed.map(project => project.id)); setConfirmDelete(false); }}>
          {doomed.length === 1 ? 'Delete project' : `Delete ${doomed.length} projects`}</button></div>
    </Modal>}
    {importQueue && <ImportQueue files={importQueue} onImport={onImportFiles} onClose={onImportClosed} />}
    {creating && <Modal title="New project" subtitle="Give your next game a place to grow." onClose={() => setCreating(false)}><form className="new-project-form" onSubmit={event => {
      event.preventDefault(); onCreate(name.trim(), description.trim(), start || undefined); setCreating(false);
    }}>
      <div className="new-project-intro"><span className="new-project-icon"><FolderPlus size={25} /></span><div><h3>One idea. Endless possibilities.</h3><p>Keep your components, table and playtests together.</p></div></div>
      <Field label="Project name"><input autoFocus required pattern={'.*\\S.*'} maxLength={100} value={name} onFocus={event => event.currentTarget.select()} onChange={event => { setName(event.target.value); setTouched(value => ({ ...value, name: true })); }} /></Field>
      <DescriptionField value={description} onChange={value => { setDescription(value); setTouched(current => ({ ...current, description: true })); }} />
      <fieldset className="new-project-start"><legend>Start from</legend>
        {[{ id: '' as const, name: 'Blank project', summary: 'An empty table for a brand new idea' }, ...GAME_PROJECTS].map(option =>
          <label key={option.id || 'blank'} className={`new-project-option${start === option.id ? ' active' : ''}`}>
            <input type="radio" name="new-project-start" value={option.id} checked={start === option.id} onChange={() => choose(option.id)} />
            <span><strong>{option.name}</strong><small>{option.summary}</small></span>
          </label>)}
      </fieldset>
      <p className="new-project-hint">You can change the name and description later.</p>
      <div className="modal-actions"><button className="button" type="button" onClick={() => setCreating(false)}>Cancel</button><button className="button primary" type="submit"><Plus size={16} /> Create project</button></div></form></Modal>}
    {edited && <ProjectSettings project={edited} history={histories[edited.id] ?? emptyHistory()} locked={edited.id === open?.id ? live?.settingsLocked : undefined}
      onSave={(info, settings) => { onUpdate(edited.id, info, settings); setEditing(undefined); }} onStatus={(status, baseId) => onStatus(edited.id, status, baseId)} onClose={() => setEditing(undefined)} />}
  </section>;
}
