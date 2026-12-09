import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Maximize, Crosshair, AlignCenter, AlignJustify, AlignLeft, AlignRight, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, BringToFront, CaseLower, CaseSensitive, CaseUpper, Check, ChevronDown, ChevronRight, Crop, Database, Download, Eye, EyeOff, Frame, Grid2X2, ImagePlus, Italic, Layers, Link2, MousePointer2, MoveHorizontal, MoveVertical, PenTool, Redo2, RemoveFormatting, RotateCcw, RotateCw, SendToBack, Spline, Square, Strikethrough, Trash2, Type, Underline, Undo2, Ungroup, Upload, SquareDashed } from 'lucide-react';
import Papa from 'papaparse';
import { ComponentView, fittedImageSize, imagePlacement, useNaturalSize } from './ComponentView';
import { MAX_FONT_SIZE, MAX_SIZE, PIVOT_LIMIT, componentTags, hasPages, isAsset, isPlaceable, makeNode, moveLayer, resolveImage, type Component, type DesignNode } from './domain';
import { startVariant, type DesignVariant } from './designVariant';
import { clipsContent, isOpenPath, strokeAlignOf } from './componentExtent';
import { TagListField } from './TagEditors';
import { boundsReach, componentGridTags, DEFAULT_POINT_RADIUS, type ComponentGrid } from './grids';
import { ComponentGrids, gridColor, opaqueColor } from './GridLayers';
import { GRID_SHAPES, GridEditor, gridShapeIcon, newGrid, type GridActions } from './GridEditor';
import { PointsPanel } from './GridPoints';
import { PopupSettingsEditor } from './PopupSettingsEditor';
import { MemoryBindings, ProjectConverters } from './memoryBindings';
import { BindingEditor, bindingSummary, shownValue } from './BindingEditor';
import { bindableFor, bindableProperty, bindingValue, componentBindableFor, componentBindableProperty, propertyValue, type BindableProperty, type Binding, type ComponentBindings } from './bindings';
import { ComponentGridCanvas } from './ComponentGridCanvas';
import { normalizeTags } from './tags';
import { LIBRARY_DRAG_TYPE, readLibraryDrag } from './libraryDrag';
import { combineLayers, convertToPaths, copySubtrees, groupLayers, pasteSubtrees, reorderLayers, selectedRoots, uncombineLayers, ungroupLayers } from './designerOperations';
import type { OrderMove } from './zOrder';
import { componentZip, downloadZip } from './portable';
import { FontPicker } from './FontPicker';
import { ColorField, Field, HorizontalScroll, IconChoice, InfoTip, Modal, NumberField, ScrollArrows, SectionTitle, Toggle, useSmoothHorizontalWheel } from './ui';
import { closestSegmentParameter, expandPathBounds, fitPathBounds, segmentControls, splitPathSegment } from './vectorGeometry';
import { resizeCenteredBox, resizeNode, rotateNode, snapTo, zoomPrecision } from './designTransform';
import { SearchSelect } from './SearchSelect';
import { TooltipSettings } from './TooltipSettings';
import { BagSettings } from './BagSettings';
import { InputFieldSettings } from './InputFieldSettings';
import { parseCsvData, removedRowIndex, variantLabels } from './csv';
import { SheetEditor } from './SheetEditor';
import { refreshSheet, SheetLinkPanel, SheetLinkStatus, type DataPatch } from './SheetLink';
import { fileAsCsv } from './sheetLinks';
import { PanelSeparator, type usePanelLayout } from './panelLayout';
import { ZoomPresets } from './ZoomPresets';
import { cssPx, uiScale } from './uiScale';
import { movedPast } from './touchGestures';
import { ignoredBecause, layerAxisRules, sizingOf, sizingUnavailable, type Axis, type SizingMode } from './layoutRules';
import { fromParent, PIVOT_PRESETS, pivotOf, repivoted, toParent, type Point } from './layerGeometry';
import { componentPivot } from './pieceGeometry';

type Face = 'front' | 'back';
type BooleanOperation = 'union' | 'subtract' | 'intersect' | 'exclude';
function BooleanIcon({ operation }: { operation: BooleanOperation }) {
  const paths: Record<BooleanOperation, string> = {
    union: 'M3 3H14V9H20V20H9V14H3Z',
    subtract: 'M3 3H14V9H9V14H3Z',
    intersect: 'M9 9H14V14H9Z',
    exclude: 'M3 3H14V9H9V14H3Z M14 9H20V20H9V14H14Z',
  };
  return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d={paths[operation]} fill="currentColor" />
    <rect x="3" y="3" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.2" />
    <rect x="9" y="9" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.2" />
  </svg>;
}
type DragPosition = { x: number; y: number };
/** A drag of the selected layers; `select` is the layer the press was on when it kept the selection (selected on a click). */
type LayerDrag = { ids: string[]; pointer: number; clientX: number; clientY: number; positions: Record<string, DragPosition>; angles: Record<string, number>; select?: string };
type HandleDrag = { id: string; kind: 'resize' | 'rotate' | 'pivot'; hx: number; hy: number; pointer: number; clientX: number; clientY: number;
  start: DesignNode; angle: number; centerX: number; centerY: number; pointerAngle: number };
const RESIZE_HANDLES = [[-1, -1, 'top-left corner'], [0, -1, 'top edge'], [1, -1, 'top-right corner'], [1, 0, 'right edge'],
  [1, 1, 'bottom-right corner'], [0, 1, 'bottom edge'], [-1, 1, 'bottom-left corner'], [-1, 0, 'left edge']] as const;
const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
/** The sizings, with their button text, full name and what they do on an axis. */
const SIZINGS: readonly (readonly [SizingMode, string, string, (size: string, position: string, edges: string) => string])[] = [
  ['fixed', 'Fixed', 'Fixed', size => `the ${size} set above`],
  ['hug', 'Hug', 'Hug contents', size => `the ${size} fits its text or stacked children`],
  ['fill', 'Fill', 'Fill parent', (size, position, edges) => `stretches to its parent’s ${size}; in an absolute parent the ${edges} margins replace ${position}`],
];
type PointDrag = { nodeId: string; pointIndex: number; handle: 'point' | 'in' | 'out'; pointer: number; clientX: number; clientY: number; inverse: DOMMatrix; localX: number; localY: number; point: DesignNode['points'][number] };
type VectorPoint = DesignNode['points'][number];
type PointEdit = { nodeId: string; pointIndex: number; handle: 'point' | 'in' | 'out'; event: PointerEvent<SVGElement>; inverse: DOMMatrix };
/** A pen path being drawn: its points are in component coordinates until it is finished. */
type PenDraft = { node: DesignNode; drag?: { pointer: number; index: number }; hover?: { x: number; y: number } };
// Down to 0.1%, so the largest components (MAX_SIZE) still fit the view.
const ZOOM_MIN = .001, ZOOM_MAX = 10;
const ZOOM_LEVELS = [.01, .05, .1, .25, .5, 1, 2, 4, 10];
const clampZoom = (value: number) => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, value));
const FONT_WEIGHTS = [[100, 'Thin'], [200, 'Extra light'], [300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'Semibold'], [700, 'Bold'], [800, 'Extra bold'], [900, 'Black']] as const;
const TEXT_ALIGNS = [{ value: 'start', label: 'Align left', icon: <AlignLeft size={15} /> }, { value: 'center', label: 'Align center', icon: <AlignCenter size={15} /> },
  { value: 'end', label: 'Align right', icon: <AlignRight size={15} /> }, { value: 'justify', label: 'Justify', icon: <AlignJustify size={15} /> }] as const;
const VERTICAL_ALIGNS = [{ value: 'start', label: 'Align top', icon: <AlignVerticalJustifyStart size={15} /> },
  { value: 'center', label: 'Align middle', icon: <AlignVerticalJustifyCenter size={15} /> }, { value: 'end', label: 'Align bottom', icon: <AlignVerticalJustifyEnd size={15} /> }] as const;
const TEXT_CASES = [{ value: 'none', label: 'As typed', icon: <RemoveFormatting size={15} /> }, { value: 'uppercase', label: 'Uppercase', icon: <CaseUpper size={15} /> },
  { value: 'lowercase', label: 'Lowercase', icon: <CaseLower size={15} /> }, { value: 'capitalize', label: 'Capitalize words', icon: <CaseSensitive size={15} /> }] as const;
/** A stroke band (solid) beside the outline (dashed): inside it, centred on it or outside it. */
const strokeAlignIcon = (inset: number) => <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
  <rect x={4 + inset} y={4 + inset} width={8 - inset * 2} height={8 - inset * 2} rx={1.5} stroke="currentColor" strokeWidth="2.5" opacity=".55" />
  <rect x="4" y="4" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth=".9" strokeDasharray="1.6 1.2" />
</svg>;
const STROKE_ALIGNS = [{ value: 'inside', label: 'Stroke inside', icon: strokeAlignIcon(1.25) }, { value: 'center', label: 'Stroke centered', icon: strokeAlignIcon(0) },
  { value: 'outside', label: 'Stroke outside', icon: strokeAlignIcon(-1.25) }] as const;
const BOOLEAN_OPERATIONS = [{ operation: 'union', label: 'Union' }, { operation: 'subtract', label: 'Subtract' },
  { operation: 'intersect', label: 'Intersect' }, { operation: 'exclude', label: 'Exclude' }] as const;

/**
 * Anchors, Bézier handles and segments of a pen path, drawn over the artboard at a constant on-screen size whatever
 * the zoom. The path's own rendered SVG gives the transform from its points to the screen, so rotation, parent
 * layers, zoom and the interface scale all apply.
 */
function PathOverlay({ artboard, node, selectedPoint, rubberBand, closing = false, onPointDown, onSegmentDown }: {
  artboard: RefObject<HTMLDivElement | null>; node: DesignNode; selectedPoint: number;
  /** While drawing: the pointer, in the path's coordinates, previewing the next segment. */
  rubberBand?: { x: number; y: number }; closing?: boolean;
  onPointDown?: (edit: PointEdit) => void; onSegmentDown?: (index: number, local: DOMPoint) => void;
}) {
  const [frame, setFrame] = useState<{ toOverlay: DOMMatrix; ctm: DOMMatrix }>();
  useLayoutEffect(() => {
    const board = artboard.current;
    const svg = board?.querySelector<SVGSVGElement>(`.design-node[data-node-id="${CSS.escape(node.id)}"] > svg.vector-shape`);
    const ctm = svg?.getScreenCTM();
    if (!board || !ctm) { setFrame(undefined); return; }
    const rect = board.getBoundingClientRect(), scale = uiScale();
    const toOverlay = new DOMMatrix().scaleSelf(1 / scale).translateSelf(-rect.left, -rect.top).multiplySelf(ctm);
    setFrame(previous => previous && previous.toOverlay.toString() === toOverlay.toString() ? previous : { toOverlay, ctm });
  });
  if (!frame || !node.points.length) return null;
  const at = (x: number, y: number) => frame.toOverlay.transformPoint(new DOMPoint(x, y));
  const points = node.points, segments = points.length - (node.pathClosed ? 0 : 1);
  const curve = (from: VectorPoint, to: VectorPoint) => {
    const [p0, p1, p2, p3] = segmentControls(from, to).map(([x, y]) => at(x, y));
    return `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y} ${p2.x} ${p2.y} ${p3.x} ${p3.y}`;
  };
  const down = (index: number, handle: PointEdit['handle']) => onPointDown && ((event: PointerEvent<SVGElement>) => {
    event.stopPropagation();
    onPointDown({ nodeId: node.id, pointIndex: index, handle, event, inverse: frame.ctm.inverse() });
  });
  const last = points[points.length - 1];
  return <svg className={`path-overlay${onPointDown ? '' : ' passive'}`} aria-label={`${node.name} vector points`}>
    {Array.from({ length: Math.max(0, segments) }, (_, index) => {
      const d = curve(points[index], points[(index + 1) % points.length]);
      return <g key={`segment-${index}`}><path className="vector-outline" d={d} />
        {onSegmentDown && <path className="vector-segment" d={d} onPointerDown={event => {
          event.stopPropagation(); event.preventDefault();
          onSegmentDown(index, new DOMPoint(event.clientX, event.clientY).matrixTransform(frame.ctm.inverse()));
        }} />}</g>;
    })}
    {rubberBand && <path className="pen-rubber-band" d={curve(last, { ...rubberBand, inX: 0, inY: 0, outX: 0, outY: 0 })} />}
    {points.map((point, index) => {
      const anchor = at(point.x, point.y), handleIn = at(point.x + point.inX, point.y + point.inY), handleOut = at(point.x + point.outX, point.y + point.outY);
      return <g key={index}>
        {(point.inX || point.inY) ? <><line x1={anchor.x} y1={anchor.y} x2={handleIn.x} y2={handleIn.y} />
          <circle className="vector-handle" cx={handleIn.x} cy={handleIn.y} r={3.5} onPointerDown={down(index, 'in')} /></> : null}
        {(point.outX || point.outY) ? <><line x1={anchor.x} y1={anchor.y} x2={handleOut.x} y2={handleOut.y} />
          <circle className="vector-handle" cx={handleOut.x} cy={handleOut.y} r={3.5} onPointerDown={down(index, 'out')} /></> : null}
        <circle className={`vector-anchor${selectedPoint === index ? ' selected' : ''}${closing && index === 0 ? ' pen-start' : ''}`} cx={anchor.x} cy={anchor.y} r={4.5}
          onPointerDown={down(index, 'point')} />
      </g>;
    })}
  </svg>;
}
type ImagePlacementPatch = Pick<DesignNode, 'imageOffsetX' | 'imageOffsetY' | 'imageScaleX' | 'imageScaleY' | 'imageRotation'>;
type ImageDrag = { kind: 'move' | 'resize' | 'rotate'; hx: number; hy: number; pointer: number; clientX: number; clientY: number;
  start: ReturnType<typeof imagePlacement>; base: { width: number; height: number }; box: { width: number; height: number }; angle: number;
  centerX: number; centerY: number; pointerAngle: number };
const IMAGE_FITS = [['cover', 'Fill and crop'], ['contain', 'Fit inside'], ['stretch', 'Stretch'], ['original', 'Original size'], ['tile', 'Tile']] as const;
const roundTo = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
/** Clamps a picture placement into the layer schema's limits. */
function placementPatch(placement: ReturnType<typeof imagePlacement>): ImagePlacementPatch {
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  return { imageOffsetX: roundTo(clamp(placement.x, -50 * MAX_SIZE, 50 * MAX_SIZE), 2), imageOffsetY: roundTo(clamp(placement.y, -50 * MAX_SIZE, 50 * MAX_SIZE), 2),
    imageScaleX: roundTo(clamp(placement.scaleX, .01, 100), 4), imageScaleY: roundTo(clamp(placement.scaleY, .01, 100), 4),
    imageRotation: roundTo(((placement.rotation + 180) % 360 + 360) % 360 - 180, 1) };
}

function descendantsOf(nodes: DesignNode[], ids: string[]) {
  const descendants = new Set(ids);
  let previousSize = -1;
  while (previousSize !== descendants.size) {
    previousSize = descendants.size;
    nodes.forEach(node => { if (node.parent && descendants.has(node.parent)) descendants.add(node.id); });
  }
  return descendants;
}

/** A point in a layer's box (or on the face, for no parent) on the face; undefined under a stack, which places layers itself. */
function facePoint(point: DragPosition, parentId: string | null, nodes: DesignNode[]): DragPosition | undefined {
  const byId = new Map(nodes.map(item => [item.id, item]));
  let parent = parentId ? byId.get(parentId) : undefined;
  while (parent) {
    if (parent.layout !== 'absolute') return undefined;
    point = toParent(parent, point.x, point.y);
    parent = parent.parent ? byId.get(parent.parent) : undefined;
  }
  return point;
}

/** Where a layer's X/Y point (its pivot) is on the face. */
function worldPosition(node: DesignNode, nodes: DesignNode[]): DragPosition | undefined {
  return facePoint({ x: node.x, y: node.y }, node.parent, nodes);
}

function localPositionWithin(point: DragPosition, parentId: string | null, nodes: DesignNode[]): DragPosition | undefined {
  if (!parentId) return point;
  const byId = new Map(nodes.map(item => [item.id, item]));
  const chain: DesignNode[] = [];
  let parent = byId.get(parentId);
  while (parent) {
    if (parent.layout !== 'absolute') return undefined;
    chain.unshift(parent);
    parent = parent.parent ? byId.get(parent.parent) : undefined;
  }
  let local = point;
  for (const ancestor of chain) local = fromParent(ancestor, local.x, local.y);
  return local;
}

function nodeAngle(node: DesignNode, nodes: DesignNode[]) {
  const byId = new Map(nodes.map(item => [item.id, item]));
  let parent = node.parent ? byId.get(node.parent) : undefined;
  let angle = 0;
  while (parent) { angle += parent.rotation; parent = parent.parent ? byId.get(parent.parent) : undefined; }
  return angle * Math.PI / 180;
}

/** Whether X (or Y) places a layer: see src/layoutRules.ts. */
const usesPosition = (node: DesignNode, nodes: DesignNode[], axis: Axis) => layerAxisRules(node, nodes, axis).position;

// Centre and total angle of a visible, fixed-size layer whose ancestors all use absolute layout.
function transformBox(node: DesignNode, nodes: DesignNode[]) {
  if (sizingOf(node, 'x') !== 'fixed' || sizingOf(node, 'y') !== 'fixed') return undefined;
  const byId = new Map(nodes.map(item => [item.id, item]));
  for (let current: DesignNode | undefined = node; current; current = current.parent ? byId.get(current.parent) : undefined) {
    if (current.visible === false) return undefined;
  }
  const center = facePoint(toParent(node, node.width / 2, node.height / 2), node.parent, nodes);
  return center && { ...center, angle: nodeAngle(node, nodes) + node.rotation * Math.PI / 180 };
}

export function Designer({ component: incoming, components, functions = [], onChange, onDelete, notify, tab, setTab, panels, layersVisible = true, inspectorVisible = true, flushRef, onEditConverters, start }: {
  component: Component; components: Component[];
  /** Global functions in the project's scripts, for the component's script action. */
  functions?: string[]; onChange: (c: Component, removedDataRow?: number) => Promise<boolean>; onDelete: () => void; notify: (message: string, error?: boolean) => void;
  tab: 'design' | 'behavior'; setTab: (tab: 'design' | 'behavior') => void; panels: ReturnType<typeof usePanelLayout>; layersVisible?: boolean;
  /** Whether the inspector (the right panel) is shown; Visibility in the header hides it. */
  inspectorVisible?: boolean;
  /** Set to a function that hands any held edit to `onChange` at once (the app calls it before its own commands). */
  flushRef?: { current: (() => void) | undefined };
  /** Opens the project's converters (Lua functions bindings can run their values through). */
  onEditConverters?: () => void;
  /** The variant it opens on (a face and a data row), as Edit design passes the selected piece's; the front and first row when absent. */
  start?: DesignVariant;
}) {
  const [component, setComponent] = useState(incoming);
  const pending = useRef(0);
  const latestIncoming = useRef(incoming);
  latestIncoming.current = incoming;
  useEffect(() => { if (!pending.current) setComponent(incoming); }, [incoming]);
  const [face, setFace] = useState<Face>(() => startVariant(incoming, start).face);
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedPoint, setSelectedPoint] = useState(-1);
  const [toolMenu, setToolMenu] = useState<'shape' | 'grid' | null>(null);
  // The pen tool draws a new path point by point; everything else uses the selection tool.
  const [tool, setTool] = useState<'select' | 'pen'>('select');
  const [pen, setPen] = useState<PenDraft>();
  const [toolMenuPosition, setToolMenuPosition] = useState({ left: 0, top: 0 });
  const toolbar = useRef<HTMLDivElement>(null);
  useSmoothHorizontalWheel(toolbar);
  const [toolbarEdges, setToolbarEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const element = toolbar.current;
    if (!element) return;
    const measure = () => setToolbarEdges({ left: element.scrollLeft > 1, right: element.scrollLeft + element.clientWidth < element.scrollWidth - 1 });
    const scroll = () => { measure(); setToolMenu(null); };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener('scroll', scroll);
    measure();
    return () => { observer.disconnect(); element.removeEventListener('scroll', scroll); };
  }, []);
  const toggleToolMenu = (menu: 'shape' | 'grid', button: HTMLButtonElement) => {
    const rect = button.getBoundingClientRect();
    setToolMenuPosition({ left: Math.max(8, Math.min(cssPx(rect.left), cssPx(window.innerWidth) - 180)), top: cssPx(rect.bottom) + 4 });
    setToolMenu(toolMenu === menu ? null : menu);
  };
  useEffect(() => {
    if (!toolMenu) return;
    const dismiss = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.designer-tool-menu,.designer-toolbar-popover')) setToolMenu(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [toolMenu]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [draggedLayer, setDraggedLayer] = useState<string[]>([]);
  const [dropTarget, setDropTarget] = useState<{ id: string; mode: 'inside' | 'before' | 'after' }>();
  const [dataOpen, setDataOpen] = useState(false);
  const [dataView, setDataView] = useState<'sheet' | 'csv' | 'link'>('sheet');
  const [csv, setCsv] = useState(component.csv);
  const [row, setRow] = useState(() => startVariant(incoming, start).row);
  useEffect(() => { setRow(current => Math.min(current, Math.max(0, component.rows.length - 1))); }, [component.rows.length]);
  const [zoom, setZoom] = useState(1.45);
  // Drags and resizes snap to about one screen pixel, so they stay smooth when zoomed in.
  const precision = zoomPrecision(zoom);
  const [history, setHistory] = useState<Component[]>([]);
  const [future, setFuture] = useState<Component[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [dragPreview, setDragPreview] = useState<Record<string, DragPosition>>();
  const [pointPreview, setPointPreview] = useState<{ nodeId: string; pointIndex: number; point: DesignNode['points'][number] }>();
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const designer = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  /** Zooms so the whole component shows in the view, with room around it. */
  const fitView = () => {
    const element = stage.current;
    if (element?.clientWidth && element.clientHeight) setZoom(clampZoom(Math.min((element.clientWidth - 80) / component.width, (element.clientHeight - 80) / component.height)));
  };
  // A component far larger than the view at this zoom (a picture at its pixel size, say) opens fitted.
  useLayoutEffect(() => {
    const element = stage.current;
    if (element?.clientWidth && (component.width * zoom > element.clientWidth * 10 || component.height * zoom > element.clientHeight * 10)) fitView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [component.id]);
  const spacePressed = useRef(false);
  const spacePanned = useRef(false);
  // `tap`: a finger on the empty canvas, which pans it; lifted where it pressed, it clears the selection as a click does.
  const panning = useRef<{ pointer: number; x: number; y: number; panX: number; panY: number; tap?: boolean }>(null);
  const zoomAnchor = useRef<{ x: number; y: number; relativeX: number; relativeY: number }>(null);
  // Touch: the fingers on the canvas (where each pressed, where it is, and what it pressed), and a two-finger pinch,
  // which zooms about the point between the fingers and pans as they move together (see src/touchGestures.ts).
  const fingers = useRef(new Map<number, { startX: number; startY: number; x: number; y: number; target: EventTarget | null }>());
  const pinch = useRef<{ ids: [number, number]; distance: number; zoom: number; relativeX: number; relativeY: number } | null>(null);
  const clipboard = useRef<{ componentId: string; face: Face; nodes: DesignNode[] }>(null);
  const artboard = useRef<HTMLDivElement>(null);
  const dragging = useRef<LayerDrag>(null);
  const handleDragging = useRef<HandleDrag>(null);
  const [hoverLayer, setHoverLayer] = useState<{ id: string; left: number; top: number; width: number; height: number }>();
  useEffect(() => setHoverLayer(undefined), [zoom, pan]);
  const [handlePreview, setHandlePreview] = useState<{ id: string; patch: Partial<DesignNode> }>();
  // The component's pivot while its marker is dragged (committed on release).
  const [piecePivotPreview, setPiecePivotPreview] = useState<Point>();
  const memoryFields = useContext(MemoryBindings);
  const projectConverters = useContext(ProjectConverters) ?? [];
  // The layer property whose binding is being edited under its field (see bindable below).
  const [bindingOpen, setBindingOpen] = useState<string>();
  // Double-clicking an image layer edits where its picture sits inside the layer's frame.
  const [imageEdit, setImageEdit] = useState<string>();
  // The component's grid selected in the Layers panel (its settings in the inspector, its bounds and points on the
  // canvas), with its selected snap point; a grid being dragged on the canvas before it's saved; and a grid row being
  // dragged in the Layers panel to another place in the list.
  const [gridEdit, setGridEdit] = useState<{ grid: string; point?: string }>();
  const [gridDraft, setGridDraft] = useState<ComponentGrid>();
  const [gridPreview, setGridPreview] = useState<ComponentGrid>();
  const [gridDrag, setGridDrag] = useState<string>();
  const [gridDrop, setGridDrop] = useState<{ id: string; mode: 'before' | 'after' }>();
  const imageDragging = useRef<ImageDrag>(null);
  const [imagePreview, setImagePreview] = useState<{ id: string; patch: ImagePlacementPatch }>();
  const pointDragging = useRef<PointDrag>(null);
  const pointSelectionNode = useRef<string | undefined>(undefined);
  const lastAnchorDown = useRef<{ nodeId: string; index: number; time: number } | null>(null);
  // Continuous edits from one control (typing, sliders, scrubbing, held nudges) share a single undo entry.
  const editSession = useRef<{ target: unknown; recorded: boolean } | null>(null);
  const beginEdit = (target: unknown) => { if (editSession.current?.target !== target) editSession.current = { target, recorded: false }; };
  const endEdit = (target: unknown) => { if (editSession.current?.target === target) { editSession.current = null; flushLatest.current(); } };
  // The number field or slider being pressed: a scrub (on its number or its arrows) leaves the field, so its edits share
  // an entry while the pointer is down rather than while the field has focus.
  const pressed = useRef<HTMLInputElement | null>(null);
  const pressedControl = (target: EventTarget | null) => !(target instanceof Element) ? null
    : target.closest('.number-input')?.querySelector('input') ?? (target instanceof HTMLInputElement && ['number', 'range'].includes(target.type) ? target : null);
  const releasePress = (target: EventTarget) => { const control = pressed.current; pressed.current = null; endEdit(control ?? target); };
  const isFormControl = (target: EventTarget) => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
  useEffect(() => {
    const element = designer.current; if (!element) return;
    const change = (event: Event) => endEdit(event.target);
    element.addEventListener('change', change);
    return () => element.removeEventListener('change', change);
  }, []);
  const nodes = component[face];
  // A layer picked (on the canvas too) shows in the Layers panel: frames closed around it open, and the list scrolls to
  // it. Once per selection, so closing a frame around it later stays closed.
  const layerList = useRef<HTMLDivElement>(null);
  const revealedLayers = useRef('');
  useEffect(() => {
    const key = selected.join(' ');
    if (revealedLayers.current === key) return;
    const around = new Set<string>();
    for (const id of selected) {
      for (let parent = nodes.find(item => item.id === id)?.parent; parent && !around.has(parent); parent = nodes.find(item => item.id === parent)?.parent) around.add(parent);
    }
    if ([...around].some(id => collapsed.has(id))) {
      setCollapsed(current => new Set([...current].filter(id => !around.has(id))));
      return;
    }
    revealedLayers.current = key;
    const last = selected.at(-1);
    if (last) layerList.current?.querySelector(`[data-layer-id="${CSS.escape(last)}"]`)?.scrollIntoView({ block: 'nearest' });
  });
  const componentGrids = component.grids ?? [];
  // A grid being dragged on the canvas (gridDraft) shows in its settings too; one whose settings are being changed
  // (gridPreview, from a field being scrubbed or typed) shows on the canvas only, until the field reports it.
  const draftedGrids = gridDraft ? componentGrids.map(grid => grid.id === gridDraft.id ? gridDraft : grid) : componentGrids;
  const shownGrids = gridPreview ? draftedGrids.map(grid => grid.id === gridPreview.id ? gridPreview : grid) : draftedGrids;
  const editedGrid = gridEdit ? draftedGrids.find(grid => grid.id === gridEdit.grid) : undefined;
  const previewedGrid = gridEdit ? shownGrids.find(grid => grid.id === gridEdit.grid) : undefined;
  const selectedNodes = selected.map(id => nodes.find(item => item.id === id)).filter((item): item is DesignNode => !!item);
  const node = selectedNodes[0];
  // Which of X/Y, Width/Height and the margins apply to the selection, per axis (src/layoutRules.ts): a field is
  // enabled when it applies to any selected layer.
  const xRules = selectedNodes.map(item => layerAxisRules(item, nodes, 'x')), yRules = selectedNodes.map(item => layerAxisRules(item, nodes, 'y'));
  const positionsX = xRules.some(rules => rules.position), positionsY = yRules.some(rules => rules.position);
  const sizesX = xRules.some(rules => rules.size), sizesY = yRules.some(rules => rules.size);
  const marginsX = xRules.some(rules => rules.margins), marginsY = yRules.some(rules => rules.margins);
  // A Hug or Fill layer's size comes from the layout, so the inspector shows its measured size (in design pixels; the
  // artboard is scaled by a transform, which offsetWidth ignores), and switching it to Fixed keeps that size.
  const [measured, setMeasured] = useState<{ id: string; width: number; height: number }>();
  useLayoutEffect(() => {
    if (!node || (sizesX && sizesY)) { if (measured) setMeasured(undefined); return; }
    const element = artboard.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(node.id)}"]`);
    const next = element ? { id: node.id, width: Math.round(element.offsetWidth * 100) / 100, height: Math.round(element.offsetHeight * 100) / 100 } : undefined;
    if (next?.id !== measured?.id || next?.width !== measured?.width || next?.height !== measured?.height) setMeasured(next);
  });
  const shownSize = (axis: Axis) => {
    const rules = axis === 'x' ? xRules[0] : yRules[0];
    if (!node || rules?.size || measured?.id !== node.id) return axis === 'x' ? node?.width ?? 0 : node?.height ?? 0;
    return axis === 'x' ? measured.width : measured.height;
  };
  /** A layer's shown size in design pixels: its Width/Height, or what Hug and Fill lay it out at. */
  const shownSizeOf = (item: DesignNode) => {
    const element = artboard.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(item.id)}"]`);
    const measure = (axis: Axis, stored: number, laidOut: number | undefined) => sizingOf(item, axis) === 'fixed' || !laidOut ? stored : Math.round(laidOut * 100) / 100;
    return { width: measure('x', item.width, element?.offsetWidth), height: measure('y', item.height, element?.offsetHeight) };
  };
  /** Sets a sizing on every selected layer that can use it; switching to Fixed keeps the size it showed. */
  const setSizing = (axis: Axis, mode: SizingMode) => updateEach(item => {
    if (sizingUnavailable(item, nodes, axis, mode)) return undefined;
    const key = axis === 'x' ? 'widthMode' : 'heightMode', size = axis === 'x' ? 'width' : 'height';
    return { [key]: mode, ...mode === 'fixed' && sizingOf(item, axis) !== 'fixed' ? { [size]: Math.max(1, shownSizeOf(item)[size]) } : {} };
  });
  /** Moves the selected layers' pivots (an axis left undefined keeps its own), keeping each layer where it is. */
  const setPivot = (pivotX?: number, pivotY?: number) => updateEach(item => {
    const current = pivotOf(item), size = shownSizeOf(item);
    return repivoted(item, pivotX ?? current.x, pivotY ?? current.y, size.width, size.height,
      { x: layerAxisRules(item, nodes, 'x').position, y: layerAxisRules(item, nodes, 'y').position });
  });
  const pivot = node && pivotOf(node);
  const pivotMixed = !!pivot && selectedNodes.some(item => pivotOf(item).x !== pivot.x || pivotOf(item).y !== pivot.y);
  /** Auto font size needs a set box to fit, so a text that hugs its words gets the size it showed instead. */
  const setAutoFontSize = (on: boolean) => updateEach(item => {
    if (item.type !== 'text') return undefined;
    if (!on) return { autoFontSize: false };
    const shown = shownSizeOf(item);
    return { autoFontSize: true, minFontSize: item.minFontSize ?? Math.min(8, item.fontSize),
      ...sizingOf(item, 'x') === 'hug' ? { widthMode: 'fixed' as const, width: Math.max(1, shown.width) } : {},
      ...sizingOf(item, 'y') === 'hug' ? { heightMode: 'fixed' as const, height: Math.max(1, shown.height) } : {} };
  });
  const [listBinding, setListBinding] = useState<string>();
  useEffect(() => { setBindingOpen(undefined); setListBinding(undefined); }, [node?.id]);
  useEffect(() => {
    if (pointSelectionNode.current !== node?.id) { pointSelectionNode.current = node?.id; setSelectedPoint(-1); return; }
    if (node?.type === 'shape' && node.shapeKind === 'path' && node.points.length) setSelectedPoint(index => Math.min(index, node.points.length - 1));
    else setSelectedPoint(-1);
  }, [node?.id, node?.type === 'shape' ? node.points.length : 0]);
  const send = async (next: Component, removedDataRow?: number) => {
    const success = await onChange(next, removedDataRow);
    pending.current--;
    if (!success && !pending.current) setComponent(latestIncoming.current);
    return success;
  };
  // Continuous edits (color pickers, scrubbing, sliders, typing, held nudges) show on the canvas at once but reach
  // the app only after a short pause or when the edit ends, so the app doesn't re-check and re-render every tick.
  const held = useRef<{ next: Component; done: ((success: boolean) => void)[] } | null>(null);
  const heldTimer = useRef<number>(undefined);
  const flushHeld = () => {
    window.clearTimeout(heldTimer.current); heldTimer.current = undefined;
    const item = held.current;
    if (!item) return;
    held.current = null;
    void send(item.next).then(success => item.done.forEach(resolve => resolve(success)));
  };
  const flushLatest = useRef(flushHeld);
  flushLatest.current = flushHeld;
  useEffect(() => {
    const flush = () => flushLatest.current();
    const hidden = () => { if (document.visibilityState === 'hidden') flush(); };
    if (flushRef) flushRef.current = flush;
    window.addEventListener('pagehide', flush); document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', hidden);
      if (flushRef?.current === flush) flushRef.current = undefined;
      flush();
    };
  }, [flushRef]);
  const commit = (next: Component, removedDataRow?: number, defer = false): Promise<boolean> => {
    setComponent(next);
    if (defer && removedDataRow === undefined) {
      if (held.current) held.current.next = next;
      else { pending.current++; held.current = { next, done: [] }; }
      window.clearTimeout(heldTimer.current);
      heldTimer.current = window.setTimeout(() => flushLatest.current(), 200);
      const item = held.current;
      return new Promise(resolve => item.done.push(resolve));
    }
    flushHeld();
    pending.current++;
    return send(next, removedDataRow);
  };
  const update = (patch: Partial<Component>, removedDataRow?: number) => {
    const target = editSession.current?.target;
    const session = target === 'nudge' || target === document.activeElement || (!!target && target === pressed.current) ? editSession.current : null;
    if (!session?.recorded) setHistory(h => [...h.slice(-39), structuredClone(component)]);
    if (session) session.recorded = true;
    setFuture([]);
    return commit({ ...component, ...patch }, removedDataRow, !!session);
  };
  /**
   * The component's pivot (see src/pieceGeometry.ts): the point its pieces' X/Y place and they turn and scale about. Only
   * components with pieces on the table have one; the centre is stored as none.
   */
  const hasPieces = isPlaceable(component) || component.kind === 'bag';
  const piecePivot = piecePivotPreview ?? componentPivot(component);
  const setPiecePivot = (x: number, y: number) => update(x === .5 && y === .5 ? { pivotX: undefined, pivotY: undefined } : { pivotX: x, pivotY: y });
  /** The pivot under the pointer, snapping to the corners, edge middles and centre within 8 screen pixels. */
  const piecePivotAt = (clientX: number, clientY: number): Point => {
    const rect = artboard.current!.getBoundingClientRect();
    const along = (offset: number, size: number) => [0, .5, 1].find(fraction => Math.abs(offset - fraction * size) <= 8)
      ?? Math.round(Math.max(-PIVOT_LIMIT, Math.min(PIVOT_LIMIT, offset / size)) * 100) / 100;
    return { x: along(clientX - rect.left, rect.width), y: along(clientY - rect.top, rect.height) };
  };
  const updateNode = (patch: Partial<DesignNode>) => {
    try {
      return update({ [face]: nodes.map(item => {
        if (!selected.includes(item.id)) return item;
        const next = { ...item, ...patch };
        const parent = nodes.find(candidate => candidate.id === next.parent);
        return (patch.points || patch.strokeWidth !== undefined || patch.stroke !== undefined || patch.pathClosed !== undefined)
          && (!parent || parent.layout === 'absolute') ? expandPathBounds(next) : next;
      }) });
    } catch (error) { notify(error instanceof Error ? error.message : 'Unable to edit path.', true); return Promise.resolve(false); }
  };
  /**
   * A component's grids change by design edits (undoable like layers); a grid that isn't a points grid drops its points.
   * New ones cover the whole component, their points half a cell in from its corner.
   */
  const saveGrids = (grids: ComponentGrid[]) => update({ grids: grids.length ? grids.map(grid => grid.shape === 'points' ? grid : (({ points: _p, pointGroups: _g, ...rest }) => rest)(grid)) : undefined });
  const gridActions: GridActions<ComponentGrid> = {
    save: grid => void saveGrids(componentGrids.map(item => item.id === grid.id ? grid : item)),
    add: grid => {
      if (componentGrids.length >= 20) { notify('A component can carry at most 20 grids.', true); return false; }
      void saveGrids([...componentGrids, grid]);
      return true;
    },
    remove: id => { void saveGrids(componentGrids.filter(item => item.id !== id)); if (gridEdit?.grid === id) setGridEdit(undefined); },
    reorder: ids => void saveGrids(ids.map(id => componentGrids.find(item => item.id === id)!)),
    create: (shape, grids) => {
      const grid = newGrid(shape, grids), size = shape === 'hex' ? 60 : 50;
      return { ...grid, size, offsetX: shape === 'points' ? 0 : size / 2, offsetY: shape === 'points' ? 0 : size / 2, bounds: { x: 0, y: 0, width: component.width, height: component.height } };
    },
  };
  const gridTags = useMemo(() => [...new Set(components.flatMap(componentGridTags))].sort((a, b) => a.localeCompare(b)), [components]);
  /** Selects a grid as a layer: its settings show in the inspector, and its bounds and points are edited on the canvas. */
  const selectGrid = (id: string) => { setSelected([]); setImageEdit(undefined); if (tool === 'pen') finishPen(false); setGridEdit({ grid: id }); };
  /** Adds a grid of a shape (from the toolbar) over the whole component, and selects it. */
  const addGrid = async (shape: ComponentGrid['shape']) => {
    setToolMenu(null);
    if (componentGrids.length >= 20) { notify('A component can carry at most 20 grids.', true); return; }
    const grid = gridActions.create!(shape, componentGrids);
    if (await saveGrids([...componentGrids, grid])) selectGrid(grid.id);
  };
  // Selecting a layer deselects the grid, and so does the grid going away (deleted, or undone).
  useEffect(() => { if (selected.length && gridEdit) { setGridEdit(undefined); setGridDraft(undefined); } }, [selected.length]);
  useEffect(() => { if (gridEdit && !componentGrids.some(grid => grid.id === gridEdit.grid)) setGridEdit(undefined); }, [componentGrids, gridEdit]);
  useEffect(() => setGridPreview(undefined), [gridEdit?.grid]);
  /** Moves a dragged grid row before or after another one; the first grid takes pieces first. */
  const dropGrid = (target: string, mode: 'before' | 'after') => {
    if (!gridDrag || gridDrag === target) return;
    const ids = componentGrids.map(item => item.id).filter(id => id !== gridDrag);
    ids.splice(ids.indexOf(target) + (mode === 'after' ? 1 : 0), 0, gridDrag);
    gridActions.reorder(ids);
  };
  /** Applies a patch worked out for each selected layer; undefined leaves that layer as it is. */
  const updateEach = (patchOf: (item: DesignNode) => Partial<DesignNode> | undefined) =>
    update({ [face]: nodes.map(item => { if (!selected.includes(item.id)) return item; const patch = patchOf(item); return patch ? { ...item, ...patch } : item; }) });
  const toggleLayerVisibility = (item: DesignNode) => {
    void update({ [face]: nodes.map(candidate => candidate.id === item.id ? { ...candidate, visible: item.visible === false } : candidate) });
  };
  const addNode = (type: DesignNode['type'], shapeKind: DesignNode['shapeKind'] = 'rectangle') => {
    const parentCandidate = selectedNodes.length === 1 ? selectedNodes[0] : undefined;
    const parent = parentCandidate && (parentCandidate.type === 'frame' || (type === 'shape' && parentCandidate.type === 'compound')) ? parentCandidate.id : null;
    const next = makeNode(type, {
      parent, ...(type === 'shape' ? { shapeKind, width: 100, height: 100,
        points: shapeKind === 'path' ? [{ x: 12, y: 12, inX: 0, inY: 0, outX: 0, outY: 0 },
          { x: 88, y: 12, inX: 0, inY: 0, outX: 0, outY: 0 },
          { x: 88, y: 88, inX: 0, inY: 0, outX: 0, outY: 0 },
          { x: 12, y: 88, inX: 0, inY: 0, outX: 0, outY: 0 }] : [] } : {}),
    });
    update({ [face]: [...nodes, next] });
    setSelected([next.id]);
  };
  // A linked component starts empty; the component it shows is chosen in the Design panel.
  const addLinkedComponent = () => {
    const parent = selectedNodes.length === 1 && selectedNodes[0].type === 'frame' ? selectedNodes[0].id : null;
    const nested = makeNode('component', { name: 'Linked component', width: 150, height: 150, fill: 'transparent', parent, dataSource: 'inherit' });
    update({ [face]: [...nodes, nested] }); setSelected([nested.id]); setTab('design');
  };
  const convertSelection = () => {
    try { const result = convertToPaths(nodes, selected); update({ [face]: result.nodes }); setSelected(result.selected); setSelectedPoint(-1); }
    catch (error) { notify(error instanceof Error ? error.message : 'Unable to convert to a path.', true); }
  };
  // ---------- pen tool ----------
  const artboardPoint = (clientX: number, clientY: number) => {
    const rect = artboard.current!.getBoundingClientRect();
    return { x: snapTo(cssPx(clientX - rect.left) / zoom, precision), y: snapTo(cssPx(clientY - rect.top) / zoom, precision) };
  };
  const finishPen = (closed = false) => {
    const draft = pen;
    setPen(undefined); setTool('select');
    if (!draft || draft.node.points.length < 2) return;
    try {
      const finished = fitPathBounds({ ...draft.node, pathClosed: closed && draft.node.points.length >= 3 });
      void update({ [face]: [...nodes, finished] }); setSelected([finished.id]); setSelectedPoint(-1);
    } catch (error) { notify(error instanceof Error ? error.message : 'Unable to finish the path.', true); }
  };
  const startPen = () => { setTool('pen'); setPen(undefined); setSelected([]); setImageEdit(undefined); setToolMenu(null); };
  const penDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!artboard.current) return;
    const point = artboardPoint(event.clientX, event.clientY);
    const anchor: VectorPoint = { ...point, inX: 0, inY: 0, outX: 0, outY: 0 };
    if (!pen) {
      if (nodes.length >= 300) { notify('A face cannot contain more than 300 layers.', true); return; }
      // Drawn in component coordinates; finishing fits the layer's box to the points.
      const node = makeNode('shape', { name: 'Path', shapeKind: 'path', x: 0, y: 0, width: component.width, height: component.height,
        fill: 'transparent', stroke: '#253d37', strokeWidth: 2, pathClosed: false, points: [anchor] });
      setPen({ node, drag: { pointer: event.pointerId, index: 0 } });
    } else {
      const points = pen.node.points;
      const near = (other: VectorPoint) => Math.hypot(other.x - point.x, other.y - point.y) * zoom < 8;
      if (points.length >= 3 && near(points[0])) { finishPen(true); return; }
      if (points.length >= 2 && near(points[points.length - 1])) { finishPen(false); return; }
      if (points.length >= 128) { notify('Paths are limited to 128 points.', true); return; }
      setPen({ node: { ...pen.node, points: [...points, anchor] }, drag: { pointer: event.pointerId, index: points.length } });
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const penMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!pen || !artboard.current) return;
    const point = artboardPoint(event.clientX, event.clientY);
    if (pen.drag?.pointer !== event.pointerId) { setPen({ ...pen, hover: point }); return; }
    // Dragging out of a new point pulls symmetric Bézier handles; a click keeps a sharp corner.
    const index = pen.drag.index, anchor = pen.node.points[index];
    const outX = point.x - anchor.x, outY = point.y - anchor.y, sharp = Math.hypot(outX, outY) * zoom < 3;
    setPen({ ...pen, hover: undefined, node: { ...pen.node, points: pen.node.points.map((value, i) => i !== index ? value
      : { ...value, outX: sharp ? 0 : outX, outY: sharp ? 0 : outY, inX: sharp ? 0 : -outX, inY: sharp ? 0 : -outY }) } });
  };
  const penUp = (event: PointerEvent<HTMLDivElement>) => { if (pen?.drag?.pointer === event.pointerId) setPen({ ...pen, drag: undefined }); };
  const createGroup = () => {
    if (!selectedNodes.length) {
      const empty = makeNode('frame', { name: 'Empty', fill: 'transparent', width: 180, height: 120 });
      if (nodes.length >= 300) { notify('A face cannot contain more than 300 layers.', true); return; }
      update({ [face]: [...nodes, empty] }); setSelected([empty.id]); return;
    }
    try { const result = groupLayers(nodes, selected); update({ [face]: result.nodes }); setSelected(result.selected); }
    catch (error) { notify(error instanceof Error ? error.message : 'Unable to group layers.', true); }
  };
  const orderLayers = (move: OrderMove) => {
    const next = reorderLayers(nodes, selected, move);
    if (next.some((item, index) => item !== nodes[index])) void update({ [face]: next });
  };
  const removeNode = () => {
    if (!selected.length) return;
    const remove = descendantsOf(nodes, selected);
    const survivors = nodes.filter(item => !remove.has(item.id));
    if (survivors.some(item => item.type === 'compound' && survivors.filter(child => child.parent === item.id).length < 2)) {
      notify('Live compounds need at least two source shapes. Uncombine or delete the compound instead.', true); return;
    }
    update({ [face]: survivors });
    setSelected([]);
  };
  const makeCompound = (compoundOperation: DesignNode['compoundOperation']) => {
    try { const result = combineLayers(nodes, selected, compoundOperation); update({ [face]: result.nodes }); setSelected(result.selected); }
    catch (error) { notify(error instanceof Error ? error.message : 'Unable to create a live compound.', true); }
  };
  const uncombine = () => {
    try { const result = uncombineLayers(nodes, selected); update({ [face]: result.nodes }); setSelected(result.selected); }
    catch (error) { notify(error instanceof Error ? error.message : 'Unable to uncombine shapes.', true); }
  };
  const canUngroup = selectedNodes.length > 0 && selectedNodes.every(item => item.type === 'frame');
  // Shapes and boolean groups can be combined, uncombined and converted to pen paths.
  const vectorSelection = selectedNodes.length > 0 && selectedNodes.every(item => item.type === 'shape' || item.type === 'compound');
  const canConvert = vectorSelection && selectedNodes.some(item => !(item.type === 'shape' && item.shapeKind === 'path'));
  const ungroupSelection = () => {
    try { const result = ungroupLayers(nodes, selected); update({ [face]: result.nodes }); setSelected(result.selected); }
    catch (error) { notify(error instanceof Error ? error.message : 'Unable to ungroup layers.', true); }
  };
  const pointDown = ({ nodeId, pointIndex, handle, event, inverse }: PointEdit) => {
    event.preventDefault();
    const selectedNode = nodes.find(item => item.id === nodeId);
    if (!selectedNode) return;
    setSelected([nodeId]); setSelectedPoint(pointIndex);
    if (handle === 'point' && event.altKey) { lastAnchorDown.current = null; deletePoint(pointIndex); return; }
    if (handle === 'point') {
      const previous = lastAnchorDown.current, time = performance.now();
      if (previous?.nodeId === nodeId && previous.index === pointIndex && time - previous.time < 450) {
        lastAnchorDown.current = null; toggleHandles(nodeId, pointIndex); return;
      }
      lastAnchorDown.current = { nodeId, index: pointIndex, time };
    }
    const start = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
    pointDragging.current = { nodeId, pointIndex, handle, pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY,
      inverse, localX: start.x, localY: start.y, point: { ...selectedNode.points[pointIndex] } };
    artboard.current?.setPointerCapture(event.pointerId);
  };
  const appendPoint = () => {
    if (selected.length !== 1 || node?.type !== 'shape' || node.shapeKind !== 'path') return;
    if (node.points.length >= 128) { notify('Paths are limited to 128 points.', true); return; }
    const index = Math.max(0, Math.min(selectedPoint, node.points.length - 1)), from = node.points[index];
    const points = [...node.points];
    const hasNext = index + 1 < points.length || node.pathClosed;
    if (!hasNext) {
      points.push({ x: from.x + Math.min(node.width, node.height) / 6, y: from.y, inX: 0, inY: 0, outX: 0, outY: 0 });
      setSelectedPoint(points.length - 1);
    } else {
      points.splice(0, points.length, ...splitPathSegment(points, index, .5));
      setSelectedPoint(index + 1);
    }
    updateNode({ points }); setSelectedPoint(index + 1);
  };
  const deletePoint = (index = selectedPoint) => {
    if (selected.length !== 1 || node?.type !== 'shape' || node.shapeKind !== 'path') return;
    if (index < 0 || index >= node.points.length) return;
    if (node.points.length <= (node.pathClosed ? 3 : 2)) { notify(`A ${node.pathClosed ? 'closed' : 'open'} path needs at least ${node.pathClosed ? 3 : 2} points.`, true); return; }
    const points = node.points.filter((_, pointIndex) => pointIndex !== index);
    updateNode({ points }); setSelectedPoint(Math.max(0, Math.min(index, points.length - 1)));
  };
  const segmentDown = (nodeId: string, index: number, point: DOMPoint) => {
    const shape = nodes.find(item => item.id === nodeId);
    if (!shape || shape.points.length >= 128) { notify('Paths are limited to 128 points.', true); return; }
    const t = closestSegmentParameter(segmentControls(shape.points[index], shape.points[(index + 1) % shape.points.length]), [point.x, point.y]);
    if (t <= .001 || t >= .999) return;
    updateNode({ points: splitPathSegment(shape.points, index, t) }); setSelectedPoint(index + 1);
  };
  const toggleHandles = (nodeId: string, index: number) => {
    if (node?.id !== nodeId) return;
    const point = node.points[index], size = Math.min(node.width, node.height) / 6;
    const expanded = !!(point.inX || point.inY || point.outX || point.outY);
    updateNode({ points: node.points.map((value, i) => i !== index ? value : {
      ...value, inX: expanded ? 0 : -size, inY: 0, outX: expanded ? 0 : size, outY: 0,
    }) });
    setSelectedPoint(index);
  };
  const undo = () => {
    editSession.current = null;
    const previous = history.at(-1); if (!previous) return;
    setHistory(history.slice(0, -1)); setFuture([...future, component]);
    setSelected(current => current.filter(id => previous[face].some(item => item.id === id))); void commit(previous);
  };
  const redo = () => {
    editSession.current = null;
    const next = future.at(-1); if (!next) return;
    setFuture(future.slice(0, -1)); setHistory([...history, component]);
    setSelected(current => current.filter(id => next[face].some(item => item.id === id))); void commit(next);
  };
  useEffect(() => {
    const isBlocked = (target: EventTarget | null) => {
      const element = target instanceof Element ? target : null;
      return !!document.querySelector('[role="dialog"], [aria-modal="true"]') ||
        !!element?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') ||
        !!(element && element !== document.body && !designer.current?.contains(element));
    };
    const keydown = (event: KeyboardEvent) => {
      if (isBlocked(event.target)) return;
      if (event.code === 'Space' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        spacePressed.current = true;
        if (!(event.target instanceof Element && event.target.closest('button, a'))) event.preventDefault();
        return;
      }
      const command = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (key === 'escape' && toolMenu) { event.preventDefault(); setToolMenu(null); return; }
      // With a grid selected, Escape deselects its snap point, or else the grid; Delete removes the selected point, or
      // else the grid.
      if (gridEdit && !command) {
        if (key === 'escape') { event.preventDefault(); if (gridEdit.point) setGridEdit({ grid: gridEdit.grid }); else setGridEdit(undefined); return; }
        if (key === 'delete' || key === 'backspace') {
          event.preventDefault();
          if (editedGrid?.shape === 'points' && gridEdit.point) {
            gridActions.save({ ...editedGrid, points: (editedGrid.points ?? []).filter(point => point.id !== gridEdit.point) });
            setGridEdit({ ...gridEdit, point: undefined });
          } else if (editedGrid) gridActions.remove(editedGrid.id);
          return;
        }
      }
      if (tool === 'pen' && !command) {
        if (key === 'enter' || key === 'escape') { event.preventDefault(); finishPen(false); return; }
        if ((key === 'backspace' || key === 'delete') && pen) {
          event.preventDefault();
          if (pen.node.points.length > 1) setPen({ ...pen, drag: undefined, node: { ...pen.node, points: pen.node.points.slice(0, -1) } }); else setPen(undefined);
          return;
        }
      }
      if (!command && !event.shiftKey && !event.altKey && (key === 'p' || key === 'v') && !event.repeat) {
        event.preventDefault();
        if (key === 'p') { if (tool !== 'pen') startPen(); } else if (tool === 'pen') finishPen(false);
        return;
      }
      if (command && key === 'e' && !event.shiftKey && !event.altKey && selected.length) { event.preventDefault(); convertSelection(); return; }
      if ((key === 'escape' || key === 'enter') && imageEdit) { event.preventDefault(); setImageEdit(undefined); return; }
      if (event.altKey) return;
      try {
        if (command && key === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); }
        else if (command && key === 'y' && !event.shiftKey) { event.preventDefault(); redo(); }
        else if (command && key === 'a' && !event.shiftKey) { event.preventDefault(); setSelected(nodes.filter(item => !item.parent).map(item => item.id)); }
        else if (command && (key === 'c' || key === 'x') && !event.shiftKey && selected.length) {
          event.preventDefault(); clipboard.current = { componentId: component.id, face, nodes: copySubtrees(nodes, selected) };
          if (key === 'x') removeNode();
        } else if (command && (key === 'v' || key === 'd') && !event.shiftKey) {
          if (key === 'v' && !clipboard.current) return;
          event.preventDefault();
          const copied = key === 'd' ? copySubtrees(nodes, selected) : clipboard.current!.nodes;
          if (key === 'v' && (clipboard.current!.componentId !== component.id || clipboard.current!.face !== face)) throw new Error('Paste layers into their original component face.');
          const result = pasteSubtrees(nodes, copied); update({ [face]: result.nodes }); setSelected(result.selected);
        } else if (command && (event.code === 'BracketRight' || event.code === 'BracketLeft') && selected.length) {
          // Ctrl/Cmd+] and [ step layers forward or backward; with Shift, to the front or back. The physical keys are
          // matched, since Shift changes the typed character.
          event.preventDefault();
          const up = event.code === 'BracketRight';
          orderLayers(event.shiftKey ? up ? 'front' : 'back' : up ? 'forward' : 'backward');
        } else if (command && key === 'g') {
          event.preventDefault();
          if (event.shiftKey) {
            const result = selectedNodes.length && selectedNodes.every(item => item.type === 'compound')
              ? uncombineLayers(nodes, selected) : ungroupLayers(nodes, selected);
            update({ [face]: result.nodes }); setSelected(result.selected);
          }
          else if (selected.length && canUngroup) ungroupSelection();
          else if (selected.length) createGroup();
        } else if (!command && (key === 'delete' || key === 'backspace') && selected.length) {
          event.preventDefault(); if (node?.shapeKind === 'path' && node.type === 'shape' && selected.length === 1 && selectedPoint >= 0) deletePoint(); else removeNode();
        } else if (!command && key === 'escape') { event.preventDefault(); setSelected([]); }
        else if (!command && ['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key) && selected.length) {
          event.preventDefault();
          const roots = selectedRoots(nodes, selected);
          if (roots.some(item => item.parent && nodes.find(parent => parent.id === item.parent)?.layout !== 'absolute')) throw new Error('Flow-layout children cannot be nudged.');
          const distance = event.shiftKey ? 10 : 1;
          const dx = key === 'arrowright' ? distance : key === 'arrowleft' ? -distance : 0;
          const dy = key === 'arrowdown' ? distance : key === 'arrowup' ? -distance : 0;
          const ids = new Set(roots.map(item => item.id));
          if (event.repeat) beginEdit('nudge'); else editSession.current = { target: 'nudge', recorded: false };
          update({ [face]: nodes.map(item => {
            if (!ids.has(item.id)) return item;
            const angle = nodeAngle(item, nodes);
            return { ...item, x: item.x + dx * Math.cos(angle) + dy * Math.sin(angle), y: item.y - dx * Math.sin(angle) + dy * Math.cos(angle) };
          }) });
        }
      } catch (error) { notify(error instanceof Error ? error.message : 'Unable to edit layers.', true); }
    };
    const keyup = (event: KeyboardEvent) => {
      if (event.key.startsWith('Arrow')) endEdit('nudge');
      if (event.code === 'Space') { if (spacePanned.current) event.preventDefault(); spacePressed.current = false; spacePanned.current = false; }
    };
    const blur = () => { spacePressed.current = false; spacePanned.current = false; panning.current = null; endEdit('nudge'); };
    window.addEventListener('keydown', keydown); window.addEventListener('keyup', keyup); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', keydown); window.removeEventListener('keyup', keyup); window.removeEventListener('blur', blur); };
  });
  // A pinch's move that leaves the zoom as it was still moves the anchor (see movePinch), so it renders this too.
  const [anchorMoved, setAnchorMoved] = useState(0);
  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    const bounds = artboard.current?.getBoundingClientRect();
    if (!anchor || !bounds) return;
    zoomAnchor.current = null;
    const dx = anchor.x - (bounds.left + bounds.width * anchor.relativeX);
    const dy = anchor.y - (bounds.top + bounds.height * anchor.relativeY);
    setPan(current => ({ x: current.x + cssPx(dx), y: current.y + cssPx(dy) }));
  }, [zoom, anchorMoved]);
  /** The two pinching fingers: how far apart they are, and the point between them (viewport pixels). */
  const pinchFingers = (ids: [number, number]) => {
    const [a, b] = ids.map(id => fingers.current.get(id)!);
    return { distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  /**
   * Two fingers land: what the first was pressing is cancelled (a pointercancel on what it pressed, which every drag on
   * the canvas ends on), and the point of the component between them is held under them from now on.
   */
  const startPinch = () => {
    const ids = [...fingers.current.keys()] as [number, number];
    fingers.current.get(ids[0])!.target?.dispatchEvent(new window.PointerEvent('pointercancel', { pointerId: ids[0], pointerType: 'touch', bubbles: true }));
    panning.current = null;
    const bounds = artboard.current?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return;
    const at = pinchFingers(ids);
    pinch.current = { ids, distance: at.distance, zoom, relativeX: (at.x - bounds.left) / bounds.width, relativeY: (at.y - bounds.top) / bounds.height };
  };
  /** Zooms by how much farther apart the fingers are than when they landed, keeping the same point between them. */
  const movePinch = () => {
    const start = pinch.current!, at = pinchFingers(start.ids);
    zoomAnchor.current = { x: at.x, y: at.y, relativeX: start.relativeX, relativeY: start.relativeY };
    setZoom(clampZoom(start.zoom * at.distance / start.distance));
    setAnchorMoved(count => count + 1);
  };
  /** A finger lifting; true when it was in a pinch, which ends (the finger still down pans on, as maps do). */
  const liftFinger = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch' || !event.nativeEvent.isTrusted) return false;
    fingers.current.delete(event.pointerId);
    const pinching = pinch.current;
    if (!pinching) return false;
    event.stopPropagation();
    if (!pinching.ids.includes(event.pointerId)) return true;
    pinch.current = null;
    const rest = pinching.ids.find(id => id !== event.pointerId)!, at = fingers.current.get(rest);
    if (at) panning.current = { pointer: rest, x: at.x, y: at.y, panX: pan.x, panY: pan.y };
    return true;
  };
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
      const next = clampZoom(zoom * Math.exp(-delta * .001));
      const bounds = artboard.current?.getBoundingClientRect();
      if (bounds && next !== zoom) zoomAnchor.current = { x: event.clientX, y: event.clientY,
        relativeX: (event.clientX - bounds.left) / bounds.width, relativeY: (event.clientY - bounds.top) / bounds.height };
      setZoom(next);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [zoom]);
  // Layers panel selection works like a file list: click selects one layer, Ctrl/Cmd-click toggles one, Shift-click
  // selects every visible row from the last clicked one (adding to the selection with Ctrl/Cmd), and Up/Down move it.
  const layerAnchor = useRef<string | undefined>(undefined);
  useEffect(() => { if (selected.length <= 1) layerAnchor.current = selected[0]; }, [selected]);
  const visibleLayerIds = () => {
    const ids: string[] = [];
    const walk = (parent: string | null) => nodes.filter(item => item.parent === parent).forEach(item => {
      ids.push(item.id);
      if (!collapsed.has(item.id)) walk(item.id);
    });
    walk(null);
    return ids;
  };
  const selectFromTree = (id: string, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    const toggle = event.metaKey || event.ctrlKey;
    if (event.shiftKey) {
      const order = visibleLayerIds(), from = order.indexOf(layerAnchor.current ?? ''), to = order.indexOf(id);
      if (from >= 0 && to >= 0) {
        const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
        setSelected(current => toggle ? [...new Set([...current, ...range])] : range);
        return;
      }
    }
    layerAnchor.current = id;
    if (toggle) setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
    else setSelected([id]);
  };
  const stepInTree = (id: string, event: React.KeyboardEvent<HTMLButtonElement>) => {
    if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.altKey || event.ctrlKey || event.metaKey) return;
    // Up/Down move through the list here instead of nudging the selection.
    event.preventDefault(); event.stopPropagation();
    const order = visibleLayerIds(), next = order[order.indexOf(id) + (event.key === 'ArrowUp' ? -1 : 1)];
    if (!next) return;
    if (event.shiftKey) {
      const from = order.indexOf(layerAnchor.current ?? id), to = order.indexOf(next);
      setSelected(order.slice(Math.min(from, to), Math.max(from, to) + 1));
    } else { layerAnchor.current = next; setSelected([next]); }
    event.currentTarget.closest('.layer-list')?.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(next)}"]`)?.focus();
  };
  const movePreservingPosition = (sourceId: string, parentId: string | null, beforeId?: string, currentNodes = nodes) => {
    const source = currentNodes.find(item => item.id === sourceId);
    let moved = moveLayer(currentNodes, sourceId, parentId, beforeId);
    if (source && source.parent !== parentId) {
      const world = worldPosition(source, currentNodes);
      const local = world && localPositionWithin(world, parentId, currentNodes);
      if (local) moved = moved.map(item => item.id === sourceId ? { ...item, ...local } : item);
    }
    return moved;
  };
  const dropLayers = (sourceIds: string[], targetId: string, mode: 'inside' | 'before' | 'after') => {
    if (!sourceIds.length || sourceIds.includes(targetId)) return;
    const target = nodes.find(item => item.id === targetId);
    if (!target) return;
    const selectedIds = new Set(sourceIds);
    const sources = nodes.filter(item => selectedIds.has(item.id) && !nodes.some(other =>
      selectedIds.has(other.id) && other.id !== item.id && descendantsOf(nodes, [other.id]).has(item.id)));
    let next = nodes;
    try {
      if (mode === 'inside') {
        sources.forEach(source => { next = movePreservingPosition(source.id, target.id, undefined, next); });
      } else {
        const remainingSiblings = nodes.filter(item => item.parent === target.parent && !selectedIds.has(item.id));
        const targetIndex = remainingSiblings.findIndex(item => item.id === target.id);
        const anchor = mode === 'before' ? target.id : remainingSiblings[targetIndex + 1]?.id;
        sources.forEach(source => { next = movePreservingPosition(source.id, target.parent, anchor, next); });
      }
      update({ [face]: next });
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Unable to move layer.', true);
    }
  };
  const dropModeFor = (event: DragEvent<HTMLDivElement>): 'inside' | 'before' | 'after' => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const relativeY = (event.clientY - bounds.top) / Math.max(1, bounds.height);
    // Any layer can hold others (a live compound only vector shapes, which moveLayer checks).
    return relativeY > .28 && relativeY < .72 ? 'inside' : relativeY < .5 ? 'before' : 'after';
  };
  const layerDragOver = (event: DragEvent<HTMLDivElement>, item: DesignNode) => {
    if (gridDrag) return;
    event.preventDefault();
    setDropTarget({ id: item.id, mode: dropModeFor(event) });
  };
  const saveCsv = async () => {
    let rows: Component['rows'];
    try { rows = parseCsvData(csv); }
    catch (error) { notify(error instanceof Error ? error.message : 'Unable to parse CSV.', true); return; }
    if (await update({ csv, rows })) {
      setRow(0); setDataOpen(false);
      notify(`Updated ${rows.length} data rows. All instances are live.`);
    }
  };
  const variantFields = [...new Set(component.rows.flatMap(item => Object.keys(item)))];
  const rowLabels = useMemo(() => variantLabels(component.csv, component.rows), [component.csv, component.rows]);
  const rowOptions = useMemo(() => rowLabels.map((label, index) => ({ value: String(index), label })), [rowLabels]);
  if (!variantFields.length) variantFields.push('value');
  const updateVariants = (rows: Component['rows'], removedDataRow?: number) => update({ rows, csv: Papa.unparse(rows) }, removedDataRow);
  // A linked sheet's rows arrive a moment after Refresh, and go into the component as it is by then.
  const latestUpdate = useRef(update);
  latestUpdate.current = update;
  const patchData = (change: DataPatch) => latestUpdate.current({ ...change.csv === undefined ? {} : { csv: change.csv }, ...change.rows ? { rows: change.rows } : {}, sheet: change.sheet });
  /** Edited sheet data; removing one book page or dice face keeps pieces on the pages they showed. */
  const updateData = (text: string, rows: Component['rows']) => update({ csv: text, rows }, hasPages(component) ? removedRowIndex(component.rows, rows) : undefined);
  const openData = (view: 'sheet' | 'csv' | 'link' = dataView) => { setCsv(component.csv); setDataView(view); setDataOpen(true); };
  // Bindings: any property of the selected layer can take its value from the data (see src/bindings.ts). Each field gets
  // a link button that opens its binding under it; a bound field keeps its own value as the fallback.
  const previewData = { ...memoryFields?.get() ?? {}, ...component.rows[row] ?? {} };
  const memoryPaths = Object.keys(memoryFields?.get() ?? {}).map(key => key.slice('memory.'.length)).filter(key => !key.endsWith('#'));
  const dataColumns = [...new Set(component.rows.flatMap(item => Object.keys(item)))];
  const setBinding = (key: string, binding: Binding | undefined) => {
    if (!node) return;
    const { [key]: _old, ...rest } = node.bindings ?? {};
    const bindings = binding ? { ...rest, [key]: binding } : rest;
    void updateNode({ bindings: Object.keys(bindings).length ? bindings : undefined });
  };
  const bindingPanel = (key: string) => {
    const property = node && bindableProperty(node.type, key);
    if (!node || !property || bindingOpen !== key) return null;
    return <BindingEditor property={property} binding={node.bindings?.[key]} data={previewData} fields={dataColumns} memoryPaths={memoryPaths}
      converters={projectConverters} fallback={(node as Record<string, unknown>)[key]} onChange={binding => setBinding(key, binding)}
      onClose={() => setBindingOpen(undefined)} onEditConverters={onEditConverters} directions={node.type === 'text' && key === 'text'} />;
  };
  /** A field with its bind button, the chip under it while bound, and its binding editor when open (by `open`). */
  const bindingShell = (open: string, property: BindableProperty, binding: Binding | undefined, field: ReactNode, editor: () => ReactNode, variant?: 'toggle' | 'wide') => {
    return <div className={`bindable${binding ? ' is-bound' : ''}${variant ? ` bindable-${variant}` : ''}${bindingOpen === open ? ' binding-open' : ''}`} key={`bind-${open}`}>
      {field}
      {/* Named by its title, not aria-label, so the field's own label stays the only one that says e.g. "Vector shape". */}
      <button type="button" className="bind-button" aria-pressed={!!binding} aria-expanded={bindingOpen === open}
        title={binding ? `Edit the binding of ${property.label} (${bindingSummary(binding)})` : `Bind ${property.label}`}
        onClick={() => { setListBinding(undefined); setBindingOpen(current => current === open ? undefined : open); }}><Link2 size={11} /></button>
      {binding && bindingOpen !== open && bindingChip(open, property, binding)}
      {bindingOpen === open && editor()}
    </div>;
  };
  /** The chip under a bound field: its binding in short and the value it gives here. It opens the binding (by `open`). */
  const bindingChip = (open: string, property: BindableProperty, binding: Binding, className?: string) => {
    const bound = propertyValue(property, bindingValue(binding, previewData, projectConverters).value);
    return <button type="button" className={`binding-chip${className ? ` ${className}` : ''}`} title="Edit the binding" onClick={() => { setListBinding(undefined); setBindingOpen(open); }}>
      <Link2 size={10} aria-hidden="true" /><span>{bindingSummary(binding)}</span>{bound !== undefined && <em>= {shownValue(property.percent && typeof bound === 'number' ? bound * 100 : bound)}</em>}</button>;
  };
  /** Opens or closes the binding of a layer property that has its bind button somewhere of its own (Visible, by the eye). */
  const toggleBinding = (key: string) => { setListBinding(undefined); setBindingOpen(current => current === key ? undefined : key); };
  /** A field of the selected layer with its bind button, and its binding editor when open. */
  const bindable = (key: string, field: ReactNode, variant?: 'toggle' | 'wide') => {
    const property = node && selected.length === 1 ? bindableProperty(node.type, key) : undefined;
    if (!node || !property) return field;
    return bindingShell(key, property, node.bindings?.[key], field, () => bindingPanel(key), variant);
  };
  /** A component setting's own value (a dotted key reads one field of its group), the fallback of its binding. */
  const componentValue = (key: string) => {
    const [group, part] = key.split('.');
    return part ? (component[group as keyof Component] as Record<string, unknown> | undefined)?.[part] : component[key as keyof Component];
  };
  const setComponentBinding = (key: string, binding: Binding | undefined) => {
    const name = key as keyof ComponentBindings;
    const { [name]: _old, ...rest } = component.bindings ?? {};
    const bindings: ComponentBindings = binding ? { ...rest, [name]: binding } : rest;
    update({ bindings: Object.keys(bindings).length ? bindings : undefined });
  };
  const componentBindingEditor = (property: BindableProperty, onClose: () => void) => <BindingEditor property={property}
    binding={component.bindings?.[property.key as keyof ComponentBindings]} data={previewData} fields={dataColumns} memoryPaths={memoryPaths}
    converters={projectConverters} fallback={componentValue(property.key)} onChange={binding => setComponentBinding(property.key, binding)}
    onClose={onClose} onEditConverters={onEditConverters} />;
  /**
   * A setting of the component itself (its background, Behavior tab, input field, popup and tooltip settings) with its
   * bind button: each piece then works it out from its own data (see COMPONENT_BINDABLE_PROPERTIES in src/bindings.ts).
   */
  const componentBindable = (key: string, field: ReactNode, variant?: 'toggle' | 'wide') => {
    const property = componentBindableProperty(key);
    if (!property) return field;
    return bindingShell(`@${key}`, property, component.bindings?.[key as keyof ComponentBindings], field,
      () => componentBindingEditor(property, () => setBindingOpen(undefined)), variant);
  };
  /** Every binding of the component's own settings in one place, as the layer Bindings section lists a layer's. */
  const componentBindingsSection = () => {
    const all = componentBindableFor(component);
    const bound = all.filter(property => component.bindings?.[property.key as keyof ComponentBindings]);
    const sections = [...new Set(all.map(property => property.section))];
    const listed = listBinding?.startsWith('@') ? listBinding.slice(1) : undefined;
    const open = listed ? all.find(property => property.key === listed) : undefined;
    return <div className="inspector-section design-section bindings-section component-bindings-section">
      <SectionTitle title="Bindings" hint="The component’s own settings (its background and its Behavior tab) can take their value from each piece’s data row, the scripts’ memory or the piece’s own memory, through converters. Use the link button beside a setting, or pick one here. A bound setting keeps its own value for when the bound value doesn’t fit." />
      {bound.length ? <ul className="binding-list" aria-label="Bound component settings">{bound.map(property => <li key={property.key}>
        <button type="button" className={`binding-list-item${listed === property.key ? ' active' : ''}`} aria-expanded={listed === property.key}
          onClick={() => { setBindingOpen(undefined); setListBinding(key => key === `@${property.key}` ? undefined : `@${property.key}`); }}>
          <strong>{property.label}</strong><span>{bindingSummary(component.bindings![property.key as keyof ComponentBindings]!)}</span></button>
      </li>)}</ul> : <p className="help-text">No bindings yet.</p>}
      <SearchSelect label="Settings to bind" hideLabel className="binding-picker" value={undefined} placeholder="Bind a setting…"
        options={sections.flatMap(section => all.filter(property => property.section === section).map(property => {
          const binding = component.bindings?.[property.key as keyof ComponentBindings];
          return { value: property.key, label: property.label, group: section, detail: binding ? `Bound: ${bindingSummary(binding)}` : undefined };
        }))}
        onChange={key => { setBindingOpen(undefined); setListBinding(`@${key}`); }} />
      {open && componentBindingEditor(open, () => setListBinding(undefined))}
    </div>;
  };
  // A hidden layer hides what's in it: rows under a hidden one show hidden too (their own setting stays as it is).
  const layers = (parent: string | null, depth = 0, hiddenAbove?: DesignNode): ReactNode => nodes.filter(item => item.parent === parent).map(item => {
    const hasChildren = nodes.some(child => child.parent === item.id);
    const dragClass = dropTarget?.id === item.id ? ` drop-${dropTarget.mode}` : '';
    return <div className={`layer-tree-item${dragClass}`} key={item.id}>
      <div className={`layer-tree-row${hiddenAbove ? ' hidden-by-parent' : ''}`} style={{ paddingLeft: 8 + depth * 14 }}
        title={hiddenAbove ? `Hidden with ${hiddenAbove.name}` : undefined}
        onDragOver={event => layerDragOver(event, item)}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropTarget(undefined); }}
        onDrop={event => { event.preventDefault(); event.stopPropagation(); if (draggedLayer.length) dropLayers(draggedLayer, item.id, dropModeFor(event)); setDraggedLayer([]); setDropTarget(undefined); }}>
        {/* On the left, as in the Pieces panel; rows without children keep its place, so names line up. */}
        {hasChildren ? <button className="tree-disclosure" aria-label={`${collapsed.has(item.id) ? 'Expand' : 'Collapse'} ${item.name}`}
          onClick={() => setCollapsed(current => { const next = new Set(current); next.has(item.id) ? next.delete(item.id) : next.add(item.id); return next; })}>
          {collapsed.has(item.id) ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
        </button> : <span className="tree-disclosure-spacer" aria-hidden="true" />}
        <button className={`layer-row ${selected.includes(item.id) ? 'active' : ''}`} draggable data-layer-id={item.id} aria-pressed={selected.includes(item.id)}
          onClick={event => selectFromTree(item.id, event)} onKeyDown={event => stepInTree(item.id, event)}
          onDragStart={event => {
            event.dataTransfer.effectAllowed = 'move';
            const moving = selected.includes(item.id) ? selected : [item.id];
            event.dataTransfer.setData('text/plain', moving.join(','));
            setDraggedLayer(moving);
          }}
          onDragEnd={() => { setDraggedLayer([]); setDropTarget(undefined); }}>
          {item.type === 'text' ? <Type size={14} /> : item.type === 'frame' ? <Frame size={14} /> : item.type === 'image' ? <ImagePlus size={14} /> : item.type === 'component' ? <Layers size={14} /> : item.type === 'pivot' ? <Crosshair size={14} /> : <Square size={14} />}
          <span>{item.name}</span>
        </button>
        <button className={`layer-visibility${item.visible === false ? ' is-hidden' : ''}`}
          aria-label={`${item.visible === false ? 'Show' : 'Hide'} ${item.name}`} title={`${item.visible === false ? 'Show' : 'Hide'} ${item.name}`}
          onClick={() => toggleLayerVisibility(item)}>
          {item.visible === false ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      </div>
      {hasChildren && !collapsed.has(item.id) && layers(item.id, depth + 1, hiddenAbove ?? (item.visible === false ? item : undefined))}
    </div>;
  });
  /** Whether a selected layer (or something it holds) is under the pointer, wherever other layers cover it. */
  const selectionUnder = (clientX: number, clientY: number) => document.elementsFromPoint(clientX, clientY).some(element => {
    for (let at = element.closest<HTMLElement>('[data-node-id]'); at && artboard.current?.contains(at); at = at.parentElement?.closest<HTMLElement>('[data-node-id]') ?? null) {
      if (selected.includes(at.dataset.nodeId ?? '')) return true;
    }
    return false;
  });
  const beginCanvasDrag = (id: string, event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || spacePressed.current) return;
    const layer = nodes.find(item => item.id === id);
    if (!layer) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey) {
      setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
      return;
    }
    // Pressing a layer over (or inside) the selection keeps the selection for a drag, so a selected layer can be dragged
    // where others cover it; released without moving, the press selects the layer it was on.
    const under = !selected.includes(id) && selected.length > 0 && selectionUnder(event.clientX, event.clientY);
    const activeIds = selected.includes(id) || under ? selected : [id];
    const moving = nodes.filter(item => activeIds.includes(item.id));
    const draggable = !moving.some(item => item.parent && nodes.find(parent => parent.id === item.parent)?.layout !== 'absolute')
      && moving.some(item => usesPosition(item, nodes, 'x') || usesPosition(item, nodes, 'y'));
    setSelected(under && draggable ? selected : selected.includes(id) ? selected : [id]);
    if (!draggable) return;
    const positions = Object.fromEntries(moving.map(item => [item.id, { x: item.x, y: item.y }]));
    const angles = Object.fromEntries(moving.map(item => [item.id, nodeAngle(item, nodes)]));
    dragging.current = { ids: activeIds, pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, positions, angles, ...(under ? { select: id } : {}) };
    artboard.current?.setPointerCapture(event.pointerId);
  };
  const shownNodes = (pen ? [...nodes, pen.node] : nodes).map(item => ({
    ...item, ...(dragPreview?.[item.id] ?? {}), ...(handlePreview?.id === item.id ? handlePreview.patch : {}),
    ...(imagePreview?.id === item.id ? imagePreview.patch : {}),
    ...(pointPreview?.nodeId === item.id ? { points: item.points.map((point, index) => index === pointPreview.pointIndex ? pointPreview.point : point) } : {}),
  }));
  const transformTarget = selected.length === 1 ? shownNodes.find(item => item.id === selected[0]) : undefined;
  const box = transformTarget && transformBox(transformTarget, shownNodes);
  const beginHandle = (event: PointerEvent<HTMLButtonElement>, kind: HandleDrag['kind'], hx = 0, hy = 0) => {
    const start = nodes.find(item => item.id === selected[0]);
    const box = event.currentTarget.parentElement, frame = box?.getBoundingClientRect();
    if (event.button !== 0 || spacePressed.current || !start || !frame) return;
    event.preventDefault(); event.stopPropagation();
    // A layer turns about its pivot, so rotating follows the pointer's angle around the pivot marker.
    const pivotMark = kind === 'rotate' ? box?.querySelector('.transform-pivot')?.getBoundingClientRect() : undefined;
    const centerX = pivotMark ? pivotMark.left + pivotMark.width / 2 : frame.left + frame.width / 2;
    const centerY = pivotMark ? pivotMark.top + pivotMark.height / 2 : frame.top + frame.height / 2;
    handleDragging.current = { id: start.id, kind, hx, hy, pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, start,
      angle: nodeAngle(start, nodes), centerX, centerY, pointerAngle: Math.atan2(event.clientY - centerY, event.clientX - centerX) };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveHandle = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = handleDragging.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    event.stopPropagation();
    const patch = drag.kind === 'rotate'
      ? { rotation: rotateNode(drag.start, Math.atan2(event.clientY - drag.centerY, event.clientX - drag.centerX) - drag.pointerAngle, event.shiftKey) }
      : drag.kind === 'pivot' ? pivotAtPointer(drag, event.clientX, event.clientY)
      : resizeNode(drag.start, drag.hx, drag.hy, cssPx(event.clientX - drag.clientX) / zoom, cssPx(event.clientY - drag.clientY) / zoom, drag.angle, event.shiftKey, precision);
    setHandlePreview({ id: drag.id, patch });
  };
  /**
   * The pivot under the pointer while dragging the pivot marker (the drag's centre is the layer's centre on screen). It
   * snaps to the corners, edge middles and centre within 8 screen pixels, and the layer stays where it is.
   */
  const pivotAtPointer = (drag: HandleDrag, clientX: number, clientY: number) => {
    const turn = drag.angle + drag.start.rotation * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
    const dx = cssPx(clientX - drag.centerX) / zoom, dy = cssPx(clientY - drag.centerY) / zoom;
    const along = (offset: number, size: number) => {
      const stop = [0, .5, 1].find(fraction => Math.abs(size / 2 + offset - fraction * size) <= 8 / zoom);
      return stop ?? Math.round(Math.max(-PIVOT_LIMIT, Math.min(PIVOT_LIMIT, (size / 2 + offset) / size)) * 100) / 100;
    };
    return repivoted(drag.start, along(dx * cos + dy * sin, drag.start.width), along(-dx * sin + dy * cos, drag.start.height));
  };
  const endHandle = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = handleDragging.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    event.stopPropagation();
    handleDragging.current = null; setHandlePreview(undefined);
    if (handlePreview?.id !== drag.id) return;
    try {
      void update({ [face]: nodes.map(item => item.id === drag.id ? expandPathBounds({ ...item, ...handlePreview.patch }) : item) });
    } catch (error) { notify(error instanceof Error ? error.message : 'Unable to transform layer.', true); }
  };
  const cancelHandle = () => { handleDragging.current = null; setHandlePreview(undefined); };
  const editedImage = imageEdit && selected.length === 1 && selected[0] === imageEdit ? shownNodes.find(item => item.id === imageEdit && item.type === 'image') : undefined;
  useEffect(() => { if (imageEdit && !editedImage) setImageEdit(undefined); }, [imageEdit, editedImage]);
  const catalog = useMemo(() => new Map(components.map(item => [item.id, item])), [components]);
  // Components this one can show as a linked component: never itself, an asset, or one that already shows this one.
  const linkable = useMemo(() => {
    const reaches = (id: string, seen: Set<string>): boolean => {
      if (id === component.id) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      const item = catalog.get(id);
      return !!item && [...item.front, ...item.back].some(layer => layer.type === 'component' && !!layer.componentId && reaches(layer.componentId, seen));
    };
    return components.filter(item => item.id !== component.id && !isAsset(item) && !reaches(item.id, new Set()));
  }, [components, component.id, catalog]);
  // Components dragged in from the library become layers where they're dropped: a texture an image layer, a font a text
  // layer in it, anything else a linked component (unless it already shows this one, which would loop).
  const addFromLibrary = (componentId: string, clientX: number, clientY: number) => {
    const source = catalog.get(componentId), board = artboard.current?.getBoundingClientRect();
    if (!source || !board) return;
    if (nodes.length >= 300) { notify('A face cannot contain more than 300 layers.', true); return; }
    const x = cssPx(clientX - board.left) / zoom, y = cssPx(clientY - board.top) / zoom;
    const fit = (width: number, height: number) => { const scale = Math.min(1, component.width * .8 / width, component.height * .8 / height); return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }; };
    let next: DesignNode;
    if (source.kind === 'texture' || source.kind === 'model') {
      // A model shows its first snapshot, at that snapshot's shape.
      const shot = source.kind === 'model' ? source.model?.snapshots[0] : undefined;
      const size = fit(shot?.width ?? source.width, shot?.height ?? source.height);
      next = makeNode('image', { name: source.name, textureId: source.id, text: '', fill: 'transparent', imageFit: 'contain', ...size, x: Math.round(x - size.width / 2), y: Math.round(y - size.height / 2) });
    } else if (source.kind === 'font') {
      next = makeNode('text', { name: source.name, fontId: source.id, text: 'Your text', x: Math.round(x - 75), y: Math.round(y - 20) });
    } else {
      if (source.id === component.id) { notify('A component can’t contain itself.', true); return; }
      if (!linkable.some(item => item.id === source.id)) { notify(`${source.name} already shows this component, so linking it here would loop.`, true); return; }
      const size = fit(source.width, source.height);
      next = makeNode('component', { name: source.name, componentId: source.id, fill: 'transparent', dataSource: 'inherit', ...size, x: Math.round(x - size.width / 2), y: Math.round(y - size.height / 2) });
    }
    update({ [face]: [...nodes, next] }); setSelected([next.id]); setTab('design');
  };
  const editedSource = editedImage ? resolveImage(editedImage, component.rows[row] ?? {}, catalog) : undefined;
  const editedNatural = useNaturalSize(editedSource);
  const editedBox = editedImage && transformBox(editedImage, shownNodes);
  const editedFit = editedImage?.imageFit ?? 'cover';
  const editedBase = editedImage && (editedFit === 'original' && !editedNatural ? undefined : fittedImageSize(editedFit, editedNatural, editedImage.width, editedImage.height));
  const startImageEdit = (id: string) => {
    const layer = nodes.find(item => item.id === id);
    if (layer?.type !== 'image') return;
    if (!transformBox(layer, nodes)) { notify('Give the image layer a fixed size in an absolute parent to edit its picture on the canvas, or use the placement fields.', true); return; }
    setSelected([id]); setImageEdit(id);
  };
  const beginImageDrag = (event: PointerEvent<HTMLElement>, kind: ImageDrag['kind'], hx = 0, hy = 0) => {
    if (event.button !== 0 || spacePressed.current || !editedImage || !editedBox || !editedBase) return;
    event.preventDefault(); event.stopPropagation();
    const picture = (event.currentTarget.closest('.image-edit-picture') ?? event.currentTarget).getBoundingClientRect();
    const centerX = picture.left + picture.width / 2, centerY = picture.top + picture.height / 2;
    imageDragging.current = { kind, hx, hy, pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, start: imagePlacement(editedImage),
      base: editedBase, box: { width: editedImage.width, height: editedImage.height }, angle: editedBox.angle,
      centerX, centerY, pointerAngle: Math.atan2(event.clientY - centerY, event.clientX - centerX) };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveImageDrag = (event: PointerEvent<HTMLElement>) => {
    const drag = imageDragging.current;
    if (!drag || drag.pointer !== event.pointerId || !editedImage) return;
    event.stopPropagation();
    const dx = cssPx(event.clientX - drag.clientX) / zoom, dy = cssPx(event.clientY - drag.clientY) / zoom;
    const next = { ...drag.start };
    if (drag.kind === 'move') {
      next.x += dx * Math.cos(drag.angle) + dy * Math.sin(drag.angle);
      next.y += -dx * Math.sin(drag.angle) + dy * Math.cos(drag.angle);
    } else if (drag.kind === 'rotate') {
      const raw = drag.start.rotation + (Math.atan2(event.clientY - drag.centerY, event.clientX - drag.centerX) - drag.pointerAngle) * 180 / Math.PI;
      next.rotation = event.shiftKey ? Math.round(raw / 15) * 15 : raw;
    } else {
      // Corners keep the picture's proportions unless Shift is held; edges stretch one side.
      const box = resizeCenteredBox({ cx: drag.box.width / 2 + drag.start.x, cy: drag.box.height / 2 + drag.start.y,
        width: drag.base.width * drag.start.scaleX, height: drag.base.height * drag.start.scaleY, rotation: drag.start.rotation },
      drag.hx, drag.hy, dx, dy, drag.angle, !event.shiftKey);
      Object.assign(next, { x: box.cx - drag.box.width / 2, y: box.cy - drag.box.height / 2, scaleX: box.width / drag.base.width, scaleY: box.height / drag.base.height });
    }
    setImagePreview({ id: editedImage.id, patch: placementPatch(next) });
  };
  const endImageDrag = (event: PointerEvent<HTMLElement>) => {
    const drag = imageDragging.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    event.stopPropagation();
    imageDragging.current = null;
    const preview = imagePreview;
    setImagePreview(undefined);
    if (preview) void update({ [face]: nodes.map(item => item.id === preview.id ? { ...item, ...preview.patch } : item) });
  };
  const cancelImageDrag = () => { imageDragging.current = null; setImagePreview(undefined); };
  return <div ref={designer} className="designer-layout"
    onInputCapture={event => { if (isFormControl(event.target)) beginEdit(event.target); }}
    onPointerDownCapture={event => { const control = pressedControl(event.target); if (control) { pressed.current = control; beginEdit(control); } }}
    onPointerUp={event => releasePress(event.target)} onPointerCancel={event => releasePress(event.target)} onBlur={event => { if (event.target !== pressed.current) endEdit(event.target); }}>
    <aside id="designer-layers-panel" className="layers-panel" style={{ width: panels.sizes.layers, minWidth: 0, flex: `0 0 ${panels.sizes.layers}px` }} hidden={!layersVisible}>
      <div className="panel-heading"><span><Layers size={15} /> Layers</span><span className="subtle">{nodes.length}</span></div>
      <HorizontalScroll contentClassName="face-tabs" label="Component faces"><button className={face === 'front' ? 'active' : ''} onClick={() => { setFace('front'); setSelected([]); }}>Front</button>
        <button className={face === 'back' ? 'active' : ''} title={component.flippable ? undefined : 'This component can’t be flipped: its back is only used when printing'} onClick={() => { setFace('back'); setSelected([]); }}>Back</button></HorizontalScroll>
      <div className="layer-list" ref={layerList}>
        {/* The component's grids, above its layers as they're drawn over its face, in the order pieces snap to them. */}
        {!!shownGrids.length && <div className="grid-layer-rows" role="group" aria-label="Grids">{shownGrids.map((grid, index) => {
          const active = editedGrid?.id === grid.id;
          return <div className={`layer-tree-item${gridDrop?.id === grid.id ? ` drop-${gridDrop.mode}` : ''}`} key={grid.id}>
            <div className="layer-tree-row grid-layer-row" style={{ paddingLeft: 8 }}
              onDragOver={event => {
                if (!gridDrag) return;
                event.preventDefault();
                const box = event.currentTarget.getBoundingClientRect();
                setGridDrop({ id: grid.id, mode: event.clientY < box.top + box.height / 2 ? 'before' : 'after' });
              }}
              onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setGridDrop(undefined); }}
              onDrop={event => { event.preventDefault(); event.stopPropagation(); if (gridDrop) dropGrid(grid.id, gridDrop.mode); setGridDrag(undefined); setGridDrop(undefined); }}>
              <button className={`layer-row ${active ? 'active' : ''}`} draggable data-grid-id={grid.id} aria-pressed={active}
                title={`${grid.name} · ${GRID_SHAPES.find(shape => shape.value === grid.shape)!.label}${grid.snap ? '' : ' · pieces don’t snap to it'}`}
                onClick={() => selectGrid(grid.id)}
                onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', grid.id); setGridDrag(grid.id); }}
                onDragEnd={() => { setGridDrag(undefined); setGridDrop(undefined); }}>
                <span className="grid-swatch" style={{ color: opaqueColor(gridColor(grid, index)) }}>{gridShapeIcon(grid.shape)}</span><span>{grid.name}</span>
              </button>
              <button className={`layer-visibility${grid.visible ? '' : ' is-hidden'}`} aria-label={`${grid.visible ? 'Hide' : 'Show'} ${grid.name}`}
                title={grid.visible ? `Hide ${grid.name} on the table (pieces still snap to it)` : `Show ${grid.name} on the table`}
                onClick={() => gridActions.save({ ...grid, visible: !grid.visible })}>{grid.visible ? <Eye size={14} /> : <EyeOff size={14} />}</button>
            </div>
          </div>;
        })}</div>}
        {layers(null)}{!nodes.length && <p className="empty-note">A blank canvas.<br />Add your first layer above.</p>}
      </div>
      <div className="layer-footer"><button onClick={() => openData()}><Database size={16} /><span>Data bindings<small>{component.rows.length} rows connected</small></span><ChevronRight size={14} /></button></div>
    </aside>
    {layersVisible && <PanelSeparator label="Resize designer layers" controls="designer-layers-panel" value={panels.sizes.layers} {...panels.limits.layers} onResize={value => panels.resize('layers', value)} />}
    <section className="designer-canvas">
      <div className={`designer-toolbar-scroll${toolbarEdges.left ? ' overflow-left' : ''}${toolbarEdges.right ? ' overflow-right' : ''}`}>
      <ScrollArrows target={toolbar} {...toolbarEdges} label="designer toolbar" />
      <div className="canvas-toolbar" ref={toolbar}>
        <div className="tool-group">
          <button title="Select and move (V)" aria-label="Select tool" aria-pressed={tool === 'select'} onClick={() => { if (tool === 'pen') finishPen(false); }}><MousePointer2 size={17} /></button>
          <button title="Pen tool (P): click to add points, drag to curve, click the first point to close; Enter or Esc finishes" aria-label="Pen tool" aria-pressed={tool === 'pen'}
            onClick={() => tool === 'pen' ? finishPen(false) : startPen()}><PenTool size={17} /></button>
        </div><span className="toolbar-divider" />
        <div className="tool-group">
          <button title="Add text" aria-label="Add text" onClick={() => addNode('text')}><Type size={19} /></button>
          <div className="designer-tool-menu"><button aria-label="Add shape" title="Add shape" aria-expanded={toolMenu === 'shape'} onClick={event => toggleToolMenu('shape', event.currentTarget)}><Square size={18} /><ChevronDown className="tool-indicator" size={9} /></button>
            {toolMenu === 'shape' && createPortal(<div className="designer-popover designer-toolbar-popover" style={toolMenuPosition} role="menu">{(['rectangle', 'ellipse', 'polygon', 'star'] as const).map(kind => <button role="menuitem" key={kind} onClick={() => { addNode('shape', kind); setToolMenu(null); }}>{kind[0].toUpperCase() + kind.slice(1)}</button>)}</div>, document.body)}</div>
          <button title="Add image" aria-label="Add image" onClick={() => addNode('image')}><ImagePlus size={19} /></button>
          <button title={selected.length ? 'Wrap the selected layers in an empty layer (Ctrl/Cmd+G)' : 'Add an empty layer: layers dropped into it move and turn with it'} aria-label="Add empty layer" onClick={createGroup}><SquareDashed size={17} /></button>
          <button title="Add pivot: a named point scripts can find on the table (game.pivots), drawn only here" aria-label="Add pivot" onClick={() => addNode('pivot')}><Crosshair size={17} /></button>
          <button title="Add linked component: shows another component; choose which in the Design panel" aria-label="Add linked component" onClick={addLinkedComponent}><Link2 size={17} /></button>
          <div className="designer-tool-menu"><button aria-label="Add grid" title="Add grid: a square, hex or snap-point grid this component carries onto the table" aria-expanded={toolMenu === 'grid'}
            onClick={event => toggleToolMenu('grid', event.currentTarget)}><Grid2X2 size={17} /><ChevronDown className="tool-indicator" size={9} /></button>
            {toolMenu === 'grid' && createPortal(<div className="designer-popover designer-toolbar-popover" style={toolMenuPosition} role="menu">{GRID_SHAPES.map(shape =>
              <button role="menuitem" key={shape.value} onClick={() => void addGrid(shape.value)}>{shape.label}</button>)}</div>, document.body)}</div>
        </div><span className="toolbar-divider" />
        {editedGrid && !selected.length
          ? <button title={`Delete ${editedGrid.name} (Delete)`} aria-label="Delete selected grid" onClick={() => gridActions.remove(editedGrid.id)}><Trash2 size={16} /></button>
          : <button title="Delete selected layers" aria-label="Delete selected layers" disabled={!selected.length} onClick={removeNode}><Trash2 size={16} /></button>}
        <button title="Undo design edit" aria-label="Undo design edit" disabled={!history.length} onClick={undo}><Undo2 size={17} /></button>
        <button title="Redo design edit" aria-label="Redo design edit" disabled={!future.length} onClick={redo}><Redo2 size={17} /></button>
        <div className="toolbar-preview-row">
          <SearchSelect label="Preview row" hideLabel value={component.rows.length ? String(row) : ''} disabled={!component.rows.length}
            options={component.rows.length ? rowOptions : [{ value: '', label: 'Default' }]} onChange={value => setRow(Number(value))} />
        </div>
      </div></div>
      <div ref={stage} className={`designer-stage${tool === 'pen' ? ' pen-active' : ''}`} tabIndex={-1}
        onPointerDownCapture={event => {
          if (event.pointerType === 'touch') {
            // The first finger of a touch means no other is down.
            if (event.isPrimary) { fingers.current.clear(); pinch.current = null; }
            fingers.current.set(event.pointerId, { startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, target: event.target });
            if (fingers.current.size >= 2) {
              // A second finger pinches, unless the first is already dragging something (and a third is left out).
              event.preventDefault(); event.stopPropagation();
              const [first] = fingers.current.values();
              if (fingers.current.size === 2 && !pinch.current && !movedPast({ x: first.startX, y: first.startY }, first, 'touch')) startPinch();
              return;
            }
          }
          if (event.button === 0 || event.button === 1) event.currentTarget.focus({ preventScroll: true });
          if (tool === 'pen' && event.button === 0 && !spacePressed.current) { event.preventDefault(); event.stopPropagation(); penDown(event); return; }
          if (event.button !== 1 && !(event.button === 0 && spacePressed.current)) return;
          event.preventDefault(); event.stopPropagation();
          if (event.button === 0) spacePanned.current = true;
          panning.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMoveCapture={event => {
          const finger = fingers.current.get(event.pointerId);
          if (finger) { finger.x = event.clientX; finger.y = event.clientY; }
          if (pinch.current) { event.stopPropagation(); if (pinch.current.ids.includes(event.pointerId)) movePinch(); return; }
          if (tool === 'pen' && !panning.current) penMove(event);
          const drag = panning.current;
          if (!drag || drag.pointer !== event.pointerId) return;
          event.stopPropagation(); setPan({ x: drag.panX + cssPx(event.clientX - drag.x), y: drag.panY + cssPx(event.clientY - drag.y) });
          if (drag.tap && movedPast(drag, { x: event.clientX, y: event.clientY }, event.pointerType)) drag.tap = false;
        }}
        onPointerUpCapture={event => {
          if (liftFinger(event)) return;
          if (tool === 'pen') penUp(event);
          const drag = panning.current;
          if (drag?.pointer !== event.pointerId) return;
          event.stopPropagation(); panning.current = null;
          if (drag.tap) { setSelected([]); setImageEdit(undefined); setGridEdit(undefined); }
        }}
        onPointerCancelCapture={event => { liftFinger(event); panning.current = null; }}
        onPointerDown={event => {
          if (event.button !== 0) return;
          // A finger on the empty canvas pans it, as on any map; it clears the selection only as a tap (see above).
          if (event.pointerType === 'touch') {
            panning.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y, tap: true };
            event.currentTarget.setPointerCapture(event.pointerId);
            return;
          }
          setSelected([]); setImageEdit(undefined); setGridEdit(undefined);
        }}>
        <div className="designer-stage-content" style={{ transform: `translate(${pan.x}px, ${pan.y}px)` }}>
        <span className="artboard-label">{component.name} / {face} <span>{component.width} x {component.height}</span></span>
        {face === 'back' && !component.flippable && <span className="artboard-note" role="note">This component can’t be flipped, so this back is only used when printing.</span>}
        <div ref={artboard} className="artboard" style={{ width: component.width * zoom, height: component.height * zoom }}
          onPointerOver={event => {
            // The hover outline marks the innermost of this face's layers under the pointer, drawn above all layers.
            let element = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-node-id]') : null;
            while (element && !nodes.some(item => item.id === element!.dataset.nodeId)) element = element.parentElement?.closest<HTMLElement>('[data-node-id]') ?? null;
            const board = artboard.current?.getBoundingClientRect(), rect = element?.getBoundingClientRect();
            setHoverLayer(element && board && rect ? { id: element.dataset.nodeId!, left: cssPx(rect.left - board.left), top: cssPx(rect.top - board.top), width: cssPx(rect.width), height: cssPx(rect.height) } : undefined);
          }}
          onPointerLeave={() => setHoverLayer(undefined)}
          onDragOver={event => { if (Array.from(event.dataTransfer.types).includes(LIBRARY_DRAG_TYPE)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }}
          onDrop={event => {
            if (!Array.from(event.dataTransfer.types).includes(LIBRARY_DRAG_TYPE)) return;
            event.preventDefault();
            const data = readLibraryDrag(event.dataTransfer);
            if (data) addFromLibrary(data.componentId, event.clientX, event.clientY);
          }}
          onPointerMove={event => {
            const pointDrag = pointDragging.current;
            if (pointDrag && pointDrag.pointer === event.pointerId) {
              if (Math.hypot(event.clientX - pointDrag.clientX, event.clientY - pointDrag.clientY) > 2) lastAnchorDown.current = null;
              const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(pointDrag.inverse);
              const localX = local.x - pointDrag.localX, localY = local.y - pointDrag.localY;
              const point = { ...pointDrag.point };
              if (pointDrag.handle === 'point') { point.x += localX; point.y += localY; }
              else if (pointDrag.handle === 'in') { point.inX += localX; point.inY += localY; }
              else { point.outX += localX; point.outY += localY; }
              if (event.shiftKey && pointDrag.handle === 'in') { point.outX = -point.inX; point.outY = -point.inY; }
              if (event.shiftKey && pointDrag.handle === 'out') { point.inX = -point.outX; point.inY = -point.outY; }
              const round = (value: number) => Math.round(value * 100) / 100;
              setPointPreview({ nodeId: pointDrag.nodeId, pointIndex: pointDrag.pointIndex,
                point: { x: round(point.x), y: round(point.y), inX: round(point.inX), inY: round(point.inY), outX: round(point.outX), outY: round(point.outY) } });
              return;
            }
            const drag = dragging.current;
            if (!drag || drag.pointer !== event.pointerId) return;
            const dx = cssPx(event.clientX - drag.clientX) / zoom, dy = cssPx(event.clientY - drag.clientY) / zoom;
            const next: Record<string, DragPosition> = {};
            drag.ids.forEach(id => {
              const angle = drag.angles[id], origin = drag.positions[id];
              const layer = nodes.find(item => item.id === id)!;
              next[id] = { x: usesPosition(layer, nodes, 'x') ? snapTo(origin.x + dx * Math.cos(angle) + dy * Math.sin(angle), precision) : origin.x,
                y: usesPosition(layer, nodes, 'y') ? snapTo(origin.y - dx * Math.sin(angle) + dy * Math.cos(angle), precision) : origin.y };
            });
            setDragPreview(next);
          }}
          onPointerUp={event => {
            const pointDrag = pointDragging.current;
            if (pointDrag && pointDrag.pointer === event.pointerId) {
              const preview = pointPreview;
              if (preview) updateNode({ points: nodes.find(item => item.id === preview.nodeId)!.points.map((point, index) => index === preview.pointIndex ? preview.point : point) });
              pointDragging.current = null; setPointPreview(undefined); return;
            }
            const drag = dragging.current;
            // A finger's wobble (within its slop) leaves the layer where it was.
            const moved = !!drag && Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) > 2
              && (event.pointerType === 'mouse' || movedPast({ x: drag.clientX, y: drag.clientY }, { x: event.clientX, y: event.clientY }, event.pointerType));
            if (drag && drag.pointer === event.pointerId && moved) {
              const positions = dragPreview ?? Object.fromEntries(drag.ids.map(id => [id, drag.positions[id]]));
              update({ [face]: nodes.map(item => positions[item.id] ? { ...item, ...positions[item.id] } : item) });
            } else if (drag?.select && drag.pointer === event.pointerId) setSelected([drag.select]);
            dragging.current = null; setDragPreview(undefined);
          }}
          onPointerCancel={() => { dragging.current = null; pointDragging.current = null; setDragPreview(undefined); setPointPreview(undefined); }}>
          <div style={{ transform: `scale(${zoom})`, transformOrigin: 'top left', '--designer-zoom': zoom } as React.CSSProperties}>
            <ComponentView component={{ ...component, [face]: shownNodes, ...(face === 'back' ? { flippable: true } : {}) }} components={components}
              row={row} back={face === 'back'} selectedNodes={selected} onNode={(id, event) => { if (imageEdit && id !== imageEdit) setImageEdit(undefined); beginCanvasDrag(id, event); }}
              onNodeDoubleClick={startImageEdit} zoom={zoom} />
            {/* The grids this component carries, over its layers (where its pieces show them on the table). */}
            {(editedGrid ? shownGrids.length > 0 : shownGrids.some(grid => grid.visible)) && <ComponentGrids grids={shownGrids} width={component.width} height={component.height}
              idPrefix="designer-grid" editing={!!editedGrid} selected={editedGrid?.id} style={{ '--grid-zoom': zoom } as React.CSSProperties} />}
          </div>
          {gridEdit && previewedGrid && <ComponentGridCanvas grid={previewedGrid} zoom={zoom} color={opaqueColor(gridColor(previewedGrid, shownGrids.indexOf(previewedGrid)))}
            point={gridEdit.point} onSelectPoint={point => setGridEdit({ grid: previewedGrid.id, point })} onDraft={setGridDraft}
            onCommit={grid => { gridActions.save(grid); }} />}
          {editedImage && editedBox && editedBase && (() => {
            const placed = imagePlacement(editedImage);
            return <div className="image-edit-frame" style={{ left: editedBox.x * zoom, top: editedBox.y * zoom, width: editedImage.width * zoom, height: editedImage.height * zoom,
              transform: `translate(-50%, -50%) rotate(${editedBox.angle}rad)` }}>
              <div className={`transform-box image-edit-picture${editedFit === 'tile' ? ' tiled' : ''}`} title="Drag to move the picture"
                style={{ left: '50%', top: '50%', width: editedBase.width * placed.scaleX * zoom, height: editedBase.height * placed.scaleY * zoom,
                  transform: `translate(-50%, -50%) translate(${placed.x * zoom}px, ${placed.y * zoom}px) rotate(${placed.rotation}deg)` }}
                onPointerDown={event => beginImageDrag(event, 'move')} onPointerMove={moveImageDrag} onPointerUp={endImageDrag} onPointerCancel={cancelImageDrag}>
                {editedSource && editedFit !== 'tile' && <img className="image-edit-ghost" src={editedSource} alt="" draggable={false} />}
                <span className="transform-rotate-stem" />
                <button type="button" tabIndex={-1} className="transform-handle transform-rotate" aria-label="Rotate picture" title="Drag to rotate the picture; hold Shift to snap to 15°"
                  onPointerDown={event => beginImageDrag(event, 'rotate')} onPointerMove={moveImageDrag} onPointerUp={endImageDrag} onPointerCancel={cancelImageDrag} />
                {RESIZE_HANDLES.map(([hx, hy, label]) => <button type="button" tabIndex={-1} key={label} data-x={hx} data-y={hy} className={`transform-handle${hx && hy ? ' corner' : ''}`}
                  aria-label={`Resize picture from ${label}`} title={hx && hy ? 'Drag to scale the picture; hold Shift to stretch' : 'Drag to stretch the picture'}
                  style={{ left: `${(hx + 1) * 50}%`, top: `${(hy + 1) * 50}%`,
                    cursor: RESIZE_CURSORS[Math.round(((Math.atan2(hy, hx) + editedBox.angle + placed.rotation * Math.PI / 180) * 180 / Math.PI % 180 + 180) % 180 / 45) % 4] }}
                  onPointerDown={event => beginImageDrag(event, 'resize', hx, hy)} onPointerMove={moveImageDrag} onPointerUp={endImageDrag} onPointerCancel={cancelImageDrag} />)}
              </div>
              <span className="image-edit-hint">Editing picture · Enter or Esc to finish</span>
            </div>;
          })()}
          {hoverLayer && !selected.includes(hoverLayer.id) && !dragPreview && !handlePreview && (() => {
            // Layers with a fixed size get a rotated outline like the selection box; others outline their on-screen box.
            const target = shownNodes.find(item => item.id === hoverLayer.id), at = target && transformBox(target, shownNodes);
            return <div className="hover-box" aria-hidden="true" style={target && at ? { left: at.x * zoom, top: at.y * zoom, width: target.width * zoom, height: target.height * zoom,
              transform: `translate(-50%, -50%) rotate(${at.angle}rad)` } : { left: hoverLayer.left, top: hoverLayer.top, width: hoverLayer.width, height: hoverLayer.height }} />;
          })()}
          {box && transformTarget && !editedImage && <div className="transform-box" style={{ left: box.x * zoom, top: box.y * zoom,
            width: transformTarget.width * zoom, height: transformTarget.height * zoom, transform: `translate(-50%, -50%) rotate(${box.angle}rad)` }}>
            <span className="transform-rotate-stem" />
            {/* Under the resize handles, so a pivot on a corner or edge leaves the handle there to resize with. */}
            <button type="button" tabIndex={-1} className="transform-pivot" aria-label="Move pivot"
              title="Pivot: X/Y place this point and the layer turns about it. Drag to move it; it snaps to the corners, edges and centre."
              style={{ left: `${pivotOf(transformTarget).x * 100}%`, top: `${pivotOf(transformTarget).y * 100}%` }}
              onPointerDown={event => beginHandle(event, 'pivot')} onPointerMove={moveHandle} onPointerUp={endHandle} onPointerCancel={cancelHandle} />
            <button type="button" tabIndex={-1} className="transform-handle transform-rotate" aria-label="Rotate layer" title="Drag to rotate; hold Shift to snap to 15°"
              onPointerDown={event => beginHandle(event, 'rotate')} onPointerMove={moveHandle} onPointerUp={endHandle} onPointerCancel={cancelHandle} />
            {RESIZE_HANDLES.map(([hx, hy, label]) => <button type="button" tabIndex={-1} key={label} data-x={hx} data-y={hy} className={`transform-handle${hx && hy ? ' corner' : ''}`}
              aria-label={`Resize from ${label}`} title={hx && hy ? 'Drag to resize; hold Shift to keep proportions' : 'Drag to resize'}
              style={{ left: `${(hx + 1) * 50}%`, top: `${(hy + 1) * 50}%`,
                cursor: RESIZE_CURSORS[Math.round(((Math.atan2(hy, hx) + box.angle) * 180 / Math.PI % 180 + 180) % 180 / 45) % 4] }}
              onPointerDown={event => beginHandle(event, 'resize', hx, hy)} onPointerMove={moveHandle} onPointerUp={endHandle} onPointerCancel={cancelHandle} />)}
          </div>}
          {hasPieces && !selected.length && !pen && !gridEdit && <button type="button" tabIndex={-1} className="transform-pivot component-pivot" aria-label="Move the component's pivot"
            title="Pivot: its pieces' X/Y place this point (so it lands on grid points), and they turn and scale about it. Drag to move it; it snaps to the corners, edges and centre."
            style={{ left: `${piecePivot.x * 100}%`, top: `${piecePivot.y * 100}%` }}
            onPointerDown={event => {
              if (event.button !== 0) return;
              event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
              setPiecePivotPreview(piecePivotAt(event.clientX, event.clientY));
            }}
            onPointerMove={event => { if (piecePivotPreview && event.currentTarget.hasPointerCapture(event.pointerId)) setPiecePivotPreview(piecePivotAt(event.clientX, event.clientY)); }}
            onPointerUp={event => {
              if (!piecePivotPreview) return;
              const next = piecePivotAt(event.clientX, event.clientY);
              setPiecePivotPreview(undefined);
              void setPiecePivot(next.x, next.y);
            }}
            onPointerCancel={() => setPiecePivotPreview(undefined)} />}
          {pen ? <PathOverlay artboard={artboard} node={shownNodes.find(item => item.id === pen.node.id) ?? pen.node} selectedPoint={-1} rubberBand={pen.drag ? undefined : pen.hover}
            closing={pen.node.points.length >= 3} />
            : transformTarget?.type === 'shape' && transformTarget.shapeKind === 'path' && <PathOverlay artboard={artboard} node={transformTarget} selectedPoint={selectedPoint}
              onPointDown={pointDown} onSegmentDown={(index, point) => segmentDown(transformTarget.id, index, point)} />}
        </div>
        <div className="canvas-caption"><span className="live-dot" /> Live component <span>Changes appear on every instance</span></div>
        </div>
      </div>
      <div className="canvas-bottom"><span><Square size={12} /> {component.kind} component</span>
        <div><button title="Zoom out" aria-label="Zoom out" disabled={zoom <= ZOOM_MIN} onClick={() => setZoom(value => clampZoom(value / 1.25))}>-</button><ZoomPresets levels={ZOOM_LEVELS} zoom={zoom} onSelect={setZoom}><button title="Reset zoom" aria-label="Reset zoom" onClick={() => setZoom(1)}>{zoom < .1 ? Math.round(zoom * 1000) / 10 : Math.round(zoom * 100)}%</button></ZoomPresets><button title="Zoom in" aria-label="Zoom in" disabled={zoom >= ZOOM_MAX} onClick={() => setZoom(value => clampZoom(value * 1.25))}>+</button><button title="Fit the component in view" aria-label="Fit component" onClick={fitView}><Maximize size={12} /></button></div></div>
    </section>
    {inspectorVisible && <PanelSeparator label="Resize designer inspector" controls="designer-inspector-panel" value={panels.sizes.designerInspector} {...panels.limits.designerInspector} direction={-1} onResize={value => panels.resize('designerInspector', value)} />}
    <aside id="designer-inspector-panel" className="inspector" hidden={!inspectorVisible} style={{ width: panels.sizes.designerInspector, minWidth: 0, flex: `0 0 ${panels.sizes.designerInspector}px` }}>
      <HorizontalScroll contentClassName="inspector-tabs" label="Designer inspector tabs"><button className={tab === 'design' ? 'active' : ''} onClick={() => setTab('design')}>Design</button><button className={tab === 'behavior' ? 'active' : ''} onClick={() => setTab('behavior')}>Behavior</button></HorizontalScroll>
      <div className="inspector-scroll">
        {tab === 'behavior' ? <>
          <div className="inspector-section"><h3>Component behavior</h3>
            <Field label="Component type"><select value={component.kind} onChange={event => { const kind = event.target.value as Component['kind']; update({ kind, ...(kind !== 'bag' ? { bag: undefined } : {}) }); }}>
              <option value="card">Card</option><option value="token">Token</option><option value="board">Board</option><option value="dice">Dice</option><option value="book">Book</option><option value="artwork">Artwork</option><option value="button">Button</option><option value="input">Input field</option><option value="popup">Popup</option><option value="bag">Bag</option>
            </select></Field>
            <p className="help-text">Changing type preserves artwork, dimensions, data and behavior settings.</p>
            {/* Absent means on (components made before the setting keep their look); new components are made with it off. */}
            <Toggle label="Clip content to bounds" description="Cut off strokes and layers that reach past the component's edges. Off, pieces show them whole and are selected and framed by everything they draw."
              checked={clipsContent(component)} onChange={clip => update({ clipContent: clip ? undefined : false })} />
            {/* Popups never go on the table, and bags go on it as bags, so the table-piece settings don't apply to them. */}
            {component.kind !== 'popup' && component.kind !== 'bag' && <>
            {/* Each can be bound, so pieces work it out from their own data (a bound setting keeps its own value as the fallback). */}
            {componentBindable('flippable', <Toggle label="Flippable" description="Pieces can be turned over on the table (the back is printed either way)" checked={component.flippable} onChange={flippable => update({ flippable })} />, 'toggle')}
            {componentBindable('hand', <Toggle label="Can be put in hand" checked={component.hand} onChange={hand => update({ hand })} />, 'toggle')}
            {componentBindable('hideInHand', <Toggle label="Hide front in hand" description="Only the holder sees the front" checked={component.hideInHand} onChange={hideInHand => update({ hideInHand })} disabled={!component.hand && !component.bindings?.hand} />, 'toggle')}
            {componentBindable('stackable', <Toggle label="Can be stacked" checked={component.stackable} onChange={stackable => update({ stackable })} />, 'toggle')}
            {(component.stackable || !!component.bindings?.stackable) && componentBindable('stackTags', <TagListField collapsible="stack-tags" label="Stack tags" tags={componentTags(component)}
              suggestions={normalizeTags(components.flatMap(componentTags)).sort((a, b) => a.localeCompare(b))}
              hint="Pieces with a stack tag in common can stack, and a new stack takes the tags they share as its filter (editable when the stack is selected). Pieces without tags stack with anything. Bound, it reads the tags separated by commas."
              onChange={stackTags => update({ stackTags, stackTag: '' })} />, 'wide')}
            {componentBindable('shufflable', <Toggle label="Shufflable" checked={component.shufflable} onChange={shufflable => update({ shufflable })} disabled={!component.stackable && !component.bindings?.stackable} />, 'toggle')}
            {componentBindable('previewWhenLocked', <Toggle label="Preview when locked" description="Show the hover preview even while a piece is locked" checked={!!component.previewWhenLocked} onChange={previewWhenLocked => update({ previewWhenLocked })} />, 'toggle')}
            {componentBindable('rotationStep', <NumberField deferred label="Rotation step (°)" hint="How far Q/E (Shift+Q/E for books) and the rotate buttons turn its pieces, for example 90, 60, 45, 30 or 15 degrees." value={component.rotationStep ?? 90} min={1} max={180}
              onChange={rotationStep => update({ rotationStep })} />)}
            </>}
            {componentBindable('action', <SearchSelect label={component.kind === 'button' ? 'When pressed, run' : component.kind === 'input' ? 'When submitted, run' : component.kind === 'popup' ? 'When a layer is clicked, run' : 'Script action'} value={component.action ?? ''} placeholder="No function"
              options={[{ value: '', label: 'No function' }, ...[...new Set([...functions, ...component.action ? [component.action] : []])].map(name => ({ value: name, label: name, detail: functions.includes(name) ? undefined : 'not in the scripts' }))]}
              onChange={action => update({ action: action || undefined })}
              hint={<InfoTip text={component.kind === 'input' ? 'Submitting its pieces on the table (Enter, or leaving the field) calls this function of the project’s scripts with (piece, player, value, field), for everyone: field is "" for its own, or the path of a field nested in another component. The scripts’ onInput handler hears every change. Write functions in the Scripts window.'
                : component.kind === 'popup' ? 'Clicking one of its layers calls this function of the project’s scripts with (popup, player, layer name, layer path), for everyone. Write functions in the Scripts window.' : component.kind === 'button' ? 'Pressing its pieces on the table calls this function of the project’s scripts with (piece, player, layer name, layer path), for everyone: the layer is the one pressed, so a button can have several areas. Write functions in the Scripts window.'
                : 'Selected pieces get a Run button that calls this function of the project’s scripts, for everyone. Write functions in the Scripts window.'} />} />)}
            {component.kind !== 'popup' && <>
            {componentBindable('snapToGrid', <Toggle label="Can snap to grids" description="Its pieces snap to the table's grids when dropped" checked={component.snapToGrid !== false} onChange={snapToGrid => update({ snapToGrid: snapToGrid ? undefined : false })} />, 'toggle')}
            {(component.snapToGrid !== false || !!component.bindings?.snapToGrid) && componentBindable('gridTags', <TagListField collapsible="grid-tags" label="Grid tags" tags={componentGridTags(component)}
              suggestions={normalizeTags(components.flatMap(componentGridTags)).sort((a, b) => a.localeCompare(b))}
              hint="Each grid's filter decides by these tags whether its pieces snap to it (edit grids with the Grids tool on the table). Without grid tags, its pieces snap to every grid. Bound, it reads the tags separated by commas."
              onChange={gridTags => update({ gridTags: gridTags.length ? gridTags : undefined })} />, 'wide')}
            </>}
          </div>
          {component.kind !== 'popup' && !isAsset(component) && <TooltipSettings component={component} components={components} data={previewData} columns={dataColumns}
            memoryPaths={memoryPaths} converters={projectConverters} onChange={tooltip => update({ tooltip })} onEditConverters={onEditConverters} bind={componentBindable} />}
          {component.kind === 'popup' && <PopupSettingsEditor component={component} onChange={popup => update({ popup })} bind={componentBindable} />}
          {component.kind === 'input' && <InputFieldSettings component={component} onChange={input => update({ input })} bind={componentBindable} />}
          {component.kind === 'bag' && <BagSettings component={component} components={components} onChange={bag => update({ bag })} />}
          {hasPages(component) && <div className="inspector-section"><h3>{component.kind === 'book' ? 'Book pages' : 'Dice variants'}</h3>
            <p className="help-text">{component.kind === 'book'
              ? <>Each CSV row is one page, in order. On the table, Q and E turn the pages and Shift+Q and Shift+E rotate the book; pages can't be taken out of the book. Edit fields here, or use Data bindings to add columns.</>
              : <>Each CSV row is one equally likely roll result; Shift+Q and Shift+E step through them on the table. Edit its fields here, or use Data bindings to add columns. Bind text with {'{{value}}'} or another column name.</>}</p>
            {!!component.rows.length && <>
              <SearchSelect label={component.kind === 'book' ? 'Page' : 'Dice variant'} value={String(row)} options={rowOptions} onChange={value => setRow(Number(value))} />
              {variantFields.map(field => <Field key={`${row}-${field}`} label={`${component.kind === 'book' ? 'Page' : 'Variant'} ${field}`}><input maxLength={10000} value={component.rows[row]?.[field] ?? ''} onChange={event => {
                void updateVariants(component.rows.map((variant, index) => index === row ? { ...variant, [field]: event.target.value } : variant));
              }} /></Field>)}
            </>}
            <div className="button-row"><button className="button" disabled={component.rows.length >= 10000} onClick={async () => {
              const next = Object.fromEntries(variantFields.map(field => [field, field === 'value' ? String(component.rows.length + 1) : '']));
              if (await updateVariants([...component.rows, next])) setRow(component.rows.length);
            }}>{component.kind === 'book' ? 'Add page' : 'Add variant'}</button>
              <button className="button danger" disabled={component.rows.length < 2} onClick={async () => {
                if (await updateVariants(component.rows.filter((_, index) => index !== row), row)) setRow(Math.min(row, component.rows.length - 2));
              }}>{component.kind === 'book' ? 'Remove page' : 'Remove variant'}</button></div>
            <p className="help-text">Keep at least one {component.kind === 'book' ? 'page' : 'variant'}. Removing a row shifts later dice and fixed nested-row references down; references to the removed result use the next result, or the last remaining result. Parent-field row bindings keep their CSV values.</p>
          </div>}
          {componentBindingsSection()}
          <div className="inspector-section"><h3>Portable by design</h3><p className="help-text">Export the full component, including both faces, behavior and CSV data.</p>
            <button className="button full" onClick={() => {
              try { downloadZip(`${component.name}.component.zip`, componentZip(component, components)); }
              catch (error) { notify(`Export failed: ${String(error)}`, true); }
            }}><Download size={15} /> Export component</button>
            <button className="button full danger" style={{ marginTop: 10 }} onClick={() => setDeleteOpen(true)}><Trash2 size={14} /> Delete component</button></div>
        </> : gridEdit && editedGrid ? <GridEditor grids={draftedGrids} selected={editedGrid} list={false} onSelect={grid => setGridEdit({ grid })} point={gridEdit.point} onPreview={setGridPreview}
          onSelectPoint={point => setGridEdit({ ...gridEdit, point })} actions={gridActions} disabled={false} tags={gridTags} onDone={() => setGridEdit(undefined)} surface="the canvas"
          intro={<>This component carries the grid: each of its pieces takes it along on the table as it moves, turns and scales, and pieces snap to it before the table’s grids (the topmost piece’s first, then the first grid in the Layers panel). Drag the canvas to move it{editedGrid.shape === 'points' ? ', click it to add a snap point' : ''}, and drag the dashed frame’s handles to set its bounds.</>}
          pointsList={<div className="grid-points-list"><PointsPanel grid={editedGrid} point={gridEdit.point} readOnly={false} surface="the canvas" grouped={false}
            onSelectPoint={point => setGridEdit(current => current && { ...current, point })} onSelectGroup={() => {}}
            onChange={grid => saveGrids(componentGrids.map(item => item.id === grid.id ? { ...item, ...grid } : item))} /></div>}
          boundsEditor={grid => {
            const reach = boundsReach(grid);
            return <div className="grid-bounds-editor" role="group" aria-label="Grid bounds">
              <div className="section-title"><h3>Bounds</h3><button type="button" className="button compact-action" title="Make the bounds the whole component"
                onClick={() => gridActions.save({ ...grid, bounds: { x: 0, y: 0, width: component.width, height: component.height } })}>Fit component</button></div>
              <div className="field-grid">
                {(['x', 'y', 'width', 'height'] as const).map(key => <NumberField key={key} deferred label={`Bounds ${key === 'x' || key === 'y' ? key.toUpperCase() : key} (px)`}
                  value={grid.bounds[key]} min={key === 'width' || key === 'height' ? 1 : -100000} max={100000}
                  onChange={value => gridActions.save({ ...grid, bounds: { ...grid.bounds, [key]: value } })}
                  onPreview={value => setGridPreview(value === undefined ? undefined : { ...grid, bounds: { ...grid.bounds, [key]: value } })} />)}

              </div>
              <p className="help-text grid-reach">{grid.shape === 'points'
                ? <>Only points inside the bounds take pieces: a piece snaps when its pivot comes within the snap distance ({grid.radius ?? DEFAULT_POINT_RADIUS} px, scaled with the piece) of one, shown by the dashed circles.</>
                : <>Pieces snap inside the bounds and up to half a cell outside them ({reach.x === reach.y ? `${+reach.x.toFixed(1)} px` : `${+reach.x.toFixed(1)} px across, ${+reach.y.toFixed(1)} px down`}), shown by the dotted frame.</>}</p>
            </div>;
          }} /> : node ? <>
          <div className="inspector-section design-section selection-section" key={node.id}>
            <div className="selection-header">
              <Field label="Layer name"><input value={selected.length > 1 ? `${selected.length} layers` : node.name} disabled={selected.length > 1} onChange={event => updateNode({ name: event.target.value })} /></Field>
              <div className="selection-actions">
                {/* The eye shows or hides the layer; beside it is Visible's bind button, as every bindable field has one. Bound,
                    Visible follows the binding (the eye is its value for when the bound value doesn't fit): "only for fern
                    cards" is {{art}} through Equals fern. Named by its title, like the others, so "Visible" stays the eye's name. */}
                {selected.length === 1 && <span className="visibility-control">
                  <button className={`icon-button visibility-toggle${node.visible === false ? ' is-hidden' : ''}`} aria-label="Visible" aria-pressed={node.visible !== false}
                    title={node.visible === false ? 'Show layer' : 'Hide layer'} onClick={() => toggleLayerVisibility(node)}>{node.visible === false ? <EyeOff size={14} /> : <Eye size={14} />}</button>
                  <button type="button" className={`icon-button visibility-bind${node.bindings?.visible ? ' is-set' : ''}`} aria-pressed={!!node.bindings?.visible} aria-expanded={bindingOpen === 'visible'}
                    title={node.bindings?.visible ? `Edit the binding of Visible (${bindingSummary(node.bindings.visible)})` : 'Bind Visible'}
                    onClick={() => toggleBinding('visible')}><Link2 size={13} /></button>
                </span>}
                {canUngroup && <button className="button compact-action" title="Unwrap: remove the selected empty layers and keep what's in them (Ctrl/Cmd+G)" aria-label="Unwrap selected empty layers (Ctrl/Cmd+G)" onClick={ungroupSelection}><Ungroup size={14} /><span>Unwrap</span></button>}
                <button className="icon-button danger" title="Delete selected layers" aria-label="Delete selected layers" onClick={removeNode}><Trash2 size={14} /></button>
              </div>
            </div>
            {selected.length === 1 && (() => {
              // Visible's binding sits under the layer name, as other fields have theirs under them: its chip, or its editor while open.
              const property = bindableProperty(node.type, 'visible'), binding = node.bindings?.visible;
              if (!property) return null;
              if (bindingOpen === 'visible') return bindingPanel('visible');
              return binding ? bindingChip('visible', property, binding, 'visibility-chip') : null;
            })()}
            {vectorSelection && <div className="boolean-actions" role="toolbar" aria-label="Boolean operations">
              {BOOLEAN_OPERATIONS.map(({ operation, label }) => <button key={operation} className="icon-button" title={`${label} (select two or more shapes)`} aria-label={label}
                disabled={selectedNodes.length < 2} onClick={() => makeCompound(operation)}><BooleanIcon operation={operation} /></button>)}
              <button className="icon-button" title="Uncombine live compound" aria-label="Uncombine live compound"
                disabled={selectedNodes.some(item => item.type !== 'compound')} onClick={uncombine}><Layers size={18} /></button>
              <button className="icon-button" title="Convert to path (Ctrl/Cmd+E): turn shapes and boolean groups into editable pen paths" aria-label="Convert to path"
                disabled={!canConvert} onClick={convertSelection}><Spline size={18} /></button>
            </div>}
          </div>
          <div className="inspector-section design-section transform-section">
            <SectionTitle title="Position and size">
              <button className="icon-button" title="Bring forward (Ctrl/Cmd+]; with Shift, to the front)" aria-label="Bring forward" onClick={() => orderLayers('forward')}><BringToFront size={14} /></button>
              <button className="icon-button" title="Send backward (Ctrl/Cmd+[; with Shift, to the back)" aria-label="Send backward" onClick={() => orderLayers('backward')}><SendToBack size={14} /></button>
            </SectionTitle>
            <div className="field-grid transform-grid">{bindable('x', <NumberField label="X" icon={<span className="axis-glyph">X</span>} value={node.x} onChange={x => updateNode({ x })}
                disabled={!positionsX} title={ignoredBecause(xRules[0], 'position', 'x') ?? 'Where the pivot sits, across the parent'} />)}
              {bindable('y', <NumberField label="Y" icon={<span className="axis-glyph">Y</span>} value={node.y} onChange={y => updateNode({ y })}
                disabled={!positionsY} title={ignoredBecause(yRules[0], 'position', 'y') ?? 'Where the pivot sits, down the parent'} />)}
              {bindable('width', <NumberField label="Width" icon={<MoveHorizontal size={14} />} value={shownSize('x')} min={1} max={MAX_SIZE} onChange={width => updateNode({ width })}
                disabled={!sizesX} title={ignoredBecause(xRules[0], 'size', 'x')} />)}
              {bindable('height', <NumberField label="Height" icon={<MoveVertical size={14} />} value={shownSize('y')} min={1} max={MAX_SIZE} onChange={height => updateNode({ height })}
                disabled={!sizesY} title={ignoredBecause(yRules[0], 'size', 'y')} />)}
              {bindable('rotation', <NumberField label="Rotation" icon={<RotateCw size={14} />} value={node.rotation} onChange={rotation => updateNode({ rotation })} />)}
              {selected.length === 1 && node.type === 'frame' && bindable('radius', <NumberField label="Radius" value={node.radius} min={0} max={MAX_SIZE} onChange={radius => updateNode({ radius })} />)}</div>
            <div className="pivot-editor">
              <div className="field"><span>Pivot<InfoTip text="The point X/Y place and the layer turns about, like a pivot in game engines. A layer that hugs its contents grows around it. Changing it keeps the layer where it is; you can also drag the pivot marker on the canvas." /></span>
                <div className="pivot-picker" role="radiogroup" aria-label="Pivot">
                  {PIVOT_PRESETS.map(preset => {
                    const active = !pivotMixed && pivot?.x === preset.x && pivot?.y === preset.y;
                    return <button key={preset.label} type="button" role="radio" aria-checked={active} aria-label={`Pivot ${preset.label.toLowerCase()}`} title={preset.label}
                      className={active ? 'active' : ''} onClick={() => setPivot(preset.x, preset.y)}><span /></button>;
                  })}
                </div></div>
              {bindable('pivotX', <NumberField label="Pivot X" value={pivot?.x ?? 0} mixed={selectedNodes.some(item => pivotOf(item).x !== pivot?.x)} min={-PIVOT_LIMIT} max={PIVOT_LIMIT} step={.05}
                hint="0 is the left edge, 0.5 the centre, 1 the right edge. Below 0 or above 1 puts it outside the layer, to turn it about a point beside it (-1 is a width to the left)." onChange={x => setPivot(x, undefined)} />)}
              {bindable('pivotY', <NumberField label="Pivot Y" value={pivot?.y ?? 0} mixed={selectedNodes.some(item => pivotOf(item).y !== pivot?.y)} min={-PIVOT_LIMIT} max={PIVOT_LIMIT} step={.05}
                hint="0 is the top edge, 0.5 the centre, 1 the bottom edge. Below 0 or above 1 puts it outside the layer, to turn it about a point beside it (2 is a height below it)." onChange={y => setPivot(undefined, y)} />)}

            </div>
            <div className="field-grid sizing-grid">
              {(['x', 'y'] as const).map(axis => {
                const current = sizingOf(node, axis), mixed = selectedNodes.some(item => sizingOf(item, axis) !== current);
                const label = axis === 'x' ? 'Width sizing' : 'Height sizing';
                const words = axis === 'x' ? ['width', 'X', 'left and right'] as const : ['height', 'Y', 'top and bottom'] as const;
                // A sizing none of the selected layers can use is grayed out, its tooltip saying why.
                return bindable(axis === 'x' ? 'widthMode' : 'heightMode', <div className="field" key={axis}><span>{label}</span>
                  <div className="icon-choice sizing-choice" role="radiogroup" aria-label={label}>
                    {SIZINGS.map(([mode, text, name, explain]) => {
                      const reasons = selectedNodes.map(item => sizingUnavailable(item, nodes, axis, mode));
                      const reason = reasons.every(Boolean) ? reasons[0] : undefined, active = !mixed && current === mode;
                      return <button key={mode} type="button" role="radio" aria-checked={active} aria-label={name} aria-disabled={reason ? true : undefined}
                        title={reason ? `${name} isn’t available: ${reason}.` : `${name}: ${explain(words[0], words[1], words[2])}.`} className={active ? 'active' : ''}
                        onClick={() => { if (!reason && !active) setSizing(axis, mode); }}>{text}</button>;
                    })}
                  </div></div>);
              })}
            </div>
            {(marginsX || marginsY) && <div className="padding-editor margin-editor"><span>Margins per edge</span><div className="field-grid">
              {([['top', 'marginTop', marginsY], ['right', 'marginRight', marginsX], ['bottom', 'marginBottom', marginsY], ['left', 'marginLeft', marginsX]] as const).map(([edge, key, applies]) =>
                bindable(key, <NumberField key={key} label={`Margin ${edge}`} value={node[key] ?? 0} min={0} max={MAX_SIZE} onChange={value => updateNode({ [key]: value })}
                  disabled={!applies} title={applies ? undefined : `Ignored: in an absolute parent, margins only inset a Fill parent axis (X/Y place it ${edge === 'top' || edge === 'bottom' ? 'vertically' : 'horizontally'})`} />))}
            </div></div>}
          </div>
          {selected.length === 1 && node.type === 'frame' && <div className="inspector-section design-section">
            <SectionTitle title="Layout" hint="Absolute places children by X/Y. Horizontal and vertical stacks arrange them in order with a gap, like auto layout." />
            {bindable('layout', <Field label="Child layout"><select value={node.layout} onChange={event => updateNode({ layout: event.target.value as DesignNode['layout'] })}><option value="absolute">Absolute</option><option value="row">Horizontal stack</option><option value="column">Vertical stack</option></select></Field>, 'wide')}
            <div className="field-grid">{bindable('gap', <NumberField label="Gap" value={node.gap} min={0} max={200} onChange={gap => updateNode({ gap })} />)}
              {bindable('align', <Field label="Align children"><select value={node.align === 'justify' ? 'start' : node.align} onChange={event => updateNode({ align: event.target.value as DesignNode['align'] })}><option value="start">Start</option><option value="center">Center</option><option value="end">End</option></select></Field>)}</div>
            {node.layout !== 'absolute' && bindable('wrap', <Toggle label="Wrap children" checked={node.wrap ?? false} onChange={wrap => updateNode({ wrap })} />, 'toggle')}
            <div className="padding-editor"><span>Padding per edge</span><div className="field-grid">
              {bindable('paddingTop', <NumberField label="Top" value={node.paddingTop ?? node.padding} min={0} max={200} onChange={paddingTop => updateNode({ paddingTop })} />)}
              {bindable('paddingRight', <NumberField label="Right" value={node.paddingRight ?? node.padding} min={0} max={200} onChange={paddingRight => updateNode({ paddingRight })} />)}
              {bindable('paddingBottom', <NumberField label="Bottom" value={node.paddingBottom ?? node.padding} min={0} max={200} onChange={paddingBottom => updateNode({ paddingBottom })} />)}
              {bindable('paddingLeft', <NumberField label="Left" value={node.paddingLeft ?? node.padding} min={0} max={200} onChange={paddingLeft => updateNode({ paddingLeft })} />)}
            </div></div>
          </div>}
          {selected.length === 1 && node.type === 'text' && <>
            <div className="inspector-section design-section">
              <SectionTitle title="Text" hint="Mix static text with {{column_name}} bindings to the component's CSV data." />
              {bindable('text', <Field label="Text / binding"><textarea value={node.text} onChange={event => updateNode({ text: event.target.value })} rows={3} /></Field>, 'wide')}

            </div>
            <div className="inspector-section design-section typography-section">
              <SectionTitle title="Typography" hint="Pick a Google font, type an imported font's name, or bind a column such as {{font}}; values that match an imported font's name use it." />
              <SearchSelect label="Imported font" value={node.fontId ?? ''} onChange={value => updateNode({ fontId: value || undefined })}
                options={[{ value: '', label: 'Use the font named below' }, ...components.filter(item => item.kind === 'font').map(item => ({ value: item.id, label: item.name }))]} />
              {bindable('font', <FontPicker key={node.id} label="Font / binding" value={node.font} disabled={!!node.fontId} onChange={font => updateNode({ font })} />, 'wide')}
              {bindable('autoFontSize', <Toggle label="Auto font size" description="Shrinks the text to fit its box, from the max size down to the min size." checked={!!node.autoFontSize} onChange={setAutoFontSize} />, 'toggle')}
              <div className="field-grid">
                {bindable('fontSize', <NumberField label={node.autoFontSize ? 'Max font size' : 'Font size'} value={node.fontSize} min={4} max={MAX_FONT_SIZE} onChange={fontSize => updateNode({ fontSize })} />)}
                {node.autoFontSize && bindable('minFontSize', <NumberField label="Min font size" hint="The smallest the text shrinks to; text that still doesn’t fit overflows its box."
                  value={Math.min(node.fontSize, node.minFontSize ?? 8)} min={4} max={node.fontSize} onChange={minFontSize => updateNode({ minFontSize })} />)}
                {bindable('fontWeight', <Field label="Weight"><select value={node.fontWeight ?? 400} onChange={event => updateNode({ fontWeight: Number(event.target.value) })}>
                  {FONT_WEIGHTS.map(([weight, name]) => <option key={weight} value={weight}>{name}</option>)}
                </select></Field>)}
                {bindable('lineHeight', <NumberField label="Line height" hint="A multiple of the font size; empty uses the font's normal spacing." value={node.lineHeight ?? 1.2} mixed={node.lineHeight === undefined} placeholder="Auto"
                  min={.5} max={5} step={.05} onChange={lineHeight => updateNode({ lineHeight })} />)}
                {bindable('letterSpacing', <NumberField label="Letter spacing" value={node.letterSpacing ?? 0} min={-50} max={200} step={.1} onChange={letterSpacing => updateNode({ letterSpacing })} />)}
              </div>
              <div className="field-grid">
                {bindable('italic', <div className="field"><span>Style</span><div className="icon-choice" role="group" aria-label="Text style">
                  <button type="button" aria-label="Italic" title="Italic" aria-pressed={!!node.italic} className={node.italic ? 'active' : ''} onClick={() => updateNode({ italic: !node.italic })}><Italic size={15} /></button>
                  <button type="button" aria-label="Underline" title="Underline" aria-pressed={node.textDecoration === 'underline'} className={node.textDecoration === 'underline' ? 'active' : ''}
                    onClick={() => updateNode({ textDecoration: node.textDecoration === 'underline' ? 'none' : 'underline' })}><Underline size={15} /></button>
                  <button type="button" aria-label="Strikethrough" title="Strikethrough" aria-pressed={node.textDecoration === 'line-through'} className={node.textDecoration === 'line-through' ? 'active' : ''}
                    onClick={() => updateNode({ textDecoration: node.textDecoration === 'line-through' ? 'none' : 'line-through' })}><Strikethrough size={15} /></button>
                </div></div>)}
                {bindable('textTransform', <IconChoice label="Case" value={node.textTransform ?? 'none'} options={TEXT_CASES} onChange={textTransform => updateNode({ textTransform })} />)}
              </div>
              <div className="field-grid">
                {bindable('align', <IconChoice label="Alignment" value={node.align} options={TEXT_ALIGNS} onChange={align => updateNode({ align })} />)}
                {bindable('verticalAlign', <IconChoice label="Vertical alignment" value={node.verticalAlign ?? 'center'} options={VERTICAL_ALIGNS} onChange={verticalAlign => updateNode({ verticalAlign })} />)}
              </div>
              {bindable('color', <ColorField label="Text color" value={node.color} onChange={color => updateNode({ color })} />, 'wide')}
            </div>
          </>}
          {selected.length === 1 && node.type === 'image' && <div className="inspector-section design-section">
            <SectionTitle title="Image" hint="Use an HTTPS URL, an imported texture's name, or a CSV binding such as {{art}}. Bound values that match a texture's name use that texture, and {{texture-name}} picks it directly." />
            <SearchSelect label="Imported texture or model" value={node.textureId ?? ''} onChange={value => updateNode({ textureId: value || undefined, ...(components.find(item => item.id === value)?.kind !== 'model' ? { snapshot: undefined } : {}) })}
              options={[{ value: '', label: 'Use image URL / binding' }, ...components.filter(item => item.kind === 'texture' || item.kind === 'model').map(item => ({ value: item.id, label: item.name, ...(item.kind === 'model' ? { detail: '3D model' } : {}) }))]} />
            {/* A model shows one of its snapshots: by name, or a binding such as {{pose}}; its first when left empty. */}
            {(() => {
              const model = node.textureId ? components.find(item => item.id === node.textureId && item.kind === 'model') : undefined;
              if (!model) return null;
              const names = (model.model?.snapshots ?? []).map(snapshot => snapshot.name);
              return bindable('snapshot', <Field label="Snapshot" hint={names.length ? `A snapshot's name (${names.join(', ')}) or a binding such as {{pose}}; the first when empty. Take snapshots in ${model.name}.` : `${model.name} has no snapshots yet: open it in the designer, turn it and save one.`}>
                <input value={node.snapshot ?? ''} placeholder={names[0] ?? 'No snapshots yet'} maxLength={100} list={`snapshots-${model.id}`} onChange={event => updateNode({ snapshot: event.target.value || undefined })} />
                <datalist id={`snapshots-${model.id}`}>{names.map(name => <option key={name} value={name} />)}</datalist>
              </Field>, 'wide');
            })()}
            {bindable('text', <Field label="Image URL / binding"><textarea rows={2} disabled={!!node.textureId} value={node.text} onChange={event => updateNode({ text: event.target.value })} placeholder="https://..., a texture name or {{image}}" /></Field>, 'wide')}
            {/* A PDF (an imported PDF, or a link to one) shows one page; the page can be bound, as books do with {{page}}. */}
            {(() => {
              const texture = node.textureId ? components.find(item => item.id === node.textureId) : undefined;
              const pdf = texture?.asset?.mime === 'application/pdf' || /\.pdf(?:[?#]|$)/i.test(node.text) || node.pdfPage !== undefined;
              return pdf && bindable('pdfPage', <Field label="PDF page" hint="The page it shows, from 1: a number or a binding such as {{page}}. Clear it to show a picture again.">
                <input value={node.pdfPage ?? ''} placeholder="1" maxLength={100} onChange={event => updateNode({ pdfPage: event.target.value || (texture?.asset?.mime === 'application/pdf' ? '1' : undefined) })} />
              </Field>, 'wide');
            })()}
            {bindable('imageFit', <Field label="Picture fit"><select value={node.imageFit ?? 'cover'} onChange={event => updateNode({ imageFit: event.target.value as DesignNode['imageFit'] })}>
              {IMAGE_FITS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></Field>, 'wide')}
            <SectionTitle title="Picture placement" hint="Double-click the image on the canvas to move, rotate and resize the picture inside its frame; the layer crops it. Corners keep proportions (Shift stretches).">
              <button className="icon-button" title={imageEdit === node.id ? 'Finish editing the picture' : 'Edit the picture on the canvas'} aria-label={imageEdit === node.id ? 'Finish editing' : 'Edit picture'} aria-pressed={imageEdit === node.id}
                onClick={() => imageEdit === node.id ? setImageEdit(undefined) : startImageEdit(node.id)}><Crop size={14} /></button>
              <button className="icon-button" title="Reset the picture placement" aria-label="Reset" disabled={!node.imageOffsetX && !node.imageOffsetY && (node.imageScaleX ?? 1) === 1 && (node.imageScaleY ?? 1) === 1 && !node.imageRotation}
                onClick={() => updateNode({ imageOffsetX: undefined, imageOffsetY: undefined, imageScaleX: undefined, imageScaleY: undefined, imageRotation: undefined })}><RotateCcw size={14} /></button>
            </SectionTitle>
            <div className="field-grid image-placement-grid">
              {bindable('imageOffsetX', <NumberField label="Picture X" value={roundTo(node.imageOffsetX ?? 0, 2)} min={-50 * MAX_SIZE} max={50 * MAX_SIZE} onChange={imageOffsetX => updateNode({ imageOffsetX })} />)}
              {bindable('imageOffsetY', <NumberField label="Picture Y" value={roundTo(node.imageOffsetY ?? 0, 2)} min={-50 * MAX_SIZE} max={50 * MAX_SIZE} onChange={imageOffsetY => updateNode({ imageOffsetY })} />)}
              {bindable('imageScaleX', <NumberField label="Scale X %" value={roundTo((node.imageScaleX ?? 1) * 100, 2)} min={1} max={10000} step={5} onChange={value => updateNode({ imageScaleX: value / 100 })} />)}
              {bindable('imageScaleY', <NumberField label="Scale Y %" value={roundTo((node.imageScaleY ?? 1) * 100, 2)} min={1} max={10000} step={5} onChange={value => updateNode({ imageScaleY: value / 100 })} />)}
              {bindable('imageRotation', <NumberField label="Picture rotation" value={roundTo(node.imageRotation ?? 0, 1)} min={-360} max={360} onChange={imageRotation => updateNode({ imageRotation })} />)}
            </div>
          </div>}
          {selected.length === 1 && node.type === 'shape' && (node.shapeKind === 'path' ? <div className="inspector-section design-section">
            <SectionTitle title="Pen path" hint="Drag anchors and Bézier handles on the canvas. Click a segment to add a point, double-click an anchor to toggle its handles and Alt-click it to delete it.">
              <span className="subtle">{node.points.length} points</span>
            </SectionTitle>
            {bindable('pathClosed', <Toggle label="Closed path" checked={node.pathClosed} onChange={pathClosed => updateNode({ pathClosed })} />, 'toggle')}
            <SearchSelect label="Selected point" value={String(selectedPoint)} onChange={value => setSelectedPoint(Number(value))}
              options={[{ value: '-1', label: 'None' }, ...node.points.map((_, index) => ({ value: String(index), label: `Point ${index + 1}` }))]} />
            {node.points[selectedPoint] && <>
              <div className="field-grid"><NumberField label="X" value={node.points[selectedPoint].x} min={-2 * MAX_SIZE} max={2 * MAX_SIZE} step={.5} onChange={x => updateNode({ points: node.points.map((point, index) => index === selectedPoint ? { ...point, x } : point) })} />
                <NumberField label="Y" value={node.points[selectedPoint].y} min={-2 * MAX_SIZE} max={2 * MAX_SIZE} step={.5} onChange={y => updateNode({ points: node.points.map((point, index) => index === selectedPoint ? { ...point, y } : point) })} />
                <NumberField label="In handle X" value={node.points[selectedPoint].inX} min={-2 * MAX_SIZE} max={2 * MAX_SIZE} step={.5} onChange={inX => updateNode({ points: node.points.map((point, index) => index === selectedPoint ? { ...point, inX } : point) })} />
                <NumberField label="In handle Y" value={node.points[selectedPoint].inY} min={-2 * MAX_SIZE} max={2 * MAX_SIZE} step={.5} onChange={inY => updateNode({ points: node.points.map((point, index) => index === selectedPoint ? { ...point, inY } : point) })} />
                <NumberField label="Out handle X" value={node.points[selectedPoint].outX} min={-2 * MAX_SIZE} max={2 * MAX_SIZE} step={.5} onChange={outX => updateNode({ points: node.points.map((point, index) => index === selectedPoint ? { ...point, outX } : point) })} />
                <NumberField label="Out handle Y" value={node.points[selectedPoint].outY} min={-2 * MAX_SIZE} max={2 * MAX_SIZE} step={.5} onChange={outY => updateNode({ points: node.points.map((point, index) => index === selectedPoint ? { ...point, outY } : point) })} /></div>
              <div className="button-row">
                <button className="button" onClick={() => updateNode({ points: node.points.map((point, index) => index === selectedPoint
                  ? { ...point, inX: -Math.min(node.width, node.height) / 6, inY: 0, outX: Math.min(node.width, node.height) / 6, outY: 0 } : point) })}>Smooth handles</button>
                <button className="button" onClick={() => updateNode({ points: node.points.map((point, index) => index === selectedPoint
                  ? { ...point, inX: 0, inY: 0, outX: 0, outY: 0 } : point) })}>Straight handles</button>
              </div>
            </>}
            <div className="button-row"><button className="button" onClick={appendPoint}>Add point</button>
              <button className="button danger" onClick={() => deletePoint()}>Delete point</button></div>
          </div> : <div className="inspector-section design-section">
            <SectionTitle title="Shape" />
            {bindable('shapeKind', <Field label="Vector shape"><select value={node.shapeKind} onChange={event => updateNode({ shapeKind: event.target.value as DesignNode['shapeKind'] })}>
              <option value="rectangle">Rectangle</option><option value="ellipse">Ellipse</option><option value="polygon">Polygon</option><option value="star">Star</option>
            </select></Field>, 'wide')}
            {(node.shapeKind === 'polygon' || node.shapeKind === 'star') && <div className="field-grid">
              {bindable('sides', <NumberField label={node.shapeKind === 'star' ? 'Points' : 'Sides'} value={node.sides} min={3} max={100} onChange={sides => updateNode({ sides })} />)}
              {node.shapeKind === 'star' && bindable('innerRadius', <NumberField label="Inner radius ratio" value={node.innerRadius} min={.05} max={.95} step={.05} onChange={innerRadius => updateNode({ innerRadius })} />)}
            </div>}
            {node.shapeKind === 'rectangle' && bindable('radius', <NumberField label="Corner radius" value={node.radius} min={0} max={MAX_SIZE} onChange={radius => updateNode({ radius })} />, 'wide')}
          </div>)}
          {selected.length === 1 && node.type === 'compound' && <div className="inspector-section design-section">
            <SectionTitle title="Boolean group" hint="Source layers stay editable in the layer tree. Edit a source, change the operation, uncombine to separate them, or convert the group to a path." />
            {bindable('compoundOperation', <Field label="Live boolean operation"><select value={node.compoundOperation} onChange={event => updateNode({ compoundOperation: event.target.value as DesignNode['compoundOperation'] })}>
              <option value="union">Union</option><option value="subtract">Subtract</option><option value="intersect">Intersect</option><option value="exclude">Exclude (XOR)</option>
            </select></Field>, 'wide')}
            <div className="button-row"><button className="button" onClick={uncombine}>Uncombine source shapes</button>
              <button className="button" onClick={convertSelection}><Spline size={14} /> Convert to path</button></div>
          </div>}
          {selected.length === 1 && node.type === 'component' && <div className="inspector-section design-section">
            <SectionTitle title="Linked component" hint="Shows another component, kept in sync with its design. Components that already show this one are left out to avoid loops." />
            {bindable('componentId', <SearchSelect label="Linked component" value={node.componentId} placeholder="Choose a component…"
              options={linkable.map(item => ({ value: item.id, label: item.name, detail: item.kind }))}
              onChange={id => {
                const linked = components.find(item => item.id === id);
                if (linked) updateNode({ componentId: linked.id, name: linked.name, width: linked.width, height: linked.height, dataRow: 0 });
              }} />, 'wide')}
            {bindable('nestedFit', <Field label="Nested fitting" hint="Stretch fills both dimensions. Fit inside shows the whole artwork; Fill / crop covers the box and crops overflow. Both keep the artwork centered.">
              <select value={node.nestedFit ?? 'stretch'} onChange={event => updateNode({ nestedFit: event.target.value as DesignNode['nestedFit'] })}>
                <option value="stretch">Stretch</option><option value="contain">Fit inside</option><option value="cover">Fill / crop (envelope)</option>
              </select></Field>, 'wide')}
            {bindable('dataSource', <Field label="Nested data"><select value={node.dataSource} onChange={event => updateNode({ dataSource: event.target.value as DesignNode['dataSource'] })}>
              <option value="inherit">Inherit parent row</option><option value="row">Use this component’s row</option><option value="field">Choose row from parent CSV field</option>
            </select></Field>, 'wide')}
            {node.dataSource === 'row' && bindable('dataRow', <NumberField label={`Own row (0–${Math.max(0, (components.find(item => item.id === node.componentId)?.rows.length ?? 1) - 1)})`}
              value={node.dataRow} min={0} max={Math.max(0, (components.find(item => item.id === node.componentId)?.rows.length ?? 1) - 1)}
              onChange={dataRow => updateNode({ dataRow })} />, 'wide')}
            {node.dataSource === 'field' && <>
              {bindable('dataField', <Field label="Parent CSV field (zero-based row index)" hint={`The parent row must hold an integer from 0 to ${Math.max(0, (components.find(item => item.id === node.componentId)?.rows.length ?? 1) - 1)}. Invalid or missing values show an error instead of silently choosing another row.`}>
                <input value={node.dataField} list="nested-data-fields" placeholder="e.g. portraitRow" onChange={event => updateNode({ dataField: event.target.value })} /></Field>, 'wide')}
              <datalist id="nested-data-fields">{Object.keys(component.rows[row] ?? {}).map(key => <option key={key}>{key}</option>)}</datalist>
            </>}
          </div>}
          <div className="inspector-section design-section appearance-section" key={`appearance-${node.id}`}>
            <SectionTitle title={node.type === 'text' && selected.length === 1 ? 'Background' : 'Fill'} />
            {bindable('fill', <ColorField label="Fill color" value={node.fill} onChange={fill => updateNode({ fill })} />, 'wide')}
            {bindable('opacity', <NumberField label="Opacity" value={node.opacity} min={0} max={1} step={.05} onChange={opacity => updateNode({ opacity })} />, 'wide')}
          </div>
          {selected.length === 1 && (node.type === 'shape' || node.type === 'compound') && <div className="inspector-section design-section">
            <SectionTitle title="Stroke" />
            <div className="field-grid">
              {bindable('stroke', <ColorField label="Stroke color" value={node.stroke} onChange={stroke => updateNode({ stroke })} />)}
              {bindable('strokeWidth', <NumberField label="Stroke weight" value={node.strokeWidth} min={0} max={200} step={.5} onChange={strokeWidth => updateNode({ strokeWidth })} />)}
              {/* Centred is how strokes always were, so it's kept as no setting at all. An open path has no inside. */}
              {bindable('strokeAlign', <IconChoice label="Stroke alignment" value={strokeAlignOf(node)} options={STROKE_ALIGNS} disabled={isOpenPath(node)}
                onChange={strokeAlign => updateNode({ strokeAlign: strokeAlign === 'center' ? undefined : strokeAlign })} />, 'wide')}
            </div>
            {isOpenPath(node) && <p className="help-text">An open path has no inside or outside: its stroke is centred on it.</p>}
          </div>}
          {selected.length === 1 && node.type === 'text' && <div className="inspector-section design-section">
            <SectionTitle title="Effects" hint="The outline is drawn around each letter, outside its fill. A transparent color turns an effect off." />
            <div className="field-grid">
              {bindable('textStroke', <ColorField label="Outline color" value={node.textStroke ?? 'transparent'} onChange={textStroke => updateNode({ textStroke, textStrokeWidth: node.textStrokeWidth || (textStroke === 'transparent' ? 0 : 1) })} />)}
              {bindable('textStrokeWidth', <NumberField label="Outline width" value={node.textStrokeWidth ?? 0} min={0} max={50} step={.5} onChange={textStrokeWidth => updateNode({ textStrokeWidth })} />)}
              {bindable('textShadow', <ColorField label="Shadow color" value={node.textShadow ?? 'transparent'} onChange={textShadow => updateNode({ textShadow })} />)}
              {bindable('textShadowX', <NumberField label="Shadow X" value={node.textShadowX ?? 0} min={-200} max={200} onChange={textShadowX => updateNode({ textShadowX })} />)}
              {bindable('textShadowY', <NumberField label="Shadow Y" value={node.textShadowY ?? 0} min={-200} max={200} onChange={textShadowY => updateNode({ textShadowY })} />)}
              {bindable('textShadowBlur', <NumberField label="Shadow blur" value={node.textShadowBlur ?? 0} min={0} max={200} onChange={textShadowBlur => updateNode({ textShadowBlur })} />)}
            </div>
          </div>}
          {selected.length === 1 && (() => {
            // Every binding of the layer in one place, and the properties without a field of their own (text decoration).
            const all = bindableFor(node.type);
            const bound = all.filter(property => node.bindings?.[property.key]);
            const sections = [...new Set(all.map(property => property.section))];
            const open = listBinding ? all.find(property => property.key === listBinding) : undefined;
            return <div className="inspector-section design-section bindings-section">
              <SectionTitle title="Bindings" hint="Any property of a layer can take its value from the data row or the scripts’ memory, through converters. Use the link button beside a field (Visible’s is beside the eye button at the top), or pick a property here. A bound field keeps its own value for when the bound value doesn’t fit." />
              {bound.length ? <ul className="binding-list" aria-label="Bound properties">{bound.map(property => <li key={property.key}>
                <button type="button" className={`binding-list-item${listBinding === property.key ? ' active' : ''}`} aria-expanded={listBinding === property.key}
                  onClick={() => { setBindingOpen(undefined); setListBinding(key => key === property.key ? undefined : property.key); }}>
                  <strong>{property.label}</strong><span>{bindingSummary(node.bindings![property.key]!)}</span></button>
              </li>)}</ul> : <p className="help-text">No bindings yet.</p>}
              <SearchSelect label="Properties to bind" hideLabel className="binding-picker" value={undefined} placeholder="Bind a property…"
                options={sections.flatMap(section => all.filter(property => property.section === section).map(property => {
                  const binding = node.bindings?.[property.key];
                  return { value: property.key, label: property.label, group: section, detail: binding ? `Bound: ${bindingSummary(binding)}` : undefined };
                }))}
                onChange={key => { setBindingOpen(undefined); setListBinding(key); }} />
              {open && <BindingEditor property={open} binding={node.bindings?.[open.key]} data={previewData} fields={dataColumns} memoryPaths={memoryPaths}
                converters={projectConverters} fallback={(node as Record<string, unknown>)[open.key]} onChange={binding => setBinding(open.key, binding)}
                onClose={() => setListBinding(undefined)} onEditConverters={onEditConverters} directions={node.type === 'text' && open.key === 'text'} />}
            </div>;
          })()}
        </> : <>
          <div className="inspector-section design-section">
            <SectionTitle title="Component" hint="Select one or more layers to move, edit, group or delete them. Add transparent groups, responsive frames and grids with the toolbar." />
            <Field label="Name"><input value={component.name} onChange={event => { if (event.target.value) update({ name: event.target.value }); }} /></Field>
            <div className="field-grid"><NumberField label="Width" value={component.width} min={20} max={MAX_SIZE} onChange={width => update({ width })} /><NumberField label="Height" value={component.height} min={20} max={MAX_SIZE} onChange={height => update({ height })} /></div>
            {hasPieces && <div className="pivot-editor">
              <div className="field"><span>Pivot<InfoTip text="The point of its pieces that their X/Y place, so the point that lands on grid points, and that they turn and scale about, like a sprite's pivot in game engines (the centre unless you choose another). Changing it keeps pieces already on the table where they are. You can also drag the pivot marker on the canvas while no layer is selected." /></span>
                <div className="pivot-picker" role="radiogroup" aria-label="Component pivot">
                  {PIVOT_PRESETS.map(preset => {
                    const active = piecePivot.x === preset.x && piecePivot.y === preset.y;
                    return <button key={preset.label} type="button" role="radio" aria-checked={active} aria-label={`Component pivot ${preset.label.toLowerCase()}`} title={preset.label}
                      className={active ? 'active' : ''} onClick={() => setPiecePivot(preset.x, preset.y)}><span /></button>;
                  })}
                </div></div>
              <NumberField label="Pivot X" value={piecePivot.x} min={-PIVOT_LIMIT} max={PIVOT_LIMIT} step={.05}
                hint="0 is the left edge, 0.5 the centre, 1 the right edge. Below 0 or above 1 puts it outside the component, for pieces that turn about a point beside them." onChange={x => setPiecePivot(x, piecePivot.y)} />
              <NumberField label="Pivot Y" value={piecePivot.y} min={-PIVOT_LIMIT} max={PIVOT_LIMIT} step={.05}
                hint="0 is the top edge, 0.5 the centre, 1 the bottom edge. Below 0 or above 1 puts it outside the component." onChange={y => setPiecePivot(piecePivot.x, y)} />
            </div>}
            {componentBindable('color', <ColorField label="Component background" value={component.color} onChange={color => update({ color })} />)}
          </div>
          {componentBindingsSection()}
          <div className="inspector-section design-section">
            <SectionTitle title="Data" hint="Use {{name}} in any text or image layer to connect it to a CSV column. Each row becomes a different instance of this component." />
            <button className="button full" onClick={() => openData()}><Database size={14} /> Connect your data <span className="subtle">{component.rows.length} rows</span></button>
            {component.sheet ? <SheetLinkStatus component={component} onRefresh={() => void refreshSheet(component, patchData)} />
              : <button className="text-link data-link-open" onClick={() => openData('link')}>Link a Google Sheet, Excel file or CSV link…</button>}
          </div>
        </>}
      </div>
    </aside>
    {dataOpen && <Modal title="A little data. A whole deck." subtitle="Each CSV row becomes a different instance of this component." wide onClose={() => setDataOpen(false)}>
      <div className="data-dialog"><div className="data-toolbar">
        <div className="data-view-switch" role="group" aria-label="Data view">
          <button aria-pressed={dataView === 'sheet'} onClick={() => setDataView('sheet')}>Sheet</button>
          <button aria-pressed={dataView === 'csv'} onClick={() => { setCsv(component.csv); setDataView('csv'); }}>CSV text</button>
          <button aria-pressed={dataView === 'link'} onClick={() => setDataView('link')}>{component.sheet ? 'Linked sheet' : 'Link a sheet'}</button>
        </div>
        {dataView === 'csv' && <label className="button"><Upload size={14} /> Import file<input type="file" accept=".csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          try { if (file) setCsv(await fileAsCsv(file)); } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
        }} /></label>}</div>
        {component.sheet && dataView !== 'link' && <SheetLinkStatus component={component} onRefresh={() => void refreshSheet(component, patchData)} />}
        {!!component.rows.length && dataView !== 'link' && <SearchSelect label="Preview row" value={String(row)} options={rowOptions} onChange={value => setRow(Number(value))} />}
        {dataView === 'sheet' && <><div className="data-dialog-sheet"><SheetEditor csv={component.csv} label="Component data" onCommit={updateData}
          notice={component.sheet ? 'Linked: edits here last until the next Refresh reads the sheet again.' : undefined} /></div>
          <p className="help-text">The first row names the columns that {'{{bindings}}'} read; each row below is one variant. Edits apply at once, and pieces follow their row number.</p>
          <div className="modal-actions"><button className="button primary" onClick={() => setDataOpen(false)}><Check size={15} /> Done</button></div></>}
        {dataView === 'csv' && <>
          <textarea className="csv-editor" aria-label="CSV data" value={csv} onChange={event => setCsv(event.target.value)} spellCheck={false} />
          <p className="help-text">Include a header row. Quoted cells, commas and multiline text are supported. Updating data refreshes existing pieces by row index.</p>
          <div className="modal-actions"><button className="button" onClick={() => setDataOpen(false)}>Cancel</button><button className="button primary" onClick={saveCsv}><Database size={15} /> Apply data & refresh instances</button></div>
        </>}
        {dataView === 'link' && <><SheetLinkPanel component={component} apply={patchData} />
          <div className="modal-actions"><button className="button primary" onClick={() => setDataOpen(false)}><Check size={15} /> Done</button></div></>}
      </div></Modal>}
    {deleteOpen && <Modal title="Remove this component?" subtitle={`This deletes ${component.name} and every spawned instance, including pieces in hands. Export it first if you want to keep a copy.`} onClose={() => setDeleteOpen(false)}>
      <div className="data-dialog"><div className="modal-actions"><button className="button" onClick={() => setDeleteOpen(false)}>Keep component</button><button className="button danger" onClick={onDelete}><Trash2 size={15} /> Delete component & instances</button></div></div>
    </Modal>}
  </div>;
}
