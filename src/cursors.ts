import type { Player, Project } from './domain';

/**
 * Other players' cursors and cameras in a live room. Each player sends where their pointer is on the table (in table
 * coordinates, so it lands on the same spot on every screen) and what their camera shows: the table point at the
 * middle of their view, the zoom and the turn, so another screen can show the same part of the table at any size.
 * Sends are throttled (the latest position wins). The server keeps one row per player (see server/src/index.ts,
 * room_cursors); a player's seat is the one they own.
 */
export type CursorState = { x: number; y: number; visible: boolean; cameraX: number; cameraY: number; zoom: number; rotation: number };
export type RemoteCursor = CursorState & { identity: string };
/** What the playground needs from a live session for cursors: sending its own, and hearing the others'. */
export type CursorLink = { send: (cursor: CursorState) => void; watch: (listener: (cursors: RemoteCursor[]) => void) => () => void };

/** A camera: the table's offset in the view (CSS pixels), its zoom, and its turn in degrees (see Playground's worldPoint). */
export type View = { pan: { x: number; y: number }; zoom: number; camera: number };
type Size = { width: number; height: number };

/** The table point at the middle of a view of this size. */
export function viewCentre({ pan, zoom, camera }: View, size: Size) {
  const dx = size.width / 2 - pan.x, dy = size.height / 2 - pan.y, angle = -camera * Math.PI / 180;
  return { x: (dx * Math.cos(angle) - dy * Math.sin(angle)) / zoom, y: (dx * Math.sin(angle) + dy * Math.cos(angle)) / zoom };
}
/** The pan that puts a table point at the middle of a view of this size, at this zoom and turn. */
export function panFor(centre: { x: number; y: number }, zoom: number, camera: number, size: Size) {
  const angle = camera * Math.PI / 180, x = centre.x * zoom, y = centre.y * zoom;
  return { x: size.width / 2 - (x * Math.cos(angle) - y * Math.sin(angle)), y: size.height / 2 - (x * Math.sin(angle) + y * Math.cos(angle)) };
}

/** Rounds what is sent, so tiny moves don't make a send and rows stay small. */
export function roundCursor(cursor: CursorState): CursorState {
  const r = (value: number, digits: number) => Math.round(value * digits) / digits;
  return { x: r(cursor.x, 10), y: r(cursor.y, 10), visible: cursor.visible, cameraX: r(cursor.cameraX, 10), cameraY: r(cursor.cameraY, 10), zoom: r(cursor.zoom, 1000), rotation: r(cursor.rotation, 100) };
}
const same = (a: CursorState, b: CursorState) => (Object.keys(a) as (keyof CursorState)[]).every(key => a[key] === b[key]);

/**
 * Sends cursor states at most once per `interval` ms: the first at once, then the latest after the wait (states that
 * change nothing aren't sent). `flush` sends a waiting state now; `stop` drops it.
 */
export function cursorSender(send: (cursor: CursorState) => void, interval = 70) {
  let last: CursorState | undefined, waiting: CursorState | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  const go = () => {
    timer = undefined;
    if (!waiting) return;
    const next = waiting;
    waiting = undefined;
    if (last && same(last, next)) return;
    last = next;
    send(next);
    timer = setTimeout(go, interval);
  };
  const stop = () => { if (timer) clearTimeout(timer); timer = undefined; waiting = undefined; };
  return {
    update(cursor: CursorState) {
      waiting = roundCursor(cursor);
      if (!timer) go();
    },
    flush() { if (timer) { clearTimeout(timer); go(); } },
    stop,
    /** Stops, saying the pointer has left the table (the table is going away, for Home) unless it already had. */
    hide() {
      stop();
      if (last?.visible) { last = { ...last, visible: false }; send(last); }
    },
  };
}

/** The other players' cursors with their seats (a viewer's has none), leaving out cursors off the table. */
export function seatedCursors(project: Pick<Project, 'players'>, cursors: RemoteCursor[]): { cursor: RemoteCursor; player?: Player }[] {
  return cursors.filter(cursor => cursor.visible).map(cursor => ({ cursor, player: project.players.find(player => player.owner === cursor.identity) }));
}
/** The camera of the player sitting at a seat, when they're in the room and have sent one. */
export const seatCamera = (player: Player | undefined, cursors: RemoteCursor[]) => player?.owner ? cursors.find(cursor => cursor.identity === player.owner) : undefined;
