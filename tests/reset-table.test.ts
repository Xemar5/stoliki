import { describe, expect, it } from 'vitest';
import { applyCommand, validateProject, type Command, type Project } from '../src/domain';
import { applyPlaygroundCommand, emptyPlaygroundHistory, redoPlayground, undoPlayground } from '../src/playgroundHistory';
import { gameMasterOnly } from '../src/tableRules';
import { starterTable } from './fixtures';

/** The resetTable command that puts a saved table back. */
const resetTo = (saved: Project): Command => ({ type: 'resetTable', table: {
  instances: saved.instances, ...saved.stacks ? { stacks: saved.stacks } : {}, ...saved.groups ? { groups: saved.groups } : {},
  ...saved.memory ? { memory: saved.memory } : {}, settings: saved.settings, turnSeat: saved.players[saved.settings.turn]?.id,
} });
const table = (p: Project) => ({ instances: p.instances, stacks: p.stacks, memory: p.memory, settings: p.settings, groups: p.groups });

describe('resetting the table', () => {
  it('puts back the saved pieces, stacks, memory and settings as one undo step, keeping designs and seats', () => {
    const start: Project = { ...starterTable(), memory: { round: 1 }, settings: { ...starterTable().settings, turns: true, turn: 1 } };
    const deck = start.instances.find(item => item.stack)!.stack!;
    // As tables are once played: the persistent stack knows its piece.
    const raw = validateProject({ ...start, stacks: [{ id: deck, tag: '', x: 600, y: 400, rotation: 0 }] });
    const saved = applyCommand(raw, resetTo(raw));
    // Played on: a piece moved, the deck no longer persistent, memory changed, a seat renamed, the turn passed.
    let played = applyCommand(saved, { type: 'move', ids: [saved.instances[1].id], patch: { x: 50, y: 60 } });
    played = { ...played, stacks: undefined, memory: { round: 4, score: 9 }, settings: { ...played.settings, turn: 0 },
      players: played.players.map((seat, n) => n === 0 ? { ...seat, name: 'Ada' } : seat) };
    const state = applyPlaygroundCommand(played, emptyPlaygroundHistory(), resetTo(saved), 'player-1');
    expect(table(state.project)).toEqual(table(saved));
    expect(state.project.players[0].name).toBe('Ada');
    expect(state.project.components).toBe(played.components);
    expect(state.history.entries).toHaveLength(1);
    // Undo goes back to the table as it was played, persistent stacks too; redo resets it again.
    const undone = undoPlayground(state.project, state.history);
    expect(table(undone.project)).toEqual(table(played));
    const redone = redoPlayground(undone.project, undone.history);
    expect(table(redone.project)).toEqual(table(saved));
  });

  it('gives the turn to the seat that had it, and refuses saves the table can no longer hold', () => {
    const saved: Project = { ...starterTable(), settings: { ...starterTable().settings, turns: true, turn: 1 } };
    // The seats were reordered since: the turn follows the seat, not its place.
    const reordered = { ...saved, players: [...saved.players].reverse() };
    expect(applyCommand(reordered, resetTo(saved)).settings.turn).toBe(0);
    const gone = { ...saved, components: saved.components.filter(component => component.id !== saved.instances[0].componentId) };
    gone.instances = gone.instances.filter(item => gone.components.some(component => component.id === item.componentId));
    expect(() => applyCommand(gone, resetTo(saved))).toThrow(/no longer in the project/);
    // Only the host and game masters reset a live table.
    expect(gameMasterOnly(saved, resetTo(saved))).toBe('reset the table');
  });
});
