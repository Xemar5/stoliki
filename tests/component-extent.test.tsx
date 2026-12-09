import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComponentThumbnail, ComponentView, opaqueColor } from '../src/ComponentView';
import { applyBindings } from '../src/bindings';
import { clipsContent, componentExtent, extentOverflow, strokeAlignOf, strokeReach } from '../src/componentExtent';
import { pieceVariant, startVariant } from '../src/designVariant';
import { applyCommand, commandSchema, makeInstance, makeNode, projectSchema, type Component, type DesignNode, type Project } from '../src/domain';
import { pieceBounds, pieceCorners } from '../src/pieceGeometry';
import { projectZip, readPortableZip } from '../src/portable';
import { PRESETS, planPreset } from '../src/presets';
import { parseArchive } from '../src/storage';
import { template, type TemplateKind } from '../src/templates';
import { wildwoodProject } from '../src/wildwood';

const circle = (values: Partial<DesignNode> = {}) => makeNode('shape', { name: 'Disc', shapeKind: 'ellipse', x: 0, y: 0, width: 30, height: 30, fill: '#40c8e0', stroke: '#d0309a', strokeWidth: 8, ...values });
/** A 30 × 30 marker as components were before Clip content to bounds (no setting: it clips), unless `values` say otherwise. */
function marker(values: Partial<Component> = {}, front: DesignNode[] = [circle()]): Component {
  const { clipContent: _, ...blank } = template('blank');
  return { ...blank, id: 'marker', name: 'Marker', kind: 'token', width: 30, height: 30, color: 'transparent', front, ...values };
}
function project(components: Component[]): Project {
  return { id: 'project', name: 'Bounds', description: '', components, instances: [], players: [], settings: { grid: true, snap: false, gridSize: 25, hands: true, turns: false, turn: 0 } };
}

describe('stroke alignment', () => {
  it('is centred unless set, and always centred on open paths', () => {
    expect(strokeAlignOf(circle())).toBe('center');
    expect(strokeAlignOf(circle({ strokeAlign: 'inside' }))).toBe('inside');
    const open = makeNode('shape', { shapeKind: 'path', pathClosed: false, points: [{ x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 }, { x: 10, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 }], strokeAlign: 'outside', strokeWidth: 6 });
    expect(strokeAlignOf(open)).toBe('center');
    expect(strokeReach(open)).toBe(3);
  });

  it('reaches half the stroke past the outline centred, all of it outside and none inside', () => {
    expect(strokeReach(circle())).toBe(4);
    expect(strokeReach(circle({ strokeAlign: 'outside' }))).toBe(8);
    expect(strokeReach(circle({ strokeAlign: 'inside' }))).toBe(0);
    expect(strokeReach(circle({ stroke: 'transparent' }))).toBe(0);
    expect(strokeReach(makeNode('text', { strokeWidth: 8, stroke: '#000' }))).toBe(0);
  });

  it('is kept by the layer schema, saves, ZIP exports and the shared commands, and absent in older layers', () => {
    const inside = marker({ clipContent: false }, [circle({ strokeAlign: 'inside' })]);
    const before = project([marker()]), after = project([inside]);
    expect(projectSchema.parse(before).components[0].front[0].strokeAlign).toBeUndefined();
    expect(projectSchema.parse(before).components[0].clipContent).toBeUndefined();
    const parsed = projectSchema.parse(after).components[0];
    expect(parsed.front[0].strokeAlign).toBe('inside');
    expect(parsed.clipContent).toBe(false);
    // A save, and a ZIP export and import.
    const archive = parseArchive(JSON.stringify({ format: 'tablecraft', version: 1, projects: [after] }));
    expect(archive.projects[0].components[0]).toMatchObject({ clipContent: false, front: [{ strokeAlign: 'inside' }] });
    const imported = readPortableZip(projectZip(after));
    if (imported.kind !== 'archive') throw new Error('Expected a project archive');
    expect(imported.archive.projects[0].components[0]).toMatchObject({ clipContent: false, front: [{ strokeAlign: 'inside' }] });
    // Multiplayer: the room replays the designer's component command through the shared schema.
    const command = commandSchema.parse({ type: 'component', component: { ...inside, front: [circle({ id: inside.front[0].id, strokeAlign: 'outside' })] } });
    const synced = applyCommand(before, command).components[0];
    expect(synced.front[0].strokeAlign).toBe('outside');
    expect(synced.clipContent).toBe(false);
    expect(() => projectSchema.parse(project([marker({}, [{ ...circle(), strokeAlign: 'middle' as never }])]))).toThrow();
  });

  it('can be bound to data, with friendly aliases', () => {
    const node = circle({ bindings: { strokeAlign: { value: '{{edge}}' } } });
    expect(applyBindings(node, { edge: 'outer' }).strokeAlign).toBe('outside');
    expect(applyBindings(node, { edge: 'inside' }).strokeAlign).toBe('inside');
    expect(applyBindings(node, { edge: 'sideways' }).strokeAlign).toBeUndefined();
  });

  it('draws inside strokes clipped to the shape and outside ones masked out of it, at twice the width', () => {
    const view = (node: DesignNode) => renderToStaticMarkup(<ComponentView component={marker({ clipContent: false }, [node])} />);
    const centred = view(circle());
    expect(centred).not.toContain('<clipPath');
    expect(centred).not.toContain('<mask');
    expect(centred).toContain('stroke-width="8"');

    const inside = view(circle({ strokeAlign: 'inside' }));
    const clipId = /<clipPath id="([^"]+)"/.exec(inside)![1];
    expect(inside).toContain(`clip-path="url(#${clipId})"`);
    expect(inside).toContain('stroke-width="16"');

    // A see-through fill would show the inner half: the stroke is masked out of the shape.
    const outside = view(circle({ strokeAlign: 'outside', fill: 'transparent' }));
    const maskId = /<mask id="([^"]+)"/.exec(outside)![1];
    expect(outside).toContain(`mask="url(#${maskId})"`);
    expect(outside).toContain('stroke-width="16"');
    // An opaque fill covers it, so the stroke goes under the fill without a mask (and leaves no seam).
    const covered = view(circle({ strokeAlign: 'outside' }));
    expect(covered).not.toContain('<mask');
    expect(covered.indexOf('stroke-width="16"')).toBeLessThan(covered.indexOf('fill="#40c8e0"'));

    // Ids differ between faces, however many show the same component.
    const two = renderToStaticMarkup(<>{[1, 2].map(key => <ComponentView key={key} component={marker({ clipContent: false }, [circle({ strokeAlign: 'inside' })])} />)}</>);
    const ids = [...two.matchAll(/<clipPath id="([^"]+)"/g)].map(match => match[1]);
    expect(new Set(ids).size).toBe(2);
  });

  it('tells opaque colours from see-through ones', () => {
    for (const color of ['#40c8e0', '#abc', '#40c8e0ff', 'rgb(1, 2, 3)', 'rgba(1, 2, 3, 1)', 'red']) expect(opaqueColor(color)).toBe(true);
    for (const color of ['transparent', '#40c8e080', '#abc8', 'rgba(1, 2, 3, .5)', 'hsl(1 2% 3% / 50%)', '']) expect(opaqueColor(color)).toBe(false);
  });
});

describe('content outside the bounds', () => {
  it('clips when the setting is absent (components made before it) and not when it is off', () => {
    expect(clipsContent(marker({ clipContent: undefined }))).toBe(true);
    expect(clipsContent(marker({ clipContent: true }))).toBe(true);
    expect(clipsContent(marker({ clipContent: false }))).toBe(false);
  });

  it('measures a clipping component by its box, and an unclipped one by everything it draws', () => {
    const clipped = marker({ clipContent: undefined });
    expect(componentExtent(clipped)).toEqual({ left: 0, top: 0, right: 30, bottom: 30 });
    // A circle filling its 30 × 30 box with an 8 px stroke: centred it reaches 4 px past every side, outside 8, inside none.
    expect(componentExtent(marker({ clipContent: false }))).toEqual({ left: -4, top: -4, right: 34, bottom: 34 });
    expect(componentExtent(marker({ clipContent: false }, [circle({ strokeAlign: 'outside' })]))).toEqual({ left: -8, top: -8, right: 38, bottom: 38 });
    expect(componentExtent(marker({ clipContent: false }, [circle({ strokeAlign: 'inside' })]))).toEqual({ left: 0, top: 0, right: 30, bottom: 30 });
    expect(extentOverflow(componentExtent(marker({ clipContent: false })), marker())).toBe(4);
    // Hidden layers draw nothing, but a layer whose Visible is bound may show.
    expect(componentExtent(marker({ clipContent: false }, [circle({ visible: false })]))).toEqual({ left: 0, top: 0, right: 30, bottom: 30 });
    expect(componentExtent(marker({ clipContent: false }, [circle({ visible: false, bindings: { visible: { value: '{{shown}}' } } })])).left).toBe(-4);
  });

  it('follows layers placed and turned past the box, inside frames, and the face shown', () => {
    // A 20 × 10 bar at x 25 (5 past the right edge), turned 90° about its centre: 10 wide, 20 tall around (35, 5).
    const bar = makeNode('shape', { x: 35, y: 5, width: 20, height: 10, rotation: 90, pivotX: .5, pivotY: .5, fill: '#000' });
    const turned = componentExtent(marker({ clipContent: false }, [bar]));
    expect(turned.right).toBeCloseTo(40); expect(turned.top).toBeCloseTo(-5); expect(turned.bottom).toBeCloseTo(30);
    // A frame at (10, 10) holds a shape at (-15, 0): the frame never clips it.
    const frame = makeNode('frame', { x: 10, y: 10, width: 10, height: 10, fill: 'transparent' });
    const child = makeNode('shape', { parent: frame.id, x: -15, y: 0, width: 4, height: 4, fill: '#000' });
    expect(componentExtent(marker({ clipContent: false }, [frame, child])).left).toBe(-5);
    // A Fill layer is inset by its margins; its stroke reaches past them.
    const filled = makeNode('shape', { widthMode: 'fill', heightMode: 'fill', marginLeft: 2, marginRight: 2, marginTop: 2, marginBottom: 2, stroke: '#000', strokeWidth: 10, fill: '#fff' });
    expect(componentExtent(marker({ clipContent: false }, [filled]))).toEqual({ left: -3, top: -3, right: 33, bottom: 33 });
    // In a row or column, a layer is taken to sit inside its frame, which grows by what it draws past its own box.
    const column = makeNode('frame', { x: 0, y: 0, width: 30, height: 30, layout: 'column', fill: 'transparent' });
    const stacked = circle({ parent: column.id, width: 10, height: 10, strokeWidth: 4 });
    expect(componentExtent(marker({ clipContent: false }, [column, stacked]))).toEqual({ left: -2, top: -2, right: 32, bottom: 32 });
    // The back counts only on a flippable component's back.
    const card = marker({ clipContent: false, flippable: true, front: [], back: [circle()] });
    expect(componentExtent(card, [card], false).left).toBe(0);
    expect(componentExtent(card, [card], true).left).toBe(-4);
    expect(componentExtent({ ...card, flippable: false }, [card], true).left).toBe(0);
  });

  it('includes boolean groups by their shape and open paths by their line', () => {
    const group = makeNode('compound', { x: 5, y: 5, width: 20, height: 20, stroke: '#000', strokeWidth: 2, strokeAlign: 'outside', fill: '#fff' });
    const part = makeNode('shape', { parent: group.id, x: 10, y: -10, width: 10, height: 10, fill: '#fff' });
    const extent = componentExtent(marker({ clipContent: false }, [group, part]));
    // The part sits at (15, -5)..(25, 5) on the face; the outside stroke adds 2.
    expect(extent.top).toBeCloseTo(-7);
    expect(extent.right).toBe(30);
    const line = makeNode('shape', { shapeKind: 'path', pathClosed: false, x: 0, y: 0, width: 30, height: 30, stroke: '#000', strokeWidth: 6,
      points: [{ x: 0, y: 15, inX: 0, inY: 0, outX: 0, outY: 0 }, { x: 40, y: 15, inX: 0, inY: 0, outX: 0, outY: 0 }] });
    expect(componentExtent(marker({ clipContent: false }, [line]))).toEqual({ left: -3, top: 0, right: 43, bottom: 30 });
  });

  it('includes what nested components draw past their layers, as the layers fit them', () => {
    const ring = marker({ id: 'ring', name: 'Ring', clipContent: false });
    const layer = (values: Partial<DesignNode>) => makeNode('component', { componentId: ring.id, x: 0, y: 0, width: 60, height: 30, fill: 'transparent', ...values });
    const host = (values: Partial<DesignNode>) => marker({ id: 'host', name: 'Host', clipContent: false, width: 60 }, [layer(values)]);
    // Stretched twice as wide: 8 px past the sides, 4 past top and bottom.
    expect(componentExtent(host({ nestedFit: 'stretch' }), [host({}), ring])).toEqual({ left: -8, top: -4, right: 68, bottom: 34 });
    // Contained: centred at its own scale.
    expect(componentExtent(host({ nestedFit: 'contain' }), [ring])).toEqual({ left: 0, top: -4, right: 60, bottom: 34 });
    // Cover crops, and a nested component that clips keeps to the layer.
    expect(componentExtent(host({ nestedFit: 'cover' }), [ring])).toEqual({ left: 0, top: 0, right: 60, bottom: 30 });
    expect(componentExtent(host({}), [{ ...ring, clipContent: undefined }])).toEqual({ left: 0, top: 0, right: 60, bottom: 30 });
    // By name too, as a bound linked component names it; a cycle stops.
    expect(componentExtent(host({ componentId: 'Ring' }), [ring]).left).toBe(-8);
    const loop = marker({ id: 'loop', name: 'Loop', clipContent: false }, [makeNode('component', { componentId: 'loop', x: 0, y: 0, width: 30, height: 30 })]);
    expect(componentExtent(loop, [loop])).toEqual({ left: 0, top: 0, right: 30, bottom: 30 });
  });

  it('is worked out once per component and catalog', () => {
    const unclipped = marker({ clipContent: false }), catalog = [unclipped];
    expect(componentExtent(unclipped, catalog)).toBe(componentExtent(unclipped, catalog));
    expect(componentExtent(unclipped, [unclipped])).toEqual(componentExtent(unclipped, catalog));
  });

  it('places what a piece draws on the table, turned and scaled about its pivot', () => {
    const piece = { x: 100, y: 100, rotation: 0, scale: 2 };
    expect(pieceBounds(piece, marker())).toEqual({ left: 70, top: 70, right: 130, bottom: 130 });
    expect(pieceBounds(piece, marker(), { left: -4, top: -4, right: 34, bottom: 34 })).toEqual({ left: 62, top: 62, right: 138, bottom: 138 });
    const corners = pieceCorners({ ...piece, rotation: 90 }, marker(), { left: -4, top: 0, right: 30, bottom: 30 });
    expect(corners[0].x).toBeCloseTo(130); expect(corners[0].y).toBeCloseTo(62);
  });

  it('draws an unclipped face without clipping, and keeps a clipped face as it was', () => {
    const unclipped = renderToStaticMarkup(<ComponentView component={marker({ clipContent: false })} />);
    expect(unclipped).toContain('unclipped-face');
    // Its shape layer draws the whole stroke.
    const shapeStyle = /<div style="([^"]*)" class="design-node node-shape"/.exec(unclipped)![1];
    expect(shapeStyle).toContain('overflow:visible');
    // A clipping face crops a centred stroke at the layer's box as before (old projects look the same), but never an outside one.
    const clipped = renderToStaticMarkup(<ComponentView component={marker({ clipContent: undefined })} />);
    expect(clipped).not.toContain('unclipped-face');
    expect(/<div style="([^"]*)" class="design-node node-shape"/.exec(clipped)![1]).not.toContain('overflow');
    const outside = renderToStaticMarkup(<ComponentView component={marker({ clipContent: undefined }, [circle({ strokeAlign: 'outside' })])} />);
    expect(/<div style="([^"]*)" class="design-node node-shape"/.exec(outside)![1]).toContain('overflow:visible');
  });

  it('lets a nested component that doesn\'t clip draw past its layer', () => {
    const ring = marker({ id: 'ring', name: 'Ring', clipContent: false });
    const host = marker({ id: 'host', name: 'Host', clipContent: false }, [makeNode('component', { componentId: ring.id, x: 0, y: 0, width: 30, height: 30, fill: 'transparent' })]);
    const html = renderToStaticMarkup(<ComponentView component={host} components={[host, ring]} />);
    expect(/<div style="([^"]*)" class="design-node node-component"/.exec(html)![1]).toContain('overflow:visible');
    // The foreignObject covers what it draws: 4 px past every side.
    expect(html).toContain('<foreignObject x="-4" y="-4" width="38" height="38">');
    const clippedRing = { ...ring, clipContent: undefined };
    const cropped = renderToStaticMarkup(<ComponentView component={host} components={[host, clippedRing]} />);
    expect(/<div style="([^"]*)" class="design-node node-component"/.exec(cropped)![1]).toContain('overflow:hidden');
    expect(cropped).toContain('<foreignObject x="0" y="0" width="30" height="30">');
  });

  it('fits thumbnails to everything a component draws', () => {
    const html = renderToStaticMarkup(<ComponentThumbnail component={marker({ clipContent: false })} width={76} />);
    // 38 drawn across 76 px: scale 2, shifted 8 px for the 4 px past the left and top.
    expect(html).toContain('width:76px;height:76px');
    expect(html).toContain('transform:translate(8px, 8px) scale(2)');
    expect(renderToStaticMarkup(<ComponentThumbnail component={marker()} width={60} />)).toContain('transform:scale(2)');
  });

  it('is off for new components and their parts, and the sample shows it', () => {
    const kinds: TemplateKind[] = ['blank', 'card', 'token', 'board', 'dice', 'book', 'artwork', 'button', 'input', 'popup', 'bag'];
    for (const kind of kinds) expect(template(kind).clipContent).toBe(false);
    for (const kind of Object.keys(PRESETS) as (keyof typeof PRESETS)[]) {
      for (const component of planPreset(project([]), kind).components) expect(component.clipContent).toBe(false);
    }
    // The templates keep their strokes within their boxes.
    for (const kind of kinds) expect(componentExtent(template(kind))).toEqual({ left: 0, top: 0, right: template(kind).width, bottom: template(kind).height });
    const sample = wildwoodProject();
    const wanderer = sample.components.find(component => component.name === 'Wanderer')!;
    expect(wanderer.clipContent).toBe(false);
    expect(extentOverflow(componentExtent(wanderer, sample.components), wanderer)).toBeGreaterThan(0);
    expect(sample.components.find(component => component.name === 'Grove name')!.front.some(node => node.strokeAlign === 'inside')).toBe(true);
  });
});

describe('Edit design', () => {
  it('opens the variant a piece shows: its back when turned over, and its row', () => {
    const card = { ...template('card'), flippable: true }, rows = card.rows.length;
    const piece = { ...makeInstance(card.id, 2, 0, 0) };
    expect(pieceVariant(piece, card)).toEqual({ face: 'front', row: 2 });
    expect(pieceVariant({ ...piece, flipped: true }, card)).toEqual({ face: 'back', row: 2 });
    // A reversed stack shows its pieces' other sides; a component that can't be flipped shows its front.
    expect(pieceVariant({ ...piece, stack: 'deck', stackReversed: true }, card)).toEqual({ face: 'back', row: 2 });
    expect(pieceVariant({ ...piece, flipped: true }, { flippable: false })).toEqual({ face: 'front', row: 2 });
    expect(startVariant(card, { face: 'back', row: rows + 5 })).toEqual({ face: 'back', row: rows - 1 });
    expect(startVariant({ rows: [] }, { face: 'front', row: 3 })).toEqual({ face: 'front', row: 0 });
    expect(startVariant(card)).toEqual({ face: 'front', row: 0 });
  });
});
