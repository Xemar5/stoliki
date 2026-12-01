/**
 * PDF pages as pictures. An image layer whose picture is a PDF (an imported PDF asset, or a link to a .pdf) shows one of
 * its pages: the layer's `pdfPage` (a number from 1, or a binding such as {{page}}) picks it. Pages are drawn by pdf.js,
 * loaded only when a PDF is first shown, into pictures kept for the session (so every piece showing a page shares it).
 *
 * Links work only where the host lets other sites read the file (CORS); imported PDFs always work, offline too.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';

/** Whether a picture source is a PDF: an imported PDF (a data URL) or a link to a .pdf file. */
export const isPdf = (src: string) => /^data:application\/pdf[;,]/i.test(src) || /^https?:\/\/[^?#]+\.pdf(?:[?#]|$)/i.test(src);

let library: Promise<typeof import('pdfjs-dist')> | undefined;
function pdfjs() {
  library ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  });
  return library;
}

const documents = new Map<string, Promise<PDFDocumentProxy>>();
/** A PDF's document, from an imported PDF's data URL, a link, or its bytes (`key` names them for the cache). */
export function pdfDocument(src: string | { key: string; bytes: Uint8Array }): Promise<PDFDocumentProxy> {
  const key = typeof src === 'string' ? src : src.key;
  let loading = documents.get(key);
  if (!loading) {
    loading = pdfjs().then(lib => {
      if (typeof src !== 'string') return lib.getDocument({ data: src.bytes.slice() }).promise;
      if (src.startsWith('data:')) {
        const binary = atob(src.slice(src.indexOf(',') + 1));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return lib.getDocument({ data: bytes }).promise;
      }
      return lib.getDocument({ url: src, withCredentials: false }).promise;
    });
    loading.catch(() => documents.delete(key));
    if (documents.size > 24) documents.delete(documents.keys().next().value!);
    documents.set(key, loading);
  }
  return loading;
}

/** How many pages a PDF has and the size of its first page (PDF points). */
export async function pdfInfo(src: string | { key: string; bytes: Uint8Array }) {
  const document = await pdfDocument(src);
  const viewport = (await document.getPage(1)).getViewport({ scale: 1 });
  return { pages: document.numPages, width: viewport.width, height: viewport.height };
}

const pictures = new Map<string, Promise<string>>();
/** A page (from 1, clamped to the PDF) as a picture URL, drawn at most `longest` pixels on its long side. */
export function pdfPagePicture(src: string, page: number, longest = 1400): Promise<string> {
  const key = `${src.length > 200 ? `${src.slice(0, 100)}…${src.length}:${hash(src)}` : src}#${page}@${longest}`;
  let drawing = pictures.get(key);
  if (!drawing) {
    drawing = pdfDocument(src).then(async document => {
      const pdfPage = await document.getPage(Math.min(document.numPages, Math.max(1, Math.round(page) || 1)));
      const base = pdfPage.getViewport({ scale: 1 });
      const viewport = pdfPage.getViewport({ scale: longest / Math.max(base.width, base.height) });
      const canvas = window.document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      await pdfPage.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('The page couldn\'t be drawn.');
      return URL.createObjectURL(blob);
    });
    drawing.catch(() => pictures.delete(key));
    pictures.set(key, drawing);
  }
  return drawing;
}

function hash(text: string) {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i += Math.max(1, Math.floor(text.length / 4096))) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return (value >>> 0).toString(16);
}
