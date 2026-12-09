/**
 * Pivot layers (`type: 'pivot'`): named points in a component's design that scripts read on the table
 * (`game.pivots`/`game.pivot`). They draw nothing on the table and take no space in a row or column: X/Y place the point
 * in its parent layer, even when that parent stacks its other children.
 *
 * Scripts run on the server, where nothing measures the page, so this works out layer boxes the way ComponentView's
 * CSS lays them out: absolute placement with the pivot shift and turn, and rows and columns as flexbox does (padding,
 * gap, margins, wrapping lines, cross-axis alignment and Fill sharing the free space), with nested components fitted
 * into their layers. A text layer that hugs its text has a size only the font knows; a pivot whose place depends on one
 * has no position (`x`/`y` are NaN) and `unknown` says why.
 */
import { applyBindings } from './bindings';
import type { Component, DesignNode, Instance, Project } from './domain';
import { memoryFieldsOf, pieceBindingData, pieceComponent } from './domain';
import { pivotOf } from './layerGeometry';
import { sizingOf } from './layoutRules';
import { pieceToTable } from './pieceGeometry';

export type LayerPivot = {
  name: string;
  x: number; y: number;
  /** The names of the layers it's in, outermost first (a nested component's layer, then the layers inside it). */
  path: string[];
  /** Why it has no position, when x and y are NaN. */
  unknown?: string;
};

type Point = { x: number; y: number };
type Map2 = (point: Point) => Point;
type Converters = Project['converters'];
type Context = { components: Map<string, Component>; converters: Converters; memory: Record<string, string>; depth: number };

const MAX_DEPTH = 32;
const HUGGED_TEXT = 'a layer before it in a row or column hugs its text, so its place depends on the font';

/** Whether a component (or a component it nests) has a pivot layer on a face, so other components are skipped quickly. */
function hasPivots(component: Component, components: Map<string, Component>, seen = new Set<string>()): boolean {
  if (seen.has(component.id)) return false;
  seen.add(component.id);
  return [...component.front, ...component.back].some(node => node.type === 'pivot' ||
    (node.type === 'component' && !!node.componentId && !!components.get(node.componentId) && hasPivots(components.get(node.componentId)!, components, seen)));
}

const pad = (node: DesignNode) => ({
  top: node.paddingTop ?? node.padding, right: node.paddingRight ?? node.padding,
  bottom: node.paddingBottom ?? node.padding, left: node.paddingLeft ?? node.padding,
});
const margins = (node: DesignNode) => ({ top: node.marginTop ?? 0, right: node.marginRight ?? 0, bottom: node.marginBottom ?? 0, left: node.marginLeft ?? 0 });

/** A face's layers with their bindings applied, as shown (hidden layers and their children left out). */
function shownChildren(nodes: DesignNode[], parent: string | null, data: Record<string, string>, converters: Converters) {
  return nodes.filter(node => node.parent === parent).map(node => applyBindings(node, data, converters)).filter(node => node.visible !== false);
}

/**
 * The size a layer has on its own (Fixed, or Hug of what it holds); NaN for hugged text, whose size needs the font.
 * `across` is its size on the other axis when known: a wrapping frame hugs the lines that size breaks it into.
 */
function ownSize(node: DesignNode, nodes: DesignNode[], data: Record<string, string>, ctx: Context, axis: 'x' | 'y', across?: number): number {
  const mode = sizingOf(node, axis);
  if (mode !== 'hug') return axis === 'x' ? node.width : node.height;
  if (node.type === 'text') return NaN;
  const p = pad(node), main = node.layout === 'row' ? 'x' : 'y', padding = axis === 'x' ? p.left + p.right : p.top + p.bottom;
  const items = shownChildren(nodes, node.id, data, ctx.converters).filter(child => child.type !== 'pivot');
  if (axis !== main && node.wrap && across !== undefined && Number.isFinite(across)) {
    const box: Box = { layout: node.layout, width: axis === 'x' ? 0 : across, height: axis === 'y' ? 0 : across, padding: p, gap: node.gap, wrap: true, align: node.align };
    const lines = flowLines(box, items, nodes, data, ctx);
    return lines.reduce((sum, line) => sum + line.cross, 0) + Math.max(0, lines.length - 1) * node.gap + padding;
  }
  // Otherwise it hugs them in one line (a wrapping frame's widest content is a single line).
  const outer = items.map(child => {
    const m = margins(child), fills = sizingOf(child, axis) === 'fill';
    // A Fill child adds no length of its own along the stacking axis (it shares what's left over) and is sized by the
    // frame across it.
    const size = fills ? 0 : ownSize(child, nodes, data, ctx, axis);
    return size + (axis === 'x' ? m.left + m.right : m.top + m.bottom);
  });
  const inner = axis === main
    ? outer.reduce((sum, size) => sum + size, 0) + Math.max(0, items.length - 1) * node.gap
    : outer.reduce((max, size) => Math.max(max, size), 0);
  return inner + padding;
}

type Box = { layout: DesignNode['layout']; width: number; height: number; padding: ReturnType<typeof pad>; gap: number; wrap: boolean; align: DesignNode['align'] };
type Item = { node: DesignNode; main: number; cross: number; before: number; after: number; crossBefore: number; crossAfter: number; grows: boolean };
type Line = { items: Item[]; cross: number };
type Placed = { node: DesignNode; left: number; top: number; width: number; height: number; flow: boolean };

/**
 * A row or column's children in lines, as flexbox breaks them: a wrapping box starts a new line when the next child
 * (with its margins) doesn't fit. Fill children share the space their line leaves; each child is then sized across (a
 * wrapping child hugs the lines its length makes), and a line is as thick as its thickest child.
 */
function flowLines(box: Box, children: DesignNode[], nodes: DesignNode[], data: Record<string, string>, ctx: Context): Line[] {
  const row = box.layout === 'row', p = box.padding, mainAxis = row ? 'x' : 'y', crossAxis = row ? 'y' : 'x';
  const innerMain = row ? box.width - p.left - p.right : box.height - p.top - p.bottom;
  const innerCross = row ? box.height - p.top - p.bottom : box.width - p.left - p.right;
  const lines: Item[][] = [];
  for (const node of children) {
    const m = margins(node), grows = sizingOf(node, mainAxis) === 'fill';
    const [before, after] = row ? [m.left, m.right] : [m.top, m.bottom];
    const [crossBefore, crossAfter] = row ? [m.top, m.bottom] : [m.left, m.right];
    // A child's length can depend on its thickness when that's known first (a wrapping row in a column hugs its lines).
    const crossMode = sizingOf(node, crossAxis);
    const thickness = crossMode === 'fill' ? innerCross - crossBefore - crossAfter : crossMode === 'fixed' ? (row ? node.height : node.width) : undefined;
    const item: Item = { node, main: grows ? 0 : ownSize(node, nodes, data, ctx, mainAxis, thickness), cross: 0, before, after, crossBefore, crossAfter, grows };
    const line = lines[lines.length - 1];
    const used = line ? line.reduce((sum, other) => sum + other.before + other.main + other.after, 0) + line.length * box.gap : 0;
    if (!line || (box.wrap && used + item.before + item.main + item.after > innerMain + 0.01)) lines.push([item]);
    else line.push(item);
  }
  return lines.map(items => {
    const fixed = items.reduce((sum, item) => sum + item.before + item.main + item.after, 0) + (items.length - 1) * box.gap;
    const growing = items.filter(item => item.grows).length, share = growing ? Math.max(0, innerMain - fixed) / growing : 0;
    for (const item of items) {
      if (item.grows) item.main = share;
      item.cross = sizingOf(item.node, crossAxis) === 'fill' ? innerCross - item.crossBefore - item.crossAfter
        : ownSize(item.node, nodes, data, ctx, crossAxis, item.main);
    }
    return { items, cross: items.reduce((max, item) => Math.max(max, item.crossBefore + item.cross + item.crossAfter), 0) };
  });
}

/** Where a parent's shown children go, in the parent's box (its top-left corner at 0, 0). */
function placeChildren(parent: Box | undefined, width: number, height: number, children: DesignNode[], nodes: DesignNode[], data: Record<string, string>, ctx: Context): Placed[] {
  const absolute = (node: DesignNode): Placed => {
    const m = margins(node), fillX = sizingOf(node, 'x') === 'fill', fillY = sizingOf(node, 'y') === 'fill';
    let w = fillX ? width - m.left - m.right : NaN, h = fillY ? height - m.top - m.bottom : NaN;
    // A wrapping column's width hugs the lines its height makes; anything else's height may hug what its width makes.
    if (node.layout === 'column' && node.wrap) { if (!fillY) h = ownSize(node, nodes, data, ctx, 'y'); if (!fillX) w = ownSize(node, nodes, data, ctx, 'x', h); }
    else { if (!fillX) w = ownSize(node, nodes, data, ctx, 'x'); if (!fillY) h = ownSize(node, nodes, data, ctx, 'y', w); }
    return { node, left: fillX ? m.left : node.x, top: fillY ? m.top : node.y, width: w, height: h, flow: false };
  };
  if (!parent || parent.layout === 'absolute') return children.map(absolute);
  // Pivots take no space in a row or column: X/Y place them in the parent.
  const placed: Placed[] = children.filter(node => node.type === 'pivot').map(absolute);
  const row = parent.layout === 'row', p = parent.padding;
  const innerCross = row ? height - p.top - p.bottom : width - p.left - p.right;
  const lines = flowLines({ ...parent, width, height }, children.filter(node => node.type !== 'pivot'), nodes, data, ctx);
  // A single line is as thick as the parent's inside; wrapped lines are as thick as their thickest child, sharing any
  // space left over (align-content: normal stretches them).
  const crossSizes = lines.map(line => parent.wrap ? line.cross : innerCross);
  if (parent.wrap && lines.length) {
    const spare = innerCross - crossSizes.reduce((sum, size) => sum + size, 0) - (lines.length - 1) * parent.gap;
    if (spare > 0) crossSizes.forEach((_, index) => { crossSizes[index] += spare / lines.length; });
  }
  let crossAt = row ? p.top : p.left;
  lines.forEach((line, index) => {
    const lineCross = crossSizes[index];
    let mainAt = row ? p.left : p.top;
    for (const item of line.items) {
      const outerCross = item.crossBefore + item.cross + item.crossAfter;
      const offset = parent.align === 'center' ? (lineCross - outerCross) / 2 : parent.align === 'end' ? lineCross - outerCross : 0;
      const mainStart = mainAt + item.before, crossStart = crossAt + offset + item.crossBefore;
      placed.push(row
        ? { node: item.node, left: mainStart, top: crossStart, width: item.main, height: item.cross, flow: true }
        : { node: item.node, left: crossStart, top: mainStart, width: item.cross, height: item.main, flow: true });
      mainAt += item.before + item.main + item.after + parent.gap;
    }
    crossAt += lineCross + parent.gap;
  });
  return placed;
}

/**
 * How a placed layer's own points (from its box's top-left corner) map into its parent: X/Y place its pivot (so the box
 * shifts back by the pivot's share of its size on axes X/Y place), and it turns about the pivot.
 */
function layerMap(placed: Placed): Map2 {
  const { node, left, top, width, height, flow } = placed, pivot = pivotOf(node);
  const ox = pivot.x * width, oy = pivot.y * height;
  const shiftX = !flow && sizingOf(node, 'x') !== 'fill' ? -ox : 0, shiftY = !flow && sizingOf(node, 'y') !== 'fill' ? -oy : 0;
  const turn = (node.rotation || 0) * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  return ({ x, y }) => {
    const dx = x - ox, dy = y - oy;
    return { x: left + ox + shiftX + dx * cos - dy * sin, y: top + oy + shiftY + dx * sin + dy * cos };
  };
}

/** The pivots in one face of a component, in its own coordinates. */
function facePivots(component: Component, back: boolean, data: Record<string, string>, ctx: Context, path: string[]): LayerPivot[] {
  if (ctx.depth > MAX_DEPTH || !hasPivots(component, ctx.components)) return [];
  const nodes = back ? component.back : component.front, found: LayerPivot[] = [];
  const walk = (parent: DesignNode | undefined, width: number, height: number, map: Map2, trail: string[]) => {
    const children = shownChildren(nodes, parent?.id ?? null, data, ctx.converters);
    const placed = placeChildren(parent && { layout: parent.layout, width, height, padding: pad(parent), gap: parent.gap, wrap: parent.wrap, align: parent.align },
      width, height, children, nodes, data, ctx);
    for (const item of placed) {
      const { node } = item, toParent = layerMap(item), toFace = (point: Point) => map(toParent(point));
      if (node.type === 'pivot') {
        const pivot = pivotOf(node), at = toFace({ x: pivot.x * item.width, y: pivot.y * item.height });
        const known = Number.isFinite(at.x) && Number.isFinite(at.y);
        found.push({ name: node.name, x: at.x, y: at.y, path: trail, ...(known ? {} : { unknown: HUGGED_TEXT }) });
      }
      // Any layer can hold others (a live compound's are its sources, which draw nothing).
      if (node.type !== 'compound' && nodes.some(child => child.parent === node.id)) walk(node, item.width, item.height, toFace, [...trail, node.name]);
      if (node.type === 'component' && node.componentId) {
        const linked = ctx.components.get(node.componentId);
        if (!linked || !hasPivots(linked, ctx.components)) continue;
        let rowData: Record<string, string> | undefined;
        if (node.dataSource === 'inherit') rowData = data;
        else if (node.dataSource === 'row') rowData = linked.rows[node.dataRow];
        else { const value = data[node.dataField]; rowData = /^(0|[1-9]\d*)$/.test(value ?? '') ? linked.rows[Number(value)] : undefined; }
        if (!rowData) continue;
        const nestedData = node.dataSource === 'inherit' ? rowData : Object.keys(ctx.memory).length ? { ...ctx.memory, ...rowData } : rowData;
        // The nested design is fitted into the layer as its SVG viewBox is (stretched, or scaled to fit and centred).
        const sx = item.width / linked.width, sy = item.height / linked.height;
        const s = node.nestedFit === 'contain' ? Math.min(sx, sy) : Math.max(sx, sy);
        const fit: Map2 = node.nestedFit === 'stretch' || !node.nestedFit ? ({ x, y }) => ({ x: x * sx, y: y * sy })
          : ({ x, y }) => ({ x: (item.width - linked.width * s) / 2 + x * s, y: (item.height - linked.height * s) / 2 + y * s });
        const inner = facePivots(linked, false, nestedData, { ...ctx, depth: ctx.depth + 1 }, [...trail, node.name]);
        for (const pivot of inner) {
          const at = toFace(fit(pivot));
          found.push({ ...pivot, x: at.x, y: at.y, ...(Number.isFinite(at.x) && Number.isFinite(at.y) ? {} : { unknown: pivot.unknown ?? HUGGED_TEXT }) });
        }
      }
    }
  };
  walk(undefined, component.width, component.height, point => point, path);
  return found;
}

/** The pivot layers of a component's face for a data row, in the component's own coordinates (from its top-left). */
export function componentPivots(project: Pick<Project, 'components' | 'memory' | 'converters'>, component: Component, row = 0, back = false): LayerPivot[] {
  const memory = memoryFieldsOf(project.memory), rowData = component.rows[row] ?? {};
  const data = Object.keys(memory).length ? { ...memory, ...rowData } : rowData;
  return facePivots(component, back, data, { components: new Map(project.components.map(c => [c.id, c])), converters: project.converters, memory, depth: 0 }, []);
}

/** A table piece's pivot layers (of the face it shows), on the table: where its design puts them as it lies, turns and scales. */
export function piecePivots(project: Pick<Project, 'components' | 'memory' | 'converters'>, item: Instance): LayerPivot[] {
  const source = project.components.find(c => c.id === item.componentId);
  if (!source) return [];
  const component = pieceComponent(project, item, source), memory = memoryFieldsOf(project.memory);
  const data = pieceBindingData(memory, component, item);
  const back = !!item.flipped && component.back.length > 0;
  const local = facePivots(component, back, data, { components: new Map(project.components.map(c => [c.id, c])), converters: project.converters, memory, depth: 0 }, []);
  return local.map(pivot => {
    if (pivot.unknown) return pivot;
    const at = pieceToTable(item, component, pivot.x, pivot.y);
    return { ...pivot, x: Math.round(at.x * 100) / 100, y: Math.round(at.y * 100) / 100 };
  });
}
