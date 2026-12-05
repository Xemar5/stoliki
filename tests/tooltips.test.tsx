import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyCommand, makeNode, validateProject, type Component, type Project } from '../src/domain';
import { PieceTooltip } from '../src/PieceTooltip';
import { exportComponentBundle, remapComponentBundle } from '../src/storage';
import { popupFields, tooltipData, tooltipWhenFlipped, withTooltipData, withTooltipField } from '../src/tooltips';
import { starterTable } from './fixtures';

/** The starter table with a "Card info" popup that shows {{name}}, {{cost}} and a memory path, and cards that use it. */
function table(): { p: Project; card: Component; popup: Component } {
  const p = starterTable();
  const popup: Component = { ...p.components[0], id: 'card-info', name: 'Card info', kind: 'popup', rows: [{ name: 'Nobody', note: 'n/a' }], csv: 'name,note\nNobody,n/a',
    front: [makeNode('text', { text: '{{name}} costs {{cost}}' }), makeNode('text', { text: '{{memory.round}}' })], back: [] };
  const card: Component = { ...p.components[0], rows: [{ name: 'Ember', cost: '2' }], tooltip: { popup: 'card-info', fields: { cost: { value: '{{cost}}', converters: [{ name: 'suffix', args: [' amber'] }] } } } };
  const next = applyCommand(applyCommand(p, { type: 'addComponents', components: [popup] }), { type: 'component', component: card });
  return { p: next, card: next.components.find(item => item.id === card.id)!, popup: next.components.find(item => item.id === 'card-info')! };
}

describe('hover tooltips', () => {
  it('list a popup’s fields: its columns, then the placeholders its layers use', () => {
    const { popup } = table();
    expect(popupFields(popup)).toEqual(['name', 'note', 'cost']);
  });

  it('fill the popup from the piece’s row, with bound fields converted over it', () => {
    const { card, popup } = table();
    const data = tooltipData(card.tooltip!, card.rows[0]);
    expect(data).toEqual({ name: 'Ember', cost: '2 amber' });
    const shown = withTooltipData(popup, data);
    expect(shown.rows).toEqual([{ name: 'Ember', note: 'n/a', cost: '2 amber' }]);
    expect(withTooltipData({ ...popup, rows: [] }, data).rows).toEqual([data]);
    vi.stubGlobal('window', { innerWidth: 1200, innerHeight: 800 });
    const html = renderToStaticMarkup(<PieceTooltip popup={popup} data={data} x={100} y={100} components={[popup]} />);
    expect(html).toContain('role="tooltip"');
    expect(html).toContain('Ember costs 2 amber');
    // Beside the pointer, 18px right of and below it.
    expect(html).toMatch(/left:118px;top:118px/);
    vi.unstubAllGlobals();
  });

  it('show on pieces showing their back by default for every kind but cards, as the tooltip sets it', () => {
    expect(['card', 'token', 'dice', 'board'].map(kind => tooltipWhenFlipped({}, kind as Component['kind']))).toEqual([false, true, true, true]);
    expect(tooltipWhenFlipped({ flipped: true }, 'card')).toBe(true);
    expect(tooltipWhenFlipped({ flipped: false }, 'token')).toBe(false);
  });

  it('set and clear one field’s binding', () => {
    const tooltip = withTooltipField({ popup: 'card-info' }, 'name', { value: '{{title}}' });
    expect(tooltip).toEqual({ popup: 'card-info', fields: { name: { value: '{{title}}' } } });
    expect(withTooltipField(tooltip, 'name', undefined)).toEqual({ popup: 'card-info' });
  });

  it('show only popups, are dropped with their popup, and travel with exported components', () => {
    const { p, card, popup } = table();
    expect(() => validateProject({ ...p, components: p.components.map(item => item.id === card.id ? { ...item, tooltip: { popup: card.id } } : item) })).toThrow('missing popup');
    expect(() => validateProject({ ...p, components: p.components.map(item => item.id === popup.id ? { ...item, tooltip: { popup: popup.id } } : item) })).toThrow('no hover tooltip');
    const bundle = exportComponentBundle(card, p.components);
    expect(bundle.components.map(item => item.id)).toContain(popup.id);
    const remapped = remapComponentBundle(bundle);
    const newPopup = remapped.components.find(item => item.kind === 'popup')!;
    expect(remapped.components.find(item => item.id === remapped.rootId)!.tooltip?.popup).toBe(newPopup.id);
    const removed = applyCommand(p, { type: 'removeComponent', id: popup.id });
    expect(removed.components.find(item => item.id === card.id)!.tooltip).toBeUndefined();
  });
});
