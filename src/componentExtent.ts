/**
 * What a component's face draws, and how far past its box (its logical size, which layout, grids, snap points and the
 * pieces' X/Y keep using). A component that clips its content (Behavior → Clip content to bounds; on when absent, as
 * every component did before the setting) draws nothing outside its box. One that doesn't draws its layers whole:
 * strokes by their width and alignment, layers placed or turned past the edges, nested components that don't clip
 * theirs. Its extent is then the box grown to cover all of that, and the table draws, rings, hit-tests and frames its
 * pieces by it (see TablePiece in src/Playground.tsx).
 *
 * The extent is the component's own, not a piece's: layers whose Visible is bound count as shown, and bound sizes and
 * strokes count at their own values. Layers in a row or column frame are taken to sit inside it (only the layout knows
 * where), so what they draw past their own boxes grows the frame's box.
 */
import type { Component, DesignNode } from './domain';
import { pivotOf } from './layerGeometry';
import { sizingOf } from './layoutRules';
import { compoundGeometry, pathBounds } from './vectorGeometry';

/** A box in a component's own coordinates (from its top-left corner): left/top may be negative, right/bottom past its size. */
export type Extent = { left: number; top: number; right: number; bottom: number };
export type StrokeAlign = NonNullable<DesignNode['strokeAlign']>;
type Stroked = Pick<DesignNode, 'type' | 'shapeKind' | 'pathClosed' | 'stroke' | 'strokeWidth' | 'strokeAlign'>;

/** Whether a component's faces clip what their layers draw to its box: they do unless it says otherwise. */
export const clipsContent = (component: Pick<Component, 'clipContent'>) => component.clipContent !== false;

/** Whether a layer is an open pen path, which has no inside or outside and always draws its line. */
export const isOpenPath = (node: Pick<DesignNode, 'type' | 'shapeKind' | 'pathClosed'>) => node.type === 'shape' && node.shapeKind === 'path' && !node.pathClosed;

/** Where a layer's stroke sits on its outline: its own alignment, centred when it has none, and always centred on an open path. */
export const strokeAlignOf = (node: Stroked): StrokeAlign => isOpenPath(node) ? 'center' : node.strokeAlign ?? 'center';

/**
 * How far a vector layer's stroke reaches past its outline: half its width centred, all of it outside, none inside.
 * An open path always draws its line, at least 1 px wide (in its fill when its stroke is transparent).
 */
export function strokeReach(node: Stroked): number {
  if (node.type !== 'shape' && node.type !== 'compound') return 0;
  if (isOpenPath(node)) return Math.max(1, node.strokeWidth) / 2;
  if (node.stroke === 'transparent' || !(node.strokeWidth > 0)) return 0;
  const align = strokeAlignOf(node);
  return align === 'inside' ? 0 : align === 'outside' ? node.strokeWidth : node.strokeWidth / 2;
}

export const boxOf = (component: Pick<Component, 'width' | 'height'>): Extent => ({ left: 0, top: 0, right: component.width, bottom: component.height });
const union = (a: Extent | undefined, b: Extent | undefined): Extent | undefined => !a ? b : !b ? a
  : { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) };
const grown = (box: Extent, by: number): Extent => by ? { left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by } : box;

/** How far an extent reaches past the component's box on its furthest side (0 when it stays inside). */
export function extentOverflow(extent: Extent, component: Pick<Component, 'width' | 'height'>): number {
  return Math.max(0, -extent.left, -extent.top, extent.right - component.width, extent.bottom - component.height);
}

const shown = (node: DesignNode) => node.visible !== false || !!node.bindings?.visible;

type Context = { nodes: DesignNode[]; catalog: Map<string, Component>; byName: Map<string, Component>; path: string[] };

/** What a layer itself draws, in its own box's coordinates (0..width, 0..height before it turns); undefined when nothing. */
function layerExtent(node: DesignNode, width: number, height: number, context: Context): Extent | undefined {
  const box: Extent = { left: 0, top: 0, right: width, bottom: height };
  if (node.type === 'pivot') return undefined;
  if (node.type === 'shape') {
    if (node.shapeKind !== 'path') return grown(box, strokeReach(node));
    if (!node.points.length) return undefined;
    // pathBounds pads a closed path's bounds by half its stroke; the reach replaces that by the stroke's alignment.
    const bounds = isOpenPath(node) ? pathBounds(node) : pathBounds({ ...node, stroke: 'transparent' });
    return grown({ left: bounds.minX, top: bounds.minY, right: bounds.maxX, bottom: bounds.maxY }, isOpenPath(node) ? 0 : strokeReach(node));
  }
  if (node.type === 'compound') {
    const children = context.nodes.filter(child => child.parent === node.id && child.visible !== false);
    const geometry = compoundGeometry(children, node.compoundOperation, context.nodes.filter(item => item.visible !== false));
    let drawn: Extent | undefined;
    for (const polygon of geometry) for (const ring of polygon) for (const [x, y] of ring) drawn = union(drawn, { left: x, top: y, right: x, bottom: y });
    return drawn && grown(drawn, strokeReach(node));
  }
  if (node.type === 'component') return union(box, nestedExtent(node, width, height, context));
  // Frames draw their background; text and image layers keep to their boxes.
  return box;
}

/**
 * What a layer draws with the layers inside it, which every layer but a live compound (whose children are its sources)
 * draws over itself and never clips.
 */
function ownExtent(node: DesignNode, width: number, height: number, context: Context): Extent | undefined {
  let drawn = layerExtent(node, width, height, context);
  if (node.type === 'compound') return drawn;
  for (const child of context.nodes) {
    if (child.parent !== node.id || !shown(child)) continue;
    drawn = union(drawn, childExtent(child, node, width, height, context));
  }
  return drawn;
}

/** What a nested component layer shows past its box: the linked component's own extent, fitted as the layer fits it. */
function nestedExtent(node: DesignNode, width: number, height: number, context: Context): Extent | undefined {
  if (!node.componentId) return undefined;
  const linked = context.catalog.get(node.componentId) ?? context.byName.get(node.componentId.trim().toLowerCase());
  // Cover crops what it scales up; a linked component that clips keeps to its box, which the layer stretches over its own.
  if (!linked || node.nestedFit === 'cover' || clipsContent(linked) || context.path.includes(linked.id) || context.path.length >= 32) return undefined;
  const inner = faceExtent(linked, false, { ...context, path: [...context.path, linked.id] });
  let scaleX = width / linked.width, scaleY = height / linked.height, left = 0, top = 0;
  if (node.nestedFit === 'contain') {
    scaleX = scaleY = Math.min(scaleX, scaleY);
    left = (width - linked.width * scaleX) / 2; top = (height - linked.height * scaleY) / 2;
  }
  return { left: left + inner.left * scaleX, top: top + inner.top * scaleY, right: left + inner.right * scaleX, bottom: top + inner.bottom * scaleY };
}

/**
 * What a layer draws, in its parent's coordinates (the face's for a root layer). X/Y place its pivot and it turns about
 * it (see src/layerGeometry.ts); a Fill axis is inset by its margins instead. Stacked in a row or column, it's taken to
 * sit inside its parent, which grows by what the layer draws past its own box.
 */
function childExtent(node: DesignNode, parent: DesignNode | undefined, parentWidth: number, parentHeight: number, context: Context): Extent | undefined {
  const fillX = sizingOf(node, 'x') === 'fill', fillY = sizingOf(node, 'y') === 'fill';
  if (parent && parent.layout !== 'absolute' && node.type !== 'pivot') {
    const drawn = ownExtent(node, node.width, node.height, context);
    if (!drawn) return undefined;
    return { left: Math.min(0, drawn.left), top: Math.min(0, drawn.top),
      right: parentWidth + Math.max(0, drawn.right - node.width), bottom: parentHeight + Math.max(0, drawn.bottom - node.height) };
  }
  const width = fillX ? Math.max(0, parentWidth - (node.marginLeft ?? 0) - (node.marginRight ?? 0)) : node.width;
  const height = fillY ? Math.max(0, parentHeight - (node.marginTop ?? 0) - (node.marginBottom ?? 0)) : node.height;
  const drawn = ownExtent(node, width, height, context);
  if (!drawn) return undefined;
  const pivot = pivotOf(node);
  const anchorX = fillX ? (node.marginLeft ?? 0) + pivot.x * width : node.x, anchorY = fillY ? (node.marginTop ?? 0) + pivot.y * height : node.y;
  const angle = node.rotation * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  let placed: Extent | undefined;
  for (const [x, y] of [[drawn.left, drawn.top], [drawn.right, drawn.top], [drawn.left, drawn.bottom], [drawn.right, drawn.bottom]]) {
    const dx = x - pivot.x * width, dy = y - pivot.y * height;
    const at = { x: anchorX + dx * cos - dy * sin, y: anchorY + dx * sin + dy * cos };
    placed = union(placed, { left: at.x, top: at.y, right: at.x, bottom: at.y });
  }
  return placed;
}

function faceExtent(component: Component, back: boolean, context: Omit<Context, 'nodes'>): Extent {
  const box = boxOf(component);
  if (clipsContent(component)) return box;
  const nodes = back && component.flippable ? component.back : component.front;
  const inner = { ...context, nodes };
  let drawn = box;
  for (const node of nodes) {
    if (node.parent || !shown(node)) continue;
    drawn = union(drawn, childExtent(node, undefined, component.width, component.height, inner))!;
  }
  return drawn;
}

const extents = new WeakMap<Component, { components: readonly Component[]; front?: Extent; back?: Extent }>();
/**
 * The box a component's face draws in, in its own coordinates: its box when it clips its content, otherwise its box
 * grown to cover everything its layers draw (the back when `back` and it can be flipped). Worked out once per component
 * and catalog (components are never changed in place).
 */
export function componentExtent(component: Component, components: readonly Component[] = [component], back = false): Extent {
  if (clipsContent(component)) return boxOf(component);
  let known = extents.get(component);
  if (!known || known.components !== components) extents.set(component, known = { components });
  const side = back && component.flippable ? 'back' : 'front';
  const cached = known[side];
  if (cached) return cached;
  const catalog = new Map(components.map(item => [item.id, item]));
  const byName = new Map(components.map(item => [item.name.trim().toLowerCase(), item]));
  return known[side] = faceExtent(component, back, { catalog, byName, path: [component.id] });
}
