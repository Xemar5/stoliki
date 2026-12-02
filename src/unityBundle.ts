/**
 * Reading Unity asset bundles (the UnityFS format Tabletop Simulator's Custom_AssetBundle objects use, Unity 5 and
 * later): the bundle's files (LZ4, LZ4HC or LZMA compressed), and the objects in its serialized files, read through the
 * type trees the bundle carries, so fields come out by name whatever the Unity version. Pure: src/unityModel.ts turns
 * the objects into a mesh and pictures.
 */
import { lzmaDecode } from './lzma';

/** A file in a bundle: a serialized file (CAB-…) or a resource file its objects stream data from (.resS, .resource). */
export interface UnityBundleFile { name: string; data: Uint8Array }
export interface UnityBundle { unityVersion: string; files: UnityBundleFile[] }

const text = (bytes: Uint8Array, start: number, end: number) => new TextDecoder('utf-8').decode(bytes.subarray(start, end));

/** LZ4 block decompression (LZ4 and LZ4HC write the same blocks). */
export function lz4Decode(input: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let i = 0, o = 0;
  while (i < input.length) {
    const token = input[i++];
    let literals = token >>> 4;
    if (literals === 15) { let byte: number; do { byte = input[i++]; literals += byte; } while (byte === 255); }
    if (o + literals > size || i + literals > input.length) throw new Error('This LZ4 data is damaged.');
    out.set(input.subarray(i, i + literals), o);
    i += literals; o += literals;
    if (i >= input.length) break;
    const offset = input[i] | (input[i + 1] << 8);
    i += 2;
    let length = token & 15;
    if (length === 15) { let byte: number; do { byte = input[i++]; length += byte; } while (byte === 255); }
    length += 4;
    if (offset === 0 || offset > o || o + length > size) throw new Error('This LZ4 data is damaged.');
    for (let end = o + length; o < end; o++) out[o] = out[o - offset];
  }
  return out;
}

const unpack = (data: Uint8Array, compression: number, size: number) =>
  compression === 0 ? data : compression === 1 ? lzmaDecode(data, size) : compression === 2 || compression === 3 ? lz4Decode(data, size)
    : (() => { throw new Error(`This bundle uses a compression Tablecraft can't read (${compression}).`); })();

/** Whether bytes are a UnityFS asset bundle. */
export const isUnityBundle = (bytes: Uint8Array) => bytes.length > 8 && text(bytes, 0, 7) === 'UnityFS' && bytes[7] === 0;

/** Reads the files in a UnityFS asset bundle. */
export function readUnityBundle(bytes: Uint8Array): UnityBundle {
  if (!isUnityBundle(bytes)) throw new Error('This isn\'t a Unity asset bundle (UnityFS).');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  const cstring = () => { const end = bytes.indexOf(0, pos); const value = text(bytes, pos, end); pos = end + 1; return value; };
  const version = view.getUint32(pos); pos += 4;
  cstring();
  const unityVersion = cstring();
  pos += 8; // the bundle's size
  const packedInfo = view.getUint32(pos), infoSize = view.getUint32(pos + 4), flags = view.getUint32(pos + 8);
  pos += 12;
  // Unity 2019.4 and later (format 7) align the header to 16 bytes, as do bundles that pad their block info.
  if (version >= 7) pos = (pos + 15) & ~15;
  const infoAtEnd = (flags & 0x80) !== 0;
  const infoStart = infoAtEnd ? bytes.length - packedInfo : pos;
  const info = unpack(bytes.subarray(infoStart, infoStart + packedInfo), flags & 0x3f, infoSize);
  const infoView = new DataView(info.buffer, info.byteOffset, info.byteLength);
  let p = 16; // its hash
  const blockCount = infoView.getInt32(p); p += 4;
  const blocks: { size: number; packed: number; flags: number }[] = [];
  for (let n = 0; n < blockCount; n++) { blocks.push({ size: infoView.getUint32(p), packed: infoView.getUint32(p + 4), flags: infoView.getUint16(p + 8) }); p += 10; }
  const nodeCount = infoView.getInt32(p); p += 4;
  const nodes: { offset: number; size: number; name: string }[] = [];
  for (let n = 0; n < nodeCount; n++) {
    const offset = Number(infoView.getBigInt64(p)), size = Number(infoView.getBigInt64(p + 8));
    p += 20;
    const end = info.indexOf(0, p);
    nodes.push({ offset, size, name: text(info, p, end) });
    p = end + 1;
  }
  // The blocks follow the header (and the block info, when it isn't at the end; padded to 16 bytes when flagged).
  let at = infoAtEnd ? pos : infoStart + packedInfo;
  if (flags & 0x200) at = (at + 15) & ~15;
  const total = blocks.reduce((sum, block) => sum + block.size, 0);
  const data = new Uint8Array(total);
  let filled = 0;
  for (const block of blocks) {
    data.set(unpack(bytes.subarray(at, at + block.packed), block.flags & 0x3f, block.size), filled);
    at += block.packed; filled += block.size;
  }
  return { unityVersion, files: nodes.map(node => ({ name: node.name, data: data.subarray(node.offset, node.offset + node.size) })) };
}

// ---- Serialized files ----

/** A field in a type tree: its type and name, and the fields it's made of. */
interface TypeNode { type: string; name: string; byteSize: number; align: boolean; children: TypeNode[] }

/**
 * The strings type trees share (Unity's common string buffer): a type tree names a field by an offset into its own strings,
 * or, with the top bit set, into this buffer, whose strings follow one another, each ended by a zero byte.
 */
const COMMON_STRINGS = ['AABB', 'AnimationClip', 'AnimationCurve', 'AnimationState', 'Array', 'Base', 'BitField', 'bitset', 'bool', 'char',
  'ColorRGBA', 'Component', 'data', 'deque', 'double', 'dynamic_array', 'FastPropertyName', 'first', 'float', 'Font', 'GameObject',
  'Generic Mono', 'GradientNEW', 'GUID', 'GUIStyle', 'int', 'list', 'long long', 'map', 'Matrix4x4f', 'MdFour', 'MonoBehaviour',
  'MonoScript', 'm_ByteSize', 'm_Curve', 'm_EditorClassIdentifier', 'm_EditorHideFlags', 'm_Enabled', 'm_ExtensionPtr', 'm_GameObject',
  'm_Index', 'm_IsArray', 'm_IsStatic', 'm_MetaFlag', 'm_Name', 'm_ObjectHideFlags', 'm_PrefabInternal', 'm_PrefabParentObject',
  'm_Script', 'm_StaticEditorFlags', 'm_Type', 'm_Version', 'Object', 'pair', 'PPtr<Component>', 'PPtr<GameObject>', 'PPtr<Material>',
  'PPtr<MonoBehaviour>', 'PPtr<MonoScript>', 'PPtr<Object>', 'PPtr<Prefab>', 'PPtr<Sprite>', 'PPtr<TextAsset>', 'PPtr<Texture>',
  'PPtr<Texture2D>', 'PPtr<Transform>', 'Prefab', 'Quaternionf', 'Rectf', 'RectInt', 'RectOffset', 'second', 'set', 'short', 'size',
  'SInt16', 'SInt32', 'SInt64', 'SInt8', 'staticvector', 'string', 'TextAsset', 'TextMesh', 'Texture', 'Texture2D', 'Transform',
  'TypelessData', 'UInt16', 'UInt32', 'UInt64', 'UInt8', 'unsigned int', 'unsigned long long', 'unsigned short', 'vector', 'Vector2f',
  'Vector3f', 'Vector4f', 'm_ScriptingClassIdentifier', 'Gradient', 'Type*', 'int2_storage', 'int3_storage', 'BoundsInt',
  'm_CorrespondingSourceObject', 'm_PrefabInstance', 'm_PrefabAsset', 'FileSize', 'Hash128', 'RenderingLayerMask'];
const COMMON = new Map<number, string>();
{ let offset = 0; for (const value of COMMON_STRINGS) { COMMON.set(offset, value); offset += value.length + 1; } }

/** An object in a serialized file, read on demand. */
export interface UnityObject { pathId: string; classId: number; read: () => Record<string, unknown> }
export interface UnitySerializedFile {
  name: string; version: number; unityVersion: string;
  objects: UnityObject[]; byPathId: Map<string, UnityObject>;
  /** The files its PPtrs' m_FileID (from 1) name. */
  externals: string[];
}

/** A Unity version's numbers ('5.6.2f1' → [5, 6, 2]). */
export const unityVersionOf = (value: string) => (value.match(/^(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number) ?? [0, 0, 0]) as [number, number, number];

/** Reads a serialized file's header, types and object table. Objects are read through their type trees when asked. */
export function readSerializedFile(data: Uint8Array, name: string, fallbackVersion = ''): UnitySerializedFile {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let version = view.getUint32(8), dataOffset = view.getUint32(12), pos = 16;
  if (version < 14) throw new Error(`This bundle's objects are in an old format (${version}) Tablecraft can't read.`);
  const little = data[pos] === 0;
  pos += 4;
  if (version >= 22) { pos += 4; pos += 8; dataOffset = Number(view.getBigUint64(pos)); pos += 8; pos += 8; }
  const u8 = () => data[pos++];
  const i16 = () => { const value = view.getInt16(pos, little); pos += 2; return value; };
  const i32 = () => { const value = view.getInt32(pos, little); pos += 4; return value; };
  const u32 = () => { const value = view.getUint32(pos, little); pos += 4; return value; };
  const i64 = () => { const value = view.getBigInt64(pos, little); pos += 8; return value; };
  const cstring = () => { const end = data.indexOf(0, pos); const value = text(data, pos, end); pos = end + 1; return value; };
  const align = () => { pos = (pos + 3) & ~3; };

  const unityVersion = cstring();
  i32(); // the platform
  const typeTrees = u8() !== 0;
  const typeCount = i32();
  const types: { classId: number; tree?: TypeNode }[] = [];
  for (let n = 0; n < typeCount; n++) {
    const classId = i32();
    if (version >= 16) u8(); // stripped
    if (version >= 17) i16(); // the script type
    if ((version < 16 && classId < 0) || (version >= 16 && classId === 114)) pos += 16; // the script's hash
    pos += 16; // the type's hash
    let tree: TypeNode | undefined;
    if (typeTrees) {
      const count = i32(), stringSize = i32();
      const width = version >= 19 ? 32 : 24;
      const strings = data.subarray(pos + count * width, pos + count * width + stringSize);
      const named = (offset: number) => {
        if (offset & 0x80000000) return COMMON.get(offset & 0x7fffffff) ?? `?${offset & 0x7fffffff}`;
        const end = strings.indexOf(0, offset);
        return text(strings, offset, end < 0 ? strings.length : end);
      };
      const flat: (TypeNode & { level: number })[] = [];
      for (let k = 0; k < count; k++) {
        const at = pos + k * width;
        flat.push({ level: data[at + 2], type: named(view.getUint32(at + 4, little)), name: named(view.getUint32(at + 8, little)),
          byteSize: view.getInt32(at + 12, little), align: (view.getInt32(at + 20, little) & 0x4000) !== 0, children: [] });
      }
      pos += count * width + stringSize;
      if (version >= 21) { const dependencies = i32(); pos += dependencies * 4; }
      const stack: (TypeNode & { level: number })[] = [];
      for (const node of flat) {
        while (stack.length && stack[stack.length - 1].level >= node.level) stack.pop();
        if (stack.length) stack[stack.length - 1].children.push(node);
        stack.push(node);
      }
      tree = flat[0];
    }
    types.push({ classId, tree });
  }
  const objectCount = i32();
  const table: { pathId: string; start: number; size: number; type: number }[] = [];
  for (let n = 0; n < objectCount; n++) {
    align();
    const pathId = i64().toString();
    const start = version >= 22 ? Number(i64()) : u32();
    const size = u32();
    const type = i32();
    if (version === 15 || version === 16) u8();
    table.push({ pathId, start: dataOffset + start, size, type });
  }
  // Script types, then the files PPtrs point into.
  const scripts = i32();
  for (let n = 0; n < scripts; n++) { i32(); align(); i64(); }
  const externalCount = i32();
  const externals: string[] = [];
  for (let n = 0; n < externalCount; n++) { cstring(); pos += 16; i32(); externals.push(cstring()); }

  const objects = table.map(entry => {
    const type = types[entry.type];
    return {
      pathId: entry.pathId, classId: type?.classId ?? -1,
      read: () => {
        if (!type?.tree) throw new Error('This bundle was built without type trees, which Tablecraft needs to read it.');
        return readObject(data, view, little, entry.start, type.tree) as Record<string, unknown>;
      },
    };
  });
  return { name, version, unityVersion: /^\d+\.\d+/.test(unityVersion) && !unityVersion.startsWith('0.0.0') ? unityVersion : fallbackVersion,
    objects, byPathId: new Map(objects.map(object => [object.pathId, object])), externals };
}

const PRIMITIVES: Record<string, { size: number; read: (view: DataView, at: number, little: boolean) => unknown; array?: 'u8' | 'i8' | 'u16' | 'i16' | 'u32' | 'i32' | 'f32' }> = {
  SInt8: { size: 1, read: (v, a) => v.getInt8(a), array: 'i8' }, UInt8: { size: 1, read: (v, a) => v.getUint8(a), array: 'u8' },
  char: { size: 1, read: (v, a) => v.getUint8(a), array: 'u8' }, bool: { size: 1, read: (v, a) => v.getUint8(a) !== 0 },
  short: { size: 2, read: (v, a, l) => v.getInt16(a, l), array: 'i16' }, SInt16: { size: 2, read: (v, a, l) => v.getInt16(a, l), array: 'i16' },
  UInt16: { size: 2, read: (v, a, l) => v.getUint16(a, l), array: 'u16' }, 'unsigned short': { size: 2, read: (v, a, l) => v.getUint16(a, l), array: 'u16' },
  int: { size: 4, read: (v, a, l) => v.getInt32(a, l), array: 'i32' }, SInt32: { size: 4, read: (v, a, l) => v.getInt32(a, l), array: 'i32' },
  UInt32: { size: 4, read: (v, a, l) => v.getUint32(a, l), array: 'u32' }, 'unsigned int': { size: 4, read: (v, a, l) => v.getUint32(a, l), array: 'u32' },
  'Type*': { size: 4, read: (v, a, l) => v.getUint32(a, l), array: 'u32' },
  'long long': { size: 8, read: (v, a, l) => v.getBigInt64(a, l).toString() }, SInt64: { size: 8, read: (v, a, l) => v.getBigInt64(a, l).toString() },
  UInt64: { size: 8, read: (v, a, l) => v.getBigUint64(a, l).toString() }, 'unsigned long long': { size: 8, read: (v, a, l) => v.getBigUint64(a, l).toString() },
  FileSize: { size: 8, read: (v, a, l) => v.getBigUint64(a, l).toString() },
  float: { size: 4, read: (v, a, l) => v.getFloat32(a, l), array: 'f32' }, double: { size: 8, read: (v, a, l) => v.getFloat64(a, l) },
};

/** Reads an object through its type tree: classes as objects keyed by field name, arrays as arrays (or typed arrays). */
function readObject(data: Uint8Array, view: DataView, little: boolean, start: number, tree: TypeNode): unknown {
  let pos = start;
  // Fields align to 4 bytes from the start of the file, as Unity wrote them.
  const align = () => { pos = (pos + 3) & ~3; };
  const count = () => { const value = view.getInt32(pos, little); pos += 4; if (value < 0 || value > data.length) throw new Error('This bundle\'s data is damaged.'); return value; };
  const bulk = (kind: NonNullable<(typeof PRIMITIVES)[string]['array']>, length: number, size: number) => {
    const bytes = data.slice(pos, pos + length * size);
    pos += length * size;
    if (kind === 'u8') return bytes;
    if (kind === 'i8') return new Int8Array(bytes.buffer);
    const copy = new DataView(bytes.buffer);
    const make = { u16: Uint16Array, i16: Int16Array, u32: Uint32Array, i32: Int32Array, f32: Float32Array }[kind];
    const out = new make(length);
    for (let n = 0; n < length; n++) out[n] = kind === 'f32' ? copy.getFloat32(n * 4, little) : kind === 'u16' ? copy.getUint16(n * 2, little)
      : kind === 'i16' ? copy.getInt16(n * 2, little) : kind === 'u32' ? copy.getUint32(n * 4, little) : copy.getInt32(n * 4, little);
    return out;
  };
  const read = (node: TypeNode): unknown => {
    let value: unknown;
    const primitive = PRIMITIVES[node.type];
    if (primitive && !node.children.length) { value = primitive.read(view, pos, little); pos += primitive.size; }
    else if (node.type === 'string') {
      const length = count();
      value = text(data, pos, pos + length);
      pos += length;
      align();
    } else if (node.type === 'TypelessData') {
      const length = count();
      value = data.slice(pos, pos + length);
      pos += length;
    } else if (node.type === 'map' || node.children[0]?.type === 'Array') {
      const array = node.children[0], element = array.children[1];
      const length = count();
      const kind = element && !element.children.length ? PRIMITIVES[element.type]?.array : undefined;
      if (kind) value = bulk(kind, length, PRIMITIVES[element.type].size);
      else { const items: unknown[] = []; for (let n = 0; n < length; n++) items.push(read(element)); value = items; }
      if (array.align) align();
    } else {
      const fields: Record<string, unknown> = {};
      for (const child of node.children) fields[child.name] = read(child);
      value = fields;
    }
    if (node.align) align();
    return value;
  };
  return read(tree);
}

/** The objects of every serialized file in a bundle, and its resource files by name, to follow PPtrs and streamed data. */
export interface UnityAssets {
  unityVersion: string;
  files: UnitySerializedFile[];
  /** The object a PPtr ({ m_FileID, m_PathID }) in `from` points to, if the bundle has it. */
  resolve: (from: UnitySerializedFile, pointer: unknown) => { file: UnitySerializedFile; object: UnityObject } | undefined;
  /** Streamed data (m_StreamData: path, offset, size) from the bundle's resource files. */
  stream: (info: unknown) => Uint8Array | undefined;
}

const baseName = (path: string) => path.split(/[\\/]/).pop()!.toLowerCase();

export function readUnityAssets(bytes: Uint8Array): UnityAssets {
  const bundle = readUnityBundle(bytes);
  const files = bundle.files.filter(file => !/\.(?:resS|resource)$/i.test(file.name)).flatMap(file => {
    try { return [readSerializedFile(file.data, file.name, bundle.unityVersion)]; } catch (error) { if (bundle.files.length === 1) throw error; return []; }
  });
  const byName = new Map(files.map(file => [baseName(file.name), file]));
  const resources = new Map(bundle.files.map(file => [baseName(file.name), file.data]));
  return {
    unityVersion: files[0]?.unityVersion || bundle.unityVersion, files,
    resolve: (from, pointer) => {
      const { m_FileID: fileId, m_PathID: pathId } = (pointer ?? {}) as { m_FileID?: number; m_PathID?: string };
      if (pathId === undefined || pathId === '0') return undefined;
      const file = !fileId ? from : byName.get(baseName(from.externals[fileId - 1] ?? ''));
      const object = file?.byPathId.get(String(pathId));
      return file && object ? { file, object } : undefined;
    },
    stream: info => {
      const { path, offset, size } = (info ?? {}) as { path?: string; offset?: number | string; size?: number | string };
      if (!path || !Number(size)) return undefined;
      return resources.get(baseName(path))?.subarray(Number(offset), Number(offset) + Number(size));
    },
  };
}
