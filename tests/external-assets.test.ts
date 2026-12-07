import { describe, expect, it } from 'vitest';
import { applyCommand, makeNode, resolveImage, validateProject, type Component, type DesignNode, type Project } from '../src/domain';
import { externalAssets, fileName, googleFontCss, localizable, makeLocal } from '../src/externalAssets';
import { starterTable } from './fixtures';

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const PDF = new TextEncoder().encode('%PDF-1.4\n%fake\n');
const WOFF2 = new TextEncoder().encode('wOF2 fake font bytes');
const OBJ = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');

const csvOf = (rows: Record<string, string>[]) => rows.length ? [Object.keys(rows[0]).join(','), ...rows.map(row => Object.values(row).join(','))].join('\n') : '';
function component(id: string, front: DesignNode[], rows: Record<string, string>[] = [], extra: Partial<Component> = {}): Component {
  return { ...starterTable().components[0], id, name: id, front, back: [], rows, csv: csvOf(rows), ...extra };
}
/** What an asset component (a font, a model) has instead of a piece's behaviours. */
const bare = { hand: false, flippable: false, stackable: false, shufflable: false };
/** A project with only the given components (and none of the starter table's fonts and pictures). */
function project(...components: Component[]): Project {
  return { ...starterTable(), components, instances: [] };
}
/** A download that serves fixed bytes by address, and records what it was asked for. */
function server(files: Record<string, Uint8Array | string>) {
  const asked: string[] = [];
  const download = async (url: string) => {
    asked.push(url);
    const file = files[url];
    if (file === undefined) throw new Error(`404 ${url}`);
    return typeof file === 'string' ? new TextEncoder().encode(file) : file;
  };
  return { asked, download };
}
/** Applies what makeLocal returns, as the window does. */
function apply(p: Project, copy: Awaited<ReturnType<typeof makeLocal>>) {
  let next = copy.asset ? applyCommand(p, { type: 'addComponents', components: [copy.asset] }) : p;
  for (const changed of copy.components) next = applyCommand(next, { type: 'component', component: changed });
  return next;
}

describe('external assets', () => {
  it('name a web address by its file, or its host', () => {
    expect(fileName('https://example.com/art/Forest%20Spirit.png?size=2')).toBe('Forest Spirit');
    expect(fileName('https://cdn.example.com/')).toBe('cdn.example.com');
    expect(googleFontCss('Playfair Display')).toBe('https://fonts.googleapis.com/css2?family=Playfair%20Display&display=swap');
  });

  it('list pictures, PDFs, Google fonts and linked models, with where each is used', () => {
    const card = component('card', [
      makeNode('image', { id: 'art', name: 'Art', text: 'https://example.com/art/{{id}}.png' }),
      makeNode('image', { id: 'back', name: 'Back', text: 'https://example.com/back.png' }),
      makeNode('image', { id: 'rules', name: 'Rules', text: 'https://example.com/rules.pdf', pdfPage: '2' }),
      makeNode('image', { id: 'column', name: 'Picture', text: '{{picture}}' }),
      makeNode('text', { id: 'title', name: 'Title', font: 'Cinzel' }),
      makeNode('text', { id: 'body', name: 'Body', font: 'Imported', bindings: { font: { value: '{{font}}' } } }),
    ], [{ id: 'a', picture: 'https://example.com/back.png', font: 'Lora' }, { id: 'b', picture: 'Local name', font: 'Cinzel' }]);
    const font = component('font', [], [], { ...bare, name: 'Imported', kind: 'font', asset: { name: 'imported.woff2', mime: 'font/woff2', data: 'AAAA' } });
    const model = component('model', [], [], { ...bare, kind: 'model', model: { url: 'https://example.com/ship.obj', materials: [], snapshots: [] } });
    const local = component('local', [makeNode('image', { id: 'texture', text: 'https://example.com/ignored.png', textureId: 'font' })]);
    const assets = externalAssets(project(card, font, model, local));
    expect(assets.map(asset => [asset.kind, asset.name, asset.host])).toEqual([
      ['image', 'a', 'example.com'], ['image', 'b', 'example.com'], ['image', 'back', 'example.com'],
      ['pdf', 'rules', 'example.com'],
      ['font', 'Cinzel', 'fonts.google.com'],
      ['model', 'ship', 'example.com'],
    ]);
    // Lora ships with the app (src/fonts.ts), so it shows offline as it is.
    expect(assets.some(asset => asset.name === 'Lora')).toBe(false);
    // The back picture is shown by a layer and by a data column; the Art addresses are built from data.
    const back = assets.find(asset => asset.url === 'https://example.com/back.png')!;
    expect(back.uses).toEqual([
      { component: 'card', layer: 'back', layerName: 'Back', fixed: true },
      { component: 'card', layer: 'column', layerName: 'Picture', data: 'card', column: 'picture', fixed: true },
    ]);
    expect(localizable(back)).toBe(true);
    expect(localizable(assets.find(asset => asset.name === 'a')!)).toBe(false);
    // Cinzel is named by a layer and by data through a binding; the imported font isn't a Google one.
    expect(assets.find(asset => asset.name === 'Cinzel')!.uses.map(use => use.layer)).toEqual(['title', 'body']);
    expect(assets.some(asset => asset.name === 'Imported')).toBe(false);
  });

  it('follow nested components that use their owner’s data, without looping', () => {
    const plate = component('plate', [makeNode('image', { id: 'face', text: '{{face}}' }), makeNode('component', { id: 'self', componentId: 'card' })]);
    const card = component('card', [makeNode('component', { id: 'nested', componentId: 'plate' })], [{ face: 'https://example.com/face.webp' }]);
    const [face] = externalAssets(project(plate, card));
    expect(face.uses).toEqual([{ component: 'plate', layer: 'face', layerName: 'Image', data: 'card', column: 'face', fixed: true }]);
  });

  it('download a picture as a texture, and point the layer, data cells and bindings that used its address at it', async () => {
    const url = 'https://example.com/art/Back,"side".png';
    const card = component('card', [
      makeNode('image', { id: 'back', text: url }),
      makeNode('image', { id: 'column', text: '{{picture}}' }),
      makeNode('image', { id: 'bound', bindings: { text: { value: url } } }),
    ], [{ picture: url }, { picture: 'https://example.com/other.png' }]);
    const before = project(card);
    const [external] = externalAssets(before).filter(asset => asset.url === url);
    const { asked, download } = server({ [url]: PNG });
    const copy = await makeLocal(before, external, download);
    expect(asked).toEqual([url]);
    expect(copy.asset).toMatchObject({ kind: 'texture', name: 'Back side', asset: { mime: 'image/png', name: 'Back side.png' } });
    const after = apply(before, copy);
    expect(() => validateProject(after)).not.toThrow();
    const saved = after.components.find(item => item.id === 'card')!;
    expect(saved.front[0]).toMatchObject({ textureId: copy.asset!.id, text: '' });
    expect(saved.rows.map(row => row.picture)).toEqual(['Back side', 'https://example.com/other.png']);
    expect(saved.csv).not.toContain(url);
    expect(saved.front[2].bindings?.text?.value).toBe('Back side');
    // Each now shows the imported picture, and the address isn't external any more.
    expect(resolveImage(saved.front[1], saved.rows[0], new Map(after.components.map(item => [item.id, item])))).toMatch(/^data:image\/png;base64,/);
    expect(externalAssets(after).map(asset => asset.url)).toEqual(['https://example.com/other.png']);
  });

  it('download a PDF, a Google font and a linked model', async () => {
    const card = component('card', [makeNode('image', { id: 'rules', text: 'https://example.com/rules.pdf', pdfPage: '1' }), makeNode('text', { id: 'title', font: 'Cinzel' })]);
    const model = component('model', [], [], { ...bare, kind: 'model', model: { url: 'https://example.com/ship.obj', materials: [], snapshots: [] } });
    let p = project(card, model);
    const css = `/* cyrillic */\n@font-face { font-family: 'Cinzel'; src: url(https://fonts.gstatic.com/cyrillic.woff2) format('woff2'); }\n/* latin */\n@font-face { font-family: 'Cinzel'; src: url(https://fonts.gstatic.com/latin.woff2) format('woff2'); }\n`;
    const { asked, download } = server({ 'https://example.com/rules.pdf': PDF, [googleFontCss('Cinzel')]: css, 'https://fonts.gstatic.com/latin.woff2': WOFF2, 'https://example.com/ship.obj': OBJ });
    for (const external of externalAssets(p)) p = apply(p, await makeLocal(p, external, download));
    expect(asked).toEqual(['https://example.com/rules.pdf', googleFontCss('Cinzel'), 'https://fonts.gstatic.com/latin.woff2', 'https://example.com/ship.obj']);
    expect(() => validateProject(p)).not.toThrow();
    expect(externalAssets(p)).toEqual([]);
    expect(p.components.find(item => item.name === 'rules')).toMatchObject({ kind: 'texture', asset: { mime: 'application/pdf' } });
    // The font is named as the Google font, so the text layer that names it uses it without a change.
    expect(p.components.find(item => item.kind === 'font')).toMatchObject({ name: 'Cinzel', asset: { mime: 'font/woff2', name: 'Cinzel.woff2' } });
    const ship = p.components.find(item => item.id === 'model')!;
    expect(ship.asset).toMatchObject({ mime: 'model/obj', name: 'ship.obj' });
    expect(ship.model?.url).toBeUndefined();
  });

  it('refuse what it can’t use: addresses built from data, the wrong kind of file, and too-big files', async () => {
    const card = component('card', [makeNode('image', { id: 'art', text: 'https://example.com/{{id}}.png' }), makeNode('image', { id: 'back', text: 'https://example.com/back.png' })], [{ id: 'a' }]);
    const p = project(card);
    const [built, back] = externalAssets(p);
    await expect(makeLocal(p, built, server({}).download)).rejects.toThrow(/built from data/);
    await expect(makeLocal(p, back, server({ 'https://example.com/back.png': PDF }).download)).rejects.toThrow(/didn’t download as a PNG/);
    await expect(makeLocal(p, back, server({ 'https://example.com/back.png': new Uint8Array(5 * 1024 * 1024 + 1) }).download)).rejects.toThrow(/larger than 5 MiB/);
    await expect(makeLocal(p, back, server({}).download)).rejects.toThrow(/404/);
    // A font Google doesn't have.
    const fonts = project(component('text', [makeNode('text', { font: 'No Such Font' })]));
    await expect(makeLocal(fonts, externalAssets(fonts)[0], server({ [googleFontCss('No Such Font')]: '' }).download)).rejects.toThrow(/no font called/);
  });

  it('leave linked components alone', async () => {
    const linked = component('linked', [makeNode('image', { id: 'back', text: 'https://example.com/back.png' })], [], { source: { projectId: 'other', componentId: 'x' } } as Partial<Component>);
    const p = project(linked);
    const copy = await makeLocal(p, externalAssets(p)[0], server({ 'https://example.com/back.png': PNG }).download);
    expect(copy.asset?.kind).toBe('texture');
    expect(copy.components).toEqual([]);
  });
});
