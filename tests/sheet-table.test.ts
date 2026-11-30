import { describe, expect, it } from 'vitest';
import { parseCsvData, removedRowIndex } from '../src/csv';
import { cellsOf, clearCells, columnLetter, csvFromSheet, fillDown, fromTsv, insertColumns, insertRows, moveColumns, moveRows, removeColumns, removeRows, setCells, sheetFromCsv, sheetProblem, toTsv } from '../src/sheetTable';

const SHEET = [['name', 'cost'], ['Fern', '1'], ['Moon', '2'], ['Sun', '3']];

describe('the sheet model', () => {
  it('reads CSV as a header row and data rows, and writes back the same data', () => {
    const csv = 'name,text\nFire,"Burns, a lot"\nIce,"Says ""brr""\nand freezes"\n';
    const sheet = sheetFromCsv(csv);
    expect(sheet).toEqual([['name', 'text'], ['Fire', 'Burns, a lot'], ['Ice', 'Says "brr"\nand freezes']]);
    expect(parseCsvData(csvFromSheet(sheet))).toEqual(parseCsvData(csv));
    expect(sheetFromCsv('﻿a,b\n1')).toEqual([['a', 'b'], ['1', '']]);
    expect(sheetFromCsv('  ')).toEqual([]);
    expect(csvFromSheet([])).toBe('');
  });
  it('leaves blank rows and unnamed empty columns out of the data', () => {
    expect(csvFromSheet([['name', '', 'cost'], ['Fern', '', '1'], ['', '', ''], ['Moon', '', '2']])).toBe('name,cost\nFern,1\nMoon,2');
    expect(csvFromSheet([['name'], []])).toBe('name');
    expect(csvFromSheet([['', ''], ['', '']])).toBe('');
  });
  it('writes blocks anywhere, growing the sheet, and clears ranges', () => {
    expect(setCells(SHEET, 3, 1, [['x', 'y'], ['z']])).toEqual([['name', 'cost', ''], ['Fern', '1', ''], ['Moon', '2', ''], ['Sun', 'x', 'y'], ['', 'z', '']]);
    expect(setCells([], 0, 0, [['a', 'b'], ['1', '2']])).toEqual([['a', 'b'], ['1', '2']]);
    expect(clearCells(SHEET, { r0: 2, c0: 1, r1: 1, c1: 0 })).toEqual([['name', 'cost'], ['', ''], ['', ''], ['Sun', '3']]);
    expect(cellsOf(SHEET, { r0: 3, c0: 1, r1: 4, c1: 2 })).toEqual([['3', ''], ['', '']]);
  });
  it('inserts, removes and moves rows below the header', () => {
    expect(insertRows(SHEET, 2)).toEqual([['name', 'cost'], ['Fern', '1'], ['', ''], ['Moon', '2'], ['Sun', '3']]);
    expect(insertRows(SHEET, 0, 2).slice(0, 3)).toEqual([['name', 'cost'], ['', ''], ['', '']]);
    expect(removeRows(SHEET, 3, 0)).toEqual([['name', 'cost']]);
    expect(moveRows(SHEET, 1, 1, 3)).toEqual([['name', 'cost'], ['Moon', '2'], ['Sun', '3'], ['Fern', '1']]);
    expect(moveRows(SHEET, 2, 3, 1)).toEqual([['name', 'cost'], ['Moon', '2'], ['Sun', '3'], ['Fern', '1']]);
  });
  it('inserts named columns, and removes and moves columns', () => {
    const wider = insertColumns(SHEET, 1);
    expect(wider[0]).toEqual(['name', 'column 2', 'cost']);
    expect(wider[1]).toEqual(['Fern', '', '1']);
    expect(insertColumns(wider, 1)[0]).toEqual(['name', 'column 2 (2)', 'column 2', 'cost']);
    expect(insertColumns([], 0)).toEqual([['column 1']]);
    expect(removeColumns(SHEET, 0, 0)).toEqual([['cost'], ['1'], ['2'], ['3']]);
    expect(removeColumns(SHEET, 0, 1)).toEqual([]);
    expect(moveColumns(SHEET, 1, 1, 0)[0]).toEqual(['cost', 'name']);
  });
  it('fills down from a range’s first row, or from the row above a one-row range', () => {
    expect(fillDown(SHEET, { r0: 1, c0: 1, r1: 3, c1: 1 })).toEqual([['name', 'cost'], ['Fern', '1'], ['Moon', '1'], ['Sun', '1']]);
    expect(fillDown(SHEET, { r0: 2, c0: 0, r1: 2, c1: 1 })[2]).toEqual(['Fern', '1']);
    // Never into or from the header row.
    expect(fillDown(SHEET, { r0: 1, c0: 0, r1: 1, c1: 0 })).toBe(SHEET);
    expect(fillDown(SHEET, { r0: 0, c0: 0, r1: 2, c1: 0 })).toBe(SHEET);
  });
  it('says what keeps a sheet from being data', () => {
    expect(sheetProblem(SHEET)).toBeUndefined();
    expect(sheetProblem([['name', 'name'], ['a', 'b']])).toMatch(/A and B are both named “name”/);
    expect(sheetProblem([['name', ''], ['a', 'b']])).toMatch(/Column B has values but no name/);
    expect(sheetProblem([['name', ''], ['a', '']])).toBeUndefined();
    expect(columnLetter(0)).toBe('A');
    expect(columnLetter(25)).toBe('Z');
    expect(columnLetter(26)).toBe('AA');
    expect(columnLetter(701)).toBe('ZZ');
  });
  it('copies and pastes ranges as tab-separated text, the way spreadsheets do', () => {
    const cells = [['plain', 'with\ttab'], ['line\nbreak', 'say "hi"']];
    const text = toTsv(cells);
    expect(text).toBe('plain\t"with\ttab"\n"line\nbreak"\t"say ""hi"""');
    expect(fromTsv(text)).toEqual(cells);
    // Excel ends a copy with a line break, and uses CRLF.
    expect(fromTsv('a\tb\r\nc\td\r\n')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(fromTsv('just text, with a comma')).toEqual([['just text, with a comma']]);
    // Text that only starts with a quote isn't a quoted cell.
    expect(fromTsv('"Hello" she said\tok')).toEqual([['"Hello" she said', 'ok']]);
  });
  it('finds the one removed row, for book pages and dice faces', () => {
    const rows = [{ v: '1' }, { v: '2' }, { v: '3' }];
    expect(removedRowIndex(rows, [{ v: '1' }, { v: '3' }])).toBe(1);
    expect(removedRowIndex(rows, [{ v: '2' }, { v: '3' }])).toBe(0);
    expect(removedRowIndex(rows, [{ v: '1' }, { v: '2' }])).toBe(2);
    expect(removedRowIndex(rows, [{ v: '1' }, { v: 'x' }])).toBeUndefined();
    expect(removedRowIndex(rows, rows)).toBeUndefined();
  });
});
