import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { z } from 'zod';
import { ComponentView } from '../src/ComponentView';
import { bindingTexts, visibleWhen, withoutVisibilityRule } from '../src/bindings';
import { makeNode, nodeSchema, type Component, type DesignNode } from '../src/domain';
import { usesMemory } from '../src/memoryBindings';
import { starterTable } from './fixtures';

/** A layer as older saves stored it, with its visibility rule beside Visible. */
const legacy = (rule: Record<string, unknown>) => nodeSchema.parse({ ...makeNode('text', { text: 'Shown' }), ...rule });
const shownFor = (node: DesignNode, rows: Record<string, string>[]) => {
  const component: Component = { ...starterTable().components[0], front: [node], rows };
  return rows.map((_, row) => renderToStaticMarkup(<ComponentView component={component} row={row} />).includes('Shown'));
};

describe('a layer’s visibility', () => {
  it('reads older saves’ visibility rule as a Visible binding through Equals', () => {
    const node = legacy({ visibilityField: 'art', visibilityValue: 'fern' });
    expect(node.bindings).toEqual({ visible: visibleWhen('art', 'fern') });
    expect(node).not.toHaveProperty('visibilityField');
    expect(node).not.toHaveProperty('visibilityValue');
    expect(shownFor(node, [{ art: 'fern' }, { art: 'moon' }])).toEqual([true, false]);
    // A memory path or text with placeholders reads the same; an empty field never had a rule.
    expect(legacy({ visibilityField: 'memory.season', visibilityValue: 'spring' }).bindings?.visible).toEqual({ value: '{{memory.season}}', converters: [{ name: 'equals', args: ['spring'] }] });
    expect(legacy({ visibilityField: '{{kind}}:{{rarity}}', visibilityValue: 'rarity:rare' }).bindings?.visible?.value).toBe('{{kind}}:{{rarity}}');
    const plain = legacy({ visibilityField: '', visibilityValue: '' });
    expect(plain.bindings).toBeUndefined();
    expect(plain).not.toHaveProperty('visibilityField');
  });

  it('keeps a bound side of the rule, and a Visible binding the rule also had to allow', () => {
    // The value it had to equal came from the row.
    const bound = legacy({ visibilityField: 'element', visibilityValue: 'never', bindings: { visibilityValue: { value: '{{strong}}' } } });
    expect(bound.bindings).toEqual({ visible: { value: '{{element}}', converters: [{ name: 'equals', args: ['{{strong}}'] }] } });
    expect(shownFor(bound, [{ element: 'fire', strong: 'fire' }, { element: 'water', strong: 'fire' }])).toEqual([true, false]);
    // Both had to allow the layer: socket empty, and a letter to show.
    const both = legacy({ visibilityField: '{{socket}}', visibilityValue: '', bindings: { visible: { value: '{{letter}}', converters: [{ name: 'notEmpty', args: [] }] } } });
    expect(Object.keys(both.bindings!)).toEqual(['visible']);
    expect(shownFor(both, [{ socket: '', letter: 'A' }, { socket: 'o', letter: 'A' }, { socket: '', letter: '' }, { socket: 'o', letter: '' }])).toEqual([true, false, false, false]);
    const withValue = legacy({ visibilityField: 'side', visibilityValue: 'red', bindings: { visible: { value: '{{shown}}' } } });
    expect(shownFor(withValue, [{ side: 'red', shown: 'yes' }, { side: 'blue', shown: 'yes' }, { side: 'red', shown: 'no' }])).toEqual([true, false, false]);
    // It's read once: parsing it again changes nothing.
    expect(nodeSchema.parse(both)).toEqual(both);
  });

  it('leaves layers without a rule as they are', () => {
    const node = makeNode('text', { text: 'Shown', bindings: { text: { value: '{{name}}' } } });
    expect(withoutVisibilityRule(node)).toBe(node);
    expect(nodeSchema.parse(node).bindings).toEqual({ text: { value: '{{name}}' } });
  });

  it('fills placeholders in converter arguments, so memory read there counts as read', () => {
    const node = makeNode('text', { text: 'Shown', bindings: { visible: { value: '{{side}}', converters: [{ name: 'equals', args: ['{{memory.turn}}'] }] } } });
    expect(bindingTexts(node)).toContain('{{memory.turn}}');
    expect(usesMemory({ ...starterTable().components[0], front: [node] })).toBe(true);
    expect(shownFor(node, [{ side: 'red', 'memory.turn': 'red' }, { side: 'blue', 'memory.turn': 'red' }])).toEqual([true, false]);
  });

  it('still describes layers as JSON schema, for AI tools, with the rule marked deprecated', () => {
    const schema = JSON.stringify(z.toJSONSchema(nodeSchema, { io: 'input' }));
    expect(schema).toContain('Deprecated: bind Visible instead');
  });
});
