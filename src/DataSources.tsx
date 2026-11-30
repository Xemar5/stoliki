import { useEffect, useMemo, useRef, useState } from 'react';
import { Database, FileSpreadsheet, Link2, Loader2, Palette, RefreshCw, Upload } from 'lucide-react';
import { hasPages, isAsset, type Command, type Component } from './domain';
import { parseCsvData, removedRowIndex } from './csv';
import { SheetEditor } from './SheetEditor';
import { refreshSheet, SheetLinkPanel, SheetLinkStatus, useRefreshState, type DataPatch } from './SheetLink';
import { fileAsCsv, linkSource, SOURCE_NAMES } from './sheetLinks';
import './sheets.css';

type View = 'sheet' | 'csv' | 'link';
const KIND_NAMES: Partial<Record<Component['kind'], string>> = { dice: 'Dice', book: 'Book', card: 'Card', token: 'Token', board: 'Board', artwork: 'Artwork', button: 'Button', popup: 'Popup' };
/** Whether a component appears in the window by itself: it has data rows, CSV text, or a linked sheet. */
export const hasDataSource = (component: Component) => !isAsset(component) && (component.rows.length > 0 || !!component.csv.trim() || !!component.sheet);

/**
 * The Data sources window: every component with variant data or a linked sheet, each shown as a sheet to edit (or as
 * CSV text), with its linked sheet's link, tab and row rules, Refresh and Unlink, and a jump to the component in the
 * designer. Edits are ordinary `component` commands, so they reach a live room and every piece of the component.
 */
export function DataSources({ components, dispatch, onOpen, notify, focus }: {
  components: Component[]; dispatch: (command: Command) => Promise<boolean>;
  /** Opens a component in the designer. */
  onOpen: (id: string) => void; notify: (message: string, error?: boolean) => void;
  /** A component to show first (the designer's), if it has data. */
  focus?: string;
}) {
  // Components without data join the list once someone adds data to them here, for as long as the window is open.
  const [added, setAdded] = useState<string[]>([]);
  const sources = useMemo(() => components.filter(component => hasDataSource(component) || (added.includes(component.id) && !isAsset(component))), [components, added]);
  const [selectedId, setSelectedId] = useState<string | undefined>(() => (focus && sources.some(item => item.id === focus) ? focus : sources[0]?.id));
  const selected = sources.find(item => item.id === selectedId) ?? sources[0];
  useEffect(() => { if (focus && sources.some(item => item.id === focus)) setSelectedId(focus); }, [focus]);
  const [view, setView] = useState<View>('sheet');
  const others = components.filter(component => !isAsset(component) && !sources.includes(component) && !component.source);
  const linked = sources.filter(component => component.sheet && !component.source);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const apply = (next: Component, removedDataRow?: number) => dispatch({ type: 'component', component: next, ...removedDataRow === undefined ? {} : { removedDataRow } });
  // A sheet's rows arrive a moment after Refresh: they go into the component as it is then.
  const latest = useRef(components);
  latest.current = components;
  const patch = (id: string) => (change: DataPatch) => {
    const current = latest.current.find(item => item.id === id);
    if (!current) return Promise.resolve(false);
    const { sheet: _sheet, ...rest } = current;
    return apply({ ...rest, ...change.csv === undefined ? {} : { csv: change.csv }, ...change.rows ? { rows: change.rows } : {}, ...change.sheet ? { sheet: change.sheet } : {} });
  };
  const refreshAll = async () => {
    setRefreshingAll(true);
    let failed = 0;
    for (const component of linked) if (!await refreshSheet(component, patch(component.id))) failed++;
    setRefreshingAll(false);
    notify(failed ? `${failed} of ${linked.length} linked sheets couldn’t be refreshed. Select one to see why.` : `Refreshed ${linked.length} linked sheet${linked.length === 1 ? '' : 's'}.`, !!failed);
  };
  return <div className="data-sources">
    <nav className="data-sources-list" aria-label="Components with data">
      <div className="data-sources-list-head">
        <button className="button" disabled={!linked.length || refreshingAll} onClick={() => void refreshAll()} title="Read every linked sheet again">
          {refreshingAll ? <Loader2 size={13} className="sheet-spin" /> : <RefreshCw size={13} />} Refresh all linked</button>
      </div>
      <div className="data-sources-items">
        {sources.map(component => <SourceItem key={component.id} component={component} active={component.id === selected?.id} onSelect={() => setSelectedId(component.id)} />)}
        {!sources.length && <p className="sheet-link-note" style={{ padding: 8 }}>No component has data yet.</p>}
      </div>
      {!!others.length && <div className="data-sources-add">
        <select aria-label="Add data to a component" value="" onChange={event => {
          if (!event.target.value) return;
          setAdded([...added, event.target.value]); setSelectedId(event.target.value); setView('sheet');
        }}><option value="">Add data to…</option>{others.map(component => <option key={component.id} value={component.id}>{component.name}</option>)}</select>
      </div>}
    </nav>
    {selected ? <Detail key={selected.id} component={selected} view={view} setView={setView} apply={apply} patch={patch(selected.id)} onOpen={() => onOpen(selected.id)} notify={notify} />
      : <div className="data-sources-empty"><Database size={28} /><p>Components whose pieces take their text and art from rows of data show up here, as sheets. Link one to a Google Sheet, an Excel file or any CSV link to refresh its rows from there.</p></div>}
  </div>;
}

function SourceItem({ component, active, onSelect }: { component: Component; active: boolean; onSelect: () => void }) {
  const state = useRefreshState(component.id);
  const source = component.sheet ? linkSource(component.sheet.url) : undefined;
  return <button className={`data-source-item${active ? ' active' : ''}`} aria-current={active || undefined} onClick={onSelect}>
    <strong>{component.name}</strong>
    <small>{KIND_NAMES[component.kind] ?? component.kind} · {component.rows.length} row{component.rows.length === 1 ? '' : 's'}
      {component.sheet && <span className={`sheet-source-badge${state?.error ? ' error' : ''}`} title={state?.error}>{state?.busy ? <Loader2 size={10} className="sheet-spin" /> : <Link2 size={10} />}{source ? SOURCE_NAMES[source] : 'Linked'}</span>}</small>
  </button>;
}

function Detail({ component, view, setView, apply, patch, onOpen, notify }: {
  component: Component; view: View; setView: (view: View) => void; apply: (next: Component, removedDataRow?: number) => Promise<boolean>;
  patch: (change: DataPatch) => Promise<boolean>; onOpen: () => void; notify: (message: string, error?: boolean) => void;
}) {
  const readOnly = !!component.source;
  const [csv, setCsv] = useState(component.csv);
  useEffect(() => setCsv(component.csv), [component.csv]);
  /** Applies edited data; removing one book page or dice face keeps pieces on the pages they showed. */
  const applyData = (text: string, rows: Component['rows']) => {
    return apply({ ...component, csv: text, rows }, hasPages(component) ? removedRowIndex(component.rows, rows) : undefined);
  };
  const applyCsv = async () => {
    let rows: Component['rows'];
    try { rows = parseCsvData(csv); } catch (error) { notify(error instanceof Error ? error.message : 'Unable to read the CSV.', true); return; }
    if (await applyData(csv, rows)) notify(`Updated ${component.name}: ${rows.length} row${rows.length === 1 ? '' : 's'}.`);
  };
  return <section className="data-sources-detail" aria-label={`${component.name} data`}>
    <div className="data-sources-detail-head">
      <h3>{component.name}</h3>
      <button className="button" onClick={onOpen} title="Open this component in the component designer"><Palette size={13} /> Open in designer</button>
    </div>
    {component.sheet && <SheetLinkStatus component={component} onRefresh={readOnly ? undefined : () => void refreshSheet(component, patch)} />}
    {readOnly && <p className="sheet-link-note">Linked from {component.source!.projectName}: read-only here. Make a local copy in the designer to edit its data.</p>}
    <div className="data-sources-tabs" role="group" aria-label="View">
      <button aria-pressed={view === 'sheet'} onClick={() => setView('sheet')}>Sheet</button>
      <button aria-pressed={view === 'csv'} onClick={() => setView('csv')}>CSV text</button>
      {!readOnly && <button aria-pressed={view === 'link'} onClick={() => setView('link')}>{component.sheet ? 'Linked sheet' : 'Link a sheet'}</button>}
    </div>
    {view === 'sheet' && <SheetEditor csv={component.csv} label={`${component.name} data`} readOnly={readOnly}
      onCommit={(text, rows) => applyData(text, rows)}
      notice={component.sheet && !readOnly ? 'Linked: edits here last until the next Refresh reads the sheet again.' : undefined} />}
    {view === 'csv' && <div className="data-sources-raw">
      <textarea aria-label={`${component.name} CSV`} value={csv} readOnly={readOnly} spellCheck={false} onChange={event => setCsv(event.target.value)} />
      {!readOnly && <div className="data-sources-raw-actions">
        <label className="button"><Upload size={13} /> Import file<input type="file" accept=".csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          try { setCsv(await fileAsCsv(file)); } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
        }} /></label>
        <button className="button" disabled={csv === component.csv} onClick={() => setCsv(component.csv)}>Revert</button>
        <button className="button primary" disabled={csv === component.csv} onClick={() => void applyCsv()}><FileSpreadsheet size={13} /> Apply CSV</button>
      </div>}
    </div>}
    {view === 'link' && !readOnly && <SheetLinkPanel component={component} apply={patch} />}
  </section>;
}
