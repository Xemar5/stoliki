import { strFromU8, unzipSync } from 'fflate';

/**
 * Reads cell text from an Excel workbook (.xlsx), for linked sheets and imports: shared and inline strings, numbers,
 * booleans and formula results as Excel last saved them. Dates come out as Excel's day numbers, since their look lives
 * in number formats this doesn't read.
 */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text: string) => text
  .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity: string) => entity[0] === '#'
    ? String.fromCodePoint(entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10))
    : ENTITIES[entity.toLowerCase()])
  // Office escapes characters XML can't hold as _xHHHH_.
  .replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
const attributes = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)].map(([, name, value]) => [name, decode(value)]));
/** The text of a string item: its runs' text, without phonetic guides. */
const textOf = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)].map(match => decode(match[1] ?? '')).join('');
const columnIndex = (reference: string) => [...reference.replace(/\d+$/, '').toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
/** Numbers as Excel shows them by default: without binary noise such as 0.30000000000000004. */
const numberText = (value: string) => { const number = Number(value); return Number.isFinite(number) ? String(Number(number.toPrecision(15))) : value; };

export const isZip = (bytes: Uint8Array) => bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;

/**
 * One worksheet's cells: the one named `tab` (compared case-insensitively), or the first. `tabs` lists the workbook's
 * worksheets, so a missing tab can be named in the error.
 */
export function readXlsx(bytes: Uint8Array, tab?: string): { rows: string[][]; tabs: string[]; tab: string } {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes, { filter: file => file.name.startsWith('xl/') && /\.(xml|rels)$/.test(file.name) }); }
  catch { throw new Error('This isn’t a readable Excel workbook (.xlsx).'); }
  const text = (name: string) => files[name] ? strFromU8(files[name]) : undefined;
  const workbook = text('xl/workbook.xml');
  if (!workbook) throw new Error('This isn’t an Excel workbook (.xlsx): it has no xl/workbook.xml.');
  const targets = new Map([...(text('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => {
    const { Id, Target } = attributes(tag);
    return [Id, Target?.startsWith('/') ? Target.slice(1) : `xl/${Target}`];
  }));
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map(([tag]) => {
    const values = attributes(tag);
    return { name: values.name ?? '', path: targets.get(values['r:id'] ?? Object.entries(values).find(([key]) => key.endsWith(':id'))?.[1] ?? '') };
  }).filter(sheet => sheet.path);
  if (!sheets.length) throw new Error('This Excel workbook has no worksheets.');
  const wanted = tab?.trim().toLowerCase();
  const sheet = wanted ? sheets.find(item => item.name.trim().toLowerCase() === wanted) : sheets[0];
  if (!sheet) throw new Error(`The workbook has no tab named “${tab!.trim()}”. Its tabs: ${sheets.map(item => item.name).join(', ')}.`);
  const shared = [...(text('xl/sharedStrings.xml') ?? '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)].map(match => textOf(match[1] ?? ''));
  const xml = text(sheet.path!);
  if (xml === undefined) throw new Error(`The workbook’s tab “${sheet.name}” is missing.`);
  const rows: string[][] = [];
  let nextRow = 0;
  for (const [, rowTag, body = ''] of xml.matchAll(/(<row\b[^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attributes(rowTag).r);
    const index = Number.isInteger(r) && r > 0 ? r - 1 : nextRow;
    nextRow = index + 1;
    if (index >= 100_000) throw new Error('This worksheet has too many rows.');
    const cells: string[] = [];
    let nextColumn = 0;
    for (const [, cellTag, content = ''] of body.matchAll(/(<c\b[^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const { r: reference, t: type } = attributes(cellTag);
      const column = reference ? columnIndex(reference) : nextColumn;
      nextColumn = column + 1;
      if (column >= 1000) continue;
      const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(content)?.[1];
      const cell = type === 's' ? shared[Number(value)] ?? ''
        : type === 'inlineStr' ? textOf(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(content)?.[1] ?? '')
        : type === 'b' ? value === '1' ? 'TRUE' : 'FALSE'
        : type === 'str' || type === 'e' || type === 'd' ? decode(value ?? '')
        : value === undefined ? '' : numberText(decode(value));
      cells[column] = cell;
    }
    rows[index] = Array.from(cells, cell => cell ?? '');
  }
  const width = rows.reduce((most, row) => Math.max(most, row?.length ?? 0), 0);
  return { rows: Array.from(rows, row => Array.from({ length: width }, (_, c) => row?.[c] ?? '')), tabs: sheets.map(item => item.name), tab: sheet.name };
}
