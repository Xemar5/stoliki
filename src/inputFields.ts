/**
 * Input fields: components of kind `input`, whose pieces players type into on the table, like a text field anywhere
 * else. Pressing one (or one nested in another component) starts editing it in place: a native text box over its text
 * layer, with the caret, selection, copy and paste. Enter submits (in a multiline field Enter adds a line, and leaving
 * the field submits); leaving it submits too, and Escape cancels.
 *
 * Its value lives with the piece (`instance.inputs`, by field key: '' for the piece's own field, or the ids of the
 * nested component layers down to a nested field, joined with '/'), unless its text layer's text is bound two way,
 * when the binding's source holds it (see src/bindings.ts). Applied live (each change, as typed) or, in delayed mode,
 * only when submitted; either way one undo step goes back to the value from before the field was pressed (see
 * applyPlaygroundCommand). Escape takes a live field back to that value too.
 *
 * What it accepts: any text, or numbers, letters, letters and digits, an email address, or a custom set of characters
 * and pattern. Characters it doesn't take are left out as they are typed or pasted (`cleanInput`); a value that isn't
 * complete yet (half an email address, a pattern not matched) can't be submitted (`inputProblem`).
 */
import type { Component, DesignNode } from './domain';
import { bindingValue, bindsToLayer, bindingMode, type Binding } from './bindings';
import type { Converter } from './converters';

export const INPUT_ACCEPTS = [
  { accept: 'text', label: 'Any text' },
  { accept: 'integer', label: 'Whole number' },
  { accept: 'decimal', label: 'Number' },
  { accept: 'letters', label: 'Letters' },
  { accept: 'alphanumeric', label: 'Letters and digits' },
  { accept: 'email', label: 'Email address' },
  { accept: 'custom', label: 'Custom' },
] as const;
export type InputAccept = typeof INPUT_ACCEPTS[number]['accept'];
export const INPUT_ACCEPT_KEYS = ['text', 'integer', 'decimal', 'letters', 'alphanumeric', 'email', 'custom'] as const satisfies readonly InputAccept[];
export type InputSettings = {
  placeholder?: string; accept?: InputAccept;
  /** Custom: the characters it takes, as in a regular expression's [...] (A-Z0-9 or 0-9a-f, say). */
  characters?: string;
  /** Custom: a regular expression the whole value must match to submit. */
  pattern?: string;
  maxLength?: number; multiline?: boolean;
  /** Delayed: typing shows in the field but applies only when submitted. */
  delayed?: boolean;
  /** The text layer that shows its value; the first text layer when absent. */
  textLayer?: string;
};
export const MAX_INPUT_LENGTH = 10_000;

/** A field's own value on a piece, and for one-way bound fields the source value it was typed over (see fieldText). */
export type InputValue = { text: string; from?: string };

const safeRegExp = (source: string, flags = 'u') => { try { return new RegExp(source, flags); } catch { return undefined; } };
/** The characters a field takes, one at a time (any when undefined). */
function characterRule(settings: InputSettings): RegExp | undefined {
  switch (settings.accept) {
    case 'integer': return /[-+0-9]/;
    case 'decimal': return /[-+0-9.,eE]/;
    case 'letters': return /[\p{L}\p{M}\s'-]/u;
    case 'alphanumeric': return /[\p{L}\p{M}\p{N}]/u;
    case 'email': return /[^\s]/u;
    case 'custom': {
      // Written with or without the brackets; none (or only brackets) takes any.
      const inside = settings.characters?.trim().replace(/^\[|\]$/g, '') ?? '';
      return inside ? safeRegExp(`[${inside}]`) : undefined;
    }
    default: return undefined;
  }
}

/** What a field keeps of typed or pasted text: only characters it takes, one line unless multiline, at most its length. */
export function cleanInput(settings: InputSettings, text: string): string {
  let value = settings.multiline ? text.replace(/\r\n?/g, '\n') : text.replace(/[\r\n]+/g, ' ');
  const rule = characterRule(settings);
  if (rule) value = [...value].filter(char => char === '\n' || rule.test(char)).join('');
  const max = Math.min(MAX_INPUT_LENGTH, settings.maxLength ?? MAX_INPUT_LENGTH);
  const chars = [...value];
  return chars.length > max ? chars.slice(0, max).join('') : value;
}

/** Why a value can't be submitted yet, or undefined when it can (empty always can). */
export function inputProblem(settings: InputSettings, text: string): string | undefined {
  if (text === '') return undefined;
  switch (settings.accept) {
    case 'integer': return /^[-+]?\d+$/.test(text) ? undefined : 'Type a whole number.';
    case 'decimal': return /^[-+]?(\d+([.,]\d*)?|[.,]\d+)(e[-+]?\d+)?$/i.test(text) ? undefined : 'Type a number.';
    case 'email': return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? undefined : 'Type an email address, like name@example.com.';
    case 'custom': {
      if (!settings.pattern?.trim()) return undefined;
      const pattern = safeRegExp(`^(?:${settings.pattern})$`);
      return !pattern || pattern.test(text) ? undefined : `This field takes text like ${settings.pattern}.`;
    }
    default: return undefined;
  }
}

/** The text layer showing a field's value: the one its settings name, else the first text layer of its front. */
export function fieldTextNode(component: Pick<Component, 'front' | 'input'>): DesignNode | undefined {
  const chosen = component.input?.textLayer;
  return (chosen ? component.front.find(node => node.id === chosen && node.type === 'text') : undefined) ?? component.front.find(node => node.type === 'text');
}

/** The face of a component a piece shows (its back when turned over, for flippable ones). */
const faceOf = (component: Component, back: boolean) => back && component.flippable ? component.back : component.front;

/**
 * The input field at `key` on a piece of `component`: the component itself for '', or the input component nested at
 * that path of nested component layers (each id a layer of the component before it; the top one on the face shown).
 */
export function fieldAt(component: Component, components: readonly Component[], key: string, back = false): Component | undefined {
  const found = nestedAt(component, components, key, back);
  return found?.kind === 'input' ? found : undefined;
}
/** The component nested at a path of nested component layers (see fieldAt); the component itself for ''. */
export function nestedAt(component: Component, components: readonly Component[], key: string, back = false): Component | undefined {
  if (!key) return component;
  let current: Component | undefined = component, face = faceOf(component, back);
  for (const id of key.split('/')) {
    const node = face.find(item => item.id === id);
    current = node?.type === 'component' && node.componentId ? components.find(item => item.id === node.componentId) : undefined;
    if (!current) return undefined;
    face = current.front;
  }
  return current;
}

/** The binding of a field's value: its text layer's text binding (or none). */
export const fieldBinding = (field: Component): Binding | undefined => fieldTextNode(field)?.bindings?.text;

/**
 * What a field shows: with its text bound one way or two way, the source's value (bound, a one-way field shows what a
 * player typed over it until the source changes); otherwise the piece's own value, or its text layer's own text.
 * `source` is the text layer's text as its binding (or the layer itself) gives it.
 */
export function fieldText(field: Pick<Component, 'front' | 'input'>, source: string, own: InputValue | undefined): string {
  const binding = fieldTextNode(field)?.bindings?.text;
  if (!bindsToLayer(binding)) return own?.text ?? source;
  if (bindingMode(binding) === 'twoWay') return source;
  return own && own.from === source ? own.text : source;
}

/** The source value a field's text layer shows (its text binding, or its own text), for fieldText and the piece's record. */
export function fieldSource(field: Pick<Component, 'front' | 'input'>, data: Record<string, string>, converters?: readonly Pick<Converter, 'name' | 'source'>[]): string {
  const node = fieldTextNode(field);
  if (!node) return '';
  const binding = node.bindings?.text;
  const raw = bindsToLayer(binding) ? bindingValue(binding!, data, converters).value : node.text;
  return raw.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, name: string) => data[name] ?? '');
}
