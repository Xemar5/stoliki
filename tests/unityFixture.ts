/**
 * Builds small Unity asset bundles for tests, as Unity 5.6 writes them (UnityFS, a serialized file of format 17 with type
 * trees): a "Pawn" prefab whose child "Body" holds a square mesh with a textured material. The writer mirrors
 * src/unityBundle.ts's reader field by field, so the bundles also document the format it reads.
 */

interface Field { type: string; name: string; children?: Field[]; align?: boolean }
const field = (type: string, name: string, children?: Field[], align?: boolean): Field => ({ type, name, children, align });
const array = (element: Field, align = false): Field => field('Array', 'Array', [field('int', 'size'), { ...element, name: 'data' }], align);
const vector = (name: string, element: Field, align = false) => field('vector', name, [array(element, align)]);
const string = (name: string) => field('string', name, [array(field('char', 'data'), true)]);
const pptr = (name: string, target: string) => field(`PPtr<${target}>`, name, [field('int', 'm_FileID'), field('SInt64', 'm_PathID')]);
const vector3 = (name: string) => field('Vector3f', name, [field('float', 'x'), field('float', 'y'), field('float', 'z')]);
const pair = (first: Field, second: Field) => field('pair', 'data', [{ ...first, name: 'first' }, { ...second, name: 'second' }]);
const base = (children: Field[]) => field('Base', 'Base', children);

const TYPES: Record<number, Field> = {
  1: base([vector('m_Component', field('ComponentPair', 'data', [pptr('component', 'Component')])), field('unsigned int', 'm_Layer'), string('m_Name'),
    field('UInt16', 'm_Tag'), field('bool', 'm_IsActive', undefined, true)]),
  4: base([pptr('m_GameObject', 'GameObject'), field('Quaternionf', 'm_LocalRotation', [field('float', 'x'), field('float', 'y'), field('float', 'z'), field('float', 'w')]),
    vector3('m_LocalPosition'), vector3('m_LocalScale'), vector('m_Children', pptr('data', 'Transform')), pptr('m_Father', 'Transform')]),
  21: base([string('m_Name'), pptr('m_Shader', 'Shader'), string('m_ShaderKeywords'), field('UnityPropertySheet', 'm_SavedProperties', [
    vector('m_TexEnvs', pair(string('first'), field('UnityTexEnv', 'second', [pptr('m_Texture', 'Texture'), field('Vector2f', 'm_Scale', [field('float', 'x'), field('float', 'y')]), field('Vector2f', 'm_Offset', [field('float', 'x'), field('float', 'y')])]))),
    field('map', 'm_Floats', [array(pair(string('first'), field('float', 'second')))]),
    vector('m_Colors', pair(string('first'), field('ColorRGBA', 'second', [field('float', 'r'), field('float', 'g'), field('float', 'b'), field('float', 'a')])))])]),
  23: base([pptr('m_GameObject', 'GameObject'), field('bool', 'm_Enabled', undefined, true), vector('m_Materials', pptr('data', 'Material'))]),
  28: base([string('m_Name'), field('int', 'm_Width'), field('int', 'm_Height'), field('int', 'm_CompleteImageSize'), field('int', 'm_TextureFormat'),
    field('int', 'm_MipCount'), field('TypelessData', 'image data', [field('int', 'size'), field('UInt8', 'data')], true),
    field('StreamingInfo', 'm_StreamData', [field('unsigned int', 'offset'), field('unsigned int', 'size'), string('path')])]),
  33: base([pptr('m_GameObject', 'GameObject'), pptr('m_Mesh', 'Mesh')]),
  43: base([string('m_Name'), vector('m_SubMeshes', field('SubMesh', 'data', [field('unsigned int', 'firstByte'), field('unsigned int', 'indexCount'), field('int', 'topology'),
    field('unsigned int', 'firstVertex'), field('unsigned int', 'vertexCount')])),
  field('UInt8', 'm_MeshCompression'), field('bool', 'm_IsReadable', undefined, true), vector('m_IndexBuffer', field('UInt8', 'data'), true),
  field('VertexData', 'm_VertexData', [field('unsigned int', 'm_CurrentChannels'), field('unsigned int', 'm_VertexCount'),
    vector('m_Channels', field('ChannelInfo', 'data', [field('UInt8', 'stream'), field('UInt8', 'offset'), field('UInt8', 'format'), field('UInt8', 'dimension')])),
    field('TypelessData', 'm_DataSize', [field('int', 'size'), field('UInt8', 'data')], true)])]),
  142: base([string('m_Name'), vector('m_Container', pair(string('first'), field('AssetInfo', 'second', [field('int', 'preloadIndex'), field('int', 'preloadSize'), pptr('asset', 'Object')])))]),
};

/** Writes values in the shape of a type tree, little-endian, aligning where the tree says (as the reader reads them). */
class Writer {
  bytes: number[] = [];
  private view = new DataView(new ArrayBuffer(8));
  private push(size: number) { this.bytes.push(...new Uint8Array(this.view.buffer, 0, size)); }
  align() { while (this.bytes.length % 4) this.bytes.push(0); }
  write(node: Field, value: unknown) {
    const v = this.view;
    switch (node.type) {
      case 'UInt8': case 'char': case 'bool': this.bytes.push(Number(value) & 255); break;
      case 'UInt16': v.setUint16(0, Number(value), true); this.push(2); break;
      case 'int': v.setInt32(0, Number(value), true); this.push(4); break;
      case 'unsigned int': v.setUint32(0, Number(value), true); this.push(4); break;
      case 'float': v.setFloat32(0, Number(value), true); this.push(4); break;
      case 'SInt64': v.setBigInt64(0, BigInt(value as string | number), true); this.push(8); break;
      case 'string': { const text = new TextEncoder().encode(String(value)); v.setInt32(0, text.length, true); this.push(4); this.bytes.push(...text); this.align(); break; }
      case 'TypelessData': { const data = value as Uint8Array; v.setInt32(0, data.length, true); this.push(4); this.bytes.push(...data); break; }
      default:
        if (node.children?.[0]?.type === 'Array') {
          const items = Array.from(value as ArrayLike<unknown>), arrayNode = node.children[0];
          v.setInt32(0, items.length, true); this.push(4);
          for (const item of items) this.write(arrayNode.children![1], item);
          if (arrayNode.align) this.align();
        } else for (const child of node.children ?? []) this.write(child, (value as Record<string, unknown>)[child.name]);
    }
    if (node.align) this.align();
  }
}

/** A type tree as Unity 5.6 writes it: 24-byte nodes and their strings ("Base" from Unity's common strings). */
function typeTree(root: Field): number[] {
  const nodes: { field: Field; level: number }[] = [];
  const walk = (node: Field, level: number) => { nodes.push({ field: node, level }); node.children?.forEach(child => walk(child, level + 1)); };
  walk(root, 0);
  const strings: number[] = [], offsets = new Map<string, number>();
  const offset = (value: string) => {
    if (value === 'Base') return 0x80000000 + 55;
    if (!offsets.has(value)) { offsets.set(value, strings.length); strings.push(...new TextEncoder().encode(value), 0); }
    return offsets.get(value)!;
  };
  const out = new DataView(new ArrayBuffer(8 + nodes.length * 24));
  out.setInt32(0, nodes.length, true);
  nodes.forEach(({ field: node, level }, index) => {
    const at = 8 + index * 24;
    out.setUint16(at, 1, true); out.setUint8(at + 2, level); out.setUint8(at + 3, node.type === 'Array' ? 1 : 0);
    out.setUint32(at + 4, offset(node.type), true); out.setUint32(at + 8, offset(node.name), true);
    out.setInt32(at + 12, -1, true); out.setInt32(at + 16, index, true); out.setInt32(at + 20, node.align ? 0x4000 : 0, true);
  });
  out.setInt32(4, strings.length, true);
  return [...new Uint8Array(out.buffer), ...strings];
}

/** A serialized file holding objects (class id, path id, fields). */
export function serializedFile(objects: { classId: number; pathId: number; fields: unknown }[]): Uint8Array {
  const classes = [...new Set(objects.map(object => object.classId))];
  const meta: number[] = [];
  const int = (value: number) => { const v = new DataView(new ArrayBuffer(4)); v.setInt32(0, value, true); meta.push(...new Uint8Array(v.buffer)); };
  meta.push(...new TextEncoder().encode('5.6.2f1'), 0);
  int(5); meta.push(1); int(classes.length);
  for (const classId of classes) { int(classId); meta.push(0); meta.push(0xff, 0xff); meta.push(...new Array(16).fill(0)); meta.push(...typeTree(TYPES[classId])); }
  const data: number[] = [];
  const table: { pathId: number; start: number; size: number; type: number }[] = [];
  for (const object of objects) {
    while (data.length % 8) data.push(0);
    const writer = new Writer();
    writer.write(TYPES[object.classId], object.fields);
    table.push({ pathId: object.pathId, start: data.length, size: writer.bytes.length, type: classes.indexOf(object.classId) });
    data.push(...writer.bytes);
  }
  int(objects.length);
  for (const entry of table) {
    while ((20 + meta.length) % 4) meta.push(0);
    const v = new DataView(new ArrayBuffer(20));
    v.setBigInt64(0, BigInt(entry.pathId), true); v.setUint32(8, entry.start, true); v.setUint32(12, entry.size, true); v.setInt32(16, entry.type, true);
    meta.push(...new Uint8Array(v.buffer));
  }
  int(0); int(0); meta.push(0); // no scripts, no external files, no user information
  const dataOffset = Math.ceil((20 + meta.length) / 16) * 16;
  const file = new Uint8Array(dataOffset + data.length);
  const header = new DataView(file.buffer);
  header.setUint32(0, meta.length); header.setUint32(4, file.length); header.setUint32(8, 17); header.setUint32(12, dataOffset);
  file.set(meta, 20); file.set(data, dataOffset);
  return file;
}

/** LZ4 blocks of literals only (valid LZ4: every block may end in a run of literals). */
export function lz4Literals(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  let length = input.length - 15;
  out.push(input.length >= 15 ? 0xf0 : input.length << 4);
  if (input.length >= 15) { while (length >= 255) { out.push(255); length -= 255; } out.push(length); }
  out.push(...input);
  return Uint8Array.from(out);
}

/** A UnityFS bundle of files, its blocks stored (0) or LZ4-compressed (2), its block info before the blocks or at the end. */
export function unityFsBundle(files: { name: string; data: Uint8Array }[], { compression = 0, infoAtEnd = false }: { compression?: 0 | 2; infoAtEnd?: boolean } = {}): Uint8Array {
  const joined = new Uint8Array(files.reduce((sum, file) => sum + file.data.length, 0));
  let at = 0;
  const nodes = files.map(file => { joined.set(file.data, at); const node = { offset: at, size: file.data.length, name: file.name }; at += file.data.length; return node; });
  const block = compression === 2 ? lz4Literals(joined) : joined;
  const info: number[] = new Array(16).fill(0);
  const be = (size: number, value: number | bigint) => { const v = new DataView(new ArrayBuffer(size)); if (size === 8) v.setBigInt64(0, BigInt(value)); else if (size === 4) v.setUint32(0, Number(value)); else v.setUint16(0, Number(value)); info.push(...new Uint8Array(v.buffer)); };
  be(4, 1); be(4, joined.length); be(4, block.length); be(2, compression);
  be(4, nodes.length);
  for (const node of nodes) { be(8, node.offset); be(8, node.size); be(4, 4); info.push(...new TextEncoder().encode(node.name), 0); }
  const head: number[] = [...new TextEncoder().encode('UnityFS'), 0, 0, 0, 0, 6, ...new TextEncoder().encode('5.x.x'), 0, ...new TextEncoder().encode('5.6.2f1'), 0];
  const total = head.length + 8 + 12 + info.length + block.length;
  const tail = new DataView(new ArrayBuffer(20));
  tail.setBigInt64(0, BigInt(total)); tail.setUint32(8, info.length); tail.setUint32(12, info.length); tail.setUint32(16, 0x40 | (infoAtEnd ? 0x80 : 0));
  const parts = infoAtEnd ? [head, [...new Uint8Array(tail.buffer)], [...block], info] : [head, [...new Uint8Array(tail.buffer)], info, [...block]];
  return Uint8Array.from(parts.flat());
}

const pointer = (pathId: number) => ({ m_FileID: 0, m_PathID: pathId });
/** A DXT1 4 × 4 texture: its first stored row (the picture's bottom row) red, the others blue. */
export const DXT1_BLOCK = Uint8Array.from([0x00, 0xf8, 0x1f, 0x00, 0x00, 0x55, 0x55, 0x55]);
/** A DXT1 4 × 4 texture in its three-colour mode: its first stored row (the picture's bottom row) clear, the others blue. */
export const DXT1_CLEAR_ROW = Uint8Array.from([0x1f, 0x00, 0x00, 0xf8, 0xff, 0x00, 0x00, 0x00]);

/**
 * The test pawn: Pawn (at x 1) holds Body (at y 1, turned 90° about y, twice the size) showing a 1 × 1 square in the xz plane
 * with the material "Wood" (orange, metallic 0.25, smoothness 0.75, its main texture "Wood grain", DXT1 `texture`),
 * its shader one the bundle doesn't hold.
 */
export function pawnBundle(options?: { compression?: 0 | 2; infoAtEnd?: boolean; keywords?: string; texture?: Uint8Array; alpha?: number; mode?: number }): Uint8Array {
  const half = Math.SQRT1_2;
  const positions = [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5]], uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const vertices = new DataView(new ArrayBuffer(4 * 32));
  positions.forEach((p, n) => {
    p.forEach((value, k) => vertices.setFloat32(n * 32 + k * 4, value, true));
    vertices.setFloat32(n * 32 + 16, 1, true); // the normal points up
    uvs[n].forEach((value, k) => vertices.setFloat32(n * 32 + 24 + k * 4, value, true));
  });
  const indices = new Uint8Array(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer);
  const channel = (offset: number, dimension: number) => ({ stream: 0, offset, format: 0, dimension });
  const file = serializedFile([
    { classId: 142, pathId: 1, fields: { m_Name: 'pawn', m_Container: [{ first: 'assets/pawn.prefab', second: { preloadIndex: 0, preloadSize: 9, asset: pointer(10) } }] } },
    { classId: 1, pathId: 10, fields: { m_Component: [{ component: pointer(11) }], m_Layer: 0, m_Name: 'Pawn', m_Tag: 0, m_IsActive: 1 } },
    { classId: 4, pathId: 11, fields: { m_GameObject: pointer(10), m_LocalRotation: { x: 0, y: 0, z: 0, w: 1 }, m_LocalPosition: { x: 1, y: 0, z: 0 }, m_LocalScale: { x: 1, y: 1, z: 1 }, m_Children: [pointer(21)], m_Father: pointer(0) } },
    { classId: 1, pathId: 20, fields: { m_Component: [{ component: pointer(21) }, { component: pointer(22) }, { component: pointer(23) }], m_Layer: 0, m_Name: 'Body', m_Tag: 0, m_IsActive: 1 } },
    { classId: 4, pathId: 21, fields: { m_GameObject: pointer(20), m_LocalRotation: { x: 0, y: half, z: 0, w: half }, m_LocalPosition: { x: 0, y: 1, z: 0 }, m_LocalScale: { x: 2, y: 2, z: 2 }, m_Children: [], m_Father: pointer(11) } },
    { classId: 33, pathId: 22, fields: { m_GameObject: pointer(20), m_Mesh: pointer(30) } },
    { classId: 23, pathId: 23, fields: { m_GameObject: pointer(20), m_Enabled: 1, m_Materials: [pointer(40)] } },
    { classId: 43, pathId: 30, fields: { m_Name: 'Square', m_SubMeshes: [{ firstByte: 0, indexCount: 6, topology: 0, firstVertex: 0, vertexCount: 4 }], m_MeshCompression: 0, m_IsReadable: 1,
      m_IndexBuffer: indices, m_VertexData: { m_CurrentChannels: 11, m_VertexCount: 4,
        m_Channels: [channel(0, 3), channel(12, 3), channel(0, 0), channel(24, 2), channel(0, 0), channel(0, 0), channel(0, 0), channel(0, 0)], m_DataSize: new Uint8Array(vertices.buffer) } } },
    { classId: 21, pathId: 40, fields: { m_Name: 'Wood', m_Shader: pointer(0), m_ShaderKeywords: options?.keywords ?? '', m_SavedProperties: {
      m_TexEnvs: [{ first: '_BumpMap', second: { m_Texture: pointer(0), m_Scale: { x: 1, y: 1 }, m_Offset: { x: 0, y: 0 } } }, { first: '_MainTex', second: { m_Texture: pointer(50), m_Scale: { x: 1, y: 1 }, m_Offset: { x: 0, y: 0 } } }],
      m_Floats: [{ first: '_Glossiness', second: 0.75 }, { first: '_Metallic', second: 0.25 }, { first: '_Mode', second: options?.mode ?? 0 }],
      m_Colors: [{ first: '_Color', second: { r: 1, g: 0.5, b: 0, a: options?.alpha ?? 1 } }] } } },
    { classId: 28, pathId: 50, fields: { m_Name: 'Wood grain', m_Width: 4, m_Height: 4, m_CompleteImageSize: 8, m_TextureFormat: 10, m_MipCount: 1, 'image data': options?.texture ?? DXT1_BLOCK, m_StreamData: { offset: 0, size: 0, path: '' } } },
  ]);
  return unityFsBundle([{ name: 'CAB-0123456789abcdef0123456789abcdef', data: file }], options);
}
