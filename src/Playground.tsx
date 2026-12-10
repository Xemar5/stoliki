import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ArrowDownToLine, ArrowRightLeft, ArrowUpFromLine, Ban, BookOpen, BringToFront, ChevronLeft, ChevronRight, ChevronUp, CirclePlay, Combine, Copy, Crown, Dices, Ellipsis, Eye, EyeOff, FlipHorizontal2, Focus, Grid2X2, GripVertical, Hand, Layers, ListChecks, ListOrdered, LockKeyhole, Maximize, Maximize2, Minus, MousePointer2, Pin, PinOff, Plus, Radar, RotateCcw, RotateCw, Search, SendToBack, Settings2, Shapes, ShoppingBag, Shuffle, SquareDashed, Trash2, Undo2, Ungroup, UnlockKeyhole, Users, Video, X, ZoomIn } from 'lucide-react';
import { ComponentThumbnail, ComponentView, hasOpenFace, type FacePart, type FieldEditing } from './ComponentView';
import { fieldAt, nestedAt, type InputValue } from './inputFields';
import { DEFAULT_LABEL_STEPS, labelMode, labelReach, pieceLabelTexts, type LabelMode, type LabelSteps } from './pieceLabels';
import { MIN_PIECE_SCALE, layerPath, componentTags, fitsPersistentStack, handPermissions, stackFilterOf, stackJoinError, stackSearchFlipOf, hasPages, isAsset, nextSeatPlacement, stackMembers, uid, visibleBack, visibleStackMembers, withGroupLocks, componentOfPiece, type Command, type PersistentStack, type Component, type Instance, type Player, type Project } from './domain';
import { createEmptyCommand, pieceLayer } from './pieceGroups';
import { ancestorsOf, combinedRootOf, descendantsOf, familyOf, followsOneOf, localPose, placePart } from './pieceFamilies';
import { PieceFamilySettings } from './PieceFamilySettings';
import { LIBRARY_DRAG_TYPE, readLibraryDrag } from './libraryDrag';
import { ZoomPresets } from './ZoomPresets';
import { ColorField, Field, HorizontalScroll, Modal, NumberField, Toggle } from './ui';
import { StackSearch } from './StackSearch';
import { PieceContextMenu } from './PieceContextMenu';
import { PanelSeparator, type usePanelLayout } from './panelLayout';
import { PlaygroundPieces } from './PlaygroundPieces';
import { stackPlan, stackSlot } from './stackOrder';
import { PiecePreview } from './PiecePreview';
import { hoverPreviewSize, hoverPreviewWidth, previewOnLeft as placePreviewOnLeft } from './playgroundPreview';
import { tooltipWhenFlipped } from './tooltips';
import { componentGridTags, projectGrids, snapTarget, type Grid } from './grids';
import { componentPivot, pieceBounds, pieceCorners, pieceTransform } from './pieceGeometry';
import { componentExtent, extentOverflow } from './componentExtent';
import { pieceVariant, type DesignVariant } from './designVariant';
import { ComponentGrids, gridArea, gridColor, GridLayers, GridPointHandles, opaqueColor, viewOnTable, type TableBox } from './GridLayers';
import { GridEditor } from './GridEditor';
import { PointsPanel } from './GridPoints';
import { BLOCKING_DIALOG, PopupLayer, type LocalPopup } from './PopupLayer';
import { AccessControls, PlayerPermissions } from './AccessControls';
import { accessKindsOf, DOING, gameMasterOnly, playersMay, PLAYERS_MAY } from './tableRules';
import { appliesTo, covers, scopeOf, type AccessKind, type Scope } from './access';
import { pointGroupAncestors } from './grids';
import { cssPx } from './uiScale';
import { clampPreviewScale } from './settings';
import { prepareScripts, scriptsMention } from './scripting';
import { PingPins, type PingPin } from './PingPins';
import { PieceTooltip } from './PieceTooltip';
import { TOOLTIP_DELAY, tooltipData } from './tooltips';
import { MemoryBindings } from './memoryBindings';
import { cursorSender, panFor, seatCamera, seatedCursors, viewCentre, type CursorLink, type RemoteCursor } from './cursors';
import { groupHoldNotice } from './groupHold';
import { TagFilterEditor } from './TagEditors';
import { describeFilter, filterTags, normalizeTags } from './tags';
import { TableLogo } from './TableLogo';
import { DOUBLE_TAP_ZOOM, dragZoom, isDoubleTap, movedPast, nearestQuarterTurn, pinchView, turnAbout, watchLongPress, zoomAbout, type PinchStart, type Point, type Tap } from './touchGestures';
import { useCoarsePointer, useCompactLayout } from './compactLayout';

type Props = {
  project: Project; actor: string; owner: string; host?: boolean; selected: string[]; setSelected: (ids: string[]) => void;
  dispatch: (command: Command) => Promise<boolean>;
  /** Opens a component in the designer, on the variant a piece shows (its face and data row) when one is given. */
  onEdit: (id: string, variant?: DesignVariant) => void;
  onSpawn: (component: Component, rows: number[], point: { x: number; y: number }, stacked?: boolean) => void;
  onSwitch: (player: Player) => void; notify: (message: string, error?: boolean | 'warning') => void;
  /** Ends the turn, given the next player in turn order (a shared screen is passed to them first). */
  onEndTurn?: (next: Player | undefined) => void;
  /** Online without a seat: the table is read-only, but pieces can still be selected and inspected. */
  viewer?: boolean;
  /** Online seat actions: leave your seat to watch, or take a brand-new seat. */
  onWatch?: () => void; onNewSeat?: () => void;
  inspectorVisible: boolean; layersVisible?: boolean; handVisible: boolean;
  /** Your profile defaults, used for the first seat you add. */
  defaultSeat?: { name: string; color: string };
  onShowInspector: () => void;
  /** Opens the project settings (everything set for the project as a whole). */
  onProjectSettings?: () => void;
  panel: 'selection' | 'table' | 'players'; setPanel: (panel: 'selection' | 'table' | 'players') => void;
  panels: ReturnType<typeof usePanelLayout>;
  /** Whether the app's component library is shown; with the other panels it decides the table view's size. */
  libraryVisible?: boolean;
  /** Dragging a stack takes its top piece (Shift moves the whole stack), or the other way round when false. */
  stackDragTakesTop?: boolean;
  /** The hover preview's size in percent of its default (the previewScale setting), and a change to it (Ctrl+wheel over the preview). */
  previewScale?: number; onPreviewScale?: (percent: number) => void;
  /**
   * Game master mode (for the host, or a seat the host marks): hidden pieces show, faded and labelled, and other seats'
   * settings, hand settings and removal can be changed, marked red as game master overrides.
   */
  gameMaster?: boolean;
  /** Whether this screen draws the grids (Actions → Visibility → Grids); the grid tool shows them regardless. */
  gridsVisible?: boolean;
  /** Whether this screen draws the labels under stacks, bags, books and hidden pieces (Actions → Visibility → Labels under pieces). */
  labelsVisible?: boolean;
  /** Where the labels under pieces shrink to just the icon, a dot or nothing (Settings → Table; src/pieceLabels.ts). */
  labelSteps?: LabelSteps;
  /** Whether a zoom or turn redraws the table on every step, rather than stretching it until the camera stops (Settings → Performance). */
  redrawWhileZooming?: boolean;
  /** A popup component previewed on this screen only (from the library), and closing it. */
  popupPreview?: LocalPopup; onClosePopupPreview?: () => void;
  /** A transient table message (such as why undo history was cleared), shown as a dismissible toast. */
  notice?: string; onDismissNotice?: () => void;
  /** A live room's cursors: this screen sends its own and shows the other players' (see src/cursors.ts). */
  cursors?: CursorLink;
  /** Whether other players' cursors show their names (Actions → Visibility → Player names on cursors). */
  cursorNames?: boolean;
};
const ROLL_MS = 650;
const SHUFFLE_MS = 700;
const DRAW_MS = 480;
/** How far the table zooms: 5% to 1000%. */
const MIN_ZOOM = .05, MAX_ZOOM = 10;
/** Each project's camera when its table was last shown, for this session only (never saved with the project). */
const cameras = new Map<string, { zoom: number; pan: { x: number; y: number }; camera: number; view: { width: number; height: number } }>();
/** The table point in the middle of a project's view as it was last shown (where a tap in the library places a piece). */
export function tableViewCentre(projectId: string) {
  const saved = cameras.get(projectId);
  return saved && viewCentre(saved, saved.view);
}
/** How much one wheel step zooms the table in (out divides by it). */
const WHEEL_ZOOM = 1.08;
/** The table world's box in table pixels (see .table-world in styles.css). The table itself is endless. */
const TABLE_WIDTH = 4000, TABLE_HEIGHT = 2600;
const VIEWER_NOTICE = 'You are watching as a viewer. Take a seat in Players to play.';
const CLEARED = 'Undo history cleared because ';
const noticeTitle = (message: string) => message.startsWith(CLEARED) ? 'Undo history cleared' : 'Undo';
const noticeDetail = (message: string) => message.startsWith(CLEARED) ? message.charAt(CLEARED.length).toUpperCase() + message.slice(CLEARED.length + 1) : message;
const SEAT_COMMANDS = new Set<Command['type']>(['player', 'removePlayer', 'reorderPlayers', 'handSettings']);

export function Playground({ project: source, actor, owner, host = false, viewer = false, onWatch, onNewSeat, selected, setSelected: setSelectedIds, inspectorVisible, layersVisible = true, defaultSeat, handVisible, onShowInspector, onProjectSettings, dispatch: dispatchCommand, onSpawn, onEdit, onSwitch, onEndTurn, notify, panel, setPanel, panels, libraryVisible, stackDragTakesTop = true, previewScale: previewPercent = 100, onPreviewScale, gameMaster = false, gridsVisible = true, labelsVisible = true, labelSteps = DEFAULT_LABEL_STEPS, redrawWhileZooming = true, notice, onDismissNotice, popupPreview, onClosePopupPreview, cursors, cursorNames = true }: Props) {
  // Play works from the project as your seat plays it (see withGroupLocks): a piece's `locked`, `orderLocked` and
  // `hidden` say whether its own settings or its groups' cover you, so pieces locked for you behave as locked everywhere.
  // The Lock buttons and L still switch a piece's own lock for everyone. Pieces hidden from you are left out of the table
  // (visual privacy only), unless Visibility shows them or you have them selected (so hiding a piece from yourself
  // doesn't take it away while you're still setting it up: it stays, faded, until you select something else).
  const seat = viewer ? undefined : actor || undefined;
  const setSelected = setSelectedIds;
  const showHidden = gameMaster;
  const p = useMemo(() => {
    const played = withGroupLocks(source, seat);
    if (showHidden || !played.instances.some(item => item.hidden && !selected.includes(item.id))) return played;
    return { ...played, instances: played.instances.filter(item => !item.hidden || selected.includes(item.id)) };
  }, [source, showHidden, seat, selected]);
  const sourceItem = (id: string) => source.instances.find(item => item.id === id);
  const ownLock = (id: string) => sourceItem(id)?.locked ?? false;
  const ownOrderLock = (id: string) => sourceItem(id)?.orderLocked ?? false;
  const ownHidden = (id: string) => sourceItem(id)?.hidden ?? false;
  // Bring forward and Send backward can't move pieces whose order is locked (their own lock or their group's).
  const orderHeld = p.instances.some(item => selected.includes(item.id) && item.orderLocked) && 'Its place in the order is locked. Unlock its order first.';
  const viewport = useRef<HTMLDivElement>(null);
  const handScroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(.65);
  // What keeps a steady size on screen at any zoom (selection, hover and drop rings, order badges, the labels under
  // pieces, grid markers, pings) is drawn at `drawnZoom`. That follows the zoom once it settles (`settledZoom`), not on
  // every step of a zoom stretched on the compositor: meanwhile they grow and shrink with the table for a moment. While a
  // zoom is redrawn on every step (redrawWhileZooming), it follows every step too, until the zoom falls back to
  // stretching (`stretching`): then it holds where it was until the zoom settles.
  // Only the settled zoom goes to --table-zoom on .table-world: changing a variable there restyles every piece on the
  // table, which costs more than redrawing it. What shows such marks gets the drawn zoom on its own element instead: the
  // pieces showing a ring or badge render with it (pieceZoom); labels, the grids pieces carry and pings have it written on
  // them alone (`drawnScale`, see useDrawnZoom); table grids and hands take it from here. Label modes follow it too, so
  // only the pieces that cross a step render again.
  const [settledZoom, setSettledZoom] = useState(zoom);
  const [stretching, setStretching] = useState(false);
  const drawnZoom = redrawWhileZooming && !stretching ? zoom : settledZoom;
  const [drawnScale] = useState(() => createLive(drawnZoom));
  useLayoutEffect(() => drawnScale.set(drawnZoom), [drawnScale, drawnZoom]);
  const gridLayers = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => gridLayers.current?.style.setProperty('--grid-zoom', String(drawnZoom)), [drawnZoom]);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [camera, setCamera] = useState(0);
  const world = useRef<HTMLDivElement>(null);
  // Whether the table has few enough pieces that sorting it into layers again is cheap (faces away from the view too:
  // a skipped face still leaves its piece to sort).
  const fewPieces = useCallback(() => (world.current?.querySelectorAll(':scope > .table-piece').length ?? 0) <= CHEAP_SWITCH, []);
  // The table settles into a plain transform once zooming and panning stop, so it is redrawn sharp at the new zoom,
  // along with the sizes that follow the settled zoom. With redrawWhileZooming (Settings → Performance), a zoom or turn
  // redraws it on every step instead, unless that gets slow on a table of few pieces (see useCompositedTransform).
  useCompositedTransform(world, `translate(${pan.x}px, ${pan.y}px) rotate(${camera}deg) scale(${zoom})`, 150, () => { setSettledZoom(zoom); setStretching(false); fitDrawnArea(); },
    redrawWhileZooming ? { key: `${zoom} ${camera}`, canStretch: fewPieces, onStretch: () => { if (!stretching) { setSettledZoom(zoom); setStretching(true); } } } : undefined);
  // The smaller of the settled and drawn zooms rounded down to a power of two, which the pieces' clip margins follow (see
  // useClipMargin): they change, without rendering the pieces, only when that passes a doubling or a halving.
  const [clipZoom] = useState(() => createLive(clipStep(Math.min(settledZoom, drawnZoom))));
  useLayoutEffect(() => clipZoom.set(clipStep(Math.min(settledZoom, drawnZoom))), [clipZoom, settledZoom, drawnZoom]);
  const [tool, setTool] = useState<'select' | 'pan' | 'grid'>('select');
  // Touch (see src/touchGestures.ts): the fingers on the table (viewport pixels), a two-finger pinch, the long press the
  // current press waits for, a finger on the empty table that may still be a tap, and the last tap on a piece (double
  // taps draw, as double clicks do). Select several makes taps add to the selection, as Ctrl/Cmd-clicks do.
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  // `last`: where the pinch has taken the camera so far (its pan, its turn, and the point between the fingers), as state
  // may not have rendered it yet when a finger lifts.
  const pinch = useRef<(PinchStart & { ids: [number, number]; last?: { pan: Point; angle: number; centre: Point } }) | null>(null);
  const longPress = useRef<() => void>(undefined);
  const emptyTap = useRef<{ pointer: number; x: number; y: number } | null>(null);
  const lastTap = useRef<Tap>(undefined);
  // One-handed zoom, as map apps have it: a tap on the empty table (`lastEmptyTap`), then a second one held down, which
  // zooms as it drags (`zoomDrag`: where it pressed, the camera then, and the point of the view it zooms about).
  const lastEmptyTap = useRef<Tap>(undefined);
  const zoomDrag = useRef<{ pointer: number; x: number; y: number; zoom: number; pan: Point; about: Point; moved: boolean } | null>(null);
  // The kind of pointer that pressed last: a double click or context menu event that a finger made is left to the touch
  // gestures, which work alike on every browser.
  const lastPointerType = useRef('mouse');
  const [multiSelect, setMultiSelect] = useState(false);
  const compact = useCompactLayout(), coarse = useCoarsePointer();
  // On a phone, the camera's zoom and turn buttons are a submenu of the table tools (top left), open or not.
  const [cameraMenu, setCameraMenu] = useState(false);
  useEffect(() => {
    if (!cameraMenu) return;
    const close = (event: PointerEvent) => { if (!(event.target instanceof Element) || !event.target.closest('.camera-menu-anchor')) setCameraMenu(false); };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [cameraMenu]);
  useEffect(() => { if (!compact) setCameraMenu(false); }, [compact]);
  // On a phone the table tools collapse into one button showing the current tool; tapping it opens them, with a button
  // in its place that collapses them again (so a second tap there closes them).
  const [toolsOpen, setToolsOpen] = useState(false);
  /** The camera's buttons: turn it, and zoom out, to a preset or to fit the table, and in. */
  const cameraButtons = () => <><button aria-label="Rotate camera left" onClick={() => rotateCamera(-90)}>↶</button><button aria-label="Rotate camera right" onClick={() => rotateCamera(90)}>↷</button><button aria-label="Zoom out" onClick={() => changeZoom(zoom - .1)}><Minus size={14} /></button><ZoomPresets levels={[.25, .5, .75, 1, 1.5, 2, 3]} zoom={zoom} onSelect={level => changeZoom(level)}><button title="Fit table" aria-label="Fit table" onClick={fit}><Maximize size={14} /><ZoomPercent zoom={zoom} /></button></ZoomPresets><button aria-label="Zoom in" onClick={() => changeZoom(zoom + .1)}><Plus size={14} /></button></>;
  // The grid tool: which grid (and snap point) the panel edits, and a grid being dragged on the table before it's saved.
  const [gridId, setGridId] = useState<string>();
  const [gridPoint, setGridPoint] = useState<string>();
  // The Points panel's selected point group: new snap points go into it.
  const [pointGroup, setPointGroup] = useState<string>();
  const [gridDraft, setGridDraft] = useState<Grid>();
  const gridGesture = useRef<{ pointer: number; x: number; y: number; startWorld: { x: number; y: number }; grid: Grid; point?: string; added?: boolean; moved: boolean } | null>(null);
  // The table pieces being dragged, at where the drag first moved them: the table renders again only when a drag starts,
  // ends or takes other pieces. Where they are now, and the pointer, change on every move; only what follows the pointer
  // reads them (DragOverlays, DropHintBox), so a move doesn't render every piece.
  const [preview, setPreview] = useState<Record<string, { x: number; y: number }>>({});
  const [dragPositions] = useState(() => createLive<Record<string, { x: number; y: number }>>({}));
  const [dragPointer] = useState(() => createLive({ x: 0, y: 0 }));
  const previewDrag = (moved: Record<string, { x: number; y: number }>) => {
    // What a dragged piece holds goes along (a combined piece draws its parts itself).
    const positions = { ...moved }, movedIds = new Set(Object.keys(moved));
    for (const [id, at] of Object.entries(moved)) {
      const item = family.byId.get(id);
      if (!item || item.holder || item.combine) continue;
      for (const child of descendantsOf(family, id)) {
        if (child.holder || child.id in moved || drawnInside(child) || !followsOneOf(family, child, movedIds)) continue;
        positions[child.id] = { x: child.x + at.x - item.x, y: child.y + at.y - item.y };
      }
    }
    dragPositions.set(positions);
    setPreview(previous => sameKeys(previous, positions) ? previous : positions);
  };
  // The pieces of the stack being searched (see StackSearch).
  const [search, setSearch] = useState<string[]>();
  const [seatEditor, setSeatEditor] = useState<Player>();
  const [removingSeat, setRemovingSeat] = useState<Player>();
  const [playerDrag, setPlayerDrag] = useState<string>();
  const [playerDrop, setPlayerDrop] = useState<{ id: string; position: 'before' | 'after' }>();
  const grids = useMemo(() => projectGrids(p), [p]);
  const shownGrids = useMemo(() => gridDraft ? grids.map(grid => grid.id === gridDraft.id ? gridDraft : grid) : grids, [grids, gridDraft]);
  const editedGrid = tool === 'grid' ? shownGrids.find(grid => grid.id === gridId) ?? shownGrids[0] : undefined;
  const gridTags = useMemo(() => [...new Set(p.components.flatMap(componentGridTags))].sort((a, b) => a.localeCompare(b)), [p.components]);
  const snappingGrids = grids.filter(grid => grid.snap).length;
  // The grid tool changes the table's grids through shared, undoable table actions.
  const tableGridActions = {
    save: (grid: Grid) => void dispatch({ type: 'grid', grid }), add: (grid: Grid) => dispatch({ type: 'grid', grid }),
    remove: (id: string) => void dispatch({ type: 'removeGrid', id }), reorder: (ids: string[]) => void dispatch({ type: 'reorderGrids', ids }),
  };
  const turnPlayer = p.players.length ? p.players[p.settings.turn % p.players.length] : undefined;
  const nextTurnPlayer = p.players.length ? p.players[(p.settings.turn + 1) % p.players.length] : undefined;
  // A script locked the turn (game.lockTurn): End turn says why it can't end yet.
  const turnLock = p.settings.turns ? p.settings.turnLock : undefined;
  const endTurn = () => { if (onEndTurn) onEndTurn(nextTurnPlayer); else void dispatch({ type: 'endTurn' }); };
  const movePlayer = (id: string, targetId: string, position: 'before' | 'after') => {
    if (id === targetId) return;
    const ids = p.players.map(player => player.id).filter(other => other !== id);
    ids.splice(ids.indexOf(targetId) + (position === 'after' ? 1 : 0), 0, id);
    void dispatch({ type: 'reorderPlayers', ids });
  };
  const [selectedSeatId, setSelectedSeatId] = useState<string>();
  const selectedSeat = p.players.find(player => player.id === selectedSeatId);
  useEffect(() => { if (selected.length) setSelectedSeatId(undefined); }, [selected]);
  // The table's scripts compile while the browser is idle, so the first action that runs them doesn't wait.
  useEffect(() => {
    const scripts = source.scripts;
    if (!scripts?.length) return;
    if (typeof requestIdleCallback !== 'function') { const timer = setTimeout(() => prepareScripts(scripts), 300); return () => clearTimeout(timer); }
    const handle = requestIdleCallback(() => prepareScripts(scripts), { timeout: 3000 });
    return () => cancelIdleCallback(handle);
  }, [source.scripts]);
  // The Table tab (the table settings) and the grid tool are there only in game master mode.
  useEffect(() => { if (!gameMaster && panel === 'table') setPanel('selection'); }, [gameMaster, panel, setPanel]);
  useEffect(() => { if (!gameMaster && tool === 'grid') setTool('select'); }, [gameMaster, tool]);
  // Why a piece's or group's lock, order lock or hiding is game master mode's alone to change at this table, if it is.
  const masterOnly = useCallback((kind: AccessKind) => !gameMaster && !playersMay(p.settings, kind)
    && `At this table only game master mode can ${DOING[kind]} (Table settings).`, [gameMaster, p.settings]);
  const selectSeat = (player: Player) => { setSelected([]); setSelectedSeatId(player.id); setPanel('selection'); onShowInspector(); };
  const [hovered, setHovered] = useState<string>();
  // Persistent stacks (domain.ts): the empty ones show as slots on the table that can be selected, moved and dropped into.
  const persistentStacks = p.stacks ?? [];
  const persistentIds = new Set(persistentStacks.map(record => record.id));
  // A persistent stack is empty when no piece is in it, hidden pieces included: a stack hidden from you shows no slot either.
  const emptySlots = persistentStacks.filter(record => !source.instances.some(i => i.stack === record.id));
  /** How a bag looks on the table: its own component, turn and size (bags never show what they hold). */
  const bagLooks = useMemo(() => new Map(persistentStacks.flatMap(record => {
    const component = record.bag ? source.components.find(c => c.id === record.bag) : undefined;
    return component ? [[record.id, { component, rotation: record.rotation, scale: record.scale ?? 1, infinite: !!component.bag?.infinite }] as const] : [];
  })), [persistentStacks, source.components]);
  const bagLook = (stack: string | null | undefined) => stack ? bagLooks.get(stack) : undefined;
  const [selectedSlot, setSelectedSlot] = useState<string>();
  const slotRecord = emptySlots.find(record => record.id === selectedSlot);
  const [slotPreview, setSlotPreview] = useState<{ id: string; x: number; y: number }>();
  const slotDrag = useRef<{ id: string; pointer: number; x: number; y: number; startWorld: { x: number; y: number }; origin: { x: number; y: number } } | null>(null);
  useEffect(() => { if (selected.length) setSelectedSlot(undefined); }, [selected]);
  const [previewItem, setPreviewItem] = useState<string>();
  const previewScale = previewPercent / 100;
  // The latest size, so a quick run of Ctrl+wheel steps each build on the last before the setting comes back.
  const previewPercentNow = useRef(previewPercent);
  previewPercentNow.current = previewPercent;
  const [previewOnLeft, setPreviewOnLeft] = useState(false);
  // The table's size and the preview's height without its art, so the art can shrink to keep the preview on screen.
  const previewBox = useRef<HTMLDivElement>(null);
  const [previewRoom, setPreviewRoom] = useState<{ width: number; height: number; chrome: number }>();
  // The pointer position at opening lets a large preview start aimed where the pointer already is.
  const [fullscreen, setFullscreen] = useState<{ id: string; pointer?: { x: number; y: number } }>();
  // The context menu of the selection (right-clicking a piece), at the pointer (viewport pixels).
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; ids: string[] }>();
  const lastPointer = useRef<{ x: number; y: number }>(undefined);
  const closeFullscreen = useCallback(() => setFullscreen(undefined), []);
  const fullscreenItem = p.instances.find(item => item.id === fullscreen?.id);
  const fullscreenComponent = fullscreenItem && componentOfPiece(p, fullscreenItem);
  const [seatPosition, setSeatPosition] = useState<{ id: string; x: number; y: number; rotation: number }>();
  const seatGesture = useRef<{ id: string; pointer: number; x: number; y: number; startX: number; startY: number; startWorld: { x: number; y: number }; rotation: number }>(null);
  const [hoveredSeat, setHoveredSeat] = useState<string>();
  // Pings (from any player or script) show a pin with the pinging player for a few seconds; see PingPins.
  const [pins, setPins] = useState<PingPin[]>([]);
  const [debugOpen, setDebugOpen] = useState(false);
  const seenPings = useRef<Map<string, number>>(null);
  useEffect(() => {
    const first = !seenPings.current;
    const seen = seenPings.current ??= new Map();
    const fresh = new Map<string, string[]>();
    for (const item of p.instances) {
      const pings = item.pings ?? 0, previous = seen.get(item.id);
      seen.set(item.id, pings);
      // A ping for some seats only shows to them.
      const forYou = !item.pingedFor || (!viewer && item.pingedFor.includes(actor));
      if (!first && previous !== undefined && pings > previous && forYou) fresh.set(item.pingedBy ?? '', [...fresh.get(item.pingedBy ?? '') ?? [], item.id]);
    }
    if (!fresh.size) return;
    const added = [...fresh].map(([by, ids]) => {
      const seat = p.players.find(player => player.id === by);
      return { key: `${by}:${ids.join(',')}:${performance.now()}`, ids, name: seat?.name ?? 'Script', color: seat?.color ?? '#e0a43a' };
    });
    // A new ping from the same player replaces their previous pin.
    setPins(current => [...current.filter(pin => !added.some(entry => entry.name === pin.name)), ...added]);
    const keys = added.map(pin => pin.key);
    window.setTimeout(() => setPins(current => current.filter(pin => !keys.includes(pin.key))), 4000);
  }, [p.instances, p.players]);
  const [rolling, setRolling] = useState<Record<string, number>>({});
  const seenRolls = useRef<Map<string, number>>(null);
  const rollTimers = useRef(new Map<string, number>());
  useEffect(() => {
    const first = !seenRolls.current;
    const seen = seenRolls.current ??= new Map();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const item of p.instances) {
      const rolls = item.rolls ?? 0, previous = seen.get(item.id);
      seen.set(item.id, rolls);
      const faces = p.components.find(c => c.id === item.componentId)?.rows.length ?? 0;
      // Animate every new roll (local or remote), even when it lands on the same face.
      if (first || previous === undefined || rolls <= previous || faces < 2 || still) continue;
      window.clearInterval(rollTimers.current.get(item.id));
      const started = performance.now();
      let face = item.row;
      const tick = () => {
        if (performance.now() - started >= ROLL_MS) {
          window.clearInterval(rollTimers.current.get(item.id)); rollTimers.current.delete(item.id);
          setRolling(({ [item.id]: _, ...rest }) => rest);
          return;
        }
        face = (face + 1 + Math.floor(Math.random() * (faces - 1))) % faces;
        setRolling(current => ({ ...current, [item.id]: face }));
      };
      tick();
      rollTimers.current.set(item.id, window.setInterval(tick, 70));
    }
  }, [p.instances, p.components]);
  useEffect(() => () => rollTimers.current.forEach(timer => window.clearInterval(timer)), []);
  // Stacks whose shuffle count went up (here or by another player) play the shuffle animation once.
  const [shuffling, setShuffling] = useState<ReadonlySet<string>>(() => new Set());
  const seenShuffles = useRef<Map<string, number>>(null);
  // One timer per stack ends its animation. It must outlive table updates: cancelling it when the next action changes
  // the table left the stack marked as shuffling, and a later draw (a new top piece) replayed the animation.
  const shuffleTimers = useRef(new Map<string, number>());
  useEffect(() => () => shuffleTimers.current.forEach(timer => window.clearTimeout(timer)), []);
  useEffect(() => {
    const first = !seenShuffles.current;
    const seen = seenShuffles.current ??= new Map();
    // Per piece: only a shuffle raises a piece's own count. Comparing whole stacks would also fire when a piece that was
    // shuffled elsewhere joins or leaves a stack.
    const started = new Set<string>();
    for (const item of p.instances) {
      const count = item.shuffles ?? 0, previous = seen.get(item.id);
      seen.set(item.id, count);
      if (!first && previous !== undefined && count > previous && item.stack) started.add(item.stack);
    }
    if (!started.size) return;
    setShuffling(current => new Set([...current, ...started]));
    for (const stack of started) {
      window.clearTimeout(shuffleTimers.current.get(stack));
      shuffleTimers.current.set(stack, window.setTimeout(() => {
        shuffleTimers.current.delete(stack);
        setShuffling(current => new Set([...current].filter(item => item !== stack)));
      }, SHUFFLE_MS));
    }
  }, [p.instances]);
  // Pieces going from the table into a hand (here or by another player) fly from where they were to that player's seat,
  // looking as they did on the table, so every player sees who drew what without seeing hidden fronts.
  const [flights, setFlights] = useState<DrawFlightData[]>([]);
  const seenPlaces = useRef<Map<string, Instance>>(null);
  // Pieces this player just dragged into a hand: they watched them travel already, so they don't fly again here.
  const droppedIntoHand = useRef(new Set<string>());
  const markDroppedIntoHand = (ids: string[]) => {
    ids.forEach(id => droppedIntoHand.current.add(id));
    // A drop the table rejects must not hide a later draw's flight.
    window.setTimeout(() => ids.forEach(id => droppedIntoHand.current.delete(id)), 2000);
  };
  useEffect(() => {
    const first = !seenPlaces.current;
    const seen = seenPlaces.current ??= new Map();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const started: DrawFlightData[] = [];
    for (const item of p.instances) {
      const previous = seen.get(item.id);
      seen.set(item.id, item);
      if (first || still || !previous || previous.holder || !item.holder) continue;
      if (droppedIntoHand.current.delete(item.id)) continue;
      const seat = p.players.find(player => player.id === item.holder);
      if (seat) started.push({ key: `${item.id}:${item.order}:${performance.now()}`, from: previous, to: seat, delay: started.length * 70 });
    }
    if (started.length) setFlights(current => [...current, ...started]);
  }, [p.instances, p.players]);
  const seatMoved = useRef(false);
  const pointer = useRef<{ x: number; y: number }>(null);
  const clipboard = useRef<Instance[]>([]);
  // Wrapping shortcuts (G / Shift+G) apply while the pointer is over the Pieces panel; elsewhere G stacks.
  const piecesHovered = useRef(false);
  useEffect(() => { if (!layersVisible) piecesHovered.current = false; }, [layersVisible]);
  const dispatch = useCallback((command: Command) => {
    // The host may also answer a popup shown to everyone without a seat (a game's start may ask before there are seats).
    if (viewer && !(host && (SEAT_COMMANDS.has(command.type) || (command.type === 'call' && !!command.popup)))) { notify(VIEWER_NOTICE, true); return Promise.resolve(false); }
    // Table settings, grids, the order of players, and locks or hiding the table keeps from players are game master mode's.
    const refused = !gameMaster && gameMasterOnly(source, command);
    if (refused) { notify(`Only game master mode can ${refused}${accessKindsOf(command).length ? ' at this table' : ''}.`, true); return Promise.resolve(false); }
    if (command.type === 'draw' || command.type === 'drawMany' || command.type === 'drawSelection' || command.type === 'transferToHand') {
      return dispatchCommand({ ...command, faceUp: p.players.find(player => player.id === command.playerId)?.handFaceUp ?? true });
    }
    // Changing a piece's hiding, lock or order lock while a piece holding it has that setting too: warn that the
    // holder's still covers it.
    const held = groupHoldNotice(source, command);
    const result = dispatchCommand(command);
    return held ? result.then(ok => { if (ok) notify(held, 'warning'); return ok; }) : result;
  }, [dispatchCommand, p.players, source, viewer, host, notify, gameMaster]);
  // The Pieces panel (memoized: it lists every piece) gets handlers that stay the same between renders and call the
  // latest ones.
  const piecesHandlers = useRef({ dispatch, select: (_ids: string[]) => {}, openGrids: () => {} });
  piecesHandlers.current = { dispatch, select: ids => { setSelected(ids); setSelectedSeatId(undefined); setPanel('selection'); },
    openGrids: () => { setTool('grid'); onShowInspector(); } };
  const piecesDispatch = useCallback((command: Command) => piecesHandlers.current.dispatch(command), []);
  const piecesSelect = useCallback((ids: string[]) => piecesHandlers.current.select(ids), []);
  const piecesOpenGrids = useCallback(() => piecesHandlers.current.openGrids(), []);
  // A drag that started on a hand card: the card under the pointer, and how many pieces the drag carries (see `carry`).
  const [handDrag, setHandDrag] = useState<{ id: string; x: number; y: number; count?: number }>();
  // Your hand's cards that a drag carries (from the tray, your table hand or along with table pieces), shown dimmed.
  const [carried, setCarried] = useState<string[]>([]);
  // Hand cards fill the tray's height (keeping their aspect ratio), so resizing the tray resizes the cards.
  const [handCardHeight, setHandCardHeight] = useState(80);
  const handTrayShown = p.settings.hands && handVisible && !viewer && !!p.players.find(player => player.id === actor);
  useLayoutEffect(() => {
    const element = handScroller.current;
    if (!handTrayShown || !element) return;
    const measure = () => { if (element.clientHeight > 0) setHandCardHeight(Math.max(24, element.clientHeight - 22)); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [handTrayShown, panels.sizes.hand]); // Tray resizes re-measure directly; the observer covers other layout changes.
  const [insertion, setInsertion] = useState<number>();
  // The stack (or empty persistent stack, `slot:<id>`) a drag would drop onto; its hint follows dragPointer.
  const [dropHint, setDropHint] = useState<{ id: string }>();
  // Over a table hand while dragging: where the pieces would go, or (with `blocked`) why they can't go there.
  const [handDrop, setHandDrop] = useState<{ playerId: string; index: number; ids: string[]; x: number; y: number; blocked?: string }>();
  const handTarget = handDrop && !handDrop.blocked ? handDrop : undefined;
  const permissions = handPermissions(p, actor);
  const [altDown, setAltDown] = useState(false);
  const [marquee, setMarquee] = useState<{ x: number; y: number; width: number; height: number }>();
  const marqueeGesture = useRef<{ x: number; y: number; ids: string[] }>(null);
  const handMarquee = useRef<{ pointer: number; x: number; y: number; ids: string[] }>(null);
  /** What a drag from your hand carries, once it moves (see `carry`), and where on the table it started. */
  type HandCarry = { cards: string[]; positions: Record<string, { x: number; y: number }>; startWorld: { x: number; y: number } };
  const handGesture = useRef<{ pointer: number; id: string; x: number; y: number; carry?: HandCarry }>(null);
  const handSelectionAnchor = useRef<string>(undefined);
  const handClickSuppressed = useRef(false);
  const tableHandGesture = useRef<{ pointer: number; id: string; x: number; y: number; carry?: HandCarry }>(null);
  // `extract`: the top piece to take off its stack once the pointer starts moving (a plain click still selects the stack).
  // `cards`: your hand's selected cards, carried along with the table pieces dragged.
  const gesture = useRef<{ pointer: number; x: number; y: number; startWorld?: { x: number; y: number }; positions: Record<string, { x: number; y: number }>; cards?: string[]; front?: string[]; pan?: { x: number; y: number }; extract?: string;
    /** A button piece being pressed: releasing without moving calls its script function. */
    press?: string;
    /**
     * What the press is on, when not a button piece's own face: an input field piece ('' key), or a button or input field
     * nested in the piece's component (the key of its nested layers). Releasing on it presses that button or types into it.
     */
    control?: { kind: 'button' | 'input'; key: string };
    /** Whether the scripts were told the pieces were picked up (onPickUp, once per drag). */
    pickedUp?: boolean;
    /** Whether it moved past its pointer's slop: before that the pieces stay put, so a finger's wobble is still a tap. */
    moved?: boolean;
    /**
     * The piece pressed when the selection under it is dragged instead (see startPiece): released without moving, it's
     * picked then, as a plain click picks a piece.
     */
    select?: string }>(null);
  /** The piece a press began on, for the scripts' onClick when it's released without moving (locked pieces too). */
  const clickCandidate = useRef<{ id: string; pointer: number; x: number; y: number } | null>(null);
  const [pressed, setPressed] = useState<string>();
  // The input field being typed into (see src/inputFields.ts): its piece and field key, and the piece's own value of it
  // when editing began (Escape on a live field puts that back), and whether it changed yet.
  const [editingField, setEditingField] = useState<{ piece: string; key: string }>();
  const fieldSession = useRef<{ piece: string; key: string; own?: InputValue; changed: boolean }>(undefined);
  // A piece deleted while it's held (dragged on the table, out of a hand or a table hand) ends that drag, whoever deleted
  // it. Otherwise undoing the delete would bring it back still under the pointer, to be dropped wherever it's let go,
  // instead of where it was last placed.
  useEffect(() => {
    const gone = (id: string) => !p.instances.some(item => item.id === id);
    const g = gesture.current;
    if (g && [...Object.keys(g.positions), ...g.extract ? [g.extract] : [], ...g.press ? [g.press] : []].some(gone)) {
      gesture.current = null; setPreview({}); setDropHint(undefined); setPressed(undefined);
    }
    if (handGesture.current && gone(handGesture.current.id)) {
      handGesture.current = null; setHandDrag(undefined); setInsertion(undefined); setDropHint(undefined); setHandDrop(undefined);
    }
    if (tableHandGesture.current && gone(tableHandGesture.current.id)) {
      tableHandGesture.current = null; setHandDrag(undefined); setDropHint(undefined); setHandDrop(undefined);
    }
  }, [p.instances]);
  const piece = p.instances.find(i => i.id === selected.at(-1));
  // The selected piece's component as its bindings set it (see pieceComponent), like every piece's below (pieceComp);
  // an empty piece's stands for what it holds (see emptyPieceComponent).
  const c = piece ? componentOfPiece(p, piece) : undefined;
  const currentPlayer = p.players.find(player => player.id === actor);
  const held = currentPlayer ? p.instances.filter(i => i.holder === actor).sort((a, b) => a.order - b.order) : [];
  // A card drawn off a selected stack leaves the selection, which keeps the rest of the stack (as Draw one does): a drag
  // from your hand carries the selection the card is in, and the card alone is what you'd mean to drag.
  const lastInstances = useRef(p.instances);
  useEffect(() => {
    const before = new Map(lastInstances.current.map(i => [i.id, i])), now = new Map(p.instances.map(i => [i.id, i]));
    lastInstances.current = p.instances;
    const drawn = selected.filter(id => {
      const was = before.get(id), is = now.get(id);
      return !!was?.stack && !was.holder && !!is?.holder
        && selected.some(other => other !== id && now.get(other)?.stack === was.stack && !now.get(other)!.holder);
    });
    if (drawn.length) setSelected(selected.filter(id => !drawn.includes(id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.instances]);
  const items = piece ? stackMembers(p, piece) : [];
  const searchedItems = p.instances.filter(i => search?.includes(i.id) && !i.holder).sort((a, b) => a.order - b.order);
  if (searchedItems[0]?.stackReversed) searchedItems.reverse();
  // Stack lookups are per-piece; index them once per project state rather than scanning every instance per piece.
  const table = useMemo(() => {
    const stacks = new Map<string, Instance[]>();
    for (const i of p.instances) if (i.stack) stacks.set(i.stack, [...stacks.get(i.stack) ?? [], i]);
    for (const members of stacks.values()) members.sort((a, b) => a.order - b.order);
    const top = p.instances.filter(i => {
      if (i.holder) return false;
      const members = i.stack ? stacks.get(i.stack)! : undefined;
      return !members || (i.stackReversed ? members[0] : members.at(-1))?.id === i.id;
    });
    return { stacks, top, components: new Map(p.components.map(c => [c.id, c])) };
  }, [p.instances, p.components]);
  const topPieces = table.top;
  // A piece's component as its bindings set it for that piece (see pieceComponent): what it can do, and how it looks.
  const pieceComp = (item: Instance) => componentOfPiece(p, item);
  // Pieces and what they hold (see src/pieceFamilies.ts).
  const family = familyOf(p.instances);
  /**
   * What a piece draws over its own face (see ComponentView's parts): a combined piece on the table its parts (those
   * not selected on their own, which draw themselves), and a combined or empty piece in a hand or a stack what it
   * carries. Everything else draws itself.
   */
  const instanceIndex = useMemo(() => new Map(p.instances.map((item, index) => [item.id, index])), [p.instances]);
  /**
   * What a piece holds, drawn over its face (see ComponentView's parts): on the table, its pieces there (but those in
   * `skip`), in table order; in a hand or a stack, what it carries. Of a stack, its top piece; empty pieces draw nothing.
   * `flipped` gives them as they'd be with the piece flipped over: mirrored across its pivot and turned over (those that
   * don't flip on their own only in a combined piece), as flipping it on the table places them (see followParents).
   * A combined piece flipped over has its parts under it, in reverse: its table order stays as it is.
   */
  const compositeOf = (root: Instance, skip: readonly string[] = [], flipped = false): FacePart[] => {
    const rootComp = componentOfPiece(p, root);
    if (!rootComp) return [];
    const pivot = componentPivot(rootComp), away = !!root.holder || !!root.stack;
    const list = away ? (root.carried ?? []) as Instance[]
      : descendantsOf(family, root.id).filter(item => !item.holder && !skip.includes(item.id)).sort((x, y) => (instanceIndex.get(x.id) ?? 0) - (instanceIndex.get(y.id) ?? 0));
    const tops = new Map<string, Instance>();
    for (const item of list) {
      const known = item.stack && tops.get(item.stack);
      if (item.stack && (!known || (item.stackReversed ? item.order < known.order : item.order > known.order))) tops.set(item.stack, item);
    }
    const parts = list.filter(item => !item.empty && (!item.stack || tops.get(item.stack) === item)).flatMap(item => {
      const comp = componentOfPiece(p, item);
      if (!comp) return [];
      // Carried pieces keep their place relative to it (see partOf): placed about the middle of nowhere, unturned.
      const placed = away ? placePart({ x: 0, y: 0, rotation: 0, scale: 1, flipped: root.flipped }, item) : localPose(root, item);
      const pose = flipped ? { ...placed, x: -placed.x, rotation: -placed.rotation, flipped: comp.flippable || root.combine ? !placed.flipped : placed.flipped } : placed;
      return [{ piece: item.id, component: comp, row: item.row, back: visibleBack({ ...item, flipped: pose.flipped }), inputs: item.inputs,
        x: pivot.x * rootComp.width + pose.x, y: pivot.y * rootComp.height + pose.y, rotation: pose.rotation, scale: pose.scale }];
    });
    return root.combine && root.flipped !== flipped ? parts.reverse().map(part => ({ ...part, under: true })) : parts;
  };
  const faceParts = useMemo(() => {
    const parts = new Map<string, FacePart[]>();
    for (const root of p.instances) {
      if (!root.combine && !root.empty) continue;
      const away = !!root.holder || !!root.stack;
      if (!away && (!root.combine || combinedRootOf(family, root) !== root)) continue;
      const list = compositeOf(root, selected);
      if (list.length) parts.set(root.id, list);
    }
    return parts;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.instances, p.components, selected]);
  /** Whether a table piece draws as part of a combined piece's face (see faceParts) instead of on its own. */
  const drawnInside = (item: Instance) => {
    if (item.holder || selected.includes(item.id)) return false;
    const root = combinedRootOf(family, item);
    return !!root && root !== item && !root.holder && !root.stack;
  };
  /**
   * The pieces of a selection that act for it: those not inside another selected piece, which turn, flip and move with
   * it (pieces in hands always act on their own).
   */
  const actingIds = (ids: readonly string[]) => {
    const chosen = new Set(ids);
    return ids.filter(id => { const item = family.byId.get(id); return !item || !!item.holder || !followsOneOf(family, item, chosen); });
  };
  const selectedPieces = p.instances.filter(i => selected.includes(i.id));
  const plan = useMemo(() => viewer ? undefined : stackPlan(p, selected, actor || undefined), [p, selected, actor, viewer]);
  const wholeStack = items.length > 1 && selectedPieces.length === items.length && items.every(i => selected.includes(i.id));
  // Persistent stacks: the selected piece's (when the whole selection is in it), and whether the selection can become one.
  const pieceStack = piece?.stack ? persistentStacks.find(record => record.id === piece.stack) : undefined;
  const inPieceStack = !!pieceStack && selectedPieces.every(i => i.stack === pieceStack.id);
  const canPersist = !viewer && !!piece && !pieceStack && selectedPieces.length > 0 &&
    selectedPieces.every(i => !i.holder && !i.locked && !!pieceComp(i)?.stackable);
  /** Who a piece is hidden from, in words: "Hidden from you", "Hidden from Bob and Ada". */
  // Who each piece is hidden from (by its own setting or its groups'), for the labels hidden pieces get when shown: all
  // of them with Visibility → Hidden pieces, or the selected ones.
  const hiddenFor = useMemo(() => new Map(source.instances.filter(item => showHidden || selected.includes(item.id))
    .map(item => [item.id, source.players.filter(player => covers(item, source.instances, 'hide', player.id)).map(player => player.id)])), [source, showHidden, selected]);
  const hiddenText = (ids: string[]) => {
    const names = ids.map(id => id === actor ? 'you' : p.players.find(player => player.id === id)?.name ?? 'a removed seat');
    return `Hidden from ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}`;
  };
  // Table pieces in the selection, and the hiding, lock and order lock of the selection (as its first piece has them:
  // they're set together).
  const tablePieces = selectedPieces.filter(i => !i.holder);
  const firstSource = piece && sourceItem((tablePieces[0] ?? piece).id);
  const pieceScopes: Record<AccessKind, Scope> = {
    hide: firstSource ? scopeOf(firstSource, 'hide') : { all: false, players: [] },
    lock: firstSource ? scopeOf(firstSource, 'lock') : { all: false, players: [] },
    orderLock: firstSource ? scopeOf(firstSource, 'orderLock') : { all: false, players: [] },
  };
  const ownLockCovers = !!piece && appliesTo(scopeOf(sourceItem(piece.id) ?? piece, 'lock'), seat);
  const ownOrderCovers = !!piece && appliesTo(scopeOf(sourceItem(piece.id) ?? piece, 'orderLock'), seat);
  const setPieceScope = (kind: AccessKind, scope: Scope) => {
    if (kind === 'hide') void dispatch({ type: 'hide', ids: tablePieces.map(i => i.id), hidden: scope.all, players: scope.players });
    else if (kind === 'lock') void dispatch({ type: 'move', ids: selected, patch: { locked: scope.all, lockPlayers: scope.players } });
    else void dispatch({ type: 'move', ids: selected, patch: { orderLocked: scope.all, orderLockPlayers: scope.players } });
  };
  // Tags offered when editing a stack's filter: every component's stack tags and the tags filters already use.
  const stackTags = useMemo(() => normalizeTags([...p.components.flatMap(componentTags), ...(p.stacks ?? []).flatMap(record => filterTags(record.filter)),
    ...p.instances.flatMap(i => filterTags(i.stackFilter))]).sort((a, b) => a.localeCompare(b)), [p.components, p.stacks, p.instances]);
  // The stack the selection is in (all of it), whose filter the inspector shows.
  const selectionStack = piece?.stack && selectedPieces.every(i => i.stack === piece.stack) ? piece.stack : undefined;
  const stackTop = piece && !piece.holder ? visibleStackMembers(p, piece).at(-1) : undefined;
  /**
   * Props for a Selection button that may be unavailable. With a reason it looks disabled but stays focusable: hovering
   * or focusing it shows why, and clicking it says why instead of acting.
   */
  const available = (reason: string | false | undefined, onClick: () => void, title?: string) => reason
    ? { 'aria-disabled': true as const, title: reason, onClick: () => notify(reason) }
    : { onClick, title };
  const nameOf = (item?: Instance) => item?.empty?.name ?? p.components.find(c => c.id === item?.componentId)?.name ?? 'This piece';
  /**
   * H and Hide: hide table pieces from everyone, or show them again (clearing the seats they were hidden from). Pieces
   * just hidden from you are selected, so they stay on your table, faded, until you select something else.
   */
  const toggleHidden = (ids: string[]) => {
    const targets = p.instances.filter(item => ids.includes(item.id) && !item.holder);
    if (!targets.length) { notify('Pieces in a hand can\'t be hidden.'); return; }
    const hide = !ownHidden(targets[0].id), targetIds = targets.map(item => item.id);
    void dispatch({ type: 'hide', ids: targetIds, hidden: hide, players: [] }).then(ok => { if (ok && hide && !showHidden) setSelected(targetIds); });
  };
  const onTable = selectedPieces.some(i => !i.holder) ? undefined : 'Pieces in a hand have no place on the table.';
  const noHandPiece = selectedPieces.find(i => !pieceComp(i)?.hand);
  const drawReason = !currentPlayer ? 'Take a seat to draw.' : !p.settings.hands ? 'Player hands are off (Table settings).'
    : selectedPieces.some(i => i.holder) ? 'Some of these pieces are already in a hand.'
    : noHandPiece ? `${nameOf(noHandPiece)} can't be held in a hand (see its Behavior settings).` : undefined;
  /**
   * Your hand's cards select the same in the tray and in your table hand, and together with table pieces: a click
   * selects only the card, Ctrl/Cmd-click toggles it, and Shift-click selects the cards from the last one clicked to it
   * (Ctrl/Cmd+Shift adds them to the hand's selected cards), keeping the table pieces selected; with no card of the hand
   * selected, Shift-click toggles, as on the table.
   */
  const selectHeld = (id: string, event: React.MouseEvent) => {
    if (handClickSuppressed.current) { handClickSuppressed.current = false; return; }
    const inHand = (key: string) => held.some(i => i.id === key);
    // Select several (touch) toggles cards as Ctrl/Cmd does.
    const command = event.ctrlKey || event.metaKey || multiSelect;
    const anchor = held.findIndex(i => i.id === handSelectionAnchor.current), index = held.findIndex(i => i.id === id);
    if (event.shiftKey && anchor >= 0 && index >= 0 && selected.some(inHand)) {
      const range = held.slice(Math.min(anchor, index), Math.max(anchor, index) + 1).map(i => i.id);
      setSelected([...new Set([...selected.filter(key => !inHand(key) || command), ...range])]);
      return;
    }
    handSelectionAnchor.current = id;
    setSelected(command || event.shiftKey ? selected.includes(id) ? selected.filter(key => key !== id) : [...selected, id] : [id]);
  };
  /**
   * What a drag from your hand carries once it moves: the selection, when the card grabbed is in it (your hand's
   * selected cards, in hand order, and the selected table pieces, which follow the pointer), or else the card alone.
   */
  const carry = (item: Instance, x: number, y: number): HandCarry => {
    const ids = selected.includes(item.id) ? selected : [item.id];
    if (!selected.includes(item.id)) { setSelected([item.id]); handSelectionAnchor.current = item.id; }
    return {
      cards: held.filter(i => ids.includes(i.id) && !i.locked).map(i => i.id),
      positions: Object.fromEntries(p.instances.filter(i => ids.includes(i.id) && !i.holder && !i.locked).map(i => [i.id, { x: i.x, y: i.y }])),
      startWorld: worldPoint(x, y),
    };
  };
  /** A drag's pieces as they are now: its hand cards (in hand order), then its table pieces (stacks bottom up). */
  const carriedPieces = (cards: readonly string[], positions: Record<string, unknown>) => [
    ...held.filter(i => cards.includes(i.id)),
    ...p.instances.filter(i => i.id in positions).sort((a, b) => a.order - b.order),
  ];
  /** Moves a hand drag on: its table pieces follow the pointer, and the drop it would make shows. */
  const moveCarry = (item: Instance, drag: HandCarry, x: number, y: number, alt: boolean) => {
    const moving = carriedPieces(drag.cards, drag.positions);
    setHandDrag({ id: item.id, x, y, count: moving.length });
    setCarried(drag.cards);
    if (Object.keys(drag.positions).length) {
      const point = worldPoint(x, y), dx = point.x - drag.startWorld.x, dy = point.y - drag.startWorld.y;
      previewDrag(Object.fromEntries(Object.entries(drag.positions).map(([id, pos]) => [id, { x: pos.x + dx, y: pos.y + dy }])));
    }
    setInsertion(handInsertion(x, y, drag.cards));
    showDropHint(x, y, moving, alt);
  };
  const endCarry = () => { setHandDrag(undefined); setCarried([]); setPreview({}); setInsertion(undefined); setDropHint(undefined); setHandDrop(undefined); };
  const boxRect = (x: number, y: number, event: React.PointerEvent) => ({ x: Math.min(x, event.clientX), y: Math.min(y, event.clientY), width: Math.abs(event.clientX - x), height: Math.abs(event.clientY - y) });
  const touches = (element: Element | null | undefined, rect: { x: number; y: number; width: number; height: number }) => {
    const bounds = element?.getBoundingClientRect();
    return !!bounds && bounds.right >= rect.x && bounds.left <= rect.x + rect.width && bounds.bottom >= rect.y && bounds.top <= rect.y + rect.height;
  };
  useEffect(() => {
    const clear = (event: PointerEvent) => {
      // The table and the hand tray manage their own selection (including box selection).
      if (event.target instanceof Element && event.target.closest('[data-hand-id],[data-mini-id],.table-viewport,.hand-tray,.piece-preview-fullscreen')) return;
      handSelectionAnchor.current = undefined;
      if (selected.some(id => held.some(i => i.id === id))) setSelected([]);
    };
    document.addEventListener('pointerdown', clear, true);
    return () => document.removeEventListener('pointerdown', clear, true);
  }, [selected, held, setSelected]);
  // A finger's press previews its pieces only once it drags them (a tap shouldn't flash the preview).
  const activePreviewId = handDrag?.id ?? (gesture.current && !gesture.current.pan && (gesture.current.moved || lastPointerType.current === 'mouse')
    ? Object.keys(gesture.current.positions).at(-1) : undefined) ?? previewItem;
  // Measure the room the preview has (in the page's own CSS pixels) when it opens, grows, or the table resizes. Only real
  // changes are stored, and only on these events, so text re-wrapping at a new width can't make it measure forever.
  const previewShown = !!activePreviewId && !altDown;
  useLayoutEffect(() => {
    const box = previewBox.current, parent = box?.offsetParent as HTMLElement | null | undefined;
    if (!previewShown || !box || !parent) return;
    const measure = () => {
      const art = box.querySelector<HTMLElement>('.component-thumbnail');
      const next = { width: parent.clientWidth, height: parent.clientHeight, chrome: box.offsetHeight - (art?.offsetHeight ?? 0) };
      setPreviewRoom(room => room && Math.abs(room.width - next.width) < 1 && Math.abs(room.height - next.height) < 1 && Math.abs(room.chrome - next.chrome) < 1 ? room : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [previewShown, activePreviewId, previewScale]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Alt') {
        setAltDown(e.type === 'keydown');
        if (e.type === 'keydown') setHandDrop(undefined);
      }
    };
    const blur = () => { setAltDown(false); setHovered(undefined); setPreviewItem(undefined); pointer.current = null; };
    const track = (event: PointerEvent) => { lastPointer.current = { x: event.clientX, y: event.clientY }; };
    const kind = (event: PointerEvent) => { lastPointerType.current = event.pointerType; };
    // A finger that lifts where the table doesn't hear it (its piece went away under it, say) mustn't stay counted.
    const lift = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      fingers.current.delete(event.pointerId);
      if (pinch.current?.ids.includes(event.pointerId)) pinch.current = null;
    };
    window.addEventListener('keydown', key); window.addEventListener('keyup', key); window.addEventListener('blur', blur);
    window.addEventListener('pointermove', track, { capture: true, passive: true });
    window.addEventListener('pointerdown', kind, { capture: true, passive: true });
    window.addEventListener('pointerup', lift); window.addEventListener('pointercancel', lift);
    return () => {
      window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); window.removeEventListener('blur', blur);
      window.removeEventListener('pointermove', track, { capture: true });
      window.removeEventListener('pointerdown', kind, { capture: true });
      window.removeEventListener('pointerup', lift); window.removeEventListener('pointercancel', lift);
    };
  }, []);
  useEffect(() => {
    if (!pointer.current || gesture.current || handGesture.current) return;
    const element = document.elementFromPoint(pointer.current.x, pointer.current.y);
    if (element?.closest('.hover-preview')) return;
    const target = element?.closest<HTMLElement>('[data-piece-id],[data-hand-id],[data-mini-id]');
    const id = target?.dataset.pieceId ?? target?.dataset.handId ?? target?.dataset.miniId;
    if (id) positionPreview(pointer.current.x);
    setHovered(id); setPreviewItem(id);
  }, [p.instances]);
  // Points the hover (and its preview) at whatever is under (x, y).
  const hoverAt = (x: number, y: number) => {
    const element = document.elementFromPoint(x, y);
    if (element?.closest('.hover-preview')) return;
    const target = element?.closest<HTMLElement>('[data-piece-id],[data-hand-id],[data-mini-id]');
    const id = target?.dataset.pieceId ?? target?.dataset.handId ?? target?.dataset.miniId;
    if (id) positionPreview(x);
    setHovered(id); setPreviewItem(id);
  };
  const leavePiece = (event: React.PointerEvent) => {
    // Pressing to pan captures the pointer, which reports leaving the piece; keep the preview until the pan moves.
    if (gesture.current?.pan) return;
    setHovered(undefined);
    if (!(event.relatedTarget instanceof Element) || !event.relatedTarget.closest('.hover-preview')) setPreviewItem(undefined);
  };
  const positionPreview = (clientX: number) => {
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    setPreviewOnLeft(placePreviewOnLeft(cssPx(clientX), cssPx(rect.left), cssPx(rect.width), previewBox.current?.offsetWidth ?? hoverPreviewWidth(previewScale)));
  };
  const enterPiece = (event: React.PointerEvent, id: string) => {
    // A finger "enters" a piece only as it presses it: its preview waits for a drag (and the actions for a long press),
    // so a tap doesn't flash it.
    if (event.pointerType === 'touch') return;
    pointer.current = { x: event.clientX, y: event.clientY };
    positionPreview(event.clientX);
    setHovered(id); setPreviewItem(id);
  };

  // Whether the camera has been fitted to a viewport with a real size yet (it can mount hidden, with no size).
  const fitted = useRef(false);
  // Whether the camera shown is a fitted or restored one (not the first render's placeholder), so it may be remembered.
  const [cameraReady, setCameraReady] = useState(false);
  const fit = useCallback(() => {
    if (!viewport.current) return;
    const width = viewport.current.clientWidth, height = viewport.current.clientHeight;
    if (!width || !height) return;
    fitted.current = true;
    const z = Math.max(MIN_ZOOM, Math.min(width / 1680, height / 1030, 1));
    setCamera(0); setZoom(z); setPan({ x: width / 2 - 950 * z, y: height / 2 - 500 * z }); setCameraReady(true);
  }, []);
  // Coming back to a project's table shows it as it was left (this session only): the camera it had, centred the same
  // in a view that may have changed size since. A table seen for the first time is fitted.
  const projectId = source.id;
  // The project whose camera the view shows, so another project's camera is never saved under this one's id.
  const shownProject = useRef<string>(undefined);
  const begin = useCallback(() => {
    shownProject.current = projectId;
    const saved = cameras.get(projectId), element = viewport.current;
    if (!saved || !element || !element.clientWidth || !element.clientHeight) { fit(); return; }
    fitted.current = true;
    setCamera(saved.camera); setZoom(saved.zoom);
    setPan({ x: saved.pan.x + (element.clientWidth - saved.view.width) / 2, y: saved.pan.y + (element.clientHeight - saved.view.height) / 2 }); setCameraReady(true);
  }, [fit, projectId]);
  // When the view changes size, the camera shifts by half the change so the table's centre stays put. The shift must
  // land before the browser paints the resized view, or one frame shows the table jumping aside.
  const viewSize = useRef<{ width: number; height: number }>(undefined);
  // The view's size as state, for the area grids are drawn across.
  const [viewArea, setViewArea] = useState({ width: 1600, height: 1000 });
  // The camera is remembered with the view's size as last measured: reading the size here, right after a render that
  // changed styles, would make the browser restyle and lay out the whole table at once, on every step of a pan or zoom.
  useEffect(() => {
    const view = viewSize.current;
    if (cameraReady && shownProject.current === projectId && view?.width && view.height) cameras.set(projectId, { zoom, pan, camera, view });
  }, [cameraReady, projectId, zoom, pan, camera]);
  const followView = useCallback((now: boolean) => {
    const element = viewport.current;
    if (!element) return;
    const next = { width: element.clientWidth, height: element.clientHeight };
    if (next.width && next.height) setViewArea(value => value.width === next.width && value.height === next.height ? value : next);
    if (!fitted.current) { begin(); viewSize.current = next; return; }
    const previous = viewSize.current;
    viewSize.current = next;
    if (!previous || (previous.width === next.width && previous.height === next.height)) return;
    const shift = () => setPan(value => ({ x: value.x + (next.width - previous.width) / 2, y: value.y + (next.height - previous.height) / 2 }));
    if (now) flushSync(shift); else shift();
  }, [begin]);
  // Grids are drawn across the area around the view; it is a new object only when that area moves (see gridArea).
  const { x: areaX, y: areaY, width: areaWidth, height: areaHeight } = gridArea(viewArea, pan, zoom, camera);
  const shownGridArea = useMemo(() => ({ x: areaX, y: areaY, width: areaWidth, height: areaHeight }), [areaX, areaY, areaWidth, areaHeight]);
  // Pieces draw their faces in the view and a quarter of a view around it (see useFarFace), told without rendering them
  // when that area moves: only once the view leaves it, and to fit the view again when the camera settles. So panning and
  // zooming re-pick the pieces now and then, not on every frame.
  const { left: viewLeft, top: viewTop, right: viewRight, bottom: viewBottom } = viewOnTable(viewArea, pan, zoom, camera);
  const [drawnArea] = useState(() => createLive(drawnAround({ left: viewLeft, top: viewTop, right: viewRight, bottom: viewBottom })));
  useLayoutEffect(() => {
    const area = drawnArea.get();
    if (viewLeft < area.left || viewTop < area.top || viewRight > area.right || viewBottom > area.bottom)
      drawnArea.set(drawnAround({ left: viewLeft, top: viewTop, right: viewRight, bottom: viewBottom }));
  }, [drawnArea, viewLeft, viewTop, viewRight, viewBottom]);
  const fitDrawnArea = () => drawnArea.set(drawnAround(viewOnTable(viewArea, pan, zoom, camera)));
  useEffect(() => {
    begin();
    viewSize.current = viewport.current ? { width: viewport.current.clientWidth, height: viewport.current.clientHeight } : undefined;
    // Window resizes: a resize observer runs before paint, and flushSync renders the shift right there.
    const observer = new ResizeObserver(() => followView(true));
    if (viewport.current) observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [begin, followView]);
  // Panels opening, closing or resizing change the view in the same commit, so shift the camera in that commit too.
  const panelLayout = `${libraryVisible}|${inspectorVisible}|${layersVisible}|${handVisible}|${JSON.stringify(panels.sizes)}`;
  useLayoutEffect(() => followView(false), [panelLayout, followView]);
  /**
   * Zooms the camera about the cursor (the wheel, in and out alike) or the view's centre (the buttons and presets): that
   * point of the table stays where it is on screen. Pieces or a seat being dragged stay under the pointer.
   */
  const changeZoom = (next: number, cursor?: { x: number; y: number }) => {
    ownCamera();
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next));
    const rect = viewport.current?.getBoundingClientRect();
    if (rect) {
      const g = gesture.current;
      const dragging = g && !g.pan && pointer.current;
      const anchor = cursor ? { x: cssPx(cursor.x - rect.left), y: cssPx(cursor.y - rect.top) } : { x: cssPx(rect.width) / 2, y: cssPx(rect.height) / 2 };
      const nextPan = { x: anchor.x - (anchor.x - pan.x) * z / zoom, y: anchor.y - (anchor.y - pan.y) * z / zoom };
      setPan(nextPan);
      if (g && dragging && g.startWorld) {
        const point = worldPoint(dragging.x, dragging.y, z, nextPan);
        const delta = { x: point.x - g.startWorld.x, y: point.y - g.startWorld.y };
        previewDrag(Object.fromEntries(Object.entries(g.positions).map(([id, pos]) => [id, { x: pos.x + delta.x, y: pos.y + delta.y }])));
      }
      if (seatGesture.current && pointer.current) previewSeat(pointer.current.x, pointer.current.y, z, nextPan);
    }
    setZoom(z);
  };
  /** Centers the camera on the selected table pieces (whole stacks included) and zooms so they fill most of the view. */
  const focusSelection = () => focusOn(selected);
  /** Centres and zooms the camera on these pieces (with their whole stacks). */
  const focusOn = (ids: string[]) => {
    ownCamera();
    const rect = viewport.current?.getBoundingClientRect();
    const stacks = new Set(p.instances.filter(i => ids.includes(i.id) && i.stack).map(i => i.stack));
    const targets = p.instances.filter(i => !i.holder && (ids.includes(i.id) || (i.stack && stacks.has(i.stack))));
    if (!rect || !targets.length) return false;
    const angle = camera * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
    const xs: number[] = [], ys: number[] = [];
    for (const item of targets) {
      const comp = p.components.find(c => c.id === item.componentId);
      if (!comp) continue;
      // By what the pieces draw, which reaches past their boxes when their components don't clip their content.
      for (const { x, y } of pieceCorners(item, comp, componentExtent(comp, p.components, visibleBack(item)))) { xs.push(x * cos - y * sin); ys.push(x * sin + y * cos); }
    }
    if (!xs.length) return false;
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const width = cssPx(rect.width), height = cssPx(rect.height);
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, width * .6 / Math.max(1, maxX - minX), height * .6 / Math.max(1, maxY - minY)));
    setZoom(z); setPan({ x: width / 2 - (minX + maxX) / 2 * z, y: height / 2 - (minY + maxY) / 2 * z });
    return true;
  };
  const worldPoint = (x: number, y: number, scale = zoom, translation = pan) => {
    const rect = viewport.current!.getBoundingClientRect();
    const dx = cssPx(x - rect.left) - translation.x, dy = cssPx(y - rect.top) - translation.y;
    const angle = -camera * Math.PI / 180;
    return { x: (dx * Math.cos(angle) - dy * Math.sin(angle)) / scale, y: (dx * Math.sin(angle) + dy * Math.cos(angle)) / scale };
  };
  const dragDelta = (g: NonNullable<typeof gesture.current>, x: number, y: number) => {
    const point = worldPoint(x, y);
    return g.startWorld ? { x: point.x - g.startWorld.x, y: point.y - g.startWorld.y } : { x: 0, y: 0 };
  };
  /** Seat drags anchor to the world point under the pointer, so zooming or rotating mid-drag cannot offset the seat. */
  const previewSeat = (x: number, y: number, scale = zoom, translation = pan) => {
    const g = seatGesture.current;
    if (!g) return;
    const point = worldPoint(x, y, scale, translation);
    setSeatPosition({ id: g.id, x: g.startX + point.x - g.startWorld.x, y: g.startY + point.y - g.startWorld.y, rotation: g.rotation });
  };
  const rotateDraggedSeat = (degrees: number) => {
    const g = seatGesture.current;
    if (!g) return false;
    g.rotation = ((g.rotation + degrees) % 360 + 360) % 360;
    seatMoved.current = true;
    const at = pointer.current ?? { x: g.x, y: g.y };
    previewSeat(at.x, at.y);
    return true;
  };
  // Players edit their own seat (offline, the active one) and, online, empty seats (viewers can't, though the host can).
  // Any other seat, someone else's or another hotseat seat, can be changed only in game master mode, marked as an override.
  const online = owner !== 'local';
  // Live cursors: this screen's pointer and camera go to the others (throttled), and theirs come back. Following a
  // player's camera shows what they see until they leave or this screen moves its own camera.
  const [remoteCursors, setRemoteCursors] = useState<RemoteCursor[]>([]);
  const [following, setFollowing] = useState<string>();
  const cursorPointer = useRef<{ x: number; y: number }>(undefined);
  const sender = useMemo(() => cursors ? cursorSender(cursors.send) : undefined, [cursors]);
  // The table going away (Home, while the room carries on) takes this pointer off it for the others.
  useEffect(() => () => sender?.hide(), [sender]);
  useEffect(() => {
    if (!cursors) { setRemoteCursors([]); return; }
    return cursors.watch(setRemoteCursors);
  }, [cursors]);
  const sendCursor = (visible = !!cursorPointer.current) => {
    // The view's last measured size, as for remembering the camera: measuring now would lay out the table mid-zoom.
    const view = viewSize.current;
    if (!sender || !view?.width) return;
    const centre = viewCentre({ pan, zoom, camera }, view);
    const at = cursorPointer.current ? worldPoint(cursorPointer.current.x, cursorPointer.current.y) : centre;
    sender.update({ x: at.x, y: at.y, visible: visible && !!cursorPointer.current, cameraX: centre.x, cameraY: centre.y, zoom, rotation: camera });
  };
  const cursorEvents = useRef({ sendCursor });
  cursorEvents.current.sendCursor = sendCursor;
  useEffect(() => { cursorEvents.current.sendCursor(); }, [sender, zoom, pan, camera, viewArea]);
  useEffect(() => {
    const element = viewport.current;
    if (!element || !sender) return;
    const move = (event: PointerEvent) => { cursorPointer.current = { x: event.clientX, y: event.clientY }; cursorEvents.current.sendCursor(true); };
    const leave = () => { cursorPointer.current = undefined; cursorEvents.current.sendCursor(false); };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerleave', leave);
    return () => { element.removeEventListener('pointermove', move); element.removeEventListener('pointerleave', leave); };
  }, [sender]);
  const followedPlayer = p.players.find(player => player.id === following);
  const followedCamera = seatCamera(followedPlayer, remoteCursors);
  useEffect(() => {
    if (!following) return;
    // They left the room (or their seat): stop, and say so.
    if (!followedPlayer || !followedCamera) {
      setFollowing(undefined);
      notify(`${followedPlayer?.name ?? 'That player'} left, so you're no longer following their camera.`);
      return;
    }
    const element = viewport.current;
    if (!element?.clientWidth) return;
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, followedCamera.zoom));
    setZoom(z); setCamera(followedCamera.rotation);
    setPan(panFor({ x: followedCamera.cameraX, y: followedCamera.cameraY }, z, followedCamera.rotation, { width: element.clientWidth, height: element.clientHeight }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following, !!followedPlayer, followedCamera?.cameraX, followedCamera?.cameraY, followedCamera?.zoom, followedCamera?.rotation, viewArea]);
  /** Moving the camera yourself stops following another player's. */
  const ownCamera = () => { if (following) setFollowing(undefined); };
  const ownSeat = (player: Player) => online ? player.owner === owner : player.id === actor;
  const gameMasterOverride = (player: Player) => gameMaster && !ownSeat(player) && !(online && !player.owner);
  const canEditSeat = (player: Player) => ownSeat(player) || (online && !player.owner && (!viewer || host)) || gameMasterOverride(player);
  const seatStatus = (player: Player) => !online ? actor === player.id ? 'Active seat' : 'Switch to this seat'
    : player.owner === owner ? 'Your seat' : player.owner ? 'Taken by another player' : 'Empty seat · Click to take it';
  const seatOverride = (player: Player) => gameMasterOverride(player);
  const rotateSeat = (player: Player, degrees: number) => {
    if (canEditSeat(player) && player.tableHandUnlocked) void dispatch({ type: 'player', player: { ...player, rotation: ((player.rotation + degrees) % 360 + 360) % 360 } });
  };
  const rotateCamera = (degrees: number) => {
    ownCamera();
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    const center = worldPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const angle = (camera + degrees) * Math.PI / 180;
    setPan({ x: cssPx(rect.width) / 2 - zoom * (center.x * Math.cos(angle) - center.y * Math.sin(angle)),
      y: cssPx(rect.height) / 2 - zoom * (center.x * Math.sin(angle) + center.y * Math.cos(angle)) });
    setCamera(camera + degrees);
  };
  // Hit-testing a large table is costly; drop hints query seats and pieces at the same point within one event.
  const hits = useRef<{ x: number; y: number; elements: Element[] }>(undefined);
  const elementsAt = (x: number, y: number) => {
    if (hits.current?.x === x && hits.current.y === y) return hits.current.elements;
    const elements = document.elementsFromPoint(x, y);
    hits.current = { x, y, elements };
    queueMicrotask(() => { hits.current = undefined; });
    return elements;
  };
  const slotAt = (x: number, y: number) => {
    const id = elementsAt(x, y).map(element => element.closest<HTMLElement>('[data-stack-slot]')?.dataset.stackSlot).find(Boolean);
    return emptySlots.find(record => record.id === id);
  };
  const fitsSlot = (record: PersistentStack, moving: Instance[]) => moving.length > 0 && moving.every(i => !i.locked) &&
    fitsPersistentStack(record, moving.map(i => pieceComp(i)!));
  const targetAt = (x: number, y: number, excluded: string[]) => {
    const elements = elementsAt(x, y);
    // Nor what holds the pieces dropped, or what they hold: a part dropped on its own combined piece just moves.
    const related = new Set(excluded);
    for (const id of excluded) {
      const item = family.byId.get(id);
      if (item) for (const other of [...ancestorsOf(family, item), ...descendantsOf(family, id)]) related.add(other.id);
    }
    for (const element of elements) {
      const id = element.closest<HTMLElement>('[data-piece-id]')?.dataset.pieceId;
      const target = p.instances.find(i => i.id === id);
      if (target && !related.has(target.id) && !target.locked) return target;
    }
    return undefined;
  };
  const seatAt = (x: number, y: number) => {
    const direct = elementsAt(x, y)
      .map(element => element.closest<HTMLElement>('[data-seat-id]')?.dataset.seatId)
      .find(id => !!id);
    if (direct) return direct;
    const bounds = viewport.current?.getBoundingClientRect();
    if (!bounds || x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return undefined;
    let nearest: { id: string; distance: number } | undefined;
    // Seats are the table world's own children: no need to search the thousands of nodes the pieces hold.
    for (const seat of [...world.current?.children ?? []] as HTMLElement[]) {
      if (!seat.dataset.seatId) continue;
      for (const element of [seat, ...seat.querySelectorAll<HTMLElement>('.other-hand,[data-mini-id]')]) {
        const rect = element.getBoundingClientRect();
        const dx = Math.max(rect.left - x, 0, x - rect.right);
        const dy = Math.max(rect.top - y, 0, y - rect.bottom);
        const distance = Math.hypot(dx, dy);
        if (dx <= 28 && dy <= 28 && (!nearest || distance < nearest.distance)) nearest = { id: seat.dataset.seatId!, distance };
      }
    }
    return nearest?.id;
  };
  const tableHandInsertion = (x: number, y: number, moving: Instance[], alt = false) => {
    if (alt || !p.settings.hands || !moving.length) return undefined;
    const playerId = seatAt(x, y), player = p.players.find(player => player.id === playerId);
    if (!player) return undefined;
    // Over a hand the pieces can't go into: show the hand as blocked, with the reason.
    const noHand = moving.map(pieceComp).find(c => !c?.hand);
    const from = moving.find(i => i.holder && i.holder !== actor && !handPermissions(p, i.holder).take);
    const blocked = moving.some(i => i.locked) ? 'Locked pieces stay on the table.'
      : noHand ? `${noHand.name} can't be held in a hand (see its Behavior settings).`
      : player.id !== actor && !handPermissions(p, player.id).insert && moving.some(i => i.holder !== player.id) ? `${player.name} doesn't let others put pieces into their hand.`
      : from ? `Taking from ${p.players.find(seat => seat.id === from.holder)?.name ?? 'that'}'s hand is turned off.` : undefined;
    if (blocked) return { playerId: player.id, index: -1, ids: [] as string[], x, y, blocked };
    const ids = moving.map(i => i.id);
    const cards = [...(viewport.current?.querySelectorAll<HTMLElement>(`[data-seat-id="${CSS.escape(player.id)}"] [data-mini-id]`) ?? [])].filter(el => !ids.includes(el.dataset.miniId!));
    const angle = (camera + player.rotation) * Math.PI / 180;
    const index = cards.findIndex(el => {
      const rect = el.getBoundingClientRect();
      return (x - rect.left - rect.width / 2) * Math.cos(angle) + (y - rect.top - rect.height / 2) * Math.sin(angle) < 0;
    });
    return { playerId: player.id, index: index < 0 ? cards.length : index, ids, x, y };
  };
  const insertIntoTableHand = (x: number, y: number, moving: Instance[], alt: boolean) => {
    const drop = tableHandInsertion(x, y, moving, alt);
    if (!drop || drop.blocked) return false;
    markDroppedIntoHand(drop.ids);
    void dispatch({ type: 'transferToHand', ids: drop.ids, playerId: drop.playerId, index: drop.index });
    return true;
  };
  const compatible = (target: Instance, moving: Instance[]) =>
    [...stackMembers(p, target), ...moving].every(i => !i.locked) && !stackJoinError(p, target, moving);
  const showDropHint = (x: number, y: number, moving: Instance[], alt: boolean) => {
    const hand = tableHandInsertion(x, y, moving, alt);
    setHandDrop(hand);
    const target = targetAt(x, y, moving.map(i => i.id));
    setAltDown(alt);
    // A hand the pieces can't go into doesn't get in the way: they can still stack onto what's under it.
    const slot = !target && (!hand || hand.blocked) ? slotAt(x, y) : undefined;
    const id = (!hand || hand.blocked) && target && moving.length && compatible(target, moving) ? target.id
      : slot && fitsSlot(slot, moving) ? `slot:${slot.id}` : undefined;
    dragPointer.set({ x, y });
    setDropHint(previous => previous?.id === id ? previous : id === undefined ? undefined : { id });
  };
  /**
   * Drops what a drag carries (`moving`: table pieces and your hand's cards, from the table or a hand) where the pointer
   * let go, in one step: into a table hand or your hand tray (at the place it points to, or for table pieces alone, at
   * its end), into a persistent stack, onto a stack, or onto the table, where hand cards land at the pointer and table
   * pieces move by `delta`, the pointer's movement over the table. With Alt (`alt`), hands and stacks are passed over.
   */
  const dropCarried = (moving: Instance[], x: number, y: number, alt: boolean, delta: { x: number; y: number }) => {
    const cards = moving.filter(i => i.holder), pieces = moving.filter(i => !i.holder), ids = moving.map(i => i.id);
    if (!moving.length || insertIntoTableHand(x, y, moving, alt)) return;
    const inside = (r?: DOMRect) => !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    if (inside(document.querySelector('.hand-tray')?.getBoundingClientRect())) {
      if (!cards.length) { markDroppedIntoHand(ids); void dispatch({ type: 'drawSelection', ids, playerId: actor }); return; }
      const rest = held.filter(i => !ids.includes(i.id)).map(i => i.id), index = handInsertion(x, y, ids) ?? rest.length;
      if (!pieces.length) { rest.splice(index, 0, ...ids); void dispatch({ type: 'reorderHand', ids: rest, playerId: actor }); return; }
      markDroppedIntoHand(pieces.map(i => i.id));
      void dispatch({ type: 'transferToHand', ids, playerId: actor, index });
      return;
    }
    // Hand cards land only on the table; table pieces dropped elsewhere still move, as they always have.
    const rect = viewport.current?.getBoundingClientRect();
    if (cards.length && !inside(rect)) return;
    const slot = !alt ? slotAt(x, y) : undefined;
    if (slot && fitsSlot(slot, moving)) {
      // Like table drags onto a stack, playing cards into one selects the whole stack.
      void dispatch({ type: 'dropIntoStack', ids, stackId: slot.id }).then(ok => { if (ok && cards.length) setSelected([...p.instances.filter(i => i.stack === slot.id).map(i => i.id), ...ids]); });
      return;
    }
    const target = targetAt(x, y, ids);
    if (!alt && target && compatible(target, moving)) {
      const stackId = uid('stack');
      void dispatch(pieces.length ? { type: 'dropStack', ids, targetId: target.id, stackId } : { type: 'dropManyFromHand', ids, targetId: target.id, stackId })
        .then(ok => { if (ok) setSelected([...stackMembers(p, target).map(i => i.id), ...ids]); });
      return;
    }
    // One atomic command, including all stack members; each piece snaps from its own final position (the shared engine
    // snaps each moved stack or piece to the first grid that takes it).
    if (!cards.length) { void dispatch({ type: 'transform', ids, dx: delta.x, dy: delta.y, snap: true }); return; }
    const point = worldPoint(x, y);
    void dispatch({ type: 'releaseMany', ids, x: point.x, y: point.y, snap: true, ...pieces.length ? { dx: delta.x, dy: delta.y } : {} });
  };
  const handInsertion = (x: number, y: number, dragged: string[]) => {
    const scroller = handScroller.current;
    if (!scroller) return undefined;
    const rect = scroller.getBoundingClientRect();
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return undefined;
    if (x < rect.left + 28) scroller.scrollLeft -= 18;
    if (x > rect.right - 28) scroller.scrollLeft += 18;
    const cards = [...scroller.querySelectorAll<HTMLElement>('[data-hand-id]')].filter(el => !dragged.includes(el.dataset.handId ?? ''));
    const index = cards.findIndex(el => { const r = el.getBoundingClientRect(); return x < r.left + r.width / 2; });
    return index < 0 ? cards.length : index;
  };
  const clone = (ids = selected, destination?: { x: number; y: number }) => {
    if (!ids.length) return;
    const originals = p.instances.filter(i => ids.includes(i.id) || (i.stack && p.instances.some(other => ids.includes(other.id) && other.stack === i.stack)));
    if (originals.some(i => i.holder && i.holder !== actor)) { notify("You can't clone another player's hand.", true); return; }
    if (!originals.length) return;
    const stacks = new Map<string, string>();
    const copies = originals.map(i => {
      if (i.stack && !stacks.has(i.stack)) stacks.set(i.stack, uid('stack'));
      return { sourceId: i.id, id: uid('piece'), stack: i.stack ? stacks.get(i.stack)! : null };
    });
    const dx = destination ? destination.x - originals[0].x : 45, dy = destination ? destination.y - originals[0].y : 45;
    void dispatch({ type: 'duplicate', copies, dx, dy }).then(ok => { if (ok) setSelected(copies.map(i => i.id)); });
  };
  const flip = () => { if (piece) dispatch({ type: 'transform', ids: actingIds(selected), flip: true }); };
  const canWrap = selected.some(id => p.instances.some(i => i.id === id && !i.holder));
  /** Wraps the selected table pieces in a new empty piece (selected then), or adds one holding nothing in the middle of the view. */
  const wrapSelected = () => {
    const view = viewSize.current;
    const command = createEmptyCommand(p, selected, canWrap || !view?.width ? undefined : viewCentre({ pan, zoom, camera }, view));
    if (!command) { notify('Select pieces on the table to wrap them in an empty piece.', true); return; }
    void dispatch(command).then(ok => { if (ok) setSelected([command.id]); });
  };
  // The selected pieces that hold others, or are empty pieces.
  const unwrapIds = selected.filter(id => { const item = family.byId.get(id); return !!item && !item.holder && (!!item.empty || family.children.has(id)); });
  // Taking pieces out moves them in the hierarchy, which their own order lock or their holder's keeps.
  const unwrapHeld = unwrapIds.some(id => family.byId.get(id)?.orderLocked || family.children.get(id)?.some(child => child.orderLocked))
    && 'Its place in the order is locked. Unlock its order first.';
  const unwrapSelected = () => {
    if (!unwrapIds.length) { notify('Select an empty piece, or a piece holding others, to take out what it holds.', true); return; }
    if (unwrapHeld) { notify(unwrapHeld, true); return; }
    // What they held is selected then, with the selected pieces that stay.
    const kept = selected.filter(id => !unwrapIds.includes(id) || !family.byId.get(id)?.empty);
    const freed = unwrapIds.flatMap(id => (family.children.get(id) ?? []).map(child => child.id));
    void dispatch({ type: 'unwrap', ids: unwrapIds }).then(ok => { if (ok) setSelected([...new Set([...kept, ...freed])]); });
  };
  const turnPages = (delta: number) => {
    const ids = selectedPieces.filter(i => { const c = pieceComp(i); return !!c && hasPages(c); }).map(i => i.id);
    if (ids.length) void dispatch({ type: 'cycleVariant', ids, delta });
  };
  // Rotation goes in steps of each piece's component rotation step (90° by default).
  const rotate = (turns: number) => { if (piece) dispatch({ type: 'transform', ids: actingIds(selected), turns }); };
  const stepOf = (item: Instance) => pieceComp(item)?.rotationStep ?? 90;
  // Q/E turn a book's pages, so with a book selected, Shift+Q/E rotate.
  const bookSelected = selectedPieces.some(i => p.components.find(c => c.id === i.componentId)?.kind === 'book');
  const selectionStep = (() => { const steps = new Set(selectedPieces.map(stepOf)); return steps.size === 1 ? [...steps][0] : undefined; })();
  const shuffleOrRoll = (ids: string[]) => {
    const chosen = p.instances.filter(i => ids.includes(i.id) && !i.holder);
    const dice = chosen.filter(i => p.components.find(c => c.id === i.componentId)?.kind === 'dice');
    if (dice.length) void dispatch({ type: 'roll', ids: dice.map(i => i.id), seed: crypto.getRandomValues(new Uint32Array(1))[0] });
    const seen = new Set<string>();
    for (const item of chosen) {
      const key = item.stack ?? item.id;
      if (seen.has(key) || !stackMembers(p, item).every(i => pieceComp(i)?.shufflable)) continue;
      seen.add(key);
      if (!dice.includes(item)) void dispatch({ type: 'shuffle', id: item.id, seed: crypto.getRandomValues(new Uint32Array(1))[0] });
    }
  };
  const shuffleHand = () => {
    const ids = held.map(i => i.id);
    for (let n = ids.length - 1; n > 0; n--) {
      const j = crypto.getRandomValues(new Uint32Array(1))[0] % (n + 1);
      [ids[n], ids[j]] = [ids[j], ids[n]];
    }
    void dispatch({ type: 'reorderHand', ids, playerId: actor });
  };
  /** Hand actions for the active seat's toolbar, or for a seat selected in the inspector. Every toggle is that seat's own setting:
   * its active player may change it, and a game master may override it (marked as an override). */
  const handActions = (seat?: Player) => {
    const target = seat ?? currentPlayer;
    const own = !seat || seat.id === actor;
    const override = !own && !!seat && !!seatOverride(seat);
    const hand = !seat ? 'my hand' : `${seat.name}'s hand`;
    const tableHand = !seat ? 'my table hand' : `${seat.name}'s table hand`;
    const inactive = own ? undefined : `Switch to ${seat!.name}'s seat to manage this hand`;
    const label = (text: string) => ({ 'aria-label': text, title: inactive ? `${text} (${inactive})` : text });
    const setting = (text: string) => override
      ? { 'aria-label': text, title: `${text} (game master override: this is ${seat!.name}'s setting)`, className: 'icon-button gm-override' }
      : { ...label(text), className: 'icon-button' };
    const seatPermissions = seat ? handPermissions(p, seat.id) : permissions;
    const seatHeld = seat ? p.instances.filter(i => i.holder === seat.id).length : held.length;
    const faceUp = target?.handFaceUp ?? true, hidden = !!target?.tableHandHidden, unlocked = !!target?.tableHandUnlocked;
    const set = (patch: Extract<Command, { type: 'handSettings' }>['patch']) => dispatch({ type: 'handSettings', playerId: target?.id ?? actor, patch });
    const manage = own || override;
    return <>
      <button {...setting(`Turn cards face up when entering ${hand}`)} aria-pressed={faceUp} disabled={!manage} onClick={() => set({ handFaceUp: !faceUp })}><FlipHorizontal2 size={16} /></button>
      <button {...setting(`${hidden ? 'Show' : 'Hide'} ${tableHand}`)} aria-pressed={hidden} disabled={!manage} onClick={() => set({ tableHandHidden: !hidden })}>{hidden ? <EyeOff size={16} /> : <Eye size={16} />}</button>
      <button className="icon-button" {...label(seat ? `Shuffle ${hand}` : 'Shuffle hand')} disabled={!own || seatHeld < 2} onClick={shuffleHand}><Shuffle size={16} /></button>
      <button className="icon-button" {...label(seat ? `Reverse ${hand}` : 'Reverse hand')} disabled={!own || seatHeld < 2} onClick={() => dispatch({ type: 'reorderHand', ids: held.map(i => i.id).reverse(), playerId: actor })}><ArrowRightLeft size={16} /></button>
      <button {...setting(`Allow others to insert into ${hand}`)} aria-pressed={seatPermissions.insert} disabled={!manage} onClick={() => set({ allowHandInsert: !seatPermissions.insert })}><ArrowDownToLine size={16} /></button>
      <button {...setting(`Allow others to take from ${hand}`)} aria-pressed={seatPermissions.take} disabled={!manage} onClick={() => set({ allowHandTake: !seatPermissions.take })}><ArrowUpFromLine size={16} /></button>
      <button {...setting(`${unlocked ? 'Lock' : 'Unlock'} ${tableHand}`)} aria-pressed={unlocked} disabled={!manage} onClick={() => set({ tableHandUnlocked: !unlocked })}>{unlocked ? <UnlockKeyhole size={16} /> : <LockKeyhole size={16} />}</button>
      {seat ? <button className="icon-button" aria-label="Switch to this seat" title={own ? 'This is your active seat' : `Switch to ${seat.name}'s seat`} disabled={own} onClick={() => onSwitch(seat)}><Users size={16} /></button>
        : <button className="icon-button" aria-label="Switch seat" title="Switch seat" onClick={() => { setPanel('players'); onShowInspector(); }}><Users size={16} /></button>}
    </>;
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || fullscreenItem) return;
      // Keys typed in the script and memory windows stay there.
      if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="dialog"]:not(.table-popup),.floating-window') || document.querySelector(BLOCKING_DIALOG)) return;
      if (tool === 'grid') {
        if (e.key === 'Escape') { if (gridPoint || pointGroup) { setGridPoint(undefined); setPointGroup(undefined); } else setTool('select'); }
        if ((e.key === 'Delete' || e.key === 'Backspace') && editedGrid?.shape === 'points' && gridPoint && !viewer) {
          e.preventDefault();
          void dispatch({ type: 'grid', grid: { ...editedGrid, points: (editedGrid.points ?? []).filter(point => point.id !== gridPoint) } });
          setGridPoint(undefined);
        }
        return;
      }
      if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'z') {
        const target = p.instances.find(item => item.id === (hovered ?? selected.at(-1)));
        if (target) { e.preventDefault(); setFullscreen({ id: target.id, pointer: lastPointer.current }); setAltDown(false); }
        return;
      }
      if (e.key === 'Escape') { setSelected([]); setSelectedSeatId(undefined); }
      const hoveredPiece = p.instances.find(i => i.id === hovered && (!i.holder || i.holder === actor));
      // Shortcuts act on the selection when there is one, and on the piece (with its stack) under the pointer otherwise.
      const shortcutIds = piece ? selected : hoveredPiece ? stackMembers(p, hoveredPiece).map(i => i.id) : [];
      const shortcutPiece = piece ?? hoveredPiece;
      const draggedHandPiece = handDrag && p.instances.find(i => i.id === handDrag.id && i.holder === actor);
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'f') { if (focusSelection()) e.preventDefault(); return; }
      // S searches the stack (viewers can look too).
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 's' && shortcutPiece && !shortcutPiece.holder) {
        const members = stackMembers(p, shortcutPiece);
        if (members.length > 1) { e.preventDefault(); setSearch(members.map(i => i.id)); }
        return;
      }
      if (viewer) return;
      if (piecesHovered.current && !e.altKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (e.shiftKey) unwrapSelected(); else wrapSelected();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'f' && (draggedHandPiece || shortcutPiece)) {
        // A flipped stack can replace its top DOM node. Keep the active drag on the stable viewport.
        if (gesture.current && viewport.current && !gesture.current.pan) viewport.current.setPointerCapture(gesture.current.pointer);
        const ids = draggedHandPiece ? selected.includes(draggedHandPiece.id)
          ? held.filter(i => selected.includes(i.id)).map(i => i.id) : [draggedHandPiece.id] : actingIds(shortcutIds);
        dispatch({ type: 'transform', ids, flip: true });
      }
      const seatTarget = !hoveredPiece ? p.players.find(player => player.id === hoveredSeat) ?? (!piece ? selectedSeat : undefined) : undefined;
      if (!e.ctrlKey && !e.metaKey && !e.altKey && ['q', 'e'].includes(e.key.toLowerCase()) && (seatGesture.current || seatTarget)) {
        e.preventDefault();
        const degrees = e.key.toLowerCase() === 'q' ? -90 : 90;
        if (!rotateDraggedSeat(degrees) && seatTarget) rotateSeat(seatTarget, degrees);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && ['q', 'e'].includes(e.key.toLowerCase()) && shortcutPiece) {
        e.preventDefault();
        const delta = e.key.toLowerCase() === 'q' ? -1 : 1;
        // Books turn pages with Q/E and rotate with Shift; dice step to their next face with Shift; other pieces rotate.
        const paged = shortcutIds.filter(id => {
          const kind = table.components.get(p.instances.find(i => i.id === id)?.componentId ?? '')?.kind;
          return e.shiftKey ? kind === 'dice' : kind === 'book';
        });
        if (paged.length) dispatch({ type: 'cycleVariant', ids: paged, delta });
        else dispatch({ type: 'transform', ids: actingIds(shortcutIds), turns: delta });
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'r' && shortcutPiece) { e.preventDefault(); shuffleOrRoll(shortcutIds); }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'g' && selected.length > 1) { e.preventDefault(); dispatch({ type: 'stack', ids: selected, stackId: uid('stack') }); }
      if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && shortcutPiece && !shortcutPiece.holder && currentPlayer) {
        e.preventDefault();
        const count = e.key === '0' ? 10 : Number(e.key);
        dispatch(count === 1 ? { type: 'draw', id: shortcutPiece.id, playerId: actor } : { type: 'drawMany', id: shortcutPiece.id, playerId: actor, count });
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'p' && shortcutPiece) { e.preventDefault(); void dispatch({ type: 'ping', ids: shortcutIds }); }
      // L switches the lock and Shift+L the order lock, H hides: each for everyone.
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'l' && shortcutPiece) {
        e.preventDefault();
        if (e.shiftKey) dispatch({ type: 'move', ids: shortcutIds, patch: { orderLocked: !ownOrderLock(shortcutPiece.id), orderLockPlayers: [] } });
        else dispatch({ type: 'move', ids: shortcutIds, patch: { locked: !ownLock(shortcutPiece.id), lockPlayers: [] } });
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'h' && shortcutPiece) { e.preventDefault(); toggleHidden(shortcutIds); }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); dispatch({ type: 'delete', ids: shortcutIds }); setSelected([]); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); clone(shortcutIds); }
      // Ctrl/Cmd+] and [ step pieces forward or backward past the next piece they overlap; with Shift, to the front or back.
      // The physical bracket keys are matched, since Shift changes the typed character.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'BracketRight' || e.code === 'BracketLeft') && shortcutIds.length) {
        e.preventDefault();
        const up = e.code === 'BracketRight';
        dispatch({ type: 'zOrder', ids: shortcutIds, move: e.shiftKey ? up ? 'front' : 'back' : up ? 'forward' : 'backward' });
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selected.length) {
        e.preventDefault();
        const originals = p.instances.filter(i => selected.includes(i.id) || (i.stack && p.instances.some(other => selected.includes(other.id) && other.stack === i.stack)));
        if (originals.some(i => i.holder && i.holder !== actor)) { notify("You can't copy another player's hand.", true); return; }
        clipboard.current = structuredClone(originals);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && clipboard.current.length && pointer.current && viewport.current) {
        e.preventDefault();
        const point = worldPoint(pointer.current.x, pointer.current.y), originals = clipboard.current;
        const stacks = new Map<string, string>();
        const copies = originals.map(i => {
          if (i.stack && !stacks.has(i.stack)) stacks.set(i.stack, uid('stack'));
          return { ...i, id: uid('piece'), stack: i.stack ? stacks.get(i.stack)! : null, holder: null, locked: false,
            x: i.x + point.x - originals[0].x, y: i.y + point.y - originals[0].y };
        });
        void dispatch({ type: 'paste', instances: copies }).then(ok => { if (ok) setSelected(copies.map(i => i.id)); });
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });
  /**
   * Tells the scripts what a player did that changes nothing by itself (onClick, onPickUp, onHover), when they listen
   * for it: seated players only, and only when a script mentions the event, so tables without such scripts send nothing.
   */
  const interact = (event: 'click' | 'pickUp' | 'hover', ids: string[]) => {
    const handler = event === 'click' ? 'onClick' : event === 'pickUp' ? 'onPickUp' : 'onHover';
    if (viewer || !currentPlayer || !ids.length || !scriptsMention(source.scripts, handler)) return;
    void dispatch({ type: 'interact', event, ids, seed: crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff });
  };
  // onHover: once the pointer has rested on a piece for a moment (again when it comes back after leaving).
  useEffect(() => {
    if (!hovered || gesture.current) return;
    const timer = window.setTimeout(() => { if (!gesture.current) interact('hover', [hovered]); }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hovered]);
  // Hover tooltips (see src/tooltips.ts): once the pointer has rested on a piece (or a card in your hand) whose
  // component has one, its popup shows beside the pointer on this screen, until the pointer leaves the piece, presses,
  // scrolls or a key goes down. Bags (what they hold stays hidden) have none, and pieces showing their back none unless
  // the tooltip shows when flipped (see tooltipWhenFlipped: by default, every kind but cards).
  const memory = useContext(MemoryBindings);
  // `pinned`: shown by a tap (touch screens have no hover), so the finger lifting off the piece leaves it up until the next
  // press, scroll or key.
  const [tooltip, setTooltip] = useState<{ id: string; x: number; y: number; pinned?: boolean }>();
  const tooltipFor = (id: string | undefined) => {
    const item = id ? p.instances.find(i => i.id === id && (!i.holder || i.holder === actor)) : undefined;
    const comp = item && pieceComp(item);
    // A bound tooltip popup may name its popup rather than give its id.
    const chosen = comp?.tooltip?.popup;
    const popup = chosen ? table.components.get(chosen) ?? p.components.find(c => c.kind === 'popup' && c.name.trim().toLowerCase() === chosen.trim().toLowerCase()) : undefined;
    return item && comp?.tooltip && popup?.kind === 'popup' && (!visibleBack(item) || tooltipWhenFlipped(comp.tooltip, comp.kind)) && !bagLook(item.stack)
      ? { item, comp, tooltip: comp.tooltip, popup } : undefined;
  };
  useEffect(() => {
    setTooltip(current => current?.pinned ? current : undefined);
    const shown = tooltipFor(hovered);
    if (!shown || gesture.current) return;
    const timer = window.setTimeout(() => { if (!gesture.current && pointer.current) setTooltip({ id: shown.item.id, ...pointer.current }); }, shown.tooltip.delay ?? TOOLTIP_DELAY);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hovered]);
  useEffect(() => {
    if (!tooltip) return;
    const hide = () => setTooltip(undefined);
    const events = ['pointerdown', 'wheel', 'keydown'] as const;
    events.forEach(event => window.addEventListener(event, hide, true));
    return () => events.forEach(event => window.removeEventListener(event, hide, true));
  }, [tooltip]);
  const shownTooltip = tooltip && !altDown ? tooltipFor(tooltip.id) : undefined;
  /**
   * Calls a piece's script function (its component's action) for everyone. A button pressed with the pointer passes the
   * layer pressed, as (piece, player, layer name, layer path) like a popup's, so one button can have several areas.
   */
  const runAction = (item: Instance, at?: { x: number; y: number }) => {
    const comp = pieceComp(item);
    if (!comp?.action) { notify(`Choose a script function for ${comp?.name ?? 'this piece'} in its Behavior tab.`, true); return; }
    const path = at ? pressedLayer(comp, visibleBack(item), item.id, at) : [];
    void dispatch({ type: 'call', name: comp.action, piece: item.id, args: path.length ? [path.at(-1)!, path] : [], seed: crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff });
  };
  // Typing into an input field: a live field applies each change (one undo step in all, from the value before editing
  // began; see applyPlaygroundCommand), a delayed one only what's submitted; Escape on a live field puts back the
  // piece's own value from before (or drops the one typing gave it).
  const fieldEditing = useMemo<FieldEditing | undefined>(() => editingField && {
    key: editingField.key,
    onLive: (value, from) => {
      const session = fieldSession.current;
      if (!session) return;
      session.changed = true;
      void dispatch({ type: 'input', id: session.piece, field: session.key, value, from, open: true });
    },
    onSubmit: (value, from, initial) => {
      const session = fieldSession.current;
      fieldSession.current = undefined; setEditingField(undefined);
      if (session && (session.changed || value !== initial)) void dispatch({ type: 'input', id: session.piece, field: session.key, value, from, submit: true });
    },
    onCancel: (initial, from) => {
      const session = fieldSession.current;
      fieldSession.current = undefined; setEditingField(undefined);
      if (!session?.changed) return;
      void dispatch(session.own ? { type: 'input', id: session.piece, field: session.key, value: session.own.text, ...(session.own.from !== undefined ? { from: session.own.from } : {}) }
        : { type: 'input', id: session.piece, field: session.key, value: initial, from, clear: true });
    },
  }, [editingField, dispatch]);
  // A field whose piece is gone (or went into a hand), or a seat that can't type, stops being edited.
  useEffect(() => {
    if (!editingField) return;
    const item = p.instances.find(i => i.id === editingField.piece);
    if (!item || item.holder || viewer) { fieldSession.current = undefined; setEditingField(undefined); }
  }, [editingField, p.instances, viewer]);
  /** Presses a button nested in a piece's component: its own script function, with the layer pressed in it. */
  const runNestedAction = (item: Instance, key: string, at: { x: number; y: number }) => {
    const host = pieceComp(item), button = host && nestedAt(host, p.components, key, visibleBack(item));
    if (!button?.action) { notify(`Choose a script function for ${button?.name ?? 'this button'} in its Behavior tab.`, true); return; }
    const element = document.querySelector<HTMLElement>(`.table-piece[data-piece-id="${CSS.escape(item.id)}"] [data-control-key="${CSS.escape(key)}"]`);
    const path = element ? pressedLayerIn(element, button.front, at) : [];
    void dispatch({ type: 'call', name: button.action, piece: item.id, args: path.length ? [path.at(-1)!, path] : [], seed: crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff });
  };
  /** Starts typing into an input field: the piece's own (key '') or one nested in it. */
  const startEditing = (item: Instance, key: string) => {
    const host = table.components.get(item.componentId);
    if (viewer || item.holder || !host || !fieldAt(host, p.components, key, visibleBack(item))) return;
    fieldSession.current = { piece: item.id, key, own: item.inputs?.[key], changed: false };
    setEditingField({ piece: item.id, key });
  };
  const startPiece = (e: React.PointerEvent, item: Instance) => {
    if (e.button === 2) { openPieceMenu(e, item); return; }
    if (tool === 'pan' || tool === 'grid' || e.button === 1) return;
    if (e.button !== 0) return;
    // Select several (touch screens have no Ctrl or Cmd key) makes a press add or take away, as Ctrl/Cmd-click does.
    const command = e.ctrlKey || e.metaKey || multiSelect;
    const kind = pieceComp(item)?.kind, plain = !command && !e.shiftKey && !item.holder;
    // A finger or pen held still on the piece opens its actions, as a right click does.
    const menuOnHold = () => { longPress.current?.(); longPress.current = watchLongPress(e, at => touchActions.current.holdPiece(item.id, at)); };
    // A button or input field nested in the piece's component acts on its own: pressing it (released on it) presses that
    // button or types into that field, and never drags or selects the piece around it.
    const nested = (e.target as Element).closest?.<HTMLElement>('[data-control]');
    if (plain && !viewer && nested && e.currentTarget.contains(nested)) {
      e.stopPropagation();
      clickCandidate.current = null;
      e.currentTarget.setPointerCapture(e.pointerId);
      gesture.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, positions: {}, press: item.id,
        control: { kind: nested.dataset.control === 'input' ? 'input' : 'button', key: nested.dataset.controlKey ?? '' } };
      menuOnHold();
      return;
    }
    // Pressing a piece over a selected one drags the selection (as long as the press doesn't change it, and isn't on a
    // button or an input field); released without moving, it picks the piece pressed (see endGesture).
    const beneath = plain && !viewer && kind !== 'button' && kind !== 'input' && selected.length > 0 && !selected.includes(item.id) ? selectedUnder(e.clientX, e.clientY) : undefined;
    if (beneath) {
      startPiece(e, beneath);
      if (gesture.current?.pointer === e.pointerId) {
        gesture.current.select = item.id;
        clickCandidate.current = { id: item.id, pointer: e.pointerId, x: e.clientX, y: e.clientY };
        return;
      }
    }
    // A plain click (released without moving) is the scripts' onClick; button and input field pieces act themselves instead.
    clickCandidate.current = plain && kind !== 'button' && kind !== 'input' ? { id: item.id, pointer: e.pointerId, x: e.clientX, y: e.clientY } : null;
    // A plain click on a button piece presses it (when released without moving), and on an input field types into it.
    // Locked ones only press; unlocked ones can still be dragged, and Ctrl/Cmd or Shift-click selects them (locked ones
    // only as below).
    const press = !viewer && plain && (kind === 'button' || kind === 'input') ? item.id : undefined;
    const control = press && kind === 'input' ? { kind: 'input' as const, key: '' } : undefined;
    if (press && kind === 'button') setPressed(press);
    if (press && item.locked) {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      gesture.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, positions: {}, press, ...(control ? { control } : {}) };
      menuOnHold();
      return;
    }
    // Locked pieces ignore clicks so a box selection can start over them. Only game master mode selects them, and
    // only with Ctrl/Cmd-click; otherwise the Pieces panel does.
    if (item.locked && !(gameMaster && command)) return;
    e.stopPropagation();
    menuOnHold();
    // On a stack, Shift swaps between taking its top piece and moving the whole stack (see the stackDragTakesTop setting).
    const takeTop = !viewer && !!item.stack && !command && e.shiftKey !== stackDragTakesTop;
    const extracting = takeTop && e.shiftKey;
    const group = extracting ? [item.id] : stackMembers(p, item).map(i => i.id);
    const extending = !extracting && (command || (e.shiftKey && !item.stack));
    const ids = press ? [item.id] : extracting ? group : extending ? selected.includes(item.id) ? selected.filter(id => !group.includes(id)) : [...new Set([...selected, ...group])] : selected.includes(item.id) ? selected : group;
    if (!press) setSelected(ids);
    if (viewer || !ids.includes(item.id)) return;
    // Selecting a locked piece (or one in a locked group) leaves it where it is in the table order.
    if (item.locked) return;
    // Pieces inside other selected pieces go with them (see actingIds).
    const acting = new Set(actingIds(ids));
    const positions = Object.fromEntries(p.instances.filter(i => acting.has(i.id) && !i.locked && !i.holder).map(i => [i.id, { x: i.x, y: i.y }]));
    // Your hand's selected cards come along (not when taking a stack's top piece, which goes alone).
    const cards = press || takeTop ? [] : held.filter(i => ids.includes(i.id) && !i.locked).map(i => i.id);
    const active = { pointer: e.pointerId, x: e.clientX, y: e.clientY, startWorld: worldPoint(e.clientX, e.clientY), positions, cards, front: group,
      ...(takeTop && !extracting ? { extract: item.id } : {}), ...(press ? { press } : {}), ...(control ? { control } : {}) };
    gesture.current = active;
    if (extracting) {
      viewport.current?.setPointerCapture(e.pointerId);
      void dispatch({ type: 'extractMove', id: item.id, x: item.x, y: item.y }).then(ok => {
        if (!ok && gesture.current === active) {
          gesture.current = null; setPreview({}); setDropHint(undefined); setHandDrop(undefined);
        }
      });
    } else e.currentTarget.setPointerCapture(e.pointerId);
  };
  /**
   * The topmost selected table piece under a point that can be dragged (a combined piece's part counts as itself when
   * selected on its own, as its combined piece otherwise).
   */
  const selectedUnder = (x: number, y: number) => {
    for (const element of document.elementsFromPoint(x, y)) {
      const keys = [element.closest<HTMLElement>('[data-part-id]')?.dataset.partId, element.closest<HTMLElement>('.table-piece[data-piece-id]')?.dataset.pieceId];
      for (const key of keys) {
        if (!key || !selected.includes(key)) continue;
        const found = family.byId.get(key);
        if (found && !found.holder && !found.locked) return found;
      }
    }
    return undefined;
  };
  /** Z's fullscreen preview as a button, for screens without a keyboard (and pointers without hover). */
  const fullscreenButton = (piece: Instance) => <button title="See it as large as the window allows" onClick={() => { setFullscreen({ id: piece.id }); setAltDown(false); }}>
    <Maximize2 size={17} /><span>Fullscreen preview<kbd>Z</kbd></span></button>;
  /** The Selection tab's buttons for the selection (`piece` is its last piece), also shown by its context menu. */
  const actionButtons = (piece: Instance, c: Component) => <>
    <button onClick={() => rotate(-1)}><RotateCcw size={17} /><span>{selectionStep ? `Rotate −${selectionStep}°` : 'Rotate back'}<kbd>{bookSelected ? 'Shift Q' : 'Q'}</kbd></span></button>
    <button onClick={() => rotate(1)}><RotateCw size={17} /><span>{selectionStep ? `Rotate +${selectionStep}°` : 'Rotate on'}<kbd>{bookSelected ? 'Shift E' : 'E'}</kbd></span></button>
    {c.action && <button title={`Run the script function ${c.action} for everyone`} onClick={() => runAction(piece)}><CirclePlay size={17} /><span>{c.kind === 'button' ? 'Press' : 'Run'} {c.action}</span></button>}
    {selectedPieces.some(i => pieceComp(i)?.flippable) && <button onClick={flip}><FlipHorizontal2 size={17} /><span>Flip<kbd>F</kbd></span></button>}
    {hasPages(c) && <>
      <button {...available(c.kind === 'book' && piece.row <= 0 && 'This is the first page.', () => turnPages(-1))}><ChevronLeft size={17} /><span>{c.kind === 'book' ? 'Previous page' : 'Previous face'}<kbd>{c.kind === 'book' ? 'Q' : 'Shift Q'}</kbd></span></button>
      <button {...available(c.kind === 'book' && piece.row >= c.rows.length - 1 && 'This is the last page.', () => turnPages(1))}><ChevronRight size={17} /><span>{c.kind === 'book' ? 'Next page' : 'Next face'}<kbd>{c.kind === 'book' ? 'E' : 'Shift E'}</kbd></span></button>
    </>}
    {c.kind === 'dice' && <button onClick={() => dispatch({ type: 'roll', ids: [piece.id], seed: crypto.getRandomValues(new Uint32Array(1))[0] })}><Dices size={17} /><span>Roll die<kbd>R</kbd></span></button>}
    {selected.length > 1 && !wholeStack && <button {...available(plan?.error && `Can't stack: ${plan.error}`, () => dispatch({ type: 'stack', ids: selected, stackId: uid('stack') }), plan ? 'The first selected piece goes on the bottom, the last on top' : undefined)}><Layers size={17} /><span>Stack selected pieces<kbd>G</kbd></span></button>}
    {items.length > 1 && <>
      <button onClick={() => setSearch(items.map(i => i.id))}><Search size={17} /><span>Search stack<kbd>S</kbd></span></button>
      <button {...available((() => { const fixed = items.find(i => !pieceComp(i)?.shufflable); return fixed && `${nameOf(fixed)} can't be shuffled (see its Behavior settings).`; })(),
        () => { void dispatch({ type: 'shuffle', id: piece.id, seed: crypto.getRandomValues(new Uint32Array(1))[0] }).then(success => { if (success) notify('A fresh shuffle. A new possibility.'); }); })}><Shuffle size={17} /><span>Shuffle<kbd>R</kbd></span></button>
      <button onClick={() => dispatch({ type: 'unstack', id: piece.id })}><Layers size={17} /><span>Spread stack</span></button>
    </>}
    {canPersist && <button title="Keep this stack on the table even with one piece or none; players can drop pieces into it" onClick={() => dispatch({ type: 'persistStack', ids: selected, stackId: uid('stack') })}><Pin size={17} /><span>Make a persistent stack</span></button>}
    {pieceStack && inPieceStack && !viewer && <button title="Let this stack go when it's down to one piece" onClick={() => dispatch({ type: 'unpersistStack', stackId: pieceStack.id })}><PinOff size={17} /><span>Make an ordinary stack</span></button>}
    {/* Combine what they hold (see src/pieceFamilies.ts), for the selected pieces that hold others or are empty pieces. */}
    {unwrapIds.length > 0 && (() => {
      const combined = unwrapIds.every(id => family.byId.get(id)?.combine);
      return <button onClick={() => dispatch({ type: 'pieceFamily', ids: unwrapIds, combine: !combined })}
        title={combined ? 'Separate: what it holds can be picked on its own again' : 'Combine: what it holds is one piece with it, in hands, stacks and bags too'}>
        <Combine size={17} /><span>{combined ? 'Separate' : 'Combine'}</span></button>;
    })()}
    <button onClick={() => clone()}><Copy size={17} /><span>Clone<kbd>Ctrl D</kbd></span></button>
    <button {...available(onTable, focusSelection)}><Focus size={17} /><span>Focus<kbd>Shift F</kbd></span></button>
    {fullscreenButton(piece)}
    <button title="Highlight these pieces for every player" onClick={() => void dispatch({ type: 'ping', ids: selected })}><Radar size={17} /><span>Ping<kbd>P</kbd></span></button>
    {p.settings.hands && <>
    {wholeStack ? <>
      <button {...available(!currentPlayer ? 'Take a seat to draw.' : !p.settings.hands ? 'Player hands are off (Table settings).' : stackTop?.holder ? 'The top piece is already in a hand.'
        : !(stackTop && pieceComp(stackTop)?.hand) && `${nameOf(stackTop)} can't be held in a hand (see its Behavior settings).`,
        () => { const rest = items.filter(i => i.id !== stackTop?.id).map(i => i.id); void dispatch({ type: 'draw', id: piece.id, playerId: actor }).then(ok => { if (ok) setSelected(rest); }); })}><Hand size={17} /><span>Draw one<kbd>1</kbd></span></button>
      <button {...available(drawReason, () => dispatch({ type: 'drawSelection', ids: selected, playerId: actor }))}><Layers size={17} /><span>Draw all</span></button>
    </> : <button {...available(drawReason, () => dispatch({ type: 'drawSelection', ids: selected, playerId: actor }))}><Hand size={17} /><span>Draw to hand{selected.length === 1 && <kbd>1</kbd>}</span></button>}
    </>}
    <button {...available(onTable && 'Pieces in a hand aren\'t in the table\'s order.' || orderHeld, () => dispatch({ type: 'zOrder', ids: selected, move: 'forward' }), 'Bring forward (Ctrl/Cmd+]; with Shift, to the front)')}><BringToFront size={17} /><span>Bring forward<kbd>Ctrl ]</kbd></span></button>
    <button {...available(onTable && 'Pieces in a hand aren\'t in the table\'s order.' || orderHeld, () => dispatch({ type: 'zOrder', ids: selected, move: 'backward' }), 'Send backward (Ctrl/Cmd+[; with Shift, to the back)')}><SendToBack size={17} /><span>Send backward<kbd>Ctrl [</kbd></span></button>
    <button {...available(masterOnly('lock'), () => dispatch({ type: 'move', ids: selected, patch: { locked: !ownLock(piece.id), lockPlayers: [] } }), ownLock(piece.id) ? 'Unlock for everyone' : 'Lock for everyone (choose seats below)')}>{ownLock(piece.id) ? <UnlockKeyhole size={17} /> : <LockKeyhole size={17} />}<span>{ownLock(piece.id) ? 'Unlock' : 'Lock'}<kbd>L</kbd></span></button>
    <button {...available(masterOnly('orderLock'), () => dispatch({ type: 'move', ids: selected, patch: { orderLocked: !ownOrderLock(piece.id), orderLockPlayers: [] } }),
      ownOrderLock(piece.id) ? 'Unlock order: it can be brought forward, sent back and moved in the Pieces panel again' : 'Lock order: keep it in its place in the Pieces panel and the table order (it can still move on the table)')}><ListOrdered size={17} /><span>{ownOrderLock(piece.id) ? 'Unlock order' : 'Lock order'}<kbd>Shift L</kbd></span></button>
    {(() => {
      const hidden = !!tablePieces[0] && ownHidden(tablePieces[0].id);
      return <button {...available(onTable && 'Pieces in a hand can\'t be hidden.' || masterOnly('hide'), () => toggleHidden(selected),
        hidden ? 'Unhide: show it to everyone again' : 'Hide from everyone (choose seats below); while selected it stays on your table, faded')}>{hidden ? <Eye size={17} /> : <EyeOff size={17} />}<span>{hidden ? 'Unhide' : 'Hide'}<kbd>H</kbd></span></button>;
    })()}
    <button className="danger" onClick={() => { dispatch({ type: 'delete', ids: selected }); setSelected([]); }}><Trash2 size={17} /><span>Delete<kbd>Del</kbd></span></button>
  </>;
  /**
   * Right-clicking a piece (on the table or in your hand) selects it, with its stack, unless it is already selected,
   * and opens the selection's actions at the pointer. It opens on the press, so it never misses a piece that something
   * moved over before the release; the menu key opens it over a focused piece. Locked pieces select as with a click.
   */
  const openPieceMenu = (e: React.MouseEvent, item: Instance) => {
    e.preventDefault(); e.stopPropagation();
    if ((tool !== 'select' && !item.holder) || (e.target as Element).closest('input,textarea,[contenteditable]:not([contenteditable="false"])')) return;
    // The context menu event after a right press: it's open already.
    if (e.type === 'contextmenu' && contextMenu) return;
    const keyboard = e.type === 'contextmenu' && !e.clientX && !e.clientY;
    // A finger's or pen's long press opens it the same way on every browser (see watchLongPress), so the context menu
    // event some browsers add for one is left alone.
    if (e.type === 'contextmenu' && !keyboard && lastPointerType.current !== 'mouse') return;
    const rect = keyboard ? e.currentTarget.getBoundingClientRect() : undefined;
    const at = rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: e.clientX, y: e.clientY };
    menuFor(item, at, e.ctrlKey || e.metaKey);
  };
  /** Opens the actions at `at` (viewport pixels) for the selection, selecting the piece (with its stack) first when it isn't. */
  const menuFor = (item: Instance, at: { x: number; y: number }, command: boolean) => {
    let ids = selected;
    if (!selected.includes(item.id)) {
      if (!item.holder && item.locked && !(gameMaster && command)) { setContextMenu(undefined); return; }
      ids = item.holder ? [item.id] : stackMembers(p, item).map(i => i.id);
      setSelected(ids); setSelectedSeatId(undefined); setSelectedSlot(undefined);
    }
    setContextMenu({ ...at, ids });
  };
  /**
   * Drops whatever the pointers were doing on the table, as if they had never pressed: a pinch takes over from a press
   * that hadn't become a drag yet, and a long press from the press it ends.
   */
  const cancelGestures = () => {
    longPress.current?.(); longPress.current = undefined;
    gesture.current = null; gridGesture.current = null; marqueeGesture.current = null; clickCandidate.current = null; emptyTap.current = null;
    zoomDrag.current = null;
    if (seatGesture.current) { seatGesture.current = null; setSeatPosition(undefined); }
    if (tableHandGesture.current) { tableHandGesture.current = null; setHandDrag(undefined); }
    setGridDraft(undefined); setPressed(undefined); setHandDrop(undefined); setPreview({}); setDropHint(undefined); setCarried([]); setMarquee(undefined);
  };
  // What long presses do when their time comes, read then (not when the press began), so they see the selection the
  // press itself made.
  const touchActions = useRef({ holdPiece: (_id: string, _at: { x: number; y: number }) => {}, holdCard: (_id: string, _at: { x: number; y: number }) => {} });
  touchActions.current = {
    holdPiece: (id, at) => {
      const item = p.instances.find(i => i.id === id);
      if (!item || gesture.current?.moved) return;
      cancelGestures();
      menuFor(item, at, multiSelect);
    },
    // A card in your hand tray: its actions, as a right click on it opens them.
    holdCard: (id, at) => {
      const item = p.instances.find(i => i.id === id);
      if (!item || handGesture.current?.carry) return;
      handGesture.current = null; endCarry();
      menuFor(item, at, multiSelect);
    },
  };
  // The menu belongs to the selection it opened for: it closes when the selection changes.
  const menuFits = !!contextMenu && contextMenu.ids.length === selected.length && contextMenu.ids.every(id => selected.includes(id));
  useEffect(() => { if (contextMenu && !menuFits) setContextMenu(undefined); }, [contextMenu, menuFits]);
  // Table pieces are memoized; they call the latest handlers through this ref, so camera and drag renders skip them.
  const pieceEvents = useRef<PieceEvents>(null!);
  pieceEvents.current = {
    start: startPiece, enter: enterPiece, leave: leavePiece,
    focus: id => { setHovered(id); setPreviewItem(id); }, blur: () => { setHovered(undefined); setPreviewItem(undefined); },
    select: (item, extend, command) => {
      // Enter or Space on a button piece presses it, and on an input field piece types into it.
      if (!extend && !command && !viewer && table.components.get(item.componentId)?.kind === 'button') { runAction(item); return; }
      if (!extend && !command && !viewer && table.components.get(item.componentId)?.kind === 'input') { startEditing(item, ''); return; }
      // Like a click: a locked piece selects only in game master mode, with Ctrl/Cmd.
      if (item.locked && !(gameMaster && command)) return;
      const ids = stackMembers(p, item).map(i => i.id); setSelected(extend || command ? [...new Set([...selected, ...ids])] : ids);
    },
    // A finger's double tap draws through endGesture instead: browsers differ in whether taps make double click events.
    draw: (item, comp) => lastPointerType.current === 'mouse' ? drawPiece(item, comp) : true,
    menu: openPieceMenu,
  };
  /** A double click or double tap on a piece draws it into your hand; false when the piece can't be used. */
  const drawPiece = (item: Instance, comp: Component) => {
    if (item.locked || viewer || !currentPlayer) return false;
    if (p.settings.hands && comp.hand) void dispatch({ type: 'draw', id: item.id, playerId: actor });
    return true;
  };
  /**
   * A finger's (or pen's) tap on a piece: a second tap on it soon after draws it into your hand, as a double click does,
   * and a single tap shows its tooltip, which a mouse shows on hover.
   */
  const tapPiece = (id: string, e: React.PointerEvent) => {
    const tap = { id, time: e.timeStamp, x: e.clientX, y: e.clientY };
    const item = p.instances.find(i => i.id === id), comp = item && pieceComp(item);
    if (isDoubleTap(lastTap.current, tap)) {
      lastTap.current = undefined;
      if (item && comp) drawPiece(item, comp);
      return;
    }
    lastTap.current = tap;
    if (tooltipFor(id)) setTooltip({ id, x: e.clientX, y: e.clientY, pinned: true });
  };
  /** A pointer position (viewport pixels) in the view's own CSS pixels from its top-left corner, as `pan` is kept. */
  const viewPoint = (at: { x: number; y: number }) => {
    const rect = viewport.current!.getBoundingClientRect();
    return { x: cssPx(at.x - rect.left), y: cssPx(at.y - rect.top) };
  };
  /** A finger lifting off the table: a pinch ends with it, and the finger still down pans on from where the pinch left. */
  const liftFinger = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    fingers.current.delete(e.pointerId);
    const pinching = pinch.current;
    if (!pinching) return;
    e.stopPropagation();
    if (!pinching.ids.includes(e.pointerId)) return;
    pinch.current = null;
    // A table the fingers turned settles on the nearest quarter turn, about the point between them.
    let after = pinching.last?.pan ?? pan;
    if (pinching.last && nearestQuarterTurn(pinching.last.angle) !== pinching.last.angle) {
      const angle = nearestQuarterTurn(pinching.last.angle);
      after = turnAbout(pinching.last, pinching.last.centre, angle);
      setCamera(angle); setPan(after);
    }
    const rest = pinching.ids.find(id => id !== e.pointerId)!, at = fingers.current.get(rest);
    if (at) gesture.current = { pointer: rest, x: at.x, y: at.y, positions: {}, pan: after, moved: true };
  };
  const endGesture = (e: React.PointerEvent) => {
    longPress.current?.(); longPress.current = undefined;
    const at = { x: e.clientX, y: e.clientY };
    const candidate = clickCandidate.current;
    clickCandidate.current = null;
    if (candidate && candidate.pointer === e.pointerId && !movedPast(candidate, at, e.pointerType)) {
      interact('click', [candidate.id]);
      if (e.pointerType !== 'mouse') tapPiece(candidate.id, e);
    }
    // A finger lifted where it pressed the empty table tapped it, which clears the selection (unless Select several is
    // on, as Shift keeps it for a mouse, which clears it as it presses).
    const blank = emptyTap.current;
    emptyTap.current = null;
    if (blank && blank.pointer === e.pointerId && !movedPast(blank, at, e.pointerType)) {
      lastEmptyTap.current = { id: 'table', time: e.timeStamp, x: at.x, y: at.y };
      if (!multiSelect) { setSelected([]); setSelectedSeatId(undefined); }
    }
    // A double tap that didn't drag zooms in a step about where it tapped.
    const zooming = zoomDrag.current;
    if (zooming && zooming.pointer === e.pointerId) {
      zoomDrag.current = null;
      if (!zooming.moved) {
        const z = Math.min(MAX_ZOOM, zooming.zoom * DOUBLE_TAP_ZOOM);
        setZoom(z); setPan(zoomAbout(zooming, zooming.about, z));
      }
    }
    const edit = gridGesture.current;
    if (edit && edit.pointer === e.pointerId) {
      gridGesture.current = null;
      const changed = edit.added || edit.moved ? gridDraft : undefined;
      if (changed) void dispatch({ type: 'grid', grid: changed }).finally(() => setGridDraft(undefined));
      else setGridDraft(undefined);
      return;
    }
    setHandDrop(undefined);
    if (marqueeGesture.current) {
      marqueeGesture.current = null; setMarquee(undefined);
    }
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    setPressed(undefined);
    if (g.press && !movedPast(g, at, e.pointerType)) {
      gesture.current = null; setPreview({}); setDropHint(undefined);
      const item = p.instances.find(i => i.id === g.press);
      if (item && g.control?.kind === 'input') startEditing(item, g.control.key);
      else if (item && g.control) runNestedAction(item, g.control.key, { x: e.clientX, y: e.clientY });
      else if (item) runAction(item, { x: e.clientX, y: e.clientY });
      return;
    }
    if (g.select && !movedPast(g, at, e.pointerType)) {
      // The selection under the piece pressed didn't move: the press picks that piece, as a plain click does.
      gesture.current = null; setPreview({}); setDropHint(undefined); setCarried([]);
      const picked = p.instances.find(i => i.id === g.select);
      if (picked) {
        const ids = stackMembers(p, picked).map(i => i.id);
        setSelected(ids);
        if (!picked.locked) void dispatch({ type: 'front', ids });
      }
      return;
    }
    const bounds = viewport.current?.getBoundingClientRect();
    if (bounds && (e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom)) {
      pointer.current = null; setHovered(undefined); setPreviewItem(undefined);
    }
    if (g.front?.length) void dispatch({ type: 'front', ids: g.front });
    setCarried([]);
    if (!g.pan && movedPast(g, at, e.pointerType)) {
      dropCarried(carriedPieces(g.cards ?? [], g.positions), e.clientX, e.clientY, e.altKey, dragDelta(g, e.clientX, e.clientY));
    }
    gesture.current = null; setPreview({}); setDropHint(undefined);
    // After panning, the preview follows whatever is now under the pointer (a finger has left the table by then).
    if (g.pan && pointer.current && e.pointerType === 'mouse') hoverAt(e.clientX, e.clientY);
  };
  return <div className="playground-layout">
    {layersVisible && <><aside id="playground-pieces-panel" aria-label={editedGrid?.shape === 'points' ? 'Points' : 'Pieces'} className="layers-panel" style={{ width: panels.sizes.layers, minWidth: 0, flex: `0 0 ${panels.sizes.layers}px` }}
      onPointerEnter={() => { piecesHovered.current = true; }} onPointerLeave={() => { piecesHovered.current = false; }}>
      {/* While the Grids tool edits a points grid, its snap points take the pieces' place. */}
      {editedGrid?.shape === 'points' ? <PointsPanel grid={editedGrid} point={gridPoint} onSelectPoint={setGridPoint} group={pointGroup} onSelectGroup={setPointGroup}
        onChange={grid => dispatch({ type: 'grid', grid })} readOnly={viewer} /> : <>
      <div className="panel-heading"><span><Shapes size={15} /> Pieces</span><span className="panel-heading-actions">
        <button className="icon-button" title={canWrap ? 'Wrap the selected pieces in an empty piece: they move, turn and flip with it (G while pointing at this panel)' : 'Add an empty piece in the middle of the view: pieces dropped into it move, turn and flip with it'}
          aria-label="Add empty piece" disabled={viewer} onClick={wrapSelected}><SquareDashed size={14} /></button>
        <button className="icon-button" aria-label="Unwrap selected pieces" disabled={viewer || !unwrapIds.length} {...available(unwrapHeld, unwrapSelected, 'Take out what the selected pieces hold; empty pieces go (Shift+G while pointing at this panel)')}><Ungroup size={14} /></button>
        <span className="subtle">{topPieces.length}</span></span></div>
      <PlaygroundPieces project={source} selected={selected} dispatch={piecesDispatch} readOnly={viewer} seat={seat} gameMaster={showHidden}
        onSelect={piecesSelect} onOpenGrids={gameMaster && !viewer ? piecesOpenGrids : undefined} />
      </>}
    </aside>
    <PanelSeparator label="Resize pieces panel" controls="playground-pieces-panel" value={panels.sizes.layers} {...panels.limits.layers} onResize={value => panels.resize('layers', value)} /></>}
    <section className="table-section" onPointerMoveCapture={e => {
      if (e.target instanceof Element && e.target.closest('[data-piece-id],[data-hand-id],[data-mini-id]')) positionPreview(e.clientX);
    }}>
      <div ref={viewport} className={`table-viewport ${tool === 'pan' ? 'pan-mode' : tool === 'grid' ? 'grid-mode' : ''}`}
        onDragOver={e => {
          if (Array.from(e.dataTransfer.types).includes(LIBRARY_DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
        }}
        onDrop={e => {
          if (!Array.from(e.dataTransfer.types).includes(LIBRARY_DRAG_TYPE)) return;
          e.preventDefault();
          const data = readLibraryDrag(e.dataTransfer);
          const component = data?.projectId === p.id ? p.components.find(c => c.id === data.componentId) : undefined;
          if (!data || !component || isAsset(component)) { notify('Unable to spawn these library variants.', true); return; }
          onSpawn(component, data.rows, worldPoint(e.clientX, e.clientY), data.stacked);
        }}
        onPointerLeave={() => { if (!gesture.current) { pointer.current = null; setHovered(undefined); setPreviewItem(undefined); } }}
        onContextMenu={e => e.preventDefault()}
        onWheel={e => {
          pointer.current = { x: e.clientX, y: e.clientY };
          const item = p.instances.find(i => i.id === hovered && !i.holder);
          if (seatGesture.current && !e.ctrlKey) rotateDraggedSeat(e.deltaY > 0 ? 15 : -15);
          else if (e.shiftKey && item && p.components.find(c => c.id === item.componentId)?.kind === 'card') {
            e.preventDefault();
            void dispatch({ type: 'transform', ids: stackMembers(p, item).map(i => i.id), rotation: e.deltaY > 0 ? 15 : -15 });
          } else {
            // Out is the exact inverse of in, both about the cursor, so scrolling back returns to the same view.
            if (e.ctrlKey) e.preventDefault();
            changeZoom(zoom * (e.deltaY > 0 ? 1 / WHEEL_ZOOM : WHEEL_ZOOM), { x: e.clientX, y: e.clientY });
          }
        }}
        // Two fingers on the table pinch it: it zooms about the point between them and pans as they move together. A second
        // finger takes over from a press that hasn't become a drag yet; one landing while something is being dragged (and
        // a third finger) is left out. When one finger of a pinch lifts, the other pans on, as maps do.
        onPointerDownCapture={e => {
          if (e.pointerType !== 'touch') return;
          // Fingers on the table's overlays (the tools, zoom, previews and popups) press those, not the table.
          if (e.target !== e.currentTarget && !(e.target as Element).closest('.table-world')) return;
          // The first finger of a touch (its primary pointer) means no other finger is down.
          if (e.isPrimary) { fingers.current.clear(); pinch.current = null; }
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (fingers.current.size < 2) return;
          e.stopPropagation();
          const g = gesture.current;
          const busy = !!pinch.current || (!!g && !g.pan && !!g.moved) || !!marqueeGesture.current || !!gridGesture.current?.moved
            || (!!seatGesture.current && seatMoved.current) || !!tableHandGesture.current?.carry || !!slotDrag.current;
          if (busy || fingers.current.size !== 2) return;
          cancelGestures();
          setHovered(undefined); setPreviewItem(undefined); setTooltip(undefined);
          const ids = [...fingers.current.keys()] as [number, number];
          const [a, b] = ids.map(id => viewPoint(fingers.current.get(id)!));
          pinch.current = { ids, a, b, zoom, pan, angle: camera };
          ownCamera();
        }}
        onPointerMoveCapture={e => {
          if (e.pointerType !== 'touch' || !fingers.current.has(e.pointerId)) return;
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const pinching = pinch.current;
          if (!pinching) return;
          e.stopPropagation();
          if (!pinching.ids.includes(e.pointerId)) return;
          const [a, b] = pinching.ids.map(id => viewPoint(fingers.current.get(id)!));
          const view = pinchView(pinching, a, b, MIN_ZOOM, MAX_ZOOM);
          pinching.last = view;
          setZoom(view.zoom); setPan(view.pan); setCamera(view.angle);
        }}
        onPointerUpCapture={liftFinger} onPointerCancelCapture={liftFinger}
        onPointerDown={e => {
          if (e.button === 1 || tool === 'pan') {
            gesture.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, positions: {}, pan };
            e.currentTarget.setPointerCapture(e.pointerId);
          } else if (tool === 'grid') {
            // The grid tool moves the edited grid, or on a points grid picks, drags and adds snap points.
            if (e.button !== 0 || viewer || !editedGrid) return;
            const startWorld = worldPoint(e.clientX, e.clientY);
            const handle = (e.target as Element).closest<SVGElement>('[data-grid-point]')?.dataset.gridPoint;
            let grid = editedGrid, point: string | undefined, added = false;
            if (grid.shape === 'points') {
              point = handle;
              if (!point) {
                point = uid('point'); added = true;
                const group = grid.pointGroups?.some(item => item.id === pointGroup) ? pointGroup : undefined;
                grid = { ...grid, points: [...grid.points ?? [], { id: point, x: Math.round(startWorld.x), y: Math.round(startWorld.y), ...(group ? { group } : {}) }] };
                setGridDraft(grid);
              }
              setGridPoint(point);
            }
            gridGesture.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, startWorld, grid, point, added, moved: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          } else if (e.button === 0 && e.pointerType === 'touch' && isDoubleTap(lastEmptyTap.current, { id: 'table', time: e.timeStamp, x: e.clientX, y: e.clientY })) {
            // Tapped again and held, a finger zooms instead, about where it tapped: dragged down in, up out (endGesture
            // zooms in a step if it doesn't drag), as map apps zoom one-handed.
            lastEmptyTap.current = undefined;
            zoomDrag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, zoom, pan, about: viewPoint({ x: e.clientX, y: e.clientY }), moved: false };
            e.currentTarget.setPointerCapture(e.pointerId);
            ownCamera(); setHovered(undefined); setPreviewItem(undefined); setTooltip(undefined);
          } else if (e.button === 0 && e.pointerType === 'touch') {
            // A finger on the empty table pans it, as on any map, and lifted where it pressed, it was a tap, which
            // clears the selection (see endGesture). A finger never draws a selection box: Select several picks pieces.
            gesture.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, positions: {}, pan };
            emptyTap.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
            longPress.current?.();
          } else if (e.button === 0) {
            marqueeGesture.current = { x: e.clientX, y: e.clientY, ids: e.shiftKey ? selected : [] };
            if (!e.shiftKey) { setSelected([]); setSelectedSeatId(undefined); }
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }}
        onPointerMove={e => {
          pointer.current = { x: e.clientX, y: e.clientY };
          const zooming = zoomDrag.current;
          if (zooming && zooming.pointer === e.pointerId) {
            if (!zooming.moved && !movedPast(zooming, { x: e.clientX, y: e.clientY }, e.pointerType)) return;
            zooming.moved = true;
            const z = dragZoom(zooming.zoom, cssPx(e.clientY - zooming.y), MIN_ZOOM, MAX_ZOOM);
            setZoom(z); setPan(zoomAbout(zooming, zooming.about, z));
            return;
          }
          const edit = gridGesture.current;
          if (edit && edit.pointer === e.pointerId) {
            if (!edit.moved && !movedPast(edit, { x: e.clientX, y: e.clientY }, e.pointerType)) return;
            edit.moved = true;
            const at = worldPoint(e.clientX, e.clientY), dx = Math.round(at.x - edit.startWorld.x), dy = Math.round(at.y - edit.startWorld.y);
            setGridDraft(edit.point
              ? { ...edit.grid, points: (edit.grid.points ?? []).map(point => point.id === edit.point ? { ...point, x: point.x + dx, y: point.y + dy } : point) }
              : { ...edit.grid, offsetX: edit.grid.offsetX + dx, offsetY: edit.grid.offsetY + dy });
            return;
          }
          const box = marqueeGesture.current;
          if (box) {
            const rect = boxRect(box.x, box.y, e);
            setMarquee(rect);
            if (rect.width > 3 || rect.height > 3) {
              // A piece is caught by what it draws: its box, its .piece-reach when its face draws past its box, and the
              // parts it's combined with. Empty pieces are passed over unless they ask to be caught, or are combined (and
              // so drawn as a piece).
              const caught = (element: Element | null | undefined) => touches(element, rect) || touches(element?.querySelector(':scope > .piece-reach'), rect)
                || [...element?.querySelectorAll('.face-part') ?? []].some(part => touches(part, rect));
              const catchable = (item: Instance) => !item.locked && (!item.empty || !!item.empty.boxSelect || !!item.combine);
              const ids = topPieces.filter(item => catchable(item) && caught(viewport.current?.querySelector(`[data-piece-id="${CSS.escape(item.id)}"]`)))
                .flatMap(item => stackMembers(p, item).map(i => i.id));
              // Cards in your own table hand join the box selection too.
              if (actor && p.settings.hands) ids.push(...held.filter(i => !i.locked && touches(viewport.current?.querySelector(`[data-seat-id="${CSS.escape(actor)}"] [data-mini-id="${CSS.escape(i.id)}"]`), rect)).map(i => i.id));
              // Keep pieces already in the box in the order they were caught, so the stacking order follows the sweep.
              const inBox = new Set(ids);
              setSelected([...new Set([...box.ids, ...selected.filter(id => inBox.has(id)), ...ids])]);
            }
            return;
          }
          const g = gesture.current;
          if (!g || g.pointer !== e.pointerId) return;
          const past = movedPast(g, { x: e.clientX, y: e.clientY }, e.pointerType);
          if (g.pan) {
            if (past && !g.moved) {
              g.moved = true; ownCamera(); setHovered(undefined); setPreviewItem(undefined);
              if (emptyTap.current?.pointer === e.pointerId) emptyTap.current = null;
            }
            setPan({ x: g.pan.x + cssPx(e.clientX - g.x), y: g.pan.y + cssPx(e.clientY - g.y) });
          }
          else {
            // Pieces stay put until the pointer moves past its slop: a finger's wobble is still a tap.
            if (!g.moved && !past) return;
            g.moved = true;
            // Taking the top piece off a stack starts once the pointer moves, so a click still selects the stack.
            if (g.extract) {
              const top = p.instances.find(i => i.id === g.extract);
              g.extract = undefined;
              if (top) {
                g.positions = { [top.id]: { x: top.x, y: top.y } }; g.front = [top.id]; g.cards = [];
                setSelected([top.id]);
                void dispatch({ type: 'extractMove', id: top.id, x: top.x, y: top.y }).then(ok => {
                  if (!ok && gesture.current === g) { gesture.current = null; setPreview({}); setDropHint(undefined); setHandDrop(undefined); }
                });
              }
            }
            if (!g.pickedUp && Object.keys(g.positions).length) { g.pickedUp = true; interact('pickUp', Object.keys(g.positions)); }
            if (g.cards?.length && !carried.length) setCarried(g.cards);
            const delta = dragDelta(g, e.clientX, e.clientY);
            previewDrag(Object.fromEntries(Object.entries(g.positions).map(([id, pos]) => [id, { x: pos.x + delta.x, y: pos.y + delta.y }])));
            showDropHint(e.clientX, e.clientY, carriedPieces(g.cards ?? [], g.positions), e.altKey);
          }
        }}
        onPointerUp={endGesture}
        onPointerCancel={cancelGestures}>
        <div ref={world} className={`table-world${gridsVisible || tool === 'grid' ? '' : ' grids-hidden'}${labelsVisible ? '' : ' labels-hidden'}`} style={{ '--table-zoom': settledZoom } as React.CSSProperties}>
          <div className="table-watermark" aria-hidden="true"><span><TableLogo size={34} strokeWidth={1.4} /></span><p>STOLIKI</p><small>MAKE SOMETHING WORTH PLAYING</small></div>
          <GridLayers ref={gridLayers} grids={shownGrids} area={shownGridArea} zoom={zoom} editing={tool === 'grid'} selected={editedGrid?.id} />
          {remoteCursors.length > 0 && <PlayerCursors cursors={seatedCursors(p, remoteCursors)} zoom={zoom} camera={camera} names={cursorNames} />}
          {p.settings.hands && p.players.map(player => {
            const seatSpot = seatPosition?.id === player.id ? seatPosition : player;
            const playerHeld = p.instances.filter(i => i.holder === player.id).sort((a, b) => a.order - b.order);
            const remaining = playerHeld.filter(i => !handDrop?.ids.includes(i.id));
            const canTake = !viewer && (player.id === actor || handPermissions(p, player.id).take);
            return <button key={player.id} data-seat-id={player.id} aria-pressed={selectedSeatId === player.id} title={player.tableHandUnlocked ? `Drag ${player.name}'s seat` : `Select ${player.name}'s seat`} className={`seat-marker ${player.id === actor ? 'active' : ''} ${selectedSeatId === player.id ? 'seat-selected' : ''}`}
            onPointerDown={e => {
              e.stopPropagation(); seatMoved.current = false;
              if (!player.tableHandUnlocked || e.button !== 0 || !canEditSeat(player)) return;
              seatGesture.current = { id: player.id, pointer: e.pointerId, x: e.clientX, y: e.clientY, startX: player.x, startY: player.y, startWorld: worldPoint(e.clientX, e.clientY), rotation: player.rotation };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={e => {
              const g = seatGesture.current;
              if (!g || g.id !== player.id || g.pointer !== e.pointerId) return;
              if (movedPast(g, { x: e.clientX, y: e.clientY }, e.pointerType)) seatMoved.current = true;
              pointer.current = { x: e.clientX, y: e.clientY };
              previewSeat(e.clientX, e.clientY);
            }}
            onPointerUp={e => {
              const g = seatGesture.current;
              if (!g || g.id !== player.id || g.pointer !== e.pointerId) return;
              if (seatMoved.current) {
                const point = worldPoint(e.clientX, e.clientY);
                const moved = { ...player, x: Math.round(g.startX + point.x - g.startWorld.x), y: Math.round(g.startY + point.y - g.startWorld.y), rotation: g.rotation };
                void dispatch({ type: 'player', player: moved });
              }
              seatGesture.current = null; setSeatPosition(undefined);
            }}
            onPointerCancel={() => { seatGesture.current = null; setSeatPosition(undefined); }}
            onClick={() => { if (!seatMoved.current) selectSeat(player); seatMoved.current = false; }}
            style={{ left: seatSpot.x, top: seatSpot.y, '--player-color': player.color, transform: `translate(-50%, -50%) rotate(${seatSpot.rotation}deg)` } as React.CSSProperties}
            onPointerEnter={() => setHoveredSeat(player.id)} onPointerLeave={() => setHoveredSeat(seat => seat === player.id ? undefined : seat)}>
            <div className="seat-badge"><span className="seat-avatar">{player.name.slice(0, 1).toUpperCase()}</span><strong>{player.name}</strong>{player.id === actor && <YouTag />}
            <span>{playerHeld.length} cards</span></div>
            <div className={`other-hand ${canTake ? 'interactive-hand' : ''} ${handDrop?.playerId === player.id ? handDrop.blocked ? 'hand-drop-blocked' : 'hand-drop-target' : ''}`} style={{ '--drawn-zoom': drawnZoom, ...handDrop?.playerId === player.id ? { outlineOffset: 20 / zoom } : {} } as React.CSSProperties} aria-label={`${player.name}'s hand`}>
              {playerHeld.map((i, index) => {
                const comp = pieceComp(i)!;
                return <div key={i.id} data-mini-id={i.id} data-grabbable={!i.locked && canTake} className={`${player.id === actor && selected.includes(i.id) ? 'hand-selected' : ''} ${handDrop?.playerId === player.id && remaining[handDrop.index]?.id === i.id ? 'mini-insert-before' : ''} ${handDrop?.ids.includes(i.id) || handDrag?.id === i.id || carried.includes(i.id) ? 'mini-drag-source' : ''}`} style={{ transform: `rotate(${(index - (playerHeld.length - 1) / 2) * 5}deg)` }}
                  onPointerEnter={e => enterPiece(e, i.id)} onPointerLeave={leavePiece}
                  onPointerDown={e => {
                    e.stopPropagation();
                    if (!canTake || i.locked || e.button !== 0) return;
                    handClickSuppressed.current = false;
                    tableHandGesture.current = { pointer: e.pointerId, id: i.id, x: e.clientX, y: e.clientY };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={e => {
                    const g = tableHandGesture.current;
                    if (!g || g.id !== i.id || g.pointer !== e.pointerId || (!g.carry && !movedPast(g, { x: e.clientX, y: e.clientY }, e.pointerType))) return;
                    e.stopPropagation();
                    handClickSuppressed.current = true;
                    // Your own cards carry the selection they're in (see carry); a card from another visible hand goes alone.
                    if (i.holder === actor) { g.carry ??= carry(i, g.x, g.y); moveCarry(i, g.carry, e.clientX, e.clientY, e.altKey); return; }
                    setSelected([i.id]);
                    setHandDrag({ id: i.id, x: e.clientX, y: e.clientY });
                    showDropHint(e.clientX, e.clientY, [i], e.altKey);
                  }}
                  onPointerUp={e => {
                    const g = tableHandGesture.current;
                    if (!g || g.id !== i.id || g.pointer !== e.pointerId) return;
                    e.stopPropagation(); tableHandGesture.current = null; setHandDrag(undefined); setDropHint(undefined); setHandDrop(undefined);
                    if (!movedPast(g, { x: e.clientX, y: e.clientY }, e.pointerType)) return;
                    if (g.carry) {
                      const drag = g.carry, point = worldPoint(e.clientX, e.clientY);
                      endCarry();
                      dropCarried(carriedPieces(drag.cards, drag.positions), e.clientX, e.clientY, e.altKey, { x: point.x - drag.startWorld.x, y: point.y - drag.startWorld.y });
                      return;
                    }
                    if (insertIntoTableHand(e.clientX, e.clientY, [i], e.altKey)) return;
                    const tray = handScroller.current?.getBoundingClientRect();
                    // Over a hand it can't go into, the card drops as if the hand weren't there.
                    const bypass = e.altKey;
                    const destination = tray && e.clientX >= tray.left && e.clientX <= tray.right && e.clientY >= tray.top && e.clientY <= tray.bottom ? actor : undefined;
                    if (destination) {
                      if (destination !== i.holder) {
                        void dispatch({ type: 'transferToHand', ids: [i.id], playerId: destination });
                      }
                      return;
                    }
                    const rect = viewport.current?.getBoundingClientRect();
                    if (!rect || e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;
                    const point = worldPoint(e.clientX, e.clientY);
                    const slot = !bypass ? slotAt(e.clientX, e.clientY) : undefined;
                    if (slot && fitsSlot(slot, [i]) && i.holder === actor) {
                      void dispatch({ type: 'dropIntoStack', ids: [i.id], stackId: slot.id }).then(ok => { if (ok) setSelected([...p.instances.filter(other => other.stack === slot.id).map(other => other.id), i.id]); });
                      return;
                    }
                    const target = targetAt(e.clientX, e.clientY, [i.id]);
                    if (i.holder === actor) {
                      const stacking = !bypass && target && compatible(target, [i]);
                      void dispatch(stacking
                        ? { type: 'dropFromHand', id: i.id, targetId: target.id, stackId: uid('stack') }
                        : { type: 'release', id: i.id, ...point, snap: true })
                        .then(ok => { if (ok && stacking) setSelected([...stackMembers(p, target).map(other => other.id), i.id]); });
                    } else {
                      void dispatch({ type: 'playVisibleHand', id: i.id, ...point, snap: true,
                        ...(!bypass && target && compatible(target, [i]) ? { targetId: target.id, stackId: uid('stack') } : {}) });
                    }
                  }}
                  onPointerCancel={() => { tableHandGesture.current = null; endCarry(); }}
                  onClick={e => { e.stopPropagation(); if (player.id === actor) selectHeld(i.id, e); }}>
                  <ComponentThumbnail component={comp} components={p.components} row={i.row} back={i.flipped} hidden={player.id === actor ? !!player.tableHandHidden : comp.hideInHand} width={44} piece={i.id} inputs={i.inputs} parts={faceParts.get(i.id)} />
                  {player.id === actor && selected.includes(i.id) && <HandOrderBadge plan={plan} id={i.id} zoom={drawnZoom} />}
                  {handDrop?.playerId === player.id && handDrop.index === remaining.length && remaining.at(-1)?.id === i.id && <span className="mini-insert-end" aria-label="Insert at end of table hand" />}
                </div>;
              })}
              {handTarget?.playerId === player.id && !remaining.length && <span className="mini-insert-end" aria-label="Insert at end of table hand" />}
              {handDrop?.blocked && handDrop.playerId === player.id && <span className="mini-hand-blocked" aria-hidden="true"><Ban size={18} /></span>}
            </div>
          </button>; })}
          {flights.map(flight => {
            const comp = pieceComp(flight.from);
            return comp ? <DrawFlight key={flight.key} flight={flight} component={comp} components={p.components}
              onDone={() => setFlights(current => current.filter(item => item.key !== flight.key))} /> : null;
          })}
          {emptySlots.map(record => {
            const bag = bagLook(record.id);
            const comp = bag?.component ?? p.components.find(c => c.id === record.componentId);
            const at = slotPreview?.id === record.id ? slotPreview : record;
            return <button key={`slot:${record.id}`} type="button" data-stack-slot={record.id} aria-pressed={selectedSlot === record.id}
              aria-label={bag ? `Bag ${bag.component.name}, empty` : `Empty persistent stack${stackFilterOf(p, record.id).anyOf.length ? `, takes ${describeFilter(stackFilterOf(p, record.id))}` : ''}`}
              title={bag ? 'Empty bag: drop pieces here to put them in' : 'Empty persistent stack: drop pieces here to fill it'}
              className={`stack-slot${bag ? ' bag-slot' : ''}${selectedSlot === record.id ? ' selected' : ''}${dropHint?.id === `slot:${record.id}` ? ' drop-target' : ''}`}
              style={{ left: at.x, top: at.y, width: comp?.width ?? 120, height: comp?.height ?? 168, ...pieceTransform(comp ?? {}, record.rotation, record.scale ?? 1) }}
              onPointerDown={e => {
                if (e.button !== 0 || tool === 'pan') return;
                e.stopPropagation();
                setSelected([]); setSelectedSeatId(undefined); setSelectedSlot(record.id); setPanel('selection');
                if (viewer) return;
                slotDrag.current = { id: record.id, pointer: e.pointerId, x: e.clientX, y: e.clientY, startWorld: worldPoint(e.clientX, e.clientY), origin: { x: record.x, y: record.y } };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={e => {
                const drag = slotDrag.current;
                if (!drag || drag.pointer !== e.pointerId) return;
                const point = worldPoint(e.clientX, e.clientY);
                let x = drag.origin.x + point.x - drag.startWorld.x, y = drag.origin.y + point.y - drag.startWorld.y;
                const snapped = snapTarget(p, p.components.find(c => c.id === emptySlots.find(record => record.id === drag.id)?.componentId) ?? {}, x, y);
                if (snapped) ({ x, y } = snapped);
                setSlotPreview({ id: drag.id, x, y });
              }}
              onPointerUp={e => {
                const drag = slotDrag.current;
                if (!drag || drag.pointer !== e.pointerId) return;
                slotDrag.current = null;
                const moved = slotPreview?.id === drag.id && movedPast(drag, { x: e.clientX, y: e.clientY }, e.pointerType) ? slotPreview : undefined;
                setSlotPreview(undefined);
                if (moved) void dispatch({ type: 'moveStack', stackId: drag.id, x: moved.x, y: moved.y });
              }}
              onPointerCancel={() => { slotDrag.current = null; setSlotPreview(undefined); }}>
              {bag ? <><span className="bag-face" aria-hidden="true"><ComponentView component={bag.component} components={p.components} row={0} back={false} /></span>
                <span className="stack-count persistent bag-count" aria-hidden="true"><ShoppingBag size={13} /> 0</span></>
                : <><Layers size={20} aria-hidden="true" /><span>{stackFilterOf(p, record.id).anyOf.length ? describeFilter(stackFilterOf(p, record.id)) : 'Empty stack'}</span></>}
            </button>;
          })}
          {topPieces.map(item => {
            if (drawnInside(item)) return null;
            const comp = pieceComp(item)!;
            const count = item.stack ? table.stacks.get(item.stack)!.length : 1;
            const isSelected = selected.includes(item.id);
            // Unlocked pieces under the pointer get a light outline; locked ones aren't interactive.
            const isHovered = hovered === item.id && !item.locked && !preview[item.id];
            const badge = plan && isSelected ? plan.units.indexOf(item.stack ?? item.id) : -1;
            const bag = bagLook(item.stack);
            // What the table shows: a bag's own component, turn and size, not the piece on top of what it holds.
            const shown = bag ? { component: bag.component, rotation: bag.rotation, scale: bag.scale } : { component: comp, rotation: item.rotation, scale: item.scale };
            const persistent = !!item.stack && persistentIds.has(item.stack);
            const hiddenLabel = (showHidden || item.hidden) && hiddenFor.get(item.id)?.length ? hiddenText(hiddenFor.get(item.id)!) : undefined;
            // Its labels shrink as it gets small on screen next to them (see src/pieceLabels.ts): a string, so only pieces
            // whose labels change step render again as the zoom settles.
            const texts = pieceLabelTexts({ count, bag: !!bag, infinite: bag?.infinite, persistent, hidden: hiddenLabel,
              page: shown.component.kind === 'book' ? { row: item.row, pages: Math.max(1, shown.component.rows.length) } : undefined });
            const labelled = texts.length > 0;
            const mode = labelled ? labelMode(Math.min(shown.component.width, shown.component.height) * (labelsVisible ? drawnZoom : settledZoom) * shown.scale, texts, labelSteps) : 'full';
            return <TablePiece key={item.id} item={item} component={comp} components={p.components} count={count} bag={bag} parts={faceParts.get(item.id)}
              zIndex={pieceLayer(comp.kind === 'board', item.underGrids)} selected={isSelected} dragging={!!preview[item.id]}
              dropTarget={dropHint?.id === item.id && !altDown} rollingRow={rolling[item.id]} shuffling={!!item.stack && shuffling.has(item.stack)} hovered={isHovered}
              persistent={persistent} pressed={pressed === item.id} editing={editingField?.piece === item.id ? fieldEditing : undefined}
              pingColor={item.pingedBy ? p.players.find(player => player.id === item.pingedBy)?.color : undefined} pingHidden={!!item.pingedFor && (viewer || !item.pingedFor.includes(actor))}
              hiddenLabel={hiddenLabel} hiddenFromYou={!!item.hidden}
              {...labelled || isSelected ? { labelAngle: shown.rotation + camera, labelMode: mode } : {}} pieceZoom={isSelected || isHovered || dropHint?.id === item.id ? drawnZoom * shown.scale : undefined}
              badgeIndex={badge} badgeTotal={plan?.units.length ?? 0} badgeError={plan?.error} events={pieceEvents} clipZoom={clipZoom} drawnZoom={drawnScale} drawnArea={drawnArea} />;
          })}
          {editedGrid?.shape === 'points' && <GridPointHandles grid={editedGrid} color={opaqueColor(gridColor(editedGrid, shownGrids.indexOf(editedGrid)))} zoom={drawnZoom} selected={gridPoint} width={TABLE_WIDTH} height={TABLE_HEIGHT}
            highlighted={pointGroup ? (editedGrid.points ?? []).filter(point => pointGroupAncestors(editedGrid.pointGroups ?? [], point.group).includes(pointGroup)).map(point => point.id) : undefined} />}
        </div>
        <PingPins viewport={viewport} pins={pins} onFocus={ids => { focusOn(ids); }} />
        <div className={`floating-tools${compact && !toolsOpen ? ' collapsed' : ''}`} onPointerDown={e => e.stopPropagation()}>
          {compact && !toolsOpen ? (() => {
            const [label, icon] = tool === 'pan' ? ['Pan table', <Hand size={19} />] : tool === 'grid' ? ['Grid tool', <Grid2X2 size={18} />]
              : multiSelect ? ['Select several', <ListChecks size={18} />] : ['Select and move', <MousePointer2 size={19} />];
            return <button className={`tools-toggle active${tool === 'grid' ? ' gm-tool' : ''}`} aria-expanded={false} aria-label={`Table tools: ${label}`}
              title={`${label}: tap for the table tools`} onClick={() => setToolsOpen(true)}>{icon}</button>;
          })() : <>
            {compact && <><button className="tools-toggle" aria-expanded={true} aria-label="Collapse table tools" title="Collapse the table tools into one button"
              onClick={() => { setToolsOpen(false); setCameraMenu(false); }}><ChevronUp size={18} /></button><span /></>}
            <button className={tool === 'select' ? 'active' : ''} title="Select & move" aria-label="Select and move" onClick={() => setTool('select')}><MousePointer2 size={19} /></button>
            <button className={tool === 'pan' ? 'active' : ''} title="Pan table" aria-label="Pan table" onClick={() => setTool('pan')}><Hand size={19} /></button>
            {/* Touch screens have no Ctrl or Cmd key: on, taps add pieces (and cards) to the selection or take them away. */}
            <button className={`touch-tool${multiSelect ? ' active' : ''}`} aria-pressed={multiSelect} title="Select several: taps add pieces to the selection or take them away"
              aria-label="Select several" onClick={() => setMultiSelect(!multiSelect)}><ListChecks size={18} /></button>
            {compact && <div className="camera-menu-anchor">
              <button className={cameraMenu ? 'active' : ''} aria-expanded={cameraMenu} aria-haspopup="true" title="Camera: zoom and turn the table" aria-label="Camera"
                onClick={() => setCameraMenu(open => !open)}><ZoomIn size={18} /></button>
              {cameraMenu && <div className="camera-menu" role="group" aria-label="Camera">{cameraButtons()}</div>}
            </div>}
            {gameMaster && <><span /><button className={`gm-tool${tool === 'grid' ? ' active' : ''}`} aria-pressed={tool === 'grid'} title="Grids: add and edit grids and snap points (game master mode)" aria-label="Grid tool"
              onClick={() => { if (tool === 'grid') setTool('select'); else { setTool('grid'); onShowInspector(); } }}><Grid2X2 size={18} /></button></>}
          </>}
        </div>
        {(plan?.error || notice) && <div className="table-warnings" onPointerDown={e => e.stopPropagation()}>
          {notice && <div className="warning-card undo-toast" role="status" title="Click to dismiss" onClick={onDismissNotice}>
            <Undo2 size={18} /><span><strong>{noticeTitle(notice)}</strong><small>{noticeDetail(notice)}</small></span>
            <button type="button" className="icon-button notice-close" aria-label="Dismiss notification" onClick={e => { e.stopPropagation(); onDismissNotice?.(); }}><X size={14} /></button>
          </div>}
          {plan?.error && <div className="warning-card stack-order-warning" role="status">
            <StackSlotIcon blocked /><span><strong>Pieces can't be stacked</strong><small>{plan.error}</small></span>
          </div>}
        </div>}
        {/* Popups scripts show (game.popup) sit over the table, which is their game area. */}
        <PopupLayer project={p} actor={actor} viewer={viewer} host={host || !online} dispatch={dispatch} local={popupPreview} onCloseLocal={onClosePopupPreview} />
        {/* Game master mode is on: hidden pieces show, and red controls change what's normally others' to change. */}
        {gameMaster && <div className="gm-pill" role="status" title="Game master mode: hidden pieces show (on the table, and red in the Pieces panel), Ctrl-click selects locked pieces, and changes marked red override other players' settings. Turn it off in the Actions menu.">
          <Crown size={13} /> Game master mode</div>}
        {p.settings.turns && turnPlayer && <div className="turn-pill" role="status" aria-label="Turn" onPointerDown={e => e.stopPropagation()}>
          <span className="turn-pill-avatar" style={{ background: turnPlayer.color }}>{turnPlayer.name.slice(0, 1).toUpperCase()}</span>
          <span className="turn-pill-name"><span className="turn-pill-label"><strong>{turnPlayer.name}</strong>'s turn</span>{turnPlayer.id === actor && <YouTag />}</span>
          <button className="button primary" {...available(turnLock, endTurn, `Pass the turn to ${nextTurnPlayer?.name}`)} disabled={viewer}>End turn <ChevronRight size={13} /></button>
        </div>}
        {followedPlayer && followedCamera && <div className="follow-frame" style={{ '--follow-color': followedPlayer.color } as React.CSSProperties} role="status">
          <span className="follow-label"><span className="mini-avatar" style={{ background: followedPlayer.color }}>{followedPlayer.name[0]}</span>Following {followedPlayer.name}'s camera
            <button onPointerDown={e => e.stopPropagation()} onClick={() => setFollowing(undefined)}>Stop</button></span>
        </div>}
        {/* On touch screens (and in the phone layout, where the inspector is a drawer) the selection's most used actions sit at
            the table's bottom left, a thumb away, with all of them (as a long press opens them) behind its name. */}
        {(compact || coarse) && piece && c && !menuFits && <div className="touch-selection-bar" role="toolbar" aria-label="Selected pieces" onPointerDown={e => e.stopPropagation()}>
          {!viewer && <>
            <button type="button" aria-label={selectionStep ? `Rotate −${selectionStep}°` : 'Rotate back'} title={selectionStep ? `Rotate −${selectionStep}°` : 'Rotate back'} onClick={() => rotate(-1)}><RotateCcw size={18} /></button>
            <button type="button" aria-label={selectionStep ? `Rotate +${selectionStep}°` : 'Rotate on'} title={selectionStep ? `Rotate +${selectionStep}°` : 'Rotate on'} onClick={() => rotate(1)}><RotateCw size={18} /></button>
            {selectedPieces.some(i => pieceComp(i)?.flippable) && <button type="button" aria-label="Flip" title="Flip" onClick={flip}><FlipHorizontal2 size={18} /></button>}
          </>}
          <button type="button" aria-label="Fullscreen preview" title="Fullscreen preview" onClick={() => setFullscreen({ id: piece.id })}><Maximize2 size={18} /></button>
          <button type="button" className="selection-actions-button" aria-haspopup="true"
            aria-label={`Actions for ${selected.length > 1 ? `${selected.length} pieces` : nameOf(piece)}`}
            onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setContextMenu({ x: r.left, y: r.top, ids: selected }); }}>
            <Ellipsis size={17} /><span>{selected.length > 1 ? `${selected.length} selected` : nameOf(piece)}</span></button>
        </div>}
        {!compact && <div className="zoom-control" onPointerDown={e => e.stopPropagation()}>{cameraButtons()}</div>}
        {tooltip && shownTooltip && createPortal(<PieceTooltip popup={shownTooltip.popup} components={p.components} x={tooltip.x} y={tooltip.y}
          data={tooltipData(shownTooltip.tooltip, { ...memory?.get() ?? {}, ...shownTooltip.comp.rows[shownTooltip.item.row] ?? {} }, p.converters ?? [])} />, document.body)}
        {/* On a phone the preview would cover the table: a finger opens the fullscreen preview from the selection bar instead. */}
        {activePreviewId && !altDown && !fullscreenItem && !menuFits && !(compact && lastPointerType.current !== 'mouse') && (() => {
          const fitted = (comp: Component) => hoverPreviewSize(previewScale, comp.height / comp.width, previewRoom, previewRoom?.chrome);
          const item = p.instances.find(i => i.id === activePreviewId && (!i.locked || !!pieceComp(i)?.previewWhenLocked) && (!i.holder || i.holder === actor));
          // A bag previews as itself: what it holds stays hidden.
          const bag = item && !item.holder ? bagLook(item.stack) : undefined;
          const comp = bag?.component ?? (item && pieceComp(item));
          const count = item && !item.holder ? stackMembers(p, item).length : 1;
          return item && comp ? <div ref={previewBox} className="hover-preview" style={{ width: fitted(comp).width, ...(previewOnLeft ? { left: 16, right: 'auto' } : {}) }} aria-label={`Preview ${comp.name}`} onPointerDown={e => e.stopPropagation()}
            onPointerLeave={() => setPreviewItem(undefined)} onWheel={e => {
            if (e.ctrlKey) {
              e.preventDefault(); e.stopPropagation();
              const next = clampPreviewScale(previewPercentNow.current * (e.deltaY > 0 ? .9 : 1.1));
              previewPercentNow.current = next; onPreviewScale?.(next);
            }
          }}><ComponentThumbnail component={comp} components={p.components} row={bag ? 0 : item.row} back={bag ? false : visibleBack(item)} width={fitted(comp).art} {...bag ? {} : { piece: item.id, inputs: item.inputs, parts: faceParts.get(item.id) }} /><strong>{comp.name}{bag && <span className="preview-stack-count" aria-label={bag.infinite ? 'Bag that never runs out' : `Bag holding ${count}`}><ShoppingBag size={11} /> {bag.infinite ? '∞' : count}</span>}{count > 1 && !bag && <span className="preview-stack-count" aria-label={`Stack of ${count}`}><Layers size={11} /> {count}</span>}{comp.kind === 'book' && <span className="preview-stack-count" aria-label={`Page ${item.row + 1} of ${Math.max(1, comp.rows.length)}`}><BookOpen size={11} /> {item.row + 1} / {Math.max(1, comp.rows.length)}</span>}</strong>
            <table className="preview-shortcuts" aria-label="Piece shortcuts"><tbody>
              <tr><th scope="row">Flip</th><td><kbd>F</kbd></td></tr>
              <tr><th scope="row">Rotate −{comp.rotationStep ?? 90}° / +{comp.rotationStep ?? 90}°</th><td><kbd>{comp.kind === 'book' ? 'Shift Q / E' : 'Q / E'}</kbd></td></tr>
              {hasPages(comp) && <tr><th scope="row">{comp.kind === 'book' ? 'Previous / next page' : 'Previous / next face'}</th><td><kbd>{comp.kind === 'book' ? 'Q / E' : 'Shift Q / E'}</kbd></td></tr>}
              <tr><th scope="row">Shuffle / roll</th><td><kbd>R</kbd></td></tr>
              <tr><th scope="row">Stack selection</th><td><kbd>G</kbd></td></tr>
              <tr><th scope="row">Draw cards</th><td><kbd>1–0</kbd></td></tr>
              {count > 1 && <tr><th scope="row">Search stack</th><td><kbd>S</kbd></td></tr>}
              <tr><th scope="row">Lock / unlock</th><td><kbd>L</kbd></td></tr>
              <tr><th scope="row">Lock / unlock order</th><td><kbd>Shift L</kbd></td></tr>
              <tr><th scope="row">Hide / unhide</th><td><kbd>H</kbd></td></tr>
              <tr><th scope="row">Ping for everyone</th><td><kbd>P</kbd></td></tr>
              <tr><th scope="row">Fullscreen preview</th><td><kbd>Z</kbd></td></tr>
              <tr><th scope="row">Hide this preview</th><td><kbd>Alt</kbd></td></tr>
            </tbody></table></div> : null;
        })()}
      </div>
      {p.settings.hands && handVisible && !viewer && currentPlayer && <><PanelSeparator label="Resize hand tray" controls="hand-tray-panel" value={panels.sizes.hand} {...panels.limits.hand} orientation="horizontal" direction={-1} onResize={value => panels.resize('hand', value)} /><div id="hand-tray-panel" className="hand-tray" style={{ height: panels.sizes.hand, minHeight: 0, flex: `0 0 ${panels.sizes.hand}px` }} aria-label={`${currentPlayer.name}'s hand tray`}
        onPointerDown={e => {
          // Box selection in the tray selects hand cards; Shift/Ctrl/Cmd adds them to the selection (table pieces too). A
          // finger never draws a box: it scrolls the tray.
          if (e.button !== 0 || e.pointerType === 'touch' || (e.target as Element).closest('button,[data-hand-id]')) return;
          const ids = e.shiftKey || e.ctrlKey || e.metaKey ? selected : [];
          handMarquee.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, ids };
          handSelectionAnchor.current = undefined;
          setSelected(ids);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e => {
          const box = handMarquee.current;
          if (!box || box.pointer !== e.pointerId) return;
          const rect = boxRect(box.x, box.y, e);
          setMarquee(rect);
          if (rect.width <= 3 && rect.height <= 3) return;
          const ids = held.filter(i => touches(e.currentTarget.querySelector(`[data-hand-id="${CSS.escape(i.id)}"]`), rect)).map(i => i.id);
          setSelected([...new Set([...box.ids, ...ids])]);
        }}
        onPointerUp={e => { if (handMarquee.current?.pointer === e.pointerId) { handMarquee.current = null; setMarquee(undefined); } }}
        onPointerCancel={() => { handMarquee.current = null; setMarquee(undefined); }}>
        <HorizontalScroll target={handScroller} contentClassName="hand-cards" className="hand-cards-scroll" label="Hand cards">{held.length ? held.map(item => {
         const comp = pieceComp(item)!;
          const draggingIds = carried;
          const remaining = held.filter(i => !draggingIds.includes(i.id));
          return <div key={item.id} className={`hand-entry ${draggingIds.includes(item.id) ? 'hand-drag-source' : ''} ${insertion !== undefined && remaining[insertion]?.id === item.id ? 'hand-insert-before' : ''}`}><button data-hand-id={item.id} onContextMenu={e => openPieceMenu(e, item)} aria-pressed={selected.includes(item.id)} className={`hand-card ${selected.includes(item.id) ? 'hand-selected' : ''}`} title="Drag onto the table to play or onto another card to reorder" aria-label={`Drag ${comp.name} to the table or reorder it in hand`} onClick={e => selectHeld(item.id, e)} onPointerEnter={e => enterPiece(e, item.id)} onPointerLeave={leavePiece} onFocus={() => { setHovered(item.id); setPreviewItem(item.id); }} onBlur={() => { setHovered(undefined); setPreviewItem(undefined); }} onPointerDown={e => {
            if (e.button === 2) { openPieceMenu(e, item); return; }
            if (e.button !== 0) return;
            handClickSuppressed.current = false;
            handGesture.current = { pointer: e.pointerId, id: item.id, x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
            // Held still, a finger opens the card's actions (a swipe sideways scrolls the hand: see .hand-card's touch-action).
            longPress.current?.();
            const id = item.id;
            longPress.current = watchLongPress(e, at => touchActions.current.holdCard(id, at));
          }} onPointerMove={e => {
            const g = handGesture.current;
            if (g && g.pointer === e.pointerId && (g.carry || movedPast(g, { x: e.clientX, y: e.clientY }, e.pointerType))) {
              handClickSuppressed.current = true;
              g.carry ??= carry(item, g.x, g.y);
              moveCarry(item, g.carry, e.clientX, e.clientY, e.altKey);
            }
          }} onPointerCancel={() => { handGesture.current = null; endCarry(); }} onPointerUp={e => {
            const g = handGesture.current;
            if (!g || g.pointer !== e.pointerId) return;
            handGesture.current = null; endCarry();
            if (!movedPast(g, { x: e.clientX, y: e.clientY }, e.pointerType) || !g.carry) {
              // A finger's double tap turns the card over, as a double click does.
              const tap = { id: `hand:${item.id}`, time: e.timeStamp, x: e.clientX, y: e.clientY };
              if (e.pointerType !== 'mouse' && !g.carry && isDoubleTap(lastTap.current, tap)) {
                lastTap.current = undefined;
                if (comp.flippable) void dispatch({ type: 'transform', ids: [item.id], flip: true });
              } else if (e.pointerType !== 'mouse') lastTap.current = tap;
              return;
            }
            const drag = g.carry, point = worldPoint(e.clientX, e.clientY);
            dropCarried(carriedPieces(drag.cards, drag.positions), e.clientX, e.clientY, e.altKey, { x: point.x - drag.startWorld.x, y: point.y - drag.startWorld.y });
          }} onDoubleClick={e => { e.stopPropagation(); if (comp.flippable && lastPointerType.current === 'mouse') void dispatch({ type: 'transform', ids: [item.id], flip: true }); }}
            onKeyDown={e => {
              if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
              const ids = held.map(i => i.id), index = ids.indexOf(item.id), offset = e.key === 'ArrowLeft' ? -1 : 1;
              if (index + offset < 0 || index + offset >= ids.length) return;
              e.preventDefault(); e.stopPropagation();
              [ids[index], ids[index + offset]] = [ids[index + offset], ids[index]];
              dispatch({ type: 'reorderHand', ids, playerId: actor });
            }}>
            <ComponentThumbnail component={comp} components={p.components} row={item.row} back={item.flipped} height={handCardHeight} piece={item.id} inputs={item.inputs} parts={faceParts.get(item.id)} /><span>Drag to play</span>
            {selected.includes(item.id) && <HandOrderBadge plan={plan} id={item.id} />}</button></div>;
        }) : <div className="empty-hand"><Copy size={20} /><span>Drag pieces here to take them into your hand.</span></div>}
        {insertion !== undefined && insertion === held.filter(i => !carried.includes(i.id)).length && <div className="hand-insert-end" aria-label="Insert at end of hand" />}
        </HorizontalScroll>
      </div><HorizontalScroll contentClassName="hand-toolbar" label="Hand actions">{handActions()}</HorizontalScroll></>}
      {handDrag && !handTarget && (() => {
        const item = p.instances.find(i => i.id === handDrag.id);
        const comp = p.components.find(c => c.id === item?.componentId);
        return item && comp ? <div className="hand-drag-preview" style={{ left: cssPx(handDrag.x), top: cssPx(handDrag.y) }} aria-hidden="true"><ComponentThumbnail component={comp} components={p.components} row={item.row} back={item.flipped} hidden={!!item.holder && item.holder !== actor && comp.hideInHand} height={handCardHeight} piece={item.id} inputs={item.inputs} parts={faceParts.get(item.id)} />
          {(handDrag.count ?? 1) > 1 && <span className="hand-drag-count">{handDrag.count}</span>}</div> : null;
      })()}
      <footer className="table-status"><span>{p.instances.filter(item => !item.empty).length} pieces on the table</span><span>{snappingGrids ? `Snapping to ${snappingGrids === 1 ? grids.find(grid => grid.snap)!.name : `${snappingGrids} grids`}` : 'Free movement'}<span className="status-divider">/</span>{p.players.length} players<span className="status-divider">/</span>2D playground</span></footer>
    </section>
    {createPortal(<>
      {handTarget && (() => {
        const handDrop = handTarget;
        const item = p.instances.find(i => i.id === handDrop.ids[0]);
        const comp = p.components.find(c => c.id === item?.componentId);
        const player = p.players.find(player => player.id === handDrop.playerId);
        if (!item || !comp || !player) return null;
        return <div className="hand-drag-preview mini-drop-preview" aria-hidden="true" style={{ left: cssPx(handDrop.x), top: cssPx(handDrop.y), transform: `translate(-50%, -50%) rotate(${camera + player.rotation}deg) scale(${zoom})` }}>
          <ComponentThumbnail component={comp} components={p.components} row={item.row} back={visibleBack(item)} hidden={player.id === actor ? !!player.tableHandHidden : comp.hideInHand} width={44} piece={item.id} inputs={item.inputs} parts={faceParts.get(item.id)} />
          {handDrop.ids.length > 1 && <span className="mini-drop-count">{handDrop.ids.length}</span>}
        </div>;
      })()}
      <DragOverlays pieces={handTarget ? NO_PIECES : topPieces.filter(i => preview[i.id])} positions={dragPositions} pieceComp={pieceComp} components={p.components} faceParts={faceParts}
        stackSize={item => item.stack ? table.stacks.get(item.stack)?.length ?? 1 : 1} bagLook={bagLook}
        viewport={viewport} pan={pan} zoom={zoom} camera={camera} />
      {marquee && <div className="selection-marquee" style={{ left: cssPx(marquee.x), top: cssPx(marquee.y), width: cssPx(marquee.width), height: cssPx(marquee.height) }} />}
      {handDrop && !(handDrop.blocked && dropHint) && <div className={`stack-drop-hint hand-drop-hint${handDrop.blocked ? ' hand-drop-blocked-hint' : ''}`} role="status" style={{ left: Math.min(cssPx(handDrop.x) + 18, cssPx(window.innerWidth) - 285), top: Math.max(12, cssPx(handDrop.y) - 62) }}>
        <strong>{handDrop.blocked ? `Can't go into ${p.players.find(player => player.id === handDrop.playerId)?.name ?? 'this'}'s hand` : 'Release to insert into hand'}</strong>
        <span>{handDrop.blocked ? `${handDrop.blocked} Release to drop it on the table.` : `Position ${handDrop.index + 1} · Hold Alt to place on table instead`}</span>
      </div>}
      {dropHint && <DropHintBox pointer={dragPointer} bypassed={altDown} />}
    </>, document.body)}
    {inspectorVisible && <PanelSeparator label="Resize table inspector" controls="playground-inspector-panel" value={panels.sizes.playgroundInspector} {...panels.limits.playgroundInspector} direction={-1} onResize={value => panels.resize('playgroundInspector', value)} />}
    <aside id="playground-inspector-panel" className="inspector playground-inspector" style={{ width: panels.sizes.playgroundInspector, minWidth: 0, flex: `0 0 ${panels.sizes.playgroundInspector}px` }} hidden={!inspectorVisible}>
      {tool === 'grid' ? <div className="inspector-scroll"><GridEditor grids={shownGrids} selected={editedGrid} onSelect={setGridId} point={gridPoint} onSelectPoint={setGridPoint}
        actions={tableGridActions} disabled={viewer} tags={gridTags} onDone={() => setTool('select')} /></div> : <>
      <HorizontalScroll contentClassName="inspector-tabs" label="Table inspector tabs"><button className={panel === 'selection' ? 'active' : ''} onClick={() => setPanel('selection')}><MousePointer2 size={14} /> Selection</button>{gameMaster && <button className={`gm-tab${panel === 'table' ? ' active' : ''}`} title="The table settings (game master mode)" onClick={() => setPanel('table')}><Settings2 size={14} /> Table</button>}<button className={panel === 'players' ? 'active' : ''} onClick={() => setPanel('players')}><Users size={14} /> Players <span>{p.players.length}</span></button></HorizontalScroll>
      <div className="inspector-scroll">{panel === 'players' ? <>
        <div className="inspector-section"><div className="section-title"><h3>Around the table</h3><span className="pill">{online ? viewer ? 'Watching' : 'Live' : 'Hotseat'}</span></div>
          <p className="help-text">{online ? viewer ? 'You are watching. Pick an empty seat to start playing.' : 'Switch to any empty seat, or leave yours to watch.' : `No fixed player limit. Add seats for everyone sharing this screen.${p.settings.turns ? ' With the turn tracker on, the screen follows the turn: switching to a seat gives it the turn.' : ''}`}</p>
          <div className="player-list">{p.players.map((player, index) => <div key={player.id} data-player-row={player.id}
            className={`player-row ${actor === player.id ? 'active' : ''}${playerDrag === player.id ? ' player-dragging' : ''}${playerDrop?.id === player.id ? ` player-drop-${playerDrop.position}` : ''}`}
            onDragOver={e => {
              if (!playerDrag || playerDrag === player.id) return;
              e.preventDefault(); e.dataTransfer.dropEffect = 'move';
              const rect = e.currentTarget.getBoundingClientRect();
              setPlayerDrop({ id: player.id, position: e.clientY < rect.top + rect.height / 2 ? 'before' : 'after' });
            }}
            onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setPlayerDrop(undefined); }}
            onDrop={e => {
              if (!playerDrag) return;
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              movePlayer(playerDrag, player.id, e.clientY < rect.top + rect.height / 2 ? 'before' : 'after');
              setPlayerDrag(undefined); setPlayerDrop(undefined);
            }}>
            {gameMaster && <button className="icon-button player-reorder" draggable aria-label={`Reorder ${player.name}`} title="Drag to reorder; use Up/Down arrows when focused (game master mode)"
              onDragStart={e => { e.dataTransfer.setData('text/plain', player.id); e.dataTransfer.effectAllowed = 'move'; setPlayerDrag(player.id); }}
              onDragEnd={() => { setPlayerDrag(undefined); setPlayerDrop(undefined); }}
              onKeyDown={e => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                const target = p.players[index + (e.key === 'ArrowUp' ? -1 : 1)];
                if (target) movePlayer(player.id, target.id, e.key === 'ArrowUp' ? 'before' : 'after');
              }}><GripVertical size={14} /></button>}
            <button onClick={() => onSwitch(player)}><span className="mini-avatar" style={{ background: player.color }}>{player.name[0]}</span><span><span className="player-row-name">{player.name}{actor === player.id && <YouTag />}{online && player.gameMaster && <span className="gm-tag" title="Game master: may use game master mode">GM</span>}</span><small>{p.settings.turns && turnPlayer?.id === player.id ? 'Current turn · ' : ''}{seatStatus(player)}</small></span></button>
            {online && player.owner && player.owner !== owner && seatCamera(player, remoteCursors) && <button className={`icon-button follow-camera${following === player.id ? ' active' : ''}`}
              aria-pressed={following === player.id} aria-label={following === player.id ? `Stop following ${player.name}'s camera` : `Follow ${player.name}'s camera`}
              title={following === player.id ? 'Stop following: move the camera yourself again' : `See what ${player.name} sees: your camera follows theirs until you move it`}
              onClick={() => setFollowing(following === player.id ? undefined : player.id)}><Video size={14} /></button>}
            {canEditSeat(player) && <button className={`icon-button${seatOverride(player) ? ' gm-override' : ''}`} title={seatOverride(player) ? `Edit ${player.name} (game master override)` : `Edit ${player.name}`} aria-label={`Edit ${player.name}`} onClick={() => selectSeat(player)}><Settings2 size={14} /></button>}
          </div>)}</div>
          {(!viewer || host) && <button className="button full" onClick={() => {
            const first = !online && !p.players.length;
            setSeatEditor({ id: uid('player'), owner: online ? '' : owner, name: (first && defaultSeat?.name) || `Player ${p.players.length + 1}`,
              color: first && defaultSeat ? defaultSeat.color : ['#b7cc91', '#ce9e7b', '#93b9ce', '#c4a4d5'][p.players.length % 4], ...nextSeatPlacement(p.players) });
          }}><Plus size={15} /> {online ? 'Add empty seat' : 'Add hotseat player'}</button>}
          {online && (viewer ? onNewSeat && <button className="button full primary" onClick={onNewSeat}><Plus size={15} /> Take a new seat</button>
            : onWatch && <button className="button full" onClick={onWatch}><Eye size={15} /> Leave seat and watch</button>)}
        </div>
      </> : panel === 'selection' ? <>
        {selectedSeat ? <SeatInspector key={selectedSeat.id} player={selectedSeat} active={selectedSeat.id === actor} nameLocked={online && !!selectedSeat.owner} editable={canEditSeat(selectedSeat)} override={seatOverride(selectedSeat)}
          gameMasterMark={online && host && selectedSeat.owner !== owner ? on => dispatch({ type: 'player', player: { ...selectedSeat, gameMaster: on || undefined } }) : undefined}
          held={p.instances.filter(i => i.holder === selectedSeat.id).length}
          onChange={patch => dispatch({ type: 'player', player: { ...selectedSeat, ...patch } })}
          onClose={() => setSelectedSeatId(undefined)}
          onRemove={() => setRemovingSeat(selectedSeat)}
          actions={<div className="seat-hand-actions" role="toolbar" aria-label={`${selectedSeat.name}'s hand actions`}>{handActions(selectedSeat)}</div>} /> :
        piece && c ? <div className="inspector-section selected-inspector"><div className="section-title"><h3>{items.length > 1 ? 'Stack selected' : `${selected.length > 1 ? selected.length + ' pieces' : piece.empty ? 'Empty piece' : 'Component'} selected`}</h3><button className="icon-button" title="Deselect" onClick={() => setSelected([])}><X size={14} /></button></div>
          <div className="selected-component"><ComponentThumbnail component={c} components={p.components} row={piece.row} back={visibleBack(piece)} width={52} piece={piece.id} inputs={piece.inputs}
            parts={piece.empty || piece.combine ? compositeOf(piece) : undefined} /><div><strong>{selected.length > 1 ? `${selected.length} pieces selected` : piece.empty ? piece.empty.name : c.name}</strong>
            <small>{items.length > 1 ? `${items.length} in stack` : piece.empty ? `empty piece, holds ${(family.children.get(piece.id)?.length ?? 0) + (piece.carried?.length ?? 0)}` : c.kind}</small>
            {!piece.empty && <button className="text-button" onClick={() => onEdit(c.id, pieceVariant(piece, c))}>Edit design <ChevronRight size={12} /></button>}</div></div>
          {viewer ? <div className="viewer-inspect">
            <p className="viewer-note" role="note"><Eye size={14} /> You are watching. Inspect freely; take a seat in Players to move or change pieces.</p>
            <div className="stack-actions"><button className="button" {...available(onTable, focusSelection)}><Focus size={14} /> Focus</button>
              {items.length > 1 && <button className="button" title="Search stack (S)" onClick={() => setSearch(items.map(i => i.id))}><Search size={14} /> Search stack</button>}</div>
          </div> : <>
          {hasPages(c) && <p className="page-status" role="status">{c.kind === 'book' ? 'Page' : 'Face'} {piece.row + 1} of {Math.max(1, c.rows.length)}</p>}
          {/* Rotation first, then what this piece or stack can do, then the general actions. Actions that don't apply are left out. */}
          <div className="action-grid">{actionButtons(piece, c)}</div>
          {piece.locked && !ownLockCovers && <p className="help-text">Held in place by a locked piece holding it. Unlock that piece to move it.</p>}
          {piece.orderLocked && !ownOrderCovers && <p className="help-text">Kept in its place in the order by a piece holding it. Unlock that piece’s order to reorder it.</p>}
          {p.players.length > 0 && <AccessControls name="piece" kinds={tablePieces.length ? ['hide', 'lock', 'orderLock'] : ['lock', 'orderLock']} players={p.players} seat={seat}
            scopes={pieceScopes} disabled={viewer ? 'Take a seat to change who it’s hidden from or locked for. Viewers can only look.' : masterOnly} onChange={setPieceScope} />}
          {selectionStack && <TagFilterEditor collapsible="stack-filter" label="Stack filter" filter={stackFilterOf(p, selectionStack)} suggestions={stackTags} disabled={viewer}
            hint="Which pieces may join this stack, by their components' stack tags (Behavior tab). A new stack takes every tag its pieces share."
            onChange={filter => void dispatch({ type: 'setStackFilter', stackId: selectionStack, filter })} />}
          {selectionStack && <Toggle label="Show the other side when searching" description="Search stack (S) shows its flippable pieces turned over; the stack stays as it is"
            checked={stackSearchFlipOf(p, selectionStack)} disabled={viewer} onChange={flip => void dispatch({ type: 'setStackSearchFlip', stackId: selectionStack, flip })} />}
          <div className="field-grid">
            <NumberField deferred label="Rotation" value={piece.rotation} mixed={selectedPieces.some(i => i.rotation !== piece.rotation)}
              onChange={rotation => dispatch({ type: 'move', ids: selectedPieces.map(i => i.id), patch: { rotation: ((rotation % 360) + 360) % 360 } })} />
            <NumberField deferred label="Scale" value={piece.scale} mixed={selectedPieces.some(i => i.scale !== piece.scale)} min={MIN_PIECE_SCALE} max={5} step={.1}
              onChange={scale => dispatch({ type: 'move', ids: selectedPieces.map(i => i.id), patch: { scale } })} />
          </div>
          {/* What the pieces hold (see src/pieceFamilies.ts): pieces in hands hold nothing of their own here. */}
          <PieceFamilySettings project={p} pieces={selectedPieces.filter(i => !i.holder)} disabled={viewer} dispatch={dispatch} />
          {unwrapIds.length > 0 && <div className="stack-actions"><button className="button" {...available(unwrapHeld, unwrapSelected)}><Ungroup size={14} /> {unwrapIds.every(id => family.byId.get(id)?.empty) ? 'Unwrap' : 'Take out what it holds'}</button></div>}
          </>}
          {/* Ids for scripts and the CLI, out of the way until needed; open or closed, it stays so across selections. */}
          <details className="debug-info" open={debugOpen} onToggle={event => setDebugOpen(event.currentTarget.open)}>
            <summary>Scripting</summary>
            <PieceIds ids={selected} stack={selectionStack} notify={notify} />
          </details>
        </div>
        : slotRecord ? <div className="inspector-section selected-inspector">
          <div className="section-title"><h3>Empty persistent stack</h3><button className="icon-button" aria-label="Clear selection" onClick={() => setSelectedSlot(undefined)}><X size={15} /></button></div>
          <p className="help-text">Drop pieces here to fill it. Drag it to move it.</p>
          <TagFilterEditor collapsible="stack-filter" label="Stack filter" filter={stackFilterOf(p, slotRecord.id)} suggestions={stackTags} disabled={viewer}
            hint="Which pieces may join this stack, by their components' stack tags (Behavior tab)."
            onChange={filter => void dispatch({ type: 'setStackFilter', stackId: slotRecord.id, filter })} />
          <Toggle label="Show the other side when searching" description="Search stack (S) shows its flippable pieces turned over; the stack stays as it is"
            checked={stackSearchFlipOf(p, slotRecord.id)} disabled={viewer} onChange={flip => void dispatch({ type: 'setStackSearchFlip', stackId: slotRecord.id, flip })} />
          {!viewer && <div className="action-grid"><button className="danger" onClick={() => { void dispatch({ type: 'unpersistStack', stackId: slotRecord.id }); setSelectedSlot(undefined); }}><Trash2 size={17} /><span>Remove stack</span></button></div>}
        </div> : <div className="inspector-section table-intro"><div className="intro-icon"><MousePointer2 size={23} /></div><h3>No component selected</h3><p>Select a component on the table or in your hand to see its settings and actions.</p></div>}
      </> : <>
        <fieldset className="inspector-section table-settings" disabled={viewer}><div className="section-title"><h3>Table settings</h3>
          {onProjectSettings ? <button type="button" className="text-button" title="Everything set for the project: name, icon, status, table and scripts" onClick={onProjectSettings}><Settings2 size={13} /> All settings</button> : <Settings2 size={14} />}</div>
          <div className="grid-summary"><span>{grids.length ? `${grids.length} ${grids.length === 1 ? 'grid' : 'grids'}: ${grids.map(grid => grid.name).join(', ')}` : 'No grids'}<small>{snappingGrids ? `${snappingGrids} snapping` : 'Pieces move freely'}</small></span>
            <button type="button" className="button" onClick={() => { setTool('grid'); onShowInspector(); }}><Grid2X2 size={14} /> Edit grids</button></div>
          <Toggle label="Player hands" description="Keep a little mystery" checked={p.settings.hands} onChange={hands => dispatch({ type: 'settings', patch: { hands } })} />
          {/* At a shared screen the turn starts with the seat playing there, since the screen follows the turn. */}
          <Toggle label="Turn tracker" checked={p.settings.turns} onChange={turns => {
            const seat = p.players.findIndex(player => player.id === actor);
            dispatch({ type: 'settings', patch: turns && !online && seat >= 0 ? { turns, turn: seat } : { turns } });
          }} />
          {/* Off, only game master mode locks, order locks or hides pieces and groups. */}
          <PlayerPermissions lock={playersMay(p.settings, 'lock')} orderLock={playersMay(p.settings, 'orderLock')} hide={playersMay(p.settings, 'hide')}
            onChange={(kind, on) => dispatch({ type: 'settings', patch: { [PLAYERS_MAY[kind]]: on } })} />
          <Toggle label="Players can edit scripts" description="Every player gets the Scripting menu (scripts, memory, data sources, AI); otherwise only game master mode does"
            checked={!!p.settings.scriptEditing} onChange={scriptEditing => dispatch({ type: 'settings', patch: { scriptEditing } })} />
          {scriptsMention(p.scripts, 'update') && <NumberField deferred label="Script update every (s)" hint="How often the scripts' update(dt) runs while players are at the table." value={p.settings.updateInterval ?? 1} min={.1} max={3600} step={.1}
            onChange={updateInterval => dispatch({ type: 'settings', patch: { updateInterval } })} />}
          {p.settings.turns && <div className="turn-tracker"><span>UP NEXT</span><strong>{turnPlayer?.name ?? 'Add a player'}</strong><button className="button full primary" {...available(turnLock, endTurn)}>End turn <ChevronRight size={15} /></button></div>}
        </fieldset>
        <div className="inspector-section"><div className="section-title"><h3>Around the table</h3><button className="text-button" onClick={() => setPanel('players')}>Manage</button></div>
          <div className="avatar-stack">{p.players.slice(0, 7).map(player => <button key={player.id} title={player.name} onClick={() => onSwitch(player)} style={{ background: player.color }}>{player.name[0]}</button>)}<button className="add-avatar" aria-label="Manage players" onClick={() => setPanel('players')}><Plus size={14} /></button></div>
          <p className="help-text">{p.players.length} players. One shared imagination.</p>
        </div>
        <div className="table-tip"><span>MADE FOR THE MESSY MIDDLE</span><p>Try a rule. Break a rule.<br />Make something worth playing.</p><span className="tip-sparkle">✳</span></div>
      </>}</div></>}
    </aside>
    {search && <StackSearch items={searchedItems} components={p.components} previewScale={previewScale} componentOf={pieceComp} viewer={viewer} drawable={!!currentPlayer && p.settings.hands} actor={actor} dispatch={dispatch}
      flipAll={!searchedItems[0]?.stack || stackSearchFlipOf(p, searchedItems[0].stack)} onClose={() => setSearch(undefined)}
      onFlipAll={viewer || !searchedItems[0]?.stack ? undefined : flip => dispatch({ type: 'setStackSearchFlip', stackId: searchedItems[0].stack!, flip })} />}
    {removingSeat && <Modal title={`Remove ${removingSeat.name}?`} subtitle={`The seat is removed from the table. ${(() => { const n = p.instances.filter(i => i.holder === removingSeat.id).length; return n ? `Its ${n} held ${n === 1 ? 'piece is' : 'pieces are'} spread on the table where the seat was. ` : ''; })()}${seatOverride(removingSeat) ? `Game master override: this seat is normally ${removingSeat.name}'s to remove. ` : ''}This also clears undo history.`} onClose={() => setRemovingSeat(undefined)}>
      <div className="modal-actions"><button className="button" onClick={() => setRemovingSeat(undefined)}>Cancel</button><button className="button danger" onClick={() => { const id = removingSeat.id; void dispatch({ type: 'removePlayer', playerId: id }).then(ok => { if (ok) { setSelectedSeatId(seat => seat === id ? undefined : seat); setRemovingSeat(undefined); } }); }}>Remove seat</button></div>
    </Modal>}
    {menuFits && piece && c && <PieceContextMenu key={`${contextMenu!.x},${contextMenu!.y}`} x={contextMenu!.x} y={contextMenu!.y} onClose={() => setContextMenu(undefined)}
      title={wholeStack ? `${c.name} · stack of ${items.length}` : selected.length > 1 ? `${selected.length} pieces` : c.name}>
      {viewer ? <>
        <button {...available(onTable, focusSelection)}><Focus size={17} /><span>Focus<kbd>Shift F</kbd></span></button>
        {fullscreenButton(piece)}
        {items.length > 1 && <button onClick={() => setSearch(items.map(i => i.id))}><Search size={17} /><span>Search stack<kbd>S</kbd></span></button>}
      </> : actionButtons(piece, c)}
    </PieceContextMenu>}
    {fullscreenItem && fullscreenComponent && <PiecePreview key={fullscreenItem.id} {...(() => {
      // A bag shows full screen as itself.
      const bag = !fullscreenItem.holder ? bagLook(fullscreenItem.stack) : undefined;
      if (bag) return { item: { ...fullscreenItem, row: 0, flipped: false, stackReversed: false, inputs: undefined }, component: bag.component };
      // A combined piece (and an empty one) shows with all it holds, as the selection's picture does, and turns over as one.
      const whole = fullscreenItem.empty || fullscreenItem.combine;
      return { item: fullscreenItem, component: fullscreenComponent, ...whole ? { parts: compositeOf(fullscreenItem), flippedParts: compositeOf(fullscreenItem, [], true) } : {} };
    })()} components={p.components} actor={actor} viewer={viewer} pointer={fullscreen?.pointer} stackCount={fullscreenItem.stack ? stackMembers(p, fullscreenItem).length : 1} onClose={closeFullscreen} />}
    {seatEditor && <Modal title="A seat at the table" subtitle="Your name, your color, your little corner of the world." onClose={() => setSeatEditor(undefined)}>
      <form className="seat-form" onSubmit={e => { e.preventDefault(); dispatch({ type: 'player', player: seatEditor }); setSeatEditor(undefined); }}>
        <Field label="Player name"><input required maxLength={50} value={seatEditor.name} onChange={e => setSeatEditor({ ...seatEditor, name: e.target.value })} /></Field>
        <ColorField label="Player color" value={seatEditor.color} onChange={color => setSeatEditor({ ...seatEditor, color })} />
        <div className="field-grid"><NumberField label="Seat X" value={seatEditor.x} onChange={x => setSeatEditor({ ...seatEditor, x })} /><NumberField label="Seat Y" value={seatEditor.y} onChange={y => setSeatEditor({ ...seatEditor, y })} /></div>
        <NumberField label="Seat rotation" value={seatEditor.rotation} onChange={rotation => setSeatEditor({ ...seatEditor, rotation })} />
        <p className="help-text">Seats and hands persist with the playground. {online ? 'In live rooms a seat is freed when its player leaves; anyone can take an empty seat.' : 'Online players can take these seats when you host the table.'}</p>
        <div className="modal-actions"><button className="button primary" type="submit">Save seat</button></div>
      </form>
    </Modal>}
  </div>;
}

function SeatInspector({ player, active, nameLocked = false, editable, override = false, gameMasterMark, held, actions, onChange, onClose, onRemove }: {
  player: Player; active: boolean; editable: boolean;
  /** Online, a claimed seat shows its player's profile name, which only that player can change (in Settings). */
  nameLocked?: boolean;
  /** Changes here are a game master's override of another seat. */
  override?: boolean;
  /** The host marks (or unmarks) the seat as a game master's. */
  gameMasterMark?: (on: boolean) => void;
  held: number; actions: React.ReactNode;
  onChange: (patch: Partial<Player>) => void; onClose: () => void; onRemove: () => void;
}) {
  const [name, setName] = useState(player.name);
  const cancelName = useRef(false);
  useEffect(() => setName(player.name), [player.name]);
  const commitName = () => {
    const next = name.trim();
    if (!nameLocked && !cancelName.current && next && next !== player.name) onChange({ name: next }); else setName(player.name);
    cancelName.current = false;
  };
  return <div className="inspector-section selected-inspector seat-inspector">
    <div className="section-title"><h3>Seat selected</h3><button className="icon-button" title="Deselect" aria-label="Deselect seat" onClick={onClose}><X size={14} /></button></div>
    <div className="selected-component"><span className="mini-avatar seat-avatar" style={{ background: player.color }}>{player.name[0]}</span><div><strong>{player.name}{active && <YouTag />}</strong><small>{active ? 'Active seat' : editable ? `${held} in hand` : 'Remote player'}</small></div></div>
        {actions}
    {override && <p className="gm-override-note" role="note">Game master override: you are changing {player.name}'s seat, which is normally theirs to change.</p>}
    {gameMasterMark && <Toggle label="Game master" description="Whoever plays this seat may use game master mode (Actions menu): see hidden pieces and change other seats and scripts"
      checked={!!player.gameMaster} onChange={gameMasterMark} />}
    <fieldset className={`seat-fields${override ? ' gm-override' : ''}`} disabled={!editable}>
      <Field label="Player name"><input required maxLength={50} value={name} readOnly={nameLocked} title={nameLocked ? (active ? 'Change your name in Settings.' : 'Each player sets their own name in Settings.') : undefined}
        onChange={e => setName(e.target.value)} onBlur={commitName}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') { cancelName.current = true; e.currentTarget.blur(); } }} /></Field>
      {nameLocked && editable && <p className="help-text">{active ? 'Your seat uses your profile name. Change it in Settings.' : "This seat uses its player's profile name."}</p>}
      <ColorField deferred label="Player color" value={player.color} onChange={color => onChange({ color })} />
      <div className="field-grid"><NumberField deferred label="Seat X" value={player.x} onChange={x => onChange({ x })} /><NumberField deferred label="Seat Y" value={player.y} onChange={y => onChange({ y })} /></div>
      <NumberField deferred label="Seat rotation" value={player.rotation} onChange={rotation => onChange({ rotation })} />
    </fieldset>
    {!editable && <p className="help-text">Only this seat's owner can change its settings.</p>}
    {editable && <button className={`button danger full${override ? ' gm-override' : ''}`} onClick={onRemove}><Trash2 size={14} /> Remove seat</button>}
  </div>;
}

function YouTag() {
  return <span className="you-tag" title="This is your seat">You</span>;
}

/** A three-line stack glyph highlighting where a piece lands; crossed out when the selection can't be stacked. */
/**
 * Where a card of your hand lands if the selection it's in is stacked (see stackPlan), as table pieces show it: its place
 * in the stack, at its top-left corner. `zoom` keeps it the table badges' screen size in a table hand.
 */
function HandOrderBadge({ plan, id, zoom = 1 }: { plan?: { units: string[]; error?: string }; id: string; zoom?: number }) {
  const index = plan ? plan.units.indexOf(id) : -1;
  if (!plan || index < 0) return null;
  const slot = stackSlot(index, plan.units.length);
  return <span className={`stack-order-badge hand-order-badge ${plan.error ? 'blocked' : ''}`} data-testid="stack-order" data-slot={slot} style={{ '--piece-zoom': zoom } as React.CSSProperties}
    title={plan.error ? `Can't stack: ${plan.error}` : `Stacked ${slot === 'bottom' ? 'at the bottom' : slot === 'top' ? 'on top' : 'in the middle'} (${index + 1} of ${plan.units.length})`}>
    <b>{index + 1}</b><StackSlotIcon slot={slot} blocked={!!plan.error} />
  </span>;
}
function StackSlotIcon({ slot, blocked = false }: { slot?: 'bottom' | 'middle' | 'top'; blocked?: boolean }) {
  return <svg className="stack-slot-icon" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none" strokeWidth="2" strokeLinecap="round">
    {(['top', 'middle', 'bottom'] as const).map((line, index) => <line key={line} className={slot === line ? 'on' : ''} x1="2.5" x2="11.5" y1={3 + index * 4} y2={3 + index * 4} />)}
    {blocked && <line className="cross" x1="2" y1="12" x2="12" y2="2" />}
  </svg>;
}

/** Shows the zoom level, coalescing rapid wheel zooming: repainting the label re-layerizes the whole table. */
function ZoomPercent({ zoom }: { zoom: number }) {
  const [shown, setShown] = useState(zoom);
  const updatedAt = useRef(0);
  useEffect(() => {
    const show = () => { updatedAt.current = performance.now(); setShown(zoom); };
    const wait = updatedAt.current + 150 - performance.now();
    if (wait <= 0) { show(); return; }
    const timer = setTimeout(show, wait);
    return () => clearTimeout(timer);
  }, [zoom]);
  return <>{Math.round(shown * 100)}%</>;
}

type PieceEvents = {
  start: (event: React.PointerEvent, item: Instance) => void; enter: (event: React.PointerEvent, id: string) => void; leave: (event: React.PointerEvent) => void;
  focus: (id: string) => void; blur: () => void; select: (item: Instance, extend: boolean, command: boolean) => void;
  /** Draws the piece into your hand; returns false when the piece can't be used. */
  draw: (item: Instance, component: Component) => boolean;
  /** Opens the piece's context menu (right click). */
  menu: (event: React.MouseEvent, item: Instance) => void;
};
type TablePieceProps = {
  item: Instance; component: Component; components: Component[]; zIndex: number; count: number;
  /** What it draws over its face as one piece with it (see faceParts). */
  parts?: FacePart[];
  /** Being dragged: it stays where it was, unseen, while its DragOverlay follows the pointer. */
  dragging: boolean;
  selected: boolean; hovered: boolean; dropTarget: boolean; rollingRow?: number; shuffling?: boolean; pressed?: boolean;
  /** The colour of the seat that pinged the piece last (it pulses when pinged). */
  pingColor?: string;
  /** The latest ping was for other seats: it doesn't pulse here. */
  pingHidden?: boolean;
  /** Who the piece is hidden from, when hidden pieces are shown; `hiddenFromYou` fades it. */
  hiddenLabel?: string; hiddenFromYou?: boolean;
  /** In a persistent stack, which keeps its label (with a pin) even with one piece. */
  persistent?: boolean;
  /** The top piece of a bag: the bag shows instead (its art, turn and size), with how many it holds (∞ when infinite). */
  bag?: BagLook;
  /** The table zoom times the piece's scale; only set for selected, hovered and drop-target pieces, whose order badge
   * and outline keep a constant screen size. */
  pieceZoom?: number;
  /** For stacks, books and selected pieces: the piece's rotation on screen (with the camera's), so its labels and selection
   * badge stay upright, at its screen-bottom edge and screen top-left corner. */
  labelAngle?: number;
  /** How its labels show: in full, just their icons, as dots or not at all, as it gets small on screen next to them. */
  labelMode?: LabelMode;
  badgeIndex: number; badgeTotal: number; badgeError?: string; events: React.RefObject<PieceEvents>;
  /** The input field of this piece being typed into, if any. */
  editing?: FieldEditing;
  /** The zoom its clip margin is for (see useClipMargin). */
  clipZoom: Live<number>;
  /** The zoom its labels, grids and pings keep their size on screen at (see useDrawnZoom). */
  drawnZoom: Live<number>;
  /** The part of the table that pieces draw their faces in (see useFarFace). */
  drawnArea: Live<TableBox>;
};
/** Other players' cursors on the table, in their seats' colours (a viewer's in grey), the same size at any zoom. */
const PlayerCursors = memo(function PlayerCursors({ cursors, zoom, camera, names }: {
  cursors: ReturnType<typeof seatedCursors>; zoom: number; camera: number; names: boolean;
}) {
  return <div className="player-cursors" aria-hidden="true">{cursors.map(({ cursor, player }) => {
    const color = player?.color ?? '#8a9286', name = player?.name ?? 'Viewer';
    return <div key={cursor.identity} className="player-cursor" data-cursor-player={player?.id ?? ''}
      style={{ left: cursor.x, top: cursor.y, transform: `rotate(${-camera}deg) scale(${1 / zoom})`, '--cursor-color': color, '--cursor-ink': readableInk(color) } as React.CSSProperties}>
      <svg width="20" height="22" viewBox="0 0 20 22"><path d="M2 1.5 L2 18 L6.6 13.8 L9.6 20.5 L12.6 19.2 L9.7 12.6 L16 12.4 Z" /></svg>
      {names && <span className="player-cursor-name">{name}</span>}
    </div>;
  })}</div>;
});
/** Black or white, whichever reads better on a colour (#rrggbb, with or without alpha). */
function readableInk(color: string) {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color);
  if (!match) return '#ffffff';
  const [r, g, b] = match.slice(1).map(part => parseInt(part, 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? '#1d2a22' : '#ffffff';
}

const TablePiece = memo(function TablePiece({ item, component: piece, components, zIndex, count, bag, parts, selected, hovered, dragging, dropTarget, rollingRow, shuffling, persistent, pressed, pingColor, pingHidden, hiddenLabel, hiddenFromYou, pieceZoom, labelAngle, labelMode = 'full', badgeIndex, badgeTotal, badgeError, events, editing, clipZoom, drawnZoom, drawnArea }: TablePieceProps) {
  const slot = badgeIndex >= 0 ? stackSlot(badgeIndex, badgeTotal) : undefined;
  // A bag shows itself (its art, turn and size), never the piece on top of what it holds.
  const comp = bag?.component ?? piece, rotation = bag ? bag.rotation : item.rotation, scale = bag ? bag.scale : item.scale;
  // A book is one piece whose pages are its rows; it looks like a stack but nothing can be taken from it.
  const pages = comp.kind === 'book' ? Math.max(1, comp.rows.length) : 0;
  const element = useRef<HTMLDivElement>(null);
  const labelsElement = useRef<HTMLDivElement>(null), gridsElement = useRef<SVGSVGElement>(null), pingElement = useRef<HTMLSpanElement>(null);
  // X/Y place the component's pivot, which the piece turns and scales about (see src/pieceGeometry.ts).
  const { transform, transformOrigin } = pieceTransform(comp, rotation, scale);
  const open = hasOpenFace(comp);
  // What its face draws: its box, or more when its component doesn't clip its content (see src/componentExtent.ts).
  const extent = componentExtent(comp, components, bag ? false : visibleBack(item));
  // A combined piece draws its parts too: its outlines, shadow and reach go round all of them (see faceParts).
  const drawn = useMemo(() => (parts ?? []).reduce((box, part) => {
    const at = pieceBounds({ x: part.x, y: part.y, rotation: part.rotation, scale: part.scale }, part.component, componentExtent(part.component, components, part.back));
    return { left: Math.min(box.left, at.left), top: Math.min(box.top, at.top), right: Math.max(box.right, at.right), bottom: Math.max(box.bottom, at.bottom) };
  }, extent), [parts, extent, components]);
  const overflow = extentOverflow(drawn, comp);
  // A shaped piece's shadow follows its drawn outline (a drop-shadow, see .shaped-piece in motion.css), and so does a
  // combined piece's, round all its parts.
  const shaped = open || comp.kind === 'artwork' || !!parts?.length;
  // An empty piece drawing nothing shows a dashed box while it's selected (see .empty-piece in motion.css).
  const emptyBox = !!item.empty && !parts?.length;
  // The selection, hover and stack-drop outlines trace the face's own shape (see ShapeRing).
  const ring = dropTarget ? { color: '#7d9b60', width: 4, offset: 9 } : selected ? { color: '#89a969', width: 2, offset: 4 }
    : hovered ? { color: '#b9cfa0', width: 2, offset: 4 } : undefined;
  const ringId = `piece-ring-${item.id.replace(/[^\w-]/g, '_')}`;
  // A dragged piece doesn't move: its DragOverlay, above the whole page, follows the pointer. A piece moving inside the
  // table would have the browser sort every piece on screen into layers again on each pointer move.
  const wasDragging = useRef(dragging);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node || wasDragging.current === dragging || (wasDragging.current = dragging)) return;
    // The drop moves the piece to where its overlay already showed it, so it must not transition there.
    node.style.transition = 'none';
    void getComputedStyle(node).left;
    node.style.transition = '';
  }, [dragging]);
  // A ping (from any player) pulses the piece for a moment; the count was already there when it mounted.
  const pings = useRef(item.pings ?? 0);
  const [pinged, setPinged] = useState(0);
  useEffect(() => {
    const count = item.pings ?? 0;
    if (count > pings.current && !pingHidden) setPinged(n => n + 1);
    pings.current = count;
  }, [item.pings]);
  useEffect(() => {
    if (!pinged) return;
    const timer = window.setTimeout(() => setPinged(0), 1800);
    return () => window.clearTimeout(timer);
  }, [pinged]);
  const labels = pieceLabelTexts({ count, bag: !!bag, infinite: bag?.infinite, persistent, hidden: hiddenLabel, page: pages > 0 ? { row: item.row, pages } : undefined });
  const shownLabels = labels.length > 0 && labelMode !== 'none';
  // What the piece draws outside its box, in its own pixels: what its face draws past it, shadows and the stack under
  // it (and its rounded corners take 5 px off the margin there), and a ping, shuffle or roll growing it. Then, at a
  // constant screen size, its outlines (16 px), a ping's glow, its order badge and its labels.
  const side = Math.max(comp.width, comp.height);
  useClipMargin(element, clipZoom, overflow + 45 + side * Math.max(.04, pinged ? .25 : 0, shuffling ? .5 : 0, rollingRow !== undefined ? .6 : 0),
    Math.max(16, pinged ? 32 : 0, slot ? 56 + 8 * String(badgeIndex + 1).length : 0, labelReach(labels, labelMode)) / Math.max(scale, .01));
  // Where its faces reach on the table: what its face draws, and the stack's edges under it (10 px, turned a little).
  const bounds = pieceBounds({ x: item.x, y: item.y, rotation, scale }, comp, drawn), reach = scale * (10 + side * .04);
  useFarFace(element, drawnArea, bounds.left - reach, bounds.top - reach, bounds.right + reach, bounds.bottom + reach);
  const gridsShown = !!comp.grids?.some(grid => grid.visible);
  useDrawnZoom(labelsElement, drawnZoom, shownLabels);
  useDrawnZoom(gridsElement, drawnZoom, gridsShown);
  useDrawnZoom(pingElement, drawnZoom, pinged);
  return <div ref={element} className={`table-piece ${shaped ? 'shaped-piece ' : ''}${overflow > 0 ? 'reaching-piece ' : ''}${emptyBox ? `empty-piece ${hovered ? 'hovered-empty ' : ''}` : ''}${parts?.length ? `combined-piece ${item.empty ? 'empty-root ' : ''}` : ''}${hiddenFromYou && hiddenLabel ? 'hidden-from-you ' : ''}${comp.kind === 'button' ? `button-piece${pressed ? ' pressed' : ''} ` : comp.kind === 'input' ? `input-piece${editing ? ' editing' : ''} ` : ''}${rollingRow !== undefined ? 'rolling' : ''} ${shuffling ? 'shuffling' : ''} ${selected ? 'selected' : ''} ${item.locked ? 'locked' : ''} ${dragging ? 'dragging drag-source' : ''} ${dropTarget ? 'stack-drop-target' : ''}`}
    data-testid="table-piece" data-piece-id={item.id}
    style={{ ...(pieceZoom !== undefined ? { '--piece-zoom': pieceZoom } : {}), '--piece-scale': scale, left: item.x, top: item.y, width: comp.width, height: comp.height, zIndex, transform, transformOrigin } as React.CSSProperties}
    onPointerDown={e => events.current.start(e, item)}
    onPointerEnter={e => events.current.enter(e, item.id)} onPointerLeave={e => events.current.leave(e)}
    onFocus={() => events.current.focus(item.id)} onBlur={() => events.current.blur()} tabIndex={0} role="button"
    aria-label={bag ? `Bag ${comp.name}, ${bag.infinite ? 'never runs out' : `holds ${count}`}` : `${item.empty ? `Empty piece ${item.empty.name}` : comp.name}${parts?.length ? `, combined with ${parts.length} piece${parts.length === 1 ? '' : 's'}` : ''}${count > 1 ? `, stack of ${count}` : ''}${pages ? `, page ${item.row + 1} of ${pages}` : ''}`}
    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); events.current.select(item, e.shiftKey, e.ctrlKey || e.metaKey); } }}
    onDoubleClick={e => { if (events.current.draw(item, piece)) e.stopPropagation(); }} onContextMenu={e => events.current.menu(e, item)}>
    {(count > 1 || pages > 1) && !bag && <StackShadows item={item} component={comp} components={components} />}
    {/* What the face draws past its box takes the pointer like the box does (the face itself never takes it). */}
    {extentOverflow(extent, comp) > 0 && <div className="piece-reach" aria-hidden="true" style={{ left: extent.left, top: extent.top, width: extent.right - extent.left, height: extent.bottom - extent.top }} />}
    {ring && pieceZoom !== undefined && <ShapeRing id={ringId} {...ring} scale={pieceZoom} area={drawn} />}
    <div className="piece-face" style={ring && pieceZoom !== undefined ? { filter: `url(#${ringId})` } : undefined}>
      {bag ? <ComponentView component={comp} components={components} row={0} back={false} />
        : <ComponentView component={comp} components={components} row={rollingRow ?? item.row} back={visibleBack(item)} piece={item.id} inputs={item.inputs} editing={editing} controls parts={parts} />}
    </div>
    {/* The grids the component carries, over its face: they move, turn and scale with the piece. */}
    {gridsShown && <ComponentGrids ref={gridsElement} grids={comp.grids!} width={comp.width} height={comp.height} idPrefix={`piece-grid-${item.id.replace(/[^\w-]/g, '_')}`} />}
    {!!pinged && <span key={pinged} ref={pingElement} className="ping-pulse" aria-hidden="true" style={{ '--ping-color': pingColor ?? '#e0a43a' } as React.CSSProperties}><i /><i /></span>}
    {shownLabels && (() => {
      // The labels sit on the piece's edge that faces down on screen, upright for the viewer and a fixed screen size.
      const angle = labelAngle ?? rotation, turn = angle * Math.PI / 180, dx = Math.sin(turn), dy = Math.cos(turn);
      const reach = Math.min(Math.abs(dx) > 1e-6 ? comp.width / 2 / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? comp.height / 2 / Math.abs(dy) : Infinity);
      // Smaller pieces show just the icon, then a dot in the label's colour; the text stays for screen readers.
      const icon = (Icon: typeof Layers) => labelMode === 'dot' ? null : <Icon size={13} />;
      const text = (value: React.ReactNode) => labelMode === 'full' ? <> {value}</> : <span className="visually-hidden">{value}</span>;
      return <div ref={labelsElement} className={`piece-labels${labelMode === 'icon' ? ' compact' : labelMode === 'dot' ? ' dots' : ''}`} style={{ left: comp.width / 2 + dx * reach, top: comp.height / 2 + dy * reach, '--label-turn': `${-angle}deg` } as React.CSSProperties}>
        {bag && <span className="stack-count persistent bag-count" title={bag.infinite ? 'Bag: never runs out' : `Bag holding ${count}`}>{icon(ShoppingBag)}{text(bag.infinite ? '∞' : count)}</span>}
        {(count > 1 || persistent) && !bag && <span className={`stack-count${persistent ? ' persistent' : ''}`} title={`${persistent ? 'Persistent stack' : 'Stack'} of ${count}`}>{icon(persistent ? Pin : Layers)}{text(count)}</span>}
        {hiddenLabel && <span className="stack-count hidden-count" title={hiddenLabel}>{icon(EyeOff)}{text(hiddenLabel)}</span>}
        {pages > 0 && <span className="stack-count book-page-count" data-testid="book-page" title={`Page ${item.row + 1} of ${pages}`}>{icon(BookOpen)}{text(`${item.row + 1} / ${pages}`)}</span>}
      </div>;
    })()}
    {slot && <span className={`stack-order-badge ${badgeError ? 'blocked' : ''}`} data-testid="stack-order" data-slot={slot} style={orderBadgePlace(comp, labelAngle ?? item.rotation, pieceZoom)}
      title={badgeError ? `Can't stack: ${badgeError}` : `Stacked ${slot === 'bottom' ? 'at the bottom' : slot === 'top' ? 'on top' : 'in the middle'} (${badgeIndex + 1} of ${badgeTotal})`}>
      <b>{badgeIndex + 1}</b><StackSlotIcon slot={slot} blocked={!!badgeError} />
    </span>}
  </div>;
});

/** The part of the table pieces draw their faces in around the view (see useFarFace): a quarter of the view on every side. */
function drawnAround(view: TableBox): TableBox {
  const margin = Math.max(view.right - view.left, view.bottom - view.top) / 4;
  return { left: view.left - margin, top: view.top - margin, right: view.right + margin, bottom: view.bottom + margin };
}
/** The zoom clip margins are for: the zoom rounded down to a power of two, so the margins are never too small for it. */
const clipStep = (zoom: number) => 2 ** Math.floor(Math.log2(zoom));
/**
 * Each piece clips what it draws (see .table-piece in motion.css) to a margin around its box: `own` in its own pixels,
 * plus `screen` screen pixels at the settled zoom, for what keeps a constant size on screen (outlines, labels, badges),
 * which reaches further into the piece's pixels the further out the table is. The browser then skips a piece's insides
 * when it looks for what's under the pointer, or lays out and paints, away from it. Set straight on the element, so the
 * table's thousands of pieces needn't render when the zoom changes.
 */
function useClipMargin(element: React.RefObject<HTMLElement | null>, zoom: Live<number>, own: number, screen: number) {
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    const apply = () => node.style.setProperty('overflow-clip-margin', `${Math.ceil(own + screen / zoom.get())}px`);
    apply();
    return zoom.subscribe(apply);
  }, [element, zoom, own, screen]);
}

/**
 * Writes the zoom that a piece's labels, grids or ping keep their size on screen at (`--drawn-zoom`, see motion.css) on
 * that element alone while it's shown (`shown`, a new value for a new element), whenever the zoom changes: it can on
 * every step of a zoom (see drawnZoom in Playground). The property is registered as not inherited, so the write
 * restyles just that element, where one on the table would restyle every piece.
 */
function useDrawnZoom(element: React.RefObject<HTMLElement | SVGElement | null>, zoom: Live<number>, shown: unknown) {
  useLayoutEffect(() => {
    const node = element.current;
    if (!node || !shown) return;
    const apply = () => node.style.setProperty('--drawn-zoom', String(zoom.get()));
    apply();
    return zoom.subscribe(apply);
  }, [element, zoom, shown]);
}

/**
 * Marks a piece `data-far` while its face (`left`..`bottom` on the table) is outside `area`, the part of the table around
 * the view that faces are drawn in, so its face isn't styled, laid out or painted (see motion.css). The area moves now
 * and then (see drawnAround), not on every frame of a pan or zoom, as the browser's own skipping (content-visibility:
 * auto) would re-pick pieces at the view's edge: each re-pick has the browser sort the whole table into layers again.
 * A piece that holds focus keeps its face: a skipped face can't hold it.
 */
function useFarFace(element: React.RefObject<HTMLElement | null>, area: Live<TableBox>, left: number, top: number, right: number, bottom: number) {
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    const apply = () => {
      const drawn = area.get();
      const far = right < drawn.left || bottom < drawn.top || left > drawn.right || top > drawn.bottom;
      node.toggleAttribute('data-far', far && !node.contains(document.activeElement));
    };
    apply();
    return area.subscribe(apply);
  }, [element, area, left, top, right, bottom]);
}

/**
 * Inline transform changes make Chrome re-layerize every painted layer of a large table on each frame. Holding the
 * transform in a persistent animation and replacing its keyframes updates it on the compositor instead. Pass
 * undefined to drop the override and fall back to the element's own style.
 *
 * A layer moved by a compositor animation (or marked `will-change: transform`) keeps the bitmap it was drawn at and
 * is stretched when it scales, so a zoomed table looks blurry. With `settleAfter` (ms), the transform is written as a
 * plain style once it stops changing and the element gets `data-settled`, which drops `will-change`, so the browser
 * redraws it at its real scale; the next change goes back to the animation. `onSettle` runs then too (or at once
 * where there are no animations), rendering in the same frame, so what it changes is redrawn with the table.
 *
 * With `sharp` (its `key` the part of the transform that scales or turns, such as the camera's zoom and angle), a change
 * to that part is drawn as a plain style at once instead (the element gets `data-sharp`, which drops `will-change` too),
 * and so is every change after it until the transform settles: the browser redraws it at its real scale on every frame.
 * That costs raster time but no layerizing, where each step of the animation can re-sort a big table into layers.
 * Panning alone still moves the animation, where nothing gets blurry.
 *
 * Measured, redrawing every frame was as smooth or smoother on tables of many small pieces, on a 4x slowed CPU too, and
 * on an Android phone (where the animation redraws the table at each new zoom anyway, over a bigger area) it was twice
 * as fast everywhere; but on a computer a few big pictures seen up close took two or three frames to redraw. So frames
 * are watched while it redraws: if they get slow (SLOW_FRAME) and `sharp.canStretch()` says switching is cheap, the rest
 * of the change and the next ones for a while (SLOW_FOR) go to the animation, and those frames are watched too: if they
 * were no faster, it never switches again. Switching layerizes the whole table once (half a second for a thousand
 * pieces on a slowed CPU), which is why a table of many pieces keeps redrawing: there, that was the faster way anyway.
 * `sharp.onStretch` runs (in a layout effect, before the frame is drawn) whenever a change to the `key` part goes to the
 * animation instead, so what follows the redrawn steps can hold still until the transform settles.
 */
function useCompositedTransform(ref: React.RefObject<HTMLElement | null>, transform: string | undefined, settleAfter?: number, onSettle?: () => void,
  sharp?: { key: string; canStretch: () => boolean; onStretch?: () => void }) {
  const animation = useRef<Animation>(undefined);
  const settle = useRef<number>(undefined);
  const settled = useRef(onSettle);
  settled.current = onSettle;
  const canStretch = useRef(sharp?.canStretch);
  canStretch.current = sharp?.canStretch;
  const stretched = useRef(sharp?.onStretch);
  stretched.current = sharp?.onStretch;
  const sharpKey = sharp?.key;
  // The last key drawn and whether changes are being drawn as plain styles; the frame watching zoom changes, whether one
  // was drawn since its last frame, the gaps before the last frames that drew one (up to 30) and which way those were
  // drawn; when redrawn frames were last too slow (and their average gap then), whether that was asked this change, and
  // whether stretching turned out faster (false: it was no faster, so it isn't tried again).
  const drawn = useRef<{
    key?: string; drawing: boolean; frame?: number; changed?: boolean; gaps: number[]; way?: 'sharp' | 'stretched';
    slowAt: number; sharpGap?: number; asked?: boolean; stretchHelps?: boolean;
  }>({ drawing: false, gaps: [], slowAt: -Infinity });
  useLayoutEffect(() => {
    const element = ref.current;
    window.clearTimeout(settle.current);
    const state = drawn.current;
    const keyChanged = sharpKey !== undefined && state.key !== undefined && sharpKey !== state.key;
    state.key = sharpKey;
    if (!transform || !element) { animation.current?.cancel(); animation.current = undefined; return; }
    if (typeof element.animate !== 'function') { element.style.transform = transform; settled.current?.(); return; }
    const stopDrawing = () => { state.drawing = false; delete element.dataset.sharp; };
    const stopWatching = () => {
      if (state.frame !== undefined) cancelAnimationFrame(state.frame);
      state.frame = undefined;
    };
    // The last six gaps' average, quick to notice slow frames (redrawing slows as a zoom nears big pictures, so it's the
    // recent frames that matter); and the median of them all, which a few stray slow frames (a switch, a page that loads)
    // don't sway, for how fast stretching was.
    const averageGap = () => state.gaps.length < 6 ? undefined : state.gaps.slice(-6).reduce((sum, gap) => sum + gap) / 6;
    const medianGap = () => state.gaps.length < 6 ? undefined : [...state.gaps].sort((a, b) => a - b)[state.gaps.length >> 1];
    // Watches the frames that draw zoom changes drawn this way (the first after a switch aside: frames that drew none,
    // like those after a single step, are slow for other reasons, such as the page loading). Redrawn frames that are
    // slow on average send the next changes to the animation, if that's cheap to switch to; asked once a change.
    const watch = (way: 'sharp' | 'stretched') => {
      state.changed = true;
      if (state.frame !== undefined && state.way === way) return;
      stopWatching();
      state.way = way; state.gaps = [];
      let last = -1;
      const tick = (now: number) => {
        if (last >= 0 && state.changed) { state.gaps.push(now - last); if (state.gaps.length > 30) state.gaps.shift(); }
        state.changed = false;
        last = now;
        const gap = averageGap();
        if (way === 'sharp' && gap !== undefined && gap > SLOW_FRAME && !state.asked && state.stretchHelps !== false) {
          state.asked = true;
          if (canStretch.current?.()) { state.slowAt = now; state.sharpGap = gap; stopDrawing(); stopWatching(); return; }
        }
        state.frame = requestAnimationFrame(tick);
      };
      state.frame = requestAnimationFrame(now => { last = now; state.changed = false; state.frame = requestAnimationFrame(tick); });
    };
    if (sharpKey !== undefined && (state.drawing || keyChanged && performance.now() - state.slowAt > SLOW_FOR)) {
      animation.current?.cancel(); animation.current = undefined;
      element.style.transform = transform;
      element.dataset.sharp = '';
      delete element.dataset.settled;
      state.drawing = true;
      watch('sharp');
    } else {
      if (state.drawing) { stopDrawing(); stopWatching(); }
      if (keyChanged) stretched.current?.();
      // A zoom stretched instead of redrawn, until it's known whether that's faster here.
      if (keyChanged && state.sharpGap !== undefined && state.stretchHelps === undefined) watch('stretched');
      const frames = [{ transform }, { transform }];
      const effect = animation.current?.effect;
      if (effect instanceof KeyframeEffect && effect.target === element && animation.current?.playState === 'running') effect.setKeyframes(frames);
      else {
        animation.current?.cancel();
        delete element.dataset.settled;
        animation.current = element.animate(frames, { duration: 1000, iterations: Infinity });
      }
    }
    if (settleAfter !== undefined) settle.current = window.setTimeout(() => {
      const gap = medianGap();
      if (state.way === 'stretched' && state.frame !== undefined && gap !== undefined && state.sharpGap !== undefined) {
        state.stretchHelps = gap < state.sharpGap * .9;
        if (!state.stretchHelps) state.slowAt = -Infinity;
      }
      stopWatching();
      stopDrawing();
      state.asked = false;
      element.style.transform = transform;
      element.dataset.settled = '';
      animation.current?.cancel(); animation.current = undefined;
      const done = settled.current;
      if (done) flushSync(done);
    }, settleAfter);
  }, [ref, transform, settleAfter, sharpKey]);
  useEffect(() => () => {
    window.clearTimeout(settle.current); animation.current?.cancel();
    if (drawn.current.frame !== undefined) cancelAnimationFrame(drawn.current.frame);
  }, []);
}
/** Frames slower than this (ms) on average over the last few (under 30 a second), while the table is redrawn on every zoom step, are too slow for it. */
const SLOW_FRAME = 32;
/** How long (ms) zooming stretches the table again, after frames were too slow to redraw it on every step (unless stretching was no faster). */
const SLOW_FOR = 10_000;
/** Up to how many pieces on the table switching it between redrawn and stretched is cheap (see useCompositedTransform). */
const CHEAP_SWITCH = 200;

/**
 * Places the selection order badge upright at the piece corner that is top-left on screen, just outside it (overlapping
 * by 10 screen pixels) and at a fixed screen size. `angle` is the piece's rotation on screen, camera included.
 */
type DrawFlightData = { key: string; from: Instance; to: Pick<Player, 'x' | 'y' | 'rotation'>; delay: number };
/**
 * A copy of a drawn piece flying from its old table place to the seat of the player who took it, shrinking to the size
 * of a table-hand card. It shows the face that was showing on the table.
 */
function DrawFlight({ flight, component, components, onDone }: { flight: DrawFlightData; component: Component; components: Component[]; onDone: () => void }) {
  const element = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useLayoutEffect(() => {
    const { from, to } = flight;
    const place = (x: number, y: number, rotation: number, scale: number) => `translate(${x}px, ${y}px) ${pieceTransform(component, rotation, scale).transform}`;
    const animation = element.current?.animate([
      { transform: place(from.x, from.y, from.rotation, from.scale), opacity: 1 },
      { transform: place(from.x + (to.x - from.x) * .25, from.y + (to.y - from.y) * .25 - 40, from.rotation, from.scale * 1.08), opacity: 1, offset: .25 },
      { transform: place(to.x, to.y, to.rotation, 44 / component.width), opacity: .2 },
    ], { duration: DRAW_MS, delay: flight.delay, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'both' });
    if (!animation) { done.current(); return; }
    animation.onfinish = () => done.current();
    return () => animation.cancel();
  }, [flight, component]);
  return <div ref={element} className="draw-flight" aria-hidden="true" style={{ width: component.width, height: component.height, transformOrigin: pieceTransform(component, 0, 1).transformOrigin }}>
    <ComponentView component={component} components={components} row={flight.from.row} back={visibleBack(flight.from)} piece={flight.from.id} inputs={flight.from.inputs} />
  </div>;
}

function orderBadgePlace(comp: Component, angle: number, zoom = 1): React.CSSProperties {
  const turn = angle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => ({ sx, sy, x: sx * comp.width / 2, y: sy * comp.height / 2 }));
  // The corner whose screen position has the smallest x + y is the top-left one.
  const corner = corners.reduce((best, at) => (at.x * cos - at.y * sin) + (at.x * sin + at.y * cos) < (best.x * cos - best.y * sin) + (best.x * sin + best.y * cos) ? at : best);
  return { left: comp.width / 2 + corner.x, top: comp.height / 2 + corner.y, right: 'auto', bottom: 'auto', transformOrigin: '0 0',
    transform: `rotate(${-angle}deg) scale(${1 / zoom}) translate(calc(-100% + 10px), calc(-100% + 10px))` };
}

/**
 * An outline that follows the drawn shape of a piece's face, including transparent parts, rather than its box: the
 * face's opaque pixels are grown by `offset` and by `offset + width`, and the band between them is filled with
 * `color`. Sizes are screen pixels; `scale` is the table zoom times the piece's scale.
 */
function ShapeRing({ id, color, width, offset, scale, area }: {
  id: string; color: string; width: number; offset: number; scale: number;
  /** What the face draws, in its own pixels: its box, or more when its component doesn't clip its content. */
  area: { left: number; top: number; right: number; bottom: number };
}) {
  const outer = (offset + width) / scale, inner = offset / scale, margin = outer + 2 / scale;
  return <svg className="shape-ring-defs" width="0" height="0" aria-hidden="true" focusable="false">
    <filter id={id} filterUnits="userSpaceOnUse" x={area.left - margin} y={area.top - margin} width={area.right - area.left + margin * 2} height={area.bottom - area.top + margin * 2} colorInterpolationFilters="sRGB">
      {/* Count faint pixels as part of the shape only from 40% opacity: the face's own shadow (its box-shadow, up to
          about 30% for a drop target's glow or a rolled die) mustn't count, or the ring traces it and is cut off by
          this filter's area, which only reaches the ring's width past the box. */}
      <feComponentTransfer in="SourceAlpha" result="solid"><feFuncA type="discrete" tableValues="0 0 0 0 1 1 1 1 1 1" /></feComponentTransfer>
      <feMorphology in="solid" operator="dilate" radius={outer} result="outer" />
      <feMorphology in="solid" operator="dilate" radius={inner} result="inner" />
      <feComposite in="outer" in2="inner" operator="out" result="band" />
      <feFlood floodColor={color} />
      <feComposite in2="band" operator="in" result="ring" />
      <feMerge><feMergeNode in="ring" /><feMergeNode in="SourceGraphic" /></feMerge>
    </filter>
  </svg>;
}

const NO_PIECES: Instance[] = [];
/**
 * A value that changes on every pointer move of a drag. The parts that follow the pointer read it with useLive, so a
 * move renders them alone, not the table and its thousands of pieces.
 */
type Live<T> = { get: () => T; set: (value: T) => void; subscribe: (listener: () => void) => () => void };
function createLive<T>(value: T): Live<T> {
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: next => { if (Object.is(next, value)) return; value = next; for (const listener of listeners) listener(); },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
const useLive = <T,>(live: Live<T>) => useSyncExternalStore(live.subscribe, live.get);
const sameKeys = (a: object, b: object) => { const keys = Object.keys(a); return keys.length === Object.keys(b).length && keys.every(key => key in b); };

/** A bag on the table: its own component, turn and size (not the piece on top of what it holds), and whether it runs out. */
type BagLook = { component: Component; rotation: number; scale: number; infinite: boolean };

/**
 * The pieces under a stack's top one (or a book's other pages), drawn as two offset layers under its face: plain cards,
 * or for a shaped (transparent) face, silhouettes of its own shape. TablePiece and the drag overlay both draw them.
 */
function StackShadows({ item, component, components }: { item: Instance; component: Component; components: Component[] }) {
  return hasOpenFace(component)
    ? <>{[2, 1].map(depth => <div key={depth} className={`stack-shadow stack-shadow-${depth} open-stack-shadow`}><ComponentView component={component} components={components} row={item.row} back={visibleBack(item)} /></div>)}</>
    : <><div className="stack-shadow stack-shadow-2" /><div className="stack-shadow stack-shadow-1" /></>;
}

/** The dragged table pieces, each drawn over the whole page where the drag has moved it (see TablePiece's `dragging`). */
function DragOverlays({ pieces, positions, pieceComp, components, faceParts, stackSize, bagLook, viewport, pan, zoom, camera }: {
  pieces: Instance[]; positions: Live<Record<string, { x: number; y: number }>>; pieceComp: (item: Instance) => Component | undefined; components: Component[];
  faceParts: Map<string, FacePart[]>;
  /** How many pieces the stack a piece is on top of holds (1 for a piece on its own), and the bag it's in, if any. */
  stackSize: (item: Instance) => number; bagLook: (stack: string | null | undefined) => BagLook | undefined;
  viewport: React.RefObject<HTMLDivElement | null>; pan: { x: number; y: number }; zoom: number; camera: number;
}) {
  const moved = useLive(positions);
  if (!pieces.length || !viewport.current) return null;
  const rect = viewport.current.getBoundingClientRect();
  const angle = camera * Math.PI / 180;
  // Page CSS pixels: the overlay is portaled into the (possibly interface-scaled) page.
  const screen = (position: { x: number; y: number }) => ({
    x: cssPx(rect.left) + pan.x + zoom * (position.x * Math.cos(angle) - position.y * Math.sin(angle)),
    y: cssPx(rect.top) + pan.y + zoom * (position.x * Math.sin(angle) + position.y * Math.cos(angle)),
  });
  return <>{pieces.map(item => {
    const comp = pieceComp(item)!, bag = bagLook(item.stack);
    const anchor = screen(item), current = screen(moved[item.id] ?? item);
    return <DragOverlay key={item.stack ?? item.id} item={item} component={comp} components={components} parts={faceParts.get(item.id)} count={stackSize(item)} bag={bag}
      left={anchor.x} top={anchor.y} dx={current.x - anchor.x} dy={current.y - anchor.y}
      rotation={camera + (bag ? bag.rotation : item.rotation)} scale={zoom * (bag ? bag.scale : item.scale)} />;
  })}</>;
}

/** The hint that a drop adds the dragged pieces to the stack under the pointer, beside the pointer. */
function DropHintBox({ pointer, bypassed }: { pointer: Live<{ x: number; y: number }>; bypassed: boolean }) {
  const at = useLive(pointer);
  return <div className={`stack-drop-hint ${bypassed ? 'stack-bypassed' : ''}`} role="status" style={{ left: Math.min(cssPx(at.x) + 18, cssPx(window.innerWidth) - 285), top: Math.max(12, cssPx(at.y) - 62) }}>
    <strong>{bypassed ? 'Stacking off — release to move' : 'Release to add to stack'}</strong>
    <span>{bypassed ? 'Release Alt to stack instead' : 'Hold Alt to move without stacking'}</span>
  </div>;
}

type DragOverlayProps = {
  item: Instance; component: Component; components: Component[]; parts?: FacePart[]; count: number; bag?: BagLook;
  left: number; top: number; dx: number; dy: number; rotation: number; scale: number;
};
/**
 * The dragged piece drawn above the panels, as the table draws it (a stack with the pieces under its top one, a bag as
 * itself). It stays anchored at the piece's table position and moves on the compositor.
 */
const DragOverlay = memo(function DragOverlay({ item, component: piece, components, parts, count, bag, left, top, dx, dy, rotation, scale }: DragOverlayProps) {
  const element = useRef<HTMLDivElement>(null);
  const component = bag?.component ?? piece, pages = component.kind === 'book' ? component.rows.length : 0;
  const { transform, transformOrigin } = pieceTransform(component, rotation, scale);
  useCompositedTransform(element, `translate(${dx}px, ${dy}px) ${transform}`);
  // The overlay follows the pointer on the compositor, where a turn would jump: its face turns from the old angle instead
  // (the table's transition does this for pieces at rest).
  const lastRotation = useRef(item.rotation);
  useLayoutEffect(() => {
    const from = lastRotation.current;
    lastRotation.current = item.rotation;
    if (from === item.rotation || !element.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const part of element.current.children) {
      part.animate([{ transform: `rotate(${from - item.rotation}deg)` }, { transform: 'rotate(0deg)' }], { duration: 200, easing: 'cubic-bezier(.2, .8, .2, 1)', composite: 'add' });
    }
  }, [item.rotation]);
  return <div ref={element} className="board-drag-preview" aria-hidden="true" style={{ left, top, width: component.width, height: component.height, transform, transformOrigin }}>
    {bag ? <ComponentView component={component} components={components} row={0} back={false} /> : <>
      {(count > 1 || pages > 1) && <StackShadows item={item} component={component} components={components} />}
      <ComponentView component={component} components={components} row={item.row} back={visibleBack(item)} piece={item.id} inputs={item.inputs} parts={parts} />
    </>}
  </div>;
});

/** The ids scripts and the CLI use for the selected pieces (and their stack), with copy buttons. */
function PieceIds({ ids, stack, notify }: { ids: string[]; stack?: string; notify: (message: string, error?: boolean) => void }) {
  const copy = (text: string, what: string) => {
    if (!navigator.clipboard) { notify(`${what}: ${text}`); return; }
    void navigator.clipboard.writeText(text).then(() => notify(`Copied the ${what}.`), () => notify(`Unable to copy. ${what}: ${text}`, true));
  };
  const row = (label: string, text: string, shown: string, what: string) => <div className="piece-id-row">
    <dt>{label}</dt><dd><code title={text}>{shown}</code>
      <button type="button" className="icon-button" aria-label={`Copy ${what}`} title={`Copy ${what}`} onClick={() => copy(text, what)}><Copy size={13} /></button></dd>
  </div>;
  return <dl className="piece-ids">
    {ids.length === 1 ? row('Piece id', ids[0], ids[0], 'piece id') : row('Piece ids', ids.join(', '), `${ids.length} pieces`, 'piece ids')}
    {stack && row('Stack id', stack, stack, 'stack id')}
  </dl>;
}

/**
 * The Selection tab for groups picked in the Pieces panel: the group itself, not its pieces. It renames it, moves it up
 * or down among its neighbours (up is towards the front) or out of its parent group, locks or hides it, ungroups it, or
 * selects every piece in it.
 */
/**
 * The layer of a piece's face under the pointer (its own, not a nested component's: a nested component counts as its
 * layer), as names outermost first; empty where none is.
 */
function pressedLayer(component: Component, back: boolean, piece: string, at: { x: number; y: number }): string[] {
  const nodes = back && component.flippable ? component.back : component.front;
  const face = document.querySelector<HTMLElement>(`.table-piece[data-piece-id="${CSS.escape(piece)}"] .piece-face`);
  return face ? pressedLayerIn(face, nodes, at) : [];
}
/** The path of the layer of `nodes` under a point, inside `face` (the face of a piece, or a nested button's layer). */
function pressedLayerIn(face: HTMLElement, nodes: Component['front'], at: { x: number; y: number }): string[] {
  const own = new Set(nodes.map(node => node.id));
  // A face's layers ignore the pointer (the piece takes it): let them take it just long enough to find the one under it.
  face.classList.add('hit-testing');
  try {
    for (const element of document.elementsFromPoint(at.x, at.y)) {
      if (!face.contains(element)) continue;
      for (let node = element.closest<HTMLElement>('[data-node-id]'); node && face.contains(node); node = node.parentElement?.closest<HTMLElement>('[data-node-id]') ?? null) {
        if (own.has(node.dataset.nodeId!)) return layerPath(nodes, node.dataset.nodeId!);
      }
    }
    return [];
  } finally { face.classList.remove('hit-testing'); }
}
