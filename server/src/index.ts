import { schema, table, t, Router, SenderError, ScheduleAt, SyncResponse, type InferSchema, type ReducerCtx, type HandlerContext, type Request } from 'spacetimedb/server';
import { AGENT_TOOLS, AgentError, agentToolNeedsRoom, apiReply, mcpReply, openApiSpec, runAgentTool, type AgentContext, type AgentState, type HttpReply, type SaveStatus } from '../../src/agent';
import { applyCommand, commandSchema, nextSeatPlacement, projectSchema, validateProject, type Player, type Project } from '../../src/domain';
import { scriptsMention } from '../../src/scripting';
import { gameMasterOnly } from '../../src/tableRules';
import { applyPlaygroundCommand, emptyPlaygroundHistory, playgroundHistorySchema, redoPlayground, undoPlayground } from '../../src/playgroundHistory';
import { upgradeLegacyArtworkProject } from '../../src/templates';
import { PASTEBIN_LIMIT, pastebinRaw } from '../../src/pastebin';

const migrationNotice = 'Undo history cleared because legacy component artwork was upgraded.';

const room = table({ name: 'room' }, {
  code: t.string().primaryKey(), state: t.string(), revision: t.u32(),
});
const membership = table({ name: 'membership' }, {
  identity: t.identity().primaryKey(), code: t.string(),
});
const playground_history = table({ name: 'playground_history' }, {
  code: t.string().primaryKey(), history: t.string(),
});
// The identity that created each room may override other players' seat settings.
const room_host = table({ name: 'room_host' }, {
  code: t.string().primaryKey(), identity: t.string(),
});
// Open connections per identity, so a seat is released only when its player's last tab or client disconnects.
const live_connection = table({ name: 'live_connection' }, {
  connection: t.string().primaryKey(), identity: t.string(),
});
// Rooms whose scripts define update(dt) get a repeating timer, so the server runs it for everyone (see room_update).
const room_tick = table({ name: 'room_tick' }, {
  scheduledId: t.u64().primaryKey().autoInc(), scheduledAt: t.scheduleAt(), code: t.string().unique(), interval: t.f64(),
});
// What each room's host chose when opening it, and what lists it among their rooms (the project itself is too large to
// read for a list): its name, when it opened, and whether it closes when the host leaves.
const room_info = table({ name: 'room_info' }, {
  code: t.string().primaryKey(), name: t.string(), openedAt: t.timestamp(), closeOnLeave: t.bool(),
});
// A room that closes when its host leaves, whose host lost their last connection, closes a minute later unless the host
// joins it again first (a reload, or a dropped connection, shouldn't end everyone's game). Leaving on purpose closes it
// at once (leave_room).
const room_closing = table({ name: 'room_closing' }, {
  scheduledId: t.u64().primaryKey().autoInc(), scheduledAt: t.scheduleAt(), code: t.string().unique(),
});
// The access key a room's host made for AI tools (set_agent_key): whoever holds it may change the room as the host could,
// over the module's HTTP routes (MCP at /route/mcp, a JSON API at /route/api/<tool>), except for seats players have taken.
const room_agent = table({ name: 'room_agent' }, {
  key: t.string().primaryKey(), code: t.string().unique(),
});
// Where each player in a room points on the table and what their camera shows, for the others to see their cursor and
// follow their view (see src/cursors.ts). Not part of the room's state: a row goes when its player leaves the room, joins
// another or loses their last connection, and with the room.
const cursor = table({ name: 'cursor' }, {
  identity: t.string().primaryKey(), code: t.string(), x: t.f64(), y: t.f64(), visible: t.bool(),
  cameraX: t.f64(), cameraY: t.f64(), zoom: t.f64(), rotation: t.f64(),
});
// A room's latest request from AI tools (the save tool) to save its table as a snapshot. Snapshots live in the host's
// browser, so its Stoliki sees the request (room_save_request), saves, and says how it went (confirm_save): savedAt and
// result stay empty until then. A new request replaces the last.
const room_save = table({ name: 'room_save' }, {
  code: t.string().primaryKey(), id: t.string(), name: t.string(), requestedAt: t.timestamp(), savedAt: t.option(t.timestamp()), result: t.string(),
});
const db = schema({ room, membership, playground_history, room_host, live_connection, room_tick, room_info, room_closing, room_agent, cursor, room_save });
export default db;
type Ctx = ReducerCtx<InferSchema<typeof db>>;

const CLOSE_AFTER_LOST_MICROS = 60_000_000n;
const hostOf = (ctx: Ctx, code: string) => ctx.db.room_host.code.find(code)?.identity;
/** Deletes a room and everything kept for it. Its members' room_state goes empty, which tells them it closed. */
function closeRoom(ctx: Ctx, code: string) {
  ctx.db.room.code.delete(code);
  ctx.db.playground_history.code.delete(code);
  ctx.db.room_host.code.delete(code);
  ctx.db.room_info.code.delete(code);
  ctx.db.room_tick.code.delete(code);
  ctx.db.room_closing.code.delete(code);
  ctx.db.room_agent.code.delete(code);
  ctx.db.room_save.code.delete(code);
  for (const row of [...ctx.db.cursor.iter()]) if (row.code === code) ctx.db.cursor.identity.delete(row.identity);
  // Memberships go too, so a later room with the same code isn't shown to this one's players.
  for (const member of [...ctx.db.membership.iter()]) if (member.code === code) ctx.db.membership.identity.delete(member.identity);
}
/** Whether the room closes when this identity leaves it: they host it and chose so when opening it. */
const closesOnLeave = (ctx: Ctx, code: string, identity: string) => hostOf(ctx, code) === identity && !!ctx.db.room_info.code.find(code)?.closeOnLeave;

/** Starts, restarts (when the interval changed) or stops a room's update timer to match its scripts. */
function syncUpdates(ctx: Ctx, code: string, project: Project) {
  const interval = scriptsMention(project.scripts, 'update') ? project.settings.updateInterval ?? 1 : 0;
  const existing = ctx.db.room_tick.code.find(code);
  if (existing?.interval === interval) return;
  if (existing) ctx.db.room_tick.code.delete(code);
  if (interval) ctx.db.room_tick.insert({ scheduledId: 0n, scheduledAt: ScheduleAt.interval(BigInt(Math.round(interval * 1_000_000))), code, interval });
}

// Keep the persisted room schema stable; additive history is a private table.
// Keyed by code, so a change arrives as an update and only a closed room (or a left one) as a delete.
export const room_state = db.view({ public: true }, t.array(t.row('PlaygroundRoomSnapshot', {
  code: t.string().primaryKey(), state: t.string(), revision: t.u32(), undoCount: t.u32(), undoNotice: t.string(), host: t.string(), redoCount: t.u32(),
  // The AI access key, for the host only (empty for everyone else, and when there is none).
  closeOnLeave: t.bool(), agentKey: t.string(),
})), ctx => {
  const member = ctx.db.membership.identity.find(ctx.sender);
  if (!member) return [];
  const current = ctx.db.room.code.find(member.code);
  if (!current) return [];
  const saved = ctx.db.playground_history.code.find(member.code);
  const history = saved ? playgroundHistorySchema.parse(JSON.parse(saved.history)) : emptyPlaygroundHistory();
  const host = ctx.db.room_host.code.find(member.code)?.identity ?? '';
  const closeOnLeave = !!ctx.db.room_info.code.find(member.code)?.closeOnLeave;
  const agentKey = host && host === ctx.sender.toHexString() ? ctx.db.room_agent.code.find(member.code)?.key ?? '' : '';
  return [{ ...current, undoCount: history.entries.length, undoNotice: history.notice, host, redoCount: history.redo?.length ?? 0, closeOnLeave, agentKey }];
});

/**
 * The rooms the sender opened (as host) that are still open, newest first, for them to rejoin or close. `online` counts
 * the other players connected to each.
 */
export const my_rooms = db.view({ public: true }, t.array(t.row('HostedRoom', {
  code: t.string().primaryKey(), name: t.string(), openedAt: t.option(t.timestamp()), closeOnLeave: t.bool(), online: t.u32(),
})), ctx => {
  const identity = ctx.sender.toHexString();
  const connected = new Set([...ctx.db.live_connection.iter()].map(connection => connection.identity));
  const rooms = [];
  for (const host of ctx.db.room_host.iter()) {
    if (host.identity !== identity) continue;
    const current = ctx.db.room.code.find(host.code);
    if (!current) continue;
    const info = ctx.db.room_info.code.find(host.code);
    let online = 0;
    for (const member of ctx.db.membership.iter()) {
      const who = member.identity.toHexString();
      if (member.code === host.code && who !== identity && connected.has(who)) online++;
    }
    // Rooms opened before room_info have only their state to name them, and no opening time.
    let name = info?.name ?? '';
    if (!info) { try { name = String(JSON.parse(current.state).name ?? ''); } catch { /* unnamed */ } }
    rooms.push({ code: host.code, name, openedAt: info?.openedAt, closeOnLeave: !!info?.closeOnLeave, online });
  }
  return rooms.sort((a, b) => Number((b.openedAt?.microsSinceUnixEpoch ?? 0n) - (a.openedAt?.microsSinceUnixEpoch ?? 0n)));
});

/**
 * The other players' cursors and cameras in the sender's room, by identity (their seats are the ones they own). Each
 * player sends theirs with move_cursor while their pointer or camera moves.
 */
export const room_cursors = db.view({ public: true }, t.array(t.row('RoomCursor', {
  identity: t.string().primaryKey(), x: t.f64(), y: t.f64(), visible: t.bool(), cameraX: t.f64(), cameraY: t.f64(), zoom: t.f64(), rotation: t.f64(),
})), ctx => {
  const member = ctx.db.membership.identity.find(ctx.sender);
  if (!member) return [];
  const me = ctx.sender.toHexString();
  const rows = [];
  for (const row of ctx.db.cursor.iter()) {
    if (row.code !== member.code || row.identity === me) continue;
    const { code: _, ...cursor } = row;
    rows.push(cursor);
  }
  return rows;
});

/**
 * The save AI tools asked for in the sender's room that its Stoliki hasn't made yet, for the host only (whose browser
 * keeps the room's snapshots): one row while a request waits, none once confirm_save says it's done.
 */
export const room_save_request = db.view({ public: true }, t.array(t.row('PendingRoomSave', {
  code: t.string().primaryKey(), id: t.string(), name: t.string(),
})), ctx => {
  const member = ctx.db.membership.identity.find(ctx.sender);
  if (!member || ctx.db.room_host.code.find(member.code)?.identity !== ctx.sender.toHexString()) return [];
  const request = ctx.db.room_save.code.find(member.code);
  return request && !request.savedAt ? [{ code: request.code, id: request.id, name: request.name }] : [];
});

/** Online seats are owned by at most one identity at a time; an empty owner marks a seat anyone may take. */
function claimSeat(seat: Player, identity: string, name: string) {
  seat.owner = identity;
  if (name.trim()) seat.name = name.trim().slice(0, 50);
}
const releaseSeats = (project: Project, identity: string) => {
  for (const seat of project.players) if (seat.owner === identity) seat.owner = '';
};

// Converters are part of the designs: they only turn layers' bound values into others, in a sandbox (src/converters.ts).
const designCommands = new Set(['component', 'addComponents', 'syncLinkedComponents', 'removeComponent', 'reorderComponent', 'rename', 'projectInfo', 'converter', 'removeConverter']);
const seatCommands = new Set(['player', 'removePlayer', 'reorderPlayers', 'handSettings']);
const scriptCommands = new Set(['script', 'removeScript', 'reorderScripts', 'reloadScripts']);

/** Joins a room, or opens one when `initialState` is given; `closeOnLeave` applies only to a room opened here. */
export const join_room = db.reducer({
  code: t.string(), initialState: t.string(), playerId: t.string(), name: t.string(), color: t.string(), closeOnLeave: t.bool(),
}, (ctx, args) => {
  try {
    if (!/^[A-Z0-9-]{4,40}$/.test(args.code)) throw new Error('Room codes must contain 4-40 uppercase letters, digits or hyphens.');
    const identity = ctx.sender.toHexString();
    const existing = ctx.db.room.code.find(args.code);
    if (existing && args.initialState) throw new Error('Room code already exists. Join the room or choose a new code.');
    if (!existing && !args.initialState) throw new Error('Room not found. Check the code or host a new room.');
    const parsed = projectSchema.parse(JSON.parse(existing?.state ?? args.initialState));
    const project = validateProject(upgradeLegacyArtworkProject(parsed));
    if (existing && project !== parsed) {
      const historyRow = { code: args.code, history: JSON.stringify({ entries: [], notice: migrationNotice }) };
      if (ctx.db.playground_history.code.find(args.code)) ctx.db.playground_history.code.update(historyRow);
      else ctx.db.playground_history.insert(historyRow);
    }
    // A new room turns every local hotseat into an empty seat; the host keeps the seat they were playing (args.playerId).
    // Joining never creates a seat: guests start as viewers and take an empty seat with take_seat.
    if (!existing) {
      project.players = project.players.map(p => ({ ...p, owner: '' }));
      const seat = project.players.find(p => p.id === args.playerId);
      if (seat) claimSeat(seat, identity, args.name);
    }
    validateProject(project);
    const row = {
      code: args.code, state: JSON.stringify(project), revision: (existing?.revision ?? 0) + 1,
    };
    if (existing) ctx.db.room.code.update(row);
    else {
      ctx.db.room.insert(row);
      const hostRow = { code: args.code, identity };
      if (ctx.db.room_host.code.find(args.code)) ctx.db.room_host.code.update(hostRow); else ctx.db.room_host.insert(hostRow);
      const info = { code: args.code, name: project.name, openedAt: ctx.timestamp, closeOnLeave: args.closeOnLeave };
      if (ctx.db.room_info.code.find(args.code)) ctx.db.room_info.code.update(info); else ctx.db.room_info.insert(info);
    }
    // The host is back in time: the room stays open.
    if (hostOf(ctx, args.code) === identity) ctx.db.room_closing.code.delete(args.code);
    // An identity is in one room at a time: joining another leaves the last one, which closes if it closes on leave.
    const previous = ctx.db.membership.identity.find(ctx.sender);
    if (previous && previous.code !== args.code && closesOnLeave(ctx, previous.code, identity)) closeRoom(ctx, previous.code);
    const member = { identity: ctx.sender, code: args.code };
    ctx.db.cursor.identity.delete(identity);
    if (ctx.db.membership.identity.find(ctx.sender)) ctx.db.membership.identity.update(member);
    else ctx.db.membership.insert(member);
    syncUpdates(ctx, args.code, project);
  } catch (error) {
    throw new SenderError(error instanceof Error ? error.message : 'Unable to join room.');
  }
});

export const dispatch = db.reducer({ command: t.string(), actor: t.string() }, (ctx, args) => {
  try {
    const member = ctx.db.membership.identity.find(ctx.sender);
    if (!member) throw new Error('Join a room first.');
    const current = ctx.db.room.code.find(member.code);
    if (!current) throw new Error('Room no longer exists.');
    const parsed = projectSchema.parse(JSON.parse(current.state));
    const project = validateProject(upgradeLegacyArtworkProject(parsed));
    const identity = ctx.sender.toHexString();
    const actor = args.actor ? project.players.find(p => p.id === args.actor) : undefined;
    if (args.actor && (!actor || actor.owner !== identity)) throw new Error('Take this seat before acting as it.');
    const command = commandSchema.parse(JSON.parse(args.command));
    const host = ctx.db.room_host.code.find(member.code)?.identity === identity;
    // Viewers (no seat) only inspect the table. They may still edit designs, and the host may still manage seats and scripts,
    // and answer a popup shown to everyone (a game's start may ask before there are seats).
    const everyonesPopup = command.type === 'call' && !!command.popup && !!project.popups?.some(popup => popup.id === command.popup && !popup.to);
    if (!actor && !designCommands.has(command.type) && !(host && (seatCommands.has(command.type) || scriptCommands.has(command.type) || everyonesPopup))) {
      throw new Error('Take a seat to play. Viewers can only inspect the table.');
    }
    // The host, and seats the host marks as game masters, may do what a seat normally can't: change scripts when players
    // can't, change or remove other players' seats, change the table settings, reorder the players, and lock or hide
    // pieces when the table keeps that from players (the UI's game master mode).
    const gameMaster = host || !!actor?.gameMaster;
    // Scripts change for everyone, so the host decides who may edit them; updates come only from the server's timer.
    if (scriptCommands.has(command.type) && !gameMaster && !project.settings.scriptEditing) throw new Error('Only the host or a game master can change scripts in this room.');
    const masterOnly = !gameMaster && gameMasterOnly(project, command);
    if (masterOnly) throw new Error(`Only the host or a game master can ${masterOnly} in this room.`);
    if (command.type === 'tick') throw new Error('In a live room, the server runs update(dt) by itself.');
    // Seats belong to their occupant; empty seats are shared, and the room host and game masters may change or remove any
    // seat but never reassign one. Only the host marks game masters.
    const manages = (playerId: string) => {
      const owner = project.players.find(p => p.id === playerId)?.owner;
      return owner === identity || owner === '' || (gameMaster && owner !== undefined);
    };
    if (command.type === 'player') {
      const target = project.players.find(p => p.id === command.player.id);
      if (!!command.player.gameMaster !== !!target?.gameMaster && !host) throw new Error('Only the host can choose game masters.');
      if (target ? !manages(target.id) || command.player.owner !== target.owner : command.player.owner !== '') throw new Error('You can only edit your own seat or empty seats.');
    }
    if (command.type === 'removePlayer' && !manages(command.playerId)) throw new Error('You can only remove your own seat or empty seats.');
    if (command.type === 'handSettings' && !manages(command.playerId)) throw new Error('You can only change your own hand settings.');
    const previous = ctx.db.playground_history.code.find(member.code);
    const history = project !== parsed ? { entries: [], notice: migrationNotice }
      : previous ? playgroundHistorySchema.parse(JSON.parse(previous.history)) : emptyPlaygroundHistory();
    const next = applyPlaygroundCommand(project, history, command, actor?.id);
    const historyRow = { code: member.code, history: JSON.stringify(next.history) };
    if (previous) ctx.db.playground_history.code.update(historyRow); else ctx.db.playground_history.insert(historyRow);
    ctx.db.room.code.update({
      ...current, state: JSON.stringify(next.project), revision: current.revision + 1,
    });
    if (scriptCommands.has(command.type) || command.type === 'settings') syncUpdates(ctx, member.code, next.project);
    const info = ctx.db.room_info.code.find(member.code);
    if (info && info.name !== next.project.name) ctx.db.room_info.code.update({ ...info, name: next.project.name });
  } catch (error) {
    throw new SenderError(error instanceof Error ? error.message : 'Command failed.');
  }
});

/** Closes (deletes) a room the sender opened, for everyone in it. Players keep the table as it was in their workshop. */
export const close_room = db.reducer({ code: t.string() }, (ctx, args) => {
  if (!ctx.db.room.code.find(args.code)) throw new SenderError('That room is already closed.');
  if (hostOf(ctx, args.code) !== ctx.sender.toHexString()) throw new SenderError('Only the player who opened a room can close it.');
  closeRoom(ctx, args.code);
});

/** Leaves the sender's room on purpose (they disconnect next): a room that closes when its host leaves closes now. */
export const leave_room = db.reducer({}, ctx => {
  ctx.db.cursor.identity.delete(ctx.sender.toHexString());
  const member = ctx.db.membership.identity.find(ctx.sender);
  if (member && closesOnLeave(ctx, member.code, ctx.sender.toHexString())) closeRoom(ctx, member.code);
});

/**
 * Where the sender points on the table (`visible` is false once the pointer leaves it) and what their camera shows: its
 * centre in table coordinates, zoom and turn. Only for a room they're in; it isn't saved with the room or undone.
 */
export const move_cursor = db.reducer({ x: t.f64(), y: t.f64(), visible: t.bool(), cameraX: t.f64(), cameraY: t.f64(), zoom: t.f64(), rotation: t.f64() }, (ctx, args) => {
  const member = ctx.db.membership.identity.find(ctx.sender);
  if (!member || !ctx.db.room.code.find(member.code)) return;
  const values = [args.x, args.y, args.cameraX, args.cameraY, args.zoom, args.rotation];
  if (!values.every(Number.isFinite) || values.some(value => Math.abs(value) > 1e7) || args.zoom <= 0) throw new SenderError('A cursor needs finite coordinates and a positive zoom.');
  const identity = ctx.sender.toHexString();
  const row = { identity, code: member.code, x: args.x, y: args.y, visible: args.visible, cameraX: args.cameraX, cameraY: args.cameraY, zoom: args.zoom, rotation: args.rotation };
  if (ctx.db.cursor.identity.find(identity)) ctx.db.cursor.identity.update(row); else ctx.db.cursor.insert(row);
});

/** Lets the host of the sender's room choose again whether it closes when they leave. */
export const set_close_on_leave = db.reducer({ closeOnLeave: t.bool() }, (ctx, args) => {
  const member = ctx.db.membership.identity.find(ctx.sender);
  const current = member && ctx.db.room.code.find(member.code);
  if (!current) throw new SenderError('Join a room first.');
  if (hostOf(ctx, current.code) !== ctx.sender.toHexString()) throw new SenderError('Only the player who opened this room can choose that.');
  const info = ctx.db.room_info.code.find(current.code);
  if (info) ctx.db.room_info.code.update({ ...info, closeOnLeave: args.closeOnLeave });
  else {
    let name = '';
    try { name = String(JSON.parse(current.state).name ?? ''); } catch { /* unnamed */ }
    ctx.db.room_info.insert({ code: current.code, name, openedAt: ctx.timestamp, closeOnLeave: args.closeOnLeave });
  }
});

/**
 * Gives AI tools access to the sender's room with this key (made in the host's browser, so it's properly random), or takes
 * it away with an empty key. A new key replaces the old one, which stops working.
 */
export const set_agent_key = db.reducer({ key: t.string() }, (ctx, args) => {
  const member = ctx.db.membership.identity.find(ctx.sender);
  const current = member && ctx.db.room.code.find(member.code);
  if (!current) throw new SenderError('Join a room first.');
  if (hostOf(ctx, current.code) !== ctx.sender.toHexString()) throw new SenderError('Only the player who opened this room can give AI tools access to it.');
  ctx.db.room_agent.code.delete(current.code);
  if (!args.key) return;
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(args.key)) throw new SenderError('An access key is 32 to 128 letters, digits, - or _.');
  if (ctx.db.room_agent.key.find(args.key)) throw new SenderError('That key is in use. Make another.');
  ctx.db.room_agent.insert({ key: args.key, code: current.code });
});

/**
 * The host's Stoliki says what it did with a save AI tools asked for (room_save_request): the notice it showed, or why
 * it couldn't save. A request that was replaced meanwhile, or already answered, is left as it is.
 */
export const confirm_save = db.reducer({ id: t.string(), result: t.string() }, (ctx, args) => {
  const member = ctx.db.membership.identity.find(ctx.sender);
  const current = member && ctx.db.room.code.find(member.code);
  if (!current) throw new SenderError('Join a room first.');
  if (hostOf(ctx, current.code) !== ctx.sender.toHexString()) throw new SenderError('Only the player who opened this room saves it.');
  const request = ctx.db.room_save.code.find(current.code);
  if (!request || request.id !== args.id || request.savedAt) return;
  ctx.db.room_save.code.update({ ...request, savedAt: ctx.timestamp, result: args.result.slice(0, 1000) });
});

/** Closes a room whose host lost their connection a minute ago and hasn't joined it again (see room_closing). */
export const close_abandoned_room = db.reducer({ onSchedule: room_closing }, { closing: room_closing.rowType }, (ctx, { closing }) => {
  if (!ctx.sender.isEqual(ctx.databaseIdentity)) throw new SenderError('Only the server closes abandoned rooms.');
  const host = hostOf(ctx, closing.code);
  if (host && closesOnLeave(ctx, closing.code, host)) closeRoom(ctx, closing.code);
});

/** Runs a room's update(dt) on its timer while anyone in the room is connected. */
export const room_update = db.reducer({ onSchedule: room_tick }, { tick: room_tick.rowType }, (ctx, { tick }) => {
  if (!ctx.sender.isEqual(ctx.databaseIdentity)) throw new SenderError('Only the server runs room updates.');
  const current = ctx.db.room.code.find(tick.code);
  if (!current) { ctx.db.room_tick.code.delete(tick.code); return; }
  const online = new Set([...ctx.db.live_connection.iter()].map(connection => connection.identity));
  if (![...ctx.db.membership.iter()].some(member => member.code === tick.code && online.has(member.identity.toHexString()))) return;
  try {
    const project = validateProject(projectSchema.parse(JSON.parse(current.state)));
    if (!scriptsMention(project.scripts, 'update')) { ctx.db.room_tick.code.delete(tick.code); return; }
    const next = applyCommand(project, { type: 'tick', dt: tick.interval, seed: Number(ctx.timestamp.microsSinceUnixEpoch % 2147483647n) });
    if (next !== project) ctx.db.room.code.update({ ...current, state: JSON.stringify(next), revision: current.revision + 1 });
  } catch { /* A room that can't be read (or a failing update, which logs itself) is left as it is. */ }
});

// Reducer transactions serialize dispatch, undo and redo against the same authoritative history.
// Any authenticated room member may undo the latest action, including another actor's, and redo it.
export const undo = db.reducer({ actor: t.string() }, (ctx, args) => historyStep(ctx, args.actor, 'undo'));
export const redo = db.reducer({ actor: t.string() }, (ctx, args) => historyStep(ctx, args.actor, 'redo'));

function historyStep(ctx: Ctx, actor: string, step: 'undo' | 'redo') {
  const args = { actor };
  try {
    const member = ctx.db.membership.identity.find(ctx.sender);
    if (!member) throw new Error('Join a room first.');
    const current = ctx.db.room.code.find(member.code);
    if (!current) throw new Error('Room no longer exists.');
    const parsed = projectSchema.parse(JSON.parse(current.state));
    const project = validateProject(upgradeLegacyArtworkProject(parsed));
    const identity = ctx.sender.toHexString();
    if (!project.players.some(player => player.id === args.actor && player.owner === identity)) {
      throw new Error(project.players.some(player => player.owner === identity) ? `${step === 'undo' ? 'Undo' : 'Redo'} as your own seat.` : `Take a seat to ${step}. Viewers can only inspect the table.`);
    }
    const previous = ctx.db.playground_history.code.find(member.code);
    const migrated = project !== parsed;
    const history = migrated ? { entries: [], notice: migrationNotice }
      : previous ? playgroundHistorySchema.parse(JSON.parse(previous.history)) : emptyPlaygroundHistory();
    const next = step === 'undo' ? undoPlayground(project, history) : redoPlayground(project, history);
    const done = 'undone' in next ? next.undone : next.redone;
    if (!migrated && !done && !(step === 'undo' ? history.entries.length : history.redo?.length)) throw new Error(history.notice || `Nothing to ${step}.`);
    // An incompatible inverse clears history and publishes its explicit notice atomically.
    const historyRow = { code: member.code, history: JSON.stringify(next.history) };
    if (previous) ctx.db.playground_history.code.update(historyRow); else ctx.db.playground_history.insert(historyRow);
    ctx.db.room.code.update({
      ...current, state: JSON.stringify(next.project), revision: current.revision + 1,
    });
  } catch (error) {
    throw new SenderError(error instanceof Error ? error.message : `${step === 'undo' ? 'Undo' : 'Redo'} failed.`);
  }
}

/**
 * Takes an empty seat (or creates one when `playerId` is new) and releases any seat the sender held, so each identity
 * occupies at most one seat. An empty `playerId` leaves the seat and watches as a viewer.
 */
export const take_seat = db.reducer({ playerId: t.string(), name: t.string(), color: t.string() }, (ctx, args) => {
  try {
    const member = ctx.db.membership.identity.find(ctx.sender);
    if (!member) throw new Error('Join a room first.');
    const current = ctx.db.room.code.find(member.code);
    if (!current) throw new Error('Room no longer exists.');
    let project = validateProject(upgradeLegacyArtworkProject(projectSchema.parse(JSON.parse(current.state))));
    const identity = ctx.sender.toHexString();
    const seat = project.players.find(p => p.id === args.playerId);
    if (seat?.owner === identity) return;
    if (seat && seat.owner) throw new Error(`${seat.name}'s seat is taken by another player.`);
    const previous = project.players.find(p => p.owner === identity)?.id;
    releaseSeats(project, identity);
    if (seat) claimSeat(seat, identity, args.name);
    else if (args.playerId) {
      project.players.push({
        id: args.playerId, owner: identity, name: args.name.trim().slice(0, 50) || `Player ${project.players.length + 1}`, color: args.color,
        ...nextSeatPlacement(project.players),
      });
    }
    validateProject(project);
    // The scripts' onSeat runs for the seat taken (what it changes stays out of undo, like the seat itself).
    if (args.playerId && scriptsMention(project.scripts, 'onSeat')) {
      project = applyCommand(project, { type: 'interact', event: 'seat', ids: [], ...(previous ? { previous } : {}), seed: Number(ctx.timestamp.microsSinceUnixEpoch % 2147483647n) }, args.playerId);
    }
    ctx.db.room.code.update({ ...current, state: JSON.stringify(project), revision: current.revision + 1 });
  } catch (error) {
    throw new SenderError(error instanceof Error ? error.message : 'Unable to take that seat.');
  }
});

export const on_connect = db.clientConnected(ctx => {
  if (ctx.connectionId) ctx.db.live_connection.insert({ connection: ctx.connectionId.toHexString(), identity: ctx.sender.toHexString() });
});

// Leaving or losing the last connection frees the seat for other players. A host whose room closes when they leave gets
// a minute to come back before it closes.
export const on_disconnect = db.clientDisconnected(ctx => {
  if (ctx.connectionId) ctx.db.live_connection.connection.delete(ctx.connectionId.toHexString());
  const identity = ctx.sender.toHexString();
  for (const other of ctx.db.live_connection.iter()) if (other.identity === identity) return;
  ctx.db.cursor.identity.delete(identity);
  const member = ctx.db.membership.identity.find(ctx.sender);
  const current = member && ctx.db.room.code.find(member.code);
  if (!current) return;
  if (closesOnLeave(ctx, current.code, identity) && !ctx.db.room_closing.code.find(current.code)) {
    ctx.db.room_closing.insert({ scheduledId: 0n, scheduledAt: ScheduleAt.time(ctx.timestamp.microsSinceUnixEpoch + CLOSE_AFTER_LOST_MICROS), code: current.code });
  }
  try {
    const project = projectSchema.parse(JSON.parse(current.state));
    if (!project.players.some(p => p.owner === identity)) return;
    releaseSeats(project, identity);
    ctx.db.room.code.update({ ...current, state: JSON.stringify(project), revision: current.revision + 1 });
  } catch { /* A room that cannot be parsed is left untouched. */ }
});

// AI tools reach a room over HTTP with its access key (?key=… or Authorization: Bearer …): MCP at /route/mcp, which most AI
// providers' connectors speak (answered with plain JSON; these routes can't stream, which MCP allows), and the same tools as
// a JSON API at /route/api/<tool>, described at /route/openapi (route paths can't have dots). Each request runs in one transaction: a tool that fails
// leaves the room as it was.
const NO_ROOM = 'This key doesn’t open a room. In Stoliki, the room’s host turns on AI access in the live room dialog and copies the address (it includes the key).';
const REQUEST_LIMIT = 16 * 1024 * 1024;
const reply = ({ status, body }: HttpReply, headers: Record<string, string> = {}) => new SyncResponse(body === undefined ? null : JSON.stringify(body),
  { status, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), 'access-control-allow-origin': '*', ...headers } });
const keyOf = (req: Request) => {
  const query = /[?&]key=([^&#]*)/.exec(req.uri)?.[1];
  if (query) { try { return decodeURIComponent(query); } catch { return query; } }
  return (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
};
/** The public address of these routes, as the client reached them (maincloud sits behind a proxy). */
function routesBase(req: Request) {
  const uri = /^(https?):\/\/([^/]+)(\/[^?#]*)/.exec(req.uri);
  const proto = req.headers.get('x-forwarded-proto') ?? uri?.[1] ?? 'https';
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? uri?.[2] ?? '';
  const path = (uri?.[3] ?? '').replace(/\/route\/.*$/, '/route');
  return `${proto}://${host}${path}`;
}
function agentCall(ctx: HandlerContext<InferSchema<typeof db>>, key: string) {
  let seeds = 0;
  const context: AgentContext = {
    id: prefix => `${prefix}-${ctx.newUuidV4().toString().replace(/-/g, '').slice(0, 12)}`,
    seed: () => Number((ctx.timestamp.microsSinceUnixEpoch + BigInt(++seeds) * 7919n) % 2147483647n),
  };
  return (name: string, input: unknown) => withIds(ctx, () => {
    if (!agentToolNeedsRoom(name)) return runAgentTool(name, input, undefined, context).result;
    return ctx.withTx(tx => {
      const access = key ? tx.db.room_agent.key.find(key) : undefined;
      if (!access) throw new AgentError(NO_ROOM);
      const current = tx.db.room.code.find(access.code);
      if (!current) throw new AgentError('That room is closed.');
      const parsed = projectSchema.parse(JSON.parse(current.state));
      const project = validateProject(upgradeLegacyArtworkProject(parsed));
      const saved = tx.db.playground_history.code.find(access.code);
      const history = project !== parsed ? { entries: [], notice: migrationNotice } : saved ? playgroundHistorySchema.parse(JSON.parse(saved.history)) : emptyPlaygroundHistory();
      const request = tx.db.room_save.code.find(access.code);
      const outcome = runAgentTool(name, input, { project, history, ...(request ? { save: saveStatus(request) } : {}) }, context);
      if (outcome.state) saveRoom(tx, access.code, current.revision, outcome.state);
      if (outcome.save !== undefined) {
        const row = { code: access.code, id: context.id('save'), name: outcome.save, requestedAt: tx.timestamp, savedAt: undefined, result: '' };
        if (request) tx.db.room_save.code.update(row); else tx.db.room_save.insert(row);
      }
      return outcome.result;
    });
  });
}
/** A save request as get_state shows it. */
function saveStatus(request: { name: string; requestedAt: { toDate: () => Date }; savedAt?: { toDate: () => Date }; result: string }): SaveStatus {
  return { name: request.name, requestedAt: request.requestedAt.toDate().toISOString(),
    ...(request.savedAt ? { savedAt: request.savedAt.toDate().toISOString(), result: request.result } : {}) };
}
/**
 * The module's runtime has no crypto, and templates name what they make with crypto.randomUUID(): while a request runs,
 * that comes from the request's own UUIDs.
 */
function withIds<T>(ctx: HandlerContext<InferSchema<typeof db>>, run: () => T): T {
  const global = globalThis as { crypto?: { randomUUID?: () => string } };
  if (global.crypto?.randomUUID) return run();
  const previous = global.crypto;
  global.crypto = { ...previous, randomUUID: () => ctx.newUuidV4().toString() };
  try { return run(); } finally { global.crypto = previous; }
}
/** Saves a room's project and history after AI tools changed them, as dispatch does for players. */
function saveRoom(ctx: Ctx, code: string, revision: number, { project, history }: AgentState) {
  const historyRow = { code, history: JSON.stringify(history) };
  if (ctx.db.playground_history.code.find(code)) ctx.db.playground_history.code.update(historyRow); else ctx.db.playground_history.insert(historyRow);
  ctx.db.room.code.update({ code, state: JSON.stringify(project), revision: revision + 1 });
  syncUpdates(ctx, code, project);
  const info = ctx.db.room_info.code.find(code);
  if (info && info.name !== project.name) ctx.db.room_info.code.update({ ...info, name: project.name });
}
const guarded = (handle: () => SyncResponse) => {
  try { return handle(); }
  catch (error) { return reply({ status: 500, body: { error: error instanceof Error ? error.message : 'Something went wrong.' } }); }
};
export const agent_mcp = db.httpHandler((ctx, req) => guarded(() => {
  if (req.method !== 'POST') return reply({ status: 405, body: { error: 'Send MCP JSON-RPC messages with POST (this server has no event stream).' } }, { allow: 'POST' });
  const raw = req.text();
  if (raw.length > REQUEST_LIMIT) return reply({ status: 413, body: { error: 'That request is too large.' } });
  return reply(mcpReply(raw, agentCall(ctx, keyOf(req))));
}));
export const agent_api = db.httpHandler((ctx, req) => guarded(() => {
  if (req.method !== 'POST') return reply({ status: 405, body: { error: 'POST the tool\'s input as JSON.' } }, { allow: 'POST' });
  const raw = req.text();
  if (raw.length > REQUEST_LIMIT) return reply({ status: 413, body: { error: 'That request is too large.' } });
  const name = /\/route\/api\/([A-Za-z_]+)/.exec(req.uri)?.[1] ?? '';
  return reply(apiReply(name, raw, agentCall(ctx, keyOf(req))));
}));
export const agent_openapi = db.httpHandler((_ctx, req) => guarded(() => reply({ status: 200, body: openApiSpec(routesBase(req)) })));

/**
 * A pastebin paste's raw file, for the Tabletop Simulator import (src/pastebin.ts): many mods keep their 3D models' meshes
 * as pastes, and pastebin doesn't let other sites read them, so a browser can't. It reads only pastebin's raw files, given
 * by any address of the paste (?url=…), up to PASTEBIN_LIMIT, and answers with the text for any site to read.
 */
export const pastebin_file = db.httpHandler((ctx, req) => guarded(() => {
  const query = /[?&]url=([^&#]*)/.exec(req.uri)?.[1] ?? '';
  let address = '';
  try { address = decodeURIComponent(query); } catch { /* not an address */ }
  const raw = pastebinRaw(address);
  if (!raw) return reply({ status: 400, body: { error: 'Give a pastebin.com paste\'s address as ?url=.' } });
  const response = ctx.http.fetch(raw, { headers: { accept: 'text/plain' } });
  if (response.status !== 200) return reply({ status: response.status === 404 ? 404 : 502, body: { error: `pastebin.com answered ${response.status}.` } });
  const text = response.text();
  if (text.length > PASTEBIN_LIMIT) return reply({ status: 413, body: { error: 'That paste is too large.' } });
  return new SyncResponse(text, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=86400' } });
}));
export const agent_routes = db.httpRouter(AGENT_TOOLS.reduce((router, tool) => router.post(`/api/${tool.name}`, agent_api),
  new Router().any('/mcp', agent_mcp).get('/openapi', agent_openapi).get('/pastebin', pastebin_file)));
