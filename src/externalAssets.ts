/**
 * External assets: what a project loads from the internet, so it needs a connection to look right. Pictures and PDFs
 * image layers show by web address (typed in, or from a data column), Google fonts text layers name (any font that
 * isn't an imported one, one that ships with the app or a system font), and 3D models whose mesh is linked. `externalAssets` lists them with where they're used;
 * `makeLocal` downloads one into the project as an imported asset and points its uses at it, so the project works
 * offline. Pure apart from the download, which the caller passes in.
 */
import { assetByName, assetSchema, bind, MAX_ASSET_BYTES, uid, uniqueAssetName, type Component, type DesignNode, type Project } from './domain';
import { bindingValue, type Binding } from './bindings';
import { assetMime, bytesToBase64 } from './assets';
import { isBundledFont, isSystemFont } from './fonts';

export type ExternalKind = 'image' | 'pdf' | 'font' | 'model';
/**
 * Where an asset is used: a layer of a component (`component`, `layer`), by its own text or a binding, or through a
 * data column of the component whose rows fill it (`data`, `column`). `fixed` is false where the address is built
 * from data (as in https://…/{{id}}.png), which can't point at an imported asset.
 */
export type ExternalUse = { component: string; layer?: string; layerName?: string; data?: string; column?: string; binding?: boolean; fixed: boolean };
export type ExternalAsset = { key: string; kind: ExternalKind; url: string; name: string; host: string; uses: ExternalUse[] };

const WEB = /^https?:\/\/\S+$/i;
const SINGLE = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/;
const MAX_ROWS = 2000;
export const googleFontCss = (family: string) => `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}&display=swap`;

/** A web address's file name (without its extension), or its host when it has none. */
export function fileName(url: string) {
  try {
    const parsed = new URL(url), last = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).at(-1) ?? '');
    return last.replace(/\.[a-z0-9]{1,5}$/i, '') || parsed.hostname;
  } catch { return url; }
}
const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return ''; } };
const isPdfUrl = (url: string, node: DesignNode) => /\.pdf(?:$|[?#])/i.test(url) || !!node.pdfPage?.trim();

/** The values a layer's binding (or, without one, its text) takes across rows, with the data column each came from when it's one. */
function valuesOf(text: string, binding: Binding | undefined, rows: Record<string, string>[]) {
  const out: { value: string; column?: string; binding?: boolean; fixed: boolean }[] = [];
  if (binding) {
    const key = binding.converters?.length ? undefined : SINGLE.exec(binding.value)?.[1];
    // A value the binding's converters can't work out here (a project's own Lua converter) is skipped.
    const value = (row: Record<string, string>) => { try { return bindingValue(binding, row).value.trim(); } catch { return ''; } };
    if (!binding.value.includes('{{')) out.push({ value: value({}), binding: true, fixed: !binding.converters?.length });
    else for (const row of rows) out.push({ value: value(row), column: key, binding: true, fixed: !!key });
    return out;
  }
  // Without a binding, the layer's own text (which may name data columns) is what it shows.
  if (!text.includes('{{')) out.push({ value: text.trim(), fixed: true });
  else {
    const key = SINGLE.exec(text)?.[1];
    for (const row of rows) out.push({ value: bind(text, row).trim(), column: key, fixed: !!key });
  }
  return out;
}

/** Every external asset of a project, pictures first, then PDFs, fonts and models, each by name. */
export function externalAssets(project: Pick<Project, 'components'>): ExternalAsset[] {
  const found = new Map<string, ExternalAsset>();
  const catalog = new Map(project.components.map(component => [component.id, component]));
  const add = (kind: ExternalKind, url: string, use: ExternalUse) => {
    const key = kind === 'font' ? `font:${url.toLowerCase()}` : url;
    let asset = found.get(key);
    if (!asset) found.set(key, asset = { key, kind, url, name: kind === 'font' ? url : fileName(url), host: kind === 'font' ? 'fonts.google.com' : hostOf(url), uses: [] });
    if (!asset.uses.some(other => other.component === use.component && other.layer === use.layer && other.data === use.data && other.column === use.column && other.binding === use.binding)) asset.uses.push(use);
  };
  // A component's layers, with the rows that fill them: its own, or (for a nested component that inherits) its owner's.
  const scan = (owner: Component, component: Component, rows: Record<string, string>[], path: string[]) => {
    for (const node of [...component.front, ...component.back]) {
      if (node.type === 'image' && !node.textureId) {
        for (const value of valuesOf(node.text, node.bindings?.text, rows)) {
          if (!WEB.test(value.value)) continue;
          add(isPdfUrl(value.value, node) ? 'pdf' : 'image', value.value, { component: component.id, layer: node.id, layerName: node.name, binding: value.binding,
            ...(value.column ? { data: owner.id, column: value.column } : {}), fixed: value.fixed });
        }
      }
      if (node.type === 'text' && !node.fontId) {
        for (const value of valuesOf(node.font, node.bindings?.font, rows)) {
          const family = value.value;
          if (!family || family.length > 100 || /[{}]/.test(family) || isBundledFont(family) || isSystemFont(family) || assetByName(project.components, 'font', family)) continue;
          add('font', family, { component: component.id, layer: node.id, layerName: node.name, fixed: true });
        }
      }
      if (node.type === 'component' && node.componentId && node.dataSource === 'inherit' && !path.includes(node.componentId) && path.length < 8) {
        const nested = catalog.get(node.componentId);
        if (nested) scan(owner, nested, rows, [...path, nested.id]);
      }
    }
  };
  for (const component of project.components) {
    if (component.kind === 'model' && !component.asset && component.model?.url) add('model', component.model.url, { component: component.id, fixed: true });
    scan(component, component, component.rows.length ? component.rows.slice(0, MAX_ROWS) : [{}], [component.id]);
  }
  const order: ExternalKind[] = ['image', 'pdf', 'font', 'model'];
  return [...found.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name) || a.url.localeCompare(b.url));
}

/** Whether downloading an asset would leave every use pointing at the copy (an address built from data can't). */
export const localizable = (asset: ExternalAsset) => asset.uses.every(use => use.fixed);

/** Reads a web address into bytes (the app passes one that uses fetch; it fails where the host doesn't allow it). */
export type Download = (url: string) => Promise<Uint8Array>;
export type LocalCopy = { asset?: Component; components: Component[] };

/** Downloads a web address in the browser. Hosts that don't allow it (no CORS headers) fail with what to do instead. */
export const browserDownload: Download = async url => {
  let response: Response;
  try { response = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' }); }
  catch { throw new Error(`${hostOf(url) || 'That site'} doesn’t let the browser download it. Open it, save the file, and import it from Add component → Assets.`); }
  if (!response.ok) throw new Error(`${hostOf(url) || 'The address'} answered ${response.status}${response.statusText ? ` ${response.statusText}` : ''}.`);
  if (Number(response.headers.get('content-length')) > MAX_ASSET_BYTES) throw new Error(`${fileName(url)} is larger than 5 MiB, the limit for an imported file.`);
  return new Uint8Array(await response.arrayBuffer());
};

/** The project's components once a downloaded copy is saved, for downloading several in a row. */
export function withCopy(components: Component[], copy: LocalCopy): Component[] {
  const changed = new Map(copy.components.map(component => [component.id, component]));
  return [...components.map(component => changed.get(component.id) ?? component), ...copy.asset ? [copy.asset] : []];
}

const safeName = (name: string) => name.replace(/[,"\r\n{}]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
const assetComponent = (name: string, file: string, mime: string, bytes: Uint8Array, kind: 'texture' | 'font'): Component => ({
  id: uid('asset'), name, kind, width: 200, height: 200, color: 'transparent', front: [], back: [], csv: '', rows: [],
  flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '',
  asset: assetSchema.parse({ name: file.slice(0, 200), mime, data: bytesToBase64(bytes) }),
});
const sized = (bytes: Uint8Array, what: string) => {
  if (bytes.length > MAX_ASSET_BYTES) throw new Error(`${what} is larger than 5 MiB, the limit for an imported file.`);
  return bytes;
};

/**
 * Downloads an external asset into the project: the imported asset to add (a texture for pictures and PDFs, a font
 * named as the Google font, so text layers naming it use it) and the components to save with their uses pointing at
 * it (a layer that shows the address picks the texture; data cells and bindings with the address name it). A linked
 * model gets its mesh. Components linked from another project are left alone.
 */
export async function makeLocal(project: Pick<Project, 'components'>, external: ExternalAsset, download: Download): Promise<LocalCopy> {
  if (!localizable(external)) throw new Error(`${external.name} is built from data (as in https://…/{{id}}.png), so a downloaded copy can’t take its place. Import the files and name them in the data instead.`);
  if (external.kind === 'model') {
    const model = project.components.find(component => component.id === external.uses[0].component);
    if (!model) throw new Error('That model is no longer in the project.');
    const bytes = sized(await download(external.url), external.name);
    if (assetMime(bytes) !== 'model/obj') throw new Error(`${external.name} isn’t an OBJ mesh.`);
    const { url: _, ...settings } = model.model!;
    return { components: [{ ...model, model: settings, asset: assetSchema.parse({ name: `${safeName(external.name) || 'model'}.obj`, mime: 'model/obj', data: bytesToBase64(bytes) }) }] };
  }
  if (external.kind === 'font') {
    const css = new TextDecoder().decode(await download(googleFontCss(external.url)));
    // Google sends a face per alphabet; take the Latin one (or the last, which is usually it).
    const faces = [...css.matchAll(/(\/\*\s*([\w-]+)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g)];
    const face = faces.find(match => match[2] === 'latin') ?? faces.at(-1);
    const src = face && /url\((['"]?)(https:\/\/[^'")]+)\1\)/.exec(face[3])?.[2];
    if (!src) throw new Error(`Google Fonts has no font called ${external.url}.`);
    const bytes = sized(await download(src), external.name);
    const mime = assetMime(bytes);
    if (!mime.startsWith('font/')) throw new Error(`${external.url} didn’t download as a font.`);
    if (project.components.some(component => component.asset && component.name.trim().toLowerCase() === external.url.trim().toLowerCase())) {
      throw new Error(`An imported texture is already called ${external.url}; rename it first, since fonts and textures share names.`);
    }
    return { asset: assetComponent(external.url.trim(), `${external.url.trim()}.${mime.slice(5)}`, mime, bytes, 'font'), components: [] };
  }
  const bytes = sized(await download(external.url), external.name);
  const mime = assetMime(bytes);
  if (external.kind === 'image' ? !mime.startsWith('image/') : mime !== 'application/pdf') throw new Error(`${external.name} didn’t download as ${external.kind === 'pdf' ? 'a PDF' : 'a PNG, JPEG, WebP or GIF picture'}.`);
  const name = uniqueAssetName(safeName(external.name) || 'Downloaded picture', project.components);
  const asset = assetComponent(name, `${safeName(external.name) || 'download'}.${mime === 'application/pdf' ? 'pdf' : mime.slice(6).replace('jpeg', 'jpg')}`, mime, bytes, 'texture');
  const changed = new Map<string, Component>();
  const edit = (id: string) => {
    const current = changed.get(id) ?? project.components.find(component => component.id === id);
    if (!current || current.source) return undefined;
    const copy = changed.get(id) ?? structuredClone(current);
    changed.set(id, copy);
    return copy;
  };
  for (const use of external.uses) {
    if (use.data && use.column) {
      const data = edit(use.data);
      if (!data) continue;
      for (const row of data.rows) if (row[use.column]?.trim() === external.url) row[use.column] = name;
      data.csv = data.csv.split(external.url).join(name);
      continue;
    }
    const component = edit(use.component);
    const node = component && [...component.front, ...component.back].find(item => item.id === use.layer);
    if (!node) continue;
    if (use.binding && node.bindings?.text && node.bindings.text.value.trim() === external.url) node.bindings.text = { ...node.bindings.text, value: name };
    else if (!use.binding && node.text.trim() === external.url) { node.textureId = asset.id; node.text = ''; }
  }
  return { asset, components: [...changed.values()] };
}
