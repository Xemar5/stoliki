import { describe, expect, it } from 'vitest';
import { applyCommand, validateProject } from '../src/domain';
import { assetMime, importAsset } from '../src/assets';
import { bookSize, pdfAsset, pdfBookComponent } from '../src/pdfBook';
import { isPdf } from '../src/pdfPages';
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

});
