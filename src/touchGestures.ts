/**
 * Touch input as phones and tablets expect it, shared by the table (src/Playground.tsx) and the component designer:
 * how far a finger may wander before a press becomes a drag, how long a press lasts before it becomes a long press,
 * what counts as a double tap, and how a two-finger pinch moves the camera. The numbers follow the platforms' own:
 * Android's touch slop is 8 dp and its long-press timeout 400–500 ms, iOS's tap tolerance about 10 pt, its long
 * press 500 ms and its double tap 300 ms. Two fingers turn the table as map apps turn a map, once they've turned past a
 * small threshold, and it settles on the nearest quarter turn when they lift, as the camera's turn buttons step.
 */

export type Point = { x: number; y: number };

/** How far (viewport pixels) a mouse press may move and still be a click. */
export const MOUSE_SLOP = 3;
/** How far a finger or pen may move and still be a tap: fingers wobble, and pens skid as they lift. */
export const TOUCH_SLOP = 8;
/** How long a finger rests before a press becomes a long press (the context menu, or a box selection). */
export const LONG_PRESS_MS = 500;
/** The most time between the taps of a double tap, and the most distance between them. */
export const DOUBLE_TAP_MS = 300;
export const DOUBLE_TAP_DISTANCE = 30;

/** How far a press with this pointer may move before it's a drag. */
export const slopFor = (pointerType: string) => pointerType === 'mouse' ? MOUSE_SLOP : TOUCH_SLOP;

/** Whether a press moved past its slop. */
export const movedPast = (from: Point, to: Point, pointerType: string) => Math.hypot(to.x - from.x, to.y - from.y) > slopFor(pointerType);

/** Where two fingers began a pinch (in the view's own CSS pixels), and the camera then: its turn in degrees, if it turns. */
export type PinchStart = { a: Point; b: Point; zoom: number; pan: Point; angle?: number };

/** How far (degrees) two fingers turn before the camera turns with them, so a pinch alone never tilts the table. */
export const TWIST_THRESHOLD = 15;

const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const angleOf = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
/** An angle in degrees, between -180 and 180. */
const wrap = (degrees: number) => ((degrees + 180) % 360 + 360) % 360 - 180;
/** A vector turned clockwise on the screen (y points down), as CSS's rotate() turns. */
const turn = (p: Point, degrees: number) => {
  const r = degrees * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
};

/**
 * The camera a two-finger pinch makes: it zooms by how much farther apart (or closer) the fingers are than when they
 * landed, and turns (when the start has an angle) as far as they turned past TWIST_THRESHOLD, both about the point
 * between them; that point of the table follows the fingers as they move together, so the table stays under them as a
 * sheet of paper would. `pan` is the screen position of the table's origin, as the table and the designer keep it, and
 * the table is drawn turned by `angle` (CSS rotate, about its origin) and then scaled by `zoom`.
 */
export function pinchView(start: PinchStart, a: Point, b: Point, minZoom: number, maxZoom: number) {
  const before = Math.max(1, Math.hypot(start.b.x - start.a.x, start.b.y - start.a.y));
  const now = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
  const zoom = Math.max(minZoom, Math.min(maxZoom, start.zoom * now / before));
  const twist = start.angle === undefined ? 0 : wrap(angleOf(a, b) - angleOf(start.a, start.b));
  const turned = Math.abs(twist) > TWIST_THRESHOLD ? twist - Math.sign(twist) * TWIST_THRESHOLD : 0;
  const from = midpoint(start.a, start.b), to = midpoint(a, b), ratio = zoom / start.zoom;
  const offset = turn({ x: from.x - start.pan.x, y: from.y - start.pan.y }, turned);
  return { zoom, angle: (start.angle ?? 0) + turned, pan: { x: to.x - offset.x * ratio, y: to.y - offset.y * ratio }, centre: to };
}

/** The nearest quarter turn to an angle (degrees): where the table settles once the fingers that turned it lift. */
export const nearestQuarterTurn = (angle: number) => Math.round(angle / 90) * 90 || 0;

/** Where the table's origin goes when the camera turns from `view.angle` to `angle` about a point of the screen, which stays put. */
export function turnAbout(view: { pan: Point; angle: number }, about: Point, angle: number): Point {
  const offset = turn({ x: about.x - view.pan.x, y: about.y - view.pan.y }, angle - view.angle);
  return { x: about.x - offset.x, y: about.y - offset.y };
}

/** How far (CSS pixels) a finger drags after a double tap, held down, to double the zoom (dragged down) or halve it (up). */
export const DRAG_ZOOM_DOUBLING = 150;
/** How much a double tap on the empty table zooms in, as map apps zoom in a level. */
export const DOUBLE_TAP_ZOOM = 2;

/**
 * The zoom a finger gives that tapped twice and held the second tap: dragged down it zooms in, up it zooms out, as map
 * apps do one-handed, doubling (or halving) every DRAG_ZOOM_DOUBLING pixels; sideways counts for nothing.
 */
export const dragZoom = (zoom: number, dy: number, minZoom: number, maxZoom: number) =>
  Math.max(minZoom, Math.min(maxZoom, zoom * 2 ** (dy / DRAG_ZOOM_DOUBLING)));

/** Where the table's origin goes as the camera zooms from `view.zoom` to `zoom` about a point of the view, which stays put. */
export const zoomAbout = (view: { zoom: number; pan: Point }, about: Point, zoom: number): Point =>
  ({ x: about.x - (about.x - view.pan.x) * zoom / view.zoom, y: about.y - (about.y - view.pan.y) * zoom / view.zoom });

/** A tap: what it landed on, when, and where (viewport pixels). */
export type Tap = { id: string; time: number; x: number; y: number };

/** Whether this tap and the one before it make a double tap: the same thing, quickly, and in about the same place. */
export const isDoubleTap = (previous: Tap | undefined, next: Tap) => !!previous && previous.id === next.id
  && next.time - previous.time >= 0 && next.time - previous.time <= DOUBLE_TAP_MS
  && Math.hypot(next.x - previous.x, next.y - previous.y) <= DOUBLE_TAP_DISTANCE;

/** A short buzz where the device has one (Android; iOS's Safari has no vibration), as a long press takes effect. */
export function haptic() {
  try { navigator.vibrate?.(12); } catch { /* Not allowed (no user activation yet): no buzz. */ }
}

type PressEvent = { pointerId: number; pointerType: string; clientX: number; clientY: number };

/**
 * Calls `fire` with where the press began when a finger or pen stays down, within its slop, for LONG_PRESS_MS. A mouse
 * has its right button, so its presses never fire. Lifting, moving past the slop or cancelling stops it, and so does the
 * returned function (a second finger landing, say). Once it fired, the click the lifting finger may still make is
 * swallowed, so a menu or selection the long press opened isn't hit by the same press.
 */
export function watchLongPress(event: PressEvent, fire: (at: Point) => void, delay = LONG_PRESS_MS): () => void {
  if (event.pointerType === 'mouse' || typeof window === 'undefined') return () => undefined;
  const { pointerId, pointerType } = event, start = { x: event.clientX, y: event.clientY };
  const listen = (on: boolean) => {
    for (const [type, handler] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]] as const) {
      if (on) window.addEventListener(type, handler, true); else window.removeEventListener(type, handler, true);
    }
  };
  const stop = () => { window.clearTimeout(timer); listen(false); };
  const move = (e: PointerEvent) => { if (e.pointerId === pointerId && movedPast(start, { x: e.clientX, y: e.clientY }, pointerType)) stop(); };
  const end = (e: PointerEvent) => { if (e.pointerId === pointerId) stop(); };
  const timer = window.setTimeout(() => {
    stop();
    swallowClickAfter(pointerId);
    haptic();
    fire(start);
  }, delay);
  listen(true);
  return stop;
}

/** Swallows the click (if any) that lifting this pointer makes. */
function swallowClickAfter(pointerId: number) {
  const swallow = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
  const lifted = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    window.removeEventListener('pointerup', lifted, true); window.removeEventListener('pointercancel', lifted, true);
    window.addEventListener('click', swallow, { capture: true, once: true });
    // A browser that makes no click after a long press leaves the next real click alone.
    window.setTimeout(() => window.removeEventListener('click', swallow, true), 350);
  };
  window.addEventListener('pointerup', lifted, true); window.addEventListener('pointercancel', lifted, true);
}
