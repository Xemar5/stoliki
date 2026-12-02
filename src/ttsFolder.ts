/**
 * The Tabletop Simulator folder, as a browser can see it. A web page can't open %USERPROFILE% by itself: the player
 * points a folder picker at it once (File System Access API, `showDirectoryPicker`), and the folder's handle is kept
 * in IndexedDB so later visits only need the browser's permission again. Browsers without the API pick the folder
 * through a folder input (or a few .json files) each time instead.
 *
 * TTS keeps saves in `Saves\` (subfolders included, `Saved Objects\` holds single objects, not games) and workshop mods
 * in `Mods\Workshop\`, named in `WorkshopFileInfos.json`; each may have a .png thumbnail beside it. The player may pick
 * the TTS folder itself, `Saves`, `Mods` or `Mods\Workshop`.
 *
 * Which saves were imported, and from which version of the file, is kept per browser (see ImportRecord).
 */
import { z } from 'zod';
import type { TtsReport } from './tts';

/** Where TTS keeps its saves and mods on Windows (macOS and Linux keep them under the home folder's equivalents). */
export const TTS_DEFAULT_PATH = '%USERPROFILE%\\Documents\\My Games\\Tabletop Simulator';

export type TtsFileKind = 'save' | 'workshop';
export interface TtsFile {
  /** Stable across visits and pickers: the kind and the path inside Saves or Mods\Workshop, such as "save:TS_Save_3.json". */
  key: string;
  kind: TtsFileKind;
  /** The path shown to the player, from the TTS folder ("Saves/TS_Save_3.json"). */
  path: string;
  /** The workshop mod's title (from WorkshopFileInfos.json), or the file's name without .json. */
  name: string;
  /** When the file last changed (ms since 1970) and its size. */
  modified: number; size: number;
  read: () => Promise<File>;
  thumbnail?: () => Promise<File>;
}
export interface TtsFolder {
  /** The picked folder's name. */
  name: string;
  /** How it was picked: a remembered handle, or files from an input (which must be picked again next time). */
  source: 'handle' | 'input';
  files: TtsFile[];
  /** A file TTS downloaded into its cache (Mods\PDF, Mods\Images, Mods\Models, Mods\Assetbundles), by its cache name (see ttsCacheName), when the folder has it. */
  cached?: (folder: TtsCacheFolder, name: string) => Promise<File | undefined>;
}
/** TTS's cache folders in Mods. */
export type TtsCacheFolder = 'PDF' | 'Images' | 'Models' | 'Assetbundles';
const CACHE_FOLDERS: readonly string[] = ['PDF', 'Images', 'Models', 'Assetbundles'];
/** Finds a cached file by name, whatever its extension (TTS adds .pdf, .png, .jpg…), case-insensitively. */
const cacheKey = (name: string) => name.replace(/\.[A-Za-z0-9]+$/, '').toLowerCase();

/** Whether this browser can keep a folder between visits. */
export const canPickFolders = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

type DirectoryHandle = FileSystemDirectoryHandle & {
  values(): AsyncIterable<FileSystemDirectoryHandle | FileSystemFileHandle>;
  queryPermission?(options: { mode: 'read' }): Promise<PermissionState>;
  requestPermission?(options: { mode: 'read' }): Promise<PermissionState>;
};
type Entry = { name: string; path: string[]; file?: () => Promise<File>; meta?: { modified: number; size: number } };

// ---- Remembering the folder ----
const DB = 'tablecraft-tts', STORE = 'folders', KEY = 'tts';
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function stored<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
  const db = await database();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}
/** The folder picked on an earlier visit, if this browser kept it. */
export async function rememberedFolder(): Promise<DirectoryHandle | undefined> {
  try { return await stored<DirectoryHandle>('readonly', store => store.get(KEY)); } catch { return undefined; }
}
async function remember(handle: DirectoryHandle) {
  try { await stored('readwrite', store => store.put(handle, KEY)); } catch { /* the folder just isn't remembered */ }
}
export async function forgetFolder() {
  try { await stored('readwrite', store => store.delete(KEY)); } catch { /* nothing to forget */ }
}

/** Whether a remembered folder may be read now ('granted'), needs the player's go-ahead ('prompt') or not at all. */
export async function folderPermission(handle: DirectoryHandle, ask = false): Promise<PermissionState> {
  try {
    const current = await handle.queryPermission?.({ mode: 'read' }) ?? 'granted';
    if (current !== 'prompt' || !ask) return current;
    return await handle.requestPermission?.({ mode: 'read' }) ?? 'granted';
  } catch { return 'denied'; }
}

/** Asks the player for the TTS folder (it must follow a click) and remembers it. Undefined when they cancel. */
export async function pickFolder(): Promise<DirectoryHandle | undefined> {
  const picker = (window as unknown as { showDirectoryPicker: (options: object) => Promise<DirectoryHandle> }).showDirectoryPicker;
  try {
    const handle = await picker({ id: 'tablecraft-tts', mode: 'read', startIn: 'documents' });
    await remember(handle);
    return handle;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return undefined;
    throw error;
  }
}

// ---- Listing saves and mods ----
const MAX_DEPTH = 4;
async function* walk(handle: DirectoryHandle, path: string[] = []): AsyncGenerator<Entry> {
  for await (const entry of handle.values()) {
    if (entry.kind === 'directory') {
      if (path.length < MAX_DEPTH) yield* walk(entry as DirectoryHandle, [...path, entry.name]);
    } else {
      const file = entry as FileSystemFileHandle;
      yield { name: entry.name, path: [...path, entry.name], file: () => file.getFile() };
    }
  }
}
/** Lists the saves and mods in a picked folder. */
export async function scanHandle(handle: DirectoryHandle): Promise<TtsFolder> {
  const entries: Entry[] = [];
  // Only the folders TTS keeps games in, so a picked TTS folder doesn't walk through Mods\Images and the like.
  const names = new Set<string>();
  for await (const entry of handle.values()) names.add(entry.name);
  const root = names.has('Saves') || names.has('Mods');
  const sub = async (...path: string[]) => {
    let current: DirectoryHandle | undefined = handle;
    for (const part of path) { try { current = await current.getDirectoryHandle(part) as DirectoryHandle; } catch { return; } }
    for await (const entry of walk(current, path)) entries.push(entry);
  };
  if (root) { await sub('Saves'); await sub('Mods', 'Workshop'); }
  else if (handle.name === 'Mods') await sub('Workshop').then(() => entries.forEach(entry => entry.path.unshift('Mods')));
  else for await (const entry of walk(handle, [handle.name])) entries.push(entry);
  // TTS's cache sits in Mods, beside Workshop: listed once, when something is looked up.
  const mods = root ? () => handle.getDirectoryHandle('Mods') as Promise<DirectoryHandle> : handle.name === 'Mods' ? async () => handle : undefined;
  const listings = new Map<string, Promise<Map<string, FileSystemFileHandle>>>();
  const cached = mods && (async (folder: TtsCacheFolder, name: string) => {
    let listing = listings.get(folder);
    if (!listing) {
      listing = (async () => {
        const files = new Map<string, FileSystemFileHandle>();
        try { for await (const entry of (await (await mods()).getDirectoryHandle(folder) as DirectoryHandle).values()) if (entry.kind === 'file') files.set(cacheKey(entry.name), entry as FileSystemFileHandle); }
        catch { /* no cache folder */ }
        return files;
      })();
      listings.set(folder, listing);
    }
    return (await listing).get(name.toLowerCase())?.getFile();
  });
  return { name: handle.name, source: 'handle', files: await describe(entries), ...(cached ? { cached } : {}) };
}
/** Lists the saves and mods among files from a folder input (with their relative paths) or picked one by one. */
export async function scanFiles(list: FileList | File[]): Promise<TtsFolder> {
  const files = [...list];
  const entries: Entry[] = files.map(file => {
    const path = (file.webkitRelativePath || file.name).split('/').filter(Boolean);
    return { name: file.name, path, file: async () => file, meta: { modified: file.lastModified, size: file.size } };
  });
  const top = files[0]?.webkitRelativePath.split('/')[0];
  // A picked TTS folder lists everything in it: keep what lies in Saves and Mods/Workshop.
  const kept = top && entries.some(entry => entry.path[1] === 'Saves' || entry.path[1] === 'Mods')
    ? entries.filter(entry => entry.path[1] === 'Saves' || (entry.path[1] === 'Mods' && entry.path[2] === 'Workshop')).map(entry => ({ ...entry, path: entry.path.slice(1) }))
    : entries;
  // Files in TTS's cache folders (Mods/PDF, Mods/Images, Mods/Models, Mods/Assetbundles), or picked beside the saves.
  const cache = new Map(files.flatMap(file => {
    const path = (file.webkitRelativePath || file.name).split('/');
    const folder = path.length > 1 ? path.at(-2)! : /\.pdf$/i.test(file.name) ? 'PDF' : /\.obj$/i.test(file.name) ? 'Models' : /\.unity3d$/i.test(file.name) ? 'Assetbundles' : 'Images';
    return CACHE_FOLDERS.includes(folder) ? [[`${folder}/${cacheKey(file.name)}`, file] as const] : [];
  }));
  return { name: top || `${files.length} file${files.length === 1 ? '' : 's'}`, source: 'input', files: await describe(kept),
    cached: async (folder, name) => cache.get(`${folder}/${name.toLowerCase()}`) };
}

const workshopInfoSchema = z.array(z.object({ Directory: z.string(), Name: z.string() }).passthrough());
/** Saves and mods among the files: .json files (not TTS's own indexes or saved objects), with their names and thumbnails. */
async function describe(entries: Entry[]): Promise<TtsFile[]> {
  const kindOf = (entry: Entry): TtsFileKind | undefined => {
    const lower = entry.path.map(part => part.toLowerCase());
    if (lower.includes('saved objects')) return undefined;
    const workshop = lower.includes('workshop') || (lower.length === 1 && /^\d+\.json$/.test(lower[0]));
    return workshop ? 'workshop' : 'save';
  };
  const titles = new Map<string, string>();
  const infos = entries.find(entry => entry.name === 'WorkshopFileInfos.json');
  if (infos?.file) {
    try {
      for (const info of workshopInfoSchema.parse(JSON.parse(await (await infos.file()).text()))) {
        const base = info.Directory.split(/[\\/]/).pop();
        if (base && info.Name.trim()) titles.set(base.toLowerCase(), info.Name.trim());
      }
    } catch { /* names fall back to the file names */ }
  }
  const pictures = new Map(entries.filter(entry => /\.png$/i.test(entry.name)).map(entry => [entry.path.join('/').toLowerCase().replace(/\.png$/, ''), entry]));
  const result: TtsFile[] = [];
  for (const entry of entries) {
    if (!/\.json$/i.test(entry.name) || /^(?:WorkshopFileInfos|SaveFileInfos)\.json$/i.test(entry.name) || !entry.file) continue;
    const kind = kindOf(entry);
    if (!kind) continue;
    const read = entry.file;
    const meta: { modified: number; size: number } = entry.meta ?? await read().then(file => ({ modified: file.lastModified, size: file.size }));
    const inside = entry.path.slice(entry.path.findIndex(part => /^(?:saves|workshop)$/i.test(part)) + 1);
    const relative = (inside.length ? inside : [entry.name]).join('/');
    const picture = pictures.get(entry.path.join('/').toLowerCase().replace(/\.json$/i, ''));
    result.push({
      key: `${kind}:${relative.toLowerCase()}`, kind, path: entry.path.join('/'),
      name: titles.get(entry.name.toLowerCase()) ?? entry.name.replace(/\.json$/i, ''),
      modified: meta.modified, size: meta.size, read, ...(picture?.file ? { thumbnail: picture.file } : {}),
    });
  }
  return result.sort((a, b) => b.modified - a.modified);
}

// ---- What was imported ----
export const importRecordSchema = z.object({
  /** The file it came from (TtsFile.key), its name, and its version then: the file's time and the save's EpochTime. */
  key: z.string(), name: z.string(), modified: z.number(), epochTime: z.number().optional(),
  projectId: z.string(), importedAt: z.number(),
  report: z.custom<TtsReport>(value => !!value && typeof value === 'object'),
});
export type ImportRecord = z.infer<typeof importRecordSchema>;
const RECORDS_KEY = 'tablecraft.tts-imports.v1';
export function loadImportRecords(): ImportRecord[] {
  try { return z.array(importRecordSchema).parse(JSON.parse(localStorage.getItem(RECORDS_KEY) ?? '[]')); } catch { return []; }
}
export function saveImportRecords(records: ImportRecord[]) {
  try { localStorage.setItem(RECORDS_KEY, JSON.stringify(records)); } catch { /* the list just won't show it as imported */ }
}
/** Whether a file was imported (into a project that still exists), and whether it changed since. */
export function importState(file: Pick<TtsFile, 'key' | 'modified'>, records: ImportRecord[], projectIds: ReadonlySet<string>, epochTime?: number):
  { record: ImportRecord; outdated: boolean } | undefined {
  const record = [...records].reverse().find(item => item.key === file.key && projectIds.has(item.projectId));
  if (!record) return undefined;
  const outdated = file.modified > record.modified + 1000 || (epochTime !== undefined && record.epochTime !== undefined && epochTime > record.epochTime);
  return { record, outdated };
}
