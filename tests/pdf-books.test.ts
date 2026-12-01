import { describe, expect, it } from 'vitest';
import { applyCommand, validateProject } from '../src/domain';
import { assetMime, importAsset } from '../src/assets';
import { bookSize, pdfAsset, pdfBookComponent } from '../src/pdfBook';
import { isPdf } from '../src/pdfPages';
import { importTts, ttsCacheName, ttsPdfUrls, type TtsJson } from '../src/tts';
import { starterTable } from './fixtures';
import { samplePdf } from './pdf-fixture';

describe('PDF books', () => {
  it('recognise PDFs as assets and as picture sources', () => {
    expect(assetMime(samplePdf())).toBe('application/pdf');
    expect(isPdf('data:application/pdf;base64,JVBERi0=')).toBe(true);
    expect(isPdf('https://example.com/rules.pdf?download=1')).toBe(true);
    expect(isPdf('https://example.com/rules.png')).toBe(false);
  });

  it('turn a PDF into an asset and a book showing a page per row', () => {
    const asset = pdfAsset('Rules.pdf', samplePdf(3), { width: 300, height: 400 });
    expect(asset).toMatchObject({ kind: 'texture', name: 'Rules.pdf', asset: { mime: 'application/pdf', name: 'Rules.pdf' } });
    const book = pdfBookComponent('Rules', { asset }, { pages: 3, width: 300, height: 400 });
    expect(book).toMatchObject({ kind: 'book', width: 300, height: 400, rows: [{ page: '1' }, { page: '2' }, { page: '3' }], csv: 'page\n1\n2\n3' });
    expect(book.front[0]).toMatchObject({ type: 'image', textureId: asset.id, pdfPage: '{{page}}', imageFit: 'contain' });
    // A project takes the PDF asset and the book, and a book shows any page (as books do, a piece turns its pages).
    const table = starterTable();
    const project = validateProject({ ...table, components: [...table.components, asset, book] });
    const placed = applyCommand(project, { type: 'spawn', instances: [{ id: 'rules', componentId: book.id, row: 0, x: 0, y: 0, rotation: 0, scale: 1, flipped: false, holder: null, stack: null, order: 0, locked: false }] });
    expect(applyCommand(placed, { type: 'cycleVariant', ids: ['rules'], delta: 1 }).instances.find(item => item.id === 'rules')!.row).toBe(1);
    expect(bookSize({ width: 612, height: 792 })).toEqual({ width: 309, height: 400 });
  });

  it('point to Add component → PDF books when a PDF is imported as a texture', async () => {
    await expect(importAsset(new File([samplePdf().slice()], 'rules.pdf'))).rejects.toThrow(/PDF books/);
  });

  it('import TTS PDFs as books: from the cache with the project, otherwise from the web', () => {
    const save: TtsJson = { SaveName: 'Rules', ObjectStates: [
      { GUID: 'f00001', Name: 'Custom_PDF', Nickname: 'Rulebook', Transform: { posX: 0, posZ: 0, rotY: 180 }, CustomPDF: { PDFUrl: 'http://cloud-3.steamusercontent.com/ugc/1/RULES/', PDFPage: 1 } },
      { GUID: 'f00002', Name: 'Custom_PDF', Nickname: 'Map', Transform: { posX: 5, posZ: 0, rotY: 180 }, CustomPDF: { PDFUrl: 'https://example.com/map.pdf', PDFPage: 0 } },
    ] };
    expect(ttsPdfUrls(save)).toEqual([
      { original: 'http://cloud-3.steamusercontent.com/ugc/1/RULES/', url: 'https://steamusercontent-a.akamaihd.net/ugc/1/RULES/' },
      { original: 'https://example.com/map.pdf', url: 'https://example.com/map.pdf' },
    ]);
    expect(ttsCacheName('http://cloud-3.steamusercontent.com/ugc/1/RULES/')).toBe('httpcloud3steamusercontentcomugc1RULES');
    const pdfs = new Map([['https://steamusercontent-a.akamaihd.net/ugc/1/RULES/', { pages: 3, width: 300, height: 400, bytes: samplePdf(3) }]]);
    const { project, report } = importTts(save, { pdfs });
    const rulebook = project.instances.find(item => item.id === 'tts-f00001')!;
    const book = project.components.find(item => item.id === rulebook.componentId)!;
    expect(book).toMatchObject({ kind: 'book', name: 'Rulebook' });
    expect(book.rows).toHaveLength(3);
    expect(rulebook.row).toBe(1);
    expect(project.components.find(item => item.id === book.front[0].textureId)?.asset?.mime).toBe('application/pdf');
    // Not in the cache: the book reads the PDF from its address, and the report says so.
    const map = project.components.find(item => item.id === project.instances.find(piece => piece.id === 'tts-f00002')!.componentId)!;
    expect(map.front[0]).toMatchObject({ text: 'https://example.com/map.pdf', pdfPage: '{{page}}' });
    expect(report.notes.map(note => note.topic)).toContain('PDFs from the web');
  });
});
