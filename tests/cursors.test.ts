import { afterEach, describe, expect, it, vi } from 'vitest';
import { cursorSender, panFor, seatCamera, seatedCursors, viewCentre, type CursorState, type RemoteCursor } from '../src/cursors';
import type { Player } from '../src/domain';

const cursor = (values: Partial<CursorState> = {}): CursorState => ({ x: 10, y: 20, visible: true, cameraX: 500, cameraY: 400, zoom: 1, rotation: 0, ...values });
const seat = (id: string, owner: string): Player => ({ id, owner, name: id, color: '#336699' } as Player);

afterEach(() => { vi.useRealTimers(); });

describe('cursors', () => {
  it('find a camera’s middle point, and the pan that shows it on a screen of another size', () => {
    for (const camera of [0, 90, -45, 180]) {
      const view = { pan: { x: 120, y: -40 }, zoom: 1.5, camera };
      const centre = viewCentre(view, { width: 800, height: 600 });
      // The same point, zoom and turn on the same screen gives the same pan back.
      const pan = panFor(centre, view.zoom, camera, { width: 800, height: 600 });
      expect(pan.x).toBeCloseTo(120, 6); expect(pan.y).toBeCloseTo(-40, 6);
      // On a bigger screen it's still in the middle.
      const wide = panFor(centre, view.zoom, camera, { width: 1400, height: 900 });
      const back = viewCentre({ pan: wide, zoom: view.zoom, camera }, { width: 1400, height: 900 });
      expect(back.x).toBeCloseTo(centre.x, 6); expect(back.y).toBeCloseTo(centre.y, 6);
    }
    // Unturned at zoom 2, the middle of an 800×600 view panned by (100, 50) is table point (150, 125).
    expect(viewCentre({ pan: { x: 100, y: 50 }, zoom: 2, camera: 0 }, { width: 800, height: 600 })).toEqual({ x: 150, y: 125 });
  });

  it('send at once, then at most once per interval with the latest state, skipping repeats', () => {
    vi.useFakeTimers();
    const sent: CursorState[] = [];
    const sender = cursorSender(state => sent.push(state), 100);
    sender.update(cursor({ x: 1 }));
    sender.update(cursor({ x: 2 }));
    sender.update(cursor({ x: 3.04 }));
    expect(sent.map(state => state.x)).toEqual([1]);
    vi.advanceTimersByTime(100);
    expect(sent.map(state => state.x)).toEqual([1, 3]);
    // Nothing new, nothing sent.
    sender.update(cursor({ x: 3 }));
    vi.advanceTimersByTime(300);
    expect(sent).toHaveLength(2);
    sender.update(cursor({ x: 4, visible: false }));
    expect(sent.at(-1)).toMatchObject({ x: 4, visible: false });
    sender.update(cursor({ x: 5 }));
    sender.stop();
    vi.advanceTimersByTime(300);
    expect(sent).toHaveLength(3);
  });

  it('take the pointer off the table when the table goes away, unless it already was', () => {
    vi.useFakeTimers();
    const sent: CursorState[] = [];
    const sender = cursorSender(state => sent.push(state), 100);
    sender.update(cursor({ x: 1 }));
    sender.update(cursor({ x: 2 }));
    sender.hide();
    // The waiting move is dropped; the last one sent goes out hidden.
    expect(sent.map(state => [state.x, state.visible])).toEqual([[1, true], [1, false]]);
    vi.advanceTimersByTime(300);
    expect(sent).toHaveLength(2);
    sender.hide();
    expect(sent).toHaveLength(2);
  });

  it('match cursors to the seats their players own, and find a seat’s camera', () => {
    const players = [seat('red', 'id-a'), seat('blue', 'id-b'), seat('empty', '')];
    const cursors: RemoteCursor[] = [{ ...cursor(), identity: 'id-a' }, { ...cursor({ visible: false }), identity: 'id-b' }, { ...cursor(), identity: 'id-viewer' }];
    expect(seatedCursors({ players }, cursors).map(({ cursor, player }) => [cursor.identity, player?.id])).toEqual([['id-a', 'red'], ['id-viewer', undefined]]);
    // An off-table pointer still has a camera to follow.
    expect(seatCamera(players[1], cursors)?.identity).toBe('id-b');
    expect(seatCamera(players[2], cursors)).toBeUndefined();
    expect(seatCamera(undefined, cursors)).toBeUndefined();
  });
});
