import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { watchLongPress, type Point } from './touchGestures';

/**
 * Reordering a list by finger, as phone and tablet lists do it (Android's and iOS's own): a long press picks a row up,
 * the finger then carries it, the list scrolls by itself while the finger holds near its top or bottom edge, and lifting
 * drops the row where the drop indicator shows. A swipe that moves before the long press scrolls the list as usual. A
 * mouse keeps the browser's own drag and drop, which lists already use.
 */

/** Where a dragged row lands on another: above it, below it, or (in a row that holds others) inside it. */
export type DropMode = 'inside' | 'before' | 'after';
export type DropTarget = { id: string; mode: DropMode };

/**
 * Where a row dropped at `y` lands on another (0 at that row's top, 1 at its bottom): in its middle when it holds other
 * rows (a frame or group), otherwise above or below it by which half.
 */
export const dropModeAt = (y: number, nests: boolean): DropMode => nests && y > .28 && y < .72 ? 'inside' : y < .5 ? 'before' : 'after';

/** How near (CSS pixels) the top or bottom edge of a list a carried row has to be for the list to scroll. */
export const EDGE_SCROLL_ZONE = 40;
/** How far (CSS pixels a frame) a list scrolls at most while a row is carried at its edge. */
export const EDGE_SCROLL_SPEED = 14;

/** How far a list between `top` and `bottom` scrolls this frame with a row carried at `y`: up near the top, faster nearer. */
export function edgeScroll(y: number, top: number, bottom: number) {
  const zone = Math.min(EDGE_SCROLL_ZONE, (bottom - top) / 4);
  if (zone <= 0) return 0;
  const depth = y < top + zone ? (y - top - zone) / zone : y > bottom - zone ? (y - bottom + zone) / zone : 0;
  return Math.sign(depth) * Math.ceil(EDGE_SCROLL_SPEED * Math.min(1, Math.abs(depth)));
}

/** The row a finger carries, drawn just above the finger so the finger doesn't hide it. */
export type ReorderGhost = { label: string; x: number; y: number };

/** Draws the carried row's label above the finger, over everything else on the page: give it the hook's result. */
export const CarriedRow = ({ reorder }: { reorder: { ghost: ReorderGhost | undefined; ghostRef: RefObject<HTMLDivElement | null> } }) => reorder.ghost
  ? createPortal(<div ref={reorder.ghostRef} className="touch-reorder-ghost" aria-hidden="true"
    style={{ left: reorder.ghost.x, top: reorder.ghost.y }}>{reorder.ghost.label}</div>, document.body)
  : null;

type Options = {
  /** Where a row dropped at this point of the screen would land, or nothing where it can't. */
  targetAt: (point: Point) => DropTarget | undefined;
  /** A long press picked this row up. */
  onLift: (id: string) => void;
  /** The finger moved over a place a row can land, or off it. */
  onOver: (target: DropTarget | undefined) => void;
  /** The finger lifted over a place a row can land. */
  onDrop: (target: DropTarget) => void;
  /** The carry ended, dropped or not. */
  onEnd: () => void;
};

/**
 * Lets a finger reorder the rows of `list` (its scroll container). Rows call `press` from their pointerdown (it ignores a
 * mouse), and `wasTouch` tells their dragstart to leave a finger's press to this rather than start the browser's own
 * drag and drop. `ghost` is the carried row's label and where the finger picked it up, while it's carried; its element
 * (`ghostRef`, see CarriedRow) then follows the finger without the list's owner drawing again on every move, and
 * `onOver` only hears of a change of place.
 */
export function useTouchReorder(list: RefObject<HTMLElement | null>, options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const [ghost, setGhost] = useState<ReorderGhost>();
  const ghostRef = useRef<HTMLDivElement>(null);
  const carrying = useRef(false);
  const lastPointer = useRef('mouse');
  const finish = useRef<() => void>(undefined);
  useEffect(() => () => finish.current?.(), []);
  // A finger carrying a row moves the row, not the list (the list scrolls by itself at its edges instead). Browsers only
  // let a page stop a touch from scrolling if the page was listening (not passively) when the touch began, so this listens
  // all along and only acts while a row is carried.
  useEffect(() => {
    const element = list.current;
    if (!element) return;
    const hold = (event: TouchEvent) => { if (carrying.current && event.cancelable) event.preventDefault(); };
    element.addEventListener('touchmove', hold, { passive: false });
    return () => element.removeEventListener('touchmove', hold);
  }, [list]);

  const carry = (pointerId: number, id: string, label: string, at: Point) => {
    carrying.current = true;
    let finger = at, target: DropTarget | undefined, frame = 0;
    const hold = (event: TouchEvent) => { if (event.cancelable) event.preventDefault(); };
    const look = () => {
      const next = latest.current.targetAt(finger);
      if (next?.id !== target?.id || next?.mode !== target?.mode) latest.current.onOver(next);
      target = next;
      const element = ghostRef.current;
      if (element) { element.style.left = `${finger.x}px`; element.style.top = `${finger.y}px`; }
    };
    const scroll = () => {
      const element = list.current;
      if (element) {
        const box = element.getBoundingClientRect(), before = element.scrollTop;
        element.scrollTop += edgeScroll(finger.y, box.top, box.bottom);
        if (element.scrollTop !== before) look();
      }
      frame = requestAnimationFrame(scroll);
    };
    const move = (event: PointerEvent) => { if (event.pointerId === pointerId) { finger = { x: event.clientX, y: event.clientY }; look(); } };
    const up = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const dropped = target;
      if (dropped) latest.current.onDrop(dropped);
      stop();
    };
    const cancel = (event: PointerEvent) => { if (event.pointerId === pointerId) stop(); };
    const stop = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('touchmove', hold, true);
      carrying.current = false; finish.current = undefined;
      setGhost(undefined);
      latest.current.onEnd();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('touchmove', hold, { capture: true, passive: false });
    finish.current = stop;
    latest.current.onLift(id);
    setGhost({ label, ...at });
    look();
    frame = requestAnimationFrame(scroll);
  };

  return {
    ghost, ghostRef,
    /** Call from a row's pointerdown: a finger or pen resting on it picks it up. */
    press(event: ReactPointerEvent<HTMLElement>, id: string, label: string) {
      lastPointer.current = event.pointerType;
      if (event.pointerType === 'mouse' || !event.isPrimary || carrying.current) return;
      const pointerId = event.pointerId;
      watchLongPress(event, at => carry(pointerId, id, label, at));
    },
    /** Whether the last press was a finger or pen (its dragstart is then cancelled: this carries the row instead). */
    wasTouch: () => lastPointer.current !== 'mouse',
  };
}
