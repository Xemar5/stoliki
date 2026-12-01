import { describe, expect, it } from 'vitest';
import { applyCommand, upgradeBagContents, validateProject, type Component, type Project } from '../src/domain';
import { parseArchive } from '../src/storage';
import { starterTable } from './fixtures';

/** The starter table with a bag component ("Pouch") and, optionally, an infinite one handing out the amber token. */
function withBags(): { project: Project; pouch: Component; spring: Component } {
  const project = starterTable();
  const [card, token, , die] = project.components;
  const bagComponent = (name: string, extra: Partial<Component> = {}): Component => ({ ...card, id: `bag-${name.toLowerCase()}`, name, kind: 'bag', width: 120, height: 140,
    csv: '', rows: [], flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, front: [], back: [], ...extra });
  const pouch = bagComponent('Pouch');
  const spring = bagComponent('Spring', { bag: { infinite: { componentId: token.id, row: 0 } } });
  void die;
  return { project: { ...project, components: [...project.components, pouch, spring] }, pouch, spring };
}
const members = (p: Project, stack: string) => p.instances.filter(i => i.stack === stack).sort((a, b) => a.order - b.order);

describe('bags', () => {
  it('go on the table as bags, never as pieces', () => {
    const { project, pouch } = withBags();
    const placed = applyCommand(project, { type: 'addBag', stackId: 'bag-1', componentId: pouch.id, x: 300, y: 200 }, 'player-1');
    expect(placed.stacks).toEqual([{ id: 'bag-1', tag: '', x: 300, y: 200, rotation: 0, scale: 1, bag: pouch.id }]);
    expect(() => applyCommand(project, { type: 'addBag', stackId: 'bag-2', componentId: project.components[0].id, x: 0, y: 0 })).toThrow(/Only bag components/);
    expect(() => applyCommand(project, { type: 'spawn', instances: [{ id: 'x', componentId: pouch.id, row: 0, x: 0, y: 0, rotation: 0, scale: 1, flipped: false, holder: null, stack: null, order: 0, locked: false }] }))
      .toThrow(/Bags go on the table as bags/);
  });

  it('take stackable pieces, shuffled in the same way on every device', () => {
    const { project, pouch } = withBags();
    let p = applyCommand(project, { type: 'addBag', stackId: 'bag-1', componentId: pouch.id, x: 300, y: 200 }, 'player-1');
    const stackable = (id: string) => project.components.find(c => c.id === p.instances.find(i => i.id === id)!.componentId)!.stackable;
    const loose = p.instances.filter(i => !i.stack).map(i => i.id).filter(stackable);
    // Like any stack, a bag refuses what can't be stacked (the die).
    const die = p.instances.find(i => i.componentId === project.components[3].id)!;
    expect(() => applyCommand(p, { type: 'dropIntoStack', ids: [die.id], stackId: 'bag-1' }, 'player-1')).toThrow(/can't be stacked/);
    p = applyCommand(p, { type: 'dropIntoStack', ids: loose, stackId: 'bag-1' }, 'player-1');
    const order = members(p, 'bag-1').map(i => i.id);
    expect(order).toHaveLength(loose.length);
    expect(order).not.toEqual(loose);
    expect(new Set(order)).toEqual(new Set(loose));
    expect(members(applyCommand(applyCommand(project, { type: 'addBag', stackId: 'bag-1', componentId: pouch.id, x: 300, y: 200 }, 'player-1'),
      { type: 'dropIntoStack', ids: loose, stackId: 'bag-1' }, 'player-1'), 'bag-1').map(i => i.id)).toEqual(order);
    // The bag keeps its own turn and size; its place follows its pieces.
    expect(p.stacks![0]).toMatchObject({ rotation: 0, scale: 1, x: 300, y: 200 });
  });

  it('when infinite, always hold one copy of their piece: taking it leaves another, and copies put back are absorbed', () => {
    const { project, spring } = withBags();
    let p = applyCommand(project, { type: 'addBag', stackId: 'spring-1', componentId: spring.id, x: 500, y: 200 }, 'player-1');
    const token = project.components[1];
    expect(members(p, 'spring-1').map(i => [i.id, i.componentId, i.row])).toEqual([['spring-1-1', token.id, 0]]);
    p = applyCommand(p, { type: 'extractMove', id: 'spring-1-1', x: 700, y: 700 }, 'player-1');
    expect(p.instances.find(i => i.id === 'spring-1-1')).toMatchObject({ stack: null, x: 700, y: 700 });
    expect(members(p, 'spring-1').map(i => i.id)).toEqual(['spring-1-2']);
    p = applyCommand(p, { type: 'dropIntoStack', ids: ['spring-1-1'], stackId: 'spring-1' }, 'player-1');
    expect(p.instances.some(i => i.id === 'spring-1-1')).toBe(false);
    expect(members(p, 'spring-1')).toHaveLength(1);
    const card = p.instances.find(i => i.componentId === project.components[0].id && !i.stack)!;
    expect(() => applyCommand(p, { type: 'dropIntoStack', ids: [card.id], stackId: 'spring-1' }, 'player-1')).toThrow(/only takes back Amber/);
    expect(() => applyCommand(p, { type: 'removeComponent', id: token.id })).toThrow(/hands out this component/);
  });

  it('still load from saves made when bags took any piece: what they hold and hand out becomes stackable', () => {
    const { project, pouch, spring } = withBags();
    const [, token, , die] = project.components;
    const dieId = project.instances.find(i => i.componentId === die.id)!.id;
    // Before the rule: the die in the pouch, and the spring handing out a token that didn't stack.
    const old: Project = { ...project,
      components: project.components.map(c => c.id === token.id ? { ...c, stackable: false } : c),
      instances: project.instances.map(i => i.id === dieId ? { ...i, stack: 'bag-1', order: 0, x: 300, y: 200 } : i),
      stacks: [{ id: 'bag-1', tag: '', x: 300, y: 200, rotation: 0, scale: 1, bag: pouch.id }] };
    expect(() => validateProject(old)).toThrow();
    const archive = parseArchive(JSON.stringify({ format: 'tablecraft', version: 1, projects: [old] }));
    const loaded = archive.projects[0];
    expect(loaded.components.find(c => c.id === die.id)!.stackable).toBe(true);
    expect(loaded.components.find(c => c.id === token.id)!.stackable).toBe(true);
    expect(loaded.components.find(c => c.id === spring.id)!.stackable).toBe(false);
    // Projects that need nothing come back as they were.
    expect(upgradeBagContents(project)).toBe(project);
  });

  it('empty out where they stood when their component is deleted', () => {
    const { project, pouch } = withBags();
    let p = applyCommand(project, { type: 'addBag', stackId: 'bag-1', componentId: pouch.id, x: 300, y: 200 }, 'player-1');
    const token = p.instances.find(i => i.componentId === project.components[1].id && !i.stack)!;
    p = applyCommand(p, { type: 'dropIntoStack', ids: [token.id], stackId: 'bag-1' }, 'player-1');
    p = applyCommand(p, { type: 'removeComponent', id: pouch.id });
    expect(p.stacks ?? []).toEqual([]);
    expect(p.instances.find(i => i.id === token.id)).toMatchObject({ stack: null, x: 300, y: 200 });
  });
});
