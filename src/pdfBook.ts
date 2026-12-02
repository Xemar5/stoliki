/**
 * PDFs as books: the PDF is imported as an asset (a texture holding the PDF), and a book component shows it a page per
 * row: its image layer shows the PDF's page {{page}}. Pure apart from reading the PDF (see src/pdfPages.ts).
 */
import { assetSchema, makeNode, MAX_ASSET_BYTES, uid, type Component } from './domain';
import { bytesToBase64 } from './assets';

/** The book's size: the first page's proportions, 400 pixels on its long side. */
export function bookSize(page: { width: number; height: number }, longest = 400) {
  const k = longest / Math.max(page.width, page.height, 1);
  return { width: Math.max(20, Math.round(page.width * k)), height: Math.max(20, Math.round(page.height * k)) };
}

/**
 * A book showing a PDF: from an imported PDF (`asset`, a texture component holding it) or a link to one (`url`).
 * Rows are its pages ({{page}} from 1); at most 10,000.
 */
export function pdfBookComponent(name: string, source: { asset: Component } | { url: string }, info: { pages: number; width: number; height: number }): Component {
  const size = bookSize(info);
  const pages = Math.max(1, Math.min(10_000, info.pages));
  const rows = Array.from({ length: pages }, (_, index) => ({ page: String(index + 1) }));
  const picture = makeNode('image', { name: 'Page', x: 0, y: 0, ...size, fill: 'transparent', imageFit: 'contain', pdfPage: '{{page}}',
    ...('asset' in source ? { textureId: source.asset.id, text: '' } : { text: source.url }) });
  return {
    id: uid('component'), name: name.trim().slice(0, 100) || 'PDF book', kind: 'book', ...size, color: '#ffffff',
    front: [picture], back: [], csv: ['page', ...rows.map(row => row.page)].join('\n'), rows,
    flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '',
  };
}

/** The PDF itself as an asset (a texture component), for books to show. */
export function pdfAsset(name: string, bytes: Uint8Array, size: { width: number; height: number }): Component {
  if (bytes.length > MAX_ASSET_BYTES) throw new Error(`${name} is larger than 5 MiB, the limit for an imported file.`);
  return {
    id: uid('asset'), name: name.trim().slice(0, 100) || 'PDF', kind: 'texture', ...bookSize(size), color: 'transparent', front: [], back: [], csv: '', rows: [],
    flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '',
    asset: assetSchema.parse({ name: `${name.replace(/\.pdf$/i, '') || 'document'}.pdf`, mime: 'application/pdf', data: bytesToBase64(bytes) }),
  };
}

/** Reads a PDF file: its name (without .pdf), bytes, and page count and size. */
async function readPdf(file: File) {
  if (file.size > MAX_ASSET_BYTES) throw new Error(`"${file.name}" is larger than 5 MiB, the limit for an imported file.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') throw new Error(`"${file.name}" isn't a PDF.`);
  const { pdfInfo } = await import('./pdfPages');
  const info = await pdfInfo({ key: `${file.name}|${file.size}|${file.lastModified}`, bytes });
  return { name: file.name.replace(/\.pdf$/i, ''), bytes, info };
}

/** Reads a PDF file into an asset alone, whose pages image layers can show (Add component → Basic → PDF). */
export async function importPdfDocument(file: File): Promise<Component> {
  const { name, bytes, info } = await readPdf(file);
  return pdfAsset(name, bytes, info);
}

/** Reads a PDF file into its asset and a book showing it (the browser draws its pages; see src/pdfPages.ts). */
export async function importPdfBook(file: File): Promise<Component[]> {
  const { name, bytes, info } = await readPdf(file);
  const asset = pdfAsset(name, bytes, info);
  return [asset, pdfBookComponent(name, { asset }, info)];
}
