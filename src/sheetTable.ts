import Papa from 'papaparse';

/**
 * CSV data as the sheet editor (src/SheetEditor.tsx) edits it: rows of cell text, row 0 holding the column names and
 * the rest the data rows. Every row has the same number of cells (see `rectangular`). Edits return a new sheet.
 */
export type Sheet = string[][];
/** A block of cells, inclusive at both ends (`r0 <= r1`, `c0 <= c1`). Row 0 is the header row. */
export type CellRange = { r0: number; c0: number; r1: number; c1: number };

export const sheetWidth = (sheet: Sheet) => sheet.reduce((width, row) => Math.max(width, row.length), 0);
const blank = (cells: string[]) => cells.every(cell => !cell.trim());

/** Pads every row to the widest one. */
export function rectangular(sheet: Sheet): Sheet {
  const width = sheetWidth(sheet);
  return sheet.every(row => row.length === width) ? sheet : sheet.map(row => row.length === width ? row : [...row, ...Array<string>(width - row.length).fill('')]);
}

/** Reads CSV text as a sheet, leniently (the grid shows what is there; `parseCsvData` judges whether it is data). */
export function sheetFromCsv(csv: string): Sheet {
  const text = csv.replace(/^﻿/, '');
  if (!text.trim()) return [];
  const data = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' }).data;
  return rectangular(data.map(row => row.map(cell => String(cell ?? ''))));
}

/**
 * Writes a sheet as the CSV a component keeps. Blank data rows, and columns with no name and no values, are not data,
 * so they are left out (the data's parser skips blank lines too); an empty sheet is empty text.
 */
export function csvFromSheet(sheet: Sheet): string {
  const full = rectangular(sheet);
  if (!full.length) return '';
  const columns = full[0].map((_, column) => column).filter(column => full.some(row => row[column].trim()));
  if (!columns.length) return '';
  const rows = [full[0], ...full.slice(1).filter(row => !blank(columns.map(column => row[column])))];
  return Papa.unparse(rows.map(row => columns.map(column => row[column])), { newline: '\n' });
}

/** Turns a range with its corners in any order into an ordered one. */
export const ordered = (range: CellRange): CellRange => ({
  r0: Math.min(range.r0, range.r1), r1: Math.max(range.r0, range.r1), c0: Math.min(range.c0, range.c1), c1: Math.max(range.c0, range.c1),
});

/** The cells of a range (empty text where the sheet has none). */
export function cellsOf(sheet: Sheet, range: CellRange): string[][] {
  const { r0, r1, c0, c1 } = ordered(range);
  return Array.from({ length: r1 - r0 + 1 }, (_, r) => Array.from({ length: c1 - c0 + 1 }, (_, c) => sheet[r0 + r]?.[c0 + c] ?? ''));
}

/** Writes a block of cells with its top-left at (row, column), growing the sheet when it reaches past the edges. */
export function setCells(sheet: Sheet, row: number, column: number, block: string[][]): Sheet {
  const height = Math.max(sheet.length, row + block.length);
  const width = Math.max(sheetWidth(sheet), column + block.reduce((most, line) => Math.max(most, line.length), 0));
  return Array.from({ length: height }, (_, r) => {
    const line = block[r - row];
    const source = sheet[r] ?? [];
    if (!line && source.length === width) return source;
    return Array.from({ length: width }, (_, c) => line && c >= column && c - column < line.length ? line[c - column] : source[c] ?? '');
  });
}

/** Empties a range's cells. */
export function clearCells(sheet: Sheet, range: CellRange): Sheet {
  const { r0, r1, c0, c1 } = ordered(range);
  return sheet.map((row, r) => r < r0 || r > r1 ? row : row.map((cell, c) => c >= c0 && c <= c1 ? '' : cell));
}

/** Inserts blank data rows before row `at` (1 or more: the header stays first). */
export function insertRows(sheet: Sheet, at: number, count = 1): Sheet {
  const width = Math.max(1, sheetWidth(sheet)), index = Math.max(1, Math.min(at, sheet.length));
  const base = sheet.length ? sheet : [Array<string>(width).fill('')];
  return [...base.slice(0, index), ...Array.from({ length: count }, () => Array<string>(width).fill('')), ...base.slice(index)];
}

/** Removes data rows `from` to `to` (the header row stays). */
export function removeRows(sheet: Sheet, from: number, to: number): Sheet {
  const start = Math.max(1, Math.min(from, to)), end = Math.max(from, to);
  return sheet.filter((_, r) => r < start || r > end);
}

/** Moves data rows `from`–`to` so they start at `target` (an index in the sheet without them, at least 1). */
export function moveRows(sheet: Sheet, from: number, to: number, target: number): Sheet {
  const start = Math.max(1, Math.min(from, to)), end = Math.max(from, to);
  const moving = sheet.slice(start, end + 1), rest = sheet.filter((_, r) => r < start || r > end);
  const at = Math.max(1, Math.min(target, rest.length));
  return [...rest.slice(0, at), ...moving, ...rest.slice(at)];
}

/** A column name the sheet doesn't have yet: `column 3`, then `column 3 (2)`… */
export function newColumnName(sheet: Sheet, position: number): string {
  const taken = new Set((sheet[0] ?? []).map(name => name.trim().toLowerCase()));
  let name = `column ${position + 1}`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `column ${position + 1} (${n})`;
  return name;
}

/** Inserts named, empty columns before column `at`. */
export function insertColumns(sheet: Sheet, at: number, count = 1): Sheet {
  let next = rectangular(sheet.length ? sheet : [[]]);
  for (let n = 0; n < count; n++) {
    const index = Math.max(0, Math.min(at + n, sheetWidth(next)));
    const name = newColumnName(next, index);
    next = next.map((row, r) => [...row.slice(0, index), r === 0 ? name : '', ...row.slice(index)]);
  }
  return next;
}

/** Removes columns `from` to `to`. */
export function removeColumns(sheet: Sheet, from: number, to: number): Sheet {
  const start = Math.min(from, to), end = Math.max(from, to);
  const next = sheet.map(row => row.filter((_, c) => c < start || c > end));
  return sheetWidth(next) ? next : [];
}

/** Moves columns `from`–`to` so they start at `target` (an index among the other columns). */
export function moveColumns(sheet: Sheet, from: number, to: number, target: number): Sheet {
  const start = Math.min(from, to), end = Math.max(from, to);
  return sheet.map(row => {
    const moving = row.slice(start, end + 1), rest = row.filter((_, c) => c < start || c > end);
    const at = Math.max(0, Math.min(target, rest.length));
    return [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  });
}

/**
 * Fills a range's data rows down from its first row (Ctrl+D), as spreadsheets do; a range of one row is filled from
 * the row above it. The header row is never filled into, nor copied down as data.
 */
export function fillDown(sheet: Sheet, range: CellRange): Sheet {
  const { r0, r1, c0, c1 } = ordered(range);
  const top = r0 === r1 ? r0 - 1 : r0;
  if (top < 1 || r1 < 1) return sheet;
  const source = cellsOf(sheet, { r0: top, r1: top, c0, c1 })[0];
  const fill = Array.from({ length: r1 - Math.max(top + 1, 1) + 1 }, () => source);
  return fill.length ? setCells(sheet, Math.max(top + 1, 1), c0, fill) : sheet;
}

/** The problem that keeps the sheet from being data (as `parseCsvData` would say), naming the column; none: undefined. */
export function sheetProblem(sheet: Sheet): string | undefined {
  const full = rectangular(sheet);
  if (!full.length) return undefined;
  const header = full[0], seen = new Map<string, number>();
  for (let c = 0; c < header.length; c++) {
    const name = header[c];
    const used = full.some((row, r) => r > 0 && row[c].trim());
    if (!name.trim() && used) return `Column ${columnLetter(c)} has values but no name. Type one in its first row.`;
    if (!name.trim()) continue;
    if (seen.has(name)) return `Columns ${columnLetter(seen.get(name)!)} and ${columnLetter(c)} are both named “${name}”. Column names must be unique.`;
    seen.set(name, c);
  }
  return undefined;
}

/** A, B, … Z, AA, AB… */
export function columnLetter(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}

/**
 * Cells as tab-separated text, the way Google Sheets and Excel copy them: cells holding tabs, line breaks or quotes are
 * quoted, with quotes doubled.
 */
export function toTsv(cells: string[][]): string {
  return cells.map(row => row.map(cell => /[\t\n\r"]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell).join('\t')).join('\n');
}

/** Reads cells copied from a spreadsheet (tab-separated, quoted as `toTsv` writes them); plain text is one cell. */
export function fromTsv(text: string): string[][] {
  const clean = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (!clean.includes('\t') && !clean.includes('\n')) return [[clean]];
  const parsed = Papa.parse<string[]>(clean, { delimiter: '\t', newline: '\n', quoteChar: '"' });
  // A cell that merely starts with a quote isn't quoted: read such text line by line instead.
  const rows = parsed.errors.length ? clean.split('\n').map(line => line.split('\t')) : parsed.data;
  return rows.map(row => row.map(cell => String(cell ?? '')));
}
