import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Armchair, Box, Bot, Braces, FileText, MousePointer2, Hash, RotateCw,
 Sheet, Globe, Crown, ExternalLink, FolderOpen, SlidersHorizontal, MessageSquare, ArrowRight, FolderX, Menu, Redo2, BookOpen, Check, ChevronDown, ChevronRight, Circle, CopyPlus, Database, Dices, Eye, FileCode2, MousePointerClick, TextCursorInput, GripVertical, HelpCircle, Layers, LayoutGrid, Grid3x3, LayoutList, Leaf, LibraryBig, Link, LoaderCircle, Monitor, Moon, Move, Palette, PencilLine, PanelBottom, PanelLeft, PanelRight, Plus, Printer, Camera, RotateCcw, Save, Search, Settings, Square, Sun, Table2, Type, Undo2, Upload, Users, Wifi, WifiOff, TriangleAlert, X, Image as ImageIcon, ShoppingBag, Shapes, Tag, Gauge } from 'lucide-react';
import { MIN_PIECE_SCALE, applyCommand, archiveSchema, assetByName, assetFontFamily, assetUrl, bind, canStack, hasPages, isAsset, isPlaceable, makeInstance, nextSeatPlacement, projectSchema, turnSeat, uid, validateProject, withUniqueAssetNames, type Archive, type Command, type Component, type Player, type Project } from './domain';
import { BLOCKING_DIALOG, type LocalPopup } from './PopupLayer';
import { applyPlaygroundCommand, emptyPlaygroundHistory, redoPlayground, undoPlayground, type PlaygroundHistory } from './playgroundHistory';
import { blankProject, starterProject, templateBundle, type TemplateKind } from './templates';
import { planPreset, PRESETS, type PresetKind } from './presets';
import type { CursorLink } from './cursors';
import { gameProject, type GameProjectId } from './gameProjects';
import { download, loadWorkspace, remapComponentBundle, saveWorkspace } from './storage';
import { addSnapshot, assignLegacySnapshots, baseSnapshot, cloneSession, deleteSession, deleteSnapshot, DRAFT_LIMIT, emptyHistory, findSession, findSnapshot, hasUnsavedChanges, LEGACY_SNAPSHOTS_KEY, latestSnapshot,
  loadHistories, loadOpenProject, makeSnapshot, readHistory, remapHistory, removeHistory, renameItem, restingSnapshot, restoreSnapshot, saveHistory, saveOpenProject, selectHistory, setStatus, startSession, overwriteSnapshot,
  type History, type OpenProject, type Snapshot } from './projectHistory';
import { ExportDialog, GameChooser, HistoryManager, UnsavedDialog, SaveDialog, snapshotName } from './SnapshotManager';
import { addDraftEdit, clearDesignDraft, loadDesignDraft, recoverDesignDraft, saveDesignDraft, withDraft, type DesignDraft } from './designDraft';
import { createPortableZip, downloadZip, projectZip, readPortableZip } from './portable';
import { FONT_ACCEPT, importAsset, MODEL_ACCEPT, TEXTURE_ACCEPT } from './assets';
import { bundleBatch, bundleComponents, isBundleFile } from './unityImport';
import { AssetFonts, AssetInspector } from './AssetInspector';
import { ComponentThumbnail } from './ComponentView';
import { Designer } from './Designer';
import { Playground, tableViewCentre } from './Playground';
import type { DesignVariant } from './designVariant';
import { useCompactLayout, type Drawer } from './compactLayout';
import { PanelSeparator, readPanelVisibility, savePanelVisibility, usePanelLayout } from './panelLayout';
import type { LiveSession, RoomSettings, SaveRequest } from './multiplayer';
import type { AgentStep } from './agent';
import type { LocalTable } from './localMcp';
import type { LocalAiLink } from './LocalAi';
import { ProjectSettings, type ProjectInfo } from './ProjectSettings';
import { SCRIPTING_GUIDE_URL } from './links';
import { AI_ACCESS_HINT, AiAccess, newAgentKey } from './AiAccess';
import { useOnline } from './offline';
import { isBundledFont, isSystemFont } from './fonts';
import { ColorField, Field, Modal, Notice, NumberField, ScrollArrows, Toggle, useSmoothHorizontalWheel } from './ui';
import { ThresholdSlider } from './ThresholdSlider';
import { cleanLabelSteps, DEFAULT_LABEL_STEPS, LABEL_MODE_NAMES, LABEL_STEP, LABEL_STEP_MAX } from './pieceLabels';
import { applyUiScale, clampUiScale, uiScale, UI_SCALE_MAX, UI_SCALE_MIN, UI_SCALE_PRESETS } from './uiScale';
import { tableSnapshot } from './tableSnapshot';
import { Home } from './Home';
import { importSummary, selectionZipName, type ImportOutcome } from './homeBatch';
import { progressView, usePictureWait, type ProjectProgress } from './ProjectProgress';
import { LinkedComponent } from './LinkedComponent';
import { linkComponent, linkedProject, localComponentCopy, refreshProjectLinks } from './projectLinks';
import { LibraryVariants } from './LibraryVariants';
import { PrintDialog } from './PrintProject';
import { ConverterManager } from './ConverterManager';
import { startLibraryDrag } from './libraryDrag';
import { FloatingWindow } from './FloatingWindow';
import { HeaderMenu } from './HeaderMenu';
import { createMemoryStore, MemoryBindings, ProjectConverters } from './memoryBindings';
import { scriptFunctions, scriptsMention } from './scripting';
import { appStorage, onAppStorageFailure } from './appStorage';
import { NEW_BUILD_NOTICE, takeNewBuildNotice } from './newBuild';
import { clampPreviewScale, cleanName, DEFAULT_DATABASE, DEFAULT_SERVER, loadSettings, NAME_LIMIT, PREVIEW_SCALE_MAX, PREVIEW_SCALE_MIN, PREVIEW_SCALE_PRESETS, saveSettings, validName, watchTheme, type UserSettings } from './settings';
import { TableLogo } from './TableLogo';
import './library.css';

// The code editor is large; it loads the first time the window opens.
const ScriptEditor = lazy(() => import('./ScriptEditor').then(module => ({ default: module.ScriptEditor })));
// The AI bridge carries the tools, their schemas and the scripting guide; it loads the first time it opens.
const AiWindow = lazy(() => import('./AiBridgeWindow').then(module => ({ default: module.AiWindow })));
const MemoryEditor = lazy(() => import('./MemoryEditor').then(module => ({ default: module.MemoryEditor })));
const DataSources = lazy(() => import('./DataSources').then(module => ({ default: module.DataSources })));
const ExternalAssets = lazy(() => import('./ExternalAssetsWindow').then(module => ({ default: module.ExternalAssets })));
const TtsImport = lazy(() => import('./TtsImport').then(module => ({ default: module.TtsImport })));
const ModelDesigner = lazy(() => import('./ModelDesigner').then(module => ({ default: module.ModelDesigner })));
const loadingWindow = <div className="script-empty" role="status">Loading…</div>;

type LibraryView = 'large' | 'small' | 'list';
const LIBRARY_VIEW_KEY = 'tablecraft.libraryView';
/** The seat a table starts at on this screen: whoever's turn it is, so the screen follows the turn, or else the first seat. */
const startingSeat = (project: Project) => (turnSeat(project) ?? project.players[0])?.id ?? '';
const kindIcon = (kind: Component['kind'], size: number) => kind === 'card' ? <Layers size={size} /> : kind === 'token' ? <Circle size={size} /> : kind === 'artwork' ? <Palette size={size} />
  : kind === 'book' ? <BookOpen size={size} /> : kind === 'texture' ? <ImageIcon size={size} /> : kind === 'font' ? <Type size={size} /> : kind === 'model' ? <Box size={size} />
  : kind === 'board' ? <LayoutGrid size={size} /> : kind === 'dice' ? <Dices size={size} /> : kind === 'button' ? <MousePointerClick size={size} />
  : kind === 'input' ? <TextCursorInput size={size} /> : kind === 'popup' ? <MessageSquare size={size} /> : kind === 'bag' ? <ShoppingBag size={size} /> : <Square size={size} />;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
/** Whether the library places it on the table by dragging: pieces, and bags (as bags). */
const placesOnTable = (component: Component) => isPlaceable(component) || component.kind === 'bag';
type Boot = {
  archive: Archive; error: string | null; draftNotice?: string; draftStored: boolean;
  histories: Record<string, History>; brokenHistories: string[]; historyError: string | null; open?: OpenProject;
};
function boot(): Boot {
  const draft = loadDesignDraft();
  try {
    // Designer changes still pending when the page closed are applied as if the playground had been opened.
    const { archive: saved, recovered, skipped } = recoverDesignDraft(loadWorkspace(), draft);
    const draftNotice = recovered || skipped ? `Restored ${recovered} unsaved designer change${recovered === 1 ? '' : 's'}${skipped ? `; ${skipped} no longer applied` : ''}.` : undefined;
    let archive = refreshProjectLinks(saved);
    const { histories, errors } = loadHistories(archive.projects.map(project => project.id));
    const brokenHistories = archive.projects.map(project => project.id).filter(id => !histories[id] && readHistory(id) !== null);
    const notices = errors.length ? [`Saved snapshots of ${errors.length} project${errors.length === 1 ? '' : 's'} couldn't be read and have not been overwritten.`] : [];
    try { archive = migrateLegacySnapshots(archive, histories, brokenHistories); }
    catch (error) { notices.push(`Saved snapshots couldn't be moved into their projects and have been kept as they were. ${message(error)}`); }
    let open = loadOpenProject();
    const head = open && archive.projects.find(project => project.id === open!.projectId);
    if (!head) open = undefined;
    else if (!brokenHistories.includes(head.id)) open = rememberLoaded(head, histories, open!);
    return { archive, error: null, draftNotice, draftStored: !!draft, histories, brokenHistories, historyError: notices.join(' ') || null, open };
  }
  catch (error) {
    return { archive: { format: 'tablecraft', version: 1, projects: [starterProject()] }, draftStored: !!draft, histories: {}, brokenHistories: [], historyError: null,
      error: `Your previous save couldn't be read. It has not been overwritten. ${message(error)}` };
  }
}
/**
 * The project loaded when the page closed stays loaded, with any changes since its last snapshot. One loaded before
 * projects kept snapshots (or never saved one) starts from a snapshot of its table, so nothing is lost.
 */
function rememberLoaded(head: Project, histories: Record<string, History>, open: OpenProject): OpenProject {
  let history = histories[head.id] ?? emptyHistory();
  if (open.from && findSnapshot(history, open.from)) return open;
  const session = findSession(history, open.session)?.id;
  const latest = latestSnapshot(history, session);
  if (latest && !hasUnsavedChanges(head, history, { projectId: head.id, session, from: latest.id })) return { projectId: head.id, ...(session ? { session } : {}), from: latest.id };
  try {
    const snapshot = makeSnapshot(head, `${head.name} - ${history.snapshots.length ? 'latest' : 'initial state'}`);
    history = addSnapshot(history, snapshot, session);
    saveHistory(head.id, history);
    histories[head.id] = history;
    return { projectId: head.id, ...(session ? { session } : {}), from: snapshot.id };
  } catch { return { projectId: head.id, ...(session ? { session } : {}) }; }
}
/**
 * Snapshots used to be one list shared by every project (Actions → Save/Load). Each now goes to the project it was saved
 * from, after its existing draft snapshots and before a snapshot of its current table; ones from no remaining project
 * become projects of their own. The old list is removed only once everything is saved.
 */
function migrateLegacySnapshots(archive: Archive, histories: Record<string, History>, broken: string[]): Archive {
  const raw = localStorage.getItem(LEGACY_SNAPSHOTS_KEY);
  if (!raw) return archive;
  const legacy = archiveSchema.extend({ projects: projectSchema.array().max(100) }).parse(JSON.parse(raw)).projects;
  const { byProject, unmatched } = assignLegacySnapshots(archive.projects, legacy);
  if ([...byProject.keys()].some(id => broken.includes(id))) throw new Error('Some projects\' saved snapshots could not be read.');
  if (archive.projects.length + unmatched.length > 100) throw new Error('They would take the workspace past 100 projects.');
  const start = Date.now() - legacy.length;
  const writes: [string, History][] = [];
  for (const [projectId, snapshots] of byProject) {
    const head = archive.projects.find(project => project.id === projectId)!;
    let history = histories[projectId] ?? emptyHistory();
    const moved = snapshots.map(project => ({ id: uid('snapshot'), name: project.name, createdAt: start + legacy.indexOf(project), project: { ...project, id: projectId } }));
    history = { ...history, snapshots: [...history.snapshots, ...moved] };
    // The table as it was autosaved stays the latest version.
    if (hasUnsavedChanges(head, history, { projectId, from: history.snapshots.at(-1)!.id })) history = { ...history, snapshots: [...history.snapshots, makeSnapshot(head, `${head.name} - latest`)] };
    writes.push([projectId, { ...history, snapshots: history.snapshots.slice(-DRAFT_LIMIT) }]);
  }
  const added = unmatched.map(project => ({ ...project, id: uid('project') }));
  for (const project of added) writes.push([project.id, { ...emptyHistory(), snapshots: [makeSnapshot(project, project.name)] }]);
  const previous = writes.map(([id]) => [id, readHistory(id)] as const);
  const next = added.length ? { ...archive, projects: [...archive.projects, ...added] } : archive;
  try {
    for (const [id, history] of writes) saveHistory(id, history);
    if (added.length) saveWorkspace(next);
    localStorage.removeItem(LEGACY_SNAPSHOTS_KEY);
  } catch (error) {
    for (const [id, value] of previous) if (value === null) removeHistory(id); else appStorage.setItem(`tablecraft.history.${id}`, value);
    throw error;
  }
  for (const [id, history] of writes) histories[id] = history;
  return next;
}
/** What the header and Home say the loaded project is: a draft, or a session of a finished project. */
const contextLabel = (open: OpenProject, history: History | undefined) => {
  const session = history && findSession(history, open.session);
  return session ? `Session · ${session.name}` : history?.status === 'finished' ? 'Draft snapshot' : 'Draft';
};

// Dice faces and book pages are rows of one piece, not separately spawnable variants; a popup's rows are data for game.popup.
const PRESET_KINDS = Object.keys(PRESETS) as PresetKind[];
/** A predefined component's picture in the Add component window. */
const presetIcon = (kind: PresetKind) => kind === 'counter' ? <Hash size={48} /> : kind === 'end-turn' ? <RotateCw size={48} /> : kind === 'roll-dice' ? <Dices size={48} /> : <Layers size={48} />;
const hasVariants = (component: Component) => !hasPages(component) && component.kind !== 'popup' && component.rows.length > 1;

const CLOSE_ON_LEAVE_HINT = 'Deletes it from the server for everyone when you leave, or a minute after you lose your connection unless you rejoin. Everyone keeps the table in their workshop.';
/**
 * The live room this tab is in (its server, code and the seat played), kept in sessionStorage for the tab's life: a reload
 * (F5, or the dev server reloading the page) rejoins it in the same seat, and a dropped connection is retried, within the
 * minute a room whose host lost their connection stays open. Leaving or closing the room on purpose forgets it.
 */
const LIVE_ROOM_KEY = 'tablecraft.live-room';
/** Local AI's port (kept), and whether this tab's table is connected to the local MCP server (for the tab's life). */
const LOCAL_MCP_PORT_KEY = 'stoliki.local-mcp-port';
const LOCAL_MCP_KEY = 'stoliki.local-mcp';
type LiveResume = { uri: string; database: string; code: string; seat: string };
function readLiveRoom(): LiveResume | undefined {
  try {
    const room = JSON.parse(sessionStorage.getItem(LIVE_ROOM_KEY) ?? 'null') as Partial<LiveResume> | null;
    return room && [room.uri, room.database, room.code, room.seat].every(value => typeof value === 'string') ? room as LiveResume : undefined;
  } catch { return undefined; }
}
function storeLiveRoom(room: LiveResume | undefined) {
  try { if (room) sessionStorage.setItem(LIVE_ROOM_KEY, JSON.stringify(room)); else sessionStorage.removeItem(LIVE_ROOM_KEY); }
  catch { /* a reload then starts offline */ }
}
/** When to try rejoining after the connection drops (ms after the previous try), within the room's minute. */
const RECONNECT_DELAYS = [1000, 3000, 8000, 15000, 25000];
/** Closes the live room for everyone, after asking once more. */
function CloseRoomButton({ onClose }: { onClose: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className="button full close-room" onClick={() => setAsking(true)}><FolderX size={15} /> Close the room for everyone</button>;
  return <div className="close-room-confirm" role="group" aria-label="Close the room for everyone?"><span>Delete the room from the server? Everyone in it is dropped and keeps the table in their workshop.</span>
    <button type="button" className="button danger" onClick={() => { setAsking(false); void onClose(); }}>Close room</button>
    <button type="button" className="icon-button" aria-label="Keep it open" title="Keep it open" onClick={() => setAsking(false)}><X size={14} /></button></div>;
}

export default function App() {
  const [initial] = useState(boot);
  const [workspace, setWorkspace] = useState<{ archive: Archive; histories: Record<string, PlaygroundHistory> }>({ archive: initial.archive, histories: {} });
  const { archive } = workspace;
  // Whole-workspace imports/snapshots and live subscriptions start a fresh offline history.
  const setArchive = useCallback((update: Archive | ((current: Archive) => Archive)) => {
    setWorkspace(current => ({ archive: typeof update === 'function' ? update(current.archive) : update, histories: {} }));
  }, []);
  // The projects as the last change left them, for a handler that changes them more than once before React renders:
  // importing several ZIPs one after another builds each on the one before (importZip sets it at once).
  const archiveRef = useRef(archive);
  useLayoutEffect(() => { archiveRef.current = archive; }, [archive]);
  const [storageError, setStorageError] = useState(initial.error);
  // Writes reach IndexedDB after the change, so a refused one (a full disk) is reported when it happens.
  useEffect(() => onAppStorageFailure(error => setStorageError(current => current
    ?? `Unable to save in this browser: ${message(error)}. Export your projects to keep your work, then free some disk space.`)), []);
  const [fallbackProject] = useState(starterProject);
  const initialProject = initial.archive.projects.find(p => p.id === initial.open?.projectId) ?? initial.archive.projects[0] ?? fallbackProject;
  const [home, setHome] = useState(true);
  // The project loading or closing, shown as a progress bar under its card on Home (see withProgress); a loading project's
  // table renders behind Home until its pictures have loaded. A project still open from last time loads that way too,
  // after index.html's start-up screen.
  const [progress, setProgress] = useState<ProjectProgress | undefined>(() => initial.open ? { projectId: initial.open.projectId, detail: 'Opening where you left off', drawn: true, keepTable: false } : undefined);
  const finishLoading = () => { setProgress(undefined); setHome(false); };
  const loadingPictures = usePictureWait(!!progress?.drawn && !progress.closing, finishLoading);
  // The workspace renders behind Home while a project loads (once it's set up, or from the start when it was on screen).
  const backstage = home && !!progress && (progress.keepTable || progress.drawn);
  // Project histories (snapshots and sessions) and the loaded project. Handlers read the refs, which change at once, so
  // a step that runs right after saving a snapshot (closing, loading another project) sees it.
  const [histories, setHistories] = useState(initial.histories);
  const historiesRef = useRef(initial.histories);
  const [brokenHistories, setBrokenHistories] = useState(initial.brokenHistories);
  const [historyError, setHistoryError] = useState(initial.historyError);
  const [open, setOpenState] = useState(initial.open);
  const openRef = useRef(initial.open);
  const setOpen = useCallback((next: OpenProject | undefined) => { openRef.current = next; setOpenState(next); }, []);
  useEffect(() => { try { saveOpenProject(open); } catch { /* the workspace still reopens Home */ } }, [open]);
  // Dialogs: the snapshots of a project (from Home), its export, starting or continuing a finished game, and the
  // unsaved-changes question before leaving the loaded project.
  const [historyFor, setHistoryFor] = useState<string>();
  const [exportFor, setExportFor] = useState<string>();
  const [chooser, setChooser] = useState<string>();
  const [unsaved, setUnsaved] = useState<{ target: string; then: () => void }>();
  const [projectId, setProjectId] = useState(initialProject.id);
  const [mode, setMode] = useState<'playground' | 'designer'>('playground');
  const [componentId, setComponentId] = useState<string | undefined>(initialProject.components[0]?.id);
  // The variant (face and data row) the designer opens a component on, set by Edit design for the selected piece's.
  const [designStart, setDesignStart] = useState<{ id: string } & DesignVariant>();
  const [selected, setSelected] = useState<string[]>([]);
  // The panels start as they were left in this browser (see savePanelVisibility below).
  const [startPanels] = useState(readPanelVisibility);
  // The table and the component designer each show and hide their own panels: the library and the Pieces or Layers
  // panel below are the current view's.
  const [tableLibraryVisible, setTableLibraryVisible] = useState(startPanels.library);
  const [designerLibraryVisible, setDesignerLibraryVisible] = useState(startPanels.designerLibrary);
  const [tableInspectorShown, setTableInspectorShown] = useState(startPanels.inspector);
  const [designerInspectorShown, setDesignerInspectorShown] = useState(startPanels.designerInspector);
  // Game master mode, as you've switched it (it only applies while you may use it; see gameMasterAllowed), and the loaded
  // project (and session) it was last set for: it starts again with each project you load.
  const [gameMasterMode, setGameMasterMode] = useState(false);
  const [gameMasterFor, setGameMasterFor] = useState<string>();
  const [tableLayersVisible, setTableLayersVisible] = useState(startPanels.layers);
  const [designerLayersVisible, setDesignerLayersVisible] = useState(startPanels.designerLayers);
  const [handVisible, setHandVisible] = useState(startPanels.hand);
  const designing = mode === 'designer';
  // The phone layout (see src/compactLayout.ts) opens the side panels one at a time, as drawers over the table or canvas,
  // starting closed; the panels chosen for wider windows are kept for them. The hand panel stays a bar at the bottom.
  const compact = useCompactLayout();
  const [drawer, setDrawer] = useState<Drawer>();
  // The kind of pointer that pressed last: a tap in the library places a piece where a mouse would drag one.
  const lastPointerType = useRef('mouse');
  useEffect(() => {
    const kind = (event: PointerEvent) => { lastPointerType.current = event.pointerType; };
    window.addEventListener('pointerdown', kind, { capture: true, passive: true });
    return () => window.removeEventListener('pointerdown', kind, { capture: true });
  }, []);
  useLayoutEffect(() => {
    if (compact) document.documentElement.dataset.layout = 'compact'; else delete document.documentElement.dataset.layout;
  }, [compact]);
  type PanelShown = [boolean, (visible: boolean | ((visible: boolean) => boolean)) => void];
  const drawerPanel = (name: Drawer, visible: boolean, set: (visible: boolean | ((visible: boolean) => boolean)) => void): PanelShown => compact
    ? [drawer === name, value => setDrawer(current => (typeof value === 'function' ? value(current === name) : value) ? name : current === name ? undefined : current)]
    : [visible, set];
  const [libraryVisible, setLibraryVisible] = drawerPanel('library', designing ? designerLibraryVisible : tableLibraryVisible, designing ? setDesignerLibraryVisible : setTableLibraryVisible);
  const [layersVisible, setLayersVisible] = drawerPanel('layers', designing ? designerLayersVisible : tableLayersVisible, designing ? setDesignerLayersVisible : setTableLayersVisible);
  const [inspectorVisible, setInspectorVisible] = drawerPanel('inspector', tableInspectorShown, setTableInspectorShown);
  const [designerInspectorVisible, setDesignerInspectorVisible] = drawerPanel('inspector', designerInspectorShown, setDesignerInspectorShown);
  useEffect(() => savePanelVisibility({ library: tableLibraryVisible, layers: tableLayersVisible, hand: handVisible, inspector: tableInspectorShown,
    designerLibrary: designerLibraryVisible, designerLayers: designerLayersVisible, designerInspector: designerInspectorShown }),
  [tableLibraryVisible, tableLayersVisible, handVisible, tableInspectorShown, designerLibraryVisible, designerLayersVisible, designerInspectorShown]);
  // Whether this screen draws the table's grids (and those pieces carry); a view setting, not the table's.
  const [gridsVisible, setGridsVisible] = useState(true);
  // Names beside the other players' cursors in a live room (Visibility → Player names on cursors), on this screen.
  const [cursorNames, setCursorNames] = useState(true);
  // The labels under stacks, bags, books and hidden pieces (Visibility → Labels under pieces), on this screen.
  const [pieceLabels, setPieceLabels] = useState(true);
  // The panels showing before Shift+0 hid them all, to bring back with it.
  // What each view showed before Shift+0 hid its panels, to bring back.
  const panelsBeforeHiding = useRef<Partial<Record<'playground' | 'designer', boolean[]>>>({});
  // The seat playing at this screen: offline, a loaded table starts at the seat whose turn it is (or the first seat).
  const [actor, setActor] = useState(() => startingSeat(initialProject));
  // Hotseat seat switches show a privacy curtain first. With the turn tracker on, the screen follows the turn, and `pass`
  // says how the turn reaches the next player: 'waiting' takes the turn pass waiting on the table (End turn,
  // game.endTurn) when they confirm, 'give' gives them the turn (they were picked in Players), and 'follow' means it
  // already moved without the screen (game.setTurn, undo, a removed seat).
  const [curtain, setCurtain] = useState<Player & { pass?: 'waiting' | 'give' | 'follow' }>();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  /** The library's tabs: the project's own components (and scripts), or those linked from other projects. */
  const [libraryTab, setLibraryTab] = useState<'local' | 'linked'>('local');
  // How the component library lays out its items; remembered in this browser.
  const [libraryView, setLibraryViewState] = useState<LibraryView>(() => {
    try { const saved = localStorage.getItem(LIBRARY_VIEW_KEY); return saved === 'small' || saved === 'list' ? saved : 'large'; } catch { return 'large'; }
  });
  const setLibraryView = (view: LibraryView) => { setLibraryViewState(view); try { localStorage.setItem(LIBRARY_VIEW_KEY, view); } catch { /* a per-browser convenience only */ } };
  const [libraryDrag, setLibraryDrag] = useState<string>();
  const [openVariants, setOpenVariants] = useState<string[]>([]);
  const [libraryDrop, setLibraryDrop] = useState<{ id: string; position: 'before' | 'after' }>();
  const filterStrip = useRef<HTMLDivElement>(null);
  const [filterEdges, setFilterEdges] = useState({ left: false, right: false });
  useSmoothHorizontalWheel(filterStrip);
  useEffect(() => {
    const element = filterStrip.current;
    if (!element) return;
    const measure = () => setFilterEdges({ left: element.scrollLeft > 1, right: element.scrollLeft + element.clientWidth < element.scrollWidth - 1 });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener('scroll', measure);
    measure();
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, []);
  // A popup component previewed over the table on this screen only (clicking it in the library while playing).
  const [popupPreview, setPopupPreview] = useState<LocalPopup>();
  const [modal, setModal] = useState<'templates' | 'settings' | 'session' | 'help' | 'save' | 'load' | 'link' | 'seat' | 'print' | 'project' | 'converters'>();
  // Home's Tabletop Simulator import window.
  const [ttsImport, setTtsImport] = useState(false);
  // Project ZIPs picked together on Home, in the browser's order until its import window sets theirs (see importFiles).
  const [importQueue, setImportQueue] = useState<File[]>();
  // The script editor and memory windows float over the workspace and stay open while you play.
  const [scriptWindow, setScriptWindow] = useState(false);
  const [memoryWindow, setMemoryWindow] = useState(false);
  const [aiWindow, setAiWindow] = useState(false);
  const [dataWindow, setDataWindow] = useState(false);
  // The designer's External assets window: what the project loads from the internet, to download into it.
  const [assetsWindow, setAssetsWindow] = useState(false);
  const memoryStore = useMemo(createMemoryStore, []);
  // Asks the script editor to show a script (from the component library); `n` makes repeated requests count.
  const [scriptFocus, setScriptFocus] = useState<{ id: string; n: number }>();
  const openScript = (id: string) => { setScriptWindow(true); setScriptFocus({ id, n: Date.now() }); };
  const [removeLink, setRemoveLink] = useState<Component>();
  const [toast, setToast] = useState<{ message: string; error: boolean; warning?: boolean; id: number } | undefined>(() => initial.draftNotice ? { message: initial.draftNotice, error: false, id: Date.now() } : undefined);
  const [session, setSession] = useState<LiveSession>();
  const cursorLink = useMemo<CursorLink | undefined>(() => session ? { send: session.moveCursor, watch: session.watchCursors } : undefined, [session]);
  const [liveUndo, setLiveUndo] = useState({ count: 0, notice: '', redo: 0 });
  const [liveRoom, setLiveRoom] = useState<RoomSettings>({ closeOnLeave: false, agentKey: '' });
  // Whether a room hosted from here closes when its host leaves: on unless the host turns it off.
  const [closeOnLeave, setCloseOnLeave] = useState(true);
  // Whether a room hosted from here starts with AI access on (a fresh key once it's open); off unless the host turns it on.
  const [hostAiAccess, setHostAiAccess] = useState(false);
  const sessionRef = useRef<LiveSession | undefined>(undefined);
  // The server and database of the live room this page is in (see LIVE_ROOM_KEY).
  const liveTarget = useRef<{ uri: string; database: string }>(undefined);
  const [connecting, setConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const online = useOnline();
  const [settings, setSettings] = useState(loadSettings);
  const [uri, setUri] = useState(settings.server);
  const [database, setDatabase] = useState(settings.database);
  const [roomCode, setRoomCode] = useState(() => `PLAY-${crypto.randomUUID().slice(0, 6).toUpperCase()}`);
  const [nameRequired, setNameRequired] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const textureInput = useRef<HTMLInputElement>(null);
  const fontInput = useRef<HTMLInputElement>(null);
  const modelInput = useRef<HTMLInputElement>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const pdfDocumentInput = useRef<HTMLInputElement>(null);
  // The Add component window's tab; it opens on Basic and keeps the last tab used until the page reloads.
  const [addTab, setAddTab] = useState<'predefined' | 'basic' | 'assets'>('basic');
  const confirmed = archive.projects.find(p => p.id === projectId) ?? archive.projects[0] ?? fallbackProject;
  // Live actions are predicted locally until their reducer replies, so the table responds without waiting for the server.
  // The SDK applies the room update before the reducer promise settles, so dropping a prediction then never applies it twice;
  // a rejected action snaps back to the server state, and predictions are rebased onto every newer room update.
  const [predictions, setPredictions] = useState<{ key: number; apply: (p: Project) => Project }[]>([]);
  const predictionKey = useRef(0);
  const predict = useCallback(<T,>(apply: (p: Project) => Project, sent: Promise<T>) => {
    const key = ++predictionKey.current;
    setPredictions(current => [...current, { key, apply }]);
    const drop = () => setPredictions(current => current.filter(entry => entry.key !== key));
    sent.then(drop, drop);
    return sent;
  }, []);
  useEffect(() => { if (!session) setPredictions([]); }, [session]);
  const committed = useMemo(() => predictions.reduce((current, entry) => {
    try { return entry.apply(current); } catch { return current; }
  }, confirmed), [confirmed, predictions]);
  // Designer edits wait in a draft until the playground is shown again (see designDraft.ts). The app shows the
  // project with the draft applied; the table, saves of the workspace and a live room only get committed edits.
  const [draft, setDraftState] = useState<DesignDraft>();
  const draftRef = useRef<DesignDraft | undefined>(undefined);
  const setDraft = useCallback((next: DesignDraft | undefined) => { draftRef.current = next; setDraftState(next); }, []);
  const project = useMemo(() => withDraft(committed, draft), [committed, draft]);
  const activeComponent = project.components.find(c => c.id === componentId) ?? project.components[0];
  // A drawer covers what it acts on, so moving elsewhere (the other view, another component or project, Home) closes it.
  useEffect(() => setDrawer(undefined), [mode, activeComponent?.id, project.id, home]);
  // Another component opens on its default variant (the start is for the component Edit design opened).
  useEffect(() => { if (designStart && designStart.id !== activeComponent?.id) setDesignStart(undefined); }, [designStart, activeComponent?.id]);
  // Google fonts used by text layers, resolving {{bindings}} per data row and skipping names of imported fonts, of
  // fonts that ship with the app and of the devices' own (src/fonts.ts).
  const fontFamilies = useMemo(() => {
    const families = new Set<string>();
    for (const c of project.components) for (const n of [...c.front, ...c.back]) {
      if (n.type !== 'text' || n.fontId) continue;
      for (const row of n.font.includes('{{') && c.rows.length ? c.rows.slice(0, 1000) : [{}]) {
        const family = bind(n.font, row).trim();
        if (family && family.length <= 100 && !isBundledFont(family) && !isSystemFont(family) && !assetByName(project.components, 'font', family)) families.add(family);
      }
    }
    return [...families].sort().join('|');
  }, [project.components]);
  const fontCatalog = useMemo(() => home
    ? [...new Map(archive.projects.flatMap(project => project.components.filter(component => component.kind === 'font')).map(component => [component.id, component])).values()]
    : project.components, [home, archive.projects, project.components]);
  // A notification: plain, an error (`true`), or a warning that something you did didn't fully take effect.
  const notify = useCallback((message: string, error: boolean | 'warning' = false) => setToast({ message, error: error === true, warning: error === 'warning', id: Date.now() }), []);
  useEffect(() => { try { if (takeNewBuildNotice(sessionStorage)) notify(NEW_BUILD_NOTICE, 'warning'); } catch { /* no session storage */ } }, [notify]);
  const [designerTab, setDesignerTab] = useState<'design' | 'behavior'>('design');
  const [playgroundTab, setPlaygroundTab] = useState<'selection' | 'table' | 'players'>('selection');
  // Drawers lie over the table, so in the phone layout no panel takes room from it.
  const panels = usePanelLayout(mode, libraryVisible && !compact, (mode === 'designer' ? designerInspectorVisible : inspectorVisible) && !compact, layersVisible && !compact, notify);
  useEffect(() => watchTheme(settings.theme), [settings.theme]);
  useEffect(() => applyUiScale(settings.uiScale), [settings.uiScale]);
  // Defaults prefill the session form; an open live session keeps the address it connected with.
  useEffect(() => { if (!sessionRef.current) { setUri(settings.server); setDatabase(settings.database); } }, [settings.server, settings.database]);
  const updateSettings = (patch: Partial<UserSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    if (!saveSettings(next)) notify('Unable to save settings in this browser. They apply until you reload.', true);
  };
  // Settings open by themselves on first launch and only close once the profile has a name.
  const settingsOpen = modal === 'settings' || !settings.onboarded;
  const closeSettings = () => {
    if (!validName(settings.name)) { setNameRequired(true); document.getElementById('settings-name')?.focus(); return; }
    const name = settings.name.trim();
    if (name !== settings.name || !settings.onboarded) updateSettings({ name, onboarded: true });
    setNameRequired(false);
    if (modal === 'settings') setModal(undefined);
  };
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(undefined), toast.error ? 8000 : toast.warning ? 6000 : 4000); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => {
    if (!session && actor && !project.players.some(player => player.id === actor)) setActor('');
  }, [session, actor, project.players]);
  // Online, the acting seat is whichever seat this identity occupies; without one the player watches as a viewer.
  useEffect(() => {
    if (!session) return;
    const own = project.players.find(player => player.owner === session.identity)?.id ?? '';
    if (own === actor) return;
    if (actor && !own && !project.players.some(player => player.id === actor)) notify('Your seat was removed. You are now watching as a viewer.', true);
    setActor(own);
  }, [session, actor, project.players, notify]);
  const savedArchive = useRef<Archive>(undefined);
  useEffect(() => {
    if (storageError) return;
    try { saveWorkspace(archive); savedArchive.current = archive; } catch (error) { setStorageError(`Unable to save in this browser: ${String(error)}. Export your project to keep your work.`); }
  }, [archive, storageError]);
  useEffect(() => {
    if (!fontFamilies) return;
    const fonts = fontFamilies.split('|');
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    // Read with CORS, so the service worker may keep it for offline use (it never keeps opaque answers).
    link.crossOrigin = 'anonymous';
    link.href = `https://fonts.googleapis.com/css2?${fonts.map(font => `family=${encodeURIComponent(font)}`).join('&')}&display=swap`;
    document.head.appendChild(link);
    return () => link.remove();
  }, [fontFamilies]);
  useEffect(() => () => sessionRef.current?.disconnect(), []);
  useEffect(() => {
    let pointer: { id: number; x: number; y: number; moved: boolean; target?: HTMLInputElement | HTMLTextAreaElement } | undefined;
    const pointerDown = (event: PointerEvent) => {
      if (event.button === 0) pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    };
    const selectInput = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLTextAreaElement) && !(target instanceof HTMLInputElement && ['text', 'number', 'search', 'url'].includes(target.type))) return;
      // Fields that place the caret themselves (a sheet cell being typed into) opt out.
      if (target.dataset.keepCaret !== undefined) return;
      if (pointer) { pointer.target = target; return; }
      requestAnimationFrame(() => { if (document.activeElement === target) target.select(); });
    };
    const pointerMove = (event: PointerEvent) => {
      if (pointer?.id === event.pointerId && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >= 4) pointer.moved = true;
    };
    const pointerUp = (event: PointerEvent) => {
      if (pointer?.id !== event.pointerId) return;
      const { target, moved } = pointer;
      pointer = undefined;
      if (target && !moved) requestAnimationFrame(() => { if (document.activeElement === target) target.select(); });
    };
    const cancel = () => { pointer = undefined; };
    document.addEventListener('pointerdown', pointerDown, true);
    document.addEventListener('pointermove', pointerMove, true);
    document.addEventListener('pointerup', pointerUp, true);
    document.addEventListener('pointercancel', cancel, true);
    window.addEventListener('blur', cancel);
    document.addEventListener('focusin', selectInput);
    return () => {
      document.removeEventListener('pointerdown', pointerDown, true);
      document.removeEventListener('pointermove', pointerMove, true);
      document.removeEventListener('pointerup', pointerUp, true);
      document.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('focusin', selectInput);
    };
  }, []);
  // A project new to this browser (created, or a room's table when joining) goes at the top of Home's list. A live room's
  // updates only store its table: they reach Home too, without leaving it.
  const storeProject = useCallback((next: Project) => {
    setArchive(current => ({
      ...current, projects: current.projects.some(p => p.id === next.id) ? current.projects.map(p => p.id === next.id ? next : p) : [next, ...current.projects],
    }));
    setProjectId(next.id);
  }, [setArchive]);
  const setProject = useCallback((next: Project) => { storeProject(next); setHome(false); }, [storeProject]);
  const send = useCallback((command: Command, target = projectId): Promise<boolean> => {
    if (sessionRef.current && target === projectId) {
      return predict(p => applyCommand(p, command, actor || undefined), sessionRef.current.send(command, actor)).then(() => true).catch(error => {
        notify(error instanceof Error ? error.message : String(error), true);
        return false;
      });
    }
    return new Promise(resolve => {
      setWorkspace(current => {
        try {
          const source = current.archive.projects.find(p => p.id === target);
          if (!source) throw new Error('Project no longer exists.');
          const result = applyPlaygroundCommand(source, current.histories[target] ?? emptyPlaygroundHistory(), command, actor);
          const updated = { ...current.archive, projects: current.archive.projects.map(p => p.id === target ? result.project : p) };
          // Linked snapshots can only change when a command changes designs (it then returns new component objects).
          const refreshed = result.project.components === source.components ? updated : refreshProjectLinks(updated);
          const histories = { ...current.histories, [target]: result.history };
          for (const project of refreshed.projects) if (project !== updated.projects.find(p => p.id === project.id)) {
            histories[project.id] = { entries: [], notice: 'Undo history cleared because linked component designs changed.' };
          }
          const next = { archive: refreshed, histories };
          queueMicrotask(() => resolve(true));
          return next;
        } catch (error) {
          queueMicrotask(() => { notify(error instanceof Error ? error.message : String(error), true); resolve(false); });
          return current;
        }
      });
    });
  }, [actor, projectId, notify, predict]);
  /** Commits pending designer edits to their project (and live room) as ordinary `component` commands. */
  const flushDesign = useCallback(() => {
    const pending = draftRef.current;
    if (!pending) return;
    setDraft(undefined);
    for (const { component, removedDataRow } of pending.edits) {
      void send({ type: 'component', component, ...(removedDataRow === undefined ? {} : { removedDataRow }) }, pending.projectId);
    }
  }, [send, setDraft]);
  // Any other change lands after the pending designs, in the order they were made.
  // The designer holds rapid edits for a moment (see Designer); hand them over before anything else changes.
  const designerFlush = useRef<(() => void) | undefined>(undefined);
  const dispatch = useCallback((command: Command) => { designerFlush.current?.(); flushDesign(); return send(command); }, [flushDesign, send]);
  const editDesign = (component: Component, removedDataRow?: number): Promise<boolean> => {
    if (draftRef.current && draftRef.current.projectId !== committed.id) flushDesign();
    try {
      const edits = addDraftEdit(committed.components, draftRef.current?.edits ?? [], component, removedDataRow);
      setDraft({ projectId: committed.id, edits });
      return Promise.resolve(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), true);
      return Promise.resolve(false);
    }
  };
  // Showing the playground (or the home screen, or another project) commits the designs.
  useEffect(() => { if (draft && (mode !== 'designer' || home || draft.projectId !== committed.id)) flushDesign(); }, [draft, mode, home, committed.id, flushDesign]);
  // The draft is saved on its own right after each change (at most every 300 ms while dragging or typing) and
  // whenever the page is hidden, so closing the page mid-edit keeps it. It holds only the edited components.
  const draftSaveFailed = useRef(false);
  const lastDraftSave = useRef(0);
  const draftStored = useRef(initial.draftStored);
  const draftTimer = useRef<number>(undefined);
  const storeDraft = useCallback(() => {
    window.clearTimeout(draftTimer.current); draftTimer.current = undefined;
    const pending = draftRef.current;
    if (!pending) return;
    const saved = saveDesignDraft(pending);
    lastDraftSave.current = performance.now();
    if (saved) draftStored.current = true;
    else if (!draftSaveFailed.current) notify('Unable to save designer changes in this browser. Open the playground to save them with the project.', true);
    draftSaveFailed.current = !saved;
  }, [notify]);
  useEffect(() => {
    if (!draft || draftTimer.current !== undefined) return;
    const wait = lastDraftSave.current + 300 - performance.now();
    if (wait <= 0) storeDraft(); else draftTimer.current = window.setTimeout(storeDraft, wait);
  }, [draft, storeDraft]);
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === 'hidden') storeDraft(); };
    window.addEventListener('pagehide', storeDraft); document.addEventListener('visibilitychange', hidden);
    return () => { window.removeEventListener('pagehide', storeDraft); document.removeEventListener('visibilitychange', hidden); window.clearTimeout(draftTimer.current); };
  }, [storeDraft]);
  // Once committed edits are saved with the workspace, the separately stored draft is no longer needed.
  useEffect(() => {
    if (!draft && draftStored.current && savedArchive.current === archive) { clearDesignDraft(); draftStored.current = false; }
  }, [draft, archive]);
  const viewer = !!session && !actor;
  useLayoutEffect(() => memoryStore.set(project.memory), [memoryStore, project.memory]);
  const functions = useMemo(() => scriptFunctions(project.scripts), [project.scripts]);
  // Live rooms leave script editing to the host unless the host lets players edit them.
  // Game master mode: always open to the host (offline, to whoever is at the screen), and to seats the host marks as game
  // masters in Players. It shows hidden pieces and lets you change what your seat normally can't, marked red.
  const hosting = !session || session.host === session.identity;
  const gameMasterAllowed = hosting || (!viewer && !!project.players.find(player => player.id === actor)?.gameMaster);
  const gameMaster = gameMasterMode && gameMasterAllowed;
  // A draft you load (or open the app with) starts in game master mode, since you're making the game there; a finished
  // project's session, and another host's room, start without it (joining or leaving one starts the mode afresh).
  const loadedKey = open ? JSON.stringify([open.projectId, open.session ?? '', hosting]) : '';
  if (gameMasterFor !== loadedKey) {
    setGameMasterFor(loadedKey);
    setGameMasterMode(!!open && hosting && !open.session && histories[open.projectId]?.status !== 'finished');
  }
  // The table settings change only in game master mode (see src/tableRules.ts); otherwise, why not.
  const tableSettingsLocked = gameMaster ? undefined : gameMasterAllowed ? 'Turn on game master mode (Actions menu, at the table) to change the table settings.'
    : 'Only the host, and players the host marks as game masters, change the table settings, in game master mode.';
  const scriptEditor = hosting || gameMaster || (!!project.settings.scriptEditing && !viewer);
  // The Scripting menu (scripts, memory, data sources, building with an AI) is game master mode's, and every seated
  // player's when the table lets players edit scripts.
  const scriptingMenu = gameMaster || (!!project.settings.scriptEditing && !viewer);
  const seenLog = useRef<{ project: string; seq: number }>(undefined);
  useEffect(() => {
    const log = project.scriptLog ?? [], latest = log.at(-1)?.seq ?? 0, seen = seenLog.current;
    seenLog.current = { project: project.id, seq: latest };
    if (!seen || seen.project !== project.id || latest <= seen.seq) return;
    const fresh = log.filter(line => line.seq > seen.seq);
    // Errors from your own actions (or, offline, the first of a repeating update error); announcements for everyone.
    const error = fresh.filter(line => line.level === 'error' && (line.player ? line.player === actor : !session && !line.count)).at(-1);
    // An announcement for some seats only shows to them.
    const announcement = fresh.filter(line => line.level === 'announce' && (!line.to || (!!actor && !viewer && line.to.includes(actor)))).at(-1);
    if (error) notify(`Script error: ${error.text}`, true);
    else if (announcement) notify(announcement.text);
  }, [project.scriptLog, project.id, actor, session, viewer, notify]);
  const hasUpdate = useMemo(() => scriptsMention(project.scripts, 'update'), [project.scripts]);
  const updateInterval = project.settings.updateInterval ?? 1;
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    // Live rooms get update ticks from the server; offline, the open table runs them while the page is visible.
    if (session || home || mode !== 'playground' || !hasUpdate) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void sendRef.current({ type: 'tick', dt: updateInterval, seed: crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff });
    }, updateInterval * 1000);
    return () => window.clearInterval(timer);
  }, [session, home, mode, hasUpdate, updateInterval, project.id]);
  const undoCount = session ? liveUndo.count : workspace.histories[project.id]?.entries.length ?? 0;
  const undoNotice = session ? liveUndo.notice : workspace.histories[project.id]?.notice ?? '';
  const redoCount = session ? liveUndo.redo : workspace.histories[project.id]?.redo?.length ?? 0;
  // Each new undo notice pops up once as a toast when the table is visible, then hides after a few seconds or a click.
  const [undoToast, setUndoToast] = useState<string>();
  const shownNotice = useRef('');
  const noticeKey = `${session?.code ?? 'offline'}:${project.id}:${undoNotice}`;
  useEffect(() => {
    if (!undoNotice) { shownNotice.current = ''; setUndoToast(undefined); return; }
    if (home || mode !== 'playground') { setUndoToast(undefined); return; }
    if (shownNotice.current === noticeKey) return;
    shownNotice.current = noticeKey; setUndoToast(undoNotice);
  }, [undoNotice, noticeKey, home, mode]);
  useEffect(() => { if (!undoToast) return; const timer = setTimeout(() => setUndoToast(undefined), 6000); return () => clearTimeout(timer); }, [undoToast]);
  /** Steps the shared playground history back (undo) or forward again (redo), offline or in the live room. */
  const historyStep = useCallback((step: 'undo' | 'redo') => {
    if (sessionRef.current) {
      void sessionRef.current[step](actor).catch(error => notify(error instanceof Error ? error.message : String(error), true));
      return;
    }
    setWorkspace(current => {
      const source = current.archive.projects.find(p => p.id === projectId);
      if (!source) return current;
      const history = current.histories[projectId] ?? emptyPlaygroundHistory();
      const result = step === 'undo' ? undoPlayground(source, history) : redoPlayground(source, history);
      return {
        archive: { ...current.archive, projects: current.archive.projects.map(p => p.id === projectId ? result.project : p) },
        histories: { ...current.histories, [projectId]: result.history },
      };
    });
  }, [actor, projectId, notify]);
  const undo = useCallback(() => historyStep('undo'), [historyStep]);
  const redo = useCallback(() => historyStep('redo'), [historyStep]);
  /** Whether any of this view's panels show (Shift+0 hides them all, or brings back the ones that showed). */
  const viewPanels: [boolean, (visible: boolean) => void][] = designing
    ? [[libraryVisible, setLibraryVisible], [layersVisible, setLayersVisible], [designerInspectorVisible, setDesignerInspectorVisible]]
    : [[libraryVisible, setLibraryVisible], [layersVisible, setLayersVisible], [handVisible, setHandVisible], [inspectorVisible, setInspectorVisible]];
  const anyPanel = viewPanels.some(([visible]) => visible);
  // Only this view's panels: the other view keeps its own.
  const toggleAllPanels = () => {
    const before = panelsBeforeHiding.current[mode];
    panelsBeforeHiding.current[mode] = anyPanel ? viewPanels.map(([visible]) => visible) : undefined;
    viewPanels.forEach(([, show], index) => show(anyPanel ? false : before?.[index] ?? true));
  };
  // Switching to the designer (or designing another component) scrolls the library to the component being designed.
  const libraryList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (mode === 'designer' && libraryVisible) libraryList.current?.querySelector('.library-item.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [mode, activeComponent?.id, libraryVisible]);
  /** Shift+1–4 toggle the library, the Pieces (or Layers) panel, the hand panel and the inspector; Shift+0 all of them. */
  const togglePanel = (digit: string) => {
    if (digit === '0') toggleAllPanels();
    else if (digit === '1') setLibraryVisible(visible => !visible);
    else if (digit === '2') setLayersVisible(visible => !visible);
    else if (digit === '3') { if (mode === 'playground') setHandVisible(visible => !visible); }
    else if (digit === '4') { if (mode === 'playground') setInspectorVisible(visible => !visible); else setDesignerInspectorVisible(visible => !visible); }
  };
  const panelShortcut = useRef(togglePanel);
  panelShortcut.current = togglePanel;
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      // By key position, so every layout has them; layouts that type digits with Shift (such as AZERTY) keep those for
      // drawing cards instead.
      const digit = /^Digit([0-4])$/.exec(event.code)?.[1];
      if (!digit || !event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || /^[0-9]$/.test(event.key)) return;
      if (home || modal || curtain || event.defaultPrevented || event.isComposing || event.repeat) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
      if (document.querySelector(BLOCKING_DIALOG)) return;
      event.preventDefault();
      panelShortcut.current(digit);
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [home, modal, curtain]);
  /** Saves the loaded project's settings as ordinary commands, so a live room gets them too. */
  const saveProjectSettings = (info: ProjectInfo, patch: Partial<Project['settings']>) => {
    if (info.name !== project.name || info.description !== project.description || (info.icon ?? undefined) !== project.icon) {
      void dispatch({ type: 'projectInfo', name: info.name, description: info.description, icon: info.icon ?? null });
    }
    if (Object.keys(patch).length) {
      // At a shared screen the turn starts with the seat playing there, since the screen follows the turn (as in Table).
      const seat = project.players.findIndex(player => player.id === actor);
      void dispatch({ type: 'settings', patch: patch.turns && !session && seat >= 0 ? { ...patch, turn: seat } : patch });
    }
    setModal(undefined);
  };
  /**
   * Applies what an AI's calls did (the copy-paste bridge) as ordinary actions, in order, stopping at a refusal. A save
   * keeps the table as the calls had it then.
   */
  const applyAiSteps = async (steps: AgentStep[]) => {
    for (const step of steps) {
      if ('undo' in step) { undo(); continue; }
      if ('save' in step) {
        try { notify(saveTable(step.save || snapshotName(step.project), undefined, step.project)); }
        catch (error) { notify(message(error), true); return false; }
        continue;
      }
      if (!await dispatch(step.command)) return false;
    }
    return true;
  };
  // Local AI (src/localMcp.ts): AI tools on this computer use a table that isn't hosted, through Stoliki's local MCP
  // server. The link lives here, so it outlives the window, pauses while the table is hosted (the room has its own AI
  // access), and connects again when this tab reloads. `localAi` counts connects (0 is off), so Connect retries.
  const [localPort, setLocalPort] = useState(() => Number(appStorage.getItem(LOCAL_MCP_PORT_KEY)) || undefined);
  const [localAi, setLocalAi] = useState(() => { try { return sessionStorage.getItem(LOCAL_MCP_KEY) ? 1 : 0; } catch { return 0; } });
  const [localLink, setLocalLink] = useState<LocalAiLink>();
  const localTable = useRef({ home, projectId, name: project.name, actor, apply: applyAiSteps });
  useEffect(() => { localTable.current = { home, projectId, name: project.name, actor, apply: applyAiSteps }; });
  const hosted = !!session;
  useEffect(() => {
    try { if (localAi) sessionStorage.setItem(LOCAL_MCP_KEY, '1'); else sessionStorage.removeItem(LOCAL_MCP_KEY); } catch { /* no session storage */ }
    if (!localAi || hosted) { setLocalLink(undefined); return; }
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import('./localMcp').then(({ answerMcp, linkLocalMcp, LOCAL_MCP_PORT }) => {
      if (cancelled) return;
      const port = localPort ?? LOCAL_MCP_PORT;
      setLocalLink({ port, state: 'searching', calls: 0 });
      const table: LocalTable = {
        // Read from the workspace's own queue, so a tool sees what the calls before it changed.
        state: () => new Promise((resolve, reject) => setWorkspace(current => {
          const { home, projectId } = localTable.current;
          const open = home ? undefined : current.archive.projects.find(p => p.id === projectId);
          queueMicrotask(() => open ? resolve({ project: open, history: current.histories[open.id] ?? emptyPlaygroundHistory() })
            : reject(new Error('No table is open in Stoliki: open one from Home first.')));
          return current;
        })),
        apply: steps => localTable.current.apply(steps),
        seat: () => localTable.current.actor,
        onCall: (tool, ok) => setLocalLink(link => link && { ...link, calls: link.calls + 1, last: { tool, ok } }),
      };
      stop = linkLocalMcp({ port, name: () => localTable.current.home ? '' : localTable.current.name, answer: raw => answerMcp(raw, table),
        onState: state => setLocalLink(link => link && { ...link, state }) });
    }, () => { if (!cancelled) setLocalAi(0); });
    return () => { cancelled = true; stop?.(); };
  }, [localAi, localPort, hosted]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      // Ctrl/Cmd+Z undoes; Ctrl/Cmd+Shift+Z and Ctrl+Y redo.
      const key = event.key.toLowerCase();
      const redoing = key === 'y' && !event.shiftKey || key === 'z' && event.shiftKey;
      if (home || mode !== 'playground' || modal || curtain || event.defaultPrevented || event.isComposing || event.repeat ||
        !(event.ctrlKey || event.metaKey) || event.altKey || !(key === 'z' || redoing)) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"]:not(.table-popup), .floating-window')) return;
      if (document.querySelector(BLOCKING_DIALOG)) return;
      event.preventDefault();
      if (viewer) return;
      if (redoing) { if (redoCount) redo(); }
      else if (undoCount) undo();
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [home, mode, modal, curtain, undoCount, redoCount, undo, redo, viewer]);
  const edit = (id: string, variant?: DesignVariant) => { setComponentId(id); setDesignStart(variant && { id, ...variant }); setMode('designer'); };
  /**
   * Puts the table back as a save had it (the resetTable command): its pieces (with the groups of older saves), stacks, grids, memory and table
   * settings, keeping designs, scripts and seats. One undo step, like any action.
   */
  const resetTable = (snapshot: Snapshot, label: string) => {
    let saved: Project;
    try { saved = restoreSnapshot(snapshot, project); } catch (error) { notify(`Unable to read “${snapshot.name}”: ${message(error)}`, true); return; }
    const turnSeat = saved.players.length ? saved.players[saved.settings.turn % saved.players.length]?.id : undefined;
    void dispatch({ type: 'resetTable', table: {
      instances: saved.instances, ...saved.stacks ? { stacks: saved.stacks } : {}, ...saved.groups ? { groups: saved.groups } : {},
      ...saved.grids ? { grids: saved.grids } : {}, ...saved.memory ? { memory: saved.memory } : {}, settings: saved.settings, ...turnSeat ? { turnSeat } : {},
    } }).then(ok => { if (ok) { setSelected([]); notify(`The table is back to ${label}. Undo puts it back as it was.`); } });
  };
  // What Reset table goes back to: the save this table was loaded from or last saved to, and a finished project's base.
  const openHistory = open ? histories[open.projectId] : undefined;
  const lastSave = open?.from && openHistory ? findSnapshot(openHistory, open.from)?.snapshot : undefined;
  const tableBase = openHistory ? baseSnapshot(openHistory) : undefined;
  /**
   * Saves a picture of every piece on the table (see src/tableSnapshot.ts) at the scale they're seen at, where the
   * player picks in the save dialog (asked first, while the click still counts as theirs), or as a download.
   */
  const screenshotTable = async () => {
    const world = document.querySelector<HTMLElement>('.table-viewport .table-world');
    if (!world?.querySelector(':scope > .table-piece')) { notify('There are no pieces on the table to take a picture of.', true); return; }
    const name = `${project.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Table'} table.png`;
    type Writable = { write: (data: Blob) => Promise<void>; close: () => Promise<void> };
    const picker = (window as unknown as { showSaveFilePicker?: (options: object) => Promise<{ createWritable: () => Promise<Writable> }> }).showSaveFilePicker;
    let file: Awaited<ReturnType<NonNullable<typeof picker>>> | undefined;
    if (picker) {
      try { file = await picker({ suggestedName: name, types: [{ description: 'PNG picture', accept: { 'image/png': ['.png'] } }] }); }
      catch (error) { if (error instanceof DOMException && error.name === 'AbortError') return; notify(message(error), true); return; }
    }
    notify('Taking a picture of the table…');
    try {
      const zoom = Number(getComputedStyle(world).getPropertyValue('--table-zoom')) || 1;
      const fonts = project.components.filter(component => component.kind === 'font' && component.asset).map(component => ({ family: assetFontFamily(component), url: assetUrl(component)! }));
      const shot = await tableSnapshot(world, zoom * uiScale() * (window.devicePixelRatio || 1), fonts);
      if (file) { const writable = await file.createWritable(); await writable.write(shot.blob); await writable.close(); }
      else {
        const url = URL.createObjectURL(shot.blob), anchor = document.createElement('a');
        anchor.href = url; anchor.download = name; anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      notify(`Saved a ${shot.width} × ${shot.height} picture of the table${shot.scaledDown ? ', scaled down to the largest picture a browser makes' : ''}.`);
    } catch (error) { notify(`Couldn’t take the picture: ${message(error)}`, true); }
  };
  const takeSeat = async (playerId: string) => {
    const live = sessionRef.current;
    if (!live) return false;
    const name = settings.name.trim();
    // Mirrors the take_seat reducer: leave any current seat, then claim the empty (or new) one under this player's name.
    const claim = (p: Project): Project => {
      const seat = p.players.find(player => player.id === playerId);
      if (seat?.owner === live.identity) return p;
      if (seat?.owner) throw new Error('Seat is taken.');
      const players = p.players.map(player => player.owner === live.identity ? { ...player, owner: '' } : player === seat ? { ...player, owner: live.identity, name: name.slice(0, 50) || player.name } : player);
      if (!seat && playerId) players.push({ id: playerId, owner: live.identity, name: name.slice(0, 50) || `Player ${players.length + 1}`, color: settings.color, ...nextSeatPlacement(players) });
      return { ...p, players };
    };
    try { await predict(claim, live.takeSeat(playerId, name, settings.color)); return true; }
    catch (error) { notify(error instanceof Error ? error.message : String(error), true); return false; }
  };
  const switchPlayer = (player: Player) => {
    if (session) {
      if (player.owner === session.identity) return;
      if (player.owner) { notify(`${player.name}'s seat is taken by another player.`, true); return; }
      void takeSeat(player.id).then(ok => { if (ok) { setSelected([]); notify(`You took ${player.name}'s seat.`); } });
      return;
    }
    // With the turn tracker on, picking a seat gives it the turn: the screen and the turn go together. While a script
    // has locked the turn (game.lockTurn), it can't be given away.
    if (player.id === actor) return;
    if (project.settings.turns && project.settings.turnLock) { notify(project.settings.turnLock, true); return; }
    setCurtain(project.settings.turns ? { ...player, pass: 'give' } : player); setSelected([]);
  };
  // At a shared screen, taking another seat is the scripts' onSeat (live rooms run it on the server when a seat is taken).
  const seated = useRef<{ project: string; actor?: string }>(undefined);
  useEffect(() => {
    const last = seated.current;
    seated.current = { project: project.id, actor };
    if (session || !actor || !last || last.project !== project.id || last.actor === actor || !scriptsMention(project.scripts, 'onSeat')) return;
    void dispatch({ type: 'interact', event: 'seat', ids: [], ...(last.actor ? { previous: last.actor } : {}), seed: crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actor, project.id, session]);
  // Ending a turn at a shared screen asks for the pass, as game.endTurn does: the curtain then asks the next player to
  // take the screen, and the turn passes when they confirm. Live rooms (and a next player who is already here) just end it.
  const endTurn = (next: Player | undefined) => {
    if (session || !next || next.id === actor) { void dispatch({ type: 'endTurn' }); return; }
    void dispatch({ type: 'passTurn', to: next.id });
  };
  // The curtain stays up until the turn has passed, and the seat switches only if it did.
  const passScreen = (seat: Player & { pass?: 'waiting' | 'give' | 'follow' }) => {
    const index = project.players.findIndex(player => player.id === seat.id);
    const command: Command | undefined = seat.pass === 'waiting' ? { type: 'answerPass', accept: true }
      : seat.pass === 'give' && index >= 0 && index !== project.settings.turn % project.players.length ? { type: 'settings', patch: { turn: index } } : undefined;
    if (!command) { setActor(seat.id); setCurtain(undefined); return; }
    void dispatch(command).then(ok => { if (ok) setActor(seat.id); setCurtain(undefined); });
  };
  const backToCurrent = (seat: Player & { pass?: 'waiting' | 'give' | 'follow' }) => {
    if (seat.pass === 'waiting') void dispatch({ type: 'answerPass', accept: false }).then(() => setCurtain(undefined));
    else setCurtain(undefined);
  };
  // At a shared screen with the turn tracker on, the screen follows the turn. A pass waiting to be taken asks the next
  // player to take the screen; when the turn moves without it (game.setTurn, undo, removing the seat whose turn it was),
  // the curtain asks to pass the screen to whoever's turn it is, with no way back.
  const turnHolder = session ? undefined : turnSeat(project);
  const waiting = session || !project.settings.turns || !project.turnPass ? undefined : project.players.find(player => player.id === project.turnPass!.to);
  useEffect(() => {
    if (home || curtain) return;
    if (waiting) { setCurtain({ ...waiting, pass: 'waiting' }); setSelected([]); return; }
    if (!turnHolder || turnHolder.id === actor) return;
    setCurtain({ ...turnHolder, pass: 'follow' }); setSelected([]);
  }, [home, curtain, waiting, turnHolder, actor]);
  // In a live room nobody shares a screen, so a pass waiting to be taken (game.endTurn) is taken at once: by the seat
  // ending its turn, or by any seated player when that seat is empty. Taking one that's already gone does nothing.
  const answeredPass = useRef('');
  useEffect(() => {
    if (!session || !project.turnPass || !actor) return;
    const holder = turnSeat(project);
    if (holder?.owner && holder.id !== actor) return;
    const key = `${project.turnPass.to}|${project.settings.turn}`;
    if (answeredPass.current === key) return;
    answeredPass.current = key;
    void dispatch({ type: 'answerPass', accept: true });
  }, [session, project, actor, dispatch]);
  const watch = () => { void takeSeat('').then(ok => { if (ok) { setSelected([]); notify('You left your seat and are now watching.'); } }); };
  const newSeat = () => { void takeSeat(uid('player')).then(ok => { if (ok) { setSelected([]); notify('You took a new seat at the table.'); } }); };
  const spawn = (component: Component, rows: number[] = [0], point = { x: 820, y: 450 }, stacked = false) => {
    if (isAsset(component)) { edit(component.id); return; }
    if (viewer) { notify('You are watching as a viewer. Take a seat in Players to play.', true); return; }
    // A bag goes on the table as a bag (an empty one, or an infinite one with its piece).
    if (component.kind === 'bag') {
      void dispatch({ type: 'addBag', stackId: uid('bag'), componentId: component.id, x: point.x, y: point.y }).then(success => { if (success) notify(`Added the bag ${component.name} to the table.`); });
      return;
    }
    if (hasPages(component)) { rows = [0]; stacked = false; }
    if (!rows.length || rows.length > 1000 || rows.some(row => !Number.isSafeInteger(row) || row < 0 || row >= Math.max(component.rows.length, 1))) {
      notify('Choose up to 1,000 valid variants to spawn at once.', true); return;
    }
    // Big components (pictures at their pixel size, say) arrive no more than about 1600 pixels long.
    const scale = Math.max(MIN_PIECE_SCALE, Math.min(component.kind === 'card' ? .72 : .8, 1600 / Math.max(component.width, component.height)));
    if (stacked && rows.length > 1 && canStack([component])) {
      // Spawning never creates stacks, so a new stack is added as one validated paste.
      const stack = uid('stack');
      const instances = rows.map((row, order) => ({ ...makeInstance(component.id, row, point.x, point.y), scale, stack, order }));
      void dispatch({ type: 'paste', instances }).then(success => {
        if (success) { setSelected(instances.map(i => i.id)); notify(`Added a stack of ${instances.length} ${component.name} pieces to the table.`); }
      });
      return;
    }
    const instances = rows.map((row, i) => ({
      ...makeInstance(component.id, row, point.x + (i % 5) * 24, point.y + Math.floor(i / 5) * 24), scale,
    }));
    void dispatch({ type: 'spawn', instances }).then(success => {
      if (success) { setSelected(instances.map(i => i.id)); notify(`Added ${instances.length === 1 ? component.name : `${instances.length} pieces`} to the table.`); }
    });
  };
  const addTemplate = async (kind: TemplateKind) => {
    try {
      const { root, components } = templateBundle(kind);
      validateProject({ ...project, components: [...project.components, ...components] });
      let added = 0;
      for (const component of components) {
        if (!await dispatch({ type: 'component', component })) {
          notify(added ? `Template creation stopped after adding ${added} linked component${added === 1 ? '' : 's'}.` : 'Template could not be created.', true);
          return;
        }
        added++;
      }
      setComponentId(root.id); setMode('designer'); setModal(undefined); notify('A fresh canvas, ready for your ideas.');
    } catch (error) {
      notify(`Template creation failed: ${error instanceof Error ? error.message : String(error)}`, true);
    }
  };
  /**
   * Refreshes the projects' links to each other's components (see src/projectLinks.ts), except in the loaded project
   * while it's live: its room holds its table, so it changes only through the room.
   */
  const relink = (next: Archive) => {
    const refreshed = refreshProjectLinks(next), liveId = sessionRef.current && openRef.current?.projectId;
    const kept = liveId && refreshed !== next && next.projects.find(p => p.id === liveId);
    return kept ? { ...refreshed, projects: refreshed.projects.map(p => p.id === liveId ? kept : p) } : refreshed;
  };
  /** Imports a project or component ZIP: resolves to what it imported, or rejects with why it couldn't. */
  const importZip = async (file: File) => {
    if (file.size > 60 * 1024 * 1024) throw new Error('ZIP imports must be at most 60 MiB.');
    const imported = readPortableZip(new Uint8Array(await file.arrayBuffer()));
    if (imported.kind === 'archive') {
      // Not the render's `archive`: the file imported just before this one may not have rendered yet.
      const archive = archiveRef.current;
      const incoming = imported.archive;
      const ids = new Map(incoming.projects.map(p => [p.id, uid('project')]));
      const projects = incoming.projects.map(p => ({ ...p, id: ids.get(p.id)!, components: p.components.map(c => c.source?.projectId && ids.has(c.source.projectId)
        ? { ...c, source: { ...c.source, projectId: ids.get(c.source.projectId)! } } : c) }));
      if (archive.projects.length + projects.length > 100) throw new Error('A workspace can contain at most 100 projects.');
      if (!projects.length) throw new Error('The imported archive has no projects.');
      // Imported projects go at the top of Home's list, in the archive's order. Their snapshots and sessions come along;
      // a project without draft snapshots starts with one of itself. Each project rests at its latest draft (or base),
      // like every project that isn't loaded.
      const imports = projects.map((project, n) => {
        const old = incoming.projects[n].id, saved = imported.histories[old];
        let history = saved ? remapHistory(saved, ids, project.id) : emptyHistory();
        if (!history.snapshots.length) history = addSnapshot(history, makeSnapshot(project, `${project.name} - initial state`));
        const resting = restingSnapshot(history);
        return { project: resting ? restoreSnapshot(resting, project) : project, history };
      });
      // Links are refreshed before anything is saved, so a link that can't be refreshed leaves no snapshots behind.
      const next = relink({ ...archive, projects: [...imports.map(item => item.project), ...archive.projects] });
      const written: string[] = [];
      try { for (const { project, history } of imports) { saveHistory(project.id, history); written.push(project.id); } }
      catch (error) { written.forEach(removeHistory); throw new Error(`The snapshots couldn't be saved in this browser: ${message(error)}`); }
      historiesRef.current = { ...historiesRef.current, ...Object.fromEntries(imports.map(({ project, history }) => [project.id, history])) };
      setHistories(historiesRef.current);
      archiveRef.current = next;
      setArchive(next);
      setStorageError(null);
      const snapshots = imports.reduce((sum, { history }) => sum + history.snapshots.length + history.sessions.reduce((total, session) => total + session.snapshots.length, 0), 0);
      return `Imported ${projects.length} project${projects.length === 1 ? '' : 's'} with ${snapshots} snapshot${snapshots === 1 ? '' : 's'}.${home ? '' : ' Load them from Home.'}`;
    }
    if (home) throw new Error('Open a project before importing a component.');
    const bundle = remapComponentBundle(imported.bundle);
    const remapped = { ...bundle, components: withUniqueAssetNames(bundle.components, project.components) };
    validateProject({ ...project, components: [...project.components, ...remapped.components] });
    if (!await dispatch({ type: 'addComponents', components: remapped.components })) throw new Error('Components could not be imported.');
    edit(remapped.rootId);
    return `Imported ${remapped.components.length} linked component${remapped.components.length === 1 ? '' : 's'}.`;
  };
  const importFile = async (file?: File) => {
    if (!file) return;
    try { notify(await importZip(file)); } catch (error) { notify(`Import failed: ${message(error)}`, true); }
  };
  /**
   * Imports project ZIPs (several picked on Home) one at a time, in the order given, each once the one before has
   * finished; Home's import window shows how each went. A file that fails doesn't stop the ones after it, and the toast
   * sums up.
   */
  const importFiles = async (files: readonly File[], report: (index: number, outcome: ImportOutcome) => void) => {
    const failed: string[] = [];
    for (const [index, file] of files.entries()) {
      report(index, { state: 'importing' });
      // Its row says so before the ZIP is read, which holds up the page.
      await new Promise(resolve => setTimeout(resolve, 0));
      try { report(index, { state: 'done', message: await importZip(file) }); }
      catch (error) { failed.push(file.name); report(index, { state: 'failed', message: `Import failed: ${message(error)}` }); }
    }
    notify(importSummary(files.length, failed), failed.length > 0);
  };
  /** Imports a PDF as a book (and the PDF itself as an asset the book shows), then opens the book in the designer. */
  const importPdf = async (file?: File) => {
    if (!file) return;
    try {
      const { importPdfBook } = await import('./pdfBook');
      const components = withUniqueAssetNames(await importPdfBook(file), project.components);
      validateProject({ ...project, components: [...project.components, ...components] });
      if (await dispatch({ type: 'addComponents', components })) {
        edit(components[1].id); setModal(undefined);
        notify(`Imported ${file.name} as a book of ${components[1].rows.length} page${components[1].rows.length === 1 ? '' : 's'}.`);
      }
    } catch (error) { notify(`PDF import failed: ${message(error)}`, true); }
  };
  /** Imports a PDF as an asset alone (Add component → Basic → PDF), for image layers to show its pages. */
  const importPdfDocument = async (file?: File) => {
    if (!file) return;
    try {
      const { importPdfDocument: read } = await import('./pdfBook');
      const components = withUniqueAssetNames([await read(file)], project.components);
      validateProject({ ...project, components: [...project.components, ...components] });
      if (await dispatch({ type: 'addComponents', components })) {
        edit(components[0].id); setModal(undefined);
        notify(`Imported ${file.name}. Choose it on an image layer, with the page to show.`);
      }
    } catch (error) { notify(`PDF import failed: ${message(error)}`, true); }
  };
  /**
   * Adds a predefined component (see src/presets.ts): the parts the project lacks, reusing those it has, and the
   * functions the Table buttons script lacks; then opens it in the designer.
   */
  const addPreset = async (kind: PresetKind) => {
    const { title } = PRESETS[kind];
    try {
      const plan = planPreset(project, kind);
      const scripts = plan.script ? [...(project.scripts ?? []).filter(script => script.id !== plan.script!.id), plan.script] : project.scripts;
      validateProject({ ...project, components: [...project.components, ...plan.components], scripts });
      if (plan.components.length && !await dispatch({ type: 'addComponents', components: plan.components })) throw new Error('its components could not be added');
      if (plan.script && !await dispatch({ type: 'script', script: plan.script })) throw new Error('its script could not be saved');
      setComponentId(plan.root); setMode('designer'); setModal(undefined);
      const reused = plan.reused.length ? ` It reuses ${plan.reused.join(', ')}, already in this project.` : '';
      notify(plan.components.some(component => component.id === plan.root)
        ? `Added ${title}. Drag it onto the table to use it.${reused}` : `${title} is already in this project: drag more onto the table from the library.`);
    } catch (error) { notify(`${title} could not be added: ${message(error)}`, true); }
  };
  /** Adds a project made from another app's save (a Tabletop Simulator import) at the top of Home, starting with a snapshot of itself. */
  const addImportedProject = (project: Project) => {
    let saved = false;
    try {
      if (archive.projects.length >= 100) throw new Error('A workspace can contain at most 100 projects.');
      validateProject(project);
      const history = addSnapshot(emptyHistory(), makeSnapshot(project, `${project.name} - initial state`));
      saveHistory(project.id, history); saved = true;
      historiesRef.current = { ...historiesRef.current, [project.id]: history };
      setHistories(historiesRef.current);
      setArchive(relink({ ...archive, projects: [project, ...archive.projects] }));
      setStorageError(null);
      notify(`Imported ${project.name}.`);
      return true;
    } catch (error) {
      if (saved) removeHistory(project.id);
      notify(`Import failed: ${message(error)}`, true);
      return false;
    }
  };
  const importAssets = async (files: FileList | null, kind: 'texture' | 'font' | 'model') => {
    if (!files?.length) return;
    try {
      // A Unity asset bundle is a model and the textures its materials use (the model first), each texture once across
      // the bundles and the project's own textures.
      const left: string[] = [];
      const batch = bundleBatch(project.components);
      const imported = (await Promise.all(Array.from(files, async file => {
        if (kind !== 'model' || !await isBundleFile(file)) return [await importAsset(file, kind)];
        const { components, notes } = await bundleComponents(file, batch);
        left.push(...notes);
        return components;
      }))).flat();
      const components = withUniqueAssetNames(imported, project.components);
      validateProject({ ...project, components: [...project.components, ...components] });
      if (await dispatch({ type: 'addComponents', components })) {
        edit(components[0].id); setModal(undefined);
        notify(`Imported ${components.length} asset${components.length === 1 ? '' : 's'}.${left.length ? ` ${[...new Set(left)].join(' ')}` : ''}`);
      }
    } catch (error) { notify(`Asset import failed: ${error instanceof Error ? error.message : String(error)}`, true); }
  };
  /** Exports projects (Export all, or those selected on Home) as one ZIP, each with all its snapshots and sessions. */
  const exportProjects = (projects: Project[], name: string) => {
    try { downloadZip(name, createPortableZip({ ...archive, projects }, Object.fromEntries(projects.flatMap(p => histories[p.id] ? [[p.id, histories[p.id]]] : [])))); }
    catch (error) { notify(`Export failed: ${message(error)}`, true); }
  };
  /** Exports a project with the chosen snapshots (by default all of them) and the sessions they belong to. */
  const exportProject = (project: Project, snapshotIds?: ReadonlySet<string>) => {
    try {
      const history = histories[project.id];
      const chosen = history && (snapshotIds ?? new Set([...history.snapshots, ...history.sessions.flatMap(session => session.snapshots)].map(snapshot => snapshot.id)));
      downloadZip(`${project.name}.stoliki.zip`, projectZip(project, history && chosen?.size ? selectHistory(history, chosen) : undefined));
      return true;
    } catch (error) { notify(`Export failed: ${message(error)}`, true); return false; }
  };
  /**
   * Joins (or, as `host`, opens) a room. `resume` rejoins the room this tab was in, after a reload or a lost connection,
   * taking its seat back when it's still free; `quiet` (a reconnect) leaves the screen as it is. Resolves to why it
   * couldn't connect, or undefined once connected.
   */
  const join = async (host: boolean, code = roomCode, resume?: LiveResume, quiet = false): Promise<string | undefined> => {
    const fromHome = home;
    // Already in that room (it carries on in the background while Home shows): back to its table.
    if (sessionRef.current?.code === code) { if (!quiet) { setHome(false); setModal(undefined); } return; }
    const target = resume ?? { uri, database };
    setConnecting(true); setConnectionError('');
    try {
      const { uri } = target;
      if (!/^https?:\/\//.test(uri) && !/^wss?:\/\//.test(uri)) throw new Error('Use an http(s) or ws(s) SpaceTimeDB address.');
      if (!/^[A-Z0-9-]{4,40}$/.test(code)) throw new Error('Use 4-40 uppercase letters, digits or hyphens for the room code.');
      const { connectRoom } = await import('./multiplayer');
      // Once this session is no longer this page's (it was left, or another took its place), its late updates are dropped.
      let self: LiveSession | undefined;
      const live = await connectRoom({
        uri, database: target.database, code, host, project, playerId: host ? actor : '', name: settings.name.trim(), color: settings.color, closeOnLeave: host && closeOnLeave,
      }, (next, history, room) => {
        if (self && sessionRef.current !== self) return;
        storeProject(next); setLiveUndo(history); setLiveRoom(room);
      }, message => notify(message, true), reason => {
        if (self && sessionRef.current !== self) return;
        const ended = sessionRef.current;
        sessionRef.current = undefined; setSession(undefined);
        if (reason === 'lost' && ended) { reconnect.current(ended.code); return; }
        storeLiveRoom(undefined);
        notify(ended?.host && ended.host === ended.identity ? 'Your room was closed. Your latest table is saved locally.'
          : 'The host closed the room. Your latest table is saved locally.', true);
      });
      self = live;
      const row = [...live.connection.db.roomState.iter()][0];
      const room = row ? JSON.parse(row.state) as Project : undefined;
      // Joining another project's table closes the loaded project; the room's project is loaded, starting from a
      // snapshot of the table as it was joined.
      if (room && openRef.current?.projectId !== room.id) {
        unloadProject();
        let history = historiesRef.current[room.id] ?? emptyHistory();
        let from = latestSnapshot(history)?.id;
        if (!from) {
          const snapshot = makeSnapshot(room, `${room.name} - joined`);
          history = addSnapshot(history, snapshot);
          if (commitHistory(room.id, history)) from = snapshot.id;
        }
        setOpen({ projectId: room.id, ...(from ? { from } : {}) });
      }
      // The room left open in the background (when its table is the one joined, it wasn't closed above).
      if (sessionRef.current) leave();
      liveTarget.current = { uri, database: target.database };
      sessionRef.current = live; setSession(live);
      let ownPlayer = room?.players.find(p => p.owner === live.identity);
      // Back after a reload or a dropped connection: the seat played before, unless someone took it meanwhile.
      const seat = resume?.seat ? room?.players.find(p => p.id === resume.seat) : undefined;
      if (!ownPlayer && seat && !seat.owner) {
        try { await live.takeSeat(seat.id, settings.name.trim(), settings.color); ownPlayer = seat; } catch { /* pick a seat instead */ }
      }
      setActor(ownPlayer?.id ?? '');
      if (resume && (ownPlayer || !resume.seat)) {
        if (!quiet) { setCurtain(undefined); setSelected([]); setHome(false); setMode('playground'); setModal(undefined); }
        notify(`Rejoined ${code}${ownPlayer ? '' : ', watching'}.`);
        return;
      }
      setCurtain(undefined); setSelected([]); setHome(false);
      if (fromHome || resume) setMode('playground');
      // AI access chosen in the Host online window: a fresh key, shown in the live dialog, which stays open for it.
      const agentKey = host && hostAiAccess ? newAgentKey() : '';
      if (agentKey) { setLiveRoom(room => ({ ...room, agentKey })); void live.setAgentKey(agentKey).catch(error => notify(message(error), true)); }
      if (ownPlayer && agentKey) { setModal('session'); notify(`Connected to ${code}. Copy the AI connector address to your AI tool.`); }
      else if (ownPlayer) { setModal(undefined); notify(`Connected to ${code}. Welcome to the table.`); }
      else { setMode('playground'); setModal('seat'); notify(resume ? `Rejoined ${code}, but your seat was taken. Pick a seat or watch.` : `Connected to ${code}. Pick a seat or watch.`); }
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      if (!resume) setConnectionError(why);
      return why;
    }
    finally { setConnecting(false); }
  };
  /** After the connection to a room drops, rejoins it (in the same seat) a few times before giving up. */
  const reconnect = useRef((code: string) => { void code; });
  reconnect.current = (code: string) => {
    if (readLiveRoom()?.code !== code) { notify('Disconnected. Your latest table is saved locally.', true); return; }
    notify('Lost the connection to the room. Reconnecting…', 'warning');
    let attempt = 0;
    const retry = () => {
      const room = readLiveRoom();
      // Left on purpose, or in a room again, meanwhile.
      if (room?.code !== code || sessionRef.current) return;
      void joinRef.current(false, code, room, true).then(why => {
        if (!why || sessionRef.current || readLiveRoom()?.code !== code) return;
        if (++attempt < RECONNECT_DELAYS.length && !/not found|no longer exists/i.test(why)) { window.setTimeout(retry, RECONNECT_DELAYS[attempt]); return; }
        storeLiveRoom(undefined);
        notify(`Disconnected: ${why} Your latest table is saved locally.`, true);
      });
    };
    window.setTimeout(retry, RECONNECT_DELAYS[0]);
  };
  const joinRef = useRef(join);
  joinRef.current = join;
  // Remember the room this tab is in, and the seat played, so a reload rejoins it (see LIVE_ROOM_KEY).
  useEffect(() => { if (session && liveTarget.current) storeLiveRoom({ ...liveTarget.current, code: session.code, seat: actor }); }, [session, actor]);
  // A reload (F5, or the dev server reloading the page) rejoins the room this tab was in.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    const room = readLiveRoom();
    if (!room) return;
    notify(`Rejoining ${room.code}…`);
    void joinRef.current(false, room.code, room).then(why => {
      if (!why) return;
      storeLiveRoom(undefined);
      notify(`Couldn't rejoin ${room.code}: ${why} Your table is saved locally.`, true);
    });
  }, [notify]);
  /** Leaves the live room, keeping the table here; a room its host set to close when they leave closes too. */
  const leave = (tell = false) => {
    storeLiveRoom(undefined);
    const live = sessionRef.current;
    if (!live) return;
    const closes = live.host === live.identity && liveRoom.closeOnLeave;
    void live.leave();
    sessionRef.current = undefined; setSession(undefined); setModal(undefined);
    if (closes) notify('Left and closed the room. Your table is saved locally.');
    else if (tell) notify('Left the live session. The latest table is saved locally.');
  };
  /** Closes (deletes) the live room for everyone; its host keeps the table here. */
  const closeRoom = async () => {
    const live = sessionRef.current;
    if (!live) return;
    try { await live.close(); } catch (error) { notify(message(error), true); return; }
    storeLiveRoom(undefined);
    if (sessionRef.current === live) { sessionRef.current = undefined; setSession(undefined); }
    setModal(undefined);
    notify('Closed the room for everyone. Your table is saved locally.');
  };
  /** Shows Home. A live room carries on in the background (Continue goes back to it); closing the project leaves it. */
  const showHome = () => {
    setHome(true); setModal(undefined); setCurtain(undefined); setSelected([]);
  };
  /**
   * Saves a project's history in this browser, or says why it couldn't (for example, when storage is full): to the player,
   * or to `fail`.
   */
  const commitHistory = (projectId: string, next: History, fail = (why: string) => notify(why, true)) => {
    if (brokenHistories.includes(projectId)) { fail('This project\'s saved snapshots couldn\'t be read. Download them from the notice at the top first.'); return false; }
    try { saveHistory(projectId, next); }
    catch (error) { fail(`Not saved: ${message(error)}. Delete some snapshots or export them to make room.`); return false; }
    historiesRef.current = { ...historiesRef.current, [projectId]: next };
    setHistories(historiesRef.current);
    return true;
  };
  /** Changes a project's history; a project that isn't loaded then rests at its (possibly new) latest draft or base. */
  const updateHistory = (projectId: string, change: (history: History) => History) => {
    let next: History;
    try { next = change(historiesRef.current[projectId] ?? emptyHistory()); } catch (error) { notify(message(error), true); return false; }
    if (!commitHistory(projectId, next)) return false;
    if (openRef.current?.projectId !== projectId) restHead(projectId, next);
    return true;
  };
  /** Puts a project that isn't loaded back at its latest draft snapshot, or its base when finished. */
  const restHead = (projectId: string, history: History) => {
    const resting = restingSnapshot(history);
    if (resting) setWorkspace(current => {
      const head = current.archive.projects.find(p => p.id === projectId);
      if (!head) return current;
      let rested: Project;
      try { rested = restoreSnapshot(resting, head); } catch { return current; }
      const histories = { ...current.histories }; delete histories[projectId];
      let next = { ...current.archive, projects: current.archive.projects.map(p => p === head ? rested : p) };
      try { next = refreshProjectLinks(next); } catch { /* keep the links as they were */ }
      return { archive: next, histories };
    });
  };
  /** The loaded project as it is now, with any designer edits still held or pending. */
  const currentTable = () => { designerFlush.current?.(); return withDraft(committed, draftRef.current); };
  /** Runs `then`, first asking to save the loaded project's changes since its last snapshot (to `target`: why it is left). */
  const leaveProject = (target: string, then: () => void) => {
    const current = openRef.current;
    if (current && current.projectId === committed.id && hasUnsavedChanges(currentTable(), historiesRef.current[current.projectId], current)) setUnsaved({ target, then });
    else then();
  };
  /**
   * Saves the loaded table (or `table`, the loaded project as an AI's calls left it) as a snapshot: to its session when
   * playing one, otherwise to the drafts; as a new snapshot, or over one of that session's (or of the drafts). Returns
   * what to tell the player, or throws why it couldn't.
   */
  const saveTable = (name: string, overwrite?: string, table?: Project) => {
    const current = openRef.current;
    if (!current) throw new Error('Snapshot not saved: no project is open.');
    if (table && table.id !== current.projectId) throw new Error('Snapshot not saved: the open project isn\'t the one to save.');
    let snapshot: Snapshot, history: History, next: History, replaced: Snapshot | undefined;
    try {
      snapshot = makeSnapshot(table ?? currentTable(), name);
      history = historiesRef.current[current.projectId] ?? emptyHistory();
      replaced = overwrite ? findSnapshot(history, overwrite)?.snapshot : undefined;
      next = overwrite ? overwriteSnapshot(history, overwrite, snapshot, current.session) : addSnapshot(history, snapshot, current.session);
    } catch (error) { throw new Error(`Snapshot not saved: ${message(error)}`); }
    let refused = '';
    if (!commitHistory(current.projectId, next, why => { refused = why; })) throw new Error(refused);
    setOpen({ ...current, from: snapshot.id });
    const session = findSession(history, current.session);
    const saved = replaced ? `Overwrote “${replaced.name}”${replaced.name === snapshot.name ? '' : ` with “${snapshot.name}”`}` : `Saved “${snapshot.name}”`;
    return session ? `${saved} ${replaced ? 'in' : 'to'} ${session.name}.` : replaced ? `${saved} in the drafts.` : `Saved the draft snapshot “${snapshot.name}”.`;
  };
  /** Saves the loaded table as a snapshot (see saveTable) and says how it went. */
  const saveSnapshot = (name: string, overwrite?: string) => {
    try { notify(saveTable(name, overwrite)); return true; }
    catch (error) { notify(message(error), true); return false; }
  };
  /** Makes a save AI tools asked for in the room this browser hosts, and returns what came of it for them. */
  const saveRequested = useRef<(request: SaveRequest) => string>(undefined);
  saveRequested.current = request => {
    try {
      const saved = saveTable(request.name || snapshotName(request.project), undefined, request.project);
      notify(`AI access: ${saved}`);
      return saved;
    } catch (error) { notify(`AI access: ${message(error)}`, true); return message(error); }
  };
  useEffect(() => session?.watchSaves(request => {
    const result = saveRequested.current?.(request) ?? 'Snapshot not saved.';
    session.confirmSave(request.id, result).catch(() => undefined);
  }), [session]);
  /** Closes the loaded project: leaves its live room, drops designer edits not yet saved and resets it to where it rests. */
  const unloadProject = () => {
    const previous = openRef.current;
    if (!previous) return;
    if (sessionRef.current) leave();
    setDraft(undefined); setCurtain(undefined); setSelected([]);
    restHead(previous.projectId, historiesRef.current[previous.projectId] ?? emptyHistory());
    setWorkspace(current => { const histories = { ...current.histories }; delete histories[previous.projectId]; return { ...current, histories }; });
    setOpen(undefined);
  };
  /** Loads a snapshot as the working copy of its project (closing the project loaded before), from the drafts or a session. */
  const switchTo = (projectId: string, snapshot: Snapshot, session?: string) => {
    const head = archive.projects.find(p => p.id === projectId);
    if (!head) { notify('That project no longer exists.', true); return false; }
    let loaded: Project;
    try { loaded = restoreSnapshot(snapshot, head); } catch (error) { notify(`Unable to load “${snapshot.name}”: ${message(error)}`, true); return false; }
    unloadProject();
    setWorkspace(current => {
      const histories = { ...current.histories }; delete histories[projectId];
      let next = { ...current.archive, projects: current.archive.projects.map(p => p.id === projectId ? loaded : p) };
      try { next = refreshProjectLinks(next); } catch { /* keep the links as they were */ }
      return { archive: next, histories };
    });
    setOpen({ projectId, ...(session ? { session } : {}), from: snapshot.id });
    setProjectId(projectId); setActor(startingSeat(loaded)); setComponentId(loaded.components[0]?.id);
    setSelected([]); setSearch(''); setFilter('all'); setMode('playground'); setHome(false);
    setModal(undefined); setHistoryFor(undefined); setChooser(undefined);
    return true;
  };
  /**
   * Loads (or closes) a project with a progress bar under its card on Home: Home and the bar paint first (a big project's
   * first render, or clearing its table, takes a while), then `load` runs. A loaded table renders behind Home, which stays
   * until the table's pictures have loaded (see usePictureWait); a table that was on screen stays behind it until then.
   * If `load` fails, the workspace that was on screen comes back.
   */
  const withProgress = (projectId: string, detail: string, load: () => boolean, closing = false) => {
    const keepTable = !home;
    setProgress({ projectId, detail, drawn: false, keepTable, ...closing ? { closing } : {} });
    setHome(true); setModal(undefined);
    let ran = false;
    const run = () => {
      if (ran) return;
      ran = true;
      if (!load()) { setProgress(undefined); if (keepTable) setHome(false); return; }
      if (closing) { setProgress(undefined); return; }
      // switchTo shows the workspace: it stays behind Home until its pictures have loaded.
      setHome(true);
      setProgress(current => current && { ...current, drawn: true });
    };
    // After the next frame has painted; a hidden tab paints no frames, so it doesn't wait for one long.
    requestAnimationFrame(() => window.setTimeout(run));
    window.setTimeout(run, 250);
  };
  /** Loads a project from Home: a draft loads its latest snapshot; a finished one asks to start a game or continue one. */
  const loadProject = (id: string) => {
    const head = archive.projects.find(p => p.id === id);
    if (!head) return;
    const history = historiesRef.current[id] ?? emptyHistory();
    if (baseSnapshot(history)) { setChooser(id); return; }
    leaveProject(`load ${head.name}`, () => {
      let current = historiesRef.current[id] ?? emptyHistory(), latest = latestSnapshot(current);
      if (!latest) {
        latest = makeSnapshot(head, `${head.name} - initial state`);
        current = addSnapshot(current, latest);
        if (!commitHistory(id, current)) return;
      }
      const snapshot = latest;
      withProgress(id, `From “${snapshot.name}”`, () => {
        if (!switchTo(id, snapshot)) return false;
        notify(`Loaded ${head.name} from “${snapshot.name}”.`);
        return true;
      });
    });
  };
  const startGame = (id: string, name: string) => {
    const head = archive.projects.find(p => p.id === id);
    if (!head) return;
    leaveProject(`start a game of ${head.name}`, () => {
      withProgress(id, `New game: ${name}`, () => {
        try {
          const { history, session } = startSession(historiesRef.current[id] ?? emptyHistory(), name);
          if (!commitHistory(id, history) || !switchTo(id, session.snapshots[0], session.id)) return false;
          notify(`Started ${session.name} from “${session.baseName}”.`);
          return true;
        } catch (error) { notify(message(error), true); return false; }
      });
    });
  };
  const continueSession = (id: string, sessionId: string) => {
    const history = historiesRef.current[id], latest = history && latestSnapshot(history, sessionId);
    const session = history && findSession(history, sessionId);
    if (!latest || !session) { notify('That session no longer exists.', true); return; }
    leaveProject(`continue ${session.name}`, () => withProgress(id, `Continuing ${session.name}`, () => {
      if (!switchTo(id, latest, sessionId)) return false;
      notify(`Continuing ${session.name} from “${latest.name}”.`);
      return true;
    }));
  };
  const loadSnapshot = (id: string, snapshotId: string) => {
    const found = historiesRef.current[id] && findSnapshot(historiesRef.current[id], snapshotId);
    if (!found) { notify('That snapshot no longer exists.', true); return; }
    leaveProject(`load “${found.snapshot.name}”`, () => withProgress(id, `From “${found.snapshot.name}”${found.session ? ` in ${found.session.name}` : ''}`, () => {
      if (!switchTo(id, found.snapshot, found.session?.id)) return false;
      notify(`Loaded “${found.snapshot.name}”${found.session ? ` from ${found.session.name}` : ''}.`);
      return true;
    }));
  };
  const closeProject = () => {
    const current = openRef.current, head = current && archive.projects.find(p => p.id === current.projectId);
    if (!current) return;
    // Clearing a big table takes a while, so Home shows first, with a progress bar under the project.
    leaveProject(`close ${head?.name ?? 'it'}`, () => withProgress(current.projectId, 'Closing', () => {
      const live = sessionRef.current, closes = !!live && live.host === live.identity && liveRoom.closeOnLeave;
      unloadProject(); setHome(true); setModal(undefined);
      notify(`Closed ${head?.name ?? 'the project'}${closes ? ' and its live room' : live ? ' and left its live room' : ''}.${live ? ' Your table is saved locally.' : ''}`);
      return true;
    }, true));
  };
  /** Props shared by the snapshot manager on Home and in the Load dialog. */
  const historyProps = (id: string) => ({
    history: histories[id] ?? emptyHistory(), open: open?.projectId === id ? open : undefined,
    onLoad: (snapshotId: string) => loadSnapshot(id, snapshotId), onContinue: (sessionId: string) => continueSession(id, sessionId),
    onStartGame: (name: string) => startGame(id, name),
    onCloneSession: (sessionId: string, name: string) => {
      let cloned: { from: string; name: string } | undefined;
      if (updateHistory(id, history => {
        const result = cloneSession(history, sessionId, name);
        cloned = { from: findSession(history, sessionId)!.name, name: result.session.name };
        return result.history;
      }) && cloned) notify(`Cloned ${cloned.from} as ${cloned.name}.`);
    },
    onRename: (itemId: string, name: string) => updateHistory(id, history => renameItem(history, itemId, name)),
    onDeleteSnapshot: (snapshotId: string) => updateHistory(id, history => deleteSnapshot(history, snapshotId, openRef.current?.projectId === id ? openRef.current : undefined)),
    onDeleteSession: (sessionId: string) => updateHistory(id, history => deleteSession(history, sessionId, openRef.current?.projectId === id ? openRef.current : undefined)),
    onStatus: (status: History['status'], baseId?: string) => updateHistory(id, history => setStatus(history, status, baseId)),
    onExport: () => setExportFor(id),
  });
  // Home says whether the loaded project has changes since its last snapshot.
  const homeDirty = useMemo(() => home && !!open && open.projectId === committed.id && hasUnsavedChanges(project, histories[open.projectId], open), [home, open, project, committed.id, histories]);
  const createProject = (name: string, description = '', game?: GameProjectId) => {
    if (archive.projects.length >= 100) { notify('A workspace can contain at most 100 projects.', true); return; }
    if (!validName(settings.name)) {
      setNameRequired(true); setModal('settings');
      notify('Choose a player name in Settings before creating a project.', true);
      return;
    }
    const profile = { name: settings.name.trim(), color: settings.color };
    // A new project starts as a draft with a snapshot of its initial table, and is loaded in place of the loaded one.
    leaveProject('create a new project', () => {
      const next = game ? gameProject(game, name, description, profile) : blankProject(name, description, profile);
      const snapshot = makeSnapshot(next, `${next.name} - initial state`);
      unloadProject();
      setProject(next); setActor(startingSeat(next)); setComponentId(undefined); setSelected([]);
      setSearch(''); setFilter('all'); setMode('playground'); setModal(game ? undefined : 'templates');
      setOpen({ projectId: next.id, ...(commitHistory(next.id, addSnapshot(emptyHistory(), snapshot)) ? { from: snapshot.id } : {}) });
    });
  };
  const copyLinked = async (component: Component) => {
    try {
      const local = localComponentCopy(project, component.id);
      const copy = { ...local, components: withUniqueAssetNames(local.components, project.components) };
      if (await dispatch({ type: 'addComponents', components: copy.components })) { edit(copy.rootId); notify('Created an editable local copy, including nested artwork.'); }
    } catch (error) { notify(`Unable to copy component: ${String(error)}`, true); }
  };
  // The Models filter shows only while the project has a model; with the last one gone it shows everything again.
  useEffect(() => { if (filter === 'model' && !project.components.some(item => item.kind === 'model')) setFilter('all'); }, [filter, project.components]);
  const visible = useMemo(() => project.components.filter(c => (libraryTab === 'linked') === !!c.source && c.name.toLowerCase().includes(search.toLowerCase()) && (filter === 'all' || c.kind === filter)), [project.components, search, filter, libraryTab]);
  const linkedCount = project.components.filter(c => c.source).length;
  // The library shows the tab of the component being edited: a component just linked, or a local copy just made.
  const activeLinked = !!activeComponent?.source;
  useEffect(() => { if (componentId) setLibraryTab(activeLinked ? 'linked' : 'local'); }, [componentId, activeLinked]);
  const libraryActions = useRef<{ dispatch: typeof dispatch; edit: typeof edit; spawn: typeof spawn; place: (component: Component) => void; copyLinked: (component: Component) => Promise<void> }>(undefined!);
  // Scripts are listed after the components (under All and Scripts), and found by the library search too.
  const visibleScripts = libraryTab === 'local' && (filter === 'all' || filter === 'script') ? (project.scripts ?? []).filter(script => script.name.toLowerCase().includes(search.toLowerCase())) : [];
  // Grids reorder across (the left and right halves of a tile); the list reorders up and down. Components and scripts
  // each reorder among themselves.
  const dropSide = (e: React.DragEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return (libraryView !== 'list' ? e.clientX < rect.left + rect.width / 2 : e.clientY < rect.top + rect.height / 2) ? 'before' as const : 'after' as const;
  };
  const isScript = (id?: string) => !!id && !!project.scripts?.some(script => script.id === id);
  const reorderTarget = (id: string, script: boolean, onDrop: (dragged: string, position: 'before' | 'after') => unknown) => ({
    onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
      if (!libraryDrag || libraryDrag === id || isScript(libraryDrag) !== script) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      setLibraryDrop({ id, position: dropSide(e) });
    },
    onDragLeave: (e: React.DragEvent<HTMLDivElement>) => {
      if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setLibraryDrop(undefined);
    },
    onDrop: (e: React.DragEvent<HTMLDivElement>) => {
      if (!libraryDrag || isScript(libraryDrag) !== script) return;
      e.preventDefault();
      if (libraryDrag !== id) void onDrop(libraryDrag, dropSide(e));
      setLibraryDrag(undefined); setLibraryDrop(undefined);
    },
  });
  const reorderHandle = (id: string, name: string, index: number, ids: string[], move: (id: string, targetId: string, position: 'before' | 'after') => unknown) =>
    <button className="icon-button library-reorder" draggable aria-label={`Reorder ${name}`} title="Drag to reorder; use the arrow keys when focused"
      onDragStart={e => { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; setLibraryDrag(id); }}
      onDragEnd={() => { setLibraryDrag(undefined); setLibraryDrop(undefined); }}
      onKeyDown={e => {
        const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft', forward = e.key === 'ArrowDown' || e.key === 'ArrowRight';
        if (!back && !forward) return;
        e.preventDefault();
        const target = ids[index + (back ? -1 : 1)];
        if (target) void move(id, target, back ? 'before' : 'after');
      }}><GripVertical size={14} /></button>;
  const reorderScript = (id: string, targetId: string, position: 'before' | 'after') => {
    const ids = (project.scripts ?? []).map(other => other.id).filter(other => other !== id);
    ids.splice(ids.indexOf(targetId) + (position === 'after' ? 1 : 0), 0, id);
    return dispatch({ type: 'reorderScripts', ids });
  };
  const createScript = async () => {
    const taken = new Set((project.scripts ?? []).map(script => script.name.toLowerCase()));
    let name = project.scripts?.length ? 'Script' : 'Rules';
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `Script ${n}`;
    const script = { id: uid('script'), name, source: `-- ${name}: functions defined here can be pressed as buttons; see the Reference tab for the game API.\n` };
    setModal(undefined);
    if (await dispatch({ type: 'script', script })) openScript(script.id);
  };
  const selectedComponent = mode === 'designer' ? activeComponent : project.components.find(c => c.id === project.instances.find(i => i.id === selected.at(-1))?.componentId);
  // The library's component cards. Big projects have hundreds, and App renders on every change at the table, so they
  // render again only when what they show changes; their handlers are read when they run (libraryActions), not kept
  // from the render that made them.
  const selectedComponentId = selectedComponent?.id;
  /**
   * A tap on a library card in the playground (touch screens, and the phone layout): fingers can't drag it onto the
   * table, so it goes in the middle of the table's view, as a drag would drop it (all its variants as a stack).
   */
  const place = (comp: Component) => {
    spawn(comp, hasVariants(comp) ? comp.rows.map((_, i) => i) : [0], tableViewCentre(project.id), hasVariants(comp));
    setDrawer(undefined);
  };
  libraryActions.current = { dispatch, edit, spawn, place, copyLinked };
  const componentCards = useMemo(() => visible.map((comp, index) => <div key={comp.id} role="listitem"
          className={`library-item ${selectedComponentId === comp.id ? 'active' : ''}${libraryDrag === comp.id ? ' library-dragging' : ''}${libraryDrop?.id === comp.id ? ` library-drop-${libraryDrop.position}` : ''}${openVariants.includes(comp.id) ? ' library-item-open' : ''}`}
          {...reorderTarget(comp.id, false, (id, position) => libraryActions.current.dispatch({ type: 'reorderComponent', id, targetId: comp.id, position }))}>
          <div className="library-preview-wrap">
          {/* In the playground a piece is placed by dragging it onto the table (clicking doesn't spawn one); in the designer,
              and for assets, a click designs it, and a popup previews. */}
          <button className={`library-preview library-preview-${comp.kind}${mode === 'playground' && placesOnTable(comp) ? ' library-preview-drag' : ''}`} draggable={mode === 'designer' || placesOnTable(comp)}
            onDragStart={e => startLibraryDrag(e.dataTransfer, project.id, comp.id, hasVariants(comp) ? comp.rows.map((_, i) => i) : [0], hasVariants(comp))}
            onClick={() => { if (mode === 'designer' || isAsset(comp)) libraryActions.current.edit(comp.id); else if (comp.kind === 'popup') setPopupPreview({ id: `preview-${comp.id}`, componentId: comp.id, row: 0, local: true });
              else if (placesOnTable(comp) && (compact || lastPointerType.current !== 'mouse')) libraryActions.current.place(comp); }}
            aria-label={mode === 'designer' || isAsset(comp) ? `Design ${comp.name}` : comp.kind === 'popup' ? `Preview ${comp.name}` : compact ? `Place ${comp.name} on the table` : `Drag ${comp.name} onto the table`}
            title={mode === 'designer' || isAsset(comp) ? `Design ${comp.name}` : comp.kind === 'popup' ? `Preview ${comp.name} on your screen (scripts show it with game.popup)` : `Drag ${comp.name} onto the table to place it`}>
            <div className="preview-texture" />
            {libraryView === 'large' && hasVariants(comp) && <><div className="preview-ghost ghost-left"><ComponentThumbnail component={comp} components={project.components} row={1} width={66} /></div>{comp.rows.length > 2 && <div className="preview-ghost ghost-right"><ComponentThumbnail component={comp} components={project.components} row={2} width={66} /></div>}</>}
            <div className="preview-main">{libraryView === 'large'
              ? <ComponentThumbnail component={comp} components={project.components} width={comp.kind === 'board' ? 152 : comp.kind === 'token' ? 62 : comp.kind === 'dice' ? 52 : 70} />
              // Small tiles and list icons fit the art inside their box, whatever its shape.
              : <ComponentThumbnail component={comp} components={project.components} {...(comp.width >= comp.height ? { width: libraryView === 'small' ? 40 : 30 } : { height: libraryView === 'small' ? 34 : 28 })} />}</div>
            <span className="preview-kind">{kindIcon(comp.kind, 10)}{comp.kind}</span>
            {hasVariants(comp) && <span className="preview-variants" aria-label={`${comp.rows.length} variants`}><Layers size={10} />{comp.rows.length}</span>}
            {mode === 'playground' && placesOnTable(comp) && <span className="preview-hint" aria-hidden="true"><Move size={10} /> {compact ? hasVariants(comp) ? 'Tap to place all' : 'Tap to place' : hasVariants(comp) ? 'Drag all onto table' : 'Drag onto table'}</span>}
            {mode === 'playground' && comp.kind === 'popup' && <span className="preview-hint" aria-hidden="true"><Eye size={10} /> Click to preview</span>}
          </button>
          {mode === 'playground' && hasVariants(comp) && libraryView !== 'small' && <button className="preview-add preview-spawn-all" aria-label={`Spawn all ${comp.name} variants`}
            title={`Spawn all ${comp.rows.length} variants${comp.stackable ? ' as a stack' : ''}`} onClick={() => libraryActions.current.spawn(comp, comp.rows.map((_, i) => i), undefined, true)}><CopyPlus size={15} /></button>}
          </div>
          <div className="library-item-label">{reorderHandle(comp.id, comp.name, index, visible.map(c => c.id), (id, targetId, position) => libraryActions.current.dispatch({ type: 'reorderComponent', id, targetId, position }))}
            <button className="library-item-name" aria-label={`Edit ${comp.name}`} title="Click to edit in the designer" onClick={() => libraryActions.current.edit(comp.id)}>
              <strong>{comp.name}<PencilLine size={10} aria-hidden="true" /></strong><small>{`${comp.width} × ${comp.height} px`}{libraryView === 'list' && <> · {comp.kind}{hasVariants(comp) && ` · ${comp.rows.length} variants`}</>}</small>
              <span className="library-name-hint" aria-hidden="true"><PencilLine size={9} /> Click to edit in the designer</span></button>
            {/* The small grid has no names: a pencil in the tile's corner edits it instead. */}
            {libraryView === 'small' && <button className="icon-button library-edit" aria-label={`Edit ${comp.name}`} title={`Edit ${comp.name} in the designer`} onClick={() => libraryActions.current.edit(comp.id)}><PencilLine size={12} /></button>}
            {mode === 'playground' && hasVariants(comp) && <button className="icon-button library-variants-toggle" aria-expanded={openVariants.includes(comp.id)}
              aria-label={`${openVariants.includes(comp.id) ? 'Hide' : 'Show'} ${comp.name} variants (${comp.rows.length})`}
              title={`${openVariants.includes(comp.id) ? 'Hide' : 'Show'} ${comp.rows.length} variants`}
              onClick={() => setOpenVariants(ids => ids.includes(comp.id) ? ids.filter(id => id !== comp.id) : [...ids, comp.id])}>
              {openVariants.includes(comp.id) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>}</div>
          {comp.source && <div className="library-link-note"><small><Link size={11} /> Read-only · {comp.source.projectName}</small><button className="text-button" aria-label={`Make local copy of ${comp.name}`} onClick={() => void libraryActions.current.copyLinked(comp)}>Make local copy</button></div>}
          {mode === 'playground' && <>
            {hasVariants(comp) && <LibraryVariants key={`${project.id}:${comp.id}`} projectId={project.id} component={comp} components={project.components} open={openVariants.includes(comp.id)} onSpawnAll={() => libraryActions.current.spawn(comp, comp.rows.map((_, i) => i), undefined, true)} />}
          </>}
        </div>), [visible, selectedComponentId, libraryDrag, libraryDrop, openVariants, mode, libraryView, project.id, project.components, compact]);
  const settingsButton = <button className="profile-button" aria-label="Settings" title="Settings" onClick={() => setModal('settings')}>{settings.name.trim() ? settings.name.trim()[0].toUpperCase() : <Settings size={15} />}</button>;
  return <MemoryBindings.Provider value={memoryStore}><ProjectConverters.Provider value={project.converters}><div className={`app-shell ${mode === 'playground' ? 'playground-shell' : ''}`}>
    <AssetFonts components={fontCatalog} notify={notify} />
    <header className="app-header">
      <div className="header-start"><a className="brand" href="#" aria-label="Stoliki home" onClick={e => { e.preventDefault(); showHome(); }}><span className="brand-mark"><TableLogo size={23} strokeWidth={1.8} /></span>stoliki<span className="brand-beta">BETA</span></a>
      {!home && <nav className="mode-switch" aria-label="Workspace mode"><button className={mode === 'playground' ? 'active' : ''} onClick={() => setMode('playground')}><Table2 size={16} /> Playground</button><button className={mode === 'designer' ? 'active' : ''} onClick={() => { if (!activeComponent) setModal('templates'); else setMode('designer'); }}><Palette size={16} /> Component designer</button></nav>}</div>
      {!home && <>
      <div className="project-heading compact-project"><h1>{project.name}</h1>{open && <span className="history-badge loaded project-context" title="Saving a snapshot adds it here">{contextLabel(open, histories[open.projectId])}</span>}</div>

      {/* One menu: saving, loading and printing first, then undo, then the panels and (in game master mode) the scripting
          windows as submenus. */}
      <div className="header-actions"><HeaderMenu label="Actions" title="Save, load, print, undo, panels and scripting" icon={<Menu size={17} />} items={[
        { label: 'Save', icon: <Save size={16} />, onToggle: () => setModal('save'), hint: 'Save a snapshot of this table' },
        { label: 'Load', icon: <FolderOpen size={16} />, onToggle: () => setModal('load'), hint: 'Load a snapshot or session, or export the project' },
        { label: 'Print to PDF', icon: <Printer size={16} />, onToggle: () => setModal('print'), hint: 'Print every piece, or save them as a PDF' },
        ...mode === 'playground' ? [{ label: 'Screenshot table', icon: <Camera size={16} />, onToggle: () => void screenshotTable(),
          hint: 'Save a picture of every piece on the table, also outside the view, at this zoom, without the table under them' }] : [],
        ...mode === 'designer' ? [{ label: 'Converters', icon: <Braces size={16} />, onToggle: () => setModal('converters'), hint: 'Your own Lua converters, which bindings run on a value' },
          { label: 'External assets', icon: <Globe size={16} />, checked: assetsWindow, onToggle: () => setAssetsWindow(!assetsWindow),
            hint: 'Pictures, PDFs, fonts and models the project loads from the internet; download them into it to work offline' }] : [],

        { label: 'Project settings', icon: <SlidersHorizontal size={16} />, onToggle: () => setModal('project'), divider: true,
          hint: 'Name, description and icon, draft or finished, and the table’s and scripts’ settings' },
        ...mode === 'playground' ? [
          { label: 'Undo', icon: <Undo2 size={16} />, onToggle: undo, shortcut: 'Ctrl Z', disabled: !undoCount || !!modal || !!curtain || viewer,
            hint: undoNotice || `Undo the latest playground action for everyone · ${undoCount} available` },
          { label: 'Redo', icon: <Redo2 size={16} />, onToggle: redo, shortcut: 'Ctrl Y', disabled: !redoCount || !!modal || !!curtain || viewer, divider: !gameMaster,
            hint: `Redo the latest undone action for everyone · ${redoCount} available` },
          // Game master mode resets the whole table, as it changes the table settings.
          ...gameMaster ? [
            { label: 'Reset table to last save', icon: <RotateCcw size={16} />, onToggle: () => { if (lastSave) resetTable(lastSave, `“${lastSave.name}”`); },
              disabled: !lastSave || !!modal || !!curtain || viewer, divider: !tableBase,
              hint: lastSave ? `Put the pieces, stacks, memory and table settings back as “${lastSave.name}” had them, for everyone (designs and seats stay; undo reverts it)` : 'Save the table first: it resets to the save it was loaded from or last saved to' },
            ...tableBase ? [{ label: 'Reset table to base', icon: <RotateCcw size={16} />, onToggle: () => resetTable(tableBase, `the project’s base, “${tableBase.name}”`),
              disabled: !!modal || !!curtain || viewer, divider: true,
              hint: `Put the table back as every game starts, from the finished project’s base “${tableBase.name}”, for everyone (designs and seats stay; undo reverts it)` }] : [],
          ] : [],
          { label: 'Game master mode', icon: <Crown size={16} />, checked: gameMaster, onToggle: () => setGameMasterMode(!gameMaster), disabled: !gameMasterAllowed, divider: true,
            hint: gameMasterAllowed ? 'Show hidden pieces, change the table settings and the order of players, and change what your seat normally can’t: other players’ seats and hand settings, and in a live room scripts. Those changes are marked red. Drafts start with it on.'
              : 'Only the host, and players the host marks as game masters in Players, can use game master mode' },
        ] : [],
        { label: 'Visibility', icon: <Eye size={16} />, hint: 'Show or hide panels and grids', divider: !scriptingMenu, items: [
          { label: 'Component library', icon: <LibraryBig size={16} />, checked: libraryVisible, onToggle: () => setLibraryVisible(!libraryVisible), shortcut: 'Shift 1' },
          { label: mode === 'playground' ? 'Pieces panel' : 'Layers panel', icon: <PanelLeft size={16} />, checked: layersVisible, onToggle: () => setLayersVisible(!layersVisible), shortcut: 'Shift 2' },
          ...mode === 'playground' ? [{ label: 'Hand panel', icon: <PanelBottom size={16} />, checked: handVisible, onToggle: () => setHandVisible(!handVisible), shortcut: 'Shift 3' },
            { label: 'Table inspector', icon: <PanelRight size={16} />, checked: inspectorVisible, onToggle: () => setInspectorVisible(!inspectorVisible), shortcut: 'Shift 4' }]
            : [{ label: 'Designer inspector', icon: <PanelRight size={16} />, checked: designerInspectorVisible, onToggle: () => setDesignerInspectorVisible(!designerInspectorVisible), shortcut: 'Shift 4' }],
          // Hiding them all closes the panels' part; a line then sets the table's own overlays apart.
          { label: anyPanel ? 'Hide all panels' : 'Show the panels again', icon: <Eye size={16} />, onToggle: toggleAllPanels, shortcut: 'Shift 0', divider: mode === 'playground',
            hint: anyPanel ? 'Leave only the table (or the canvas)' : 'Bring back the panels that were showing' },
          ...mode === 'playground' ? [{ label: 'Grids', icon: <Grid3x3 size={16} />, checked: gridsVisible, onToggle: () => setGridsVisible(!gridsVisible),
              hint: 'On your screen only: the table’s grids and the grids pieces carry. Snapping still works, and the grid tool shows them.' },
            { label: 'Labels under pieces', icon: <Tag size={16} />, checked: pieceLabels, onToggle: () => setPieceLabels(!pieceLabels),
              hint: 'On your screen only: the labels under stacks and bags (how many they hold), books (the page) and hidden pieces (who they’re hidden from).' },
            { label: 'Player names on cursors', icon: <MousePointer2 size={16} />, checked: cursorNames, onToggle: () => setCursorNames(!cursorNames),
              hint: 'In a live room, the other players’ cursors show on the table in their colours; this shows their names beside them.' }] : [],
        ] },
        // The scripting windows are game master mode's, or everyone's when players can edit scripts (a script in the
        // library still opens the Scripts window).
        ...scriptingMenu ? [{ label: 'Scripting', icon: <FileCode2 size={16} />, hint: gameMaster ? 'Scripts, memory, data sources and building with an AI (game master mode)'
          : 'Scripts, memory, data sources and building with an AI (players can edit scripts at this table)', divider: true, items: [
          { label: 'Scripts', icon: <FileCode2 size={16} />, checked: scriptWindow, onToggle: () => setScriptWindow(!scriptWindow), hint: 'Lua that buttons and events run for everyone' },
          { label: 'Memory', icon: <Database size={16} />, checked: memoryWindow, onToggle: () => setMemoryWindow(!memoryWindow), hint: 'Values shared by scripts and players' },
          { label: 'Data sources', icon: <Sheet size={16} />, checked: dataWindow, onToggle: () => setDataWindow(!dataWindow),
            hint: 'Every component’s data rows as sheets to edit, and the spreadsheets (Google Sheets, Excel, CSV links) they refresh from' },
          { label: 'Build with any AI', icon: <Bot size={16} />, checked: aiWindow, onToggle: () => setAiWindow(!aiWindow),
            hint: 'Copy a prompt into any AI chat (Gemini, ChatGPT, Claude…) and apply its reply, or connect AI tools on this computer (MCP)' },
        ] }] : [],
        { label: 'Close project', icon: <FolderX size={16} />, onToggle: closeProject, hint: session ? 'Close it, leave its live room and go Home (asks to save unsaved changes first)' : 'Close it and go Home (asks to save unsaved changes first)' },
      ]} />{/* Live, it doesn't show the room code (it may be on a stream or a shared screen); the dialog does. */}<button className="button primary compact-invite" onClick={() => setModal('session')}
        title={session ? 'The live room: its code, the server, and leaving or closing it' : 'Host this table online, or join a room'}>{session ? <><Wifi size={15} />Online settings</> : <><Users size={15} />Host online</>}</button><button className="help-button icon-button" title="How to use Stoliki" aria-label="Help" onClick={() => setModal('help')}><HelpCircle size={19} /></button><span className="header-separator" /><button className="connection-badge" onClick={() => setModal('session')}><span className={`live-dot ${session ? '' : 'offline'}`} />{session ? viewer ? 'Live · watching' : 'Live session' : 'Local workspace'}</button>      {settingsButton}</div>
      </>}
            {home && <div className="header-actions">{settingsButton}</div>}
    </header>
    <Notice message={storageError ?? ''}><button onClick={() => {
      const raw = appStorage.getItem('tablecraft.workspace.v1'); if (raw) download('stoliki-recovery.json', raw);
      setStorageError(null);
    }}>Download recovery & continue</button><button onClick={() => exportProject(project)}>Export current work</button></Notice>
    <Notice message={historyError ?? ''}>{brokenHistories.length > 0 && <button onClick={() => {
      download('stoliki-snapshots-recovery.json', JSON.stringify(Object.fromEntries(brokenHistories.map(id => [id, readHistory(id)]))));
      brokenHistories.forEach(removeHistory); setBrokenHistories([]); setHistoryError(null);
    }}>Download recovery & reset those snapshots</button>}<button onClick={() => setHistoryError(null)}>Dismiss</button></Notice>
    {home && <Home projects={archive.projects} histories={histories} onLoad={loadProject} onCreate={createProject}
      // A loading project is the open one from the start, so its card (and progress bar) doesn't move once it has loaded.
      open={progress && !progress.closing && open?.projectId !== progress.projectId ? { id: progress.projectId, context: 'Draft', dirty: false }
        : open && { id: open.projectId, context: contextLabel(open, histories[open.projectId]), dirty: homeDirty }}
      progress={progress && progressView(progress, loadingPictures, finishLoading)}
      onContinue={() => { setHome(false); setModal(undefined); }} onCloseProject={closeProject} onHistory={setHistoryFor}
      onStatus={(id, status, baseId) => historyProps(id).onStatus(status, baseId)}
      // The live project's settings change through its room, as from its table.
      live={session && open ? { code: session.code, label: viewer ? 'Live · watching' : 'Live session', settingsLocked: tableSettingsLocked } : undefined}
      onCloseRoom={closeRoom}
      onUpdate={(id, info, patch) => {
        if (sessionRef.current && openRef.current?.projectId === id) { saveProjectSettings(info, patch); return; }
        const { icon, ...rest } = info;
        setWorkspace(current => ({ ...current, archive: { ...current.archive, projects: current.archive.projects.map(p => {
          if (p.id !== id) return p;
          const { icon: _previous, ...unchanged } = p;
          return { ...unchanged, ...rest, ...(icon ? { icon } : {}), settings: { ...p.settings, ...patch } };
        }) } }));
      }}
      onImport={() => fileInput.current?.click()} onExport={item => setExportFor(item.id)}
      importQueue={importQueue} onImportFiles={importFiles} onImportClosed={() => setImportQueue(undefined)}
      onExportSelected={ids => { const chosen = archive.projects.filter(p => ids.includes(p.id)); if (chosen.length) exportProjects(chosen, selectionZipName(chosen)); }}
      onImportTts={() => setTtsImport(true)}
      onJoin={() => leaveProject('join a table', () => { setConnectionError(''); setModal('session'); })}
      rooms={{ uri, database }} notify={notify}
      // Rejoining shows the join dialog, which says how connecting goes.
      onRejoin={code => { if (sessionRef.current?.code === code) { setHome(false); setModal(undefined); } else if (!connecting) leaveProject('join a table', () => { setConnectionError(''); setRoomCode(code); setModal('session'); void join(false, code); }); }}
      onExportAll={() => exportProjects(archive.projects, 'stoliki-workspace.zip')}
      // One project's delete or the selection's; never the loaded one (Home doesn't offer it), so never a live room's.
      onDelete={ids => {
        try {
          if (openRef.current && ids.includes(openRef.current.projectId)) throw new Error('Close the project first.');
          const gone = new Set(ids);
          ids.forEach(removeHistory);
          historiesRef.current = Object.fromEntries(Object.entries(historiesRef.current).filter(([key]) => !gone.has(key)));
          setHistories(historiesRef.current);
          setWorkspace(current => {
            const histories = Object.fromEntries(Object.entries(current.histories).filter(([key]) => !gone.has(key)));
            return { archive: { ...current.archive, projects: current.archive.projects.filter(p => !gone.has(p.id)) }, histories };
          });
          if (ids.length > 1) notify(`Deleted ${ids.length} projects.`);
        } catch (error) { notify(`Unable to delete project: ${String(error)}`, true); }
      }}
      onReorder={(id, targetId, after) => setWorkspace(current => {
        const moving = current.archive.projects.find(p => p.id === id);
        if (!moving || id === targetId || !current.archive.projects.some(p => p.id === targetId)) return current;
        const projects = current.archive.projects.filter(p => p.id !== id);
        projects.splice(projects.findIndex(p => p.id === targetId) + (after ? 1 : 0), 0, moving);
        return { ...current, archive: { ...current.archive, projects } };
      })} />}
    {home && ttsImport && <Suspense fallback={null}><TtsImport projects={archive.projects} profile={{ name: settings.name.trim() || 'Player 1', color: settings.color }} server={{ uri, database }}
      onImport={addImportedProject} onLoad={loadProject} onClose={() => setTtsImport(false)} /></Suspense>}
    <main className={`main-layout${backstage ? ' backstage' : ''}`} ref={panels.container} style={home && !backstage ? { display: 'none' } : undefined}>
      <aside id="component-library-panel" className="library-panel" style={{ width: panels.sizes.library, minWidth: 0, flex: `0 0 ${panels.sizes.library}px` }} hidden={!libraryVisible}>
        <div className="library-heading"><h2>Components <span>{project.components.length}</span></h2><span className="library-heading-actions"><button className="icon-button" aria-label="Import component ZIP" title="Import component ZIP" onClick={() => fileInput.current?.click()}><Upload size={16} /></button><button className="icon-button" aria-label="Link from another project" title="Link from another project" onClick={() => setModal('link')}><Link size={16} /></button><button className="icon-button" aria-label="Add component" title="Add component" onClick={() => setModal('templates')}><Plus size={18} /></button></span></div>
        <div className="library-tabs" role="tablist" aria-label="Local and linked components">{([['local', 'Local', project.components.length - linkedCount + (project.scripts?.length ?? 0), 'This project’s own components and scripts'], ['linked', 'Linked', linkedCount, 'Read-only components linked from other projects']] as const).map(([tab, label, count, hint]) =>
          <button key={tab} type="button" role="tab" aria-selected={libraryTab === tab} className={libraryTab === tab ? 'active' : ''} title={hint} onClick={() => setLibraryTab(tab)}>
            {tab === 'linked' && <Link size={12} aria-hidden="true" />}{label}<span className="library-count">{count}</span></button>)}</div>
        <div className="library-search search-input"><Search size={14} /><input placeholder="Find a component..." value={search} onChange={e => setSearch(e.target.value)} aria-label="Search components" />
          {/* Clears the search (and keeps typing in the field); there only while there's something to clear. */}
          {search && <button type="button" className="search-clear" aria-label="Clear search" title="Clear search"
            onClick={e => { setSearch(''); e.currentTarget.parentElement?.querySelector('input')?.focus(); }}><X size={13} /></button>}</div>
        <div className={`library-filter-scroll${filterEdges.left ? ' overflow-left' : ''}${filterEdges.right ? ' overflow-right' : ''}`}>
          <ScrollArrows target={filterStrip} {...filterEdges} label="library filters" />
          <div ref={filterStrip} className="library-filters">{[{ id: 'all', label: 'All' }, { id: 'card', label: 'Cards' }, { id: 'token', label: 'Tokens' }, { id: 'board', label: 'Boards' }, { id: 'dice', label: 'Dice' }, { id: 'book', label: 'Books' }, { id: 'artwork', label: 'Artwork' }, { id: 'texture', label: 'Textures' }, { id: 'font', label: 'Fonts' }, ...(project.components.some(item => item.kind === 'model') ? [{ id: 'model', label: 'Models' }] : []), { id: 'script', label: 'Scripts' }].map(f => <button key={f.id} className={filter === f.id ? 'active' : ''} onClick={() => setFilter(f.id)}>{f.label}</button>)}</div>
        </div>
        <div className="library-section-label"><span>PROJECT LIBRARY <span className="library-count">{visible.length + visibleScripts.length}</span></span>
          <span className="library-views" role="radiogroup" aria-label="Library view">{([['large', 'Large grid', LayoutGrid], ['small', 'Small grid', Grid3x3], ['list', 'List', LayoutList]] as const).map(([view, label, Icon]) =>
            <button key={view} type="button" role="radio" aria-checked={libraryView === view} aria-label={label} title={label} className={libraryView === view ? 'active' : ''} onClick={() => setLibraryView(view)}><Icon size={13} /></button>)}</span></div>
        <div ref={libraryList} className={`component-library library-${libraryView}`} role="list" aria-label="Project library">{componentCards}
        {/* Scripts sit after the components, as library items of their own kind. */}
        {visibleScripts.map((script, index) => {
          const count = scriptFunctions([script]).length, lines = script.source.replace(/\n$/, '').split('\n').length;
          const info = `${lines} ${lines === 1 ? 'line' : 'lines'} · ${count} ${count === 1 ? 'function' : 'functions'}`;
          return <div key={script.id} role="listitem" className={`library-item library-script-item${libraryDrag === script.id ? ' library-dragging' : ''}${libraryDrop?.id === script.id ? ` library-drop-${libraryDrop.position}` : ''}`}
            {...reorderTarget(script.id, true, (id, position) => reorderScript(id, script.id, position))}>
            <div className="library-preview-wrap">
              <button className="library-preview library-preview-script" aria-label={`Open script ${script.name}`} title={`Open ${script.name} in the Scripts window`} onClick={() => openScript(script.id)}>
                <div className="preview-texture" />
                <div className="preview-main"><span className="library-script-icon" aria-hidden="true"><FileCode2 size={libraryView === 'large' ? 34 : 18} /></span></div>
                <span className="preview-kind"><FileCode2 size={10} />script</span>
              </button>
            </div>
            <div className="library-item-label">{reorderHandle(script.id, script.name, index, visibleScripts.map(other => other.id), reorderScript)}
              <button className="library-item-name" aria-label={`Edit script ${script.name}`} title="Click to open in the Scripts window" onClick={() => openScript(script.id)}>
                <strong>{script.name}<PencilLine size={10} aria-hidden="true" /></strong><small>{info}</small>
                <span className="library-name-hint" aria-hidden="true"><PencilLine size={9} /> Click to open in the Scripts window</span></button>
              {libraryView === 'small' && <button className="icon-button library-edit" aria-label={`Edit script ${script.name}`} title={`Open ${script.name} in the Scripts window`} onClick={() => openScript(script.id)}><PencilLine size={12} /></button>}
            </div>
          </div>;
        })}
          {!visible.length && !visibleScripts.length && <div className="empty-note">{search || filter !== 'all' ? 'No components match your search.' : libraryTab === 'linked' ? 'No components linked from other projects yet.' : 'Your first component is one click away.'}{libraryTab === 'linked' && !search && filter === 'all'
            ? <button className="text-button" onClick={() => setModal('link')}>Link from another project <Link size={13} /></button>
            : <button className="text-button" onClick={() => setModal('templates')}>Create a component <Plus size={13} /></button>}</div>}
        </div>
      </aside>
      {libraryVisible && !compact && <PanelSeparator label="Resize component library" controls="component-library-panel" value={panels.sizes.library} {...panels.limits.library} onResize={value => panels.resize('library', value)} />}
      <div className="workspace-content">{(!home || backstage) && (mode === 'playground' ? <Playground project={project} actor={actor} owner={session?.identity ?? 'local'} host={!!session?.host && session.host === session.identity} viewer={viewer} onWatch={session ? watch : undefined} onNewSeat={session ? newSeat : undefined} selected={selected} setSelected={setSelected} inspectorVisible={inspectorVisible} layersVisible={layersVisible} defaultSeat={{ name: settings.name.trim(), color: settings.color }} handVisible={handVisible} onShowInspector={() => setInspectorVisible(true)} onProjectSettings={() => setModal('project')} dispatch={dispatch} onSpawn={spawn} onEdit={edit} onSwitch={switchPlayer} onEndTurn={endTurn} notify={notify} panel={playgroundTab} setPanel={setPlaygroundTab} panels={panels} libraryVisible={libraryVisible} stackDragTakesTop={settings.stackDragTakesTop} previewScale={settings.previewScale} onPreviewScale={previewScale => updateSettings({ previewScale })} gameMaster={gameMaster} gridsVisible={gridsVisible} labelsVisible={pieceLabels} labelSteps={settings.labelSteps} redrawWhileZooming={settings.zoomRedraw} cursors={cursorLink} cursorNames={cursorNames} notice={undoToast} onDismissNotice={() => setUndoToast(undefined)} popupPreview={popupPreview} onClosePopupPreview={() => setPopupPreview(undefined)} /> :
        activeComponent?.source ? <LinkedComponent key={activeComponent.id} component={activeComponent} components={project.components} notify={notify}
          start={designStart?.id === activeComponent.id ? designStart : undefined}
          available={!!linkedProject(archive.projects, activeComponent.source, project.id)?.components.some(c => c.id === activeComponent.source?.componentId)}
          onCopy={() => void copyLinked(activeComponent)} onRemove={() => setRemoveLink(activeComponent)} /> :
        activeComponent?.kind === 'model' ? <Suspense fallback={<div className="no-component"><p>Loading the 3D view…</p></div>}><ModelDesigner key={activeComponent.id} component={activeComponent} components={project.components} notify={notify}
          onChange={component => dispatch({ type: 'component', component })} onDelete={async () => {
            if (await dispatch({ type: 'removeComponent', id: activeComponent.id })) { setComponentId(undefined); setSelected([]); }
          }} /></Suspense> :
        activeComponent && isAsset(activeComponent) ? <AssetInspector key={activeComponent.id} component={activeComponent} components={project.components} notify={notify} onChange={component => dispatch({ type: 'component', component })} onDelete={async () => {
          if (await dispatch({ type: 'removeComponent', id: activeComponent.id })) { setComponentId(undefined); setSelected([]); }
        }} /> :
        activeComponent ? <Designer key={activeComponent.id} start={designStart?.id === activeComponent.id ? designStart : undefined} flushRef={designerFlush} onEditConverters={() => setModal('converters')} component={activeComponent} components={project.components} functions={functions} tab={designerTab} setTab={setDesignerTab} panels={panels} layersVisible={layersVisible} inspectorVisible={designerInspectorVisible} onChange={editDesign} onDelete={async () => {
          if (await dispatch({ type: 'removeComponent', id: activeComponent.id })) { setComponentId(undefined); setSelected([]); }
        }} notify={notify} /> : <div className="no-component"><Palette size={40} /><h2>A blank page is a beautiful thing.</h2><button className="button primary" onClick={() => setModal('templates')}>Create your first component</button></div>)}</div>
      {/* The phone layout: tapping beside an open drawer closes it. */}
      {compact && drawer && <button type="button" className="drawer-scrim" aria-label="Close the panel" onClick={() => setDrawer(undefined)} />}
    </main>
    {/* The phone layout's panels, one drawer at a time (the hand panel is a bar, shown or not). */}
    {compact && !home && <nav className="compact-dock" aria-label="Panels">
      <button type="button" aria-pressed={libraryVisible} onClick={() => setLibraryVisible(!libraryVisible)}><LibraryBig size={20} /><span>Components</span></button>
      {(mode === 'playground' || (activeComponent && !isAsset(activeComponent))) && <>
        <button type="button" aria-pressed={layersVisible} onClick={() => setLayersVisible(!layersVisible)}>{mode === 'playground' ? <Shapes size={20} /> : <Layers size={20} />}<span>{mode === 'playground' ? 'Pieces' : 'Layers'}</span></button>
        {mode === 'playground' && <button type="button" aria-pressed={handVisible} onClick={() => setHandVisible(!handVisible)}><PanelBottom size={20} /><span>Hand</span></button>}
        <button type="button" aria-pressed={mode === 'playground' ? inspectorVisible : designerInspectorVisible}
          onClick={() => mode === 'playground' ? setInspectorVisible(!inspectorVisible) : setDesignerInspectorVisible(!designerInspectorVisible)}><PanelRight size={20} /><span>Inspector</span></button>
      </>}
    </nav>}
    {/* Home imports several project ZIPs at once, in an order its import window lets the player set; the library one component ZIP. */}
    <input ref={fileInput} type="file" accept=".zip,application/zip" multiple={home} hidden onChange={e => {
      const files = [...e.target.files ?? []]; e.target.value = '';
      if (home && files.length > 1) setImportQueue(files); else void importFile(files[0]);
    }} />
    <input ref={textureInput} type="file" accept={TEXTURE_ACCEPT} multiple hidden onChange={e => { void importAssets(e.target.files, 'texture'); e.target.value = ''; }} />
    <input ref={fontInput} type="file" accept={FONT_ACCEPT} multiple hidden onChange={e => { void importAssets(e.target.files, 'font'); e.target.value = ''; }} />
    <input ref={modelInput} type="file" accept={MODEL_ACCEPT} multiple hidden onChange={e => { void importAssets(e.target.files, 'model'); e.target.value = ''; }} />
    <input ref={pdfInput} type="file" accept=".pdf,application/pdf" data-import="pdf-book" hidden onChange={e => { void importPdf(e.target.files?.[0]); e.target.value = ''; }} />
    <input ref={pdfDocumentInput} type="file" accept=".pdf,application/pdf" data-import="pdf" hidden onChange={e => { void importPdfDocument(e.target.files?.[0]); e.target.value = ''; }} />
    {!home && scriptWindow && <FloatingWindow id="scripts" title="Scripts" icon={<FileCode2 size={15} />} onClose={() => setScriptWindow(false)} minWidth={480} minHeight={300}
      initial={page => ({ width: Math.min(820, page.width - 80), height: Math.min(560, page.height - 140), x: Math.max(16, page.width - Math.min(820, page.width - 80) - 300), y: 90 })}>
      <Suspense fallback={loadingWindow}><ScriptEditor project={project} canEdit={scriptEditor} canRun={!viewer} dispatch={dispatch} notify={notify} focus={scriptFocus} /></Suspense>
    </FloatingWindow>}
    {!home && aiWindow && <FloatingWindow id="ai-bridge" title="Build with any AI" icon={<Bot size={15} />} onClose={() => setAiWindow(false)} minWidth={380} minHeight={360}
      initial={page => ({ width: Math.min(520, page.width - 80), height: Math.min(660, page.height - 140), x: Math.max(16, page.width - Math.min(520, page.width - 80) - 320), y: 90 })}>
      <Suspense fallback={loadingWindow}><AiWindow project={project} history={session ? undefined : workspace.histories[project.id]} actor={actor} onApply={applyAiSteps}
        local={{ hosted, link: localLink, port: localLink?.port ?? localPort, onConnect: () => setLocalAi(count => count + 1), onDisconnect: () => setLocalAi(0),
          onPort: port => { setLocalPort(port); try { appStorage.setItem(LOCAL_MCP_PORT_KEY, String(port)); } catch { /* kept for this visit */ } } }} /></Suspense>
    </FloatingWindow>}
    {!home && dataWindow && <FloatingWindow id="data-sources" title="Data sources" icon={<Sheet size={15} />} onClose={() => setDataWindow(false)} minWidth={560} minHeight={320}
      initial={page => ({ width: Math.min(980, page.width - 80), height: Math.min(620, page.height - 140), x: Math.max(16, (page.width - Math.min(980, page.width - 80)) / 2), y: 80 })}>
      <Suspense fallback={loadingWindow}><DataSources components={project.components} dispatch={dispatch} onOpen={edit} notify={notify} focus={mode === 'designer' ? activeComponent?.id : undefined} /></Suspense>
    </FloatingWindow>}
    {!home && assetsWindow && <FloatingWindow id="external-assets" title="External assets" icon={<Globe size={15} />} onClose={() => setAssetsWindow(false)} minWidth={420} minHeight={280}
      initial={page => ({ width: Math.min(860, page.width - 80), height: Math.min(580, page.height - 140), x: Math.max(16, (page.width - Math.min(860, page.width - 80)) / 2), y: 90 })}>
      <Suspense fallback={loadingWindow}><ExternalAssets components={project.components} dispatch={dispatch} notify={notify} onOpen={edit} canEdit={!viewer} /></Suspense>
    </FloatingWindow>}
    {!home && memoryWindow && <FloatingWindow id="memory" title="Memory" icon={<Database size={15} />} onClose={() => setMemoryWindow(false)} minWidth={380} minHeight={220}
      initial={page => ({ width: Math.min(520, page.width - 80), height: Math.min(440, page.height - 160), x: Math.max(16, page.width - Math.min(520, page.width - 80) - 40), y: 130 })}>
      <Suspense fallback={loadingWindow}><MemoryEditor memory={project.memory} canEdit={!viewer} dispatch={dispatch} notify={notify} projectName={project.name} /></Suspense>
    </FloatingWindow>}
    {toast && <div className={`toast ${toast.error ? 'toast-error' : toast.warning ? 'toast-warning' : ''}`} role={toast.error || toast.warning ? 'alert' : 'status'}>{toast.error ? <WifiOff size={17} /> : toast.warning ? <TriangleAlert size={17} /> : <Check size={17} />}<span>{toast.message}</span><button onClick={() => setToast(undefined)} aria-label="Dismiss notification"><X size={14} /></button></div>}
    {modal === 'seat' && session && <Modal title="Pick your seat" subtitle="Take an empty seat to play, or watch the table as a viewer. You can switch any time from the Players tab." wide onClose={() => setModal(undefined)}>
      <div className="seat-picker">
        <div className="seat-picker-list">{project.players.map(player => {
          const mine = player.owner === session.identity;
          return <div className={`seat-option${mine ? ' mine' : ''}${player.owner && !mine ? ' taken' : ''}`} key={player.id}>
            <span className="mini-avatar" style={{ background: player.color }}>{player.name[0]}</span>
            <span className="seat-option-name"><strong>{player.name}</strong><small>{mine ? 'Your seat' : player.owner ? 'Taken by another player' : 'Empty seat'}</small></span>
            <button className="button seat-option-button" disabled={!!player.owner} aria-label={`Take ${player.name}'s seat`} onClick={() => { setModal(undefined); void takeSeat(player.id).then(ok => { if (ok) notify(`You took ${player.name}'s seat.`); else setModal('seat'); }); }}><Armchair size={13} /> {mine ? 'Seated' : 'Take seat'}</button>
          </div>;
        })}
        {!project.players.length && <p className="link-source-empty">This table has no seats yet. Take a new one to start playing.</p>}</div>
        <div className="seat-picker-actions">
          <button className="button" onClick={() => { setModal(undefined); void takeSeat('').then(ok => { if (!ok) setModal('seat'); }); }}><Eye size={15} /> Watch as viewer</button>
          <button className="button primary" onClick={() => { setModal(undefined); void takeSeat(uid('player')).then(ok => { if (ok) notify('You took a new seat at the table.'); else setModal('seat'); }); }}><Plus size={15} /> Take a new seat</button>
        </div>
      </div>
    </Modal>}
    {modal === 'link' && <Modal title="Link from another project" subtitle="Linked designs are read-only here. Their saved snapshot travels with this project." wide onClose={() => setModal(undefined)}>
      <div className="link-project-list">{archive.projects.filter(p => p.id !== project.id).map(source => <section key={source.id} className="link-source" aria-label={source.name}>
        <header className="link-source-header"><span className="link-source-icon"><Leaf size={18} /></span><span><strong>{source.name}</strong><small>{source.components.length} component{source.components.length === 1 ? '' : 's'}</small></span></header>
        <div className="link-component-list">
        {source.components.map(component => <div className="link-component-option" key={component.id}><span className="link-component-kind" aria-hidden="true">{kindIcon(component.kind, 15)}</span><span className="link-component-name"><strong>{component.name}</strong><small>{component.kind}{component.source ? ' · linked' : ''}</small></span><button className="button link-component-button" title="Link component" aria-label={`Link ${component.name} from ${source.name}`} onClick={async () => {
          try {
            const linked = linkComponent(project, source, component.id);
            const proposed = { ...archive, projects: archive.projects.map(p => p.id === project.id ? linked.project : p) };
            const refreshed = refreshProjectLinks(proposed).projects.find(p => p.id === project.id)!;
            const changes = refreshed.components.filter(c => JSON.stringify(project.components.find(existing => existing.id === c.id)) !== JSON.stringify(c));
            if (changes.length && !await dispatch({ type: 'syncLinkedComponents', components: changes })) return;
            setModal(undefined); edit(linked.rootId); notify('Component linked. Its design is read-only in this project.');
          } catch (error) { notify(`Unable to link component: ${String(error)}`, true); }
        }}><Link size={13} /> Link</button></div>)}</div>
        {!source.components.length && <p className="link-source-empty">No components in this project yet.</p>}
      </section>)}
      {!archive.projects.some(p => p.id !== project.id) && <div className="link-empty-state">
        <span className="link-empty-icon"><Link size={28} /></span>
        <h3>No other projects yet</h3>
        <p>Create or import a project on Home, then return here to link its components.</p>
        <button className="button primary" onClick={showHome}>Go to Home <ArrowRight size={15} /></button>
      </div>}
      </div>
    </Modal>}
    {removeLink && <Modal title={`Remove ${removeLink.name}?`} subtitle="This removes the link and its placed pieces from this project, not the original component." onClose={() => setRemoveLink(undefined)}>
      <div className="modal-actions"><button className="button" onClick={() => setRemoveLink(undefined)}>Cancel</button><button className="button danger" onClick={async () => {
        if (await dispatch({ type: 'removeComponent', id: removeLink.id })) { setRemoveLink(undefined); setComponentId(undefined); }
      }}>Remove link</button></div>
    </Modal>}
    {modal === 'templates' && <Modal title="What will you make?" subtitle="A starting point, not a limitation. Every detail is yours to change." wide onClose={() => setModal(undefined)}>
      {/* Basic: one component of a kind; Assets: files and scripts that components use; Predefined: ready-made bundles of parts. */}
      <div className="template-tabs" role="tablist" aria-label="Kinds of components">{([
        ['basic', 'Basic', 'One component of a kind'], ['assets', 'Assets', 'Textures, fonts, 3D models, PDFs and scripts'], ['predefined', 'Predefined', 'Ready-made pieces with their scripts'],
      ] as const).map(([tab, title, hint]) => <button key={tab} role="tab" id={`template-tab-${tab}`} aria-controls="template-panel" aria-selected={addTab === tab} title={hint}
        className={addTab === tab ? 'active' : ''} onClick={() => setAddTab(tab)}>{title}</button>)}</div>
      <div className="template-grid" role="tabpanel" id="template-panel" aria-labelledby={`template-tab-${addTab}`}>
        {addTab === 'predefined' && <>
          <button className="template-card template-pdf" onClick={() => pdfInput.current?.click()}><div className="template-art"><BookOpen size={48} /><Upload size={18} className="template-import-badge" /></div><strong>PDF book<ArrowRight size={15} /></strong><small>Import a PDF as a book, a page per row, with the PDF as an asset its pages come from.</small></button>
          {PRESET_KINDS.map(kind => {
            const preset = PRESETS[kind], plan = planPreset(project, kind);
            const blocked = !!plan.script && !scriptEditor;
            return <button key={kind} className={`template-card template-preset template-preset-${kind}`} disabled={blocked} title={blocked ? 'Only the host can add scripts in this room' : undefined} onClick={() => void addPreset(kind)}>
              <div className="template-art">{presetIcon(kind)}</div><strong>{preset.title}<ArrowRight size={15} /></strong><small>{preset.description}</small>
              <span className="template-parts">{preset.parts.map(part => {
                const have = part.kind === 'script' ? project.scripts?.some(script => script.preset === part.key) : project.components.some(component => component.preset === part.key);
                return <span key={part.key} className={have ? 'in-project' : undefined} title={have ? 'Already in this project: reused' : undefined}>{have && <Check size={11} />}{part.name} <em>{part.kind}{have ? ', in project' : ''}</em></span>;
              })}</span>
            </button>;
          })}
        </>}
        {addTab === 'basic' && <>
          {([
            ['card', 'Cards', 'Characters, spells, a little intrigue.'], ['token', 'Tokens', 'Small pieces. Big possibilities.'],
            ['board', 'Boards', 'Build a world to play in.'], ['dice', 'Dice', 'Leave a little to chance.'],
            ['book', 'Books', 'Rules, journals and lore. Turn pages with Q/E.'], ['artwork', 'Artwork', 'Reusable vector art for nested components.'],
            ['button', 'Buttons', 'Press to run a script for everyone at the table.'], ['input', 'Input fields', 'Players type names, numbers or notes; scripts and bindings read them.'],
            ['popup', 'Popups', 'Messages and choices scripts show on players’ screens.'],
            ['bag', 'Bags', 'Pieces go in, a random one comes out; or an endless supply.'],
          ] as const).map(([kind, title, description]) => <button key={kind} className={`template-card template-${kind}`} onClick={() => addTemplate(kind)}><div className="template-art">{kindIcon(kind, 48)}</div><strong>{title}<ArrowRight size={15} /></strong><small>{description}</small></button>)}
        </>}
        {addTab === 'assets' && <>
          <button className="template-card template-texture" onClick={() => textureInput.current?.click()}><div className="template-art"><ImageIcon size={48} /><Upload size={18} className="template-import-badge" /></div><strong>Textures<ArrowRight size={15} /></strong><small>Import PNG, JPEG, WebP or GIF images. Embedded in your ZIP save.</small></button>
          <button className="template-card template-font" onClick={() => fontInput.current?.click()}><div className="template-art"><Type size={48} /><Upload size={18} className="template-import-badge" /></div><strong>Fonts<ArrowRight size={15} /></strong><small>Import TTF, OTF, WOFF or WOFF2 fonts. Embedded in your ZIP save.</small></button>
          <button className="template-card template-model" onClick={() => modelInput.current?.click()}><div className="template-art"><Box size={48} /><Upload size={18} className="template-import-badge" /></div><strong>3D models<ArrowRight size={15} /></strong><small>Import an OBJ mesh or a Unity asset bundle (.unity3d), turn it in 3D and take snapshots for image layers to show.</small></button>
          <button className="template-card template-pdf-document" onClick={() => pdfDocumentInput.current?.click()}><div className="template-art"><FileText size={48} /><Upload size={18} className="template-import-badge" /></div><strong>PDF<ArrowRight size={15} /></strong><small>Import a PDF document whose pages image layers can show. Embedded in your ZIP save.</small></button>
          <button className="template-card template-script" disabled={!scriptEditor} title={scriptEditor ? undefined : 'Only the host can add scripts in this room'} onClick={() => void createScript()}><div className="template-art"><FileCode2 size={48} /></div><strong>Scripts<ArrowRight size={15} /></strong><small>Lua that buttons and events run for everyone at the table.</small></button>
        </>}
      </div>
    </Modal>}
    {settingsOpen && <Modal title={settings.onboarded ? 'Make it yours.' : 'Welcome to Stoliki.'} subtitle={settings.onboarded ? 'Preferences for you on this device. They stay in this browser and are never shared with other players.' : 'Before you start, tell the table who you are. Everything here stays in this browser, and you can change it any time in Settings.'} wide onClose={closeSettings}>
      <div className="settings-dialog">
        <section className="settings-section" aria-labelledby="settings-profile">
          <header><span className="settings-section-icon"><Users size={18} /></span><div><h3 id="settings-profile">Player profile</h3><p>Your name and color at every table: on your seat when you host or join, and on your first hotseat seat.</p></div></header>
          <div className="field-grid">
            <label className={`field settings-name${nameRequired && !validName(settings.name) ? ' invalid' : ''}`}><span>Your name</span>
              <input id="settings-name" aria-label="Your name" required autoFocus={!settings.onboarded} maxLength={NAME_LIMIT} autoComplete="nickname" spellCheck={false} value={settings.name}
                aria-invalid={nameRequired && !validName(settings.name)} aria-describedby="settings-name-hint"
                onChange={e => updateSettings({ name: cleanName(e.target.value) })} onKeyDown={e => { if (e.key === 'Enter') closeSettings(); }} />
              <small id="settings-name-hint" role={nameRequired && !validName(settings.name) ? 'alert' : undefined}>{nameRequired && !validName(settings.name) ? 'Choose a name to continue.' : 'Required. Up to 32 basic Latin (ASCII) characters.'}<em>{settings.name.length}/{NAME_LIMIT}</em></small>
            </label>
            <ColorField deferred alpha={false} label="Default color" value={settings.color} onChange={color => {
              if (/^#[0-9a-f]{6}$/i.test(color)) updateSettings({ color: color.toLowerCase() }); else notify('Use a hex color such as #b7cc91 for your default color.', true);
            }} />
          </div>
        </section>
        <section className="settings-section" aria-labelledby="settings-appearance">
          <header><span className="settings-section-icon"><Sun size={18} /></span><div><h3 id="settings-appearance">Appearance</h3><p>Choose how Stoliki looks. System follows your device.</p></div></header>
          <div className="theme-options" role="radiogroup" aria-label="Theme">{([
            ['system', 'System', Monitor, 'Match your device'], ['light', 'Light', Sun, 'Bright paper and ink'], ['dark', 'Night', Moon, 'Easy on the eyes after dark'],
          ] as const).map(([value, label, Icon, hint]) => <button key={value} role="radio" aria-checked={settings.theme === value} className={`theme-option theme-option-${value} ${settings.theme === value ? 'active' : ''}`} onClick={() => updateSettings({ theme: value })}>
            <span className="theme-swatch" data-theme-fixed="" aria-hidden="true"><span /><span /><span /></span><strong><Icon size={14} /> {label}{settings.theme === value && <Check size={14} className="theme-check" />}</strong><small>{hint}</small>
          </button>)}</div>
          <div className="ui-scale-setting">
            <div><strong id="settings-ui-scale">Interface scale</strong><small>Makes every panel, label and control larger or smaller. 100% is the default.</small></div>
            <div className="ui-scale-controls">
              <div className="ui-scale-presets" role="radiogroup" aria-labelledby="settings-ui-scale">{UI_SCALE_PRESETS.map(value => <button key={value} type="button" role="radio" aria-checked={settings.uiScale === value}
                className={settings.uiScale === value ? 'active' : ''} onClick={() => updateSettings({ uiScale: value })}>{value}%</button>)}</div>
              <NumberField deferred label={`Custom scale (${UI_SCALE_MIN}–${UI_SCALE_MAX}%)`} value={settings.uiScale} min={UI_SCALE_MIN} max={UI_SCALE_MAX} step={5} onChange={value => updateSettings({ uiScale: clampUiScale(value) })} />
            </div>
          </div>
        </section>
        <section className="settings-section" aria-labelledby="settings-table">
          <header><span className="settings-section-icon"><Layers size={18} /></span><div><h3 id="settings-table">Table</h3><p>How your pointer handles pieces on the table, how large it previews them, and how the labels under them shrink.</p></div></header>
          <Toggle label="Drag the top piece off stacks" description="Dragging a stack takes its top piece; hold Shift to move the whole stack. Turn off to move whole stacks by default and Shift-drag to take the top piece."
            checked={settings.stackDragTakesTop} onChange={stackDragTakesTop => updateSettings({ stackDragTakesTop })} />
          <div className="ui-scale-setting">
            <div><strong id="settings-preview-scale">Hover preview size</strong><small>How large the preview at the top of the table (right, or left while your pointer is on that side) shows the piece under your pointer. 100% is the default; it still shrinks to fit the table. Ctrl+wheel over the preview changes it too.</small></div>
            <div className="ui-scale-controls">
              <div className="ui-scale-presets" role="radiogroup" aria-labelledby="settings-preview-scale">{PREVIEW_SCALE_PRESETS.map(value => <button key={value} type="button" role="radio" aria-checked={settings.previewScale === value}
                className={settings.previewScale === value ? 'active' : ''} onClick={() => updateSettings({ previewScale: value })}>{value}%</button>)}</div>
              <NumberField deferred label={`Custom size (${PREVIEW_SCALE_MIN}–${PREVIEW_SCALE_MAX}%)`} value={settings.previewScale} min={PREVIEW_SCALE_MIN} max={PREVIEW_SCALE_MAX} step={5} onChange={value => updateSettings({ previewScale: clampPreviewScale(value) })} />
            </div>
          </div>
          {/* Labels under pieces keep their size on screen, so they shrink in steps as pieces get small next to them (src/pieceLabels.ts). */}
          <div className="label-steps-setting">
            <div><strong id="settings-label-steps">Labels under pieces</strong><small>Counts, pages and other labels under pieces keep their size on screen, so as a piece gets small next to its label, the label shrinks: to just its icon, then a dot in its colour, then nothing. Drag a handle to set where each starts, by the piece’s size on screen in percent of its label’s width (100%: as wide as the label with its text).</small></div>
            <ThresholdSlider values={settings.labelSteps} min={0} max={LABEL_STEP_MAX} step={LABEL_STEP} unit="%" parts={LABEL_MODE_NAMES} labelledBy="settings-label-steps"
              onChange={values => updateSettings({ labelSteps: cleanLabelSteps(values) })}>
              {part => <span className={`label-sample label-sample-${part}`} aria-hidden="true">{part >= 2 && <Layers size={10} />}{part === 3 && '12'}</span>}
            </ThresholdSlider>
            <button className="button settings-reset" disabled={settings.labelSteps.every((step, i) => step === DEFAULT_LABEL_STEPS[i])}
              onClick={() => updateSettings({ labelSteps: DEFAULT_LABEL_STEPS })}><Undo2 size={14} /> Restore default steps</button>
          </div>
        </section>
        <section className="settings-section" aria-labelledby="settings-performance">
          <header><span className="settings-section-icon"><Gauge size={18} /></span><div><h3 id="settings-performance">Performance</h3><p>How much drawing the table does on this device. Turn this off if the table feels slow here.</p></div></header>
          <Toggle label="Redraw while zooming" description="Keeps the table sharp as you zoom or turn it, by drawing it again on every step. Turn it off if zooming stutters on this device: the table then stretches as you zoom, a little blurry, and is redrawn sharp when you stop."
            checked={settings.zoomRedraw} onChange={zoomRedraw => updateSettings({ zoomRedraw })} />
        </section>
        <section className="settings-section" aria-labelledby="settings-multiplayer">
          <header><span className="settings-section-icon"><Wifi size={18} /></span><div><h3 id="settings-multiplayer">Multiplayer</h3><p>Prefilled when you invite players or join a table. You can still change them for a single session.</p></div></header>
          <div className="field-grid">
            <Field label="Default SpaceTimeDB server"><input maxLength={500} placeholder={DEFAULT_SERVER} value={settings.server} onChange={e => updateSettings({ server: e.target.value })} /></Field>
            <Field label="Default database"><input maxLength={100} placeholder={DEFAULT_DATABASE} value={settings.database} onChange={e => updateSettings({ database: e.target.value })} /></Field>
          </div>
          <button className="button settings-reset" disabled={settings.server === DEFAULT_SERVER && settings.database === DEFAULT_DATABASE} onClick={() => updateSettings({ server: DEFAULT_SERVER, database: DEFAULT_DATABASE })}><Undo2 size={14} /> Restore default server</button>
        </section>
        {settings.onboarded ? <p className="settings-footer"><Check size={13} /> Changes are saved automatically.</p> : <div className="settings-start"><button className="button primary" onClick={closeSettings}>Start making <ArrowRight size={15} /></button></div>}
      </div>
    </Modal>}
    {/* On Home it's the join form, even while the loaded project's room carries on in the background. */}
    {modal === 'session' && <Modal title={session && !home ? 'Your table is live.' : home ? 'Join a table.' : 'Good games bring people together.'} subtitle={session && !home ? 'Share this room code with your playtesters.' : home ? 'Enter the room code your host shared to play along.' : 'Play together over SpaceTimeDB, or pass the screen with hotseat.'} onClose={() => { if (!connecting) setModal(undefined); }}>
      <div className="session-dialog">{session && !home ? <>
        <div className="room-code"><span>ROOM CODE</span><strong>{session.code}</strong><button className="button" onClick={() => {
          void navigator.clipboard.writeText(`${session.code}\n${uri}\n${database}`).then(() => notify('Room details copied.')).catch(error => notify(String(error), true));
        }}><CopyIcon /> Copy room details</button></div>
        <p className="help-text">You're connected to {database}. Open the component designer without leaving the session. Everyone sees edits live.</p>
        {session.host === session.identity && <>
          <Toggle label="Close the room when I leave" description={CLOSE_ON_LEAVE_HINT} checked={liveRoom.closeOnLeave}
            onChange={on => { setLiveRoom(room => ({ ...room, closeOnLeave: on })); void session.setCloseOnLeave(on).catch(error => notify(message(error), true)); }} />
          {!liveRoom.closeOnLeave && <CloseRoomButton onClose={closeRoom} />}
          <AiAccess server={uri} database={database} agentKey={liveRoom.agentKey} notify={notify}
            onKey={key => { setLiveRoom(room => ({ ...room, agentKey: key })); void session.setAgentKey(key).catch(error => notify(message(error), true)); }} />
        </>}
        <button className="button full" onClick={() => leave()}><WifiOff size={15} /> {session.host === session.identity && liveRoom.closeOnLeave ? 'Leave & close the room' : 'Leave session & keep local copy'}</button>
      </> : <>
        {!online && <div className="session-note offline-note" role="status"><WifiOff size={22} /><div><strong>You're offline.</strong><p>Everything in your workshop works without a network. Hosting or joining a room needs one.</p></div></div>}
        {!home && <div className="session-note"><Users size={22} /><div><strong>Already sharing a screen?</strong><p>Hotseat works offline. Add players in the Players tab and switch seats to keep hands hidden.</p></div></div>}
        <div className="session-identity"><span className="mini-avatar" style={{ background: settings.color }}>{settings.name.trim()[0]?.toUpperCase()}</span><div><small>Playing as</small><strong>{settings.name.trim()}</strong></div><span>Change your name in Settings.</span></div>
        <Field label="SpaceTimeDB server"><input value={uri} onChange={e => setUri(e.target.value)} placeholder="http://127.0.0.1:3000" /></Field>
        <Field label="Database name"><input value={database} onChange={e => setDatabase(e.target.value)} /></Field>
        <Field label="Room code"><input className="room-code-input" maxLength={40} value={roomCode} onChange={e => setRoomCode(e.target.value.toUpperCase())} /></Field>
        {!home && <Toggle label="Close the room when I leave" description={`When you host. ${CLOSE_ON_LEAVE_HINT}`} checked={closeOnLeave} onChange={setCloseOnLeave} />}
        {!home && <Toggle label="Let AI tools edit this room" checked={hostAiAccess} onChange={setHostAiAccess}
          description={`When you host. ${AI_ACCESS_HINT} Its connector address shows once the room is open.`} />}
        <p className="help-text">{home ? `The room opens as a project in your workshop, and you keep a local copy when you leave.${session ? ' Joining closes your open project and leaves its live room.' : ''}` : 'Host publishes this playground to the room. Join opens an existing room.'} A room code grants editing access; use trusted playtesters. Hidden hand faces are a UI feature, not cryptographic privacy.</p>
        <Notice message={connectionError} className="inline-error" />
        <div className="button-row"><button className={`button ${home ? 'primary ' : ''}full`} disabled={connecting} onClick={() => void join(false)}>{connecting ? <LoaderCircle className="spin" size={15} /> : <Link size={15} />} Join room</button>{!home && <button className="button primary full" disabled={connecting} onClick={() => void join(true)}>{connecting ? <LoaderCircle className="spin" size={15} /> : <Wifi size={15} />} Host this table</button>}</div>
      </>}</div>
    </Modal>}
    {modal === 'print' && <PrintDialog project={project} onClose={() => setModal(undefined)} />}
    {modal === 'converters' && <ConverterManager converters={project.converters ?? []} components={project.components} canEdit={!viewer} dispatch={dispatch} onClose={() => setModal(undefined)} />}
    {modal === 'project' && open && <ProjectSettings project={project} history={histories[open.projectId] ?? emptyHistory()} locked={tableSettingsLocked}
      onSave={saveProjectSettings} onStatus={historyProps(open.projectId).onStatus} onClose={() => setModal(undefined)} />}
    {modal === 'save' && open && <SaveDialog project={project} history={histories[open.projectId] ?? emptyHistory()} open={open} onClose={() => setModal(undefined)}
      onStatus={historyProps(open.projectId).onStatus}
      onSave={(name, overwrite) => { if (saveSnapshot(name, overwrite)) setModal(undefined); }} />}
    {modal === 'load' && open && <Modal title="Load" subtitle="Snapshots keep the whole playground: designs, table, hands, seats, scripts and memory." wide onClose={() => setModal(undefined)}>
      <HistoryManager project={project} {...historyProps(open.projectId)} readOnly={session ? 'Leave the live table to load snapshots.' : undefined} />
    </Modal>}
    {historyFor && (() => {
      const item = archive.projects.find(p => p.id === historyFor);
      return item && <Modal title={item.name} subtitle="Draft snapshots, the base of a finished project, and play sessions." wide onClose={() => setHistoryFor(undefined)}>
        <HistoryManager project={item} {...historyProps(item.id)} readOnly={session && open?.projectId === item.id ? 'Close the project (which leaves its live room) to load its snapshots.' : undefined} />
      </Modal>;
    })()}
    {exportFor && (() => {
      const item = exportFor === open?.projectId && !home ? project : archive.projects.find(p => p.id === exportFor);
      return item && <ExportDialog project={item} history={histories[item.id] ?? emptyHistory()} open={open?.projectId === item.id ? open : undefined}
        onClose={() => setExportFor(undefined)} onExport={ids => { if (exportProject(item, ids)) setExportFor(undefined); }} />;
    })()}
    {chooser && (() => {
      const item = archive.projects.find(p => p.id === chooser), history = histories[chooser];
      return item && history && <GameChooser project={item} history={history} onClose={() => setChooser(undefined)}
        onStart={name => { setChooser(undefined); startGame(item.id, name); }} onContinue={sessionId => { setChooser(undefined); continueSession(item.id, sessionId); }} />;
    })()}
    {unsaved && open && <UnsavedDialog project={project} target={unsaved.target} onCancel={() => setUnsaved(undefined)}
      onDiscard={() => { const { then } = unsaved; setUnsaved(undefined); then(); }}
      onSave={name => { const { then } = unsaved; if (saveSnapshot(name)) { setUnsaved(undefined); then(); } }} />}
    {modal === 'help' && <Modal title="Welcome to your workshop." subtitle="Less setup. More 'what if?'" wide onClose={() => setModal(undefined)}>
      <div className="help-grid"><div><span>01</span><h3>Make your pieces</h3><p>Start from a template or a blank component. Add layers and nested frames, style them, and connect text or images to CSV columns with {'{{bindings}}'}.</p></div><div><span>02</span><h3>Bring them to the table</h3><p>Click a library component to spawn it. Shift-click to select multiple pieces, then stack compatible pieces. Double-click to flip a card or draw from a stack.</p></div><div><span>03</span><h3>Find the fun</h3><p>Add hotseat players, switch seats and play. Connect a SpaceTimeDB room for online play. Design changes stay live for everyone.</p></div></div>
      <div className="keyboard-shortcuts"><span><kbd>Z</kbd> Fullscreen preview</span><span><kbd>F</kbd> Flip</span><span><kbd>Q/E</kbd> Rotate / turn page</span><span><kbd>Shift Q/E</kbd> Die face / rotate book</span><span><kbd>G</kbd> Group (over Pieces)</span><span><kbd>R</kbd> Shuffle / roll</span><span><kbd>G</kbd> Stack</span><span><kbd>Ctrl C/V</kbd> Copy / paste</span><span><kbd>Ctrl D</kbd> Clone</span><span><kbd>L</kbd> Lock</span><span><kbd>Shift L</kbd> Lock order</span><span><kbd>H</kbd> Hide</span><span><kbd>Del</kbd> Delete</span><span><kbd>Scroll</kbd> Zoom</span><span><kbd>Middle drag</kbd> Pan</span><span><kbd>Shift 1–4</kbd> Library / pieces / hand / inspector</span><span><kbd>Shift 0</kbd> All panels</span></div>
      <p className="help-links"><a href={SCRIPTING_GUIDE_URL} target="_blank" rel="noreferrer">Scripting guide <ExternalLink size={12} aria-hidden="true" /></a> How Lua scripts run, every event and game function, and examples: for you, or to give your AI assistant.</p>
      <div className="help-footer"><Leaf size={18} /><p>Your work stays in this browser. Export ZIP to back it up or move it to another device. Imported textures and fonts travel with your save; external texture URLs and Google Fonts need internet access.</p></div>
    </Modal>}

    {curtain && <div className="privacy-curtain"><span className="brand-mark"><TableLogo size={32} /></span><p>PASS THE SCREEN TO</p><h1>{curtain.name}</h1><span className="curtain-avatar" style={{ background: curtain.color }}>{curtain.name[0]}</span><p className="curtain-description">{curtain.pass ? `It's ${curtain.name}'s turn. A little privacy for the next big move.` : 'A little privacy for your next big move.'}</p><button className="button primary" onClick={() => passScreen(curtain)}>I'm {curtain.name}. Let's play. <ArrowRight size={17} /></button>{curtain.pass !== 'follow' && <button className="text-button" onClick={() => backToCurrent(curtain)}>{curtain.pass ? 'Back to the current player (keep the turn)' : 'Back to the current player'}</button>}</div>}
  </div></ProjectConverters.Provider></MemoryBindings.Provider>;
}
function CopyIcon() { return <Square size={14} />; }
