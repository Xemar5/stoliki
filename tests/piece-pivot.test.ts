import { describe, expect, it } from 'vitest';
import { applyCommand, componentSchema, makeInstance, type Component, type Instance, type Project } from '../src/domain';
import { fromFrame, placedGrids, placedPointPosition, snapTarget, type ComponentGrid } from '../src/grids';
import { componentPivot, pieceBounds, pieceCorners, pieceToTable, pieceTransform, repivotedPiece, tableToPiece } from '../src/pieceGeometry';
import { blankProject, template } from '../src/templates';

const card = (patch: Partial<Component> = {}): Component => ({ ...template('card'), id: 'card', name: 'Card', width: 100, height: 200, ...patch });
function table(components: Component[], instances: Partial<Instance>[], stacks: Project['stacks'] = undefined): Project {
  return { ...blankProject(), components, ...stacks ? { stacks } : {},
    instances: instances.map((patch, n) => ({ ...makeInstance(patch.componentId ?? 'card', 0, 0, 0), id: `piece-${n}`, ...patch })) };
}
const close = (a: { x: number; y: number }, b: { x: number; y: number }) => { expect(a.x).toBeCloseTo(b.x, 6); expect(a.y).toBeCloseTo(b.y, 6); };

describe('component pivots', () => {
  it('are the centre unless the component sets one, which the schema keeps', () => {
    expect(componentPivot(card())).toEqual({ x: .5, y: .5 });
    expect(componentPivot(card({ pivotX: .5, pivotY: 1 }))).toEqual({ x: .5, y: 1 });
    expect(componentSchema.parse(card({ pivotX: 0, pivotY: 1 }))).toMatchObject({ pivotX: 0, pivotY: 1 });
    expect(() => componentSchema.parse(card({ pivotX: 1000 }))).toThrow();
  });

  it('place a piece’s pivot at its X/Y and turn and scale it about that point', () => {
    // Centred (the default): X/Y are the middle, as pieces always were.
    const centred = { x: 500, y: 400, rotation: 0, scale: 1 };
    expect(pieceBounds(centred, card())).toEqual({ left: 450, top: 300, right: 550, bottom: 500 });
    // Pivot at the bottom middle: the piece stands on its X/Y.
    const feet = card({ pivotX: .5, pivotY: 1 });
    expect(pieceBounds(centred, feet)).toEqual({ left: 450, top: 200, right: 550, bottom: 400 });
    close(pieceToTable(centred, feet, 50, 200), { x: 500, y: 400 });
    // Turned a quarter clockwise and doubled, its head points right of its pivot, twice as long.
    const turned = { x: 500, y: 400, rotation: 90, scale: 2 };
    const box = pieceBounds(turned, feet);
    expect(box.left).toBeCloseTo(500); expect(box.right).toBeCloseTo(900); expect(box.top).toBeCloseTo(300); expect(box.bottom).toBeCloseTo(500);
    // Back from the table to the component, every corner.
    for (const [corner, expected] of pieceCorners(turned, feet).map((point, n) => [point, [[0, 0], [100, 0], [100, 200], [0, 200]][n]] as const)) {
      close(tableToPiece(turned, feet, corner.x, corner.y), { x: expected[0], y: expected[1] });
    }
  });

  it('draw pieces from their pivot, which for the centre is the transform pieces always had', () => {
    expect(pieceTransform(card(), 30, 1.5)).toEqual({ transform: 'translate(-50%, -50%) rotate(30deg) scale(1.5)', transformOrigin: '50% 50%' });
    expect(pieceTransform(card({ pivotX: 0, pivotY: 1 }), 0, 1)).toEqual({ transform: 'translate(0%, -100%) rotate(0deg) scale(1)', transformOrigin: '0% 100%' });
  });

  it('keep pieces, slots and bags where they are when the pivot changes, and leave hands alone', () => {
    const before = card(), after = card({ pivotX: 0, pivotY: 0 });
    const piece = { x: 500, y: 400, rotation: 90, scale: 2 };
    const moved = repivotedPiece(piece, before, after);
    expect(pieceCorners({ ...piece, ...moved }, after).map(point => [Math.round(point.x), Math.round(point.y)]))
      .toEqual(pieceCorners(piece, before).map(point => [Math.round(point.x), Math.round(point.y)]));

    const seated = table([before, { ...template('bag'), id: 'pouch', name: 'Pouch' }], []);
    const project = { ...seated, ...table(seated.components, [
      { id: 'loose', x: 500, y: 400, rotation: 90, scale: 2 },
      { id: 'held', holder: seated.players[0].id, x: 10, y: 20 },
      { id: 'stacked', x: 800, y: 300, stack: 'slot', order: 0 },
    ], [{ id: 'slot', tag: '', x: 800, y: 300, rotation: 0, componentId: 'card' }]), players: seated.players };
    const next = applyCommand(project, { type: 'component', component: after });
    const get = (id: string) => next.instances.find(item => item.id === id)!;
    expect({ x: get('loose').x, y: get('loose').y }).toEqual(moved);
    // A hand has no table place to keep.
    expect({ x: get('held').x, y: get('held').y }).toEqual({ x: 10, y: 20 });
    // The persistent stack's slot and its piece both move to the new pivot: the card's top-left corner.
    expect(next.stacks![0]).toMatchObject({ x: 750, y: 200 });
    expect({ x: get('stacked').x, y: get('stacked').y }).toEqual({ x: 750, y: 200 });
    // Changing something else moves nothing.
    const renamed = applyCommand(next, { type: 'component', component: { ...after, name: 'Renamed' } });
    expect(renamed.instances.map(item => [item.x, item.y])).toEqual(next.instances.map(item => [item.x, item.y]));
  });

  it('carry grids and snap by the pivot', () => {
    const cells: ComponentGrid = { id: 'cells', name: 'Cells', shape: 'points', visible: true, snap: true, size: 50, offsetX: 0, offsetY: 0,
      bounds: { x: 0, y: 0, width: 400, height: 300 }, points: [{ id: 'top', x: 50, y: 0 }] };
    // A board with its pivot at the top-left corner, placed at (1000, 500): its grid point 50 px in from that corner.
    const board: Component = { ...template('board'), id: 'board', name: 'Board', width: 400, height: 300, pivotX: 0, pivotY: 0, grids: [cells] };
    expect(fromFrame({ x: 1000, y: 500, rotation: 0, scale: 1, width: 400, height: 300, pivotX: 0, pivotY: 0 }, 50, 0)).toEqual({ x: 1050, y: 500 });
    const meeple = card({ id: 'meeple', name: 'Meeple', width: 40, height: 60, pivotX: .5, pivotY: 1 });
    const project = table([board, meeple], [{ id: 'b', componentId: 'board', x: 1000, y: 500 }]);
    const placed = placedGrids(project).find(grid => grid.host === 'b')!;
    expect(placedPointPosition(placed, 'top')).toMatchObject({ x: 1050, y: 500 });
    // A meeple dropped near it stands on it: its X/Y (its feet) go to the point.
    expect(snapTarget(project, meeple, 1055, 505)).toMatchObject({ x: 1050, y: 500 });
  });
});
