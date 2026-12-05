import { DbConnection } from './module_bindings';
import { projectSchema, shareComponents, upgradeBagContents, validateProject, type Command, type Component, type Project } from './domain';
import type { CursorState, RemoteCursor } from './cursors';
import { formerDatabaseNames } from './renamedDatabases';

/**
 * `playerId` is the seat a host keeps when creating a room; guests join as viewers. `closeOnLeave` (for a room opened
 * here) deletes the room from the server when its host leaves it, or a minute after the host loses their connection.
 */
export interface ConnectionOptions {
  uri: string; database: string; code: string; host: boolean; project: Project; playerId: string; name: string; color: string;
  closeOnLeave?: boolean;
}
/** What the room is set to, besides its table and undo history. `agentKey` (the AI access key) reaches only the host. */
export interface RoomSettings { closeOnLeave: boolean; agentKey: string }
/**
 * A save AI tools asked for in the room (the save tool), which the host's Stoliki makes: the snapshot's name ('' for
 * Stoliki's own) and the room's table as it was when the request came.
 */
export interface SaveRequest { id: string; name: string; project: Project }
export interface LiveSession {
  /** Identity hex of the player who created the room; empty for rooms created before hosts were recorded. */
  connection: DbConnection; identity: string; code: string; host: string;
  send: (command: Command, actor: string) => Promise<void>;
  undo: (actor: string) => Promise<void>;
  redo: (actor: string) => Promise<void>;
  /** Takes an empty seat (or creates playerId when new), releasing the current one; an empty id watches as a viewer. */
  takeSeat: (playerId: string, name: string, color: string) => Promise<void>;
  /** Leaves on purpose and disconnects: a room that closes when its host leaves closes now, for everyone. */
  leave: () => Promise<void>;
  /** Closes (deletes) the room for everyone and disconnects; only its host may. */
  close: () => Promise<void>;
  /** The host chooses again whether the room closes when they leave. */
  setCloseOnLeave: (closeOnLeave: boolean) => Promise<void>;
  /** The host gives AI tools access with this key (a new one replaces the old), or takes it away with ''. */
  setAgentKey: (key: string) => Promise<void>;
  /** Sends where this player points on the table and what their camera shows (throttle it; see src/cursors.ts). */
  moveCursor: (cursor: CursorState) => void;
  /** Hears the other players' cursors (now, and whenever one changes) until the returned function is called. */
  watchCursors: (listener: (cursors: RemoteCursor[]) => void) => () => void;
  /**
   * The host hears the saves AI tools ask for, each once (one waiting now, and later ones), until the returned function
   * is called. Other players never do.
   */
  watchSaves: (listener: (request: SaveRequest) => void) => () => void;
  /** The host says what came of a save request: the notice Stoliki showed, or why it couldn't save. */
  confirmSave: (id: string, result: string) => Promise<void>;
  disconnect: () => void;
}
/** A room this browser opened on a server and hasn't closed yet. `online` counts the other players connected to it. */
export interface HostedRoom { code: string; name: string; openedAt?: Date; closeOnLeave: boolean; online: number }
export interface RoomWatch {
  /** Closes (deletes) one of the rooms for everyone in it. */
  close: (code: string) => Promise<void>;
  disconnect: () => void;
}
const tokenKey = (uri: string, database: string) => `tablecraft.token:${uri}:${database}`;
/** This browser's identity on a database: the one saved for it, or for its name before the rename (the same database). */
const savedToken = (uri: string, database: string) => [database, ...formerDatabaseNames(database)]
  .map(name => localStorage.getItem(tokenKey(uri, name))).find(token => token !== null) ?? undefined;
/** Waits for a reducer at most `ms`; leaving shouldn't hang on a server that's gone. */
const within = <T,>(promise: Promise<T>, ms: number) => Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Timed out.')), ms))]);
const LOCAL_SERVER = /^(?:https?|wss?):\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i;
/**
 * Says what to check when the connection can't be made. Browsers don't say why a WebSocket failed (nothing listening,
 * or no such database), so "WebSocket error" becomes the server and database to check; other errors keep their text.
 */
export function connectionFailure(uri: string, database: string, error: unknown) {
  const detail = error instanceof Error ? error.message : String(error ?? '');
  if (detail && !/^(?:WebSocket error|Failed to (?:connect|fetch)|NetworkError|Load failed)/i.test(detail)) return `Couldn't connect to ${uri}: ${detail}`;
  return LOCAL_SERVER.test(uri)
    ? `Couldn't connect to database ${database} at ${uri}. Start the local SpaceTimeDB server and publish the module there (see Multiplayer in the README), or enter another server.`
    : `Couldn't connect to database ${database} at ${uri}. Check the server address and the database name.`;
}

/**
 * Joins (or opens) a room. `onDisconnect` says why an open session ended: the connection was lost, or the room was
 * closed (by its host, or by the server once the host left); leaving or closing it here doesn't call it.
 */
export function connectRoom(options: ConnectionOptions,
  onState: (p: Project, undo: { count: number; notice: string; redo: number }, room: RoomSettings) => void,
  onError: (message: string) => void, onDisconnect: (reason: 'lost' | 'closed') => void): Promise<LiveSession> {
  return new Promise((resolve, reject) => {
    const key = tokenKey(options.uri, options.database);
    let settled = false;
    let intentional = false;
    // Only a session that was opened can be lost: a failed join disconnects too, but that's said by its own error.
    let opened = false;
    let previousComponents: Component[] = [];
    const cursorListeners = new Set<(cursors: RemoteCursor[]) => void>();
    const saveListeners = new Set<(request: SaveRequest) => void>();
    const heardSaves = new Set<string>();
    const timeout = setTimeout(() => {
      if (!settled) { settled = true; connection.disconnect(); reject(new Error('Connection timed out. Check the SpaceTimeDB address and database.')); }
    }, 12000);
    const fail = (error: Error) => {
      if (!settled) { settled = true; clearTimeout(timeout); connection.disconnect(); reject(error); }
      else onError(error.message);
    };
    const connection = DbConnection.builder()
      .withUri(options.uri)
      .withDatabaseName(options.database)
      .withToken(savedToken(options.uri, options.database))
      .onConnect(async (conn, identity, token) => {
        try {
          localStorage.setItem(key, token);
          const roomRow = () => [...conn.db.roomState.iter()].find(r => r.code === options.code);
          const readTable = (state: string) => validateProject(upgradeBagContents(projectSchema.parse(JSON.parse(state))));
          const receive = () => {
            try {
              const row = roomRow();
              if (!row) return;
              const parsed = readTable(row.state);
              // Keep unchanged designs as the same objects so a room update re-renders only what changed.
              const components = shareComponents(previousComponents, parsed.components);
              previousComponents = components;
              onState({ ...parsed, components }, { count: row.undoCount, notice: row.undoNotice, redo: row.redoCount ?? 0 }, { closeOnLeave: row.closeOnLeave, agentKey: row.agentKey });
              if (!settled) {
                settled = true;
                opened = true;
                clearTimeout(timeout);
                resolve({
                  connection: conn, identity: identity.toHexString(), code: options.code, host: row.host,
                  send: (command, actor) => conn.reducers.dispatch({ command: JSON.stringify(command), actor }),
                  undo: actor => conn.reducers.undo({ actor }),
                  redo: actor => conn.reducers.redo({ actor }),
                  takeSeat: (playerId, name, color) => conn.reducers.takeSeat({ playerId, name, color }),
                  leave: async () => {
                    intentional = true;
                    // If this doesn't get through, the server closes it a minute after the connection drops.
                    try { await within(conn.reducers.leaveRoom({}), 3000); } catch { /* disconnect anyway */ }
                    conn.disconnect();
                  },
                  close: async () => {
                    intentional = true;
                    try { await conn.reducers.closeRoom({ code: options.code }); }
                    catch (error) { intentional = false; throw error; }
                    conn.disconnect();
                  },
                  setCloseOnLeave: closeOnLeave => conn.reducers.setCloseOnLeave({ closeOnLeave }),
                  setAgentKey: key => conn.reducers.setAgentKey({ key }),
                  // A lost cursor update only delays the next; it never shows as an error.
                  moveCursor: cursor => { conn.reducers.moveCursor(cursor).catch(() => undefined); },
                  watchCursors: listener => {
                    cursorListeners.add(listener);
                    listener(cursorsNow());
                    return () => { cursorListeners.delete(listener); };
                  },
                  watchSaves: listener => {
                    saveListeners.add(listener);
                    savesChanged();
                    return () => { saveListeners.delete(listener); };
                  },
                  confirmSave: (id, result) => conn.reducers.confirmSave({ id, result }),
                  disconnect: () => { intentional = true; conn.disconnect(); },
                });
              }
            } catch (error) { fail(error instanceof Error ? error : new Error('Invalid room state.')); }
          };
          conn.db.roomState.onInsert(receive);
          conn.db.roomState.onUpdate(receive);
          const cursorsNow = (): RemoteCursor[] => [...conn.db.roomCursors.iter()].map(row => ({ ...row }));
          const cursorsChanged = () => { if (cursorListeners.size) { const cursors = cursorsNow(); cursorListeners.forEach(listener => listener(cursors)); } };
          conn.db.roomCursors.onInsert(cursorsChanged);
          conn.db.roomCursors.onUpdate(cursorsChanged);
          conn.db.roomCursors.onDelete(cursorsChanged);
          // A request is saved from the table as the room has it when the request comes (earlier calls' changes reach
          // this browser first), not as this page shows it later.
          const savesChanged = () => {
            if (!saveListeners.size) return;
            for (const request of conn.db.roomSaveRequest.iter()) {
              if (request.code !== options.code || heardSaves.has(request.id)) continue;
              const row = roomRow();
              if (!row) return;
              let project: Project;
              try { project = readTable(row.state); } catch { return; }
              heardSaves.add(request.id);
              saveListeners.forEach(listener => listener({ id: request.id, name: request.name, project }));
            }
          };
          conn.db.roomSaveRequest.onInsert(savesChanged);
          conn.db.roomSaveRequest.onUpdate(savesChanged);
          // The room's row goes only when the room closes (its rows are keyed by code, so changes are updates).
          conn.db.roomState.onDelete((_ctx, row) => {
            if (row.code !== options.code || !opened || intentional) return;
            intentional = true;
            conn.disconnect();
            onDisconnect('closed');
          });
          conn.subscriptionBuilder().onApplied(receive).onError(ctx => fail(new Error(String(ctx.event))))
            .subscribe('SELECT * FROM room_state');
          // Cursors come separately: a server without them (published before they were added) still opens the room.
          conn.subscriptionBuilder().onApplied(cursorsChanged).onError(() => undefined).subscribe('SELECT * FROM room_cursors');
          // So do save requests (the save AI tool), for the same reason.
          conn.subscriptionBuilder().onApplied(savesChanged).onError(() => undefined).subscribe('SELECT * FROM room_save_request');
          await conn.reducers.joinRoom({
            code: options.code, initialState: options.host ? JSON.stringify(options.project) : '',
            playerId: options.playerId, name: options.name, color: options.color, closeOnLeave: !!options.closeOnLeave,
          });
        } catch (error) { fail(error instanceof Error ? error : new Error('Unable to join room.')); }
      })
      .onConnectError((_ctx, error) => fail(new Error(connectionFailure(options.uri, options.database, error))))
      .onDisconnect(() => { if (opened && !intentional) onDisconnect('lost'); })
      .build();
  });
}

/**
 * Lists the rooms this browser opened on a server (by its saved identity there) that are still open, and keeps the list
 * current until disconnected. Watching joins no room.
 */
export function watchMyRooms(uri: string, database: string, onRooms: (rooms: HostedRoom[]) => void, onLost: (message: string) => void): Promise<RoomWatch> {
  return new Promise((resolve, reject) => {
    const key = tokenKey(uri, database);
    let settled = false;
    let intentional = false;
    const timeout = setTimeout(() => {
      if (!settled) { settled = true; connection.disconnect(); reject(new Error('Connection timed out. Check the SpaceTimeDB address and database.')); }
    }, 12000);
    const fail = (error: Error) => {
      if (!settled) { settled = true; clearTimeout(timeout); connection.disconnect(); reject(error); }
      else onLost(error.message);
    };
    const connection = DbConnection.builder()
      .withUri(uri)
      .withDatabaseName(database)
      .withToken(savedToken(uri, database))
      .onConnect((conn, _identity, token) => {
        localStorage.setItem(key, token);
        const emit = () => onRooms([...conn.db.myRooms.iter()]
          .map(row => ({ code: row.code, name: row.name, openedAt: row.openedAt?.toDate(), closeOnLeave: row.closeOnLeave, online: row.online }))
          .sort((a, b) => (b.openedAt?.getTime() ?? 0) - (a.openedAt?.getTime() ?? 0)));
        conn.db.myRooms.onInsert(emit);
        conn.db.myRooms.onUpdate(emit);
        conn.db.myRooms.onDelete(emit);
        conn.subscriptionBuilder().onApplied(() => {
          emit();
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          resolve({ close: code => conn.reducers.closeRoom({ code }), disconnect: () => { intentional = true; conn.disconnect(); } });
        }).onError(ctx => fail(new Error(String(ctx.event)))).subscribe('SELECT * FROM my_rooms');
      })
      .onConnectError((_ctx, error) => fail(new Error(connectionFailure(uri, database, error))))
      .onDisconnect(() => { if (settled && !intentional) onLost('Lost the connection to the server.'); })
      .build();
  });
}
