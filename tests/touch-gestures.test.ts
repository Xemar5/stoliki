import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOUBLE_TAP_MS, DRAG_ZOOM_DOUBLING, LONG_PRESS_MS, TWIST_THRESHOLD, dragZoom, isDoubleTap, movedPast, nearestQuarterTurn, pinchView, slopFor, turnAbout, watchLongPress, zoomAbout } from '../src/touchGestures';

describe('touch slop', () => {
  it('lets a finger wander farther than a mouse before a press becomes a drag', () => {
    expect(slopFor('mouse')).toBeLessThan(slopFor('touch'));
    expect(slopFor('pen')).toBe(slopFor('touch'));
    expect(movedPast({ x: 0, y: 0 }, { x: 5, y: 0 }, 'mouse')).toBe(true);
    expect(movedPast({ x: 0, y: 0 }, { x: 5, y: 0 }, 'touch')).toBe(false);
    expect(movedPast({ x: 0, y: 0 }, { x: 6, y: 6 }, 'touch')).toBe(true);
  });
});

describe('pinchView', () => {
  const start = { a: { x: 100, y: 200 }, b: { x: 200, y: 200 }, zoom: 0.5, pan: { x: 40, y: 60 } };
  // The table point under a screen point, for a camera (pan is the screen position of the table's origin).
  const under = (view: { zoom: number; pan: { x: number; y: number } }, x: number, y: number) => ({ x: (x - view.pan.x) / view.zoom, y: (y - view.pan.y) / view.zoom });

  it('zooms by how far the fingers spread, about the point between them', () => {
    const view = pinchView(start, { x: 50, y: 200 }, { x: 250, y: 200 }, 0.1, 4);
    expect(view.zoom).toBeCloseTo(1);
    const before = under(start, 150, 200), after = under(view, 150, 200);
    expect(after.x).toBeCloseTo(before.x); expect(after.y).toBeCloseTo(before.y);
  });

  it('keeps the table under the fingers as they move together', () => {
    const view = pinchView(start, { x: 130, y: 240 }, { x: 230, y: 240 }, 0.1, 4);
    expect(view.zoom).toBeCloseTo(0.5);
    expect(view.pan).toEqual({ x: 70, y: 100 });
  });

  it('stops at the zoom limits and still holds the point between the fingers', () => {
    const view = pinchView(start, { x: 0, y: 200 }, { x: 1000, y: 200 }, 0.1, 2);
    expect(view.zoom).toBe(2);
    const before = under(start, 150, 200), after = under(view, 500, 200);
    expect(after.x).toBeCloseTo(before.x); expect(after.y).toBeCloseTo(before.y);
    expect(pinchView(start, { x: 149, y: 200 }, { x: 151, y: 200 }, 0.25, 2).zoom).toBe(0.25);
  });
});

describe('turning the table with two fingers', () => {
  // The table point under a screen point, for a camera drawn as translate(pan) rotate(angle) scale(zoom).
  const under = (view: { zoom: number; pan: { x: number; y: number }; angle: number }, x: number, y: number) => {
    const r = -view.angle * Math.PI / 180, dx = (x - view.pan.x) / view.zoom, dy = (y - view.pan.y) / view.zoom;
    return { x: dx * Math.cos(r) - dy * Math.sin(r), y: dx * Math.sin(r) + dy * Math.cos(r) };
  };
  const start = { a: { x: 100, y: 200 }, b: { x: 200, y: 200 }, zoom: 0.5, pan: { x: 40, y: 60 }, angle: 90 };

  it('leaves the camera unturned until the fingers turn past the threshold', () => {
    const small = TWIST_THRESHOLD - 3, r = small * Math.PI / 180;
    const view = pinchView(start, { x: 150 - 50 * Math.cos(r), y: 200 - 50 * Math.sin(r) }, { x: 150 + 50 * Math.cos(r), y: 200 + 50 * Math.sin(r) }, 0.1, 4);
    expect(view.angle).toBe(90);
    expect(view.pan.x).toBeCloseTo(40); expect(view.pan.y).toBeCloseTo(60);
  });

  it('then turns with them about the point between them, clockwise as they turn clockwise', () => {
    // The fingers turn a quarter turn clockwise on the screen (y points down) and spread to twice as far apart.
    const view = pinchView(start, { x: 150, y: 100 }, { x: 150, y: 300 }, 0.1, 4);
    expect(view.zoom).toBeCloseTo(1);
    expect(view.angle).toBeCloseTo(90 + 90 - TWIST_THRESHOLD);
    const before = under(start, 150, 200), after = under(view, 150, 200);
    expect(after.x).toBeCloseTo(before.x); expect(after.y).toBeCloseTo(before.y);
    // Without a starting angle (the designer), fingers never turn anything.
    expect(pinchView({ ...start, angle: undefined }, { x: 150, y: 100 }, { x: 150, y: 300 }, 0.1, 4).angle).toBe(0);
  });

  it('settles on the nearest quarter turn, keeping the point between the fingers in place', () => {
    expect([44, 46, -46, 134, 270.4, -0.4].map(nearestQuarterTurn)).toEqual([0, 90, -90, 90, 270, 0]);
    const view = { pan: { x: 40, y: 60 }, angle: 75, zoom: 2 }, about = { x: 300, y: 250 };
    const pan = turnAbout(view, about, 90);
    const before = under(view, about.x, about.y), after = under({ ...view, pan, angle: 90 }, about.x, about.y);
    expect(after.x).toBeCloseTo(before.x); expect(after.y).toBeCloseTo(before.y);
  });
});

describe('one-finger zoom (double tap, then drag)', () => {
  it('zooms in as the finger drags down and out as it drags up, doubling every so many pixels, within the limits', () => {
    expect(dragZoom(1, 0, .1, 4)).toBe(1);
    expect(dragZoom(1, DRAG_ZOOM_DOUBLING, .1, 4)).toBeCloseTo(2);
    expect(dragZoom(1, -DRAG_ZOOM_DOUBLING, .1, 4)).toBeCloseTo(.5);
    expect(dragZoom(.5, DRAG_ZOOM_DOUBLING / 2, .1, 4)).toBeCloseTo(.5 * Math.SQRT2);
    expect(dragZoom(1, DRAG_ZOOM_DOUBLING * 10, .1, 4)).toBe(4);
    expect(dragZoom(1, -DRAG_ZOOM_DOUBLING * 10, .1, 4)).toBe(.1);
  });

  it('keeps the point it zooms about where it was on the screen', () => {
    const view = { zoom: .5, pan: { x: 40, y: 60 } }, about = { x: 300, y: 250 };
    const pan = zoomAbout(view, about, 2);
    const under = (v: { zoom: number; pan: { x: number; y: number } }) => ({ x: (about.x - v.pan.x) / v.zoom, y: (about.y - v.pan.y) / v.zoom });
    expect(under({ zoom: 2, pan })).toEqual(under(view));
  });
});

describe('isDoubleTap', () => {
  const first = { id: 'card', time: 1000, x: 10, y: 10 };
  it('needs the same thing, tapped again quickly and close by', () => {
    expect(isDoubleTap(undefined, first)).toBe(false);
    expect(isDoubleTap(first, { ...first, time: 1000 + DOUBLE_TAP_MS - 1, x: 30 })).toBe(true);
    expect(isDoubleTap(first, { ...first, id: 'other', time: 1100 })).toBe(false);
    expect(isDoubleTap(first, { ...first, time: 1000 + DOUBLE_TAP_MS + 1 })).toBe(false);
    expect(isDoubleTap(first, { ...first, time: 1100, x: 60 })).toBe(false);
    expect(isDoubleTap(first, { ...first, time: 900 })).toBe(false);
  });
});

describe('watchLongPress', () => {
  let target: EventTarget;
  const pointer = (type: string, pointerId: number, clientX: number, clientY: number) =>
    Object.assign(new Event(type, { cancelable: true }), { pointerId, clientX, clientY, pointerType: 'touch' });
  const press = { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 100 };

  beforeEach(() => {
    vi.useFakeTimers();
    target = new EventTarget();
    vi.stubGlobal('window', Object.assign(target, { setTimeout, clearTimeout }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('fires where a finger rested, once it stayed within its slop long enough', () => {
    const fire = vi.fn();
    watchLongPress(press, fire);
    window.dispatchEvent(pointer('pointermove', 1, 104, 103));
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(fire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledWith({ x: 100, y: 100 });
  });

  it('never fires for a mouse, a finger that moved on or lifted, or when stopped', () => {
    const fire = vi.fn();
    watchLongPress({ ...press, pointerType: 'mouse' }, fire);
    watchLongPress(press, fire);
    window.dispatchEvent(pointer('pointermove', 1, 120, 100));
    watchLongPress({ ...press, pointerId: 2 }, fire);
    window.dispatchEvent(pointer('pointerup', 2, 100, 100));
    watchLongPress({ ...press, pointerId: 3 }, fire)();
    // Another finger moving or lifting changes nothing for this one.
    watchLongPress({ ...press, pointerId: 4 }, fire);
    window.dispatchEvent(pointer('pointermove', 5, 300, 300));
    window.dispatchEvent(pointer('pointerup', 5, 300, 300));
    vi.advanceTimersByTime(LONG_PRESS_MS * 2);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it('swallows the click the lifting finger makes once it fired', () => {
    watchLongPress(press, () => undefined);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    window.dispatchEvent(pointer('pointerup', 1, 100, 100));
    const click = new Event('click', { cancelable: true });
    window.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    const next = new Event('click', { cancelable: true });
    window.dispatchEvent(next);
    expect(next.defaultPrevented).toBe(false);
  });
});
