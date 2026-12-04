/**
 * Converters: functions a layer binding runs on its value before the layer uses it (see src/bindings.ts), such as
 * rounding a number, turning "true" into "Yes" or darkening a colour. A binding lists them as steps, each run on what the
 * one before returned.
 *
 * Built-in converters are written here in TypeScript: fast enough to run for every piece on every render, and the same
 * in every browser (numbers are formatted by hand, never by the browser's locale). A project's own converters are Lua
 * functions (`project.converters`), run like scripts in Fengari (see src/scripting.ts) but in a smaller sandbox: a fresh
 * Lua state per value, with the string, math, table and utf8 libraries and nothing else (no clock, IO, `load` or
 * random numbers), stopped after `CONVERTER_STEP_LIMIT` instructions. They only turn one value into another, so the
 * same value always gives the same result; results are cached by source, value and arguments.
 *
 * Bindings that write back (two way, or one way to source: an input field's text going to memory) run their converters
 * backwards, last first (`convertBack`), like a value converter's ConvertBack: built-in converters that can be undone
 * have a `back` (add subtracts, a prefix comes off, a lookup looks up the other way…), the others pass the value on as
 * it is. A project's own converter sees `back` as true then, and returns the source's value; one that never mentions
 * `back` passes the value on.
 */
import { z } from 'zod';
import { lauxlib, lua, luaopen_base, luaopen_math, luaopen_string, luaopen_table, luaopen_utf8, to_luastring, type LuaCFunction, type LuaState } from './vendor/fengari.js';

/** A project's own converter: a Lua function body that gets `value` (text) and `args`, and returns the new value. */
export const converterSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Name a converter like a Lua variable: letters, digits and _.').max(60),
  source: z.string().max(20_000),
  description: z.string().max(500).optional(),
});
export type Converter = z.infer<typeof converterSchema>;
/** One converter in a binding, with its arguments (text, as typed). */
export const converterStepSchema = z.object({ name: z.string().min(1).max(60), args: z.array(z.string().max(2000)).max(8).default([]) });
export type ConverterStep = z.infer<typeof converterStepSchema>;

/** Instructions a converter may run for one value: plenty for formatting, and stops a runaway loop at once. */
export const CONVERTER_STEP_LIMIT = 200_000;

export type ConverterArg = { label: string; placeholder?: string; hint?: string };
export type BuiltInConverter = {
  name: string; label: string; group: 'Text' | 'Numbers' | 'Logic' | 'Colors' | 'Lists';
  description: string; args: ConverterArg[];
  run: (value: string, args: string[]) => string;
  /** Turns a converted value back into what it was converted from, where that can be done (see convertBack). */
  back?: (value: string, args: string[]) => string;
};

// ---- Helpers ----

const TRUE_WORDS = new Set(['true', 'yes', 'y', 'on', '1', 'visible', 'shown', 'show']);
const FALSE_WORDS = new Set(['false', 'no', 'n', 'off', '0', '', 'hidden', 'hide', 'none', 'nil']);
/** Reads text as true or false: true, yes, on, 1, visible…; false, no, off, 0, empty, hidden…; other text is true. */
export function truthy(value: string): boolean {
  const key = value.trim().toLowerCase();
  if (FALSE_WORDS.has(key)) return false;
  if (TRUE_WORDS.has(key)) return true;
  const number = Number(key);
  return Number.isFinite(number) ? number !== 0 : true;
}
/** Reads a number from text (a leading number, as in "12px"); undefined when there is none. */
export function numberOf(value: string): number | undefined {
  const match = /^\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)/i.exec(value.replace(/(\d),(?=\d{3}\b)/g, '$1'));
  if (!match) return undefined;
  const number = Number(match[1]);
  return Number.isFinite(number) ? number : undefined;
}
const integer = (text: string | undefined, fallback: number, min = 0, max = 20) => {
  const value = numberOf(text ?? '');
  return value === undefined ? fallback : Math.max(min, Math.min(max, Math.round(value)));
};
/** A number as text: rounded to `decimals` (trailing zeros kept when `fixed`), with a thousands separator. */
export function formatNumber(value: number, decimals: number, separator = '', fixed = true, point = '.'): string {
  const rounded = roundTo(value, decimals);
  const negative = rounded < 0 && rounded !== 0;
  let text = Math.abs(rounded).toFixed(decimals);
  if (!fixed && text.includes('.')) text = text.replace(/\.?0+$/, '');
  const [whole, fraction] = text.split('.');
  const grouped = separator ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, separator) : whole;
  return `${negative ? '-' : ''}${grouped}${fraction ? `${point}${fraction}` : ''}`;
}
// Rounds half away from zero at a number of decimals, without binary leftovers (1.005 → 1.01).
function roundTo(value: number, decimals: number) {
  const factor = 10 ** decimals;
  return Math.sign(value) * Math.round(Number((Math.abs(value) * factor).toPrecision(15))) / factor;
}
/** Plain text for a number: no exponent for everyday sizes, no floating-point noise (0.1 + 0.2 reads 0.3). */
export function plainNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toPrecision(12)));
}
const numeric = (run: (value: number, args: string[]) => number | string) => (value: string, args: string[]) => {
  const number = numberOf(value);
  if (number === undefined) return value;
  const result = run(number, args);
  return typeof result === 'number' ? plainNumber(result) : result;
};

function ordinal(value: number) {
  const n = Math.round(value), tens = Math.abs(n) % 100, ones = Math.abs(n) % 10;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ones === 1 ? 'st' : ones === 2 ? 'nd' : ones === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
}
function roman(value: number) {
  let n = Math.round(value);
  if (n <= 0 || n >= 4000) return plainNumber(value);
  const parts: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let text = '';
  for (const [size, letters] of parts) while (n >= size) { text += letters; n -= size; }
  return text;
}
const titleCase = (value: string) => value.toLowerCase().replace(/(^|[\s\-_/(["'])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
/** `key=value` pairs, separated by semicolons or new lines ("1=One; 2=Two"); keys compare trimmed and in any case. */
export function parsePairs(text: string): [string, string][] {
  return text.split(/[;\n]/).flatMap(part => {
    const at = part.indexOf('=');
    return at < 0 ? [] : [[part.slice(0, at).trim(), part.slice(at + 1).trim()] as [string, string]];
  });
}
const listOf = (value: string, separator: string | undefined) => value.split(separator || ',').map(item => item.trim()).filter(item => item !== '');

// ---- Colours ----

type Rgba = { r: number; g: number; b: number; a: number };
const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', orange: '#ffa500', purple: '#800080',
  pink: '#ffc0cb', brown: '#a52a2a', gray: '#808080', grey: '#808080', silver: '#c0c0c0', gold: '#ffd700', navy: '#000080', teal: '#008080',
  maroon: '#800000', olive: '#808000', lime: '#00ff00', aqua: '#00ffff', cyan: '#00ffff', fuchsia: '#ff00ff', magenta: '#ff00ff', transparent: '#00000000',
};
/** Reads #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba(), hsl()/hsla() and common colour names. */
export function parseColor(text: string): Rgba | undefined {
  const value = NAMED[text.trim().toLowerCase()] ?? text.trim();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value);
  if (hex) {
    const digits = hex[1].length <= 4 ? [...hex[1]].map(digit => digit + digit).join('') : hex[1];
    const channel = (index: number) => parseInt(digits.slice(index * 2, index * 2 + 2), 16);
    return { r: channel(0), g: channel(1), b: channel(2), a: digits.length === 8 ? channel(3) / 255 : 1 };
  }
  const functional = /^(rgba?|hsla?)\(\s*([^)]*)\)$/i.exec(value);
  if (!functional) return undefined;
  const parts = functional[2].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return undefined;
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
  if (functional[1].toLowerCase().startsWith('rgb')) {
    const channel = (part: string) => part.endsWith('%') ? parseFloat(part) * 2.55 : parseFloat(part);
    const [r, g, b] = parts.slice(0, 3).map(channel);
    return [r, g, b, alpha].every(Number.isFinite) ? clampColor({ r, g, b, a: alpha }) : undefined;
  }
  const [h, s, l] = [parseFloat(parts[0]), parseFloat(parts[1]) / 100, parseFloat(parts[2]) / 100];
  if (![h, s, l, alpha].every(Number.isFinite)) return undefined;
  return clampColor({ ...hslToRgb(h, s, l), a: alpha });
}
const clampColor = ({ r, g, b, a }: Rgba): Rgba => ({ r: Math.max(0, Math.min(255, r)), g: Math.max(0, Math.min(255, g)), b: Math.max(0, Math.min(255, b)), a: Math.max(0, Math.min(1, a)) });
function hslToRgb(h: number, s: number, l: number) {
  const k = (n: number) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 };
}
function rgbToHsl({ r, g, b }: Rgba) {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn), l = (max + min) / 2, d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === rn ? 60 * (((gn - bn) / d) % 6) : max === gn ? 60 * ((bn - rn) / d + 2) : 60 * ((rn - gn) / d + 4);
  return { h: (h + 360) % 360, s, l };
}
/** A colour as #rrggbb, or #rrggbbaa when it isn't opaque. */
export function colorHex({ r, g, b, a }: Rgba): string {
  const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}${a < 1 ? hex(a * 255) : ''}`;
}
const colorly = (run: (color: Rgba, args: string[]) => Rgba | string) => (value: string, args: string[]) => {
  const color = parseColor(value);
  if (!color) return value;
  const result = run(color, args);
  return typeof result === 'string' ? result : colorHex(clampColor(result));
};
const percentOf = (text: string | undefined, fallback: number) => Math.max(0, Math.min(100, numberOf(text ?? '') ?? fallback)) / 100;
const luminance = ({ r, g, b }: Rgba) => {
  const linear = (channel: number) => { const c = channel / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
};
const contrast = (a: Rgba, b: Rgba) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// ---- The built-in converters ----

const compare = (value: string, other: string) => {
  const a = numberOf(value), b = numberOf(other);
  return a !== undefined && b !== undefined && /^\s*[-+\d.]/.test(value) && /^\s*[-+\d.]/.test(other) ? a - b : value.trim().toLowerCase().localeCompare(other.trim().toLowerCase());
};
const answer = (yes: boolean) => yes ? 'true' : 'false';

/** A number typed in a field, read back without its formatting (thousands separators, a sign, an ordinal suffix…). */
const plain = (value: string, point = '.') => {
  const cleaned = value.trim().replace(new RegExp(`[^0-9${point === '.' ? '.' : point.replace(/[\\^\]-]/g, '\\$&')}eE+-]`, 'g'), '');
  const number = numberOf(point === '.' ? cleaned : cleaned.split(point).join('.'));
  return number === undefined ? value : plainNumber(number);
};
const unroman = (value: string) => {
  const digits: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }, letters = value.trim().toUpperCase();
  if (!/^[IVXLCDM]+$/.test(letters)) return plain(value);
  let total = 0;
  for (let i = 0; i < letters.length; i++) { const here = digits[letters[i]], next = digits[letters[i + 1]] ?? 0; total += here < next ? -here : here; }
  return String(total);
};
/** Takes off text a converter put around the value (the value as it is when it isn't there). */
const without = (value: string, before: string, after: string) =>
  value.length >= before.length + after.length && value.startsWith(before) && value.endsWith(after) ? value.slice(before.length, value.length - after.length) : value;

export const BUILT_IN_CONVERTERS: BuiltInConverter[] = [
  // Text
  { name: 'upper', label: 'Uppercase', group: 'Text', description: 'ALL CAPITALS.', args: [], run: value => value.toUpperCase() },
  { name: 'lower', label: 'Lowercase', group: 'Text', description: 'all small letters.', args: [], run: value => value.toLowerCase() },
  { name: 'title', label: 'Title case', group: 'Text', description: 'Every Word Starts With A Capital.', args: [], run: titleCase },
  { name: 'capitalize', label: 'Capitalize', group: 'Text', description: 'The first letter in capitals, the rest as it is.', args: [], run: value => value.replace(/^(\s*)(\p{L})/u, (_, space: string, letter: string) => space + letter.toUpperCase()) },
  { name: 'trim', label: 'Trim', group: 'Text', description: 'Removes spaces at the start and end.', args: [], run: value => value.trim() },
  { name: 'prefix', label: 'Prefix', group: 'Text', description: 'Puts text before the value (nothing when the value is empty).', args: [{ label: 'Text before', placeholder: '$' }], run: (value, [text = '']) => value === '' ? value : text + value, back: (value, [text = '']) => without(value, text, '') },
  { name: 'suffix', label: 'Suffix', group: 'Text', description: 'Puts text after the value (nothing when the value is empty).', args: [{ label: 'Text after', placeholder: ' HP' }], run: (value, [text = '']) => value === '' ? value : value + text, back: (value, [text = '']) => without(value, '', text) },
  { name: 'format', label: 'Format', group: 'Text', description: 'Writes the value into a pattern where {} stands for it.', args: [{ label: 'Pattern', placeholder: 'Costs {} gold' }], run: (value, [pattern = '{}']) => pattern.split('{}').join(value), back: (value, [pattern = '{}']) => { const [before, ...rest] = pattern.split('{}'); return rest.length === 1 ? without(value, before, rest[0]) : value; } },
  { name: 'replace', label: 'Replace', group: 'Text', description: 'Replaces every occurrence of some text.', args: [{ label: 'Find' }, { label: 'Replace with' }], run: (value, [find = '', replacement = '']) => find ? value.split(find).join(replacement) : value, back: (value, [find = '', replacement = '']) => find && replacement ? value.split(replacement).join(find) : value },
  { name: 'truncate', label: 'Truncate', group: 'Text', description: 'Shortens long text to a number of characters, ending it with an ellipsis.', args: [{ label: 'Characters', placeholder: '20' }, { label: 'Ending', placeholder: '…' }],
    run: (value, [length, ending]) => { const chars = [...value], max = integer(length, 20, 0, 10000), end = ending ?? '…'; return chars.length <= max ? value : chars.slice(0, Math.max(0, max - [...end].length)).join('') + end; } },
  { name: 'default', label: 'Default', group: 'Text', description: 'Uses other text when the value is empty.', args: [{ label: 'When empty', placeholder: '—' }], run: (value, [fallback = '']) => value.trim() === '' ? fallback : value },
  { name: 'repeat', label: 'Repeat', group: 'Text', description: 'Repeats some text as many times as the value says (pips, stars, hearts).', args: [{ label: 'Text', placeholder: '★' }, { label: 'Between', placeholder: '' }],
    run: (value, [text = '★', between = '']) => { const count = Math.max(0, Math.min(1000, Math.floor(numberOf(value) ?? 0))); return Array.from({ length: count }, () => text).join(between); } },
  { name: 'length', label: 'Length', group: 'Text', description: 'How many characters the value has.', args: [], run: value => String([...value].length) },
  // Numbers
  { name: 'number', label: 'Format number', group: 'Numbers', description: 'A number with a fixed number of decimals and an optional thousands separator, as in 1,234.50.',
    args: [{ label: 'Decimals', placeholder: '0' }, { label: 'Thousands separator', placeholder: ',' }, { label: 'Decimal point', placeholder: '.' }],
    run: numeric((value, [decimals, separator, point]) => formatNumber(value, integer(decimals, 0), separator ?? ',', true, point || '.')),
    back: (value, [, , point]) => plain(value, point || '.') },
  { name: 'percent', label: 'Percent', group: 'Numbers', description: 'A fraction as a percentage: 0.25 reads 25%. Say “no” to show a value that already counts in percent.',
    args: [{ label: 'Decimals', placeholder: '0' }, { label: 'Value is a fraction', placeholder: 'yes' }],
    run: numeric((value, [decimals, fraction]) => `${formatNumber(fraction !== undefined && fraction.trim() !== '' && !truthy(fraction) ? value : value * 100, integer(decimals, 0), '', false)}%`), back: (value, [, fraction]) => { const number = numberOf(plain(value)); return number === undefined ? value : plainNumber(fraction !== undefined && fraction.trim() !== '' && !truthy(fraction) ? number : number / 100); } },
  { name: 'round', label: 'Round', group: 'Numbers', description: 'Rounds to a number of decimals (half away from zero).', args: [{ label: 'Decimals', placeholder: '0' }], run: numeric((value, [decimals]) => roundTo(value, integer(decimals, 0))) },
  { name: 'floor', label: 'Round down', group: 'Numbers', description: 'The whole number at or below the value.', args: [], run: numeric(Math.floor) },
  { name: 'ceil', label: 'Round up', group: 'Numbers', description: 'The whole number at or above the value.', args: [], run: numeric(Math.ceil) },
  { name: 'abs', label: 'Absolute', group: 'Numbers', description: 'The value without its sign.', args: [], run: numeric(Math.abs) },
  { name: 'clamp', label: 'Clamp', group: 'Numbers', description: 'Keeps the value between a minimum and a maximum.', args: [{ label: 'Minimum', placeholder: '0' }, { label: 'Maximum', placeholder: '10' }],
    run: numeric((value, [min, max]) => Math.min(numberOf(max ?? '') ?? Infinity, Math.max(numberOf(min ?? '') ?? -Infinity, value))) },
  { name: 'add', label: 'Add', group: 'Numbers', description: 'Adds a number (a negative one subtracts).', args: [{ label: 'Amount', placeholder: '1' }], run: numeric((value, [amount]) => value + (numberOf(amount ?? '') ?? 0)), back: numeric((value, [amount]) => value - (numberOf(amount ?? '') ?? 0)) },
  { name: 'multiply', label: 'Multiply', group: 'Numbers', description: 'Multiplies by a number.', args: [{ label: 'Factor', placeholder: '2' }], run: numeric((value, [factor]) => value * (numberOf(factor ?? '') ?? 1)), back: numeric((value, [factor]) => { const by = numberOf(factor ?? '') ?? 1; return by ? value / by : value; }) },
  { name: 'divide', label: 'Divide', group: 'Numbers', description: 'Divides by a number (dividing by zero keeps the value).', args: [{ label: 'Divisor', placeholder: '2' }],
    run: numeric((value, [divisor]) => { const by = numberOf(divisor ?? '') ?? 1; return by ? value / by : value; }), back: numeric((value, [divisor]) => value * (numberOf(divisor ?? '') || 1)) },
  { name: 'scale', label: 'Map range', group: 'Numbers', description: 'Maps a value from one range onto another, such as 0–10 onto 0–200 for a bar’s width.',
    args: [{ label: 'From min', placeholder: '0' }, { label: 'From max', placeholder: '10' }, { label: 'To min', placeholder: '0' }, { label: 'To max', placeholder: '100' }],
    run: numeric((value, [a, b, c, d]) => {
      const fromMin = numberOf(a ?? '') ?? 0, fromMax = numberOf(b ?? '') ?? 1, toMin = numberOf(c ?? '') ?? 0, toMax = numberOf(d ?? '') ?? 1;
      return fromMax === fromMin ? toMin : toMin + (value - fromMin) * (toMax - toMin) / (fromMax - fromMin);
    }),
    back: numeric((value, [a, b, c, d]) => {
      const fromMin = numberOf(a ?? '') ?? 0, fromMax = numberOf(b ?? '') ?? 1, toMin = numberOf(c ?? '') ?? 0, toMax = numberOf(d ?? '') ?? 1;
      return toMax === toMin ? fromMin : fromMin + (value - toMin) * (fromMax - fromMin) / (toMax - toMin);
    }) },
  { name: 'signed', label: 'Signed', group: 'Numbers', description: 'Puts a plus sign before positive numbers: +2, 0, -1.', args: [], run: numeric(value => value > 0 ? `+${plainNumber(value)}` : plainNumber(value)), back: value => plain(value) },
  { name: 'ordinal', label: 'Ordinal', group: 'Numbers', description: '1st, 2nd, 3rd, 4th…', args: [], run: numeric(ordinal), back: value => plain(value) },
  { name: 'roman', label: 'Roman numerals', group: 'Numbers', description: 'I, II, III, IV… (1 to 3999).', args: [], run: numeric(roman), back: unroman },
  // Logic
  { name: 'equals', label: 'Equals', group: 'Logic', description: 'true when the value is this text or number (any case), false otherwise: for visibility and Yes/No.', args: [{ label: 'Value', placeholder: 'gold' }], run: (value, [other = '']) => answer(compare(value, other) === 0) },
  { name: 'notEquals', label: 'Not equal', group: 'Logic', description: 'true when the value isn’t this text or number.', args: [{ label: 'Value' }], run: (value, [other = '']) => answer(compare(value, other) !== 0) },
  { name: 'contains', label: 'Contains', group: 'Logic', description: 'true when the value contains this text (any case).', args: [{ label: 'Text' }], run: (value, [text = '']) => answer(value.toLowerCase().includes(text.toLowerCase())) },
  { name: 'greaterThan', label: 'Greater than', group: 'Logic', description: 'true when the value is more than a number.', args: [{ label: 'Number', placeholder: '0' }], run: (value, [other = '0']) => answer(compare(value, other) > 0) },
  { name: 'lessThan', label: 'Less than', group: 'Logic', description: 'true when the value is less than a number.', args: [{ label: 'Number', placeholder: '0' }], run: (value, [other = '0']) => answer(compare(value, other) < 0) },
  { name: 'between', label: 'Between', group: 'Logic', description: 'true when the value is from a minimum to a maximum, both included.', args: [{ label: 'Minimum' }, { label: 'Maximum' }],
    run: (value, [min = '', max = '']) => answer((min === '' || compare(value, min) >= 0) && (max === '' || compare(value, max) <= 0)) },
  { name: 'isEmpty', label: 'Is empty', group: 'Logic', description: 'true when the value is empty.', args: [], run: value => answer(value.trim() === '') },
  { name: 'notEmpty', label: 'Is not empty', group: 'Logic', description: 'true when the value has anything in it: show a layer only when a field is filled in.', args: [], run: value => answer(value.trim() !== '') },
  { name: 'not', label: 'Not', group: 'Logic', description: 'Turns true into false and false into true (yes, on, 1, visible… count as true).', args: [], run: value => answer(!truthy(value)), back: value => answer(!truthy(value)) },
  { name: 'boolText', label: 'True/false text', group: 'Logic', description: 'One text for true (yes, on, 1, visible…) and another for false (no, off, 0, empty…).',
    args: [{ label: 'When true', placeholder: 'Yes' }, { label: 'When false', placeholder: 'No' }], run: (value, [yes = 'Yes', no = 'No']) => truthy(value) ? yes : no, back: (value, [yes = 'Yes', no = 'No']) => compare(value, yes) === 0 ? 'true' : compare(value, no) === 0 ? 'false' : value },
  { name: 'map', label: 'Map / lookup', group: 'Logic', description: 'Looks the value up in key=value pairs (1=One; 2=Two), any case; the fallback, or the value itself, when it isn’t there.',
    args: [{ label: 'Pairs', placeholder: 'fire=#d9603b; water=#3b7bd9' }, { label: 'Fallback', placeholder: 'the value' }],
    run: (value, [pairs = '', fallback]) => {
      const key = value.trim().toLowerCase();
      const found = parsePairs(pairs).find(([name]) => name.toLowerCase() === key);
      return found ? found[1] : fallback !== undefined && fallback !== '' ? fallback : value;
    }, back: (value, [pairs = '']) => parsePairs(pairs).find(([, shown]) => shown.trim().toLowerCase() === value.trim().toLowerCase())?.[0] ?? value },
  // Colours
  { name: 'lighten', label: 'Lighten', group: 'Colors', description: 'Mixes the colour towards white by a percentage.', args: [{ label: 'Percent', placeholder: '20' }], run: colorly((color, [amount]) => mix(color, { r: 255, g: 255, b: 255, a: color.a }, percentOf(amount, 20))) },
  { name: 'darken', label: 'Darken', group: 'Colors', description: 'Mixes the colour towards black by a percentage.', args: [{ label: 'Percent', placeholder: '20' }], run: colorly((color, [amount]) => mix(color, { r: 0, g: 0, b: 0, a: color.a }, percentOf(amount, 20))) },
  { name: 'saturate', label: 'Saturate', group: 'Colors', description: 'Makes the colour more vivid (a negative percentage dulls it).', args: [{ label: 'Percent', placeholder: '20' }],
    run: colorly((color, [amount]) => { const hsl = rgbToHsl(color); return { ...hslToRgb(hsl.h, Math.max(0, Math.min(1, hsl.s + (numberOf(amount ?? '') ?? 20) / 100)), hsl.l), a: color.a }; }) },
  { name: 'grayscale', label: 'Grayscale', group: 'Colors', description: 'The colour without its hue.', args: [], run: colorly(color => { const gray = 0.299 * color.r + 0.587 * color.g + 0.114 * color.b; return { r: gray, g: gray, b: gray, a: color.a }; }) },
  { name: 'invert', label: 'Invert', group: 'Colors', description: 'The opposite colour.', args: [], run: colorly(color => ({ r: 255 - color.r, g: 255 - color.g, b: 255 - color.b, a: color.a })) },
  { name: 'alpha', label: 'Opacity', group: 'Colors', description: 'Sets how opaque the colour is, from 0 (clear) to 1 (solid).', args: [{ label: 'Opacity', placeholder: '0.5' }], run: colorly((color, [opacity]) => ({ ...color, a: Math.max(0, Math.min(1, numberOf(opacity ?? '') ?? 1)) })) },
  { name: 'mix', label: 'Mix', group: 'Colors', description: 'Mixes in another colour by a percentage.', args: [{ label: 'Color', placeholder: '#ffffff' }, { label: 'Percent', placeholder: '50' }],
    run: colorly((color, [other = '', amount]) => { const target = parseColor(other); return target ? mix(color, target, percentOf(amount, 50)) : color; }) },
  { name: 'contrastText', label: 'Readable text color', group: 'Colors', description: 'Whichever of two colours reads better on the value’s colour: for text on a bound background.',
    args: [{ label: 'Dark', placeholder: '#1f2a24' }, { label: 'Light', placeholder: '#ffffff' }],
    run: colorly((color, [dark = '#1f2a24', light = '#ffffff']) => {
      const darkColor = parseColor(dark) ?? { r: 0, g: 0, b: 0, a: 1 }, lightColor = parseColor(light) ?? { r: 255, g: 255, b: 255, a: 1 };
      return contrast(color, darkColor) >= contrast(color, lightColor) ? dark || '#1f2a24' : light || '#ffffff';
    }) },
  // Lists
  { name: 'item', label: 'List item', group: 'Lists', description: 'One item of a list such as “red, green, blue”, from 1 (negative counts from the end).', args: [{ label: 'Position', placeholder: '1' }, { label: 'Separator', placeholder: ',' }],
    run: (value, [position, separator]) => { const items = listOf(value, separator), at = integer(position, 1, -10000, 10000); return (at < 0 ? items[items.length + at] : items[at - 1]) ?? ''; } },
  { name: 'count', label: 'List count', group: 'Lists', description: 'How many items a list such as “red, green, blue” has.', args: [{ label: 'Separator', placeholder: ',' }], run: (value, [separator]) => String(listOf(value, separator).length) },
];
function mix(a: Rgba, b: Rgba, amount: number): Rgba {
  return { r: a.r + (b.r - a.r) * amount, g: a.g + (b.g - a.g) * amount, b: a.b + (b.b - a.b) * amount, a: a.a + (b.a - a.a) * amount };
}
const builtIns = new Map(BUILT_IN_CONVERTERS.map(converter => [converter.name, converter]));
export const builtInConverter = (name: string) => builtIns.get(name);
export const isBuiltInConverter = (name: string) => builtIns.has(name);

// ---- Running converters ----

export type ConversionResult = { value: string; error?: string };
const MAX_CACHE = 5000;
const cache = new Map<string, ConversionResult>();

/**
 * Runs a value through a binding's converters, in order. A converter that fails (an error in a project's own converter,
 * or a name no converter has) leaves the value as it was and reports why; later steps still run on it.
 */
export function convert(value: string, steps: readonly ConverterStep[] | undefined, custom: readonly Pick<Converter, 'name' | 'source'>[] = []): ConversionResult {
  let current = value, error: string | undefined;
  for (const step of steps ?? []) {
    const builtIn = builtIns.get(step.name);
    if (builtIn) { current = builtIn.run(current, step.args); continue; }
    const own = custom.find(converter => converter.name === step.name);
    if (!own) { error ??= `There is no converter called ${step.name}.`; continue; }
    const result = runCustomConverter(own.source, current, step.args, own.name);
    if (result.error) error ??= result.error; else current = result.value;
  }
  return error ? { value: current, error } : { value: current };
}

/**
 * Runs a value back through a binding's converters, last first, for bindings that write to their source (an input
 * field's text going to memory). Converters that can't be undone pass the value on unchanged (see the module comment).
 */
export function convertBack(value: string, steps: readonly ConverterStep[] | undefined, custom: readonly Pick<Converter, 'name' | 'source'>[] = []): ConversionResult {
  let current = value, error: string | undefined;
  for (const step of [...steps ?? []].reverse()) {
    const builtIn = builtIns.get(step.name);
    if (builtIn) { if (builtIn.back) current = builtIn.back(current, step.args); continue; }
    const own = custom.find(converter => converter.name === step.name);
    if (!own) { error ??= `There is no converter called ${step.name}.`; continue; }
    if (!readsBack(own.source)) continue;
    const result = runCustomConverter(own.source, current, step.args, own.name, true);
    if (result.error) error ??= result.error; else current = result.value;
  }
  return error ? { value: current, error } : { value: current };
}
/** Whether a project's own converter handles writing back (it reads `back`); others pass the value on when it does. */
export const readsBack = (source: string) => /\bback\b/.test(source.replace(/--[^\n]*/g, ''));

/** Runs a project's own converter (a Lua function body) on a value, remembering the result; `back` when writing back. */
export function runCustomConverter(source: string, value: string, args: readonly string[] = [], name = 'converter', back = false): ConversionResult {
  const key = `${back ? 'back' : ''}\u0000${source}\u0000${value}\u0000${args.join('\u0001')}`;
  const known = cache.get(key);
  if (known) return known;
  const result = runLua(source, value, args, name, back);
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
}

class ConverterError extends Error {}

function runLua(source: string, value: string, args: readonly string[], name: string, back = false): ConversionResult {
  const L: LuaState = lauxlib.luaL_newstate();
  const library = (library: string, open: LuaCFunction) => { lauxlib.luaL_requiref(L, to_luastring(library), open, 1); lua.lua_pop(L, 1); };
  library('_G', luaopen_base); library('table', luaopen_table); library('string', luaopen_string); library('math', luaopen_math); library('utf8', luaopen_utf8);
  lua.lua_atnativeerror(L, L => {
    const error = lua.lua_touserdata(L, -1);
    lua.lua_pushstring(L, to_luastring(error instanceof Error ? error.message : String(error)));
    return 1;
  });
  let steps = 0;
  lua.lua_sethook(L, () => {
    steps += 1000;
    if (steps > CONVERTER_STEP_LIMIT) throw new ConverterError(`${name} ran too long (an endless loop?) and was stopped.`);
  }, lua.LUA_MASKCOUNT, 1000);
  // No way out of the sandbox, and nothing that differs between runs or machines.
  for (const global of ['dofile', 'loadfile', 'load', 'loadstring', 'collectgarbage', 'require', 'print']) { lua.lua_pushnil(L); lua.lua_setglobal(L, to_luastring(global)); }
  lua.lua_getglobal(L, to_luastring('math'));
  for (const field of ['random', 'randomseed']) { lua.lua_pushnil(L); lua.lua_setfield(L, -2, to_luastring(field)); }
  lua.lua_pop(L, 1);
  // The body sees `value`, `args` (a list) and `back` (true when writing back to the source), and `...` as (value, arg1,
  // arg2…); the prefix keeps its line numbers.
  const chunk = `local value = ...; local args = { select(2, ...) }; local back = ${back}; ${source}`;
  try {
    if (lauxlib.luaL_loadbufferx(L, to_luastring(chunk), null, to_luastring(`=${name}`), to_luastring('t')) !== lua.LUA_OK) return { value, error: lua.lua_tojsstring(L, -1) };
    lua.lua_pushstring(L, to_luastring(value));
    for (const arg of args) lua.lua_pushstring(L, to_luastring(arg));
    if (lua.lua_pcall(L, 1 + args.length, 1, 0) !== lua.LUA_OK) {
      if (lua.lua_type(L, -1) !== lua.LUA_TSTRING) lauxlib.luaL_tolstring(L, -1);
      return { value, error: lua.lua_tojsstring(L, -1) };
    }
    switch (lua.lua_type(L, -1)) {
      case lua.LUA_TNIL: return { value: '' };
      case lua.LUA_TBOOLEAN: return { value: lua.lua_toboolean(L, -1) ? 'true' : 'false' };
      case lua.LUA_TNUMBER: return { value: plainNumber(lua.lua_tonumber(L, -1)) };
      case lua.LUA_TSTRING: return { value: lua.lua_tojsstring(L, -1).slice(0, 10_000) };
      default: return { value, error: `${name} should return text, a number or true/false.` };
    }
  } catch (error) {
    return { value, error: error instanceof Error ? error.message : String(error) };
  }
}

/** The Lua a new converter starts with. */
export const NEW_CONVERTER_SOURCE = `-- value is the bound text; args holds the binding's arguments.
-- Return what the layer should use: text, a number or true/false.
-- back is true when a two-way binding writes a value back to its source
-- (an input field's text going to memory): return the source's value then.
local n = tonumber(value) or 0
if back then return n / 2 end
return n * 2
`;
