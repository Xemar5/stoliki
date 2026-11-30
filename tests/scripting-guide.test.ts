import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyCommand, type Project } from '../src/domain';
import { SCRIPT_API, SCRIPT_HANDLERS } from '../src/scripting';
import { GUIDE_EXAMPLES, scriptingGuide } from '../src/scriptingGuide';
import { templateBundle } from '../src/templates';
import { wildwoodProject } from '../src/wildwood';

const errors = (project: Project) => (project.scriptLog ?? []).filter(line => line.level === 'error').map(line => line.text);
let seed = 1;
const as = (project: Project, command: Parameters<typeof applyCommand>[1]) => applyCommand(project, command, 'player-1');

describe('the scripting guide', () => {
  it('is current: docs/scripting.md is what npm run docs:scripting writes', () => {
    const file = readFileSync(new URL('../docs/scripting.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(file, 'Run npm run docs:scripting').toBe(scriptingGuide());
  });

  it('documents every event and every part of the game API', () => {
    const guide = scriptingGuide();
    for (const entry of [...SCRIPT_HANDLERS, ...SCRIPT_API]) expect(guide, entry.name).toContain(`\`${entry.name}${entry.args}\``);
    expect(guide).not.toContain('### Other');
  });

  for (const example of GUIDE_EXAMPLES) {
    it(`runs its example “${example.title}” without errors`, () => {
      let project = wildwoodProject();
      for (const need of example.needs ?? []) project = applyCommand(project, { type: 'component', component: { ...templateBundle(need.kind).root, name: need.name } });
      project = as(project, { type: 'script', script: { id: 'example', name: 'Example', source: example.source } });
      expect(errors(project)).toEqual([]);
      for (const step of example.run) project = as(project, { type: 'call', name: step.name, args: step.args as never ?? [], seed: seed++ });
      for (let n = 0; n < (example.ticks ?? 0); n++) project = applyCommand(project, { type: 'tick', dt: 1, seed: seed++ });
      expect(errors(project)).toEqual([]);
      const die = project.instances.find(item => project.components.find(component => component.id === item.componentId)?.kind === 'dice')!;
      if (example.title === 'A button that counts presses') expect(project.memory?.presses).toBe(2);
      if (example.title === 'Shuffle a deck and deal to every seat') {
        for (const seat of project.players) expect(project.instances.filter(item => item.holder === seat.id), seat.name).toHaveLength(2);
      }
      if (example.title === 'React to dice') {
        project = as(project, { type: 'roll', ids: [die.id], seed: seed++ });
        expect(errors(project)).toEqual([]);
      }
      if (example.title === 'Keep the turn until the player has rolled') {
        project = as(project, { type: 'settings', patch: { turns: true, turn: 0 } });
        project = as(project, { type: 'endTurn' });
        expect(project.settings.turnLock).toBe('Roll the dice first.');
        project = applyCommand(project, { type: 'roll', ids: [die.id], seed: seed++ }, project.players[project.settings.turn].id);
        expect(project.settings.turnLock).toBeUndefined();
        expect(errors(project)).toEqual([]);
      }
      if (example.title === 'Ask with a popup') expect(project.popups?.map(popup => popup.to)).toEqual([['player-1']]);
      if (example.title === 'A timer') expect(project.memory?.timer).toBe(28);
    });
  }
});
