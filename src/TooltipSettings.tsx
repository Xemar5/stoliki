import { useState } from 'react';
import { Link2 } from 'lucide-react';
import { BindingEditor, bindingSummary } from './BindingEditor';
import type { BindableProperty } from './bindings';
import type { Converter } from './converters';
import type { Component } from './domain';
import type { BindField } from './InputFieldSettings';
import { SearchSelect } from './SearchSelect';
import { popupFields, TOOLTIP_DELAY, tooltipWhenFlipped, withTooltipField, type Tooltip } from './tooltips';
import { NumberField, Toggle } from './ui';
import './bindings.css';

/**
 * The Behavior tab's hover tooltip: which popup component a piece shows beside the pointer while it rests on it, how
 * soon, and how each of the popup's fields is filled. A field reads the piece's column of the same name unless it is
 * bound (opening it shows the binding editor, with the component's columns and converters and the preview row).
 */
export function TooltipSettings({ component, components, data, columns, memoryPaths, converters, onChange, onEditConverters, bind = (_key, field) => field }: {
  component: Component; components: Component[];
  /** The preview row (with memory fields) the binding previews use, and the component's data columns. */
  data: Record<string, string>; columns: string[]; memoryPaths: string[];
  converters: readonly Converter[];
  onChange: (tooltip: Tooltip | undefined) => void; onEditConverters?: () => void;
  /** Wraps its popup and delay with bind buttons (see BindField). */
  bind?: BindField;
}) {
  const [open, setOpen] = useState<string>();
  const tooltip = component.tooltip;
  const popups = components.filter(item => item.kind === 'popup');
  const popup = tooltip && popups.find(item => item.id === tooltip.popup);
  const fields = popup ? popupFields(popup) : [];
  return <div className="inspector-section tooltip-settings"><h3>Hover tooltip</h3>
    <p className="help-text">A popup that shows beside the pointer while it rests on one of its pieces, face up, on that player’s screen only. The popup’s {'{{fields}}'} read the piece’s data row; bind a field to fill it another way.</p>
    {bind('tooltip.popup', <SearchSelect label="Tooltip popup" value={tooltip?.popup ?? ''} placeholder="No tooltip"
      options={[{ value: '', label: 'No tooltip' }, ...popups.map(item => ({ value: item.id, label: item.name }))]}
      onChange={id => onChange(id ? { popup: id, ...id === tooltip?.popup ? { fields: tooltip.fields, delay: tooltip.delay, flipped: tooltip.flipped } : {} } : undefined)} />)}
    {!popups.length && <p className="help-text">Add a popup component (Add component → Popup) to show it as a tooltip.</p>}
    {tooltip && popup && <>
      {bind('tooltip.delay', <NumberField deferred label="Show after (ms)" value={tooltip.delay ?? TOOLTIP_DELAY} min={0} max={5000} step={50}
        hint="How long the pointer rests on a piece before its tooltip shows."
        onChange={delay => onChange({ ...tooltip, delay: delay === TOOLTIP_DELAY ? undefined : delay })} />)}
      {/* Cards keep it to their fronts by default (their backs keep the front secret); other pieces show it either way. */}
      {bind('tooltip.flipped', <Toggle label="Show when flipped" checked={tooltipWhenFlipped(tooltip, component.kind)}
        description={component.kind === 'card' ? 'Also while a piece shows its back (cards don’t by default: the tooltip reads the front’s data)' : 'Also while a piece shows its back'}
        onChange={flipped => onChange({ ...tooltip, flipped: flipped === tooltipWhenFlipped({}, component.kind) ? undefined : flipped })} />, 'toggle')}
      {fields.length ? <ul className="tooltip-fields" aria-label="Tooltip fields">
        {fields.map(field => {
          const binding = tooltip.fields?.[field];
          const property: BindableProperty = { key: field, label: field, kind: 'text', section: 'Tooltip' };
          return <li key={field}>
            <button type="button" className={`tooltip-field${binding ? ' is-bound' : ''}`} aria-expanded={open === field} onClick={() => setOpen(open === field ? undefined : field)}
              title={binding ? `Edit how ${field} is filled` : `Bind ${field}`}>
              {binding && <Link2 size={12} aria-hidden="true" />}<span>{field}</span>
              <small>{binding ? bindingSummary(binding) : columns.includes(field) ? `the piece’s ${field}` : 'the popup’s own'}</small>
            </button>
            {open === field && <BindingEditor property={property} binding={binding} data={data} fields={columns} memoryPaths={memoryPaths} converters={converters}
              fallback={data[field] ?? popup.rows[0]?.[field] ?? ''} onChange={next => onChange(withTooltipField(tooltip, field, next))}
              onClose={() => setOpen(undefined)} onEditConverters={onEditConverters} />}
          </li>;
        })}
      </ul> : <p className="help-text">{popup.name} has no {'{{fields}}'} to fill: it shows as it is.</p>}
    </>}
  </div>;
}
