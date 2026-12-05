import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComponentView } from '../src/ComponentView';
import { applyComponentBindings, COMPONENT_BINDABLE_KEYS, componentBindableFor, componentBindableProperty, componentBindingTexts } from '../src/bindings';
import { INPUT_ACCEPT_KEYS } from '../src/inputFields';
import { applyCommand, componentSchema, makeInstance, makeNode, pieceComponent, popupComponent, type Component, type Project } from '../src/domain';
import { usesMemory } from '../src/memoryBindings';
import { POPUP_ANCHORS, popupSettings, type Popup } from '../src/popups';
import { starterTable } from './fixtures';

/** The starter table with its amber tokens' component bound by `bindings`, over `rows`. */
function boundTokens(bindings: Component['bindings'], rows: Component['rows']): { project: Project; token: Component; ids: string[] } {
  const project = starterTable();
  const token: Component = { ...project.components[1], rows, bindings };
  project.components[1] = token;
  const ids = project.instances.filter(item => item.componentId === token.id).map(item => item.id);
  return { project, token, ids };
}

describe('component bindings', () => {
  it('offer the component’s own settings, and the shared schema checks them', () => {
    expect(COMPONENT_BINDABLE_KEYS).toEqual(expect.arrayContaining(['color', 'flippable', 'hand', 'stackTags', 'rotationStep', 'action', 'gridTags', 'tooltip.popup', 'input.maxLength', 'popup.anchor']));
    // Not geometry or structure: size, kind, name, rows.
    expect(COMPONENT_BINDABLE_KEYS).not.toEqual(expect.arrayContaining(['width']));
    const token = starterTable().components[1];
    expect(componentSchema.parse({ ...token, bindings: { 'input.placeholder': { value: '{{hint}}' } } }).bindings).toEqual({ 'input.placeholder': { value: '{{hint}}' } });
    expect(() => componentSchema.parse({ ...token, bindings: { width: { value: '100' } } })).toThrow();
    expect(componentBindingTexts({ bindings: { color: { value: '{{memory.felt}}' } } })).toEqual(['{{memory.felt}}']);
    // Their choices are the settings' own (bindings.ts can't import those modules).
    expect(componentBindableProperty('input.accept')!.options).toEqual([...INPUT_ACCEPT_KEYS]);
    expect(componentBindableProperty('popup.anchor')!.options).toEqual([...POPUP_ANCHORS]);
    // Each kind offers the settings its Behavior tab has.
    const keys = (kind: Component['kind']) => componentBindableFor({ kind }).map(property => property.key);
    expect(keys('card')).toEqual(expect.arrayContaining(['color', 'flippable', 'tooltip.popup', 'gridTags']));
    expect(keys('card').some(key => key.startsWith('input.') || key.startsWith('popup.'))).toBe(false);
    expect(keys('input')).toEqual(expect.arrayContaining(['input.placeholder', 'flippable']));
    expect(keys('popup')).toEqual(expect.arrayContaining(['color', 'action', 'popup.anchor']));
    expect(keys('popup')).not.toEqual(expect.arrayContaining(['flippable']));
    expect(keys('popup')).not.toEqual(expect.arrayContaining(['tooltip.popup']));
    expect(keys('texture')).toEqual([]);
  });

  it('give each piece its settings from its row, memory and its own memory, keeping its own where a value does not fit', () => {
    const { project, token } = boundTokens({
      flippable: { value: '{{flip}}' }, rotationStep: { value: '{{step}}' }, stackTags: { value: '{{tags}}' },
      color: { value: '{{memory.felt}}' }, hand: { value: '{{piece.holdable}}' }, 'popup.anchor': { value: 'middle' },
    }, [{ flip: 'yes', step: '45', tags: 'gold, coin' }, { flip: 'no', step: 'wide', tags: '' }]);
    const memory = { felt: '#336699', pieces: { a: { holdable: false } } };
    const first = pieceComponent({ ...project, memory }, { id: 'a', row: 0 }, token);
    expect(first).toMatchObject({ flippable: true, rotationStep: 45, stackTags: ['gold', 'coin'], color: '#336699', hand: false, popup: { anchor: 'center' } });
    const second = pieceComponent({ ...project, memory }, { id: 'b', row: 1 }, token);
    expect(second.flippable).toBe(false);
    expect(second.rotationStep).toBe(token.rotationStep);
    // b has no own memory: an empty value reads as no, as it does for layers.
    expect(second.hand).toBe(false);
    // The same object until the piece's data changes, so faces stay memoized.
    expect(pieceComponent({ ...project, memory }, { id: 'a', row: 0 }, token)).toBe(first);
    expect(pieceComponent({ ...project, memory: { ...memory, felt: '#112233' } }, { id: 'a', row: 0 }, token).color).toBe('#112233');
    // Without bindings, the component itself.
    expect(pieceComponent(project, { id: 'a', row: 0 }, project.components[0])).toBe(project.components[0]);
    expect(usesMemory(token)).toBe(true);
  });

  it('decide what the table lets each piece do', () => {
    const { project, ids } = boundTokens({ flippable: { value: '{{flip}}' }, hand: { value: '{{memory.holding}}' }, rotationStep: { value: '{{step}}' } },
      [{ flip: 'yes', step: '45' }, { flip: 'no', step: '30' }]);
    project.components[1] = { ...project.components[1], flippable: false };
    let table = applyCommand(project, { type: 'setRow', ids: [ids[1]], row: 1 });
    // Flipping turns over only the piece whose row makes it flippable.
    table = applyCommand(table, { type: 'transform', ids: [ids[0], ids[1]], flip: true });
    expect(table.instances.find(item => item.id === ids[0])!.flipped).toBe(true);
    expect(table.instances.find(item => item.id === ids[1])!.flipped).toBe(false);
    // Each turns by its own rotation step.
    const before = table.instances.find(item => item.id === ids[1])!.rotation;
    table = applyCommand(table, { type: 'transform', ids: [ids[1]], turns: 1 });
    expect(table.instances.find(item => item.id === ids[1])!.rotation).toBe(before + 30);
    // Memory decides whether it can go into a hand.
    table = applyCommand(table, { type: 'memory', changes: [{ path: ['holding'], value: false }] });
    expect(() => applyCommand(table, { type: 'draw', id: ids[2], playerId: 'player-1' })).toThrow(/hand/);
    table = applyCommand(table, { type: 'memory', changes: [{ path: ['holding'], value: true }] });
    expect(applyCommand(table, { type: 'draw', id: ids[2], playerId: 'player-1' }).instances.find(item => item.id === ids[2])!.holder).toBe('player-1');
  });

  it('bind an input field’s settings, which the table checks typing against', () => {
    const project = starterTable();
    const field: Component = { ...project.components[1], id: 'name-field', name: 'Name field', kind: 'input', flippable: false, stackable: false, hand: false,
      front: [makeNode('text', { name: 'Value', text: '' })], back: [], rows: [{ max: '3' }],
      input: { maxLength: 10 }, bindings: { 'input.maxLength': { value: '{{max}}' }, 'input.placeholder': { value: 'Up to {{max}}' } } };
    project.components.push(field);
    const piece = makeInstance(field.id, 0, 100, 100);
    project.instances.push(piece);
    expect(() => applyCommand(project, { type: 'input', id: piece.id, field: '', value: 'abcd' })).toThrow();
    expect(applyCommand(project, { type: 'input', id: piece.id, field: '', value: 'abc' }).instances.find(item => item.id === piece.id)!.inputs?.['']).toMatchObject({ text: 'abc' });
    // Its face shows the bound placeholder.
    expect(renderToStaticMarkup(<ComponentView component={field} row={0} piece={piece.id} />)).toContain('Up to 3');
  });

  it('show a bound background, and set a popup’s settings from the data it is shown with', () => {
    const token = starterTable().components[1];
    const card: Component = { ...token, color: '#ffffff', rows: [{ bg: '#123456' }], bindings: { color: { value: '{{bg}}' } } };
    expect(renderToStaticMarkup(<ComponentView component={card} row={0} />)).toContain('#123456');
    expect(applyComponentBindings(card, { bg: 'url(evil.png);' })).toBe(card);
    const project = starterTable();
    const popup: Component = { ...token, id: 'notice', name: 'Notice', kind: 'popup', rows: [], bindings: { 'popup.dismiss': { value: '{{mode}}' }, 'popup.scale': { value: '{{memory.zoom}}' } } };
    project.components.push(popup);
    project.memory = { zoom: 2 };
    const shown: Popup = { id: 'popup-1', componentId: popup.id, row: 0, data: { mode: 'all' } };
    const settings = popupSettings(popupComponent(project, shown)!, shown);
    expect(settings).toMatchObject({ dismiss: 'all', scale: 2 });
    // The call's own options still win.
    expect(popupSettings(popupComponent(project, shown)!, { ...shown, settings: { scale: 3 } }).scale).toBe(3);
  });
});
