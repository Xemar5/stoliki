import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, Check, ExternalLink, Filter, Link2, Loader2, Plus, RefreshCw, Unlink, X } from 'lucide-react';
import { sheetLinkSchema, type Component, type SheetLink, type SheetRowRule } from './domain';
import { describeRule, linkSource, refreshedAgo, refreshedComponent, RULE_OP_NAMES, ruleNeedsValue, SOURCE_NAMES } from './sheetLinks';
import './sheets.css';

/**
 * Refreshes in progress and their outcomes, per component, shared by the designer and the Data sources window (this
 * browser only: the project keeps just the link and when it was last refreshed).
 */
type RefreshState = { busy?: boolean; error?: string };
const states = new Map<string, RefreshState>();
const listeners = new Set<() => void>();
const setState = (id: string, state: RefreshState | undefined) => {
  if (state) states.set(id, state); else states.delete(id);
  listeners.forEach(listener => listener());
};
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useRefreshState = (id: string) => useSyncExternalStore(subscribe, () => states.get(id));
/**
 * What linking changes on a component: its rows (read from the sheet) and the link itself (`sheet: undefined` unlinks).
 * Callers merge it into the component as it is when it arrives, so edits made while a sheet loads are kept.
 */
export type DataPatch = { csv?: string; rows?: Component['rows']; sheet: SheetLink | undefined };

/**
 * Reads a component's linked sheet (or `link`, which it then links) and applies the rows it gives with `apply`, the
 * caller's `component` command. Resolves whether the rows were applied; the outcome shows wherever the component does.
 */
export async function refreshSheet(component: Component, apply: (patch: DataPatch) => Promise<boolean>, link: SheetLink | undefined = component.sheet): Promise<boolean> {
  if (!link || states.get(component.id)?.busy) return false;
  setState(component.id, { busy: true });
  try {
    const { component: next } = await refreshedComponent(component, link);
    if (!await apply({ csv: next.csv, rows: next.rows, sheet: next.sheet })) { setState(component.id, { error: 'The rows couldn’t be applied to the component.' }); return false; }
    setState(component.id, undefined);
    return true;
  } catch (error) {
    setState(component.id, { error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** The column names of a component's data, for the rules' column field. */
export const dataColumns = (component: Component) => [...new Set(component.rows.flatMap(row => Object.keys(row)))];

/** A one-line status of a linked sheet: refreshing, its error, or when it was last refreshed. */
export function SheetLinkStatus({ component, onRefresh }: { component: Component; onRefresh?: () => void }) {
  const state = useRefreshState(component.id);
  const link = component.sheet;
  if (!link) return null;
  const source = linkSource(link.url);
  return <div className="data-link-summary">
    <span className={`sheet-source-badge${state?.error ? ' error' : ''}`}><Link2 size={11} />{source ? SOURCE_NAMES[source] : 'Linked sheet'}</span>
    <span>{state?.busy ? 'Reading the sheet…' : state?.error ? 'Last refresh failed' : link.refreshedAt ? `Refreshed ${refreshedAgo(link.refreshedAt)}` : 'Not refreshed yet'}</span>
    {onRefresh && <button className="button" disabled={state?.busy} onClick={onRefresh} title="Read the linked sheet again and replace the rows"><RefreshCw size={12} /> Refresh</button>}
  </div>;
}

const NEW_RULE: SheetRowRule = { action: 'skip', field: '', op: 'equals', value: '' };

/**
 * Linking a component's data to a spreadsheet: its link, the tab to read, rules that keep or skip rows, and Refresh,
 * Save and Unlink. `apply` is the caller's `component` command (the designer's edit, or a dispatch).
 */
export function SheetLinkPanel({ component, apply, readOnly = false }: { component: Component; apply: (patch: DataPatch) => Promise<boolean>; readOnly?: boolean }) {
  const link = component.sheet;
  const [url, setUrl] = useState(link?.url ?? '');
  const [tab, setTab] = useState(link?.tab ?? '');
  const [rules, setRules] = useState<SheetRowRule[]>(link?.rules ?? []);
  const [invalid, setInvalid] = useState<string>();
  const state = useRefreshState(component.id);
  const fields = useId();
  useEffect(() => { setUrl(link?.url ?? ''); setTab(link?.tab ?? ''); setRules(link?.rules ?? []); setInvalid(undefined); }, [link?.url, link?.tab, JSON.stringify(link?.rules ?? [])]);
  const columns = dataColumns(component);
  const draft = (): SheetLink | undefined => {
    const result = sheetLinkSchema.safeParse({ url: url.trim(), ...tab.trim() ? { tab: tab.trim() } : {},
      ...rules.length ? { rules: rules.map(rule => ({ ...rule, field: rule.field.trim(), ...ruleNeedsValue(rule.op) ? {} : { value: undefined } })) } : {} });
    if (!result.success) {
      const issue = result.error.issues[0];
      setInvalid(issue.path[0] === 'rules' ? 'Give every rule a column.' : issue.message);
      return undefined;
    }
    setInvalid(undefined);
    return result.data;
  };
  const changed = !link || url.trim() !== link.url || tab.trim() !== (link.tab ?? '') || JSON.stringify(rules) !== JSON.stringify(link.rules ?? []);
  const save = () => { const next = draft(); if (next) void refreshSheet(component, apply, { ...link, ...next, rules: next.rules, tab: next.tab }); };
  const unlink = () => { setState(component.id, undefined); void apply({ sheet: undefined }); };
  const source = linkSource(url);
  const setRule = (index: number, patch: Partial<SheetRowRule>) => setRules(rules.map((rule, i) => i === index ? { ...rule, ...patch } : rule));
  return <section className="sheet-link" aria-label="Linked sheet">
    <div className="sheet-link-fields">
      <label>Sheet link{source && url.trim() ? ` · ${SOURCE_NAMES[source]}` : ''}
        <input aria-label="Sheet link" value={url} disabled={readOnly} onChange={event => setUrl(event.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" spellCheck={false}
          onKeyDown={event => { if (event.key === 'Enter' && changed) save(); }} /></label>
      <label title="A tab's name, or its Google gid (the number after gid= in the address while the tab is open). Empty: the tab in the link, or the first tab.">Tab (optional)
        <input aria-label="Tab" value={tab} disabled={readOnly} onChange={event => setTab(event.target.value)} placeholder="Name or gid" spellCheck={false} /></label>
    </div>
    <div className="sheet-rules" role="group" aria-label="Row rules">
      <div className="sheet-rules-title"><span><Filter size={11} /> Rows to import {rules.length ? '' : '· every row'}</span>
        {!readOnly && <button className="button" disabled={rules.length >= 20} onClick={() => setRules([...rules, { ...NEW_RULE, field: columns[0] ?? '' }])}><Plus size={11} /> Add rule</button>}</div>
      {rules.map((rule, index) => <div className="sheet-rule" key={index} role="group" aria-label={`Rule ${index + 1}`}>
        <select aria-label="Keep or skip" value={rule.action} disabled={readOnly} onChange={event => setRule(index, { action: event.target.value as SheetRowRule['action'] })}>
          <option value="skip">Skip rows where</option><option value="keep">Keep only rows where</option></select>
        <input aria-label="Column" value={rule.field} disabled={readOnly} list={`${fields}-columns`} placeholder="column" onChange={event => setRule(index, { field: event.target.value })} />
        <select aria-label="Condition" value={rule.op} disabled={readOnly} onChange={event => setRule(index, { op: event.target.value as SheetRowRule['op'] })}>
          {Object.entries(RULE_OP_NAMES).map(([op, name]) => <option key={op} value={op}>{name}</option>)}</select>
        <input aria-label="Value" value={ruleNeedsValue(rule.op) ? rule.value ?? '' : ''} disabled={readOnly || !ruleNeedsValue(rule.op)} placeholder={ruleNeedsValue(rule.op) ? 'value' : ''}
          onChange={event => setRule(index, { value: event.target.value })} />
        {!readOnly && <button className="icon-button" aria-label={`Remove rule ${index + 1}`} title="Remove this rule" onClick={() => setRules(rules.filter((_, i) => i !== index))}><X size={13} /></button>}
      </div>)}
      <datalist id={`${fields}-columns`}>{columns.map(column => <option key={column} value={column} />)}</datalist>
    </div>
    {!readOnly && <div className="sheet-link-actions">
      {(changed || !link) && <button className="button primary" disabled={!url.trim() || state?.busy} onClick={save}>
        {state?.busy ? <Loader2 size={14} className="sheet-spin" /> : <Link2 size={14} />}
        {link ? 'Save and refresh' : component.rows.length ? `Link and replace the ${component.rows.length} row${component.rows.length === 1 ? '' : 's'}` : 'Link and read rows'}</button>}
      {link && !changed && <button className="button primary" disabled={state?.busy} onClick={() => void refreshSheet(component, apply)}>
        {state?.busy ? <Loader2 size={14} className="sheet-spin" /> : <RefreshCw size={14} />} Refresh</button>}
      {link && changed && <button className="button" onClick={() => { setUrl(link.url); setTab(link.tab ?? ''); setRules(link.rules ?? []); setInvalid(undefined); }}>Undo changes</button>}
      {link && <button className="button" onClick={unlink} title="Stop linking; the rows stay as they are"><Unlink size={14} /> Unlink</button>}
      {link && <a className="button" href={link.url} target="_blank" rel="noreferrer noopener" title="Open the sheet in a new tab"><ExternalLink size={13} /> Open</a>}
    </div>}
    {(invalid || state?.error) ? <p className="sheet-link-status error" role="alert"><AlertTriangle size={13} />{invalid ?? state?.error}</p>
      : state?.busy ? <p className="sheet-link-status" role="status"><Loader2 size={13} className="sheet-spin" /> Reading the sheet…</p>
      : link ? <p className="sheet-link-status" role="status"><Check size={13} />{link.refreshedAt
        ? `Refreshed ${refreshedAgo(link.refreshedAt)}: ${component.rows.length} row${component.rows.length === 1 ? '' : 's'}${link.skipped ? `, and ${link.skipped} skipped by the rules` : ''}.`
        : `Not refreshed yet: the ${component.rows.length} row${component.rows.length === 1 ? ' is a copy' : 's are a copy'} kept in the project.`}</p> : null}
    {link?.rules?.length ? <p className="sheet-link-note">{link.rules.map(describeRule).join(' · ')}.</p> : null}
    <p className="sheet-link-note">Share a Google Sheet with “Anyone with the link”, or publish it to the web; for other sites, link the CSV or Excel file itself. Tablecraft reads the sheet only when you press Refresh, straight from this browser, and sends nothing from your project. The rows stay in the project, so play, exports and live rooms don’t need the link.</p>
  </section>;
}
