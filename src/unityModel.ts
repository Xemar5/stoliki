/**
 * A Unity asset bundle's model as Tablecraft keeps 3D models: its prefab's visible meshes as one OBJ mesh (placed by
 * their transforms, in OBJ's axes: Unity's x negated, as Tabletop Simulator reads OBJ files), its materials (colour,
 * main texture, metalness and smoothness) and their textures decoded to pictures, their alpha as the material's shader
 * uses it (none, cut out or blended; see alphaModeOf). Pure (no browser): the caller turns the pictures into files.
 * Shaders, animations, particles, lights, sounds and scripts are left out.
 */
import { readUnityAssets, unityVersionOf, type UnityAssets, type UnityObject, type UnitySerializedFile } from './unityBundle';

/** A decoded texture: RGBA, 8 bits a channel, rows from the top. */
export interface UnityPicture { name: string; width: number; height: number; rgba: Uint8Array }
export interface UnityModelMaterial { name: string; color?: string; opacity?: number; roughness?: number; metalness?: number; picture?: number }
export interface UnityModel {
  name: string;
  /** The meshes as OBJ text, a `usemtl` per material (named as in `materials`). */
  obj: string;
  materials: UnityModelMaterial[];
  pictures: UnityPicture[];
  /** What the bundle has that the model leaves out or approximates. */
  notes: string[];
}

type Fields = Record<string, unknown>;
type Vector = { x: number; y: number; z: number };
type Matrix = number[]; // 4 × 4, column-major

const CLASS = { gameObject: 1, transform: 4, material: 21, meshRenderer: 23, texture: 28, meshFilter: 33, mesh: 43, shader: 48, assetBundle: 142, skinned: 137, lodGroup: 205, rectTransform: 224 } as const;
/** Classes whose presence means part of the prefab can't come along. */
const LEFT_OUT: Record<number, string> = { 198: 'particle effects', 108: 'lights', 82: 'sounds', 95: 'animations', 111: 'animations', 114: 'scripts', 102: '3D text' };
const MAX_TRIANGLES = 1_500_000;

const vector = (value: unknown): Vector => { const v = (value ?? {}) as Partial<Vector>; return { x: Number(v.x) || 0, y: Number(v.y) || 0, z: Number(v.z) || 0 }; };
const multiply = (a: Matrix, b: Matrix): Matrix => {
  const out = new Array<number>(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return out;
};
/** Unity's TRS matrix (translation, then rotation, then scale). */
function trs(transform: Fields): Matrix {
  const q = { x: 0, y: 0, z: 0, w: 1, ...(transform.m_LocalRotation as object) } as { x: number; y: number; z: number; w: number };
  const p = vector(transform.m_LocalPosition), s = { x: 1, y: 1, z: 1, ...(transform.m_LocalScale as object) } as Vector;
  const { x, y, z, w } = q;
  const r = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0];
  return [r[0] * s.x, r[1] * s.x, r[2] * s.x, 0, r[4] * s.y, r[5] * s.y, r[6] * s.y, 0, r[8] * s.z, r[9] * s.z, r[10] * s.z, 0, p.x, p.y, p.z, 1];
}

const half = (bits: number) => {
  const sign = bits & 0x8000 ? -1 : 1, exponent = (bits >> 10) & 0x1f, fraction = bits & 0x3ff;
  return exponent === 0 ? sign * 2 ** -14 * (fraction / 1024) : exponent === 31 ? (fraction ? NaN : sign * Infinity) : sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
};
/** A vertex component's size and value, by Unity's format numbering for the bundle's version. */
function vertexFormat(format: number, version: [number, number, number]): { size: number; read: (view: DataView, at: number) => number } {
  const kinds = version[0] < 2017 ? ['float', 'half', 'unorm8', 'uint8', 'uint32']
    : version[0] < 2019 ? ['float', 'half', 'unorm8', 'unorm8', 'snorm8', 'unorm16', 'snorm16', 'uint8', 'sint8', 'uint16', 'sint16', 'uint32', 'sint32']
      : ['float', 'half', 'unorm8', 'snorm8', 'unorm16', 'snorm16', 'uint8', 'sint8', 'uint16', 'sint16', 'uint32', 'sint32'];
  switch (kinds[format]) {
    case 'float': return { size: 4, read: (v, a) => v.getFloat32(a, true) };
    case 'half': return { size: 2, read: (v, a) => half(v.getUint16(a, true)) };
    case 'unorm8': return { size: 1, read: (v, a) => v.getUint8(a) / 255 };
    case 'snorm8': return { size: 1, read: (v, a) => Math.max(-1, v.getInt8(a) / 127) };
    case 'unorm16': return { size: 2, read: (v, a) => v.getUint16(a, true) / 65535 };
    case 'snorm16': return { size: 2, read: (v, a) => Math.max(-1, v.getInt16(a, true) / 32767) };
    case 'uint8': return { size: 1, read: (v, a) => v.getUint8(a) };
    case 'sint8': return { size: 1, read: (v, a) => v.getInt8(a) };
    case 'uint16': return { size: 2, read: (v, a) => v.getUint16(a, true) };
    case 'sint16': return { size: 2, read: (v, a) => v.getInt16(a, true) };
    case 'uint32': return { size: 4, read: (v, a) => v.getUint32(a, true) };
    case 'sint32': return { size: 4, read: (v, a) => v.getInt32(a, true) };
    default: throw new Error(`A mesh uses a vertex format Tablecraft can't read (${format}).`);
  }
}

/** Unity's packed vectors (meshes saved with mesh compression): items of `m_BitSize` bits, as floats over a range or as integers. */
function unpackBits(packed: Fields, count = Number(packed.m_NumItems) || 0): number[] {
  const data = packed.m_Data as Uint8Array, bits = Number(packed.m_BitSize) || 0;
  const out: number[] = [];
  let index = 0, bit = 0;
  for (let n = 0; n < count; n++) {
    let value = 0, got = 0;
    while (got < bits) {
      value |= ((data[index] >> bit) << got) >>> 0;
      const take = Math.min(bits - got, 8 - bit);
      bit += take; got += take;
      if (bit === 8) { index++; bit = 0; }
    }
    out.push((value & (bits >= 32 ? 0xffffffff : (2 ** bits) - 1)) >>> 0);
  }
  return out;
}
const unpackFloats = (packed: Fields, count?: number) => {
  const bits = Number(packed.m_BitSize) || 0, range = Number(packed.m_Range) || 0, start = Number(packed.m_Start) || 0, max = 2 ** bits - 1;
  return unpackBits(packed, count).map(value => start + (max ? value * range / max : 0));
};

interface MeshData { positions: Float32Array; normals?: Float32Array; uvs?: Float32Array; groups: { indices: number[] }[] }

/** Reads a mesh's vertices (positions, normals, first UVs) and its submeshes' triangles. */
function readMesh(mesh: Fields, assets: UnityAssets, version: [number, number, number], notes: Set<string>): MeshData | undefined {
  const submeshes = (mesh.m_SubMeshes as Fields[] | undefined) ?? [];
  const compressed = Number(mesh.m_MeshCompression) > 0 && mesh.m_CompressedMesh;
  let positions: Float32Array, normals: Float32Array | undefined, uvs: Float32Array | undefined;
  let indexAt: (n: number) => number, indexCount: number, indexSize: number;
  if (compressed) {
    const packed = mesh.m_CompressedMesh as Fields;
    positions = Float32Array.from(unpackFloats(packed.m_Vertices as Fields));
    const count = positions.length / 3;
    const uvPacked = packed.m_UV as Fields;
    if (Number(uvPacked?.m_NumItems)) {
      const info = Number(packed.m_UVInfo) || 0, dims = info ? (info & 4 ? 1 + (info & 3) : 0) : 2;
      if (dims >= 2) {
        const all = unpackFloats(uvPacked, count * dims);
        uvs = new Float32Array(count * 2);
        for (let n = 0; n < count; n++) { uvs[n * 2] = all[n * dims]; uvs[n * 2 + 1] = all[n * dims + 1]; }
      }
    }
    const normalPacked = packed.m_Normals as Fields;
    if (Number(normalPacked?.m_NumItems)) {
      const xy = unpackFloats(normalPacked), signs = unpackBits(packed.m_NormalSigns as Fields);
      normals = new Float32Array(count * 3);
      for (let n = 0; n < count && n * 2 + 1 < xy.length; n++) {
        const x = xy[n * 2], y = xy[n * 2 + 1], z = Math.sqrt(Math.max(0, 1 - x * x - y * y)) * (signs[n] === 0 ? -1 : 1);
        normals[n * 3] = x; normals[n * 3 + 1] = y; normals[n * 3 + 2] = z;
      }
    }
    const triangles = unpackBits(packed.m_Triangles as Fields);
    indexAt = n => triangles[n]; indexCount = triangles.length; indexSize = 2;
  } else {
    const vertexData = mesh.m_VertexData as Fields;
    const count = Number(vertexData?.m_VertexCount) || 0;
    let bytes = vertexData?.m_DataSize as Uint8Array | undefined;
    if (!bytes?.length && mesh.m_StreamData) bytes = assets.stream(mesh.m_StreamData);
    if (!count || !bytes?.length) return undefined;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const channels = ((vertexData.m_Channels as Fields[] | undefined) ?? []).map(channel => ({
      stream: Number(channel.stream), offset: Number(channel.offset), format: Number(channel.format), dimension: Number(channel.dimension) & 0xf }));
    // Streams: as saved (older versions), or one after another, each aligned to 16 bytes.
    const saved = vertexData.m_Streams as Fields[] | undefined;
    const streams: { offset: number; stride: number }[] = saved?.length ? saved.map(stream => ({ offset: Number(stream.offset), stride: Number(stream.stride) })) : [];
    if (!streams.length) {
      let offset = 0;
      for (let s = 0; s <= Math.max(0, ...channels.map(channel => channel.stream)); s++) {
        const stride = channels.filter(channel => channel.stream === s && channel.dimension).reduce((sum, channel) => sum + channel.dimension * vertexFormat(channel.format, version).size, 0);
        streams.push({ offset, stride });
        offset = (offset + count * stride + 15) & ~15;
      }
    }
    const channel = (index: number, want: number) => {
      const info = channels[index];
      if (!info?.dimension) return undefined;
      const format = vertexFormat(info.format, version), stream = streams[info.stream];
      const out = new Float32Array(count * want);
      for (let n = 0; n < count; n++) {
        const at = stream.offset + info.offset + n * stream.stride;
        for (let d = 0; d < Math.min(want, info.dimension); d++) {
          const byte = at + d * format.size;
          if (byte + format.size <= bytes.length) out[n * want + d] = format.read(view, byte);
        }
      }
      return out;
    };
    positions = channel(0, 3) ?? new Float32Array(0);
    normals = channel(1, 3);
    uvs = channel(version[0] >= 2018 ? 4 : 3, 2);
    const buffer = mesh.m_IndexBuffer as Uint8Array;
    const view32 = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    indexSize = Number(mesh.m_IndexFormat) === 1 ? 4 : 2;
    indexCount = Math.floor(buffer.length / indexSize);
    indexAt = indexSize === 4 ? n => view32.getUint32(n * 4, true) : n => view32.getUint16(n * 2, true);
  }
  const vertexCount = positions.length / 3;
  const groups = submeshes.map(submesh => {
    const start = Math.floor(Number(submesh.firstByte) / indexSize), count = Number(submesh.indexCount) || 0, base = Number(submesh.baseVertex) || 0;
    const topology = Number(submesh.topology) || 0;
    const at = (n: number) => indexAt(start + n) + base;
    const indices: number[] = [];
    const push = (a: number, b: number, c: number) => { if (a < vertexCount && b < vertexCount && c < vertexCount && a !== b && b !== c && a !== c) indices.push(a, b, c); };
    if (start + count > indexCount) return { indices };
    if (topology === 0) for (let n = 0; n + 2 < count; n += 3) push(at(n), at(n + 1), at(n + 2));
    else if (topology === 2) for (let n = 0; n + 3 < count; n += 4) { push(at(n), at(n + 1), at(n + 2)); push(at(n), at(n + 2), at(n + 3)); }
    else if (topology === 1) for (let n = 0; n + 2 < count; n++) n % 2 ? push(at(n + 1), at(n), at(n + 2)) : push(at(n), at(n + 1), at(n + 2));
    else notes.add('Lines and points in meshes were left out.');
    return { indices };
  });
  return { positions, normals, uvs, groups };
}

const BLOCK = { 10: 8, 11: 16, 12: 16 } as Record<number, number>;
const PIXEL: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 4, 7: 2, 13: 2, 14: 4, 63: 1 };
/** The bytes a mip level of a texture takes. */
const levelSize = (format: number, width: number, height: number) =>
  BLOCK[format] ? Math.max(1, Math.ceil(width / 4)) * Math.max(1, Math.ceil(height / 4)) * BLOCK[format] : width * height * (PIXEL[format] ?? 0);

/** Decodes a mip level of a texture (DXT1, DXT3, DXT5 or an uncompressed format) to RGBA rows from the top. */
export function decodeTexture(format: number, width: number, height: number, data: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const put = (x: number, y: number, r: number, g: number, b: number, a: number) => {
    if (x >= width || y >= height) return;
    // Unity keeps rows from the bottom.
    const at = ((height - 1 - y) * width + x) * 4;
    rgba[at] = r; rgba[at + 1] = g; rgba[at + 2] = b; rgba[at + 3] = a;
  };
  if (format === 10 || format === 11 || format === 12) {
    const blocks = Math.ceil(width / 4), size = BLOCK[format];
    const colours = new Uint8Array(16), alphas = new Uint8Array(8), alpha = new Uint8Array(16);
    for (let by = 0; by < Math.ceil(height / 4); by++) for (let bx = 0; bx < blocks; bx++) {
      let at = (by * blocks + bx) * size;
      if (format === 12) {
        // DXT5: two alphas, six more between them, and a 3-bit choice per pixel (48 bits, read as two 24-bit halves).
        alphas[0] = data[at]; alphas[1] = data[at + 1];
        if (alphas[0] > alphas[1]) for (let i = 1; i < 7; i++) alphas[i + 1] = Math.round(((7 - i) * alphas[0] + i * alphas[1]) / 7);
        else { for (let i = 1; i < 5; i++) alphas[i + 1] = Math.round(((5 - i) * alphas[0] + i * alphas[1]) / 5); alphas[6] = 0; alphas[7] = 255; }
        const low = data[at + 2] | (data[at + 3] << 8) | (data[at + 4] << 16), high = data[at + 5] | (data[at + 6] << 8) | (data[at + 7] << 16);
        for (let p = 0; p < 16; p++) alpha[p] = alphas[((p < 8 ? low >> (p * 3) : high >> ((p - 8) * 3))) & 7];
        at += 8;
      } else if (format === 11) {
        // DXT3: a 4-bit alpha per pixel, two to a byte (the first in the low bits).
        for (let p = 0; p < 16; p++) alpha[p] = ((data[at + (p >> 1)] >> ((p & 1) * 4)) & 15) * 17;
        at += 8;
      }
      const c0 = data[at] | (data[at + 1] << 8), c1 = data[at + 2] | (data[at + 3] << 8);
      const rgb = (c: number, i: number) => { colours[i * 4] = ((c >> 11) & 31) * 255 / 31; colours[i * 4 + 1] = ((c >> 5) & 63) * 255 / 63; colours[i * 4 + 2] = (c & 31) * 255 / 31; colours[i * 4 + 3] = 255; };
      rgb(c0, 0); rgb(c1, 1);
      // DXT3 and DXT5 colour blocks always have four colours; DXT1's have three and transparency when c0 <= c1.
      const four = format !== 10 || c0 > c1;
      for (let k = 0; k < 3; k++) {
        colours[8 + k] = four ? Math.round((2 * colours[k] + colours[4 + k]) / 3) : Math.round((colours[k] + colours[4 + k]) / 2);
        colours[12 + k] = four ? Math.round((colours[k] + 2 * colours[4 + k]) / 3) : 0;
      }
      colours[11] = 255; colours[15] = four ? 255 : 0;
      const bits = (data[at + 4] | (data[at + 5] << 8) | (data[at + 6] << 16) | (data[at + 7] << 24)) >>> 0;
      for (let p = 0; p < 16; p++) {
        const c = (bits >>> (p * 2)) & 3;
        put(bx * 4 + (p & 3), by * 4 + (p >> 2), colours[c * 4], colours[c * 4 + 1], colours[c * 4 + 2], format === 10 ? colours[c * 4 + 3] : alpha[p]);
      }
    }
    return rgba;
  }
  const bytes = PIXEL[format];
  if (!bytes) throw new Error(`unsupported texture format ${format}`);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * bytes, d = data;
    switch (format) {
      case 1: put(x, y, 255, 255, 255, d[at]); break;
      case 63: put(x, y, d[at], d[at], d[at], 255); break;
      case 3: put(x, y, d[at], d[at + 1], d[at + 2], 255); break;
      case 4: put(x, y, d[at], d[at + 1], d[at + 2], d[at + 3]); break;
      case 5: put(x, y, d[at + 1], d[at + 2], d[at + 3], d[at]); break;
      case 14: put(x, y, d[at + 2], d[at + 1], d[at], d[at + 3]); break;
      case 7: { const c = d[at] | (d[at + 1] << 8); put(x, y, ((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31, 255); break; }
      case 13: { const c = d[at] | (d[at + 1] << 8); put(x, y, ((c >> 12) & 15) * 17, ((c >> 8) & 15) * 17, ((c >> 4) & 15) * 17, (c & 15) * 17); break; }
      case 2: { const c = d[at] | (d[at + 1] << 8); put(x, y, ((c >> 8) & 15) * 17, ((c >> 4) & 15) * 17, (c & 15) * 17, ((c >> 12) & 15) * 17); break; }
    }
  }
  return rgba;
}

/**
 * How a material uses its texture's alpha: not at all (Unity's opaque shaders often keep smoothness or a gloss mask
 * there), as a cut-out, or blended. Read from its shader's name, else its keywords (Standard and URP set them), else its
 * render queue (alpha test from 2450, transparent from 3000), else, for Standard and URP shaders (or one the bundle
 * doesn't hold), their mode settings: other shaders keep those from shaders they had before, unused.
 */
export type AlphaMode = 'opaque' | 'cutout' | 'blend';
export function alphaModeOf(shader: string, keywords: string, queue: number, setting: (name: string) => number | undefined = () => undefined): AlphaMode {
  if (/cutout|alpha ?test/i.test(shader)) return 'cutout';
  if (/transparent|\bfade\b|particle/i.test(shader)) return 'blend';
  const has = (keyword: string) => keywords.split(/\s+/).includes(keyword);
  if (has('_ALPHATEST_ON')) return 'cutout';
  if (has('_ALPHABLEND_ON') || has('_ALPHAPREMULTIPLY_ON') || has('_SURFACE_TYPE_TRANSPARENT')) return 'blend';
  if (queue >= 3000) return 'blend';
  if (queue >= 2450) return 'cutout';
  if (!shader || /^(Standard|Universal Render Pipeline\/)/.test(shader)) {
    const mode = setting('_Mode') ?? 0;
    if (mode >= 2 || setting('_Surface') === 1) return 'blend';
    if (mode === 1 || setting('_AlphaClip') === 1) return 'cutout';
  }
  return 'opaque';
}

/** Sets a picture's alpha as its material uses it: fully opaque, or cut (at `cutoff`) to fully opaque or clear. */
function applyAlpha(rgba: Uint8Array, mode: AlphaMode, cutoff: number) {
  if (mode === 'blend') return;
  const edge = Math.max(0, Math.min(255, cutoff * 255));
  for (let at = 3; at < rgba.length; at += 4) rgba[at] = mode === 'opaque' || rgba[at] >= edge ? 255 : 0;
}

/** Turns a texture into a picture: the largest mip level no wider or taller than `maxSide`. */
function readPicture(texture: Fields, assets: UnityAssets, maxSide: number, notes: Set<string>): UnityPicture | undefined {
  const format = Number(texture.m_TextureFormat), name = String(texture.m_Name ?? 'Texture');
  let width = Number(texture.m_Width), height = Number(texture.m_Height);
  if (!(BLOCK[format] || PIXEL[format])) {
    notes.add(format === 28 || format === 29 ? 'Crunch-compressed textures can\'t be read; materials using them keep their colour only.'
      : `Textures in some GPU formats (${format}) can't be read; materials using them keep their colour only.`);
    return undefined;
  }
  let data = texture['image data'] as Uint8Array | undefined;
  if (!data?.length) data = assets.stream(texture.m_StreamData);
  if (!data?.length || !width || !height) return undefined;
  const levels = Math.max(1, Number(texture.m_MipCount) || 1);
  let offset = 0;
  for (let level = 0; level < levels - 1 && Math.max(width, height) > maxSide; level++) {
    offset += levelSize(format, width, height);
    width = Math.max(1, width >> 1); height = Math.max(1, height >> 1);
  }
  const size = levelSize(format, width, height);
  if (offset + size > data.length) return undefined;
  return { name, width, height, rgba: decodeTexture(format, width, height, data.subarray(offset, offset + size)) };
}

const number = (value: number) => { const rounded = Math.round(value * 1e5) / 1e5; return Object.is(rounded, -0) ? '0' : String(rounded); };
const hex = (value: unknown) => {
  const c = (value ?? {}) as { r?: number; g?: number; b?: number };
  const part = (v: unknown) => Math.round(Math.min(1, Math.max(0, Number(v) || 0)) * 255).toString(16).padStart(2, '0');
  return `#${part(c.r)}${part(c.g)}${part(c.b)}`;
};
const property = <T,>(list: unknown, name: string): T | undefined => {
  for (const entry of (list as { first: unknown; second: T }[] | undefined) ?? []) {
    const key = typeof entry.first === 'string' ? entry.first : (entry.first as { name?: string })?.name;
    if (key === name) return entry.second;
  }
  return undefined;
};

/**
 * Reads a TTS asset bundle (or any Unity bundle holding a prefab) as a model. Pictures are at most `maxTexture` pixels a
 * side; `pictures: false` leaves them out (for the mesh alone).
 */
export function unityModel(bytes: Uint8Array, { maxTexture = 1024, pictures: decode = true }: { maxTexture?: number; pictures?: boolean } = {}): UnityModel {
  const assets = readUnityAssets(bytes);
  const version = unityVersionOf(assets.unityVersion);
  const notes = new Set<string>();
  const cache = new Map<UnityObject, Fields>();
  const read = (object: UnityObject) => { let value = cache.get(object); if (!value) cache.set(object, value = object.read()); return value; };
  const resolve = (file: UnitySerializedFile, pointer: unknown) => assets.resolve(file, pointer);

  // The prefab: the bundle's first listed GameObject, or else every root GameObject.
  const roots: { file: UnitySerializedFile; object: UnityObject }[] = [];
  let bundleName = '';
  for (const file of assets.files) for (const object of file.objects) {
    if (object.classId !== CLASS.assetBundle) continue;
    const bundle = read(object);
    bundleName = String(bundle.m_AssetBundleName ?? bundle.m_Name ?? '');
    for (const entry of (bundle.m_Container as { second?: { asset?: unknown } }[] | undefined) ?? []) {
      const target = resolve(file, entry.second?.asset);
      if (target?.object.classId === CLASS.gameObject) { roots.push(target); break; }
    }
  }
  const componentsOf = (file: UnitySerializedFile, gameObject: Fields) => ((gameObject.m_Component as Fields[] | undefined) ?? [])
    .map(entry => resolve(file, entry.component ?? entry.second)).filter((found): found is NonNullable<typeof found> => !!found);
  if (!roots.length) for (const file of assets.files) for (const object of file.objects) {
    if (object.classId !== CLASS.gameObject) continue;
    const transform = componentsOf(file, read(object)).find(found => found.object.classId === CLASS.transform || found.object.classId === CLASS.rectTransform);
    if (transform && !resolve(transform.file, read(transform.object).m_Father)) roots.push({ file, object });
  }
  if (!roots.length) throw new Error('This bundle has no model (no GameObject) to show.');

  // Renderers of lower levels of detail are left out: the most detailed level shows.
  const lowerDetail = new Set<UnityObject>();
  for (const file of assets.files) for (const object of file.objects) {
    if (object.classId !== CLASS.lodGroup) continue;
    ((read(object).m_LODs as Fields[] | undefined) ?? []).slice(1).forEach(lod => ((lod.renderers as Fields[] | undefined) ?? [])
      .forEach(entry => { const found = resolve(file, entry.renderer); if (found) lowerDetail.add(found.object); }));
  }

  const materials: UnityModelMaterial[] = [], pictures: UnityPicture[] = [];
  // A texture's picture per way its materials use its alpha (each bakes that into the picture).
  const materialIndex = new Map<UnityObject, number>(), pictureIndex = new Map<UnityObject, Partial<Record<AlphaMode, number>>>();
  const shaderName = (file: UnitySerializedFile, pointer: unknown) => {
    const found = resolve(file, pointer);
    if (found?.object.classId !== CLASS.shader) return '';
    try {
      const shader = read(found.object), parsed = shader.m_ParsedForm as Fields | undefined;
      return String(parsed?.m_Name || shader.m_Name || /Shader\s+"([^"]+)"/.exec(String(shader.m_Script ?? ''))?.[1] || '');
    } catch { return ''; }
  };
  const materialName = (found: { file: UnitySerializedFile; object: UnityObject } | undefined) => {
    if (!found) return 'default';
    let index = materialIndex.get(found.object);
    if (index === undefined) {
      const material = read(found.object), saved = (material.m_SavedProperties ?? {}) as Fields;
      const taken = new Set(materials.map(item => item.name));
      let name = (String(material.m_Name || 'Material').replace(/\s+/g, ' ').trim() || 'Material').slice(0, 90);
      for (let n = 2; taken.has(name); n++) name = `${String(material.m_Name).slice(0, 86)} ${n}`;
      const entry: UnityModelMaterial = { name };
      // Keywords: one string before Unity 2021, valid and invalid lists after.
      const keywords = String(material.m_ShaderKeywords ?? '') || [...(material.m_ValidKeywords as unknown[] | undefined) ?? []].join(' ');
      const alpha = alphaModeOf(shaderName(found.file, material.m_Shader), keywords, Number(material.m_CustomRenderQueue ?? -1),
        setting => { const value = property<number>(saved.m_Floats, setting); return value === undefined ? undefined : Number(value); });
      const colour = property<{ r: number; g: number; b: number; a: number }>(saved.m_Colors, '_Color') ?? property(saved.m_Colors, '_BaseColor');
      if (colour) {
        entry.color = hex(colour);
        if (alpha === 'blend' && Number(colour.a) < 1) entry.opacity = Math.max(0, Math.min(1, Number(colour.a)));
      }
      const metallic = property<number>(saved.m_Floats, '_Metallic'), gloss = property<number>(saved.m_Floats, '_Glossiness') ?? property<number>(saved.m_Floats, '_Smoothness');
      // Unity's specular setup (its specular map's keyword) leaves the metallic value unused.
      if (metallic !== undefined && !keywords.split(/\s+/).includes('_SPECGLOSSMAP')) entry.metalness = Math.max(0, Math.min(1, metallic));
      if (gloss !== undefined) entry.roughness = Math.max(0, Math.min(1, 1 - gloss));
      const main = property<{ m_Texture?: unknown }>(saved.m_TexEnvs, '_MainTex') ?? property<{ m_Texture?: unknown }>(saved.m_TexEnvs, '_BaseMap');
      const texture = main && resolve(found.file, main.m_Texture);
      if (decode && texture?.object.classId === CLASS.texture) {
        const known = pictureIndex.get(texture.object) ?? {};
        pictureIndex.set(texture.object, known);
        let picture = known[alpha];
        if (picture === undefined) {
          const decoded = readPicture(read(texture.object), assets, maxTexture, notes);
          if (decoded) {
            applyAlpha(decoded.rgba, alpha, Number(property<number>(saved.m_Floats, '_Cutoff') ?? 0.5));
            picture = known[alpha] = pictures.push(decoded) - 1;
          }
        }
        if (picture !== undefined) entry.picture = picture;
      }
      index = materials.push(entry) - 1;
      materialIndex.set(found.object, index);
    }
    return materials[index].name;
  };

  const lines: string[] = [];
  let vertexBase = 0, uvBase = 0, normalBase = 0, triangles = 0;
  const visit = (file: UnitySerializedFile, gameObjectObject: UnityObject, parent: Matrix) => {
    const gameObject = read(gameObjectObject);
    if (gameObject.m_IsActive === false) return;
    const components = componentsOf(file, gameObject);
    const transformFound = components.find(found => found.object.classId === CLASS.transform || found.object.classId === CLASS.rectTransform);
    const transform = transformFound ? read(transformFound.object) : {};
    const world = multiply(parent, trs(transform));
    for (const found of components) if (LEFT_OUT[found.object.classId]) notes.add(`Its ${LEFT_OUT[found.object.classId]} were left out.`);
    const renderer = components.find(found => (found.object.classId === CLASS.meshRenderer || found.object.classId === CLASS.skinned) && !lowerDetail.has(found.object));
    const filter = components.find(found => found.object.classId === CLASS.meshFilter);
    const rendererFields = renderer && read(renderer.object);
    const meshPointer = renderer?.object.classId === CLASS.skinned ? rendererFields?.m_Mesh : filter && read(filter.object).m_Mesh;
    const meshFound = rendererFields && rendererFields.m_Enabled !== false && rendererFields.m_Enabled !== 0 ? resolve(renderer!.file, meshPointer) : undefined;
    if (renderer?.object.classId === CLASS.skinned) notes.add('Skinned (animated) meshes show in their resting pose.');
    if (meshFound && triangles < MAX_TRIANGLES) {
      const mesh = readMesh(read(meshFound.object), assets, version, notes);
      if (mesh) {
        const names = ((rendererFields!.m_Materials as unknown[] | undefined) ?? []).map(pointer => materialName(resolve(renderer!.file, pointer)));
        lines.push(`o ${String(gameObject.m_Name || 'Mesh').replace(/\s+/g, '_') || 'Mesh'}`);
        const p = mesh.positions, count = p.length / 3;
        for (let n = 0; n < count; n++) {
          const x = p[n * 3], y = p[n * 3 + 1], z = p[n * 3 + 2];
          const wx = world[0] * x + world[4] * y + world[8] * z + world[12], wy = world[1] * x + world[5] * y + world[9] * z + world[13], wz = world[2] * x + world[6] * y + world[10] * z + world[14];
          lines.push(`v ${number(-wx)} ${number(wy)} ${number(wz)}`);
        }
        if (mesh.uvs) for (let n = 0; n < count; n++) lines.push(`vt ${number(mesh.uvs[n * 2])} ${number(mesh.uvs[n * 2 + 1])}`);
        if (mesh.normals) {
          // Normals turn with the transform's inverse transpose (its rotation, over its scale).
          const sx = Math.hypot(world[0], world[1], world[2]) || 1, sy = Math.hypot(world[4], world[5], world[6]) || 1, sz = Math.hypot(world[8], world[9], world[10]) || 1;
          for (let n = 0; n < count; n++) {
            const x = mesh.normals[n * 3] / sx / sx, y = mesh.normals[n * 3 + 1] / sy / sy, z = mesh.normals[n * 3 + 2] / sz / sz;
            const nx = world[0] * x + world[4] * y + world[8] * z, ny = world[1] * x + world[5] * y + world[9] * z, nz = world[2] * x + world[6] * y + world[10] * z;
            const length = Math.hypot(nx, ny, nz) || 1;
            lines.push(`vn ${number(-nx / length)} ${number(ny / length)} ${number(nz / length)}`);
          }
        }
        // Negating x mirrors the mesh, so its triangles turn the other way round; a mirroring transform does too.
        const mirrored = (world[0] * (world[5] * world[10] - world[6] * world[9]) - world[4] * (world[1] * world[10] - world[2] * world[9]) + world[8] * (world[1] * world[6] - world[2] * world[5])) < 0;
        const corner = (index: number) => {
          const v = vertexBase + index + 1;
          return mesh.uvs && mesh.normals ? `${v}/${uvBase + index + 1}/${normalBase + index + 1}` : mesh.uvs ? `${v}/${uvBase + index + 1}`
            : mesh.normals ? `${v}//${normalBase + index + 1}` : String(v);
        };
        mesh.groups.forEach((group, index) => {
          if (!group.indices.length) return;
          lines.push(`usemtl ${names[Math.min(index, names.length - 1)] ?? 'default'}`);
          for (let n = 0; n + 2 < group.indices.length; n += 3) {
            const [a, b, c] = [group.indices[n], group.indices[n + 1], group.indices[n + 2]];
            lines.push(mirrored ? `f ${corner(a)} ${corner(b)} ${corner(c)}` : `f ${corner(a)} ${corner(c)} ${corner(b)}`);
            triangles++;
          }
        });
        vertexBase += count; if (mesh.uvs) uvBase += count; if (mesh.normals) normalBase += count;
      } else notes.add('Some meshes had no vertices Tablecraft could read.');
    } else if (meshPointer && !meshFound && rendererFields) notes.add('Some meshes are in other bundles and were left out.');
    if (triangles >= MAX_TRIANGLES) notes.add('Very detailed models were cut short.');
    for (const child of (transform.m_Children as unknown[] | undefined) ?? []) {
      const childTransform = resolve(transformFound!.file, child);
      const childObject = childTransform && resolve(childTransform.file, read(childTransform.object).m_GameObject);
      if (childObject) visit(childObject.file, childObject.object, world);
    }
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const root of roots) visit(root.file, root.object, identity);
  if (!vertexBase) throw new Error('This bundle\'s model has no meshes Tablecraft can read.');
  const rootName = String(read(roots[0].object).m_Name ?? '') || bundleName || 'Asset bundle';
  return { name: rootName, obj: `# ${rootName}, from a Unity asset bundle\n${lines.join('\n')}\n`, materials, pictures, notes: [...notes] };
}
