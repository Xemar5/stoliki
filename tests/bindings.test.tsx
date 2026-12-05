import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComponentView } from '../src/ComponentView';
import { applyBindings, bindableFor, bindableProperty, bindingTexts, bindingValue, propertyValue } from '../src/bindings';
import { converterUses, renameConverterUses } from '../src/ConverterManager';
import { applyCommand, makeNode, namedAssetReferences, nodeSchema, type Component } from '../src/domain';
import { ProjectConverters } from '../src/memoryBindings';
import { starterTable } from './fixtures';

const property = (type: Parameters<typeof bindableProperty>[0], key: string) => bindableProperty(type, key)!;

describe('layer bindings', () => {
  it('offer every property that fits the layer type', () => {
    const text = bindableFor('text').map(item => item.key);
    expect(text).toEqual(expect.arrayContaining(['x', 'y', 'width', 'rotation', 'visible', 'text', 'fontSize', 'color', 'fill', 'opacity', 'textShadow']));
    expect(text).not.toContain('shapeKind');
    expect(bindableFor('shape').map(item => item.key)).toEqual(expect.arrayContaining(['shapeKind', 'sides', 'stroke', 'radius']));
    expect(bindableProperty('image', 'text')?.label).toBe('Image URL or texture name');
  });

  it('turn bound text into the value a property takes, or nothing when it does not fit', () => {
    expect(propertyValue(property('text', 'fontSize'), ' 24 ')).toBe(24);
    expect(propertyValue(property('text', 'fontSize'), '1')).toBe(4);
    expect(propertyValue(property('text', 'fontSize'), 'big')).toBeUndefined();
    expect(propertyValue(property('text', 'fontWeight'), 'Bold')).toBe(700);
    expect(propertyValue(property('shape', 'sides'), '5.6')).toBe(6);
    expect(propertyValue(property('image', 'imageScaleX'), '150')).toBe(1.5);
    expect(propertyValue(property('text', 'visible'), 'no')).toBe(false);
    expect(propertyValue(property('text', 'visible'), 'yes')).toBe(true);
    expect(propertyValue(property('text', 'color'), '#d9603b')).toBe('#d9603b');
    expect(propertyValue(property('text', 'color'), 'red; background:url(x)')).toBeUndefined();
    expect(propertyValue(property('text', 'align'), 'Middle')).toBe('center');
    expect(propertyValue(property('shape', 'shapeKind'), 'circle')).toBe('ellipse');
    expect(propertyValue(property('shape', 'shapeKind'), 'hexagon')).toBeUndefined();
    expect(propertyValue(property('text', 'text'), ' as is ')).toBe(' as is ');
  });

  it('fill placeholders, run converters and keep the layer when nothing fits', () => {
    expect(bindingValue({ value: '{{hp}}/{{max}}', converters: [{ name: 'prefix', args: ['HP '] }] }, { hp: '3', max: '5' })).toEqual({ value: 'HP 3/5' });
    expect(bindingValue({ value: '{{missing}}' }, {})).toEqual({ value: '' });
    const node = makeNode('text', { text: 'Name', fontSize: 20, bindings: {
      fontSize: { value: '{{size}}', converters: [{ name: 'multiply', args: ['2'] }] },
      color: { value: '{{element}}', converters: [{ name: 'map', args: ['fire=#d9603b; water=#3b7bd9', '#333333'] }] },
      x: { value: '{{nothing}}' },
    } });
    const bound = applyBindings(node, { size: '9', element: 'Fire' });
    expect(bound).toMatchObject({ fontSize: 18, color: '#d9603b', x: node.x });
    expect(node.fontSize).toBe(20);
    const plain = makeNode('text');
    expect(applyBindings(plain, { size: '9' })).toBe(plain);
    // What a layer's bindings read: their values and their converters' arguments (which can have placeholders too).
    expect(bindingTexts(node)).toEqual(['{{size}}', '2', '{{element}}', 'fire=#d9603b; water=#3b7bd9', '#333333', '{{nothing}}']);
  });

  it('are checked by the shared schema', () => {
    const node = makeNode('text', { bindings: { fontSize: { value: '{{size}}' } } });
    expect(nodeSchema.parse(node).bindings).toEqual({ fontSize: { value: '{{size}}' } });
    expect(() => nodeSchema.parse({ ...node, bindings: { onClick: { value: 'x' } } })).toThrow();
    expect(() => nodeSchema.parse({ ...node, bindings: { fontSize: { value: 'x', converters: Array.from({ length: 9 }, () => ({ name: 'trim', args: [] })) } } })).toThrow();
  });

  it('show on pieces, row by row, with built-in and project converters', () => {
    const project = starterTable();
    const title = makeNode('text', { text: 'Card', bindings: {
      text: { value: '{{name}}', converters: [{ name: 'shout', args: [] }] },
      visible: { value: '{{cost}}', converters: [{ name: 'greaterThan', args: ['0'] }] },
      fill: { value: '{{element}}', converters: [{ name: 'map', args: ['fire=#d9603b'] }] },
    } });
    const component: Component = { ...project.components[0], front: [title], rows: [{ name: 'Ember', cost: '2', element: 'fire' }, { name: 'Free', cost: '0', element: 'air' }] };
    const withConverter = applyCommand(applyCommand(project, { type: 'component', component }), { type: 'converter', converter: { id: 'shout', name: 'shout', source: 'return value:upper() .. "!"' } });
    const face = (row: number) => renderToStaticMarkup(<ProjectConverters.Provider value={withConverter.converters}><ComponentView component={withConverter.components[0]} row={row} /></ProjectConverters.Provider>);
    expect(face(0)).toContain('EMBER!');
    expect(face(0)).toContain('#d9603b');
    expect(face(1)).not.toContain('FREE!');
    // Without the project's converters the step fails and the bound value is used as it is.
    expect(renderToStaticMarkup(<ComponentView component={withConverter.components[0]} row={0} />)).toContain('Ember');
  });

  it('size layers, and compare with values from the row in their converters', () => {
    expect(bindableFor('text').map(item => item.key)).toEqual(expect.arrayContaining(['widthMode', 'heightMode', 'visible']));
    expect(bindableFor('text').map(item => item.key)).not.toContain('visibilityField');
    expect(propertyValue(property('frame', 'widthMode'), 'Stretch')).toBe('fill');
    expect(propertyValue(property('frame', 'heightMode'), 'auto')).toBe('hug');
    expect(propertyValue(property('frame', 'widthMode'), 'huge')).toBeUndefined();
    // A row's element field shows the layer only on the row whose element matches its own strong field: Equals {{strong}}.
    const badge = makeNode('text', { text: 'Strong against', bindings: { visible: { value: '{{element}}', converters: [{ name: 'equals', args: ['{{strong}}'] }] } } });
    const component: Component = { ...starterTable().components[0], front: [badge], rows: [{ element: 'fire', strong: 'fire' }, { element: 'water', strong: 'fire' }] };
    const face = (row: number) => renderToStaticMarkup(<ComponentView component={component} row={row} />);
    expect(face(0)).toContain('Strong against');
    expect(face(1)).not.toContain('Strong against');
  });

  it('pick the linked component by name, keeping the chosen one when the name matches none', () => {
    const base = starterTable().components[0];
    const sun: Component = { ...base, id: 'sun-art', name: 'Sun', front: [makeNode('text', { text: 'SUN FACE' })], rows: [] };
    const moon: Component = { ...base, id: 'moon-art', name: 'Moon', front: [makeNode('text', { text: 'MOON FACE' })], rows: [] };
    const slot = makeNode('component', { componentId: sun.id, bindings: { componentId: { value: '{{icon}}' } } });
    const card: Component = { ...base, id: 'card', front: [slot], rows: [{ icon: 'moon' }, { icon: 'Sun' }, { icon: 'Comet' }] };
    const face = (row: number) => renderToStaticMarkup(<ComponentView component={card} components={[card, sun, moon]} row={row} />);
    expect(face(0)).toContain('MOON FACE');
    expect(face(1)).toContain('SUN FACE');
    expect(face(2)).toContain('SUN FACE');
    expect(bindableFor('component').map(item => item.key)).toEqual(expect.arrayContaining(['componentId', 'dataSource', 'dataField', 'visible']));
    expect(propertyValue(property('component', 'dataSource'), 'own')).toBe('row');
    expect(propertyValue(property('shape', 'pathClosed'), 'false')).toBe(false);
  });

  it('name the assets they show, so exports and links keep them', () => {
    const project = starterTable();
    const font: Component = { ...project.components[0], id: 'font-asset', name: 'Fancy', kind: 'font', front: [], back: [], rows: [], asset: { name: 'Fancy.woff2', mime: 'font/woff2', data: 'data:font/woff2;base64,AA==' } } as Component;
    const text = makeNode('text', { font: 'Inter', bindings: { font: { value: '{{style}}', converters: [{ name: 'map', args: ['fancy=Fancy', 'Inter'] }] } } });
    const card: Component = { ...project.components[0], front: [text], rows: [{ style: 'fancy' }] };
    expect(namedAssetReferences(card, [font, card])).toEqual(['font-asset']);
  });

  it('follow a converter when it is renamed', () => {
    const project = starterTable();
    const text = makeNode('text', { bindings: { text: { value: '{{n}}', converters: [{ name: 'old', args: [] }, { name: 'upper', args: [] }] } } });
    const card: Component = { ...project.components[0], front: [text] };
    expect(converterUses([card], 'old')).toBe(1);
    const [renamed] = renameConverterUses([card, project.components[1]], 'old', 'fresh');
    expect(renamed.front[0].bindings?.text?.converters?.map(step => step.name)).toEqual(['fresh', 'upper']);
    expect(renameConverterUses([card], 'unused', 'x')).toEqual([]);
  });
});
