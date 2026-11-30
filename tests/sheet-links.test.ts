import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { componentSchema, type SheetLink } from '../src/domain';
import { describeRule, fileAsCsv, passesRules, readSheet, refreshedAgo, refreshedComponent, resolveSheetLink, sheetData, tidySheet } from '../src/sheetLinks';
import { spiritCards } from '../src/wildwood';
import { readXlsx } from '../src/xlsx';

const ID = '1AbC-def_123';
const GOOGLE = `https://docs.google.com/spreadsheets/d/${ID}`;

/** A fetch that answers from a table of addresses; others fail as an unreachable site (or CORS) does. */
function fakeFetch(answers: Record<string, () => Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const answer = answers[url];
    if (!answer) throw new TypeError('Failed to fetch');
    return answer();
  }) as typeof fetch;
  return { fetcher, calls };
}
const csvResponse = (text: string, type = 'text/csv; charset=utf-8') => () => new Response(text, { status: 200, headers: { 'content-type': type } });

/** A small Excel workbook: two tabs, shared and inline strings, a boolean and a number with binary noise. */
function workbook() {
  const files = {
    'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Cards" sheetId="1" r:id="rId1"/><sheet name="Draft &amp; ideas" sheetId="2" r:id="rId2"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="worksheet" Target="/xl/worksheets/sheet2.xml"/></Relationships>'),
    'xl/sharedStrings.xml': strToU8('<sst><si><t>name</t></si><si><t>cost</t></si><si><r><t>Fern </t></r><r><t xml:space="preserve">&amp; moss</t></r><rPh><t>x</t></rPh></si><si><t>Line_x000A_two</t></si></sst>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>ok</t></is></c></row>'
      + '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>0.30000000000000004</v></c><c r="C2" t="b"><v>1</v></c></row>'
      + '<row r="4"><c r="A4" t="s"><v>3</v></c><c r="C4" t="str"><v>formula</v></c></row></sheetData></worksheet>'),
    'xl/worksheets/sheet2.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>idea</t></is></c></row><row r="2"><c r="A2"><v>7</v></c></row></sheetData></worksheet>'),
  };
  return zipSync(files);
}

describe('linked sheet addresses', () => {
  it('read Google Sheets as CSV, by the tab in the link, a chosen gid or a tab name', () => {
    expect(resolveSheetLink(`${GOOGLE}/edit#gid=42`)).toEqual({ source: 'google', requests: [`${GOOGLE}/export?format=csv&gid=42`, `${GOOGLE}/gviz/tq?tqx=out:csv&headers=1&gid=42`] });
    expect(resolveSheetLink(`${GOOGLE}/edit?usp=sharing`).requests[0]).toBe(`${GOOGLE}/export?format=csv`);
    expect(resolveSheetLink(`${GOOGLE}/edit?gid=7#gid=7`, '99').requests[0]).toBe(`${GOOGLE}/export?format=csv&gid=99`);
    expect(resolveSheetLink(`${GOOGLE}/edit#gid=7`, 'Deck & more').requests).toEqual([`${GOOGLE}/gviz/tq?tqx=out:csv&headers=1&sheet=Deck%20%26%20more`]);
    expect(resolveSheetLink(`${GOOGLE}/export?format=csv&gid=3`).requests[0]).toBe(`${GOOGLE}/export?format=csv&gid=3`);
  });
  it('read published Google Sheets, whose tab is picked by gid only', () => {
    const published = 'https://docs.google.com/spreadsheets/d/e/2PACX-abc/pubhtml?gid=5&single=true';
    expect(resolveSheetLink(published)).toEqual({ source: 'google-published', requests: ['https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?output=csv&gid=5&single=true'] });
    expect(resolveSheetLink('https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?output=csv').requests).toEqual(['https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?output=csv']);
    expect(() => resolveSheetLink(published, 'Cards')).toThrow(/gid/);
  });
  it('read Excel online, Dropbox, GitHub and plain CSV links, and explain Airtable', () => {
    const onedrive = resolveSheetLink('https://1drv.ms/x/s!AbC?e=xyz');
    expect(onedrive.source).toBe('excel');
    expect(onedrive.requests[0]).toMatch(/^https:\/\/api\.onedrive\.com\/v1\.0\/shares\/u![\w-]+\/root\/content$/);
    expect(resolveSheetLink('https://contoso.sharepoint.com/:x:/g/abc?e=1').requests[0]).toBe('https://contoso.sharepoint.com/:x:/g/abc?e=1&download=1');
    expect(resolveSheetLink('https://www.dropbox.com/scl/fi/abc/cards.csv?rlkey=k&dl=0').requests[0]).toBe('https://dl.dropboxusercontent.com/scl/fi/abc/cards.csv?rlkey=k');
    expect(resolveSheetLink('https://github.com/me/game/blob/main/data/cards.csv').requests[0]).toBe('https://raw.githubusercontent.com/me/game/main/data/cards.csv');
    expect(resolveSheetLink('https://gist.github.com/me/abc123').requests[0]).toBe('https://gist.githubusercontent.com/me/abc123/raw');
    expect(resolveSheetLink('https://example.com/cards.csv')).toEqual({ source: 'csv', requests: ['https://example.com/cards.csv'] });
    expect(resolveSheetLink('https://airtable.com/shrAbc').unsupported).toMatch(/Download CSV/);
    expect(() => resolveSheetLink('not a link')).toThrow(/web address/);
    expect(() => resolveSheetLink('ftp://example.com/a.csv')).toThrow(/https/);
  });
});

describe('row rules', () => {
  const rows = [{ name: 'Fern', deck: 'yes' }, { name: 'Idea', deck: ' NO ' }, { name: 'Moon', deck: '' }];
  it('keep or skip rows by a column’s value, trimmed and ignoring case; a row must pass every rule', () => {
    const skipNo = [{ action: 'skip' as const, field: 'deck', op: 'equals' as const, value: 'no' }];
    expect(rows.filter(row => passesRules(row, skipNo)).map(row => row.name)).toEqual(['Fern', 'Moon']);
    const keepFilled = [{ action: 'keep' as const, field: 'deck', op: 'notEmpty' as const }];
    expect(rows.filter(row => passesRules(row, keepFilled)).map(row => row.name)).toEqual(['Fern', 'Idea']);
    expect(rows.filter(row => passesRules(row, [...skipNo, ...keepFilled])).map(row => row.name)).toEqual(['Fern']);
    expect(rows.filter(row => passesRules(row, [{ action: 'keep', field: 'name', op: 'contains', value: 'O' }])).map(row => row.name)).toEqual(['Moon']);
    expect(describeRule(skipNo[0])).toBe('Skip rows where deck is “no”');
    expect(describeRule(keepFilled[0])).toBe('Keep only rows where deck isn’t empty');
  });
  it('turn a sheet into data: tidied, filtered, and checked like any CSV', () => {
    const cells = [[' name ', 'deck', '', ''], ['Fern', 'yes', '', ''], ['', '', '', ''], ['Idea', 'no', '', ''], ['Moon', 'yes', '', '']];
    expect(tidySheet(cells)).toEqual([['name', 'deck'], ['Fern', 'yes'], ['Idea', 'no'], ['Moon', 'yes']]);
    const data = sheetData(cells, [{ action: 'skip', field: 'deck', op: 'equals', value: 'no' }]);
    expect(data).toMatchObject({ csv: 'name,deck\nFern,yes\nMoon,yes', skipped: 1, rows: [{ name: 'Fern', deck: 'yes' }, { name: 'Moon', deck: 'yes' }] });
    expect(() => sheetData(cells, [{ action: 'skip', field: 'missing', op: 'empty' }])).toThrow(/no column “missing”.*Its columns: name, deck/);
    expect(() => sheetData([['a', 'a'], ['1', '2']])).toThrow(/unique/);
    expect(sheetData([])).toEqual({ csv: '', rows: [], skipped: 0, source: 'csv' });
  });
});

describe('reading a linked sheet', () => {
  const link: SheetLink = { url: `${GOOGLE}/edit#gid=0` };
  it('reads it with a plain GET that sends no cookies, referrer or project data', async () => {
    const { fetcher, calls } = fakeFetch({ [`${GOOGLE}/export?format=csv&gid=0`]: csvResponse('\ufeffname,cost\r\nFern,1\r\nMoon,2\r\n') });
    const data = await readSheet(link, fetcher);
    expect(data).toMatchObject({ csv: 'name,cost\nFern,1\nMoon,2', rows: [{ name: 'Fern', cost: '1' }, { name: 'Moon', cost: '2' }], skipped: 0, source: 'google' });
    expect(calls).toHaveLength(1);
    expect(calls[0].init).toMatchObject({ method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    expect(calls[0].init?.body).toBeUndefined();
  });
  it('falls back to Google’s chart feed when the export can’t be reached', async () => {
    const { fetcher, calls } = fakeFetch({ [`${GOOGLE}/gviz/tq?tqx=out:csv&headers=1&gid=0`]: csvResponse('"name","cost","",""\n"Fern","1","",""\n') });
    expect((await readSheet(link, fetcher)).rows).toEqual([{ name: 'Fern', cost: '1' }]);
    expect(calls.map(call => call.url)).toEqual([`${GOOGLE}/export?format=csv&gid=0`, `${GOOGLE}/gviz/tq?tqx=out:csv&headers=1&gid=0`]);
  });
  it('says what to fix when a sheet is private, missing, a web page or unreachable', async () => {
    const answer = (status: number, body = '<!doctype html><html></html>', type = 'text/html') => fakeFetch({ [`${GOOGLE}/export?format=csv&gid=0`]: () => new Response(body, { status, headers: { 'content-type': type } }) }).fetcher;
    await expect(readSheet(link, answer(403))).rejects.toThrow(/private.*Anyone with the link/);
    await expect(readSheet(link, answer(404))).rejects.toThrow(/can’t find this sheet/);
    await expect(readSheet(link, answer(400))).rejects.toThrow(/couldn’t export this tab/);
    await expect(readSheet(link, answer(200))).rejects.toThrow(/web page.*instead of the data/);
    await expect(readSheet(link, fakeFetch({}).fetcher)).rejects.toThrow(/Couldn’t reach Google Sheets/);
    await expect(readSheet({ url: 'https://1drv.ms/x/s!abc' }, fakeFetch({}).fetcher)).rejects.toThrow(/OneDrive and SharePoint/);
    const page = fakeFetch({ 'https://example.com/page': csvResponse('<html><body>Hi</body></html>', 'text/plain') }).fetcher;
    await expect(readSheet({ url: 'https://example.com/page' }, page)).rejects.toThrow(/leads to a web page/);
    await expect(readSheet({ url: 'https://airtable.com/shrAbc' }, fakeFetch({}).fetcher)).rejects.toThrow(/Airtable/);
  });
  it('reads Excel files, picking the tab by name', async () => {
    const bytes = workbook();
    const xlsx = () => new Response(bytes, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
    const { fetcher } = fakeFetch({ 'https://example.com/cards.xlsx': xlsx });
    expect((await readSheet({ url: 'https://example.com/cards.xlsx' }, fetcher)).rows).toEqual([{ name: 'Fern & moss', cost: '0.3', ok: 'TRUE' }, { name: 'Line\ntwo', cost: '', ok: 'formula' }]);
    expect((await readSheet({ url: 'https://example.com/cards.xlsx', tab: 'draft & IDEAS' }, fetcher)).rows).toEqual([{ idea: '7' }]);
    await expect(readSheet({ url: 'https://example.com/cards.xlsx', tab: 'Nope' }, fetcher)).rejects.toThrow(/no tab named “Nope”.*Cards, Draft & ideas/);
  });
  it('refreshes a component: replaces its rows, and stamps the link with the time and the rows skipped', async () => {
    const card = spiritCards();
    const { fetcher } = fakeFetch({ [`${GOOGLE}/export?format=csv&gid=0`]: csvResponse('name,deck\nFern,yes\nIdea,no\n') });
    const { component } = await refreshedComponent(card, { ...link, rules: [{ action: 'skip', field: 'deck', op: 'equals', value: 'no' }], skipped: 4 }, fetcher, 1234);
    expect(component.rows).toEqual([{ name: 'Fern', deck: 'yes' }]);
    expect(component.csv).toBe('name,deck\nFern,yes');
    expect(component.sheet).toEqual({ ...link, rules: [{ action: 'skip', field: 'deck', op: 'equals', value: 'no' }], refreshedAt: 1234, skipped: 1 });
    const again = await refreshedComponent(card, { ...link, skipped: 4 }, fakeFetch({ [`${GOOGLE}/export?format=csv&gid=0`]: csvResponse('name\nA') }).fetcher, 5);
    expect(again.component.sheet).toEqual({ ...link, refreshedAt: 5 });
  });
});

describe('sheet links in projects', () => {
  it('are part of the component schema, and checked there', () => {
    const sheet: SheetLink = { url: 'https://example.com/cards.csv', tab: 'Deck', rules: [{ action: 'skip', field: 'type', op: 'equals', value: 'DRAFT' }], refreshedAt: 5, skipped: 1 };
    const card = { ...spiritCards(), sheet };
    expect(componentSchema.parse(card).sheet).toEqual(sheet);
    expect(() => componentSchema.parse({ ...card, sheet: { url: 'javascript:alert(1)' } })).toThrow();
    expect(() => componentSchema.parse({ ...card, sheet: { url: 'https://a.test/x.csv', rules: [{ action: 'skip', field: '', op: 'empty' }] } })).toThrow();
    const { sheet: _sheet, ...unlinked } = card;
    expect(componentSchema.parse(unlinked).sheet).toBeUndefined();
  });
  it('import Excel and CSV files as CSV text', async () => {
    expect(await fileAsCsv(new Blob([workbook()]))).toBe('name,cost,ok\nFern & moss,0.3,TRUE\n"Line\ntwo",,formula');
    expect(await fileAsCsv(new Blob(['\ufeffa,b\n1,2']))).toBe('a,b\n1,2');
    expect(readXlsx(workbook()).tabs).toEqual(['Cards', 'Draft & ideas']);
  });
  it('say how long ago they were refreshed', () => {
    const now = 10 * 24 * 3600_000;
    expect(refreshedAgo(now - 20_000, now)).toBe('just now');
    expect(refreshedAgo(now - 5 * 60_000, now)).toBe('5 minutes ago');
    expect(refreshedAgo(now - 3 * 3600_000, now)).toBe('3 hours ago');
    expect(refreshedAgo(now - 30 * 3600_000, now)).toBe('yesterday');
    expect(refreshedAgo(now - 3 * 24 * 3600_000, now)).toBe('3 days ago');
  });
});
