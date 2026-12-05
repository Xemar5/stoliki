import { useId } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, Unlink, X } from 'lucide-react';
import { BINDING_MODES, bindingMode, bindingValue, propertyValue, sourceOf, type BindableProperty, type Binding, type BindingMode } from './bindings';
import { BUILT_IN_CONVERTERS, builtInConverter, readsBack, type Converter, type ConverterStep } from './converters';
import './bindings.css';

const GROUPS = ['Text', 'Numbers', 'Logic', 'Colors', 'Lists'] as const;

/** What a bound value shows as, for the preview and the summary under a bound field. */
export function shownValue(value: unknown) {
  if (value === undefined) return '';
  if (typeof value === 'number') return String(Number(value.toFixed(4)));
  if (Array.isArray(value)) return value.join(', ');
  return String(value);
}
/** A binding in a few words: its value, then its converters ({{hp}} → round → suffix), and its direction unless one way. */
export function bindingSummary(binding: Binding) {
  const chain = [binding.value || '(empty)', ...(binding.converters ?? []).map(step => step.name)].join(' → ');
  const mode = bindingMode(binding);
  return mode === 'oneWay' ? chain : `${chain} (${BINDING_MODES.find(item => item.mode === mode)!.label.toLowerCase()})`;
}

/**
 * Edits one layer property's binding: the value (text with {{column}} or {{memory.path}} placeholders), the converters
 * it runs through in order (built-in, or the project's own Lua converters), and a preview with the preview row's data.
 * Every change applies at once; clearing the value of a binding without converters removes it.
 */
export function BindingEditor({ property, binding, data, fields, memoryPaths, converters, fallback, onChange, onClose, onEditConverters, directions }: {
  property: BindableProperty; binding?: Binding;
  /** The preview row (with memory fields) the preview uses. */
  data: Record<string, string>;
  fields: string[]; memoryPaths: string[];
  converters: readonly Converter[];
  /** The layer's own value, used when the bound value doesn't fit. */
  fallback: unknown;
  onChange: (binding: Binding | undefined) => void; onClose: () => void; onEditConverters?: () => void;
  /** Offer the binding's direction (a text layer's text, which an input field shows and players type into). */
  directions?: boolean;
}) {
  const id = useId();
  const current: Binding = binding ?? { value: '' };
  const steps = current.converters ?? [];
  const set = (next: Binding) => onChange(!next.value && !next.converters?.length ? undefined
    : { value: next.value, ...next.converters?.length ? { converters: next.converters } : {}, ...next.mode && next.mode !== 'oneWay' ? { mode: next.mode } : {} });
  const mode = bindingMode(current);
  // Writing back needs one {{memory.path}} or {{piece.path}} to write to, and goes through the converters backwards
  // (those that can't run backwards pass the value on unchanged).
  const writable = mode === 'oneWay' || !current.value.trim() || !!sourceOf(current, 'piece');
  const oneWayOnly = mode === 'oneWay' ? [] : steps.filter(step => {
    const builtIn = builtInConverter(step.name), own = converters.find(converter => converter.name === step.name);
    return builtIn ? !builtIn.back : !!own && !readsBack(own.source);
  }).map(step => builtInConverter(step.name)?.label ?? step.name);
  const setSteps = (next: ConverterStep[]) => set({ ...current, converters: next });
  const result = bindingValue(current, data, converters);
  const used = propertyValue(property, result.value);
  const known = (name: string) => !!builtInConverter(name) || converters.some(converter => converter.name === name);
  const options = (selected: string) => <>
    {!known(selected) && <option value={selected}>{selected} (missing)</option>}
    {GROUPS.map(group => <optgroup key={group} label={group}>{BUILT_IN_CONVERTERS.filter(converter => converter.group === group).map(converter =>
      <option key={converter.name} value={converter.name} title={converter.description}>{converter.label}</option>)}</optgroup>)}
    {!!converters.length && <optgroup label="This project's converters">{converters.map(converter => <option key={converter.id} value={converter.name} title={converter.description}>{converter.name}</option>)}</optgroup>}
  </>;
  return <div className="binding-editor" role="group" aria-label={`Binding of ${property.label}`}>
    <div className="binding-editor-header"><strong>Bind {property.label}</strong>
      <button type="button" className="icon-button" aria-label="Close binding" title="Close" onClick={onClose}><X size={13} /></button></div>
    <label className="field"><span>Value</span>
      <input aria-label="Binding value" list={`${id}-fields`} value={current.value} autoFocus placeholder="{{column}}"
        onChange={event => set({ ...current, value: event.target.value })} /></label>
    <datalist id={`${id}-fields`}>
      {fields.map(field => <option key={field} value={`{{${field}}}`} />)}
      {memoryPaths.map(path => <option key={path} value={`{{memory.${path}}}`} />)}
    </datalist>
    {directions && <label className="field"><span>Direction</span>
      <select aria-label="Binding direction" value={mode} title={BINDING_MODES.find(item => item.mode === mode)?.hint}
        onChange={event => set({ ...current, mode: event.target.value as BindingMode })}>
        {BINDING_MODES.map(item => <option key={item.mode} value={item.mode} title={item.hint}>{item.label}</option>)}
      </select></label>}
    {directions && mode !== 'oneWay' && <p className={`help-text${writable ? '' : ' binding-warning'}`} role={writable ? undefined : 'alert'}>
      {writable ? `${BINDING_MODES.find(item => item.mode === mode)!.hint} Converters run backwards on the way back.` : 'To write back, the value must be one {{memory.path}} or {{piece.path}} placeholder, with nothing around it.'}
      {writable && !!oneWayOnly.length && ` ${oneWayOnly.join(', ')} can’t run backwards and pass${oneWayOnly.length === 1 ? 'es' : ''} the value on unchanged.`}</p>}
    <p className="help-text">Text with {'{{column}}'} placeholders from the data row{memoryPaths.length ? ', or {{memory.path}} from the scripts’ memory' : ''}.{fields.length ? ` Columns: ${fields.join(', ')}.` : ' This component has no data columns yet.'}</p>
    <div className="binding-steps">
      {steps.map((step, index) => {
        const builtIn = builtInConverter(step.name);
        const args = builtIn ? builtIn.args : [{ label: 'Argument 1' }, { label: 'Argument 2' }];
        return <div className="binding-step" key={index}>
          <div className="binding-step-row">
            <select aria-label={`Converter ${index + 1}`} value={step.name} onChange={event => setSteps(steps.map((item, at) => at === index ? { name: event.target.value, args: [] } : item))}>{options(step.name)}</select>
            <button type="button" className="icon-button" aria-label={`Move converter ${index + 1} up`} title="Run earlier" disabled={!index}
              onClick={() => setSteps(steps.map((item, at) => at === index - 1 ? steps[index] : at === index ? steps[index - 1] : item))}><ArrowUp size={12} /></button>
            <button type="button" className="icon-button" aria-label={`Move converter ${index + 1} down`} title="Run later" disabled={index === steps.length - 1}
              onClick={() => setSteps(steps.map((item, at) => at === index + 1 ? steps[index] : at === index ? steps[index + 1] : item))}><ArrowDown size={12} /></button>
            <button type="button" className="icon-button danger" aria-label={`Remove converter ${index + 1}`} title="Remove" onClick={() => setSteps(steps.filter((_, at) => at !== index))}><Trash2 size={12} /></button>
          </div>
          {builtIn && <small className="binding-step-help">{builtIn.description}</small>}
          {!!args.length && <div className="binding-step-args">{args.map((arg, at) => <label key={at} className="field"><span>{arg.label}</span>
            <input aria-label={`Converter ${index + 1} ${arg.label}`} value={step.args[at] ?? ''} placeholder={arg.placeholder} list={`${id}-fields`}
              title="Can have placeholders too, such as {{column}} or {{memory.path}}, filled in like the value"
              onChange={event => { const next = [...step.args]; next[at] = event.target.value; while (next.length && next.at(-1) === '') next.pop(); setSteps(steps.map((item, n) => n === index ? { ...item, args: next } : item)); }} /></label>)}</div>}
        </div>;
      })}
      <label className="binding-add"><Plus size={13} aria-hidden="true" />
        <select aria-label="Add a converter" value="" onChange={event => { if (event.target.value) setSteps([...steps, { name: event.target.value, args: [] }]); }}>
          <option value="">Add a converter…</option>{options('')}
        </select></label>
    </div>
    <div className={`binding-preview${result.error ? ' has-error' : ''}`} aria-live="polite">
      <span>Preview row</span>
      <output aria-label="Bound value">{result.value === '' ? '(empty)' : result.value}</output>
      {result.error ? <small role="alert">{result.error}</small>
        : <small>{used === undefined ? `Doesn’t fit ${property.label}: it keeps ${shownValue(fallback) || 'its own value'}.` : property.kind === 'text' ? 'Used as it is.' : `${property.label} becomes ${shownValue(property.percent && typeof used === 'number' ? used * 100 : used)}.`}</small>}
    </div>
    <div className="binding-actions">
      {onEditConverters && <button type="button" className="text-link" onClick={onEditConverters}>Your converters…</button>}
      {binding && <button type="button" className="button compact-action danger" onClick={() => { onChange(undefined); onClose(); }}><Unlink size={13} /> Unbind</button>}
    </div>
  </div>;
}
