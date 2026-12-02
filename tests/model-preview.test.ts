import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { loadModel, tuneModel } from '../src/modelScene';

const OBJ = ['mtllib x.mtl', 'v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'v 0 0 1', 'usemtl wood', 'f 1 2 3', 'usemtl stone', 'f 1 3 4'].join('\n');
const materials = (model: Awaited<ReturnType<typeof loadModel>>) => {
  const found: THREE.MeshStandardMaterial[] = [];
  model.pivot.traverse(child => { if (child instanceof THREE.Mesh) found.push(...(Array.isArray(child.material) ? child.material : [child.material])); });
  return Object.fromEntries(found.map(material => [material.name, material]));
};

describe('previewing a 3D model’s materials', () => {
  it('tunes the loaded materials in place, by name and with the settings for all of them, as loading would', async () => {
    const model = await loadModel(OBJ, [], () => undefined);
    const before = materials(model);
    tuneModel(model, [{ name: 'wood', color: '#aa5500', roughness: .2, metalness: .7, opacity: .5 }, { name: '', color: '#336699' }]);
    const after = materials(model);
    // The same material objects, not new ones: nothing is loaded again.
    expect(after.wood).toBe(before.wood);
    expect(after.wood.color.getHexString()).toBe(new THREE.Color('#aa5500').getHexString());
    expect(after.wood).toMatchObject({ roughness: .2, metalness: .7, opacity: .5, transparent: true });
    expect(after.stone.color.getHexString()).toBe(new THREE.Color('#336699').getHexString());
    expect(after.stone).toMatchObject({ roughness: .6, metalness: 0, opacity: 1, transparent: false });
    // Back to the saved settings once the preview ends.
    tuneModel(model, []);
    expect(after.wood).toMatchObject({ roughness: .6, opacity: 1, transparent: false });
    expect(after.wood.color.getHexString()).toBe(new THREE.Color('#d4d8cc').getHexString());
    model.dispose();
  });
});
