import Papa from 'papaparse';
import { parseCsvData } from './csv';
import { componentSchema, type Component, type SheetLink, type SheetRowRule } from './domain';
import { csvFromSheet, rectangular, type Sheet } from './sheetTable';
import { isZip, readXlsx } from './xlsx';

/**
 * Linked sheets: a component's data rows read from a spreadsheet on the web (Google Sheets, an Excel file on OneDrive
 * or SharePoint, a CSV file on Dropbox or GitHub, or any CSV link). Reading happens only when someone presses Refresh:
 * a plain GET from this browser, without cookies or referrer, that sends nothing from the project. The rows it gives
 * are stored in the component's `csv`/`rows` like any data, so play, exports and live rooms never need the link.
 */

export type SheetSource = 'google' | 'google-published' | 'excel' | 'dropbox' | 'github' | 'airtable' | 'csv';
export const SOURCE_NAMES: Record<SheetSource, string> = {
  google: 'Google Sheets', 'google-published': 'Google Sheets (published)', excel: 'Excel online', dropbox: 'Dropbox',
  github: 'GitHub', airtable: 'Airtable', csv: 'CSV link',
};

/** How a link is read: the addresses to try in order, and why it can't be read at all, if so. */
export type ResolvedLink = { source: SheetSource; requests: string[]; unsupported?: string };

export class SheetError extends Error {}

const GOOGLE_HOSTS = /^(docs|sheets)\.google\.com$/i;
/** base64url of the link, as OneDrive's shares API takes it (`u!` + the encoded link). */
const shareToken = (url: string) => `u!${btoa(String.fromCharCode(...new TextEncoder().encode(url))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}`;

/** Reads a link the way its site serves the data as CSV (or an .xlsx file), for the tab asked for. */
export function resolveSheetLink(link: string, tab?: string): ResolvedLink {
  let url: URL;
  try { url = new URL(link.trim()); } catch { throw new SheetError('That isn’t a web address. Paste the sheet’s link (https://…).'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new SheetError('Link a sheet by its web address (https://…).');
  const host = url.hostname.toLowerCase(), wanted = tab?.trim() ?? '';
  const hashGid = /(?:^|[#&])gid=(\d+)/.exec(url.hash)?.[1];
  if (GOOGLE_HOSTS.test(host) && url.pathname.startsWith('/spreadsheets/d/')) {
    const gid = /^\d+$/.test(wanted) ? wanted : wanted ? undefined : url.searchParams.get('gid') ?? hashGid ?? undefined;
    const published = /^\/spreadsheets\/d\/e\/([\w-]+)/.exec(url.pathname);
    if (published) {
      if (wanted && !gid) throw new SheetError('A published sheet’s tab can only be chosen by its gid (the number after gid= in the link), not by name.');
      const base = `https://docs.google.com/spreadsheets/d/e/${published[1]}/pub?output=csv`;
      return { source: 'google-published', requests: [gid ? `${base}&gid=${gid}&single=true` : base] };
    }
    const id = /^\/spreadsheets\/d\/([\w-]+)/.exec(url.pathname)?.[1];
    if (!id) throw new SheetError('This Google Sheets link has no spreadsheet id.');
    const sheet = `https://docs.google.com/spreadsheets/d/${id}`;
    // The export gives exactly what the cells show. Google's chart feed (gviz) can also read a tab by name, and is the
    // fallback when the export can't be reached; it guesses a type per column and may blank cells that don't fit it.
    if (wanted && !gid) return { source: 'google', requests: [`${sheet}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent(wanted)}`] };
    return { source: 'google', requests: [`${sheet}/export?format=csv${gid ? `&gid=${gid}` : ''}`, `${sheet}/gviz/tq?tqx=out:csv&headers=1${gid ? `&gid=${gid}` : ''}`] };
  }
  if (host === '1drv.ms' || host.endsWith('onedrive.live.com') || host === 'onedrive.com') {
    return { source: 'excel', requests: [`https://api.onedrive.com/v1.0/shares/${shareToken(url.href)}/root/content`] };
  }
  if (host.endsWith('.sharepoint.com')) {
    const download = new URL(url.href);
    download.searchParams.set('download', '1');
    return { source: 'excel', requests: [download.href] };
  }
  if (host === 'www.dropbox.com' || host === 'dropbox.com' || host === 'dl.dropboxusercontent.com') {
    // Dropbox serves the file itself, to other sites too, from dl.dropboxusercontent.com.
    const file = new URL(url.href);
    file.hostname = 'dl.dropboxusercontent.com';
    file.searchParams.delete('dl');
    return { source: 'dropbox', requests: [file.href] };
  }
  if (host === 'github.com') {
    const blob = /^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/.exec(url.pathname);
    if (blob) return { source: 'github', requests: [`https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}`] };
  }
  if (host === 'gist.github.com') {
    const gist = /^\/([^/]+)\/([\da-f]+)/i.exec(url.pathname);
    if (gist) return { source: 'github', requests: [`https://gist.githubusercontent.com/${gist[1]}/${gist[2]}/raw`] };
  }
  if (host === 'raw.githubusercontent.com' || host === 'gist.githubusercontent.com') return { source: 'github', requests: [url.href] };
  if (host === 'airtable.com' || host.endsWith('.airtable.com')) {
    return { source: 'airtable', requests: [], unsupported: 'Airtable doesn’t let other sites read a shared view without an API key. In Airtable, use the view’s ⋯ menu → Download CSV and import the file, or sync the table to Google Sheets and link that.' };
  }
  return { source: 'csv', requests: [url.href] };
}

/** The source a link is read from, for labels; undefined when it isn't a web address. */
export function linkSource(link: string): SheetSource | undefined {
  try { return resolveSheetLink(link).source; } catch { return undefined; }
}

const unreachable: Record<SheetSource, string> = {
  google: 'Couldn’t reach Google Sheets. Check that you’re online, and that the sheet is shared with “Anyone with the link” (or published to the web).',
  'google-published': 'Couldn’t reach the published sheet. Check that you’re online and that it is still published to the web.',
  excel: 'OneDrive and SharePoint didn’t let Tablecraft read this file: most Microsoft links open only on their own site. Download it (as CSV or Excel) and use Import, or move the data to Google Sheets and link that.',
  dropbox: 'Couldn’t read the Dropbox file. Check that you’re online and that the link is shared publicly.',
  github: 'Couldn’t read the file on GitHub. Check that you’re online and that the repository is public.',
  airtable: '',
  csv: 'Couldn’t read this link. Check that you’re online and that the file is public. Its site may also keep other web pages from reading it (CORS): then download the file and use Import.',
};

function httpError(source: SheetSource, status: number, tab: boolean): SheetError {
  const google = source === 'google' || source === 'google-published';
  if (status === 401 || status === 403) return new SheetError(google ? 'The sheet is private. Share it with “Anyone with the link” (as Viewer), or publish it to the web, then refresh.' : 'This file is private. Share it publicly, then refresh.');
  if (status === 404) return new SheetError(google ? 'Google can’t find this sheet, or it isn’t shared with “Anyone with the link”.' : 'Nothing was found at this link (404).');
  if (status === 400 && google && tab) return new SheetError('Google couldn’t export this tab: check that a tab with that gid or name still exists.');
  return new SheetError(`The sheet’s site answered with an error (${status}). Try again later.`);
}

const MAX_BYTES = 10 * 1024 * 1024;
const looksLikeHtml = (text: string, type: string) => type.includes('text/html') || /^\s*<(!doctype html|html|head|body)\b/i.test(text.slice(0, 500));

/** The cells a response holds: CSV/TSV text, or an Excel workbook's tab. */
function cellsOfResponse(bytes: Uint8Array, type: string, source: SheetSource, tab?: string): Sheet {
  if (isZip(bytes)) {
    try { return readXlsx(bytes, tab).rows; }
    catch (error) { throw new SheetError(error instanceof Error ? error.message : String(error)); }
  }
  const text = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
  if (looksLikeHtml(text, type)) {
    throw new SheetError(source === 'google' || source === 'google-published'
      ? 'Google sent a web page (such as a sign-in page) instead of the data. Share the sheet with “Anyone with the link”, or publish it to the web.'
      : 'This link leads to a web page, not to the data. Link to the CSV or Excel file itself (its download link).');
  }
  if (!text.trim()) return [];
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  const broken = parsed.errors.find(item => item.code !== 'UndetectableDelimiter');
  if (broken) throw new SheetError(`The sheet’s CSV is broken: ${broken.message}${broken.row === undefined ? '' : ` (row ${broken.row + 1})`}.`);
  return parsed.data.map(row => row.map(cell => String(cell ?? '')));
}

/**
 * Cleans what a spreadsheet exports: column names lose surrounding spaces, and blank rows and unnamed empty columns
 * (Google's chart feed and Excel pad with them) are dropped.
 */
export function tidySheet(cells: Sheet): Sheet {
  const sheet = rectangular(cells).filter(row => row.some(cell => cell.trim()));
  if (!sheet.length) return [];
  const columns = sheet[0].map((_, c) => c).filter(c => sheet.some(row => row[c].trim()));
  return sheet.map((row, r) => columns.map(c => r === 0 ? row[c].trim() : row[c]));
}

const RULE_OPS: Record<SheetRowRule['op'], string> = { equals: 'is', notEquals: 'isn’t', contains: 'contains', empty: 'is empty', notEmpty: 'isn’t empty' };
export const RULE_OP_NAMES = RULE_OPS;
export const ruleNeedsValue = (op: SheetRowRule['op']) => op !== 'empty' && op !== 'notEmpty';
/** “Skip rows where include is no”. */
export const describeRule = (rule: SheetRowRule) =>
  `${rule.action === 'keep' ? 'Keep only rows' : 'Skip rows'} where ${rule.field} ${RULE_OPS[rule.op]}${ruleNeedsValue(rule.op) ? ` “${rule.value ?? ''}”` : ''}`;

/** Whether a row matches a rule's condition (values trimmed, compared case-insensitively). */
export function matchesRule(row: Record<string, string>, rule: SheetRowRule): boolean {
  const value = (row[rule.field] ?? '').trim().toLowerCase(), wanted = (rule.value ?? '').trim().toLowerCase();
  switch (rule.op) {
    case 'equals': return value === wanted;
    case 'notEquals': return value !== wanted;
    case 'contains': return value.includes(wanted);
    case 'empty': return !value;
    case 'notEmpty': return !!value;
  }
}
/** A row is imported when it passes every rule: it matches each `keep` rule and no `skip` rule. */
export const passesRules = (row: Record<string, string>, rules: SheetRowRule[] = []) =>
  rules.every(rule => matchesRule(row, rule) === (rule.action === 'keep'));

/** What a refresh read: the data to keep (CSV and rows, rules applied), and how many rows the rules left out. */
export type SheetData = { csv: string; rows: Record<string, string>[]; skipped: number; source: SheetSource };

/** Turns a sheet's cells into data, applying the rules; errors name what to fix. */
export function sheetData(cells: Sheet, rules: SheetRowRule[] = [], source: SheetSource = 'csv'): SheetData {
  const sheet = tidySheet(cells);
  if (!sheet.length) return { csv: '', rows: [], skipped: 0, source };
  const header = sheet[0];
  const missing = rules.find(rule => !header.includes(rule.field.trim()));
  if (missing) throw new SheetError(`The sheet has no column “${missing.field}” for the rule “${describeRule(missing)}”. Its columns: ${header.join(', ')}.`);
  const trimmed = rules.map(rule => ({ ...rule, field: rule.field.trim() }));
  const kept = [header, ...sheet.slice(1).filter(row => passesRules(Object.fromEntries(header.map((name, c) => [name, row[c]])), trimmed))];
  const csv = csvFromSheet(kept);
  if (csv.length > 1_000_000) throw new SheetError('The sheet holds more than 1,000,000 characters of data, more than a component keeps. Link a smaller tab, or skip rows with a rule.');
  let rows: Record<string, string>[];
  try { rows = parseCsvData(csv); } catch (error) { throw new SheetError(`The sheet isn’t usable data: ${error instanceof Error ? error.message : String(error)}`); }
  if (rows.length > 10_000) throw new SheetError(`The sheet has ${rows.length} rows; a component keeps at most 10,000. Skip rows with a rule, or link a smaller tab.`);
  return { csv, rows, skipped: sheet.length - kept.length, source };
}

/**
 * Reads a linked sheet. `fetcher` is the browser's fetch (tests pass their own). Each address is tried in turn while
 * the previous one couldn't be reached at all; an answer from the site (an error or a web page) ends the attempt.
 */
export async function readSheet(link: SheetLink, fetcher: typeof fetch = (...args) => fetch(...args), timeout = 20_000): Promise<SheetData> {
  const { source, requests, unsupported } = resolveSheetLink(link.url, link.tab);
  if (unsupported) throw new SheetError(unsupported);
  let failure: SheetError | undefined;
  for (const request of requests) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeout);
    let response: Response;
    try {
      response = await fetcher(request, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'follow', signal: controller.signal });
    } catch {
      clearTimeout(timer);
      failure = new SheetError(controller.signal.aborted ? 'The sheet’s site took too long to answer. Try again later.' : unreachable[source]);
      continue;
    }
    try {
      if (!response.ok) throw httpError(source, response.status, !!link.tab?.trim() || /gid=/.test(request));
      const length = Number(response.headers.get('content-length') ?? 0);
      if (length > MAX_BYTES) throw new SheetError('The sheet is larger than 10 MB, more than a component keeps.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > MAX_BYTES) throw new SheetError('The sheet is larger than 10 MB, more than a component keeps.');
      return sheetData(cellsOfResponse(bytes, response.headers.get('content-type') ?? '', source, link.tab), link.rules, source);
    } finally { clearTimeout(timer); }
  }
  throw failure ?? new SheetError(unreachable[source]);
}

/**
 * The component with its linked sheet's latest rows: `csv`/`rows` replaced, and the link stamped with the time and the
 * rows its rules skipped. Applied as an ordinary `component` command, so undo and live rooms take it like any edit.
 */
export async function refreshedComponent(component: Component, link: SheetLink = component.sheet!, fetcher?: typeof fetch, now = Date.now()): Promise<{ component: Component; data: SheetData }> {
  const data = await readSheet(link, fetcher);
  const { skipped: _skipped, ...rest } = link;
  const next = componentSchema.parse({ ...component, csv: data.csv, rows: data.rows, sheet: { ...rest, refreshedAt: now, ...data.skipped ? { skipped: data.skipped } : {} } });
  return { component: next, data };
}

/** “Just now”, “5 minutes ago”, “yesterday”, or the date. */
export function refreshedAgo(time: number, now = Date.now()): string {
  const minutes = Math.round((now - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  return days < 7 ? `${days} days ago` : new Date(time).toLocaleDateString();
}

/** A CSV, TSV or Excel file's data as CSV text, for Import (an Excel file's `tab`, or its first worksheet). */
export async function fileAsCsv(file: Blob, tab?: string): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isZip(bytes)) return csvFromSheet(tidySheet(readXlsx(bytes, tab).rows));
  return new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
}
