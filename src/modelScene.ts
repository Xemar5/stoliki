/**
 * Drawing 3D models (three.js, loaded only when a model is shown or imported): an OBJ mesh with its materials, lit the
 * same way in the designer's viewer and in snapshots, and snapshots framed tightly around the turned model on a
 * transparent background. See src/modelMath.ts for the axes and turns.
 */
import * as THREE from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import type { ModelMaterial } from './domain';
import type { Quaternion } from './modelMath';

/** A model ready to draw: the mesh under a pivot that takes its turn, and what to free afterwards. */
export interface LoadedModel {
  pivot: THREE.Group;
  /** The mesh's materials by name ('' for one without a name). */
  materials: string[];
  vertices: number;
  dispose: () => void;
}

const ROUGHNESS = 0.6;
/** An untextured material without a colour of its own: a light grey, so its faces' shading shows. */
const PLAIN = '#d4d8cc';

/**
 * Builds a model from OBJ text, its materials set as `settings` say (by the mesh's name for them, '' for the rest).
 * `texture` turns a material's texture (a texture component's id or a web address) into a picture address.
 */
export async function loadModel(obj: string, settings: ModelMaterial[], texture: (reference: string) => string | undefined): Promise<LoadedModel> {
  const object = new OBJLoader().parse(obj);
  const textures = new Map<string, Promise<THREE.Texture | undefined>>();
  const loadTexture = (src: string) => {
    let loading = textures.get(src);
    if (!loading) {
      const loader = new THREE.TextureLoader();
      loader.setCrossOrigin('anonymous');
      loading = loader.loadAsync(src).then(map => { map.colorSpace = THREE.SRGBColorSpace; return map; }, () => undefined);
      textures.set(src, loading);
    }
    return loading;
  };
  const names = new Set<string>(), made: THREE.Material[] = [], pending: Promise<void>[] = [];
  const materialFor = (name: string) => {
    names.add(name);
    const own = settings.find(item => item.name === name) ?? settings.find(item => item.name === '');
    const opacity = own?.opacity ?? 1;
    const material = new THREE.MeshStandardMaterial({
      name, color: new THREE.Color(own?.color && /^#[0-9a-f]{6}/i.test(own.color) ? own.color.slice(0, 7) : own?.texture ? '#ffffff' : PLAIN),
      roughness: own?.roughness ?? ROUGHNESS, metalness: own?.metalness ?? 0,
      transparent: opacity < 1, opacity, side: THREE.DoubleSide,
      // A texture's clear parts are cut away (as Tabletop Simulator does, and leaves' and fences' textures need); a
      // see-through material keeps its faint parts, as this tests its opacity times the texture's.
      alphaTest: own?.texture ? opacity < 1 ? 0.01 : 0.5 : 0,
    });
    const src = own?.texture ? texture(own.texture) : undefined;
    if (src) pending.push(loadTexture(src).then(map => { if (map) { material.map = map; material.needsUpdate = true; } }));
    made.push(material);
    return material;
  };
  let vertices = 0;
  object.traverse(child => {
    if (!(child instanceof THREE.Mesh)) return;
    const geometry = child.geometry as THREE.BufferGeometry;
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    vertices += geometry.getAttribute('position').count;
    const old = child.material as THREE.Material | THREE.Material[];
    child.material = Array.isArray(old) ? old.map(item => materialFor(item.name ?? '')) : materialFor(old.name ?? '');
    (Array.isArray(old) ? old : [old]).forEach(item => item.dispose());
  });
  await Promise.all(pending);
  const pivot = new THREE.Group();
  pivot.add(object);
  return {
    pivot, materials: [...names], vertices,
    dispose: () => {
      object.traverse(child => { if (child instanceof THREE.Mesh) (child.geometry as THREE.BufferGeometry).dispose(); });
      made.forEach(material => material.dispose());
      void Promise.all(textures.values()).then(maps => maps.forEach(map => map?.dispose()));
    },
  };
}

/** A scene with the model and lights that sit with the camera, so the side facing the viewer is always lit. */
export function modelScene(model: LoadedModel): { scene: THREE.Scene; camera: THREE.OrthographicCamera } {
  const scene = new THREE.Scene();
  scene.add(model.pivot);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000);
  camera.position.set(0, 0, 100);
  camera.lookAt(0, 0, 0);
  const key = new THREE.DirectionalLight(0xffffff, 1.7);
  key.position.set(-3, 4, 4);
  const fill = new THREE.DirectionalLight(0xffffff, 0.45);
  fill.position.set(4, -1, 3);
  camera.add(key, fill, new THREE.AmbientLight(0xffffff, 0.5));
  scene.add(camera);
  return { scene, camera };
}

/**
 * Sets a loaded model's materials' colour, roughness, metalness and opacity as `settings` say (by name, '' for the rest,
 * as loadModel does), without loading it again; their textures stay. For previews while a material is being changed.
 */
export function tuneModel(model: LoadedModel, settings: ModelMaterial[]) {
  model.pivot.traverse(child => {
    if (!(child instanceof THREE.Mesh)) return;
    for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
      if (!(material instanceof THREE.MeshStandardMaterial)) continue;
      const own = settings.find(item => item.name === material.name) ?? settings.find(item => item.name === '');
      const opacity = own?.opacity ?? 1;
      material.color.set(own?.color && /^#[0-9a-f]{6}/i.test(own.color) ? own.color.slice(0, 7) : material.map || own?.texture ? '#ffffff' : PLAIN);
      material.roughness = own?.roughness ?? ROUGHNESS;
      material.metalness = own?.metalness ?? 0;
      material.opacity = opacity;
      material.transparent = opacity < 1;
      material.needsUpdate = true;
    }
  });
}

/**
 * Turns the model (a quaternion on its own axes) about its centre, which sits at the origin. `precise` measures the turned
 * vertices (slower) instead of the turned boxes around its meshes, which can reach beyond it.
 */
export function turnModel(model: LoadedModel, rotation: Quaternion, precise = false) {
  const mesh = model.pivot.children[0];
  mesh.position.set(0, 0, 0);
  model.pivot.quaternion.set(...rotation);
  model.pivot.updateMatrixWorld(true);
  const centre = new THREE.Box3().setFromObject(model.pivot, precise).getCenter(new THREE.Vector3());
  // Move the mesh inside the pivot so the turned model's centre is at the origin.
  const local = model.pivot.worldToLocal(centre.clone());
  mesh.position.sub(local);
  model.pivot.updateMatrixWorld(true);
}

/** The turned model's bounds on the picture (its width and height, in the mesh's units). */
export function modelBounds(model: LoadedModel, precise = false): { width: number; height: number; radius: number } {
  const box = new THREE.Box3().setFromObject(model.pivot, precise), size = box.getSize(new THREE.Vector3());
  return { width: size.x, height: size.y, radius: box.getBoundingSphere(new THREE.Sphere()).radius };
}

/**
 * Draws the turned model framed tightly (its bounds fill the picture, `longSide` pixels along the longer one) on a
 * transparent background, and returns the picture (base64, PNG or WebP) with its size.
 */
export function snapshotModel(model: LoadedModel, rotation: Quaternion, longSide: number, mime: 'image/png' | 'image/webp' = 'image/png'):
  { data: string; width: number; height: number; mime: 'image/png' | 'image/webp' } {
  turnModel(model, rotation, true);
  const bounds = modelBounds(model, true);
  const aspect = Math.max(1e-6, bounds.width) / Math.max(1e-6, bounds.height);
  const width = Math.max(1, Math.round(aspect >= 1 ? longSide : longSide * aspect)), height = Math.max(1, Math.round(aspect >= 1 ? longSide / aspect : longSide));
  const { scene, camera } = modelScene(model);
  camera.left = -bounds.width / 2; camera.right = bounds.width / 2; camera.top = bounds.height / 2; camera.bottom = -bounds.height / 2;
  camera.near = 0.01; camera.far = bounds.radius * 4 + 200;
  camera.updateProjectionMatrix();
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  try {
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.render(scene, camera);
    const url = canvas.toDataURL(mime, 0.92);
    // Browsers that can't write WebP write PNG.
    return { data: url.slice(url.indexOf(',') + 1), width, height, mime: url.startsWith('data:image/webp') ? 'image/webp' : 'image/png' };
  } finally {
    scene.remove(model.pivot);
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
