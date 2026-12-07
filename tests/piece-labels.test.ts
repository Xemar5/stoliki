import { describe, expect, it } from 'vitest';
import { cleanLabelSteps, DEFAULT_LABEL_STEPS, LABEL_STEP_MAX, labelMode, labelReach, labelWidth, pieceLabelTexts } from '../src/pieceLabels';
import { parseSettings } from '../src/settings';

describe('labels under pieces', () => {
  it('lists a piece\'s labels: its count (a bag\'s, ∞ when it never runs out), who it\'s hidden from and its page', () => {
    expect(pieceLabelTexts({ count: 1 })).toEqual([]);
    expect(pieceLabelTexts({ count: 12 })).toEqual(['12']);
    expect(pieceLabelTexts({ count: 1, persistent: true })).toEqual(['1']);
    expect(pieceLabelTexts({ count: 4, bag: true, infinite: true, persistent: true })).toEqual(['∞']);
    expect(pieceLabelTexts({ count: 3, hidden: 'Hidden from Ann', page: { row: 0, pages: 8 } })).toEqual(['3', 'Hidden from Ann', '1 / 8']);
  });

  it('shrinks a label in steps as its piece gets small on screen next to it', () => {
    const texts = ['12'], width = labelWidth(texts);
    const at = (percent: number) => labelMode(width * percent / 100, texts);
    expect(DEFAULT_LABEL_STEPS).toEqual([15, 40, 100]);
    expect([at(150), at(101), at(99), at(41), at(39), at(16), at(14), at(0)]).toEqual(['full', 'full', 'icon', 'icon', 'dot', 'dot', 'none', 'none']);
    // A wider label (more text) needs a wider piece for the same step.
    expect(labelMode(width, ['Hidden from everyone'])).toBe('dot');
    // The steps are a setting; meeting steps leave a mode out.
    expect(labelMode(width * .5, texts, [0, 0, 60])).toBe('icon');
    expect(labelMode(width * .5, texts, [60, 60, 60])).toBe('none');
    expect(labelMode(width * .5, texts, [0, 0, 0])).toBe('full');
    expect(labelMode(1, [])).toBe('full');
  });

  it('reaches less far out of the piece the smaller the label, and not at all when hidden', () => {
    const texts = ['12', '1 / 8'];
    const [full, icon, dot, none] = (['full', 'icon', 'dot', 'none'] as const).map(mode => labelReach(texts, mode));
    expect(full).toBeGreaterThan(icon);
    expect(icon).toBeGreaterThan(dot);
    expect(dot).toBeGreaterThan(0);
    expect(none).toBe(0);
    expect(labelReach([], 'full')).toBe(0);
  });

  it('saves the steps in order, whole and within range, and falls back to the defaults', () => {
    expect(cleanLabelSteps([120, 10.4, 500])).toEqual([10, 120, LABEL_STEP_MAX]);
    expect(cleanLabelSteps([-5, Number.NaN, 30])).toEqual([0, 0, 30]);
    expect(parseSettings(JSON.stringify({ labelSteps: [50, 5, 25] })).labelSteps).toEqual([5, 25, 50]);
    expect(parseSettings(JSON.stringify({ labelSteps: [1, 2] })).labelSteps).toEqual(DEFAULT_LABEL_STEPS);
    expect(parseSettings(JSON.stringify({ name: 'Ann' })).labelSteps).toEqual(DEFAULT_LABEL_STEPS);
  });
});
