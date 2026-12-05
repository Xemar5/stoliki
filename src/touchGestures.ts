/**
 * Touch input as phones and tablets expect it, shared by the table (src/Playground.tsx) and the component designer:
 * how far a finger may wander before a press becomes a drag, how long a press lasts before it becomes a long press,
 * what counts as a double tap, and how a two-finger pinch moves the camera. The numbers follow the platforms' own:
 * Android's touch slop is 8 dp and its long-press timeout 400–500 ms, iOS's tap tolerance about 10 pt, its long
 * press 500 ms and its double tap 300 ms.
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

/** Where two fingers began a pinch (in the view's own CSS pixels), and the camera then. */
export type PinchStart = { a: Point; b: Point; zoom: number; pan: Point };

const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * The camera a two-finger pinch makes: it zooms by how much farther apart (or closer) the fingers are than when they
 * landed, about the point between them, and that point of the table follows the fingers as they move together, so the
 * table stays under them as a sheet of paper would. A camera turn changes nothing here: the point between the fingers
 * is held in screen space. `pan` is the screen position of the table's origin, as the table and the designer keep it.
 */
export function pinchView(start: PinchStart, a: Point, b: Point, minZoom: number, maxZoom: number) {
  const before = Math.max(1, Math.hypot(start.b.x - start.a.x, start.b.y - start.a.y));
  const now = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
  const zoom = Math.max(minZoom, Math.min(maxZoom, start.zoom * now / before));
  const from = midpoint(start.a, start.b), to = midpoint(a, b), ratio = zoom / start.zoom;
  return { zoom, pan: { x: to.x - (from.x - start.pan.x) * ratio, y: to.y - (from.y - start.pan.y) * ratio } };
}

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
