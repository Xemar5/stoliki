import { useMemo, useRef, useState } from 'react';
import { Box, CircleCheck, Copy, Download, ExternalLink, FileText, Image as ImageIcon, LayoutGrid, LayoutList, Loader2, TriangleAlert, Type } from 'lucide-react';
import type { Command, Component } from './domain';
import { browserDownload, externalAssets, localizable, makeLocal, withCopy, type ExternalAsset, type ExternalKind } from './externalAssets';
import './externalAssets.css';

const VIEW_KEY = 'tablecraft.externalAssetsView';
const KINDS: { id: ExternalKind; label: string; icon: typeof ImageIcon }[] = [
  { id: 'image', label: 'Pictures', icon: ImageIcon }, { id: 'pdf', label: 'PDFs', icon: FileText },
  { id: 'font', label: 'Fonts', icon: Type }, { id: 'model', label: '3D models', icon: Box },
];
const KIND_NAME: Record<ExternalKind, string> = { image: 'Picture', pdf: 'PDF', font: 'Google font', model: '3D model' };
type Loaded = { width?: number; height?: number; failed?: boolean };

/** Where to see an asset: its address, or a Google font's page. */
const openUrl = (asset: ExternalAsset) => asset.kind === 'font' ? `https://fonts.google.com/specimen/${encodeURIComponent(asset.url).replace(/%20/g, '+')}` : asset.url;
function readView(): 'grid' | 'list' {
  try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
}

/**
 * The External assets window (Actions → External assets, in the component designer): every picture, PDF, Google font
 * and 3D model the project loads from the internet, as a grid or a list, with where each is used. Make local downloads
 * one (or all) into the project as imported assets, so the project works offline (see src/externalAssets.ts).
 */
export function ExternalAssets({ components, dispatch, notify, onOpen, canEdit }: {
  components: Component[]; dispatch: (command: Command) => Promise<boolean>;
  notify: (message: string, error?: boolean) => void;
  /** Opens a component in the designer. */
  onOpen: (id: string) => void; canEdit: boolean;
}) {
  const assets = useMemo(() => externalAssets({ components }), [components]);
  const names = useMemo(() => new Map(components.map(component => [component.id, component.name])), [components]);
  const [view, setViewState] = useState(readView);
  const [kind, setKind] = useState<ExternalKind | 'all'>('all');
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const latest = useRef(components);
  latest.current = components;
  const setView = (next: 'grid' | 'list') => {
    setViewState(next);
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* the view is a convenience */ }
  };
  const shown = kind === 'all' ? assets : assets.filter(asset => asset.kind === kind);
  const ready = assets.filter(localizable);
  const working = busy.size > 0;

  /** Downloads assets one after another into the project; returns how many were saved. */
  const download = async (list: ExternalAsset[]) => {
    setBusy(new Set(list.map(asset => asset.key)));
    let current = latest.current, saved = 0;
    const failed: string[] = [];
    for (const asset of list) {
      try {
        const copy = await makeLocal({ components: current }, asset, browserDownload);
        if (copy.asset && !await dispatch({ type: 'addComponents', components: [copy.asset] })) throw new Error('it could not be added to the project');
        for (const component of copy.components) if (!await dispatch({ type: 'component', component })) throw new Error(`${component.name} could not be saved`);
        current = withCopy(current, copy);
        saved++;
        if (list.length === 1) notify(asset.kind === 'model' ? `${asset.name}’s mesh is in the project now.`
          : `${asset.name} is in the project now (${asset.kind === 'font' ? 'Fonts' : 'Textures'})${asset.kind === 'font' ? ', and text layers naming it use it.' : ', and what showed its address uses it.'}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failed.push(`${asset.name}: ${message}`);
        if (list.length === 1) notify(`${asset.name} wasn’t downloaded. ${message}`, true);
      }
      setBusy(previous => { const next = new Set(previous); next.delete(asset.key); return next; });
    }
    if (list.length > 1) notify(failed.length ? `Downloaded ${saved} of ${list.length}. ${failed.slice(0, 3).join(' · ')}${failed.length > 3 ? ` · and ${failed.length - 3} more` : ''}`
      : `Downloaded all ${saved}: the project works offline now.`, failed.length > 0);
  };
  const copy = (asset: ExternalAsset) => {
    void navigator.clipboard?.writeText(asset.url).then(() => notify('Copied the address.'), () => notify('The address couldn’t be copied.', true));
  };

  const preview = (asset: ExternalAsset, size: 'large' | 'small') => {
    const Icon = KINDS.find(item => item.id === asset.kind)!.icon;
    if (asset.kind === 'image') {
      const state = loaded[asset.key];
      return <span className={`external-preview${state?.failed ? ' failed' : ''}`}>
        {state?.failed ? <TriangleAlert size={size === 'large' ? 22 : 15} /> : <img src={asset.url} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false}
          onLoad={event => { const image = event.currentTarget; setLoaded(previous => ({ ...previous, [asset.key]: { width: image.naturalWidth, height: image.naturalHeight } })); }}
          onError={() => setLoaded(previous => ({ ...previous, [asset.key]: { failed: true } }))} />}
      </span>;
    }
    if (asset.kind === 'font') return <span className="external-preview font" style={{ fontFamily: `"${asset.url}", sans-serif` }}>{size === 'large' ? 'Aa Bb 123' : 'Aa'}</span>;
    return <span className="external-preview icon"><Icon size={size === 'large' ? 30 : 16} /></span>;
  };
  /** What there is to know beyond the name: a picture's size (or that it doesn't load), and where it comes from. */
  const details = (asset: ExternalAsset) => {
    const state = loaded[asset.key];
    return [KIND_NAME[asset.kind], asset.kind === 'image' && (state?.failed ? 'doesn’t load' : state?.width ? `${state.width} × ${state.height} px` : ''), asset.host].filter(Boolean).join(' · ');
  };
  const uses = (asset: ExternalAsset) => {
    const byComponent = new Map<string, string[]>();
    for (const use of asset.uses) {
      const where = use.data && use.column ? `${use.data === use.component ? '' : `${names.get(use.data) ?? 'its owner'}’s `}data: ${use.column}` : use.layerName ?? '';
      const list = byComponent.get(use.component) ?? [];
      if (where && !list.includes(where)) list.push(where);
      byComponent.set(use.component, list);
    }
    return <span className="external-uses">{[...byComponent].map(([id, where], index) => <span key={id}>{index > 0 && ', '}
      <button className="link-button" onClick={() => onOpen(id)} title={`Open ${names.get(id) ?? 'it'} in the designer`}>{names.get(id) ?? 'Removed component'}</button>
      {where.length > 0 && <small> ({where.join(', ')})</small>}</span>)}</span>;
  };
  const actions = (asset: ExternalAsset) => {
    const can = localizable(asset), downloading = busy.has(asset.key);
    return <span className="external-actions">
      <a className="icon-button" href={openUrl(asset)} target="_blank" rel="noreferrer noopener" aria-label={`Open ${asset.name}`} title={asset.kind === 'font' ? 'Open it on Google Fonts' : 'Open the address in a new tab'}><ExternalLink size={14} /></a>
      <button className="icon-button" aria-label={`Copy ${asset.name}’s address`} title="Copy the address" onClick={() => copy(asset)}><Copy size={14} /></button>
      {canEdit && <button className="button compact external-local" disabled={!can || working} aria-label={`Make ${asset.name} local`} onClick={() => void download([asset])}
        title={can ? 'Download it into the project, so it works offline' : 'The address is built from data (as in https://…/{{id}}.png), so one file can’t take its place. Import the files and name them in the data instead.'}>
        {downloading ? <Loader2 size={13} className="spin" /> : <Download size={13} />}{can ? 'Make local' : 'From data'}</button>}
    </span>;
  };

  if (!assets.length) return <div className="external-assets external-empty"><CircleCheck size={28} /><strong>Nothing loads from the internet</strong>
    <span>Every picture, font and model this project uses is in it, so it works offline.</span></div>;
  return <div className="external-assets">
    <div className="external-toolbar">
      <span className="external-summary"><strong>{assets.length}</strong> loaded from the internet{ready.length < assets.length ? ` · ${ready.length} can be made local` : ''}</span>
      <span className="external-kinds" role="radiogroup" aria-label="Kinds of assets">
        {[{ id: 'all' as const, label: 'All' }, ...KINDS].map(item => {
          const count = item.id === 'all' ? assets.length : assets.filter(asset => asset.kind === item.id).length;
          return count > 0 && <button key={item.id} type="button" role="radio" aria-checked={kind === item.id} className={kind === item.id ? 'active' : ''} onClick={() => setKind(item.id)}>{item.label} <span>{count}</span></button>;
        })}
      </span>
      <span className="library-views" role="radiogroup" aria-label="External assets view">{([['grid', 'Grid', LayoutGrid], ['list', 'List', LayoutList]] as const).map(([id, label, Icon]) =>
        <button key={id} type="button" role="radio" aria-checked={view === id} aria-label={label} title={label} className={view === id ? 'active' : ''} onClick={() => setView(id)}><Icon size={14} /></button>)}</span>
      {canEdit && <button className="button primary compact" disabled={!ready.length || working} onClick={() => void download(ready)}
        title="Download every asset that can be into the project, so it works offline">{working ? <Loader2 size={14} className="spin" /> : <Download size={14} />}Make all local</button>}
    </div>
    {view === 'grid' ? <div className="external-grid" role="list" aria-label="External assets">{shown.map(asset => <div key={asset.key} role="listitem" className="external-card" data-external-kind={asset.kind} title={asset.url}>
      {preview(asset, 'large')}
      <strong className="external-name">{asset.name}</strong>
      <small className="external-details">{details(asset)}</small>
      <small className="external-used">Used by {uses(asset)}</small>
      {actions(asset)}
    </div>)}</div>
      : <table className="external-list" aria-label="External assets"><thead><tr><th aria-label="Preview" /><th>Name</th><th>Kind</th><th>Address</th><th>Used by</th><th aria-label="Actions" /></tr></thead>
        <tbody>{shown.map(asset => <tr key={asset.key} data-external-kind={asset.kind}>
          <td>{preview(asset, 'small')}</td>
          <td><strong className="external-name">{asset.name}</strong></td>
          <td className="external-details">{details(asset)}</td>
          <td className="external-address" title={asset.url}>{asset.kind === 'font' ? 'Google Fonts' : asset.url}</td>
          <td>{uses(asset)}</td>
          <td>{actions(asset)}</td>
        </tr>)}</tbody></table>}
  </div>;
}
