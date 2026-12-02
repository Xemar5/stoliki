import { useMemo, useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { uid, type Command, type Component } from './domain';
import { BUILT_IN_CONVERTERS, converterSchema, isBuiltInConverter, NEW_CONVERTER_SOURCE, runCustomConverter, type Converter } from './converters';
import { Field, Modal } from './ui';
import './bindings.css';

/** How many layer bindings, across the project's components, run the converter of this name. */
export function converterUses(components: readonly Component[], name: string) {
  let uses = 0;
  for (const component of components) for (const node of [...component.front, ...component.back])
    for (const binding of Object.values(node.bindings ?? {})) uses += binding?.converters?.filter(step => step.name === name).length ?? 0;
  return uses;
}
/** The components whose bindings name `from`, with those steps renamed to `to`. */
export function renameConverterUses(components: readonly Component[], from: string, to: string): Component[] {
  const renameNodes = (nodes: Component['front']) => nodes.map(node => !node.bindings ? node : {
    ...node, bindings: Object.fromEntries(Object.entries(node.bindings).map(([key, binding]) => [key, binding && {
      ...binding, ...binding.converters ? { converters: binding.converters.map(step => step.name === from ? { ...step, name: to } : step) } : {},
    }])),
  });
  return components.filter(component => converterUses([component], from)).map(component => ({ ...component, front: renameNodes(component.front), back: renameNodes(component.back) }));
}

/** Why a converter name can't be used, if it can't. */
function nameProblem(name: string, others: readonly Converter[]) {
  const parsed = converterSchema.shape.name.safeParse(name);
  if (!parsed.success) return parsed.error.issues[0]?.message ?? 'Not a valid name.';
  if (isBuiltInConverter(name)) return `${name} is a built-in converter: pick another name.`;
  if (others.some(other => other.name.toLowerCase() === name.toLowerCase())) return `This project already has a converter named ${name}.`;
}

/**
 * The project's own converters: Lua functions a binding can run on its value (see src/converters.ts). Pick one to edit
 * its name, description and source, try it on a value, and save; renaming one renames it in every binding that uses it.
 */
export function ConverterManager({ converters, components, canEdit, dispatch, onClose }: {
  converters: readonly Converter[]; components: readonly Component[]; canEdit: boolean;
  dispatch: (command: Command) => unknown; onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | undefined>(converters[0]?.id);
  const saved = converters.find(converter => converter.id === selectedId);
  const [draft, setDraft] = useState<Converter | undefined>(saved);
  const [testValue, setTestValue] = useState('21');
  const [testArgs, setTestArgs] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const select = (converter: Converter | undefined) => { setSelectedId(converter?.id); setDraft(converter); setConfirmDelete(false); };
  const others = converters.filter(converter => converter.id !== draft?.id);
  const problem = draft && nameProblem(draft.name, others);
  const changed = !!draft && (!saved || saved.name !== draft.name || saved.source !== draft.source || (saved.description ?? '') !== (draft.description ?? ''));
  const args = testArgs ? testArgs.split(',').map(arg => arg.trim()) : [];
  const result = useMemo(() => draft && runCustomConverter(draft.source, testValue, args, draft.name || 'converter'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft?.source, draft?.name, testValue, testArgs]);
  const uses = saved ? converterUses(components, saved.name) : 0;

  const add = () => {
    const taken = new Set(converters.map(converter => converter.name.toLowerCase()));
    let n = 1;
    while (taken.has(`converter${n}`)) n++;
    const converter: Converter = { id: uid('converter'), name: `converter${n}`, source: NEW_CONVERTER_SOURCE };
    select(converter);
  };
  const save = () => {
    if (!draft || problem) return;
    const clean: Converter = { id: draft.id, name: draft.name, source: draft.source, ...draft.description?.trim() ? { description: draft.description.trim() } : {} };
    dispatch({ type: 'converter', converter: clean });
    if (saved && saved.name !== clean.name) for (const component of renameConverterUses(components, saved.name, clean.name)) dispatch({ type: 'component', component });
    setDraft(clean);
  };
  const remove = () => {
    if (!saved) { select(converters[0]); return; }
    if (uses && !confirmDelete) { setConfirmDelete(true); return; }
    dispatch({ type: 'removeConverter', id: saved.id });
    select(converters.find(converter => converter.id !== saved.id));
  };

  return <Modal title="Your converters" subtitle="Lua functions your bindings can run on a value, next to the built-in ones: one value in, one value out." wide onClose={onClose}>
    <div className="converter-manager">
      <nav className="converter-list" aria-label="This project's converters">
        {converters.map(converter => <button key={converter.id} type="button" className={`converter-item${converter.id === draft?.id ? ' active' : ''}`}
          aria-pressed={converter.id === draft?.id} onClick={() => select(converter)}>{converter.name}</button>)}
        {draft && !saved && <button type="button" className="converter-item active" aria-pressed="true">{draft.name || 'New converter'}</button>}
        {canEdit && <button type="button" className="button compact-action" onClick={add}><Plus size={13} /> New converter</button>}
        {!converters.length && !draft && <p className="help-text">No converters of your own yet. The built-in ones cover numbers, text, colors and true/false; add one here for anything else.</p>}
      </nav>
      {draft ? <div className="converter-editor">
        <div className="field-grid">
          <Field label="Name"><input value={draft.name} maxLength={60} disabled={!canEdit} spellCheck={false} onChange={event => setDraft({ ...draft, name: event.target.value.trim() })} /></Field>
          <Field label="Description"><input value={draft.description ?? ''} maxLength={500} disabled={!canEdit} placeholder="What it does, shown in the converter list" onChange={event => setDraft({ ...draft, description: event.target.value })} /></Field>
        </div>
        {problem && <small className="field-error" role="alert">{problem}</small>}
        <Field label="Lua" hint="The function's body: value is the bound text, args the binding's arguments (text too). Return text, a number or true/false. There is no clock, random, IO or load, and a converter is stopped after a few hundred thousand steps.">
          <textarea className="converter-source" value={draft.source} disabled={!canEdit} spellCheck={false} rows={10} onChange={event => setDraft({ ...draft, source: event.target.value })} /></Field>
        <div className="converter-test">
          <Field label="Try it on a value"><input value={testValue} onChange={event => setTestValue(event.target.value)} /></Field>
          <Field label="Arguments (comma-separated)"><input value={testArgs} placeholder="none" onChange={event => setTestArgs(event.target.value)} /></Field>
        </div>
        <div className={`converter-result${result?.error ? ' has-error' : ''}`} aria-live="polite">
          {result?.error ? <span role="alert">{result.error}</span> : <>Returns <output aria-label="Converter result">{result?.value === '' ? '(empty)' : result?.value}</output></>}
        </div>
        {canEdit && <div className="converter-editor-actions">
          <button type="button" className="button primary compact-action" disabled={!changed || !!problem} onClick={save}><Check size={13} /> {saved ? 'Save' : 'Add converter'}</button>
          {saved && changed && <button type="button" className="button compact-action" onClick={() => setDraft(saved)}>Revert</button>}
          <button type="button" className="button compact-action danger" onClick={remove}><Trash2 size={13} />
            {!saved ? 'Discard' : confirmDelete ? `Delete, ${uses} binding${uses === 1 ? '' : 's'} use it` : 'Delete'}</button>
        </div>}
        {saved && <small className="help-text">{uses ? `${uses} binding${uses === 1 ? '' : 's'} use${uses === 1 ? 's' : ''} it. Renaming it renames it there too.` : 'No binding uses it yet: pick it from a binding’s converter list.'}</small>}
      </div> : <div className="converter-editor">
        <p className="help-text">Pick a converter, or add a new one.</p>
        <div className="converter-builtins"><strong>Built-in converters:</strong> {BUILT_IN_CONVERTERS.map(converter => converter.label).join(', ')}.</div>
      </div>}
    </div>
  </Modal>;
}
