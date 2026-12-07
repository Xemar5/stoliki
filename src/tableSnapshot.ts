/**
 * A picture of the whole table: every piece on it, also those outside the view, without the table under them (its
 * colour, grids, seats and cursors) or the selection and labels drawn over them, at the scale they're seen at, as a PNG.
 *
 * Browsers can't photograph the page, so the pieces' elements are copied with every computed style written into them
 * (only what differs from a plain element of their kind), their pictures, canvases and fonts turned into data, inside
 * an SVG foreignObject, which an <img> draws and a canvas turns into a PNG (as the html-to-image approach does).
 */

/** Pieces' parts that are the table's interface, not the pieces: labels, badges, pings, the selection ring, field hints. */
const INTERFACE = '.piece-labels, .stack-order-badge, .ping-pulse, .shape-ring-defs, .field-problem';
/** Room around the pieces for their shadows, in table pixels. */
const MARGIN = 32;
/** Browsers' largest canvas: at most this many pixels a side, and this many in all. */
const MAX_SIDE = 32_000, MAX_AREA = 268_000_000;

export type TableSnapshot = { blob: Blob; width: number; height: number; scale: number; scaledDown: boolean };
/** A font a project imported, whose file is in the project (fonts linked from Google Fonts are found by themselves). */
export type SnapshotFont = { family: string; url: string };

/**
 * Takes the picture of the pieces in `world` (the table's world layer, whose `.table-piece` children are the pieces), at
 * `scale` picture pixels per table pixel. Scaled down when it would be larger than a browser's largest canvas.
 */
export async function tableSnapshot(world: HTMLElement, scale: number, fonts: readonly SnapshotFont[] = []): Promise<TableSnapshot> {
  const pieces = [...world.querySelectorAll<HTMLElement>(':scope > .table-piece')].filter(piece => getComputedStyle(piece).display !== 'none');
  if (!pieces.length) throw new Error('There are no pieces on the table.');
  const styles = new StyleCopier();
  try {
    const layer = document.createElement('div');
    const rules: string[] = [];
    for (const piece of pieces) layer.append(await copy(piece, styles, rules));
    for (const part of layer.querySelectorAll(INTERFACE)) part.remove();
    // The selection outline and ring are the table's, not the piece's.
    for (const piece of layer.children) (piece as HTMLElement).style.setProperty('outline', 'none');
    for (const face of layer.querySelectorAll<HTMLElement>('.piece-face')) if (face.style.getPropertyValue('filter').includes('url(')) face.style.setProperty('filter', 'none');

    // Where the pieces are, measured on an untransformed copy of them (in table pixels, whatever the view's turn).
    const box = measure(layer);
    const left = Math.floor(box.left - MARGIN), top = Math.floor(box.top - MARGIN);
    const width = Math.ceil(box.right + MARGIN) - left, height = Math.ceil(box.bottom + MARGIN) - top;
    const fit = Math.min(1, MAX_SIDE / (width * scale), MAX_SIDE / (height * scale), Math.sqrt(MAX_AREA / (width * height * scale * scale)));
    const used = scale * fit;
    const pixelWidth = Math.max(1, Math.round(width * used)), pixelHeight = Math.max(1, Math.round(height * used));

    layer.setAttribute('style', `position:absolute;left:${-left}px;top:${-top}px;width:0;height:0`);
    const frame = document.createElement('div');
    frame.setAttribute('style', `position:relative;width:${width}px;height:${height}px;overflow:hidden;transform-origin:0 0;transform:scale(${used})`);
    frame.append(layer);
    const css = [...rules, ...await fontFaces(layer, fonts)].join('\n');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelWidth}" height="${pixelHeight}" viewBox="0 0 ${pixelWidth} ${pixelHeight}">`
      + (css ? `<style>${escapeXml(css)}</style>` : '')
      + `<foreignObject x="0" y="0" width="${pixelWidth}" height="${pixelHeight}">${new XMLSerializer().serializeToString(frame)}</foreignObject></svg>`;
    const picture = new Image();
    picture.decoding = 'sync';
    picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await picture.decode();
    const canvas = document.createElement('canvas');
    canvas.width = pixelWidth; canvas.height = pixelHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser can’t draw a picture that large.');
    context.drawImage(picture, 0, 0, pixelWidth, pixelHeight);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('This browser can’t make a picture that large.');
    return { blob, width: pixelWidth, height: pixelHeight, scale: used, scaledDown: fit < 1 };
  } finally { styles.dispose(); }
}

/** The pieces' extent in table pixels: their own boxes and their parts' (stack edges, carried grids), turned and scaled. */
function measure(layer: HTMLElement) {
  const host = document.createElement('div');
  host.setAttribute('style', 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;contain:layout style');
  const probe = layer.cloneNode(true) as HTMLElement;
  probe.setAttribute('style', 'position:absolute;left:0;top:0;width:0;height:0');
  host.append(probe);
  document.body.append(host);
  try {
    // Rects are in viewport pixels, which the page's interface zoom scales; the layer's own origin is (0, 0).
    const origin = probe.getBoundingClientRect(), zoom = zoomOf(probe);
    const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const piece of probe.children) for (const element of [piece, ...piece.children]) {
      const rect = element.getBoundingClientRect();
      if (!rect.width && !rect.height) continue;
      box.left = Math.min(box.left, (rect.left - origin.left) / zoom); box.top = Math.min(box.top, (rect.top - origin.top) / zoom);
      box.right = Math.max(box.right, (rect.right - origin.left) / zoom); box.bottom = Math.max(box.bottom, (rect.bottom - origin.top) / zoom);
    }
    if (!Number.isFinite(box.left)) throw new Error('The pieces on the table have no size.');
    return box;
  } finally { host.remove(); }
}
/** How many viewport pixels one CSS pixel of an element takes (the page's interface zoom). */
function zoomOf(element: HTMLElement) {
  const ruler = document.createElement('div');
  ruler.setAttribute('style', 'position:absolute;left:0;top:0;width:1000px;height:1px');
  element.append(ruler);
  const zoom = ruler.getBoundingClientRect().width / 1000 || 1;
  ruler.remove();
  return zoom;
}

/** Copies an element and its contents with their computed styles inline, pictures and canvases as data. */
async function copy(original: Element, styles: StyleCopier, rules: string[]): Promise<Element> {
  if (original instanceof HTMLCanvasElement) {
    const picture = document.createElement('img');
    try { picture.setAttribute('src', original.toDataURL('image/png')); } catch { /* A canvas another site drew on can't be read. */ }
    picture.setAttribute('style', styles.inline(original));
    return picture;
  }
  const clone = original.cloneNode(false) as Element;
  // Ids stay: gradients, clip paths and filters in the pieces' art refer to them.
  for (const name of ['tabindex', 'aria-label', 'aria-pressed', 'data-testid', 'title']) clone.removeAttribute(name);
  clone.setAttribute('style', styles.inline(original));
  const pseudo = styles.pseudo(original);
  if (pseudo) { clone.classList.add(pseudo.className); rules.push(...pseudo.rules); }
  if (original instanceof HTMLImageElement && original.currentSrc) clone.setAttribute('src', await asData(original.currentSrc));
  if (original instanceof SVGImageElement) {
    const href = original.href.baseVal;
    if (href) clone.setAttribute('href', await asData(new URL(href, document.baseURI).href));
  }
  if (original instanceof HTMLInputElement) clone.setAttribute('value', original.value);
  if (original instanceof HTMLTextAreaElement) clone.textContent = original.value;
  const background = clone instanceof HTMLElement || clone instanceof SVGElement ? (clone as HTMLElement).style.getPropertyValue('background-image') : '';
  if (background.includes('url(')) (clone as HTMLElement).style.setProperty('background-image', await inlineUrls(background));
  if (original instanceof HTMLTextAreaElement) return clone;
  for (const child of original.childNodes) {
    if (child.nodeType === Node.ELEMENT_NODE) clone.append(await copy(child as Element, styles, rules));
    else if (child.nodeType === Node.TEXT_NODE) clone.append(child.cloneNode());
  }
  return clone;
}

/**
 * Writes elements' computed styles as inline styles: only the properties that differ from a plain element of the same
 * kind (from a blank frame, cached by tag), so the picture's markup stays small. Animations and transitions are left
 * out: the picture is of the moment it's taken.
 */
class StyleCopier {
  private frame?: HTMLIFrameElement;
  private defaults = new Map<string, Map<string, string>>();
  private pseudoCount = 0;
  private defaultsFor(element: Element) {
    const key = `${element.namespaceURI}|${element.localName}`;
    let known = this.defaults.get(key);
    if (known) return known;
    if (!this.frame) {
      this.frame = document.createElement('iframe');
      this.frame.setAttribute('style', 'position:fixed;width:0;height:0;border:0;visibility:hidden');
      this.frame.setAttribute('aria-hidden', 'true');
      document.body.append(this.frame);
    }
    const doc = this.frame.contentDocument!;
    const sample = doc.createElementNS(element.namespaceURI, element.localName);
    // SVG parts are measured inside an <svg>, as they're used.
    const parent = element instanceof SVGElement && element.localName !== 'svg' ? doc.body.appendChild(doc.createElementNS('http://www.w3.org/2000/svg', 'svg')) : doc.body;
    parent.append(sample);
    const computed = doc.defaultView!.getComputedStyle(sample);
    known = new Map([...computed].map(name => [name, computed.getPropertyValue(name)]));
    sample.remove();
    if (parent !== doc.body) parent.remove();
    this.defaults.set(key, known);
    return known;
  }
  private write(computed: CSSStyleDeclaration, defaults: Map<string, string>) {
    let text = '';
    for (const name of computed) {
      // The picture shows every face, also those the table skips away from the view (see useFarFace).
      if (name.startsWith('--') || name.startsWith('animation') || name.startsWith('transition') || name === 'will-change' || name === 'cursor' || name === 'content-visibility') continue;
      const value = computed.getPropertyValue(name);
      if (value !== defaults.get(name)) text += `${name}:${value};`;
    }
    return text;
  }
  inline(element: Element) { return this.write(getComputedStyle(element), this.defaultsFor(element)); }
  /** A class and its ::before/::after rules, for an element whose pseudo-elements draw something. */
  pseudo(element: Element) {
    const rules: string[] = [];
    const className = `snapshot-pseudo-${++this.pseudoCount}`;
    for (const which of ['::before', '::after'] as const) {
      const computed = getComputedStyle(element, which);
      if (computed.content === 'none' || computed.content === 'normal' || computed.display === 'none') continue;
      rules.push(`.${className}${which}{${this.write(computed, new Map())}}`);
    }
    return rules.length ? { className, rules } : undefined;
  }
  dispose() { this.frame?.remove(); }
}

const dataCache = new Map<string, Promise<string>>();
/** A picture's or font's address as a data URL (the picture can't load anything else); '' when it can't be read. */
function asData(url: string): Promise<string> {
  if (!url || url.startsWith('data:')) return Promise.resolve(url);
  let known = dataCache.get(url);
  if (!known) {
    known = fetch(url).then(response => { if (!response.ok) throw new Error(String(response.status)); return response.blob(); })
      .then(blob => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      }))
      // A picture from a site that doesn't let pages read it is left out.
      .catch(() => '');
    // Blob URLs can be revoked and reused, so only web addresses are remembered.
    if (!url.startsWith('blob:')) dataCache.set(url, known);
  }
  return known;
}
async function inlineUrls(value: string, base = document.baseURI) {
  const urls = [...value.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)];
  let result = value;
  for (const [whole, , url] of urls) {
    const data = await asData(new URL(url, base).href);
    result = result.replace(whole, data ? `url("${data}")` : 'none');
  }
  return result;
}

/**
 * The @font-face rules for the fonts the pieces use, with their files as data: the project's own imported fonts, and
 * from the page's Google Fonts stylesheets only the faces covering characters the pieces show.
 */
async function fontFaces(layer: HTMLElement, fonts: readonly SnapshotFont[]) {
  const families = new Set<string>();
  for (const element of [layer, ...layer.querySelectorAll<HTMLElement>('*')]) {
    const family = element.style?.getPropertyValue('font-family');
    if (family) for (const name of family.split(',')) families.add(unquote(name).toLowerCase());
  }
  const characters = new Set([...layer.textContent ?? ''].map(char => char.codePointAt(0)!));
  for (const field of layer.querySelectorAll('input')) for (const char of field.getAttribute('value') ?? '') characters.add(char.codePointAt(0)!);
  const faces: string[] = [];
  for (const font of fonts) {
    if (!families.has(font.family.toLowerCase())) continue;
    const data = await asData(font.url);
    if (data) faces.push(`@font-face{font-family:"${font.family.replace(/"/g, '')}";src:url("${data}");font-display:block}`);
  }
  const sheets = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href*="fonts.googleapis.com"]')].map(link => link.href);
  const seen = new Set<string>();
  for (const href of new Set(sheets)) {
    let css = '';
    try { css = await (await fetch(href)).text(); } catch { continue; }
    for (const [block] of css.matchAll(/@font-face\s*\{[^}]*\}/g)) {
      const family = /font-family:\s*([^;]+);/.exec(block)?.[1];
      if (!family || !families.has(unquote(family).toLowerCase())) continue;
      const range = /unicode-range:\s*([^;]+);/.exec(block)?.[1];
      if (range && !coversAny(range, characters)) continue;
      const key = block.replace(/\s+/g, ' ');
      if (seen.has(key)) continue;
      seen.add(key);
      faces.push(await inlineUrls(block, href));
    }
  }
  // The fonts that ship with the app (src/fonts/fonts.css), from the page's own stylesheets.
  for (const sheet of document.styleSheets) {
    if (sheet.href?.includes('fonts.googleapis.com')) continue;
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of rules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const family = rule.style.getPropertyValue('font-family');
      if (!family || !families.has(unquote(family).toLowerCase())) continue;
      const range = rule.style.getPropertyValue('unicode-range');
      if (range && !coversAny(range, characters)) continue;
      if (seen.has(rule.cssText)) continue;
      seen.add(rule.cssText);
      faces.push(await inlineUrls(rule.cssText, sheet.href ?? document.baseURI));
    }
  }
  return faces;
}
const unquote = (name: string) => name.trim().replace(/^(['"])(.*)\1$/, '$2');
/** Whether a unicode-range (U+0000-00FF, U+0131, U+4??) covers any of the characters. */
function coversAny(range: string, characters: ReadonlySet<number>) {
  return range.split(',').some(part => {
    const spec = part.trim().replace(/^U\+/i, '');
    const [from, to] = spec.includes('?') ? [spec.replace(/\?/g, '0'), spec.replace(/\?/g, 'F')] : spec.split('-');
    const low = parseInt(from, 16), high = parseInt(to ?? from, 16);
    for (const char of characters) if (char >= low && char <= high) return true;
    return false;
  });
}
const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
