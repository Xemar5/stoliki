import { describe, expect, it } from 'vitest';
import { lzmaDecode } from '../src/lzma';
import { isUnityBundle, lz4Decode, readSerializedFile, readUnityAssets, readUnityBundle, unityVersionOf } from '../src/unityBundle';
import { alphaModeOf, decodeTexture, unityModel } from '../src/unityModel';
import { DXT1_BLOCK, DXT1_CLEAR_ROW, pawnBundle } from './unityFixture';

/** 712 bytes ('Tablecraft reads Unity asset bundles. ' 12 times, then the bytes 0 to 255) as Python's lzma writes them (raw, after their 5 property bytes). */
const LZMA_SAMPLE = 'XQAAgAAAKhhIRu2Q705B6zB1a/mtdp1HuSECqF8Z8H//4mc3yb2DlMbWRZvAtLHFGRnAblKuXTs1/kiMdGMQFEwHRl2NnfEO+PhQkp/CN9qM/TYkF9Y+EasaIZxKDmNsAoqfHVOhj0v2M3P5GcHggudk+Vj/0ms1Z88L8Z0rA1fJyQ26NaAcbJ3iDAB9l1VKgKvK79rjZdBf/59xDXJJtlHnAaWvzp6x6dHGk8aEktcg+fnb88RJnfFDR9d+0o4pbVx/exD5qqa48omwiNm8yw/C45PYAuhi1TdHzFXaedzAG3KuTBMxtxheZkK6Bnq6C9x0Le+ljIeLlKeMC4gv11pJ0KAxxYfJVPoX/MJazXxIiVTSwUX//9rxAAA=';

describe('Unity asset bundles', () => {
  it('unpack LZ4 and LZMA data', () => {
    // "abc", then 6 bytes from 3 back, then "d".
    expect(new TextDecoder().decode(lz4Decode(Uint8Array.from([0x32, 97, 98, 99, 3, 0, 0x10, 100]), 10))).toBe('abcabcabcd');
    expect(() => lz4Decode(Uint8Array.from([0x00, 9, 0]), 4)).toThrow(/damaged/);
    const expected = new Uint8Array([...new TextEncoder().encode('Tablecraft reads Unity asset bundles. '.repeat(12)), ...Array.from({ length: 256 }, (_, n) => n)]);
    expect(lzmaDecode(Uint8Array.from(atob(LZMA_SAMPLE), c => c.charCodeAt(0)), expected.length)).toEqual(expected);
  });

  it('read the files in a bundle, stored or LZ4-compressed, with the block info first or last', () => {
    for (const options of [{}, { compression: 2 as const }, { compression: 2 as const, infoAtEnd: true }]) {
      const bytes = pawnBundle(options);
      expect(isUnityBundle(bytes)).toBe(true);
      const bundle = readUnityBundle(bytes);
      expect(bundle.unityVersion).toBe('5.6.2f1');
      expect(bundle.files.map(file => file.name)).toEqual(['CAB-0123456789abcdef0123456789abcdef']);
      const file = readSerializedFile(bundle.files[0].data, bundle.files[0].name);
      expect(file).toMatchObject({ version: 17, unityVersion: '5.6.2f1' });
      expect(file.objects.map(object => object.classId)).toEqual([142, 1, 4, 1, 4, 33, 23, 43, 21, 28]);
    }
    expect(isUnityBundle(new TextEncoder().encode('v 0 0 0\n'))).toBe(false);
    expect(() => readUnityBundle(new TextEncoder().encode('not a bundle'))).toThrow(/isn't a Unity asset bundle/);
    expect(unityVersionOf('2019.4.40f1')).toEqual([2019, 4, 40]);
  });

  it('read objects by their type trees, following pointers between them', () => {
    const assets = readUnityAssets(pawnBundle());
    const [file] = assets.files;
    const body = file.byPathId.get('20')!.read();
    expect(body).toMatchObject({ m_Name: 'Body', m_IsActive: true, m_Component: [{ component: { m_FileID: 0, m_PathID: '21' } }, { component: { m_PathID: '22' } }, { component: { m_PathID: '23' } }] });
    const material = file.byPathId.get('40')!.read() as { m_SavedProperties: { m_Floats: unknown[]; m_TexEnvs: { first: string }[] } };
    expect(material.m_SavedProperties.m_Floats).toEqual([{ first: '_Glossiness', second: 0.75 }, { first: '_Metallic', second: 0.25 }, { first: '_Mode', second: 0 }]);
    expect(material.m_SavedProperties.m_TexEnvs.map(entry => entry.first)).toEqual(['_BumpMap', '_MainTex']);
    expect(assets.resolve(file, { m_FileID: 0, m_PathID: '30' })?.object.classId).toBe(43);
    expect(assets.resolve(file, { m_FileID: 0, m_PathID: '0' })).toBeUndefined();
    expect((file.byPathId.get('50')!.read()['image data'] as Uint8Array)).toEqual(DXT1_BLOCK);
  });

  it('make the prefab\'s meshes one OBJ mesh, placed by their transforms, in OBJ\'s axes, with its materials and textures', () => {
    const model = unityModel(pawnBundle({ compression: 2 }));
    expect(model.name).toBe('Pawn');
    const lines = model.obj.split('\n');
    // Body turns the square a quarter turn and doubles it; Pawn moves it 1 along x. OBJ negates x.
    expect(lines.filter(line => line.startsWith('v '))).toEqual(['v 0 1 1', 'v 0 1 -1', 'v -2 1 -1', 'v -2 1 1']);
    expect(lines.filter(line => line.startsWith('vt '))).toEqual(['vt 0 0', 'vt 1 0', 'vt 1 1', 'vt 0 1']);
    expect(lines.filter(line => line.startsWith('vn '))).toEqual(Array(4).fill('vn 0 1 0'));
    expect(lines.filter(line => /^(?:o|usemtl|f) /.test(line))).toEqual(['o Body', 'usemtl Wood', 'f 1/1/1 3/3/3 2/2/2', 'f 1/1/1 4/4/4 3/3/3']);
    expect(model.materials).toEqual([{ name: 'Wood', color: '#ff8000', metalness: 0.25, roughness: 0.25, picture: 0 }]);
    expect(model.pictures).toHaveLength(1);
    expect(model.pictures[0]).toMatchObject({ name: 'Wood grain', width: 4, height: 4 });
    expect(model.notes).toEqual([]);
    // Unity's specular setup has no metalness.
    expect(unityModel(pawnBundle({ keywords: '_NORMALMAP _SPECGLOSSMAP' })).materials[0]).not.toHaveProperty('metalness');
    // The mesh alone leaves the pictures out.
    expect(unityModel(pawnBundle(), { pictures: false })).toMatchObject({ pictures: [], materials: [{ name: 'Wood', color: '#ff8000' }] });
  });

  it('tell how a material uses its texture\'s alpha, by its shader, keywords, queue or (Standard\'s) mode', () => {
    const settings = (values: Record<string, number>) => (name: string) => values[name];
    // Legacy shaders by name, whatever mode settings they kept from shaders they had before.
    expect(alphaModeOf('Legacy Shaders/Transparent/Cutout/Bumped Diffuse', '', -1, settings({ _Mode: 0 }))).toBe('cutout');
    expect(alphaModeOf('Legacy Shaders/Transparent/Diffuse', '', -1)).toBe('blend');
    expect(alphaModeOf('Legacy Shaders/Bumped Diffuse', '', -1, settings({ _Mode: 3 }))).toBe('opaque');
    expect(alphaModeOf('Unlit/Transparent Cutout', '', -1)).toBe('cutout');
    // Keywords and queues, for shaders the bundle doesn't hold (Unity's built-in ones).
    expect(alphaModeOf('', '_NORMALMAP _ALPHATEST_ON', -1)).toBe('cutout');
    expect(alphaModeOf('', '_ALPHAPREMULTIPLY_ON', -1)).toBe('blend');
    expect(alphaModeOf('', '', 3000)).toBe('blend');
    expect(alphaModeOf('', '', 2450)).toBe('cutout');
    expect(alphaModeOf('', '', -1)).toBe('opaque');
    // Standard's and URP's modes, where their keywords are missing.
    expect(alphaModeOf('Standard', '', -1, settings({ _Mode: 1 }))).toBe('cutout');
    expect(alphaModeOf('', '', -1, settings({ _Mode: 2 }))).toBe('blend');
    expect(alphaModeOf('Universal Render Pipeline/Lit', '', -1, settings({ _Surface: 1 }))).toBe('blend');
    expect(alphaModeOf('Universal Render Pipeline/Lit', '', -1, settings({ _Surface: 0, _AlphaClip: 1 }))).toBe('cutout');
  });

  it('bake a material\'s use of alpha into its picture, and see-through materials\' opacity', () => {
    const alphas = (bytes: Uint8Array) => [...unityModel(bytes).pictures[0].rgba].filter((_, index) => index % 4 === 3);
    // The texture's bottom row is clear: an opaque material shows it all, a cut-out one cuts that row away.
    expect(alphas(pawnBundle({ texture: DXT1_CLEAR_ROW }))).toEqual(Array(16).fill(255));
    expect(alphas(pawnBundle({ texture: DXT1_CLEAR_ROW, keywords: '_ALPHATEST_ON' }))).toEqual([...Array(12).fill(255), ...Array(4).fill(0)]);
    // A material whose texture is used both ways (two materials) would get a picture each; one way, one picture.
    expect(unityModel(pawnBundle({ texture: DXT1_CLEAR_ROW, keywords: '_ALPHATEST_ON' })).pictures).toHaveLength(1);
    // Colour alpha is opacity only where the material blends.
    expect(unityModel(pawnBundle({ alpha: 0.5 })).materials[0]).not.toHaveProperty('opacity');
    expect(unityModel(pawnBundle({ alpha: 0.5, mode: 3 })).materials[0]).toMatchObject({ opacity: 0.5 });
    expect(unityModel(pawnBundle({ alpha: 0.5, keywords: '_ALPHABLEND_ON' })).materials[0]).toMatchObject({ opacity: 0.5 });
  });

  it('decode DXT and uncompressed textures to rows from the top', () => {
    // Unity keeps rows from the bottom: the block's first row (red) is the picture's last.
    const pixels = decodeTexture(10, 4, 4, DXT1_BLOCK);
    const pixel = (rgba: Uint8Array, x: number, y: number, width = 4) => [...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
    expect(pixel(pixels, 0, 0)).toEqual([0, 0, 255, 255]);
    expect(pixel(pixels, 3, 3)).toEqual([255, 0, 0, 255]);
    // DXT5: alpha from its own block (both ends 255 here), colours as DXT1 in four-colour mode.
    const dxt5 = decodeTexture(12, 4, 4, Uint8Array.from([255, 255, 0, 0, 0, 0, 0, 0, ...DXT1_BLOCK]));
    expect(pixel(dxt5, 0, 3)).toEqual([255, 0, 0, 255]);
    // DXT5's 3-bit alpha choices: alphas 0 and 255 at the ends, the first pixel taking 0 (choice 0), the last 255 (choice 1).
    const choices = 1 << 21; // pixel 15 (the last of the second 24 bits) chooses 1, the rest 0
    const dxt5Alpha = decodeTexture(12, 4, 4, Uint8Array.from([0, 255, 0, 0, 0, choices & 255, (choices >> 8) & 255, choices >> 16, ...DXT1_BLOCK]));
    expect(pixel(dxt5Alpha, 0, 3)[3]).toBe(0);
    expect(pixel(dxt5Alpha, 3, 0)[3]).toBe(255);
    // DXT3: a 4-bit alpha per pixel (the first pixel's in the low bits), colours always in four-colour mode.
    const dxt3 = decodeTexture(11, 4, 4, Uint8Array.from([0xf0, 0x88, 0x88, 0x88, 0x88, 0x88, 0x88, 0x88, ...DXT1_BLOCK]));
    expect(pixel(dxt3, 0, 3)).toEqual([255, 0, 0, 0]);
    expect(pixel(dxt3, 1, 3)).toEqual([255, 0, 0, 255]);
    expect(pixel(dxt3, 0, 0)).toEqual([0, 0, 255, 136]);
    const fourColours = decodeTexture(11, 4, 4, Uint8Array.from([...Array(8).fill(0xff), 0x1f, 0x00, 0x00, 0xf8, 0xff, 0xff, 0xff, 0xff]));
    expect(pixel(fourColours, 0, 0)).toEqual([170, 0, 85, 255]);
    // RGBA32 and ARGB32, two pixels wide and one high.
    expect([...decodeTexture(4, 2, 1, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]))]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect([...decodeTexture(5, 1, 1, Uint8Array.from([9, 1, 2, 3]))]).toEqual([1, 2, 3, 9]);
    expect(() => decodeTexture(28, 4, 4, new Uint8Array(8))).toThrow(/unsupported texture format/);
  });
});
