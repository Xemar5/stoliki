/**
 * Unity asset bundles as 3D models in the browser: src/unityModel.ts reads the bundle (loaded only when a bundle is
 * imported), and its textures are encoded as pictures (WebP, or PNG where the browser can't write WebP).
 */
import { MAX_ASSET_BYTES, uid, type Component } from './domain';
import { bytesToBase64 } from './assets';
import type { UnityPicture } from './unityModel';

export interface BundlePicture { name: string; mime: 'image/webp' | 'image/png'; data: string; width: number; height: number }
/** A bundle's model: its meshes as OBJ text, its materials (with their textures as pictures) and what it left out. */
export interface BundleModel {
  name: string; obj: string; notes: string[];
  materials: { name: string; color?: string; opacity?: number; roughness?: number; metalness?: number; texture?: BundlePicture }[];
}

/** Encodes a decoded texture as a picture file (base64). */
export async function encodePicture(picture: UnityPicture): Promise<BundlePicture> {
  const { width, height } = picture;
  const data = new Uint8ClampedArray(picture.rgba.length);
  data.set(picture.rgba);
  const pixels = new ImageData(data, width, height);
  let blob: Blob | null;
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')!.putImageData(pixels, 0, 0);
    blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.88 });
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    canvas.getContext('2d')!.putImageData(pixels, 0, 0);
    blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.88));
  }
  if (!blob) throw new Error(`The texture ${picture.name} couldn't be encoded.`);
  return { name: picture.name, mime: blob.type === 'image/webp' ? 'image/webp' : 'image/png', data: bytesToBase64(new Uint8Array(await blob.arrayBuffer())), width, height };
}

/**
 * Pictures already encoded, by their pixels: bundles of a set often each carry the same textures (a map's tiles their
 * trees and ground), which then come out as the same picture object, encoded once.
 */
export type PictureCache = Map<string, Promise<BundlePicture>>;
async function encodeOnce(picture: UnityPicture, cache: PictureCache): Promise<BundlePicture> {
  if (!globalThis.crypto?.subtle) return encodePicture(picture);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', picture.rgba as Uint8Array<ArrayBuffer>));
  const key = `${picture.width}x${picture.height}:${bytesToBase64(digest)}`;
  let encoded = cache.get(key);
  if (!encoded) {
    cache.set(key, encoded = encodePicture(picture));
    encoded.catch(() => cache.delete(key));
  }
  return encoded;
}

/** Reads an asset bundle's model, its textures at most `maxTexture` pixels a side (encoded once across a `cache`). */
export async function readBundleModel(bytes: Uint8Array, maxTexture = 1024, cache: PictureCache = new Map()): Promise<BundleModel> {
  const { unityModel } = await import('./unityModel');
  const model = unityModel(bytes, { maxTexture });
  const pictures = await Promise.all(model.pictures.map(picture => encodeOnce(picture, cache)));
  return {
    name: model.name, obj: model.obj, notes: model.notes,
    materials: model.materials.map(({ picture, ...material }) => ({ ...material, ...(picture !== undefined ? { texture: pictures[picture] } : {}) })),
  };
}

/** Whether a file is a Unity asset bundle (UnityFS). */
export async function isBundleFile(file: File) {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  return String.fromCharCode(...head.subarray(0, 7)) === 'UnityFS' && head[7] === 0;
}

/** The largest bundle file read (bundles are compressed; the model they make must still fit the 5 MiB a file may take). */
export const MAX_BUNDLE_BYTES = 200 * 1024 * 1024;

/**
 * Textures shared by the bundles imported together: pictures encoded so far, and the texture components (by their file's
 * data, the project's own included) the models' materials can use instead of a copy.
 */
export interface BundleBatch { pictures: PictureCache; textures: Map<string, string> }
export const bundleBatch = (existing: readonly Component[] = []): BundleBatch => ({
  pictures: new Map(),
  textures: new Map(existing.filter(item => item.kind === 'texture' && item.asset).map(item => [item.asset!.data, item.id])),
});

/**
 * An asset bundle file as library components: a 3D model (its meshes as OBJ, its materials) and a texture per picture its
 * materials use that the `batch` doesn't have yet, the model first. What the bundle held that couldn't come along is in
 * `notes`.
 */
export async function bundleComponents(file: File, batch: BundleBatch = bundleBatch()): Promise<{ components: Component[]; notes: string[] }> {
  if (file.size > MAX_BUNDLE_BYTES) throw new Error(`"${file.name}" is too large to read.`);
  const model = await readBundleModel(new Uint8Array(await file.arrayBuffer()), 1024, batch.pictures);
  const mesh = new TextEncoder().encode(model.obj);
  if (mesh.length > MAX_ASSET_BYTES) throw new Error(`"${file.name}"'s model is larger than 5 MiB as a mesh, the limit for an imported file.`);
  const base = { width: 200, height: 200, color: 'transparent', front: [], back: [], csv: '', rows: [], flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '' };
  const made: Component[] = [];
  for (const { texture: picture } of model.materials) if (picture && !batch.textures.has(picture.data)) {
    const texture: Component = { ...base, id: uid('asset'), name: picture.name.slice(0, 100) || 'Texture', kind: 'texture',
      asset: { name: `${picture.name.slice(0, 190) || 'texture'}.${picture.mime === 'image/webp' ? 'webp' : 'png'}`, mime: picture.mime, data: picture.data } };
    batch.textures.set(picture.data, texture.id);
    made.push(texture);
  }
  const name = (file.name.replace(/\.[^.]+$/, '') || model.name).slice(0, 100);
  const component: Component = {
    ...base, id: uid('asset'), name, kind: 'model',
    asset: { name: `${name}.obj`, mime: 'model/obj', data: bytesToBase64(mesh) },
    model: {
      materials: model.materials.map(({ texture, ...material }) => ({ ...material, ...(texture ? { texture: batch.textures.get(texture.data)! } : {}) })),
      snapshots: [],
    },
  };
  return { components: [component, ...made], notes: model.notes };
}
