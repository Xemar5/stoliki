import { describe, expect, it } from 'vitest';
import { applyCommand, sameData, shareUnchanged, validateProject, type Project } from '../src/domain';
import { pieceDepth, pieceLayer, pieceTree, type PieceTreeRow } from '../src/pieceGroups';
import { rowRuns } from '../src/PlaygroundPieces';
import { starterTable } from './fixtures';

// The table and the Pieces panel memoize each piece and row, so what a change leaves alone must stay the same objects.
describe('what a change leaves alone stays the same objects', () => {
  const loose = (p: Project) => p.instances.filter(item => !item.stack && !item.holder && !item.locked);

  it('compares data, not key order or keys set to undefined', () => {
    expect(sameData({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(sameData({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameData({ a: 1 }, { a: 1, b: 0 })).toBe(false);
    expect(sameData([1, 2], [2, 1])).toBe(false);
    expect(sameData({ a: null }, { a: undefined })).toBe(false);
  });

  it('keeps the pieces, seats and groups a command leaves as they were', () => {
    const p = validateProject(starterTable());
    const [moved, other] = loose(p);
    const next = applyCommand(p, { type: 'move', ids: [moved.id], patch: { x: moved.x + 40 } });
    expect(next.instances.find(item => item.id === moved.id)!.x).toBe(moved.x + 40);
    expect(next.instances.find(item => item.id === moved.id)).not.toBe(moved);
    expect(next.instances.find(item => item.id === other.id)).toBe(other);
    expect(next.instances.filter(item => item.id !== moved.id).every(item => p.instances.includes(item))).toBe(true);
    expect(next.players).toBe(p.players);
    expect(next.settings).toBe(p.settings);
    expect(next.components).toBe(p.components);
  });

  it('raising a piece changes the order only, not any piece', () => {
    const p = validateProject(starterTable());
    const raised = loose(p)[0];
    const next = applyCommand(p, { type: 'front', ids: [raised.id] });
    expect(next.instances.at(-1)).toBe(raised);
    expect(next.instances).not.toBe(p.instances);
    expect(next.instances.every(item => p.instances.includes(item))).toBe(true);
  });

  it('keeps every list when a room update brings the same table again', () => {
    const p = validateProject(starterTable());
    const again = shareUnchanged(p, validateProject(JSON.parse(JSON.stringify(p))));
    expect(again.instances).toBe(p.instances);
    expect(again.players).toBe(p.players);
    expect(again.components).toBe(p.components);
    expect(again.settings).toBe(p.settings);
  });
});

describe('the table and the Pieces panel after a piece is raised', () => {
  it('stacks pieces in layers that keep the drawing order, with the order within a layer left to rendering', () => {
    for (const [board, under] of [[false, false], [true, false], [false, true], [true, true]] as const) {
      // A layer's z-index sits on the same side of the others as every depth in it.
      for (const [otherBoard, otherUnder] of [[false, false], [true, false], [false, true], [true, true]] as const) {
        if (board === otherBoard && under === otherUnder) continue;
        const depth = pieceDepth(3, 10, board, under) - pieceDepth(5, 10, otherBoard, otherUnder);
        expect(Math.sign(pieceLayer(board, under) - pieceLayer(otherBoard, otherUnder))).toBe(Math.sign(depth));
      }
    }
    // The grid layer (z-index 0, drawn before the pieces) stays above the pieces under it and under the others.
    expect(pieceLayer(false, true)).toBeLessThan(0);
    expect(pieceLayer(true, true)).toBeLessThan(0);
    expect(pieceLayer(false)).toBeGreaterThan(0);
  });

  it('lists the panel in runs that a raise changes only two of', () => {
    const base = starterTable();
    const template = base.instances.find(item => !item.stack && !item.holder && base.components.find(c => c.id === item.componentId)!.kind !== 'board')!;
    const p: Project = { ...base, instances: Array.from({ length: 600 }, (_, index) => ({ ...template, id: `piece-${index}`, order: index })) };
    const rows = pieceTree(p, new Set(), new Set());
    const runs = rowRuns(rows);
    expect(runs.flatMap(run => run.rows)).toEqual(rows);
    expect(runs.length).toBeGreaterThan(5);
    // Raise a piece near the bottom of the list (the bottom of the table): it goes to the top of the list.
    const raised = rows.at(-20)!.key;
    const after = rowRuns(pieceTree({ ...p, instances: [...p.instances.filter(item => item.id !== raised), p.instances.find(item => item.id === raised)!] }, new Set(), new Set()));
    expect(after[0].rows[0].key).toBe(raised);
    const keys = (run: { rows: PieceTreeRow[] }) => run.rows.map(row => row.key).join();
    const before = new Map(runs.map(run => [run.key, keys(run)]));
    expect(after.filter(run => before.get(run.key) !== keys(run)).length).toBeLessThanOrEqual(2);
  });
});
