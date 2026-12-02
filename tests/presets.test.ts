import { describe, expect, it } from 'vitest';
import { applyCommand, makeInstance, validateProject, type Project } from '../src/domain';
import { flattenMemory, pieceMemoryFields } from '../src/memoryBindings';
import { planPreset, TABLE_BUTTONS_SCRIPT } from '../src/presets';
import { scriptFunctions } from '../src/scripting';
import { starterTable } from './fixtures';

/** Adds what a preset plan says to, as App does. */
function add(p: Project, kind: Parameters<typeof planPreset>[1]) {
  const plan = planPreset(p, kind);
  let next = plan.components.length ? applyCommand(p, { type: 'addComponents', components: plan.components }) : p;
  if (plan.script) next = applyCommand(next, { type: 'script', script: plan.script });
  return { plan, next };
}

describe('predefined components', () => {
  it('add their parts once, sharing the button plate and the Table buttons script', () => {
    const { plan: counter, next } = add(starterTable(), 'counter');
    expect(counter.components.map(item => [item.preset, item.kind])).toEqual([['button-plate', 'artwork'], ['counter', 'button']]);
    expect(counter.root).toBe(counter.components[1].id);
    // The counter nests the plate it was added with.
    expect(counter.components[1].front.find(node => node.type === 'component')?.componentId).toBe(counter.components[0].id);
    expect(counter.script).toMatchObject({ name: TABLE_BUTTONS_SCRIPT.name, preset: TABLE_BUTTONS_SCRIPT.preset });
    expect(counter.reused).toEqual([]);
    expect(() => validateProject(next)).not.toThrow();

    // Another preset reuses the plate (even renamed) and adds its function to the same script.
    const renamed = applyCommand(next, { type: 'component', component: { ...counter.components[0], name: 'Green plate' } });
    const { plan: endTurn, next: both } = add(renamed, 'end-turn');
    expect(endTurn.components.map(item => item.preset)).toEqual(['end-turn']);
    expect(endTurn.components[0].front.find(node => node.type === 'component')?.componentId).toBe(counter.components[0].id);
    expect(endTurn.reused).toEqual(['Green plate']);
    expect(endTurn.script?.id).toBe(counter.script!.id);
    expect(both.scripts).toHaveLength(1);
    expect(scriptFunctions(both.scripts)).toEqual(expect.arrayContaining(['counterPress', 'endTurnPress']));

    // Adding one again adds nothing: it's opened instead.
    const again = planPreset(both, 'counter');
    expect(again).toMatchObject({ root: counter.root, components: [], script: undefined });
    expect(again.reused).toEqual(['Counter', 'Table buttons']);
  });

  it('give the script back a function it lost, and keep clear of a script of the same name', () => {
    let p = starterTable();
    p = applyCommand(p, { type: 'script', script: { id: 'mine', name: 'Table buttons', source: '-- my own\n' } });
    const { plan, next } = add(p, 'roll-dice');
    expect(plan.script).toMatchObject({ name: 'Table buttons 2', preset: 'table-buttons' });
    const script = next.scripts!.find(item => item.preset)!;
    const stripped = applyCommand(next, { type: 'script', script: { ...script, source: '-- emptied\n' } });
    const restored = planPreset(stripped, 'roll-dice');
    expect(restored.components).toEqual([]);
    expect(restored.script!.source).toMatch(/^-- emptied\n\n-- Roll dice[\s\S]*function rollDicePress/);
  });

  it('count up and down for each counter piece on its own', () => {
    const { plan, next } = add(starterTable(), 'counter');
    let p = applyCommand(next, { type: 'spawn', instances: [{ ...makeInstance(plan.root), id: 'one' }, { ...makeInstance(plan.root, 0, 900), id: 'two' }] });
    const press = (piece: string, area?: string) => applyCommand(p, { type: 'call', name: 'counterPress', piece, args: area ? [`${area} sign`, [area, `${area} sign`]] : [], seed: 1 }, 'player-1');
    p = press('one', 'Plus'); p = press('one', 'Plus'); p = press('two', 'Minus'); p = press('one', 'Minus'); p = press('one');
    expect((p.scriptLog ?? []).filter(line => line.level === 'error')).toEqual([]);
    expect(p.memory).toEqual({ pieces: { one: { value: 1 }, two: { value: -1 } } });
    // Its Value layer shows {{piece.value}}: each piece's own.
    const fields = flattenMemory(p.memory);
    expect(pieceMemoryFields(fields, 'one')).toMatchObject({ 'piece.value': '1' });
    expect(pieceMemoryFields(fields, 'two')).toMatchObject({ 'piece.value': '-1' });
    expect(pieceMemoryFields(fields, 'three')).toEqual({});
    expect(pieceMemoryFields(fields, undefined)).toEqual({});
  });
});
