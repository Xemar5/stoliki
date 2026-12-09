import { z } from 'zod';
import { gridSchema } from './grids';
import { applyCommand, commandSchema, instanceSchema, memorySchema, persistentStackSchema, pieceGroupSchema, projectSchema, undoBaseOf, upgradeGroups, validateProject, type Command, type Project } from './domain';

export const PLAYGROUND_HISTORY_LIMIT = 50;
const seatPresentation = z.object({
  id: z.string(), name: z.string(), color: z.string(), x: z.number(), y: z.number(), rotation: z.number(),
});
const entrySchema = z.object({
  instances: z.array(instanceSchema),
  settings: projectSchema.shape.settings,
  /** Older entries: Pieces-panel groups (empty pieces now, see upgradeGroups); omitted when the table had none. */
  groups: z.array(pieceGroupSchema).optional(),
  /** Script memory (null when empty). Entries recorded before scripting have none, and undo keeps memory as it is. */
  memory: memorySchema.nullable().optional(),
  /** Grid layers (null: the table had the grid from its settings). Entries from before grid layers have none, and undo keeps grids as they are. */
  grids: z.array(gridSchema).nullable().optional(),
  /** Persistent stacks, recorded only by a table reset (null: there were none); other entries keep them as they are. */
  stacks: z.array(persistentStackSchema).nullable().optional(),
  seat: seatPresentation.optional(),
  /** The seat whose turn it was: undo gives the turn back to that seat, even when the seats have been reordered since. */
  turnSeat: z.string().optional(),
  /** The seats in turn order, recorded only when the action rearranged them (game.setTurnOrder); undo puts them back. */
  order: z.array(z.string()).optional(),
  /**
   * Set (to the acting seat, '' for none) while the entry is still taking in that seat's commands as one undo step:
   * taking a piece off a stack opens it, and the drop that ends the drag closes it (see applyPlaygroundCommand).
   */
  open: z.string().optional(),
});
type Entry = z.infer<typeof entrySchema>;
export const playgroundHistorySchema = z.object({
  entries: z.array(entrySchema).max(PLAYGROUND_HISTORY_LIMIT),
  /** States undo went back from, newest last; redo returns to them. Any new action clears them. */
  redo: z.array(entrySchema).max(PLAYGROUND_HISTORY_LIMIT).optional(),
  notice: z.string().default(''),
});
export type PlaygroundHistory = z.infer<typeof playgroundHistorySchema>;
export const emptyPlaygroundHistory = (): PlaygroundHistory => ({ entries: [], notice: '' });

// Designs are the bulk of a project; skip serializing them when a command kept the same component objects.
// Script runs that only logged (or kept every change out of undo) leave nothing to undo.
const scriptCommands = new Set<Command['type']>(['call', 'tick', 'interact', 'script', 'removeScript', 'reorderScripts', 'reloadScripts', 'clearScriptLog']);
const sameTable = (a: Project, b: Project) => a.instances === b.instances && a.settings === b.settings && a.groups === b.groups && a.memory === b.memory && a.grids === b.grids ||
  JSON.stringify([a.instances, a.settings, a.groups, a.memory, a.grids]) === JSON.stringify([b.instances, b.settings, b.groups, b.memory, b.grids]);
// Seat order is outside undo when the Players list rearranges it, but a script's game.setTurnOrder is part of its action.
const seatOrder = (p: Project) => p.players.map(player => player.id);
const sameOrder = (a: Project, b: Project) => a.players === b.players || JSON.stringify(seatOrder(a)) === JSON.stringify(seatOrder(b));
const turnHolder = (p: Project) => p.players.length ? p.players[p.settings.turn % p.players.length].id : undefined;
const sameProject = (a: Project, b: Project) => (a.components === b.components || JSON.stringify(a.components) === JSON.stringify(b.components)) &&
  JSON.stringify({ ...a, components: [] }) === JSON.stringify({ ...b, components: [] });

/** History contains tabletop state, never designs, seat identities or ownership. */
export function applyPlaygroundCommand(
  project: Project, history: PlaygroundHistory, raw: Command, actor?: string,
): { project: Project; history: PlaygroundHistory } {
  const command = commandSchema.parse(raw);
  const next = applyCommand(project, command, actor);
  const last = history.entries.at(-1);
  const openForActor = last?.open !== undefined && last.open === (actor ?? '');
  // A live input field edit (see src/inputFields.ts) is one undo step from the value before the field was pressed: its
  // changes keep the step open, and its last (or Escape's revert) closes it, dropping it when nothing changed in the end.
  if (command.type === 'input' && openForActor && !command.open) {
    const { open: _, ...closed } = last!;
    const unchanged = JSON.stringify([closed.instances, closed.memory ?? null]) === JSON.stringify([next.instances, next.memory ?? null]);
    return { project: next, history: { entries: unchanged ? history.entries.slice(0, -1) : [...history.entries.slice(0, -1), closed], notice: '' } };
  }
  if (sameProject(project, next)) return { project: next, history };
  if (command.type === 'component' || command.type === 'removeComponent' || command.type === 'addComponents' || command.type === 'syncLinkedComponents') {
    return { project: next, history: { entries: [], notice: 'Undo history cleared because component designs changed.' } };
  }
  // Seat identities are session infrastructure. Never remove a seat through undo.
  if (command.type === 'player' && !project.players.some(player => player.id === command.player.id)) {
    return { project: next, history: { entries: [], notice: 'Undo history cleared because a seat was added.' } };
  }
  if (command.type === 'removePlayer') return { project: next, history: { entries: [], notice: 'Undo history cleared because a seat was removed.' } };
  // Popups open and close outside undo, like pings (entries don't record them, so undo leaves them as they are), and so
  // do converters, which change how designs look, not the table.
  if (['rename', 'reorderComponent', 'handSettings', 'reorderPlayers', 'ping', 'openPopup', 'closePopup', 'converter', 'removeConverter'].includes(command.type)) return { project: next, history };
  // A turn pass waiting to be taken is outside undo too: asking for one, or declining it, is no undo step (taking it is).
  if (command.type === 'passTurn' || command.type === 'answerPass' && !command.accept) return { project: next, history };
  // A script may keep some changes out of undo: undo then goes back to its base rather than to the table before.
  const base = undoBaseOf(next) ?? project;
  if ((base !== project || scriptCommands.has(command.type)) && sameTable(base, next) && sameOrder(base, next)) return { project: next, history };
  // Dragging a piece off a stack takes it off at once (extractMove) and drops it when the drag ends, so its entry stays
  // open for the same seat: the raise as it's let go keeps it open, and the drop (moving, stacking, going into a hand)
  // joins it and closes it. Undo then puts the piece straight back on its stack.
  if (openForActor) {
    const keepOpen = command.type === 'front' || command.type === 'input' && command.open;
    const entries = keepOpen ? history.entries : [...history.entries.slice(0, -1), (({ open: _, ...closed }) => closed)(last!)];
    return { project: next, history: { entries, notice: '' } };
  }
  const player = command.type === 'player' ? project.players.find(player => player.id === command.player.id) : undefined;
  const entry = entrySchema.parse({
    instances: base.instances, settings: base.settings, ...(base.groups?.length ? { groups: base.groups } : {}), memory: base.memory ?? null, grids: base.grids ?? null,
    seat: player && { id: player.id, name: player.name, color: player.color, x: player.x, y: player.y, rotation: player.rotation },
    turnSeat: turnHolder(base), ...(sameOrder(base, next) ? {} : { order: seatOrder(base) }),
    ...(command.type === 'resetTable' ? { stacks: base.stacks ?? null } : {}),
    ...(command.type === 'extractMove' || command.type === 'input' && command.open ? { open: actor ?? '' } : {}),
  });
  return {
    project: next,
    history: { entries: [...history.entries, entry].slice(-PLAYGROUND_HISTORY_LIMIT), notice: '' },
  };
}

/**
 * The reversible tabletop state of a project, as a history entry (with a seat's presentation when one is given, the
 * seat order when `order`, and the persistent stacks when `stacks`).
 */
function snapshot(project: Project, seatId?: string, order = false, stacks = false): Entry {
  const player = seatId ? project.players.find(player => player.id === seatId) : undefined;
  return entrySchema.parse({
    instances: project.instances, settings: project.settings, ...(project.groups?.length ? { groups: project.groups } : {}),
    memory: project.memory ?? null, grids: project.grids ?? null,
    seat: player && { id: player.id, name: player.name, color: player.color, x: player.x, y: player.y, rotation: player.rotation },
    turnSeat: turnHolder(project), ...(order ? { order: seatOrder(project) } : {}), ...(stacks ? { stacks: project.stacks ?? null } : {}),
  });
}

/** A project with an entry's tabletop state put back (designs, seat identities and ownership stay as they are). */
function restore(project: Project, entry: Entry): Project {
  if (entry.seat && !project.players.some(player => player.id === entry.seat!.id)) throw new Error('Seat no longer exists.');
  const players = project.players.map(player => player.id === entry.seat?.id ? { ...player, ...entry.seat } : player);
  if (entry.order) {
    // Seats the entry doesn't know keep their order after the others.
    const rank = new Map(entry.order.map((id, index) => [id, index]));
    const at = (id: string) => rank.get(id) ?? rank.size + project.players.findIndex(player => player.id === id);
    players.sort((a, b) => at(a.id) - at(b.id));
  }
  const turn = entry.turnSeat ? players.findIndex(player => player.id === entry.turnSeat) : -1;
  // Undo never touches designs, so keep the current component objects (validateProject still checks them).
  // Entries with groups were recorded before groups became empty pieces (see upgradeGroups).
  return validateProject(upgradeGroups({ ...projectSchema.omit({ components: true }).parse({
    ...project, instances: entry.instances, settings: turn >= 0 ? { ...entry.settings, turn } : entry.settings, groups: entry.groups?.length ? entry.groups : undefined,
    ...(entry.memory !== undefined ? { memory: entry.memory ?? undefined } : {}),
    ...(entry.grids !== undefined ? { grids: entry.grids ?? undefined } : {}),
    ...(entry.stacks !== undefined ? { stacks: entry.stacks ?? undefined } : {}),
    players,
  }), components: project.components }));
}

/** Merge only reversible tabletop state into the CURRENT project, then validate. */
export function undoPlayground(
  project: Project, history: PlaygroundHistory,
): { project: Project; history: PlaygroundHistory; undone: boolean } {
  const entry = history.entries.at(-1);
  if (!entry) return { project, history, undone: false };
  try {
    const next = restore(project, entry);
    // Redo comes back to the table as it is now.
    const redo = [...history.redo ?? [], snapshot(project, entry.seat?.id, !!entry.order, entry.stacks !== undefined)].slice(-PLAYGROUND_HISTORY_LIMIT);
    return { project: next, history: { entries: history.entries.slice(0, -1), redo, notice: '' }, undone: true };
  } catch (error) {
    // Do not repeatedly offer a broken inverse, or partially restore an invalid table.
    const reason = error instanceof Error ? ` ${error.message}` : '';
    return { project, history: { entries: [], notice: `Undo history cleared because the table is no longer compatible.${reason}` }, undone: false };
  }
}

/** Returns to the state the latest undo went back from, and makes it undoable again. */
export function redoPlayground(
  project: Project, history: PlaygroundHistory,
): { project: Project; history: PlaygroundHistory; redone: boolean } {
  const entry = history.redo?.at(-1);
  if (!entry) return { project, history, redone: false };
  try {
    const next = restore(project, entry);
    const entries = [...history.entries, snapshot(project, entry.seat?.id, !!entry.order, entry.stacks !== undefined)].slice(-PLAYGROUND_HISTORY_LIMIT);
    return { project: next, history: { entries, redo: history.redo!.slice(0, -1), notice: '' }, redone: true };
  } catch (error) {
    const reason = error instanceof Error ? ` ${error.message}` : '';
    return { project, history: { entries: history.entries, redo: [], notice: `Redo history cleared because the table is no longer compatible.${reason}` }, redone: false };
  }
}
