import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assetMime, importAsset, isObjMesh } from '../src/assets';
import { applyCommand, makeNode, modelSnapshot, resolveImage, validateProject, type Component, type ModelSnapshot } from '../src/domain';
import { exportComponentBundle, parseComponentBundle, remapComponentBundle } from '../src/storage';
import { objVertices, quaternionOf, ttsView, viewSize, type Matrix3 } from '../src/modelMath';
import { starterTable } from './fixtures';

const HOUSE = readFileSync(new URL('./fixtures-models/house.obj', import.meta.url), 'utf8');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhAH/1RTV0wAAAABJRU5ErkJggg==';
const apply = (m: Matrix3, [x, y, z]: number[]) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z].map(value => Math.round(value * 1e9) / 1e9 || 0);
const det = (m: Matrix3) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
const shot = (name: string, data = PNG): ModelSnapshot => ({ id: `shot-${name.replace(/\W/g, '')}`, name, width: 1, height: 1, mime: 'image/png', data, rotation: [0, 0, 0, 1] });
const model = (extra: Partial<Component> = {}): Component => ({
  id: 'model-house', name: 'House', kind: 'model', width: 200, height: 200, color: 'transparent', front: [], back: [], csv: '', rows: [],
  flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '',
  asset: { name: 'house.obj', mime: 'model/obj', data: Buffer.from(HOUSE).toString('base64') }, model: { materials: [], snapshots: [] }, ...extra,
});
const withComponents = (...components: Component[]) => { const project = starterTable(); project.components.push(...components); return project; };

describe('3D model geometry', () => {
  it('read an OBJ mesh\'s vertices, not its texture coordinates or normals', () => {
    expect([...objVertices('# box\nv 1 2 3\nvt 0.5 0.5\nvn 0 1 0\n  v -1 -2.5 3e1\nv x y z\nf 1 2 3')]).toEqual([1, 2, 3, -1, -2.5, 30]);
    expect(objVertices(HOUSE)).toHaveLength(30);
  });

  it('show a TTS object from above as the bottom seat sees it, and from below turned over left to right', () => {
    const top = ttsView(0, 0, 'top'), bottom = ttsView(0, 0, 'bottom');
    // From above: the mesh's x to the right, its -z up the picture, its top towards the viewer.
    expect(apply(top, [1, 0, 0])).toEqual([1, 0, 0]);
    expect(apply(top, [0, 0, -1])).toEqual([0, 1, 0]);
    expect(apply(top, [0, 1, 0])).toEqual([0, 0, 1]);
    // From below: turned over about the picture's vertical axis, so x runs the other way and the top faces away.
    expect(apply(bottom, [1, 0, 0])).toEqual([-1, 0, 0]);
    expect(apply(bottom, [0, 0, -1])).toEqual([0, 1, 0]);
    expect(apply(bottom, [0, 1, 0])).toEqual([0, 0, -1]);
    // Tipped forward (rotX 90), a piece facing the bottom seat shows its top towards that seat: down the picture.
    expect(apply(ttsView(90, 0, 'top'), [0, 1, 0])).toEqual([0, -1, 0]);
    // Upside down (rotZ 180), its underside is on top.
    expect(apply(ttsView(0, 180, 'top'), [0, -1, 0])).toEqual([0, 0, 1]);
    // Always a turn, never a mirror image.
    for (const [x, z] of [[0, 0], [90, 0], [0, 90], [33, -71], [180, 45]]) for (const side of ['top', 'bottom'] as const) expect(det(ttsView(x, z, side))).toBeCloseTo(1, 9);
  });

  it('turn views into quaternions and measure turned meshes', () => {
    const half = Math.SQRT1_2;
    // From above, level: a quarter turn about x.
    expect(quaternionOf(ttsView(0, 0, 'top')).map(value => Number(value.toFixed(6)))).toEqual([Number(half.toFixed(6)), 0, 0, Number(half.toFixed(6))]);
    expect(quaternionOf([1, 0, 0, 0, 1, 0, 0, 0, 1])).toEqual([0, 0, 0, 1]);
    const box = objVertices('v -2 0 -1\nv 2 0 -1\nv 2 1 1\nv -2 1 1');
    expect(viewSize(box, ttsView(0, 0, 'top'))).toEqual({ width: 4, height: 2 });
    const tipped = viewSize(box, ttsView(90, 0, 'top'))!;
    expect([tipped.width, tipped.height].map(value => Number(value.toFixed(9)))).toEqual([4, 1]);
    expect(viewSize(new Float64Array(), ttsView(0, 0, 'top'))).toBeUndefined();
  });
});

describe('3D model components', () => {
  it('import OBJ files as models, and tell them from other files', async () => {
    expect(isObjMesh(new TextEncoder().encode(HOUSE))).toBe(true);
    expect(isObjMesh(Uint8Array.from(atob(PNG), c => c.charCodeAt(0)))).toBe(false);
    expect(isObjMesh(new TextEncoder().encode('just some text\nwith lines'))).toBe(false);
    expect(assetMime(new TextEncoder().encode(HOUSE))).toBe('model/obj');
    const imported = await importAsset(new File([HOUSE], 'house.obj'), 'model');
    expect(imported).toMatchObject({ kind: 'model', name: 'house', asset: { mime: 'model/obj' }, model: { materials: [], snapshots: [] } });
    await expect(importAsset(new File([HOUSE], 'house.obj'), 'texture')).rejects.toThrow(/is a 3D model/);
    validateProject(withComponents(imported));
  });

  it('keep a mesh imported or at a web address, with materials and uniquely named snapshots', () => {
    validateProject(withComponents(model()));
    validateProject(withComponents(model({ asset: undefined, model: { url: 'https://example.com/house.obj', materials: [], snapshots: [] } })));
    expect(() => validateProject(withComponents(model({ asset: undefined })))).toThrow(/matching texture, font or 3D model/);
    expect(() => validateProject(withComponents(model({ asset: { name: 'x.png', mime: 'image/png', data: PNG } })))).toThrow(/matching/);
    expect(() => validateProject(withComponents(model({ model: { materials: [], snapshots: [shot('Top'), { ...shot('top'), id: 'other' }] } })))).toThrow(/two snapshots with the same name/);
    expect(() => validateProject(withComponents(model({ model: { materials: [{ name: 'roof', texture: 'missing-texture' }], snapshots: [] } })))).toThrow(/missing texture/);
    validateProject(withComponents(model({ model: { materials: [{ name: 'roof', texture: 'https://example.com/roof.png', color: '#aa3322', roughness: 0.4, metalness: 0, opacity: 1 }], snapshots: [] } })));
    // Only models have model settings, and models carry no layers.
    const table = withComponents();
    table.components[1] = { ...table.components[1], model: { materials: [], snapshots: [] } };
    expect(() => validateProject(table)).toThrow(/Only models/);
    expect(() => validateProject(withComponents(model({ front: [makeNode('text')] })))).toThrow(/Assets cannot contain layers/);
  });

  it('take a material\'s texture along in component bundles, and drop it when the texture is deleted', () => {
    const roof: Component = { ...model(), id: 'texture-roof', name: 'Roof', kind: 'texture', asset: { name: 'roof.png', mime: 'image/png', data: PNG }, model: undefined };
    const house = model({ model: { materials: [{ name: 'roof', texture: roof.id, color: '#aa3322' }, { name: 'walls', texture: 'https://example.com/wall.png' }], snapshots: [] } });
    const project = validateProject(withComponents(roof, house));
    const bundle = exportComponentBundle(house, project.components);
    expect(bundle.components.map(item => item.id)).toEqual([roof.id, house.id]);
    const [newRoof, newHouse] = remapComponentBundle(parseComponentBundle(JSON.stringify(bundle))).components;
    expect(newHouse.model!.materials).toEqual([{ name: 'roof', texture: newRoof.id, color: '#aa3322' }, { name: 'walls', texture: 'https://example.com/wall.png' }]);
    const after = applyCommand(project, { type: 'removeComponent', id: roof.id });
    expect(after.components.find(item => item.id === house.id)!.model!.materials).toEqual([{ name: 'roof', color: '#aa3322' }, { name: 'walls', texture: 'https://example.com/wall.png' }]);
  });

  it('let image layers show a model\'s snapshot by name (or its first), and count snapshots as imported files', () => {
    const house = model({ model: { materials: [], snapshots: [shot('Front'), shot('Top', 'AAAA')] } });
    const catalog = new Map([[house.id, house]]);
    expect(resolveImage({ textureId: house.id, text: '', snapshot: 'top' }, {}, catalog)).toBe('data:image/png;base64,AAAA');
    expect(resolveImage({ textureId: house.id, text: '', snapshot: '{{view}}' }, { view: 'Top' }, catalog)).toBe('data:image/png;base64,AAAA');
    expect(resolveImage({ textureId: house.id, text: '', snapshot: 'Side' }, {}, catalog)).toBe(`data:image/png;base64,${PNG}`);
    expect(modelSnapshot(model())).toBeUndefined();
    const project = withComponents(house);
    project.components[1] = { ...project.components[1], front: [makeNode('image', { textureId: house.id, snapshot: 'Top' })] };
    validateProject(project);
    // Five 4.9 MiB snapshots are past the 20 MiB of imported files a project holds.
    const big = 'A'.repeat(Math.floor(4.9 * 1024 * 1024 / 3) * 4);
    expect(() => validateProject(withComponents(model({ model: { materials: [], snapshots: ['a', 'b', 'c', 'd', 'e'].map(name => shot(name, big)) } })))).toThrow(/20 MiB/);
  });
});
