/**
 * Where a piece is on the table. A piece's X/Y place its component's pivot, and the piece turns and scales about that
 * point, like a sprite's pivot in game engines. The pivot is a point in the component's box, as fractions of its width
 * and height (0,0 the top-left corner, 0.5,0.5 the centre, 1,1 the bottom-right corner); a component without one has
 * the centre, which is where pieces were always placed from. So grid points take a piece's pivot: a meeple with a
 * pivot at its feet stands on the point, a hex tile with the centre pivot sits over it.
 */
export type Point = { x: number; y: number };
type Pivoted = { width: number; height: number; pivotX?: number; pivotY?: number };
type Placed = { x: number; y: number; rotation: number; scale?: number };

/** A component's pivot, as fractions of its size: the centre unless it sets one. */
export const componentPivot = (component: Pick<Pivoted, 'pivotX' | 'pivotY'>): Point => ({ x: component.pivotX ?? .5, y: component.pivotY ?? .5 });

const turnOf = (rotation: number) => {
  const angle = rotation * Math.PI / 180;
  return { cos: Math.cos(angle), sin: Math.sin(angle) };
};

/** A point of a component (from its top-left corner, before turning) on the table, for a piece placed at `piece`. */
export function pieceToTable(piece: Placed, component: Pivoted, x: number, y: number): Point {
  const pivot = componentPivot(component), { cos, sin } = turnOf(piece.rotation), scale = piece.scale ?? 1;
  const dx = (x - pivot.x * component.width) * scale, dy = (y - pivot.y * component.height) * scale;
  return { x: piece.x + dx * cos - dy * sin, y: piece.y + dx * sin + dy * cos };
}

/** A table point in a component's own coordinates (from its top-left corner), for a piece placed at `piece`. */
export function tableToPiece(piece: Placed, component: Pivoted, x: number, y: number): Point {
  const pivot = componentPivot(component), { cos, sin } = turnOf(piece.rotation), scale = piece.scale ?? 1;
  const dx = x - piece.x, dy = y - piece.y;
  return { x: pivot.x * component.width + (dx * cos + dy * sin) / scale, y: pivot.y * component.height + (-dx * sin + dy * cos) / scale };
}

/** A box in a component's own coordinates: what its face draws (see src/componentExtent.ts), which may reach past its size. */
type Drawn = { left: number; top: number; right: number; bottom: number };

/**
 * The four corners of a piece on the table (top-left, top-right, bottom-right, bottom-left of its component), or of
 * `drawn`, a box in the component's coordinates such as what its face draws.
 */
export const pieceCorners = (piece: Placed, component: Pivoted, drawn: Drawn = { left: 0, top: 0, right: component.width, bottom: component.height }): Point[] =>
  [[drawn.left, drawn.top], [drawn.right, drawn.top], [drawn.right, drawn.bottom], [drawn.left, drawn.bottom]].map(([x, y]) => pieceToTable(piece, component, x, y));

/** The upright box a piece covers on the table (or `drawn` does, a box in the component's coordinates). */
export function pieceBounds(piece: Placed, component: Pivoted, drawn?: Drawn) {
  const corners = pieceCorners(piece, component, drawn), xs = corners.map(corner => corner.x), ys = corners.map(corner => corner.y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/**
 * The CSS that draws a piece whose element sits at its X/Y (`left`/`top`) with the component's size: the pivot moves to
 * that point, and the piece turns and scales about it.
 */
export function pieceTransform(component: Pick<Pivoted, 'pivotX' | 'pivotY'>, rotation: number, scale: number) {
  const pivot = componentPivot(component);
  return { transform: `translate(${-pivot.x * 100}%, ${-pivot.y * 100}%) rotate(${rotation}deg) scale(${scale})`, transformOrigin: `${pivot.x * 100}% ${pivot.y * 100}%` };
}

/**
 * The X/Y that keep a piece where it is when its component's pivot moves from `before` to `after` (the component's
 * size is the same), as changing a layer's pivot keeps the layer in place.
 */
export function repivotedPiece(piece: Placed, before: Pivoted, after: Pick<Pivoted, 'pivotX' | 'pivotY'>): Point {
  const pivot = componentPivot(after), at = pieceToTable(piece, before, pivot.x * before.width, pivot.y * before.height);
  return { x: Math.round(at.x * 100) / 100, y: Math.round(at.y * 100) / 100 };
}
