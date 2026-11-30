import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowDownToLine, BetweenHorizontalEnd, BetweenHorizontalStart, BetweenVerticalEnd, BetweenVerticalStart, Redo2, Rows3, Columns3, Undo2 } from 'lucide-react';
import { parseCsvData } from './csv';
import { cellsOf, clearCells, columnLetter, csvFromSheet, fillDown, fromTsv, insertColumns, insertRows, moveColumns, moveRows, ordered, removeColumns, removeRows, setCells, sheetFromCsv, sheetProblem, sheetWidth, toTsv, type CellRange, type Sheet } from './sheetTable';
import { cssPx } from './uiScale';
import './sheets.css';

const LETTERS = 24, ROW = 28, ROW_HEAD = 46, DEFAULT_WIDTH = 140, MIN_WIDTH = 48, OVERSCAN = 8;
type Cell = { r: number; c: number };
/** The selection: the active cell (`r0`, `c0`) and the corner it stretches to (`r1`, `c1`). */
type Selection = CellRange;
type Editing = { r: number; c: number; value: string; original: string;
  /** Typing over a cell (arrows then move on, as in spreadsheets) or editing its text in place (arrows move the caret). */
  mode: 'enter' | 'edit' };
type Gesture = { pointer: number; kind: 'cells' | 'rows' | 'columns' }
  | { pointer: number; kind: 'move-rows' | 'move-columns'; from: number; to: number; drop?: number }
  | { pointer: number; kind: 'resize'; column: number; x: number; width: number };
type Snapshot = { sheet: Sheet; selection: Selection };

const shown = (value: string) => value.replace(/\r?\n/g, ' ⏎ ');
const isPrintable = (event: KeyboardEvent) => event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;

/**
 * A spreadsheet view of CSV data: a cell grid whose first row holds the column names. Click, drag or Shift-click to
 * select; arrows, Tab, Enter, Home/End and Ctrl+arrows move; typing replaces a cell and F2 or a double-click edits it in
 * place; Ctrl+C/X/V copy, cut and paste ranges as tab-separated text (as Google Sheets and Excel do); Delete clears;
 * Ctrl+D fills down; Ctrl+Z/Y undo and redo. Rows and columns are added, removed and moved from the toolbar or by
 * dragging their headers, and columns resize by their header's edge.
 *
 * Each edit that leaves valid data is handed to `onCommit` at once (a `component` command); an edit that doesn't (two
 * columns with one name, say) stays in the sheet with the problem shown until it is fixed.
 */
export function SheetEditor({ csv, onCommit, readOnly = false, label, notice }: {
  csv: string;
  /** Applies the edited data; resolves false when it was refused (the sheet then goes back to the data it had). */
  onCommit?: (csv: string, rows: Record<string, string>[]) => Promise<boolean>;
  readOnly?: boolean; label: string;
  /** A note under the sheet, such as a linked sheet's warning that a refresh replaces edits. */
  notice?: string;
}) {
  const [sheet, setSheet] = useState<Sheet>(() => sheetFromCsv(csv));
  const committed = useRef(csv);
  // The first data row, or the first column name of an empty sheet.
  const [selection, setSelection] = useState<Selection>(() => { const r = sheetFromCsv(csv).length ? 1 : 0; return { r0: r, c0: 0, r1: r, c1: 0 }; });
  const [editing, setEditingState] = useState<Editing>();
  const editingRef = useRef<Editing | undefined>(undefined);
  const setEditing = (next: Editing | undefined) => { editingRef.current = next; setEditingState(next); };
  const [history, setHistory] = useState<{ undo: Snapshot[]; redo: Snapshot[] }>({ undo: [], redo: [] });
  const [widths, setWidths] = useState<number[]>([]);
  const [view, setView] = useState({ top: 0, height: 400 });
  const [drop, setDrop] = useState<{ kind: 'rows' | 'columns'; at: number }>();
  const [refused, setRefused] = useState<string>();
  const grid = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const id = useId();
  const editable = !readOnly && !!onCommit;

  // Data from outside (another window, undo in the designer, a live room, a refresh) replaces the sheet.
  useEffect(() => {
    if (csv === committed.current) return;
    committed.current = csv;
    setSheet(sheetFromCsv(csv)); setEditing(undefined); setHistory({ undo: [], redo: [] }); setRefused(undefined);
  }, [csv]);

  const width = Math.max(1, sheetWidth(sheet));
  // Below the data, one empty row to type a new one into.
  const height = Math.max(1, sheet.length) + (editable ? 1 : 0);
  const columnWidth = (c: number) => widths[c] ?? DEFAULT_WIDTH;
  const lefts = useMemo(() => {
    const result = [ROW_HEAD];
    for (let c = 0; c < width; c++) result.push(result[c] + (widths[c] ?? DEFAULT_WIDTH));
    return result;
  }, [width, widths]);
  const problem = useMemo(() => sheetProblem(sheet), [sheet]);
  const range = ordered(selection);
  const clampCell = useCallback((cell: Cell): Cell => ({ r: Math.max(0, Math.min(height - 1, cell.r)), c: Math.max(0, Math.min(width - 1, cell.c)) }), [height, width]);

  /** Applies an edit to the sheet (undoable here), and commits it when it is valid data. */
  const apply = (next: Sheet, nextSelection: Selection = selection) => {
    if (!editable) return;
    setHistory(current => ({ undo: [...current.undo.slice(-99), { sheet, selection }], redo: [] }));
    commit(next, nextSelection);
  };
  const commit = (next: Sheet, nextSelection: Selection) => {
    setSheet(next); setSelection(nextSelection); setRefused(undefined);
    if (sheetProblem(next) || !onCommit) return;
    const text = csvFromSheet(next);
    if (text === committed.current) return;
    let rows: Record<string, string>[];
    try { rows = parseCsvData(text); } catch (error) { setRefused(error instanceof Error ? error.message : String(error)); return; }
    const before = committed.current;
    committed.current = text;
    void onCommit(text, rows).then(ok => {
      if (ok || committed.current !== text) return;
      // Refused: go back to the data as it is.
      committed.current = before;
      setSheet(sheetFromCsv(before));
      setRefused('That change wasn’t applied, so the sheet shows the data as it is.');
    });
  };
  const undo = () => {
    const last = history.undo.at(-1);
    if (!last || !editable) return;
    setHistory({ undo: history.undo.slice(0, -1), redo: [...history.redo, { sheet, selection }] });
    commit(last.sheet, last.selection);
  };
  const redo = () => {
    const next = history.redo.at(-1);
    if (!next || !editable) return;
    setHistory({ undo: [...history.undo, { sheet, selection }], redo: history.redo.slice(0, -1) });
    commit(next.sheet, next.selection);
  };

  // Rows drawn: the ones in view (the header row is always drawn, pinned under the column letters).
  const first = Math.max(1, Math.floor((view.top) / ROW) - OVERSCAN);
  const last = Math.min(height - 1, Math.ceil((view.top + view.height) / ROW) + OVERSCAN);
  useLayoutEffect(() => {
    const element = grid.current; if (!element) return;
    const measure = () => setView({ top: element.scrollTop, height: element.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(element); measure();
    return () => observer.disconnect();
  }, []);
  const scrolled = () => {
    const element = grid.current; if (!element) return;
    setView({ top: element.scrollTop, height: element.clientHeight });
    const open = editingRef.current;
    // An edit scrolled out of view is kept, as Enter would.
    if (open && open.r > 0 && (open.r < Math.floor(element.scrollTop / ROW) - OVERSCAN || open.r > Math.ceil((element.scrollTop + element.clientHeight) / ROW) + OVERSCAN)) finishEdit(true);
  };
  /** Scrolls a cell into view, clear of the pinned header row and row numbers. */
  const reveal = (cell: Cell) => {
    const element = grid.current; if (!element) return;
    if (cell.r > 0) {
      const top = LETTERS + cell.r * ROW, pinned = LETTERS + ROW;
      if (top - pinned < element.scrollTop) element.scrollTop = top - pinned;
      else if (top + ROW > element.scrollTop + element.clientHeight) element.scrollTop = top + ROW - element.clientHeight;
    }
    const left = lefts[cell.c], right = lefts[cell.c + 1];
    if (left - ROW_HEAD < element.scrollLeft) element.scrollLeft = left - ROW_HEAD;
    else if (right > element.scrollLeft + element.clientWidth) element.scrollLeft = right - element.clientWidth;
  };
  const select = (next: Selection, show: Cell = { r: next.r1, c: next.c1 }) => { setSelection(next); requestAnimationFrame(() => reveal(show)); };
  const focusGrid = () => grid.current?.focus({ preventScroll: true });

  const startEdit = (cell: Cell, value: string | undefined, mode: Editing['mode']) => {
    if (!editable) return;
    const original = sheet[cell.r]?.[cell.c] ?? '';
    setSelection({ r0: cell.r, c0: cell.c, r1: cell.r, c1: cell.c });
    setEditing({ r: cell.r, c: cell.c, value: value ?? original, original, mode });
    reveal(cell);
  };
  useLayoutEffect(() => {
    const element = editor.current;
    if (!editing || !element || document.activeElement === element) return;
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, [editing]);
  /** Ends an edit: keeps the text (`save`) or drops it, and moves the selection by `move` if given. */
  const finishEdit = (save: boolean, move?: Cell) => {
    const open = editingRef.current;
    if (!open) return;
    setEditing(undefined);
    const target = move ? clampCell({ r: open.r + move.r, c: open.c + move.c }) : { r: open.r, c: open.c };
    const nextSelection = { r0: target.r, c0: target.c, r1: target.r, c1: target.c };
    if (save && open.value !== open.original) apply(setCells(sheet, open.r, open.c, [[open.value]]), nextSelection);
    else setSelection(nextSelection);
    if (move) requestAnimationFrame(() => reveal(target));
    focusGrid();
  };

  /** Where Ctrl+arrow goes: to the end of a run of filled cells, or the next filled cell, or the edge. */
  const jump = (from: Cell, dr: number, dc: number): Cell => {
    const value = (cell: Cell) => (sheet[cell.r]?.[cell.c] ?? '').trim();
    const inside = (cell: Cell) => cell.r >= 0 && cell.c >= 0 && cell.r < height && cell.c < width;
    let cell = from;
    const step = (at: Cell) => ({ r: at.r + dr, c: at.c + dc });
    if (!inside(step(cell))) return cell;
    if (value(cell) && value(step(cell))) {
      while (inside(step(cell)) && value(step(cell))) cell = step(cell);
      return cell;
    }
    cell = step(cell);
    while (inside(step(cell)) && !value(cell)) cell = step(cell);
    return cell;
  };

  const wholeRows = range.c0 === 0 && range.c1 === width - 1 && range.r0 > 0;
  const wholeColumns = range.r0 === 0 && range.r1 >= height - 1 - (editable ? 1 : 0);
  const selectedRows = (): [number, number] => [Math.max(1, range.r0), Math.max(1, Math.min(range.r1, sheet.length - 1))];
  const actions = {
    insertRowsAbove: () => { const [from, to] = selectedRows(); apply(insertRows(sheet, from, to - from + 1), { r0: from, c0: 0, r1: to, c1: width - 1 }); },
    insertRowsBelow: () => { const [from, to] = selectedRows(); const at = Math.min(to + 1, Math.max(1, sheet.length)); apply(insertRows(sheet, at, to - from + 1), { r0: at, c0: 0, r1: at + to - from, c1: width - 1 }); },
    removeRows: () => {
      const [from, to] = selectedRows();
      if (sheet.length <= 1 || from > sheet.length - 1) return;
      const r = Math.max(1, Math.min(from, sheet.length - 1 - (to - from + 1)));
      apply(removeRows(sheet, from, to), { r0: r, c0: range.c0, r1: r, c1: range.c0 });
    },
    insertColumnsLeft: () => { const count = range.c1 - range.c0 + 1; apply(insertColumns(sheet, range.c0, count), { r0: 0, c0: range.c0, r1: height - 1, c1: range.c0 + count - 1 }); },
    insertColumnsRight: () => { const count = range.c1 - range.c0 + 1, at = Math.min(range.c1 + 1, sheetWidth(sheet)); apply(insertColumns(sheet, at, count), { r0: 0, c0: at, r1: height - 1, c1: at + count - 1 }); },
    removeColumns: () => {
      if (!sheetWidth(sheet)) return;
      setWidths(current => current.filter((_, c) => c < range.c0 || c > range.c1));
      const c = Math.max(0, Math.min(range.c0, sheetWidth(sheet) - 1 - (range.c1 - range.c0 + 1)));
      apply(removeColumns(sheet, range.c0, range.c1), { r0: range.r0, c0: c, r1: range.r0, c1: c });
    },
    moveRows: (delta: number) => {
      const [from, to] = selectedRows();
      const target = from + delta;
      if (target < 1 || to + delta > sheet.length - 1) return;
      apply(moveRows(sheet, from, to, target), { ...selection, r0: selection.r0 + delta, r1: selection.r1 + delta });
    },
    moveColumns: (delta: number) => {
      const target = range.c0 + delta;
      if (target < 0 || range.c1 + delta > sheetWidth(sheet) - 1) return;
      setWidths(current => { const next = Array.from({ length: sheetWidth(sheet) }, (_, c) => current[c] ?? DEFAULT_WIDTH); return moveColumnsList(next, range.c0, range.c1, target); });
      apply(moveColumns(sheet, range.c0, range.c1, target), { ...selection, c0: selection.c0 + delta, c1: selection.c1 + delta });
    },
    fillDown: () => apply(fillDown(sheet, range)),
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== grid.current || event.nativeEvent.isComposing) return;
    const command = event.ctrlKey || event.metaKey, key = event.key;
    // Escape outside an edit is the page's (it closes a dialog around the sheet).
    if (key === 'Escape') return;
    // The grid keeps its keys from the table's and designer's shortcuts; copy, cut and paste still reach the browser.
    event.stopPropagation();
    if (command && ['c', 'x', 'v'].includes(key.toLowerCase())) return;
    const active = { r: selection.r0, c: selection.c0 }, corner = { r: selection.r1, c: selection.c1 };
    const handled = () => event.preventDefault();
    const moveTo = (cell: Cell, extend = event.shiftKey) => {
      const next = clampCell(cell);
      select(extend ? { ...selection, r1: next.r, c1: next.c } : { r0: next.r, c0: next.c, r1: next.r, c1: next.c }, next);
    };
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[key]) {
      handled();
      const [dr, dc] = arrows[key], from = event.shiftKey ? corner : active;
      moveTo(command ? jump(from, dr, dc) : { r: from.r + dr, c: from.c + dc });
      return;
    }
    if (key === 'Tab') { handled(); moveTo({ r: active.r, c: active.c + (event.shiftKey ? -1 : 1) }, false); return; }
    if (key === 'Enter') { handled(); moveTo({ r: active.r + (event.shiftKey ? -1 : 1), c: active.c }, false); return; }
    if (key === 'Home' || key === 'End') {
      handled();
      const end = key === 'End', from = event.shiftKey ? corner : active;
      moveTo(command ? { r: end ? height - 1 : 0, c: end ? width - 1 : 0 } : { r: from.r, c: end ? width - 1 : 0 });
      return;
    }
    if (key === 'PageDown' || key === 'PageUp') {
      handled();
      const page = Math.max(1, Math.floor((grid.current?.clientHeight ?? ROW * 10) / ROW) - 2), from = event.shiftKey ? corner : active;
      moveTo({ r: from.r + (key === 'PageDown' ? page : -page), c: from.c });
      return;
    }
    if (command && key.toLowerCase() === 'a') { handled(); select({ r0: 0, c0: 0, r1: height - 1, c1: width - 1 }, active); return; }
    if (key === ' ' && event.shiftKey && !command) { handled(); setSelection({ r0: active.r, c0: 0, r1: corner.r, c1: width - 1 }); return; }
    if (key === ' ' && command && !event.shiftKey) { handled(); setSelection({ r0: 0, c0: active.c, r1: height - 1, c1: corner.c }); return; }
    if (command && !event.altKey && (key.toLowerCase() === 'z' || key.toLowerCase() === 'y')) {
      handled();
      if (key.toLowerCase() === 'y' || event.shiftKey) redo(); else undo();
      return;
    }
    if (!editable) return;
    if (command && key.toLowerCase() === 'd') { handled(); actions.fillDown(); return; }
    if (key === 'Delete' || key === 'Backspace') { handled(); apply(clearCells(sheet, range)); return; }
    if (key === 'F2') { handled(); startEdit(active, undefined, 'edit'); return; }
    if (isPrintable(event)) { handled(); startEdit(active, key, 'enter'); }
  };

  const editorKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    const open = editingRef.current;
    if (!open || event.nativeEvent.isComposing) return;
    const key = event.key;
    if (key === 'Escape') { event.preventDefault(); finishEdit(false); return; }
    if (key === 'Enter' && (event.altKey || event.ctrlKey || event.metaKey)) {
      // A line break inside the cell, as in Google Sheets and Excel.
      event.preventDefault();
      const element = event.currentTarget, start = element.selectionStart, end = element.selectionEnd;
      const value = open.value.slice(0, start) + '\n' + open.value.slice(end);
      setEditing({ ...open, value, mode: 'edit' });
      requestAnimationFrame(() => element.setSelectionRange(start + 1, start + 1));
      return;
    }
    if (key === 'Enter') { event.preventDefault(); finishEdit(true, { r: event.shiftKey ? -1 : 1, c: 0 }); return; }
    if (key === 'Tab') { event.preventDefault(); finishEdit(true, { r: 0, c: event.shiftKey ? -1 : 1 }); return; }
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (open.mode === 'enter' && arrows[key] && !event.shiftKey) { event.preventDefault(); finishEdit(true, { r: arrows[key][0], c: arrows[key][1] }); }
  };

  const copy = (event: ClipboardEvent, cut: boolean) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', toTsv(cellsOf(sheet, range)));
    if (cut && editable) apply(clearCells(sheet, range));
  };
  const paste = (event: ClipboardEvent) => {
    if (!editable || !event.clipboardData) return;
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain');
    if (!text) return;
    let block = fromTsv(text);
    const rows = range.r1 - range.r0 + 1, columns = range.c1 - range.c0 + 1;
    // A block pasted over a larger selection that it fits a whole number of times repeats to fill it, as in spreadsheets.
    if ((rows > block.length || columns > block[0].length) && rows % block.length === 0 && columns % block[0].length === 0 && block.every(line => line.length === block[0].length)) {
      block = Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => block[r % block.length][c % block[0].length]));
    }
    if (range.r0 + block.length > 10_001) { setRefused('That paste would make more than 10,000 rows, more than a component keeps.'); return; }
    const end = { r0: range.r0, c0: range.c0, r1: range.r0 + block.length - 1, c1: range.c0 + Math.max(...block.map(line => line.length)) - 1 };
    apply(setCells(sheet, range.r0, range.c0, block), end);
  };

  // Pointer gestures: select cells, rows or columns by dragging; drag selected rows or columns to move them; resize.
  const cellAt = (event: { clientX: number; clientY: number }): Partial<Cell> => {
    const element = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-r],[data-c]');
    return { r: element?.dataset.r !== undefined ? Number(element.dataset.r) : undefined, c: element?.dataset.c !== undefined ? Number(element.dataset.c) : undefined };
  };
  // Drags follow the pointer on the window (capturing it would send double-clicks to the grid instead of the cell).
  const handlers = useRef({ move: (_event: PointerEvent) => {}, up: (_event: PointerEvent) => {} });
  const follow = () => {
    const move = (event: PointerEvent) => handlers.current.move(event);
    const up = (event: PointerEvent) => {
      handlers.current.up(event);
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  const begin = (event: ReactPointerEvent<HTMLElement>, kind: Gesture['kind'], cell: Cell) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('.sheet-input')) return;
    if (editingRef.current) finishEdit(true);
    focusGrid();
    follow();
    if (kind === 'rows' && wholeRows && cell.r >= range.r0 && cell.r <= range.r1 && editable && !event.shiftKey) {
      gesture.current = { pointer: event.pointerId, kind: 'move-rows', from: range.r0, to: Math.min(range.r1, sheet.length - 1) };
      return;
    }
    if (kind === 'columns' && wholeColumns && cell.c >= range.c0 && cell.c <= range.c1 && editable && !event.shiftKey) {
      gesture.current = { pointer: event.pointerId, kind: 'move-columns', from: range.c0, to: range.c1 };
      return;
    }
    gesture.current = { pointer: event.pointerId, kind: kind as 'cells' | 'rows' | 'columns' };
    const full = (r0: number, c0: number, r1: number, c1: number) => kind === 'rows' ? { r0, c0: 0, r1, c1: width - 1 } : kind === 'columns' ? { r0: 0, c0, r1: height - 1, c1 } : { r0, c0, r1, c1 };
    setSelection(event.shiftKey ? full(selection.r0, selection.c0, cell.r, cell.c) : full(cell.r, cell.c, cell.r, cell.c));
  };
  const pointerMove = (event: PointerEvent) => {
    const g = gesture.current;
    if (!g || g.pointer !== event.pointerId) return;
    if (g.kind === 'resize') {
      const next = Math.max(MIN_WIDTH, Math.round(g.width + cssPx(event.clientX - g.x)));
      setWidths(current => { const copy = [...current]; copy[g.column] = next; return copy; });
      return;
    }
    const at = cellAt(event);
    if (g.kind === 'move-rows' || g.kind === 'move-columns') {
      const rows = g.kind === 'move-rows', index = rows ? at.r : at.c;
      if (index === undefined) return;
      const element = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(rows ? '[data-r]' : '[data-c]');
      const box = element?.getBoundingClientRect();
      const after = box ? (rows ? event.clientY > box.top + box.height / 2 : event.clientX > box.left + box.width / 2) : false;
      const slot = Math.max(rows ? 1 : 0, Math.min(index + (after ? 1 : 0), rows ? sheet.length : sheetWidth(sheet)));
      g.drop = slot;
      setDrop({ kind: rows ? 'rows' : 'columns', at: slot });
      return;
    }
    const r = at.r ?? selection.r1, c = at.c ?? selection.c1;
    setSelection(current => g.kind === 'rows' ? { ...current, r1: Math.max(1, r) } : g.kind === 'columns' ? { ...current, c1: c } : { ...current, r1: r, c1: c });
  };
  const pointerUp = (event: PointerEvent) => {
    const g = gesture.current;
    if (!g || g.pointer !== event.pointerId) return;
    gesture.current = null;
    setDrop(undefined);
    if ((g.kind === 'move-rows' || g.kind === 'move-columns') && g.drop !== undefined) {
      const count = g.to - g.from + 1;
      if (g.drop >= g.from && g.drop <= g.to + 1) return;
      const target = g.drop > g.to ? g.drop - count : g.drop;
      if (g.kind === 'move-rows') apply(moveRows(sheet, g.from, g.to, target), { ...selection, r0: target, r1: target + count - 1 });
      else {
        setWidths(current => moveColumnsList(Array.from({ length: sheetWidth(sheet) }, (_, c) => current[c] ?? DEFAULT_WIDTH), g.from, g.to, target));
        apply(moveColumns(sheet, g.from, g.to, target), { ...selection, c0: target, c1: target + count - 1 });
      }
    }
  };
  handlers.current = { move: pointerMove, up: pointerUp };
  // Copy, cut and paste: with nothing selected as text, browsers send these to the page's body, so the sheet listens on
  // the document while it has the focus (and isn't editing a cell, where the text field takes them).
  const clipboardHandlers = useRef({ copy, paste });
  clipboardHandlers.current = { copy, paste };
  useEffect(() => {
    const owns = () => !!grid.current && document.activeElement === grid.current && !editingRef.current;
    // Chrome and Safari enable Copy, Cut and Paste without a text selection when the page cancels these.
    const enable = (event: Event) => { if (owns()) event.preventDefault(); };
    const copied = (event: ClipboardEvent) => { if (owns()) clipboardHandlers.current.copy(event, event.type === 'cut'); };
    const pasted = (event: ClipboardEvent) => { if (owns()) clipboardHandlers.current.paste(event); };
    const before = ['beforecopy', 'beforecut', 'beforepaste'];
    before.forEach(type => document.addEventListener(type, enable));
    document.addEventListener('copy', copied); document.addEventListener('cut', copied); document.addEventListener('paste', pasted);
    return () => {
      before.forEach(type => document.removeEventListener(type, enable));
      document.removeEventListener('copy', copied); document.removeEventListener('cut', copied); document.removeEventListener('paste', pasted);
    };
  }, []);
  const startResize = (event: ReactPointerEvent<HTMLElement>, column: number) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    follow();
    gesture.current = { pointer: event.pointerId, kind: 'resize', column, x: event.clientX, width: columnWidth(column) };
  };

  const inRange = (r: number, c: number) => r >= range.r0 && r <= range.r1 && c >= range.c0 && c <= range.c1;
  const cellId = (r: number, c: number) => `${id}-${r}-${c}`;
  const cell = (r: number, c: number) => {
    const value = sheet[r]?.[c] ?? '', selected = inRange(r, c), active = r === selection.r0 && c === selection.c0;
    const edges = selected ? [r === range.r0 && 'edge-top', r === range.r1 && 'edge-bottom', c === range.c0 && 'edge-left', c === range.c1 && 'edge-right'].filter(Boolean).join(' ') : '';
    const open = editing && editing.r === r && editing.c === c;
    const header = r === 0;
    return <div key={c} id={cellId(r, c)} role={header ? 'columnheader' : 'gridcell'} aria-colindex={c + 2} aria-selected={selected}
      className={`sheet-cell${header ? ' sheet-name' : ''}${selected ? ' selected' : ''}${active ? ' active' : ''} ${edges}${drop?.kind === 'columns' && drop.at === c ? ' drop-before' : ''}${drop?.kind === 'columns' && drop.at === c + 1 && c === width - 1 ? ' drop-after' : ''}`}
      style={{ width: columnWidth(c) }} data-r={r} data-c={c} title={value.length > 24 || value.includes('\n') ? value : undefined}
      onPointerDown={event => begin(event, 'cells', { r, c })}
      onDoubleClick={() => startEdit({ r, c }, undefined, 'edit')}>
      {open ? <textarea ref={editor} className="sheet-input" data-keep-caret aria-label={`Edit ${header ? 'column name' : 'cell'} ${columnLetter(c)}${r + 1}`} value={editing.value} spellCheck={false}
        onChange={event => setEditing({ ...editing, value: event.target.value })} onKeyDown={editorKeyDown} onBlur={() => finishEdit(true)} />
        : shown(value) || (header && editable ? <span className="sheet-placeholder">name</span> : '')}
    </div>;
  };
  const row = (r: number) => {
    const header = r === 0, ghost = r >= sheet.length && r > 0;
    const selected = r >= range.r0 && r <= range.r1 && range.c0 === 0 && range.c1 === width - 1;
    return <div key={r} role="row" aria-rowindex={r + 2} className={`sheet-row${header ? ' sheet-names' : ''}${ghost ? ' sheet-ghost' : ''}${drop?.kind === 'rows' && drop.at === r ? ' drop-before' : ''}${drop?.kind === 'rows' && drop.at === r + 1 && r === sheet.length - 1 ? ' drop-after' : ''}`}>
      <div role="rowheader" className={`sheet-row-head${selected ? ' selected' : ''}`} data-r={r} style={{ width: ROW_HEAD }}
        title={header ? 'Column names: the {{bindings}} layers use' : ghost ? 'Type here to add a row' : `Row ${r} (variant ${r})`}
        onPointerDown={event => header ? begin(event, 'cells', { r: 0, c: 0 }) : begin(event, 'rows', { r, c: 0 })}>{header ? 'Name' : ghost ? '+' : r}</div>
      {Array.from({ length: width }, (_, c) => cell(r, c))}
    </div>;
  };

  const total = lefts[width];
  const status = refused ?? problem;
  return <div className="sheet-editor">
    {editable && <div className="sheet-toolbar" role="toolbar" aria-label={`${label} tools`}>
      <button className="icon-button" aria-label="Undo sheet edit" title="Undo (Ctrl+Z)" disabled={!history.undo.length} onClick={undo}><Undo2 size={15} /></button>
      <button className="icon-button" aria-label="Redo sheet edit" title="Redo (Ctrl+Y)" disabled={!history.redo.length} onClick={redo}><Redo2 size={15} /></button>
      <span className="sheet-toolbar-gap" />
      <button className="icon-button" aria-label="Insert rows above" title="Insert rows above the selection" onClick={actions.insertRowsAbove}><BetweenHorizontalStart size={15} /></button>
      <button className="icon-button" aria-label="Insert rows below" title="Insert rows below the selection" onClick={actions.insertRowsBelow}><BetweenHorizontalEnd size={15} /></button>
      <button className="icon-button" aria-label="Delete rows" title="Delete the selected rows" disabled={sheet.length <= 1 || range.r1 < 1 || range.r0 >= sheet.length} onClick={actions.removeRows}><Rows3 size={15} /><span className="sheet-minus" aria-hidden="true">−</span></button>
      <button className="icon-button" aria-label="Move rows up" title="Move the selected rows up" disabled={range.r0 <= 1} onClick={() => actions.moveRows(-1)}><ArrowUp size={15} /></button>
      <button className="icon-button" aria-label="Move rows down" title="Move the selected rows down" disabled={range.r0 < 1 || range.r1 >= sheet.length - 1} onClick={() => actions.moveRows(1)}><ArrowDown size={15} /></button>
      <span className="sheet-toolbar-gap" />
      <button className="icon-button" aria-label="Insert columns left" title="Insert columns left of the selection" onClick={actions.insertColumnsLeft}><BetweenVerticalStart size={15} /></button>
      <button className="icon-button" aria-label="Insert columns right" title="Insert columns right of the selection" onClick={actions.insertColumnsRight}><BetweenVerticalEnd size={15} /></button>
      <button className="icon-button" aria-label="Delete columns" title="Delete the selected columns" disabled={!sheetWidth(sheet)} onClick={actions.removeColumns}><Columns3 size={15} /><span className="sheet-minus" aria-hidden="true">−</span></button>
      <button className="icon-button" aria-label="Move columns left" title="Move the selected columns left" disabled={range.c0 <= 0} onClick={() => actions.moveColumns(-1)}><ArrowLeft size={15} /></button>
      <button className="icon-button" aria-label="Move columns right" title="Move the selected columns right" disabled={range.c1 >= sheetWidth(sheet) - 1} onClick={() => actions.moveColumns(1)}><ArrowRight size={15} /></button>
      <span className="sheet-toolbar-gap" />
      <button className="icon-button" aria-label="Fill down" title="Fill down: copy the selection’s first row into the rows below it (Ctrl+D)" disabled={range.r1 < 1} onClick={actions.fillDown}><ArrowDownToLine size={15} /></button>
      <span className="sheet-size">{Math.max(0, sheet.length - 1)} rows · {sheetWidth(sheet)} columns</span>
    </div>}
    <div ref={grid} className="sheet-grid" role="grid" aria-label={label} aria-rowcount={height + 1} aria-colcount={width + 1} aria-readonly={!editable || undefined} aria-multiselectable
      tabIndex={0} aria-activedescendant={editing ? undefined : cellId(selection.r0, selection.c0)}
      onKeyDown={keyDown} onScroll={scrolled}>
      <div className="sheet-canvas" style={{ width: total, height: LETTERS + height * ROW }}>
        <div className="sheet-row sheet-letters" role="row" aria-rowindex={1}>
          <div className="sheet-corner" role="columnheader" style={{ width: ROW_HEAD }} title="Select all (Ctrl+A)"
            onPointerDown={() => { if (editingRef.current) finishEdit(true); focusGrid(); setSelection({ r0: 0, c0: 0, r1: height - 1, c1: width - 1 }); }} />
          {Array.from({ length: width }, (_, c) => <div key={c} role="columnheader" aria-colindex={c + 2} data-c={c} style={{ width: columnWidth(c) }}
            className={`sheet-letter${c >= range.c0 && c <= range.c1 && wholeColumns ? ' selected' : ''}`} title={`Column ${columnLetter(c)}: click to select, drag a selected column to move it`}
            onPointerDown={event => begin(event, 'columns', { r: 0, c })} onDoubleClick={() => startEdit({ r: 0, c }, undefined, 'edit')}>
            {columnLetter(c)}
            <span className="sheet-resize" aria-hidden="true" onPointerDown={event => startResize(event, c)} onDoubleClick={event => { event.stopPropagation(); setWidths(current => { const copy = [...current]; delete copy[c]; return copy; }); }} />
          </div>)}
        </div>
        {row(0)}
        <div style={{ height: Math.max(0, first - 1) * ROW }} aria-hidden="true" />
        {Array.from({ length: Math.max(0, last - first + 1) }, (_, n) => row(first + n))}
      </div>
    </div>
    <div className={`sheet-status${status ? ' sheet-problem' : ''}`} role={status ? 'alert' : undefined}>
      {status ? <span>{status}</span> : notice ? <span>{notice}</span>
        : <span>{editable ? 'Type to replace a cell, F2 or double-click to edit it · Ctrl+C / Ctrl+V copy and paste with Google Sheets and Excel · Ctrl+D fills down · Alt+Enter adds a line' : 'Read-only · Ctrl+C copies cells'}</span>}
    </div>
  </div>;
}

/** Moves list items `from`–`to` to `target`, as columns move. */
function moveColumnsList<T>(list: T[], from: number, to: number, target: number): T[] {
  const moving = list.slice(from, to + 1), rest = list.filter((_, index) => index < from || index > to);
  return [...rest.slice(0, target), ...moving, ...rest.slice(target)];
}
