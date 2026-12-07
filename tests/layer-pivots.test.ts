import { describe, expect, it } from 'vitest';
import { applyCommand, makeInstance, makeNode, type Component, type DesignNode, type Instance, type Project } from '../src/domain';
import { componentPivots, piecePivots } from '../src/pivots';
import { blankProject, template } from '../src/templates';

const card = (front: DesignNode[], patch: Partial<Component> = {}): Component => ({ ...template('card'), id: 'card', name: 'Card', width: 100, height: 200, front, back: [], ...patch });
const pivot = (name: string, x: number, y: number, parent: string | null = null) => makeNode('pivot', { id: `pivot-${name}-${x}-${y}`, name, x, y, parent });
const frame = (id: string, values: Partial<DesignNode>) => makeNode('frame', { id, name: id, ...values });
function table(components: Component[], instances: Partial<Instance>[] = []): Project {
  return { ...blankProject(), components, instances: instances.map((patch, n) => ({ ...makeInstance(patch.componentId ?? 'card', 0, 0, 0), id: `piece-${n}`, ...patch })) };
}
const at = (list: { x: number; y: number }[]) => list.map(({ x, y }) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);

describe('pivot layers', () => {
  it('sit at their X/Y in an absolute parent, turned with their frame', () => {
    const turned = frame('turned', { x: 50, y: 50, width: 40, height: 20, pivotX: .5, pivotY: .5, rotation: 90 });
    const c = card([pivot('Corner', 30, 40), turned, pivot('Tip', 40, 10, 'turned')]);
    const found = componentPivots(table([c]), c);
    expect(found.map(p => p.name)).toEqual(['Corner', 'Tip']);
    // The frame's box starts 20 left and 10 up of its X/Y; its right middle turns a quarter about its centre to below it.
    expect(at(found)).toEqual([[30, 40], [50, 70]]);
    expect(found[1].path).toEqual(['turned']);
  });

  it('follow a piece on the table as it lies, turns and scales', () => {
    const c = card([pivot('Corner', 30, 40)]);
    const project = table([c], [{ x: 500, y: 400 }, { x: 500, y: 400, rotation: 90 }, { x: 500, y: 400, scale: 2 }]);
    expect(project.instances.map(item => at(piecePivots(project, item))[0])).toEqual([[480, 340], [560, 380], [460, 280]]);
  });

  it('follow rows that wrap, with padding, gaps, margins, centred lines and Fill', () => {
    // A row 100 wide with 5 padding and 10 gaps holds two 30-wide children per line (90 inside); its height hugs its lines.
    const row = frame('row', { x: 0, y: 0, width: 100, height: 10, layout: 'row', wrap: true, gap: 10, padding: 5, align: 'center', heightMode: 'hug' });
    const kids = [20, 40, 20, 20].map((height, n) => frame(`kid${n}`, { parent: 'row', width: 30, height }));
    const marked = pivot('Mark', 15, 10, 'kid2');
    const below = frame('below', { x: 0, y: 0, width: 10, height: 10 });
    const column = frame('column', { x: 0, y: 0, width: 100, height: 200, layout: 'column', gap: 5 });
    const c = card([column, { ...row, parent: 'column' }, ...kids, marked, { ...below, parent: 'column' }, pivot('Under', 5, 5, 'below'),
      // Fill shares what a line leaves: 90 inside, less the 30-wide child and a 10 gap, leaves 50.
      frame('filler', { parent: 'column', width: 10, height: 10, layout: 'row', widthMode: 'fill', gap: 10 }),
      frame('fixed', { parent: 'filler', width: 30, height: 10 }), frame('grows', { parent: 'filler', width: 1, height: 10, widthMode: 'fill' }),
      pivot('End', 0, 0, 'grows')]);
    const found = componentPivots(table([c]), c);
    // The third child starts the second line (y 5 + 40 + 10 = 55): its pivot is 15 in, 10 down.
    // The row is 5 + 40 + 10 + 20 + 5 = 80 tall, so the next layer in the column starts at 85; the one after at 100.
    expect(Object.fromEntries(found.map(p => [p.name, at([p])[0]]))).toEqual({ Mark: [20, 65], Under: [5, 90], End: [40, 100] });
  });

  it('look inside nested components, fitted to their layers and with their own row, and skip hidden layers', () => {
    const icon: Component = { ...card([pivot('Socket', 50, 50), makeNode('frame', { id: 'hole', name: 'Hole', x: 0, y: 0, width: 100, height: 100,
      bindings: { visible: { value: '{{socket}}' } } }), pivot('Inside', 10, 10, 'hole')]), id: 'icon', name: 'Icon', width: 100, height: 100,
      rows: [{ socket: '' }, { socket: 'yes' }], csv: 'socket\n\nyes' };
    const nest = (id: string, row: number, x: number, fit: DesignNode['nestedFit']) => makeNode('component', { id, name: id, componentId: 'icon', dataSource: 'row', dataRow: row, nestedFit: fit, x, y: 0, width: 40, height: 20 });
    const c = card([nest('plain', 0, 0, 'stretch'), nest('socket', 1, 50, 'cover')]);
    const found = componentPivots(table([c, icon]), c);
    // Stretched: 100 × 100 into 40 × 20. Covered: scaled by 0.4 and centred, so 10 × 10 lands at 4 in from the
    // middle-cropped top (-10 + 4).
    expect(found.map(p => [p.name, ...at([p])[0], p.path.join('/')])).toEqual([
      ['Socket', 20, 10, 'plain'], ['Socket', 70, 10, 'socket'], ['Inside', 54, -6, 'socket/Hole'],
    ]);
  });

  it('have no place when it depends on text that hugs its words', () => {
    const c = card([frame('col', { width: 100, height: 200, layout: 'column' }), makeNode('text', { id: 'words', parent: 'col', name: 'Words', heightMode: 'hug' }),
      frame('after', { parent: 'col', width: 10, height: 10 }), pivot('Lost', 0, 0, 'after'), pivot('Kept', 1, 2)]);
    const found = componentPivots(table([c]), c);
    expect(found.find(p => p.name === 'Lost')?.unknown).toMatch(/hugs its text/);
    expect(found.find(p => p.name === 'Kept')).toMatchObject({ x: 1, y: 2 });
  });

  it('are read by scripts with game.pivots and game.pivot', () => {
    const c = card([pivot('Spot', 30, 40), pivot('Spot', 70, 40), pivot('Other', 0, 0)]);
    const scripted = applyCommand(table([c], [{ id: 'piece-0', x: 500, y: 400 }]), { type: 'script', script: { id: 'rules', name: 'Rules', source: `
      function read()
        local all = game.pivots("piece-0")
        local first = game.pivot("piece-0", "Spot")
        memory.found = { #all, all[2].x, all[2].y, first.x, game.pivot("piece-0", "Missing") == nil }
      end` } });
    const ran = applyCommand(scripted, { type: 'call', name: 'read', args: [], seed: 1 });
    expect((ran.scriptLog ?? []).filter(line => line.level === 'error')).toEqual([]);
    expect(ran.memory?.found).toEqual([3, 520, 340, 480, true]);
  });

  it('draw nothing on the table and keep their place out of rows', () => {
    // Only the designer shows them (ComponentView); here, their schema defaults make a centred point.
    const made = makeNode('pivot');
    expect(made).toMatchObject({ type: 'pivot', width: 16, height: 16, pivotX: .5, pivotY: .5, fill: 'transparent' });
  });
});
