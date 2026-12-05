import type { ReactNode } from 'react';
import type { Component } from './domain';
import { INPUT_ACCEPTS, MAX_INPUT_LENGTH, fieldTextNode, type InputAccept, type InputSettings } from './inputFields';
import { Field, NumberField, Toggle } from './ui';

/** Wraps one of its fields with a bind button for the component setting `key` (see the Designer's componentBindable). */
export type BindField = (key: string, field: ReactNode, variant?: 'toggle' | 'wide') => ReactNode;
const unbound: BindField = (_key, field) => field;

/** Whether a regular expression (or a character class's inside) compiles. */
const compiles = (source: string) => { try { new RegExp(source, 'u'); return true; } catch { return false; } };

/**
 * An input field component's settings (its Behavior tab): its placeholder, what it accepts, how long and how many lines
 * its value may be, whether typing applies at once or only when submitted, and the text layer that shows it.
 */
export function InputFieldSettings({ component, onChange, bind = unbound }: { component: Component; onChange: (input: Component['input']) => void; bind?: BindField }) {
  const settings: InputSettings = component.input ?? {};
  const set = (patch: Partial<InputSettings>) => {
    const next: Record<string, unknown> = { ...settings, ...patch };
    for (const key of Object.keys(next)) if (next[key] === undefined || next[key] === '' || next[key] === false) delete next[key];
    onChange(Object.keys(next).length ? next as Component['input'] : undefined);
  };
  const texts = component.front.filter(node => node.type === 'text');
  const shown = fieldTextNode(component);
  const accept = settings.accept ?? 'text';
  const characters = settings.characters?.trim().replace(/^\[|\]$/g, '') ?? '';
  const badCharacters = !!characters && !compiles(`[${characters}]`);
  const badPattern = !!settings.pattern?.trim() && !compiles(`^(?:${settings.pattern})$`);
  return <div className="inspector-section input-field-settings"><h3>Input field</h3>
    <p className="help-text">Players press it on the table to type into it (or press Enter with it selected). Enter submits, Escape cancels, and undo puts back the value from before.</p>
    {bind('input.placeholder', <Field label="Placeholder" hint="Shown faded while the field is empty.">
      <input value={settings.placeholder ?? ''} maxLength={500} placeholder="Type here…" onChange={event => set({ placeholder: event.target.value })} /></Field>)}
    {bind('input.accept', <Field label="Accepts" hint="Characters it doesn’t take are left out as they are typed or pasted; a value that isn’t complete (half an email address, say) can’t be submitted.">
      <select value={accept} onChange={event => set({ accept: event.target.value === 'text' ? undefined : event.target.value as InputAccept })}>
        {INPUT_ACCEPTS.map(item => <option key={item.accept} value={item.accept}>{item.label}</option>)}
      </select></Field>)}
    {(accept === 'custom' || !!component.bindings?.['input.accept']) && <>
      {bind('input.characters', <Field label="Allowed characters" hint="The characters it takes, as inside a regular expression’s [ ]: A-Z0-9, or 0-9a-f, say. Empty takes any.">
        <input value={settings.characters ?? ''} maxLength={200} placeholder="A-Z0-9" aria-invalid={badCharacters} onChange={event => set({ characters: event.target.value })} /></Field>)}
      {badCharacters && <p className="help-text field-warning" role="alert">These characters aren’t a valid character set, so the field takes any.</p>}
      {bind('input.pattern', <Field label="Pattern" hint="A regular expression the whole value must match to be submitted: [A-Z]{3}-\d{2}, say. Empty takes anything.">
        <input value={settings.pattern ?? ''} maxLength={500} placeholder="[A-Z]{3}-\d{2}" aria-invalid={badPattern} onChange={event => set({ pattern: event.target.value })} /></Field>)}
      {badPattern && <p className="help-text field-warning" role="alert">This isn’t a valid regular expression, so the field takes anything.</p>}
    </>}
    {bind('input.maxLength', <NumberField deferred label="Max length" hint={`The most characters it takes; 0 for no limit (up to ${MAX_INPUT_LENGTH.toLocaleString('en')}).`} value={settings.maxLength ?? 0} min={0} max={MAX_INPUT_LENGTH}
      onChange={maxLength => set({ maxLength: maxLength || undefined })} />)}
    {bind('input.multiline', <Toggle label="Multiline" description="Enter adds a line; Ctrl+Enter or leaving the field submits" checked={!!settings.multiline} onChange={multiline => set({ multiline })} />, 'toggle')}
    {bind('input.delayed', <Field label="Applies" hint="As typed: each change applies at once, for everyone. When submitted: typing shows only in the field until it’s submitted (Enter, or leaving it). Either way it’s one undo step.">
      <select value={settings.delayed ? 'submit' : 'live'} onChange={event => set({ delayed: event.target.value === 'submit' })}>
        <option value="live">As typed</option><option value="submit">When submitted</option>
      </select></Field>)}
    {texts.length > 1 && <Field label="Shows its value in" hint="The text layer the value (or placeholder) shows in, and where it’s typed.">
      <select value={shown?.id ?? ''} onChange={event => set({ textLayer: event.target.value === texts[0].id ? undefined : event.target.value })}>
        {texts.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}
      </select></Field>}
    {!texts.length && <p className="help-text field-warning" role="alert">Add a text layer to its front: the field shows its value in it.</p>}
    <p className="help-text">Its value stays with each piece. To keep it in the scripts’ memory instead, bind {shown ? `“${shown.name}”` : 'the text layer'}’s Text to {'{{memory.path}}'} (or {'{{piece.path}}'}) with the direction Two way, or One way to source to only write it there.</p>
  </div>;
}
