import { describe, expect, it } from 'vitest';
import { dropIndex, importSummary, moved, selectionToDelete, selectionZipName } from '../src/homeBatch';

describe("Home's actions on several files or projects", () => {
  it('moves a file in the import order without changing the list it was given', () => {
    const files = ['a', 'b', 'c', 'd'];
    expect(moved(files, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moved(files, 0, 1)).toEqual(['b', 'a', 'c', 'd']);
    expect(moved(files, 1, 0)).toEqual(['b', 'a', 'c', 'd']);
    // Past either end it stops there; an index outside the list moves nothing.
    expect(moved(files, 2, 9)).toEqual(['a', 'b', 'd', 'c']);
    expect(moved(files, 2, -3)).toEqual(['c', 'a', 'b', 'd']);
    expect(moved(files, 7, 0)).toEqual(files);
    expect(files).toEqual(['a', 'b', 'c', 'd']);
  });

  it('puts a dragged file after every other file whose middle it has passed', () => {
    // The other rows' middles, top to bottom.
    const middles = [20, 60, 100];
    expect(dropIndex(middles, 5)).toBe(0);
    expect(dropIndex(middles, 59)).toBe(1);
    expect(dropIndex(middles, 61)).toBe(2);
    expect(dropIndex(middles, 140)).toBe(3);
    expect(dropIndex([], 50)).toBe(0);
  });

  it('sums up a several-file import, naming the files that failed', () => {
    expect(importSummary(3, [])).toBe('Imported 3 files.');
    expect(importSummary(1, [])).toBe('Imported 1 file.');
    expect(importSummary(3, ['b.zip'])).toBe('Imported 2 of 3 files. b.zip couldn’t be imported; the import window says why.');
    expect(importSummary(3, ['a.zip', 'c.zip'])).toBe('Imported 1 of 3 files. 2 couldn’t be imported: a.zip, c.zip; the import window says why.');
  });

  it('names the export of one selected project after it, and of several by how many', () => {
    expect(selectionZipName([{ name: 'Scraps' }])).toBe('Scraps.stoliki.zip');
    expect(selectionZipName([{ name: 'A' }, { name: 'B' }, { name: 'C' }])).toBe('3 projects.stoliki.zip');
  });

  it('deletes every selected project but the open one', () => {
    const selected = [{ id: 'a' }, { id: 'open' }, { id: 'c' }];
    expect(selectionToDelete(selected, 'open')).toEqual({ deleting: [{ id: 'a' }, { id: 'c' }], kept: { id: 'open' } });
    expect(selectionToDelete(selected)).toEqual({ deleting: selected, kept: undefined });
    expect(selectionToDelete([{ id: 'open' }], 'open')).toEqual({ deleting: [], kept: { id: 'open' } });
  });
});
