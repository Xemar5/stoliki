import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Download, FileJson, FolderOpen, Info, Layers, Play, RefreshCw, Search, X } from 'lucide-react';
import { assetUrl, uid, validateProject, type Project } from './domain';
import type { BundleModel, PictureCache } from './unityImport';
import { download } from './storage';
import { pastebinRaw, pastebinRoute } from './pastebin';
import { importTts, parseTtsSave, reportMarkdown, summarizeTts, ttsCacheNames, ttsImageUrls, ttsModelUrls, ttsPdfUrls, type TtsJson, type TtsModelView, type TtsReport, type TtsSummary } from './tts';
import {
  canPickFolders, folderPermission, forgetFolder, importState, loadImportRecords, pickFolder, rememberedFolder, saveImportRecords, scanFiles, scanHandle,
  TTS_DEFAULT_PATH, type ImportRecord, type TtsCacheFolder, type TtsFile, type TtsFolder,
} from './ttsFolder';
import { Modal } from './ui';
import './tts.css';

type Handle = NonNullable<Awaited<ReturnType<typeof rememberedFolder>>>;
type Summary = TtsSummary | { error: string };
/** Summaries read this visit, by file version, so reopening the window doesn't read every save again. */
const summaries = new Map<string, Summary>();
const versionOf = (file: TtsFile) => `${file.key}|${file.modified}|${file.size}`;

/** Called as each file an import reads is done (`weight`: how much of the reading it was). */
type Tick = (weight?: number) => void;
const MAX_IMAGES = 80, MAX_MESHES = 200, MAX_BUNDLES = 200;
/** A bundle takes about as long to read as this many pictures or meshes. */
const BUNDLE_WEIGHT = 10;
/** Lets the page draw (the progress bar) before more work that keeps the browser busy. */
const nextFrame = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** Loads images (with a time limit) to learn their shapes, so tiles, tokens and boards keep their proportions. */
function measureImages(urls: string[], tick: Tick = () => {}, timeout = 15000): Promise<Map<string, { width: number; height: number }>> {
  const sizes = new Map<string, { width: number; height: number }>();
  return Promise.all(urls.slice(0, MAX_IMAGES).map(url => new Promise<void>(resolve => {
    const image = new Image();
    const done = () => { clearTimeout(timer); tick(); resolve(); };
    const timer = setTimeout(() => { image.src = ''; tick(); resolve(); }, timeout);
    image.onload = () => { if (image.naturalWidth && image.naturalHeight) sizes.set(url, { width: image.naturalWidth, height: image.naturalHeight }); done(); };
    image.onerror = done;
    image.src = url;
  }))).then(() => sizes);
}

/** The thumbnail TTS keeps beside a save, as the project's cover (pictures over 5 MiB, the asset limit, are left out). */
async function readCover(read: () => Promise<File>) {
  try {
    const file = await read();
    if (file.size > 5 * 1024 * 1024) return undefined;
    const mime = file.type === 'image/jpeg' || file.type === 'image/webp' || file.type === 'image/gif' ? file.type : 'image/png';
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const bitmap = await createImageBitmap(file).catch(() => undefined);
    const size = bitmap ? { width: bitmap.width, height: bitmap.height } : {};
    bitmap?.close();
    return { mime, data: btoa(binary), ...size } as const;
  } catch { return undefined; }
}

/** A file TTS cached for an address (under the address as the save has it, or its current one), if the folder has it. */
async function cachedFile(folder: TtsFolder | undefined, kind: TtsCacheFolder, original: string) {
  for (const name of ttsCacheNames(original)) {
    const file = await folder?.cached?.(kind, name);
    if (file) return file;
  }
  return undefined;
}

/**
 * The save's PDFs: from TTS's cache (Mods\PDF) when the folder has them, then imported with the project; otherwise from
 * the web, which works where the host lets other sites read them. Their page counts size the books.
 */
async function readPdfs(save: TtsJson, folder: TtsFolder | undefined, tick: Tick = () => {}) {
  const found = new Map<string, { pages: number; width: number; height: number; bytes?: Uint8Array }>();
  const urls = ttsPdfUrls(save);
  if (!urls.length) return found;
  const { pdfInfo } = await import('./pdfPages');
  const timeout = <T,>(promise: Promise<T>) => Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), 15000))]);
  await Promise.all(urls.map(async ({ original, url }) => {
    try {
      const file = await cachedFile(folder, 'PDF', original);
      if (file) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        found.set(url, { ...await timeout(pdfInfo({ key: url, bytes })), bytes });
      } else found.set(url, await timeout(pdfInfo(url)));
    } catch { /* the book reads it from the web, if it can */ }
    tick();
  }));
  return found;
}

const MAX_MESH_FILE = 64 * 1024 * 1024;
const withTimeout = <T,>(promise: Promise<T>, ms = 15000) => Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), ms))]);

/**
 * The meshes of the save's custom models: from TTS's cache (Mods\Models) when the folder has them, otherwise from the web,
 * which works where the host lets other sites read them. Pastebin doesn't, so its pastes (any address of one, read as its
 * raw file) come through the Tablecraft `server`'s /route/pastebin. Models without one stay placeholders.
 */
async function readMeshes(save: TtsJson, folder: TtsFolder | undefined, server: { uri: string; database: string } | undefined, tick: Tick = () => {}) {
  const found = new Map<string, string>();
  await Promise.all(ttsModelUrls(save).meshes.slice(0, MAX_MESHES).map(async ({ original, url }) => {
    try {
      const file = await cachedFile(folder, 'Models', original);
      const paste = pastebinRaw(url);
      const from = paste && server?.uri.trim() && server.database.trim() ? pastebinRoute(server.uri, server.database, paste) : paste ?? (/^https:\/\//i.test(url) ? url : undefined);
      const text = file ? file.size <= MAX_MESH_FILE ? await file.text() : undefined
        : from ? await withTimeout(fetch(from).then(response => response.ok ? response.text() : Promise.reject(new Error(String(response.status))))) : undefined;
      if (text && text.length <= MAX_MESH_FILE && /^[ \t]*v[ \t]/m.test(text)) found.set(url, text);
    } catch { /* a placeholder stands in */ }
    tick();
  }));
  return found;
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(String(response.status));
  return new Uint8Array(await response.arrayBuffer());
}
/**
 * The save's asset bundles, read as models (meshes, materials and textures): from TTS's cache (Mods\Assetbundles) when
 * the folder has them, otherwise from the web where the host allows it. Bundles that can't be read stay placeholders.
 */
async function readBundles(save: TtsJson, folder: TtsFolder | undefined, tick: Tick = () => {}) {
  const found = new Map<string, BundleModel>();
  const urls = ttsModelUrls(save).bundles.slice(0, MAX_BUNDLES);
  if (!urls.length) return found;
  const { readBundleModel, MAX_BUNDLE_BYTES } = await import('./unityImport');
  // Textures the bundles share are encoded once, and come out as the same pictures.
  const pictures: PictureCache = new Map();
  // One at a time: a bundle unpacks to several times its size.
  for (const { original, url } of urls) {
    try {
      const file = await cachedFile(folder, 'Assetbundles', original);
      const bytes = file ? file.size <= MAX_BUNDLE_BYTES ? new Uint8Array(await file.arrayBuffer()) : undefined
        : /^https:\/\//i.test(url) ? await withTimeout(fetchBytes(url), 30000) : undefined;
      await nextFrame();
      if (bytes) found.set(url, await readBundleModel(bytes, 1024, pictures));
    } catch { /* a placeholder stands in */ }
    tick(BUNDLE_WEIGHT);
  }
  return found;
}

/**
 * Takes the pictures of imported models their tokens show (see TtsModelView), textures from TTS's cache (Mods\Images)
 * when the folder has them. Pictures that would take the project past its 20 MiB of imported files are drawn smaller,
 * or left out; what couldn't be drawn is added to the report.
 */
async function drawModelViews(project: Project, report: TtsReport, views: TtsModelView[], meshes: ReadonlyMap<string, string>, bundles: ReadonlyMap<string, BundleModel>,
  save: TtsJson, folder: TtsFolder | undefined, drawn: (done: number, total: number) => void = () => {}) {
  if (!views.length) return;
  const note = (topic: string, detail: string, example: string) => {
    let item = report.notes.find(entry => entry.topic === topic && entry.level === 'unsupported');
    if (!item) report.notes.unshift(item = { level: 'unsupported', area: 'objects', topic, detail, count: 0, examples: [] });
    item.count++;
    if (item.examples.length < 8 && !item.examples.includes(example)) item.examples.push(example);
  };
  const urls: string[] = [];
  const textures = new Map<string, string>();
  await Promise.all(ttsModelUrls(save).textures.map(async ({ original, url }) => {
    try {
      const file = await cachedFile(folder, 'Images', original);
      if (file) { const blob = URL.createObjectURL(file); urls.push(blob); textures.set(url, blob); }
    } catch { /* read from the web */ }
  }));
  const base64Bytes = (data: string) => data.length * 3 / 4;
  let used = project.components.reduce((sum, item) => sum + (item.asset ? base64Bytes(item.asset.data) : 0)
    + (item.model?.snapshots ?? []).reduce((total, shot) => total + base64Bytes(shot.data), 0), 0);
  const room = 20 * 1024 * 1024 - 64 * 1024;
  try {
    const { loadModel, snapshotModel } = await import('./modelScene');
    let finished = 0;
    const byModel = new Map<string, TtsModelView[]>();
    for (const view of views) byModel.set(view.componentId, [...byModel.get(view.componentId) ?? [], view]);
    for (const [componentId, list] of byModel) {
      const target = project.components.find(item => item.id === componentId);
      const text = meshes.get(list[0].mesh);
      if (!target?.model || !text) { finished += list.length; drawn(finished, views.length); continue; }
      // Textures: TTS's cached copies of web addresses, and an asset bundle's own (whether or not the project had room
      // to keep them).
      const bundle = bundles.get(list[0].mesh);
      const materials = bundle ? bundle.materials.map(({ texture, ...material }) => ({ ...material, ...(texture ? { texture: `data:${texture.mime};base64,${texture.data}` } : {}) }))
        : target.model.materials;
      const model = await loadModel(text, materials, reference => {
        const imported = project.components.find(item => item.id === reference && item.kind === 'texture');
        return imported ? assetUrl(imported) : textures.get(reference) ?? reference;
      });
      try {
        for (const view of list) {
          drawn(finished++, views.length);
          await nextFrame();
          let picture = snapshotModel(model, view.rotation, view.longSide, 'image/webp');
          if (used + base64Bytes(picture.data) > room) picture = snapshotModel(model, view.rotation, Math.max(64, Math.round(view.longSide / 4)), 'image/webp');
          if (used + base64Bytes(picture.data) > room) { note('Model pictures', 'Pictures of 3D models that would take the project past its 20 MiB of imported files were left out; their tokens show nothing until you take them in the model\'s designer.', `${target.name}: ${view.snapshot}`); continue; }
          used += base64Bytes(picture.data);
          target.model.snapshots.push({ id: uid('snapshot'), name: view.snapshot, ...picture, rotation: view.rotation });
        }
      } finally { model.dispose(); }
    }
  } catch (reason) {
    note('Drawing 3D models', 'The pictures of 3D models couldn\'t be drawn (this browser may not draw 3D); their tokens show nothing until you take them in the model\'s designer.', reason instanceof Error ? reason.message.slice(0, 120) : String(reason).slice(0, 120));
  } finally { urls.forEach(url => URL.revokeObjectURL(url)); }
  validateProject(project);
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
function contentsLine(summary: TtsSummary) {
  const { counts } = summary;
  const parts = [
    counts.cards && plural(counts.cards, 'card'), counts.decks && plural(counts.decks, 'deck'), counts.tiles && plural(counts.tiles, 'tile'),
    counts.tokens && plural(counts.tokens, 'token'), counts.boards && plural(counts.boards, 'board'), counts.dice && plural(counts.dice, 'die').replace('dies', 'dice'),
    counts.bags && plural(counts.bags, 'bag'), counts.models && plural(counts.models, '3D model'), counts.other && `${counts.other} other`,
    summary.scripts && plural(summary.scripts, 'script'), summary.xmlUi && 'XML UI',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Empty table';
}
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Home's Tabletop Simulator window: the saves and workshop mods in the player's TTS folder, whether each was imported
 * (and changed since), and importing one as a new project, with the report of what TTS has that Tablecraft can't keep.
 */
export function TtsImport({ projects, profile, server, onImport, onLoad, onClose }: {
  projects: Project[]; profile: { name: string; color: string };
  /** The Tablecraft server (its address and database), which reads pastebin's pastes for the import. */
  server?: { uri: string; database: string };
  /** Adds the imported project to the workspace; false when it couldn't be added (the reason is shown by the app). */
  onImport: (project: Project) => boolean;
  onLoad: (id: string) => void; onClose: () => void;
}) {
  const [folder, setFolder] = useState<TtsFolder>();
  const [waiting, setWaiting] = useState<Handle>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  // Counts summaries read, so the list shows each as it arrives.
  const [, setRead] = useState(0);
  const [records, setRecords] = useState<ImportRecord[]>(loadImportRecords);
  const [filter, setFilter] = useState<'all' | 'save' | 'workshop'>('all');
  const [query, setQuery] = useState('');
  const [importing, setImporting] = useState<string>();
  /** How far the import is: its current step and the share done (0 to 1). */
  const [progress, setProgress] = useState<{ step: string; fraction: number }>();
  const [result, setResult] = useState<{ project: Project; report: TtsReport }>();
  const [shown, setShown] = useState<{ record: ImportRecord; projectName: string }>();
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const folderInput = useRef<HTMLInputElement>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const supported = canPickFolders();
  const projectIds = useMemo(() => new Set(projects.map(project => project.id)), [projects]);

  const open = async (handle: Handle) => {
    setBusy('Reading the folder…'); setError(undefined);
    try { setFolder(await scanHandle(handle)); setWaiting(undefined); }
    catch (reason) { setError(`The folder couldn't be read: ${reason instanceof Error ? reason.message : String(reason)}`); }
    finally { setBusy(undefined); }
  };
  // A folder picked on an earlier visit opens by itself while the browser still allows it, or after one click.
  useEffect(() => {
    if (!supported) return;
    let live = true;
    void rememberedFolder().then(async handle => {
      if (!live || !handle) return;
      const permission = await folderPermission(handle);
      if (!live) return;
      if (permission === 'granted') void open(handle); else if (permission === 'prompt') setWaiting(handle);
    });
    return () => { live = false; };
  }, [supported]);
  const choose = async () => {
    setError(undefined);
    try { const handle = await pickFolder(); if (handle) await open(handle); }
    catch (reason) { setError(`The folder couldn't be opened: ${reason instanceof Error ? reason.message : String(reason)}`); }
  };
  const reconnect = async () => {
    if (!waiting) return;
    if (await folderPermission(waiting, true) === 'granted') await open(waiting);
    else setError('The browser didn\'t allow reading the folder. Choose it again.');
  };
  const fromInput = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy('Reading the files…'); setError(undefined);
    try { setFolder(await scanFiles(files)); } catch (reason) { setError(String(reason)); } finally { setBusy(undefined); }
  };

  // Summaries and thumbnails fill in one file at a time.
  useEffect(() => {
    if (!folder) return;
    let live = true;
    const urls: string[] = [];
    void (async () => {
      const pictures: Record<string, string> = {};
      for (const file of folder.files) if (file.thumbnail) {
        try { const url = URL.createObjectURL(await file.thumbnail()); urls.push(url); pictures[file.key] = url; } catch { /* no picture */ }
      }
      if (live) setThumbnails(pictures);
      for (const file of folder.files) {
        if (!live) return;
        if (summaries.has(versionOf(file))) continue;
        try { summaries.set(versionOf(file), summarizeTts(parseTtsSave(await (await file.read()).text()))); }
        catch (reason) { summaries.set(versionOf(file), { error: reason instanceof Error ? reason.message : String(reason) }); }
        if (live) setRead(count => count + 1);
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    })();
    return () => { live = false; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [folder]);

  const summaryOf = (file: TtsFile) => summaries.get(versionOf(file));
  const visible = (folder?.files ?? []).filter(file => {
    if (filter !== 'all' && file.kind !== filter) return false;
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const summary = summaryOf(file);
    const text = [file.name, file.path, summary && 'name' in summary ? [summary.name, summary.gameMode, summary.gameType, ...summary.tags].join(' ') : ''].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });

  const importFile = async (file: TtsFile) => {
    setImporting(file.key); setError(undefined);
    // The bar: reading the save, then its pictures, PDFs and 3D models (most of the time), building the project, and
    // drawing its 3D models' pictures.
    const show = (step: string, fraction: number) => setProgress({ step, fraction: Math.min(1, Math.max(0, fraction)) });
    try {
      show('Reading the save', 0.01);
      const save = parseTtsSave(await (await file.read()).text());
      const imageUrls = ttsImageUrls(save), models = ttsModelUrls(save);
      const total = Math.min(imageUrls.length, MAX_IMAGES) + ttsPdfUrls(save).length + Math.min(models.meshes.length, MAX_MESHES) + Math.min(models.bundles.length, MAX_BUNDLES) * BUNDLE_WEIGHT;
      let read = 0;
      const tick: Tick = (weight = 1) => { read += weight; show('Loading pictures, PDFs and 3D models', 0.05 + 0.65 * (total ? read / total : 1)); };
      tick(0);
      const [imageSizes, cover, pdfs, meshes, bundles] = await Promise.all([measureImages(imageUrls, tick), file.thumbnail ? readCover(file.thumbnail) : undefined,
        readPdfs(save, folder, tick), readMeshes(save, folder, server, tick), readBundles(save, folder, tick)]);
      show('Building the project', 0.72);
      await nextFrame();
      const summary = summarizeTts(save);
      const { project, report, views } = importTts(save, { name: file.kind === 'workshop' ? file.name : summary.name, imageSizes, profile, cover, pdfs, meshes, bundles });
      // Views name their mesh by address: an OBJ file's, or an asset bundle's (whose meshes were read as OBJ).
      await drawModelViews(project, report, views, new Map([...meshes, ...[...bundles].map(([url, bundle]) => [url, bundle.obj] as const)]), bundles, save, folder,
        (done, count) => show(`Drawing 3D models (${Math.min(done + 1, count)} of ${count})`, 0.75 + 0.23 * (count ? done / count : 1)));
      show('Adding the project', 1);
      await nextFrame();
      if (!onImport(project)) return;
      const record: ImportRecord = { key: file.key, name: file.name, modified: file.modified, ...(summary.epochTime ? { epochTime: summary.epochTime } : {}), projectId: project.id, importedAt: report.importedAt, report };
      const next = [...records, record];
      setRecords(next); saveImportRecords(next);
      setResult({ project, report });
    } catch (reason) {
      setError(`${file.name} couldn't be imported: ${reason instanceof Error ? reason.message : String(reason)}`);
    } finally { setImporting(undefined); setProgress(undefined); }
  };

  if (result || shown) {
    const report = result?.report ?? shown!.record.report;
    const name = result?.project.name ?? shown!.projectName;
    const projectId = result?.project.id ?? shown!.record.projectId;
    return <Modal wide title={result ? `Imported ${name}` : `Import report: ${name}`} subtitle={`From ${report.source}, ${when(report.importedAt)}.`} onClose={onClose}>
      <TtsReportView report={report} />
      <div className="modal-actions">
        <button className="button" onClick={() => { setResult(undefined); setShown(undefined); }}><ArrowLeft size={15} /> Back to the list</button>
        <button className="button" onClick={() => download(`${name} - TTS import report.md`, reportMarkdown(report, name), 'text/markdown')}><Download size={15} /> Download report</button>
        <button className="button primary" onClick={() => { onClose(); onLoad(projectId); }}><Play size={15} /> Load project</button>
      </div>
    </Modal>;
  }

  return <Modal wide title="Import from Tabletop Simulator" subtitle="Saves and workshop mods from your Tabletop Simulator folder become new projects: cards, tokens, boards, the table and its scripts." onClose={onClose}>
    <div className="tts-import">
      <div className="tts-folder">
        <span className="tts-folder-icon"><FolderOpen size={20} /></span>
        <div className="tts-folder-text">
          {folder ? <><strong>{folder.name}</strong><small>{plural(folder.files.length, 'save or mod')}{folder.source === 'input' ? ' · pick the folder again next time' : ' · remembered in this browser'}</small></>
            : waiting ? <><strong>{waiting.name}</strong><small>Chosen before: let this browser read it again.</small></>
            : <><strong>Choose your Tabletop Simulator folder</strong><small>Tablecraft reads saves (Saves) and workshop mods (Mods\Workshop) from it.</small></>}
        </div>
        <div className="tts-folder-actions">
          {waiting && <button className="button primary" onClick={() => void reconnect()}><FolderOpen size={15} /> Open {waiting.name}</button>}
          {supported
            ? <button className={`button${folder || waiting ? '' : ' primary'}`} onClick={() => void choose()}><FolderOpen size={15} /> {folder || waiting ? 'Change folder…' : 'Choose folder…'}</button>
            : <>
              <button className={`button${folder ? '' : ' primary'}`} onClick={() => folderInput.current?.click()}><FolderOpen size={15} /> {folder ? 'Change folder…' : 'Choose folder…'}</button>
              <button className="button" onClick={() => filesInput.current?.click()}><FileJson size={15} /> Choose .json files…</button>
            </>}
          {folder?.source === 'handle' && <button className="icon-button" aria-label="Read the folder again" title="Read the folder again" onClick={() => void rememberedFolder().then(handle => handle && open(handle))}><RefreshCw size={16} /></button>}
          {folder?.source === 'handle' && <button className="icon-button" aria-label="Forget this folder" title="Forget this folder" onClick={() => { void forgetFolder(); setFolder(undefined); }}><X size={16} /></button>}
        </div>
      </div>
      <p className="tts-path"><Info size={13} aria-hidden="true" /> <span>Tabletop Simulator keeps them in <code>{TTS_DEFAULT_PATH}</code> (Documents › My Games › Tabletop Simulator); point the picker there, or at the folder you moved them to. {supported ? 'The browser asks once whether Tablecraft may read it, and only reads it.' : 'This browser can\'t keep a folder between visits, so choose it (or some .json files) each time; Chrome and Edge remember it.'}</span></p>
      <input ref={folderInput} type="file" hidden multiple {...{ webkitdirectory: '' }} onChange={event => { void fromInput(event.target.files); event.target.value = ''; }} />
      <input ref={filesInput} type="file" hidden multiple accept=".json,application/json,.png,.pdf" onChange={event => { void fromInput(event.target.files); event.target.value = ''; }} />
      {error && <p className="tts-error" role="alert"><AlertTriangle size={14} /> {error}</p>}
      {busy && <p className="tts-busy" role="status">{busy}</p>}
      {folder && <>
        <div className="tts-toolbar">
          <label className="home-search"><Search size={15} aria-hidden="true" />
            <input type="search" aria-label="Search saves and mods" placeholder="Search by name, game or tag" value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <span className="library-views" role="radiogroup" aria-label="Show">{([['all', 'All'], ['save', 'Saves'], ['workshop', 'Workshop']] as const).map(([value, label]) =>
            <button key={value} type="button" role="radio" aria-checked={filter === value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{label}</button>)}</span>
        </div>
        {!folder.files.length && <p className="empty-note">No saves or workshop mods here. Choose the Tabletop Simulator folder, its Saves folder or Mods\Workshop.</p>}
        {!!folder.files.length && !visible.length && <p className="empty-note">Nothing matches.</p>}
        <ul className="tts-list" aria-label="Tabletop Simulator saves and mods">
          {visible.map(file => {
            const summary = summaryOf(file);
            const state = importState(file, records, projectIds, summary && 'epochTime' in summary ? summary.epochTime : undefined);
            const project = state && projects.find(item => item.id === state.record.projectId);
            return <li key={file.key} className="tts-row" aria-label={file.name}>
              <div className="tts-thumb">{thumbnails[file.key] ? <img src={thumbnails[file.key]} alt="" /> : <Layers size={22} aria-hidden="true" />}</div>
              <div className="tts-row-text">
                <h3>{file.name}{summary && 'name' in summary && summary.name !== file.name && <small> · {summary.name}</small>}</h3>
                <p className="tts-row-meta">
                  <span className={`tts-kind ${file.kind}`}>{file.kind === 'save' ? 'Save' : 'Workshop'}</span>
                  {state && (state.outdated
                    ? <span className="tts-state outdated" title={`The file changed after it was imported (${when(state.record.importedAt)})`}>Outdated</span>
                    : <span className="tts-state imported" title={`Imported ${when(state.record.importedAt)}`}>Imported</span>)}
                  <span>{summary && 'date' in summary && summary.date ? summary.date : when(file.modified)}</span>
                  {summary && 'gameMode' in summary && summary.gameMode && <span>{summary.gameMode}</span>}
                  {summary && 'players' in summary && summary.players && <span>{summary.players} players</span>}
                </p>
                <p className="tts-row-contents">{!summary ? 'Reading…' : 'error' in summary ? <span className="tts-row-error">{summary.error}</span> : contentsLine(summary)}</p>
                {importing === file.key && progress && <div className="tts-progress">
                  <progress max={100} value={Math.round(progress.fraction * 100)} aria-label={`Importing ${file.name}`} />
                  <span role="status">{progress.step}… {Math.round(progress.fraction * 100)}%</span>
                </div>}
                {state && <p className="tts-row-project">{state.outdated ? 'Changed since it was imported as' : 'Imported as'} <strong>{project?.name}</strong>
                  {' · '}<button type="button" className="link-button" onClick={() => setShown({ record: state.record, projectName: project?.name ?? state.record.name })}>Import report</button></p>}
              </div>
              <div className="tts-row-actions">
                <button className={`button${state && !state.outdated ? '' : ' primary'}`} disabled={!!importing || (!!summary && 'error' in summary)} aria-label={`Import ${file.name}`}
                  onClick={() => void importFile(file)}>{importing === file.key ? 'Importing…' : state ? state.outdated ? 'Import update' : 'Import again' : 'Import'}</button>
              </div>
            </li>;
          })}
        </ul>
      </>}
    </div>
  </Modal>;
}

/** What the import left out or approximated, grouped as the report lists it. */
export function TtsReportView({ report }: { report: TtsReport }) {
  const { imported } = report;
  const sections = [['unsupported', 'Not supported (left out)'], ['approximated', 'Approximated']] as const;
  return <div className="tts-report">
    <p className="tts-report-summary">{plural(imported.components, 'component')} · {plural(imported.pieces, 'piece')} · {plural(imported.seats, 'seat')} · {plural(imported.scripts, 'script')}</p>
    {!report.notes.length && <p className="empty-note">Everything in the save has a counterpart in Tablecraft.</p>}
    {sections.map(([level, title]) => {
      const notes = report.notes.filter(note => note.level === level);
      return notes.length > 0 && <section key={level} className={`tts-report-section ${level}`} aria-label={title}>
        <h3>{title}</h3>
        <ul>{notes.map(note => <li key={`${note.area}|${note.topic}`}>
          <strong>{note.topic}</strong>{note.count > 1 && <span className="tts-count"> ×{note.count}</span>}<p>{note.detail}</p>
          {note.examples.length > 0 && <small>{note.examples.join(' · ')}</small>}
        </li>)}</ul>
      </section>;
    })}
    {imported.scripts > 0 && <p className="tts-report-hint">The TTS scripts are in <strong>Actions → Scripting → Scripts</strong>, unchanged, in front of a compatibility layer that maps the TTS API onto Tablecraft's (see the scripting guide).</p>}
  </div>;
}
