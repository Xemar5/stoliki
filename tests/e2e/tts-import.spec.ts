import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { samplePdf } from '../pdf-fixture';

// A Tabletop Simulator folder as the File System Access API hands it over: Saves (with a thumbnail and a saved object,
// which isn't a game), Mods/Workshop with its index of names, and TTS's PDF cache holding the rulebook the save shows.
// The browser can't open the real folder in tests.
const sample = readFileSync(new URL('../tts/sample-save.json', import.meta.url), 'utf8');
const RULES = 'http://cloud-3.steamusercontent.com/ugc/9/RULES/';
const save = JSON.stringify({ ...JSON.parse(sample), ObjectStates: [...JSON.parse(sample).ObjectStates,
  { GUID: 'f00001', Name: 'Custom_PDF', Nickname: 'Rulebook', Transform: { posX: -10, posY: 1, posZ: -8, rotY: 180, scaleX: 1, scaleZ: 1 }, CustomPDF: { PDFUrl: RULES, PDFPage: 1 } }] });
const mod = JSON.stringify({ ...JSON.parse(sample), SaveName: 'Workshop Treasure', LuaScript: '', XmlUI: '' });
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhAH/1RTV0wAAAABJRU5ErkJggg==';
const PDF = Buffer.from(samplePdf(2)).toString('base64');

async function fakeFolder(page: Page) {
  await page.addInitScript(({ save, mod, png, pdf }) => {
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
    const pdfBytes = Uint8Array.from(atob(pdf), c => c.charCodeAt(0));
    const times: Record<string, number> = { 'TS_Save_1.json': Date.UTC(2024, 9, 27), '123456.json': Date.UTC(2024, 9, 20) };
    const file = (name: string, content: BlobPart, type: string) => ({ kind: 'file', name, getFile: async () => new File([content], name, { type, lastModified: times[name] ?? 0 }) });
    type Fake = { kind: string; name: string };
    const dir = (name: string, entries: Fake[]) => ({ kind: 'directory', name, async *values() { yield* entries; },
      async getDirectoryHandle(child: string) { const found = entries.find(entry => entry.kind === 'directory' && entry.name === child); if (!found) throw new DOMException('Missing', 'NotFoundError'); return found; },
      async queryPermission() { return 'granted'; }, async requestPermission() { return 'granted'; } });
    const root = dir('Tabletop Simulator', [
      dir('Saves', [file('TS_Save_1.json', save, 'application/json'), file('TS_Save_1.png', bytes, 'image/png'), dir('Saved Objects', [file('Chest.json', '{"ObjectStates":[]}', 'application/json')])]),
      dir('Mods', [dir('Workshop', [file('WorkshopFileInfos.json', JSON.stringify([{ Directory: 'C:\\Users\\x\\Documents\\My Games\\Tabletop Simulator\\Mods\\Workshop\\123456.json', Name: 'Pirate Treasure', UpdateTime: 1 }]), 'application/json'),
        file('123456.json', mod, 'application/json')]), dir('Images', []), dir('PDF', [file('httpcloud3steamusercontentcomugc9RULES.PDF', pdfBytes, 'application/pdf')])]),
    ]);
    Object.assign(window, {
      showDirectoryPicker: async () => root,
      // TTS saved the game again.
      touchSave: () => { times['TS_Save_1.json'] = Date.UTC(2025, 0, 1); },
    });
  }, { save, mod, png: PNG, pdf: PDF });
}
// Art addresses in the sample answer with a tiny picture instead of going out to the web.
const quietImages = (page: Page) => page.route(/^https:\/\/(?:example\.com|steamusercontent-a\.akamaihd\.net)\//, route => route.fulfill({ contentType: 'image/png', body: Buffer.from(PNG, 'base64') }));

async function openTtsWindow(page: Page) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Tablecraft home', exact: true }).click();
  await page.getByRole('button', { name: 'More ways to import', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Tabletop Simulator saves and mods…', exact: true }).click();
  return page.getByRole('dialog', { name: 'Import from Tabletop Simulator', exact: true });
}

test('Home lists TTS saves and workshop mods, imports one with a report, and marks it imported, then outdated', async ({ page }) => {
  await fakeFolder(page);
  await quietImages(page);
  const dialog = await openTtsWindow(page);
  await expect(dialog).toContainText('%USERPROFILE%\\Documents\\My Games\\Tabletop Simulator');
  await dialog.getByRole('button', { name: 'Choose folder…', exact: true }).click();
  const list = dialog.getByRole('list', { name: 'Tabletop Simulator saves and mods', exact: true });
  // Newest first; the mod is named from WorkshopFileInfos.json and the saved object isn't listed.
  await expect(list.getByRole('listitem')).toHaveCount(2);
  const saveRow = list.getByRole('listitem', { name: 'TS_Save_1', exact: true });
  const modRow = list.getByRole('listitem', { name: 'Pirate Treasure', exact: true });
  await expect(saveRow).toContainText('Sample Treasure Hunt');
  await expect(saveRow).toContainText('Treasure Hunt');
  await expect(saveRow).toContainText('5 cards · 1 deck · 1 tile · 5 tokens · 1 board · 1 die · 1 bag · 1 3D model · 3 other · 2 scripts · XML UI');
  await expect(saveRow.locator('.tts-thumb img')).toBeVisible();
  await expect(modRow).toContainText('Workshop');
  await dialog.getByRole('radio', { name: 'Workshop', exact: true }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await dialog.getByRole('radio', { name: 'All', exact: true }).click();

  await saveRow.getByRole('button', { name: 'Import TS_Save_1', exact: true }).click();
  const report = page.getByRole('dialog', { name: 'Imported Sample Treasure Hunt', exact: true });
  // The cards, tile, tokens, board, die, bag, placeholders and notecard, the rulebook (a book and its PDF), the Notes book and the cover.
  await expect(report).toContainText('15 components · 17 pieces · 2 seats · 4 scripts');
  const unsupported = report.getByRole('region', { name: 'Not supported (left out)', exact: true });
  await expect(unsupported).toContainText('3D models');
  const approximated = report.getByRole('region', { name: 'Approximated', exact: true });
  await expect(approximated).toContainText('Built-in pieces');
  await expect(approximated).toContainText('Object buttons');
  const download = page.waitForEvent('download');
  await report.getByRole('button', { name: 'Download report', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('Sample Treasure Hunt - TTS import report.md');

  await report.getByRole('button', { name: 'Back to the list', exact: true }).click();
  await expect(saveRow.locator('.tts-state')).toHaveText('Imported');
  await expect(saveRow).toContainText('Imported as Sample Treasure Hunt');
  await expect(saveRow.getByRole('button', { name: 'Import TS_Save_1', exact: true })).toHaveText('Import again');
  await expect(modRow.locator('.tts-state')).toHaveCount(0);

  // The save changes in TTS: its project is outdated.
  await page.evaluate(() => (window as unknown as { touchSave: () => void }).touchSave());
  await dialog.getByRole('button', { name: 'Change folder…', exact: true }).click();
  await expect(saveRow.locator('.tts-state')).toHaveText('Outdated');
  await expect(saveRow.getByRole('button', { name: 'Import TS_Save_1', exact: true })).toHaveText('Import update');
  await saveRow.getByRole('button', { name: 'Import report', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Import report: Sample Treasure Hunt', exact: true })).toContainText('Not supported (left out)');
  await page.getByRole('button', { name: 'Load project', exact: true }).click();

  // The imported table: the deck, the bag and seats from the hand zones, with the save's turn.
  await expect(page.locator('.project-heading h1')).toHaveText('Sample Treasure Hunt');
  const stored = await page.evaluate(() => JSON.parse(tablecraftStorage!.getItem('tablecraft.workspace.v1')!).projects
    .find((project: { name: string }) => project.name === 'Sample Treasure Hunt'));
  expect(stored.players.map((player: { name: string }) => player.name)).toEqual(['White', 'Red']);
  expect(stored.instances.filter((piece: { stack: string }) => piece.stack === 'tts-d00001')).toHaveLength(3);
  expect(stored.scripts.map((script: { name: string }) => script.name)).toEqual(['TTS compatibility', 'TTS Global', 'TTS objects 1', 'TTS events']);
  // The rulebook came from TTS's PDF cache, so it travels with the project; the cover is the project's icon.
  const rulebook = stored.components.find((component: { name: string; kind: string }) => component.name === 'Rulebook' && component.kind === 'book');
  expect(rulebook.rows).toHaveLength(2);
  expect(stored.components.find((component: { id: string }) => component.id === rulebook.front[0].textureId).asset.mime).toBe('application/pdf');
  expect(stored.components.find((component: { id: string }) => component.id === stored.icon).name).toBe('Cover');
  // The notes are a book in the library, not on the table or over it.
  const notes = stored.components.find((component: { name: string }) => component.name === 'Notes');
  expect(notes.kind).toBe('book');
  expect(stored.instances.some((piece: { componentId: string }) => piece.componentId === notes.id)).toBe(false);
  expect(stored.popups).toBeUndefined();
  expect(stored.components.find((component: { kind: string }) => component.kind === 'card').rows[0].face).toBe('https://steamusercontent-a.akamaihd.net/ugc/111/FACES/');
  await expect(page.getByRole('tree', { name: 'Table pieces', exact: true })).toContainText('Deck: Treasure');
});

test('Without the folder API, the TTS window imports .json files picked by hand', async ({ page }) => {
  await page.addInitScript(() => { delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker; });
  await quietImages(page);
  const dialog = await openTtsWindow(page);
  await expect(dialog.getByRole('button', { name: 'Choose .json files…', exact: true })).toBeVisible();
  await expect(dialog).toContainText('This browser can\'t keep a folder between visits');
  await dialog.locator('input[type=file][accept]').setInputFiles([
    { name: 'TS_Save_7.json', mimeType: 'application/json', buffer: Buffer.from(save) },
    { name: 'TS_Save_7.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') },
  ]);
  const row = dialog.getByRole('listitem', { name: 'TS_Save_7', exact: true });
  await expect(row).toContainText('Save');
  await expect(row.locator('.tts-thumb img')).toBeVisible();
  await row.getByRole('button', { name: 'Import TS_Save_7', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Imported Sample Treasure Hunt', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Load project Sample Treasure Hunt', exact: true })).toBeVisible();
});
