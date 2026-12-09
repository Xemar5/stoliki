/**
 * Layer bindings: any property of a design layer (text, colours, sizes, positions, visibility, pictures…) can take its
 * value from the component's data instead of the designer. A binding is text with `{{column}}` (or `{{memory.path}}`)
 * placeholders, filled in from the piece's data row, then run through converters (src/converters.ts), whose arguments
 * can have placeholders too (Equals {{other}}), filled from the same row. The layer's own
 * value stays as the fallback: a bound value that doesn't fit the property (a word or nothing where a number, colour or
 * choice belongs) leaves the layer's own value in place; numbers are clamped to the property's limits. Text properties
 * take any value, empty included, and true/false ones read words (yes, on, 1, visible… or no, off, 0, empty…).
 *
 * A binding's `mode` says which way values flow, as in data binding elsewhere (WPF, Unity UI Toolkit): one way (the
 * default) from the source to the layer; two way, where what a player types into an input field's text also goes back
 * to the source; or one way to source, where the layer keeps its own value and only sends it to the source. Values go
 * back through the converters run backwards (convertBack) into a memory placeholder: `{{memory.path}}`, or the piece's
 * own `{{piece.path}}` (see sourceOf). Data columns are the design's, so they only ever flow to the layer.
 */
import { z } from 'zod';
import { convert, convertBack, converterStepSchema, numberOf, truthy, type Converter, type ConverterStep } from './converters';
import type { Component, DesignNode } from './domain';
import { normalizeTags } from './tags';

type Kind = 'number' | 'integer' | 'color' | 'text' | 'boolean' | 'enum' | 'tags';
export type BindableProperty = {
  key: string; label: string; kind: Kind; section: string;
  /** The layer types that have it (all when absent). */
  types?: DesignNode['type'][];
  min?: number; max?: number;
  /** Shown and bound in percent, stored as a fraction (image scale). */
  percent?: boolean;
  /** Allowed values, and words that mean them (as in "left" for start). */
  options?: readonly string[]; aliases?: Record<string, string>;
};

const MAX = 100_000;
/** domain's PIVOT_LIMIT (this module only imports types from domain, which imports it). */
const PIVOT = 100;
const align = { left: 'start', right: 'end', middle: 'center', centre: 'center', top: 'start', bottom: 'end' };
/** Every layer property a binding can set, by section of the designer's Design panel. */
const SIZING_ALIASES = { fit: 'hug', auto: 'hug', content: 'hug', stretch: 'fill', fixed: 'fixed' };

export const BINDABLE_PROPERTIES: readonly BindableProperty[] = [
  { key: 'x', label: 'X', kind: 'number', section: 'Position and size', min: -10 * MAX, max: 10 * MAX },
  { key: 'y', label: 'Y', kind: 'number', section: 'Position and size', min: -10 * MAX, max: 10 * MAX },
  { key: 'width', label: 'Width', kind: 'number', section: 'Position and size', min: 1, max: MAX },
  { key: 'height', label: 'Height', kind: 'number', section: 'Position and size', min: 1, max: MAX },
  { key: 'rotation', label: 'Rotation', kind: 'number', section: 'Position and size', min: -36000, max: 36000 },
  { key: 'pivotX', label: 'Pivot X', kind: 'number', section: 'Position and size', min: -PIVOT, max: PIVOT },
  { key: 'pivotY', label: 'Pivot Y', kind: 'number', section: 'Position and size', min: -PIVOT, max: PIVOT },
  { key: 'marginTop', label: 'Margin top', kind: 'number', section: 'Position and size', min: 0, max: MAX },
  { key: 'marginRight', label: 'Margin right', kind: 'number', section: 'Position and size', min: 0, max: MAX },
  { key: 'marginBottom', label: 'Margin bottom', kind: 'number', section: 'Position and size', min: 0, max: MAX },
  { key: 'marginLeft', label: 'Margin left', kind: 'number', section: 'Position and size', min: 0, max: MAX },
  { key: 'radius', label: 'Corner radius', kind: 'number', section: 'Position and size', types: ['frame', 'shape'], min: 0, max: MAX },
  // Sizing a layer can't use (see layoutRules' sizingOf) falls back as it does when chosen directly.
  { key: 'widthMode', label: 'Width sizing', kind: 'enum', section: 'Position and size', options: ['fixed', 'hug', 'fill'], aliases: SIZING_ALIASES },
  { key: 'heightMode', label: 'Height sizing', kind: 'enum', section: 'Position and size', options: ['fixed', 'hug', 'fill'], aliases: SIZING_ALIASES },
  // Bound beside the eye button; a condition such as "only for fern cards" is this binding with a converter (visibleWhen).
  { key: 'visible', label: 'Visible', kind: 'boolean', section: 'Visibility' },
  { key: 'layout', label: 'Child layout', kind: 'enum', section: 'Layout', types: ['frame'], options: ['absolute', 'row', 'column'], aliases: { horizontal: 'row', vertical: 'column', none: 'absolute' } },
  { key: 'gap', label: 'Gap', kind: 'number', section: 'Layout', types: ['frame'], min: 0, max: 200 },
  { key: 'wrap', label: 'Wrap children', kind: 'boolean', section: 'Layout', types: ['frame'] },
  { key: 'paddingTop', label: 'Padding top', kind: 'number', section: 'Layout', types: ['frame'], min: 0, max: 200 },
  { key: 'paddingRight', label: 'Padding right', kind: 'number', section: 'Layout', types: ['frame'], min: 0, max: 200 },
  { key: 'paddingBottom', label: 'Padding bottom', kind: 'number', section: 'Layout', types: ['frame'], min: 0, max: 200 },
  { key: 'paddingLeft', label: 'Padding left', kind: 'number', section: 'Layout', types: ['frame'], min: 0, max: 200 },
  { key: 'text', label: 'Text', kind: 'text', section: 'Text', types: ['text'] },
  { key: 'font', label: 'Font', kind: 'text', section: 'Typography', types: ['text'] },
  { key: 'fontSize', label: 'Font size', kind: 'number', section: 'Typography', types: ['text'], min: 4, max: 10_000 },
  { key: 'autoFontSize', label: 'Auto font size', kind: 'boolean', section: 'Typography', types: ['text'] },
  { key: 'minFontSize', label: 'Min font size', kind: 'number', section: 'Typography', types: ['text'], min: 4, max: 10_000 },
  { key: 'fontWeight', label: 'Weight', kind: 'integer', section: 'Typography', types: ['text'], min: 100, max: 900 },
  { key: 'lineHeight', label: 'Line height', kind: 'number', section: 'Typography', types: ['text'], min: .5, max: 5 },
  { key: 'letterSpacing', label: 'Letter spacing', kind: 'number', section: 'Typography', types: ['text'], min: -50, max: 200 },
  { key: 'italic', label: 'Italic', kind: 'boolean', section: 'Typography', types: ['text'] },
  { key: 'textDecoration', label: 'Decoration', kind: 'enum', section: 'Typography', types: ['text'], options: ['none', 'underline', 'line-through'], aliases: { strikethrough: 'line-through', strike: 'line-through' } },
  { key: 'textTransform', label: 'Case', kind: 'enum', section: 'Typography', types: ['text'], options: ['none', 'uppercase', 'lowercase', 'capitalize'], aliases: { upper: 'uppercase', lower: 'lowercase', title: 'capitalize' } },
  { key: 'align', label: 'Alignment', kind: 'enum', section: 'Typography', types: ['text', 'frame'], options: ['start', 'center', 'end', 'justify'], aliases: align },
  { key: 'verticalAlign', label: 'Vertical alignment', kind: 'enum', section: 'Typography', types: ['text'], options: ['start', 'center', 'end'], aliases: align },
  { key: 'color', label: 'Text color', kind: 'color', section: 'Typography', types: ['text'] },
  { key: 'text', label: 'Image URL or texture name', kind: 'text', section: 'Image', types: ['image'] },
  { key: 'pdfPage', label: 'PDF page', kind: 'text', section: 'Image', types: ['image'] },
  { key: 'snapshot', label: 'Snapshot', kind: 'text', section: 'Image', types: ['image'] },
  { key: 'imageFit', label: 'Picture fit', kind: 'enum', section: 'Image', types: ['image'], options: ['cover', 'contain', 'stretch', 'original', 'tile'], aliases: { fill: 'cover', crop: 'cover', fit: 'contain', inside: 'contain' } },
  { key: 'imageOffsetX', label: 'Picture X', kind: 'number', section: 'Image', types: ['image'], min: -50 * MAX, max: 50 * MAX },
  { key: 'imageOffsetY', label: 'Picture Y', kind: 'number', section: 'Image', types: ['image'], min: -50 * MAX, max: 50 * MAX },
  { key: 'imageScaleX', label: 'Picture scale X %', kind: 'number', section: 'Image', types: ['image'], min: 1, max: 10000, percent: true },
  { key: 'imageScaleY', label: 'Picture scale Y %', kind: 'number', section: 'Image', types: ['image'], min: 1, max: 10000, percent: true },
  { key: 'imageRotation', label: 'Picture rotation', kind: 'number', section: 'Image', types: ['image'], min: -360, max: 360 },
  { key: 'shapeKind', label: 'Vector shape', kind: 'enum', section: 'Shape', types: ['shape'], options: ['rectangle', 'ellipse', 'polygon', 'star'], aliases: { circle: 'ellipse', oval: 'ellipse', square: 'rectangle', rect: 'rectangle' } },
  { key: 'sides', label: 'Sides / points', kind: 'integer', section: 'Shape', types: ['shape'], min: 3, max: 100 },
  { key: 'innerRadius', label: 'Inner radius ratio', kind: 'number', section: 'Shape', types: ['shape'], min: .05, max: .95 },
  { key: 'pathClosed', label: 'Closed path', kind: 'boolean', section: 'Shape', types: ['shape'] },
  { key: 'compoundOperation', label: 'Boolean operation', kind: 'enum', section: 'Shape', types: ['compound'], options: ['union', 'subtract', 'intersect', 'exclude'] },
  // The component a linked layer shows, by name (or id); one that doesn't exist leaves the layer's own choice.
  { key: 'componentId', label: 'Linked component (name)', kind: 'text', section: 'Linked component', types: ['component'] },
  { key: 'nestedFit', label: 'Nested fitting', kind: 'enum', section: 'Linked component', types: ['component'], options: ['stretch', 'contain', 'cover'] },
  { key: 'dataSource', label: 'Nested data', kind: 'enum', section: 'Linked component', types: ['component'], options: ['inherit', 'row', 'field'], aliases: { parent: 'inherit', own: 'row' } },
  { key: 'dataRow', label: 'Own row', kind: 'integer', section: 'Linked component', types: ['component'], min: 0, max: 9999 },
  { key: 'dataField', label: 'Parent CSV field', kind: 'text', section: 'Linked component', types: ['component'] },
  { key: 'fill', label: 'Fill color', kind: 'color', section: 'Fill' },
  { key: 'opacity', label: 'Opacity', kind: 'number', section: 'Fill', min: 0, max: 1 },
  { key: 'stroke', label: 'Stroke color', kind: 'color', section: 'Stroke', types: ['shape', 'compound'] },
  { key: 'strokeWidth', label: 'Stroke weight', kind: 'number', section: 'Stroke', types: ['shape', 'compound'], min: 0, max: 200 },
  { key: 'strokeAlign', label: 'Stroke alignment', kind: 'enum', section: 'Stroke', types: ['shape', 'compound'], options: ['center', 'inside', 'outside'],
    aliases: { centre: 'center', centered: 'center', centred: 'center', middle: 'center', inner: 'inside', in: 'inside', outer: 'outside', out: 'outside' } },
  { key: 'textStroke', label: 'Outline color', kind: 'color', section: 'Effects', types: ['text'] },
  { key: 'textStrokeWidth', label: 'Outline width', kind: 'number', section: 'Effects', types: ['text'], min: 0, max: 50 },
  { key: 'textShadow', label: 'Shadow color', kind: 'color', section: 'Effects', types: ['text'] },
  { key: 'textShadowX', label: 'Shadow X', kind: 'number', section: 'Effects', types: ['text'], min: -200, max: 200 },
  { key: 'textShadowY', label: 'Shadow Y', kind: 'number', section: 'Effects', types: ['text'], min: -200, max: 200 },
  { key: 'textShadowBlur', label: 'Shadow blur', kind: 'number', section: 'Effects', types: ['text'], min: 0, max: 200 },
];
export const BINDABLE_KEYS = [...new Set(BINDABLE_PROPERTIES.map(property => property.key))] as [string, ...string[]];
export type BindableKey = typeof BINDABLE_KEYS[number];

/** The properties a layer of this type can bind (the image layer's `text` is its picture's address or name). */
export const bindableFor = (type: DesignNode['type']) => BINDABLE_PROPERTIES.filter(property => !property.types || property.types.includes(type));
export const bindableProperty = (type: DesignNode['type'], key: string) => bindableFor(type).find(property => property.key === key);

/** Which way a binding's values flow (see the module comment); one way when absent. */
export const BINDING_MODES = [
  { mode: 'oneWay', label: 'One way', hint: 'From the source to the layer (the usual binding).' },
  { mode: 'twoWay', label: 'Two way', hint: 'From the source to the layer, and what players type into an input field back to the source.' },
  { mode: 'oneWayToSource', label: 'One way to source', hint: 'The layer keeps its own value; what players type into an input field goes to the source.' },
] as const;
export type BindingMode = typeof BINDING_MODES[number]['mode'];

/** A layer property's binding: text with {{column}} placeholders, the converters its value runs through, and its direction. */
export const bindingSchema = z.object({
  value: z.string().max(10_000),
  converters: z.array(converterStepSchema).max(8).optional(),
  mode: z.enum(['oneWay', 'twoWay', 'oneWayToSource']).optional(),
});
export type Binding = z.infer<typeof bindingSchema>;
export const bindingMode = (binding: Pick<Binding, 'mode'> | undefined): BindingMode => binding?.mode ?? 'oneWay';
/** Whether a binding sets its layer's value (one way and two way do; one way to source leaves the layer its own). */
export const bindsToLayer = (binding: Pick<Binding, 'mode'> | undefined) => !!binding && bindingMode(binding) !== 'oneWayToSource';
/** Whether a binding sends values back to its source (two way, one way to source). */
export const bindsToSource = (binding: Pick<Binding, 'mode'> | undefined) => !!binding && bindingMode(binding) !== 'oneWay';

/**
 * Where a binding that writes back puts its value: the memory path of its one placeholder, `{{memory.a.b}}` (list
 * positions as numbers, from 1) or the piece's own `{{piece.a}}` (under memory.pieces[piece]). Undefined when its value
 * is anything else (text around the placeholder, a data column, several placeholders), which can't be written back.
 */
export function sourceOf(binding: Pick<Binding, 'value'>, piece?: string): (string | number)[] | undefined {
  const match = /^\s*\{\{\s*(memory|piece)((?:\.[^{}.\s]+)*)\s*\}\}\s*$/.exec(binding.value);
  if (!match) return undefined;
  const keys = match[2].split('.').slice(1).map(key => /^[1-9]\d*$/.test(key) ? Number(key) : key);
  if (match[1] === 'memory') return keys.length && typeof keys[0] === 'string' ? keys : undefined;
  return piece ? ['pieces', piece, ...keys] : undefined;
}
/** The source value a layer's value turns into on its way back: its converters run backwards. */
export const bindingSourceValue = (binding: Binding, value: string, custom?: readonly Pick<Converter, 'name' | 'source'>[]) =>
  convertBack(value, binding.converters as ConverterStep[] | undefined, custom);
/** Older saves' visibility rule, which a layer's schema still reads (and turns into a Visible binding: withoutVisibilityRule). */
export const LEGACY_VISIBILITY_KEYS = ['visibilityField', 'visibilityValue'] as const;
export const layerBindingsSchema = z.partialRecord(z.enum([...BINDABLE_KEYS, ...LEGACY_VISIBILITY_KEYS]), bindingSchema);
export type LayerBindings = z.infer<typeof layerBindingsSchema>;

/**
 * Fills a binding's placeholders from a data row (`{{name}}`; a missing field reads as empty), in its value and its
 * converters' arguments, then runs its converters.
 */
export function bindingValue(binding: Binding, data: Record<string, string>, custom?: readonly Pick<Converter, 'name' | 'source'>[]) {
  const fill = (text: string) => text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, key: string) => data[key] ?? '');
  const steps = (binding.converters as ConverterStep[] | undefined)?.map(step => step.args.some(arg => arg.includes('{{')) ? { ...step, args: step.args.map(fill) } : step);
  return convert(fill(binding.value), steps, custom);
}

/**
 * A Visible binding that shows a layer only while something equals a value (the Equals converter: any case, numbers by
 * value): `field` is a data column or memory.path, or text with placeholders such as {{kind}}:{{rarity}}; `value` can
 * have placeholders too.
 */
export const visibleWhen = (field: string, value: string): Binding =>
  ({ value: field.includes('{{') ? field : `{{${field.trim()}}}`, converters: [{ name: 'equals', args: [value] }] });

/**
 * Older saves had a visibility rule beside Visible: a field (or text with placeholders) that had to equal a value, each
 * possibly bound. It's a Visible binding now (visibleWhen, with a bound side's text in its place). When Visible was
 * bound as well, both had to allow the layer, so the binding keeps Visible's own and goes on: its converters, then
 * True/false text turning true into the rule's field and false into something the value can't equal, then Equals.
 */
export function withoutVisibilityRule<T extends { visibilityField?: string; visibilityValue?: string; bindings?: LayerBindings }>(node: T): Omit<T, typeof LEGACY_VISIBILITY_KEYS[number]> {
  const { visibilityField, visibilityValue, ...rest } = node;
  if (visibilityField === undefined && visibilityValue === undefined && !node.bindings?.visibilityField && !node.bindings?.visibilityValue) return node;
  const { visibilityField: boundField, visibilityValue: boundValue, ...bindings } = node.bindings ?? {};
  // Within the binding limits (a value of 10,000 characters, arguments of 2,000).
  const field = (boundField?.value ?? visibilityField ?? '').slice(0, 9_990), value = (boundValue?.value ?? visibilityValue ?? '').slice(0, 2_000);
  let visible = bindings.visible;
  if (field.trim()) {
    const rule = visibleWhen(field, value), own = visible?.converters ?? [];
    if (!visible) visible = rule;
    else if (own.length <= 6) visible = { ...visible, converters: [...own, { name: 'boolText', args: [rule.value.slice(0, 2_000), value.trim() ? '' : 'false'] }, ...rule.converters!] };
  }
  const next: LayerBindings = visible ? { ...bindings, visible } : bindings;
  return Object.keys(next).length ? { ...rest, bindings: next } : { ...rest, bindings: undefined };
}

const SAFE_COLOR = /^[#(),.%\s\w-]{1,80}$/;
/**
 * What a bound text means for a property: a number (clamped to its limits), a colour, true/false, one of its choices,
 * or text. Undefined when it doesn't fit (the layer then keeps its own value).
 */
export function propertyValue(property: BindableProperty, text: string): unknown {
  const trimmed = text.trim();
  switch (property.kind) {
    case 'number': case 'integer': {
      let number = property.key === 'fontWeight' ? fontWeight(trimmed) : numberOf(trimmed);
      if (number === undefined) return undefined;
      if (property.percent) number /= 100;
      const min = property.percent ? (property.min ?? 0) / 100 : property.min ?? -Infinity, max = property.percent ? (property.max ?? 0) / 100 : property.max ?? Infinity;
      number = Math.max(min, Math.min(max, number));
      return property.kind === 'integer' ? Math.round(number) : number;
    }
    case 'boolean': return truthy(trimmed);
    case 'color': return trimmed && SAFE_COLOR.test(trimmed) ? trimmed : undefined;
    case 'enum': {
      const key = trimmed.toLowerCase(), value = property.aliases?.[key] ?? key;
      return property.options?.includes(value) ? value : undefined;
    }
    // A list of tags, separated by commas (or semicolons).
    case 'tags': return normalizeTags(trimmed.split(/[,;]/)).slice(0, 50);
    default: return text;
  }
}
const WEIGHTS: Record<string, number> = { thin: 100, hairline: 100, extralight: 200, light: 300, normal: 400, regular: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900, heavy: 900 };
function fontWeight(text: string) {
  const named = WEIGHTS[text.toLowerCase().replace(/[\s-]/g, '')];
  return named ?? numberOf(text);
}

/**
 * The layer as its data shows it: each bound property set from its binding, where the bound value fits. Returns the
 * layer itself when it has no bindings (so memoized faces don't re-render).
 */
export function applyBindings(node: DesignNode, data: Record<string, string>, custom?: readonly Pick<Converter, 'name' | 'source'>[]): DesignNode {
  const bindings = node.bindings;
  if (!bindings) return node;
  let bound: DesignNode | undefined;
  for (const [key, binding] of Object.entries(bindings)) {
    if (!bindsToLayer(binding)) continue;
    const property = bindableProperty(node.type, key);
    if (!property) continue;
    const value = propertyValue(property, bindingValue(binding!, data, custom).value);
    if (value === undefined) continue;
    bound ??= { ...node };
    (bound as Record<string, unknown>)[key] = value;
  }
  return bound ?? node;
}

/**
 * Every component setting a binding can set, by where the designer shows it: the component's background (Design tab,
 * no layer selected) and its Behavior tab, input field, popup and tooltip settings. Keys with a dot set one setting of
 * a group (input.placeholder sets component.input.placeholder). Each piece works them out from its own data row, the
 * scripts' memory and its own memory ({{piece.…}}), and the table's rules use what they give for that piece.
 */
export const COMPONENT_BINDABLE_PROPERTIES: readonly BindableProperty[] = [
  { key: 'color', label: 'Component background', kind: 'color', section: 'Component' },
  { key: 'flippable', label: 'Flippable', kind: 'boolean', section: 'Behavior' },
  { key: 'hand', label: 'Can be put in hand', kind: 'boolean', section: 'Behavior' },
  { key: 'hideInHand', label: 'Hide front in hand', kind: 'boolean', section: 'Behavior' },
  { key: 'stackable', label: 'Can be stacked', kind: 'boolean', section: 'Behavior' },
  { key: 'stackTags', label: 'Stack tags', kind: 'tags', section: 'Behavior' },
  { key: 'shufflable', label: 'Shufflable', kind: 'boolean', section: 'Behavior' },
  { key: 'previewWhenLocked', label: 'Preview when locked', kind: 'boolean', section: 'Behavior' },
  { key: 'rotationStep', label: 'Rotation step (°)', kind: 'integer', section: 'Behavior', min: 1, max: 180 },
  { key: 'action', label: 'Script action', kind: 'text', section: 'Behavior' },
  { key: 'snapToGrid', label: 'Can snap to grids', kind: 'boolean', section: 'Behavior' },
  { key: 'gridTags', label: 'Grid tags', kind: 'tags', section: 'Behavior' },
  { key: 'tooltip.popup', label: 'Hover tooltip popup', kind: 'text', section: 'Hover tooltip' },
  { key: 'tooltip.delay', label: 'Hover tooltip delay (ms)', kind: 'integer', section: 'Hover tooltip', min: 0, max: 5000 },
  { key: 'tooltip.flipped', label: 'Hover tooltip when flipped', kind: 'boolean', section: 'Hover tooltip' },
  { key: 'input.placeholder', label: 'Placeholder', kind: 'text', section: 'Input field' },
  // inputFields' INPUT_ACCEPT_KEYS (this module can't import it: it imports this one).
  { key: 'input.accept', label: 'Accepts', kind: 'enum', section: 'Input field', options: ['text', 'integer', 'decimal', 'letters', 'alphanumeric', 'email', 'custom'],
    aliases: { number: 'integer', whole: 'integer', float: 'decimal', alpha: 'letters' } },
  { key: 'input.characters', label: 'Also allowed characters', kind: 'text', section: 'Input field' },
  { key: 'input.pattern', label: 'Pattern', kind: 'text', section: 'Input field' },
  { key: 'input.maxLength', label: 'Maximum length', kind: 'integer', section: 'Input field', min: 1, max: 10_000 },
  { key: 'input.multiline', label: 'Multiline', kind: 'boolean', section: 'Input field' },
  { key: 'input.delayed', label: 'Apply when submitted', kind: 'boolean', section: 'Input field' },
  { key: 'popup.layout', label: 'Placement', kind: 'enum', section: 'Popup', options: ['layout', 'fixed'] },
  // popups' POPUP_ANCHORS.
  { key: 'popup.anchor', label: 'Anchor', kind: 'enum', section: 'Popup', options: ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'],
    aliases: { centre: 'center', middle: 'center' } },
  { key: 'popup.margin', label: 'Margin', kind: 'number', section: 'Popup', min: 0, max: 2000 },
  { key: 'popup.fit', label: 'Fit', kind: 'enum', section: 'Popup', options: ['none', 'shrink', 'fill'] },
  { key: 'popup.x', label: 'X', kind: 'number', section: 'Popup', min: -10000, max: 10000 },
  { key: 'popup.y', label: 'Y', kind: 'number', section: 'Popup', min: -10000, max: 10000 },
  { key: 'popup.scale', label: 'Scale', kind: 'number', section: 'Popup', min: .1, max: 10 },
  { key: 'popup.blur', label: 'Blur the table', kind: 'boolean', section: 'Popup' },
  { key: 'popup.draggable', label: 'Draggable', kind: 'boolean', section: 'Popup' },
  { key: 'popup.closable', label: 'Closable', kind: 'boolean', section: 'Popup' },
  { key: 'popup.dismiss', label: 'Closing closes it for', kind: 'enum', section: 'Popup', options: ['each', 'all'] },
  { key: 'popup.duration', label: 'Closes by itself after (s)', kind: 'number', section: 'Popup', min: 0, max: 3600 },
  { key: 'popup.closeOnAction', label: 'Close after its action', kind: 'boolean', section: 'Popup' },
];
export const COMPONENT_BINDABLE_KEYS = COMPONENT_BINDABLE_PROPERTIES.map(property => property.key) as [string, ...string[]];
export const componentBindableProperty = (key: string) => COMPONENT_BINDABLE_PROPERTIES.find(property => property.key === key);
/**
 * The component settings that apply to its kind, as its Behavior tab shows them: table-piece settings for pieces (not
 * popups, bags or assets), grids for all but popups, tooltips for pieces and bags, input and popup settings for those.
 */
export function componentBindableFor(component: Pick<Component, 'kind'>): BindableProperty[] {
  const asset = component.kind === 'texture' || component.kind === 'font' || component.kind === 'model';
  const piece = !asset && component.kind !== 'popup' && component.kind !== 'bag';
  return COMPONENT_BINDABLE_PROPERTIES.filter(property => {
    if (property.key.startsWith('input.')) return component.kind === 'input';
    if (property.key.startsWith('popup.')) return component.kind === 'popup';
    if (property.key.startsWith('tooltip.')) return !asset && component.kind !== 'popup';
    if (property.key === 'color' || property.key === 'action') return !asset;
    if (property.key === 'snapToGrid' || property.key === 'gridTags') return !asset && component.kind !== 'popup';
    return piece;
  });
}
export const componentBindingsSchema = z.partialRecord(z.enum(COMPONENT_BINDABLE_KEYS), bindingSchema);
export type ComponentBindings = z.infer<typeof componentBindingsSchema>;

/**
 * The component as one piece's data shows it: each bound setting set from its binding, where the bound value fits (the
 * component keeps its own value otherwise). Returns the component itself when it has no bindings.
 */
export function applyComponentBindings(component: Component, data: Record<string, string>, custom?: readonly Pick<Converter, 'name' | 'source'>[]): Component {
  const bindings = component.bindings;
  if (!bindings) return component;
  let bound: Record<string, unknown> | undefined;
  for (const [key, binding] of Object.entries(bindings)) {
    const property = binding && componentBindableProperty(key);
    if (!property || !bindsToLayer(binding)) continue;
    const value = propertyValue(property, bindingValue(binding, data, custom).value);
    if (value === undefined) continue;
    bound ??= { ...component };
    const [group, field] = key.split('.');
    if (field) bound[group] = { ...(bound[group] as object | undefined), [field]: value };
    else bound[group] = value;
  }
  // A bound tooltip popup with no tooltip set yet shows it without fields.
  return (bound as Component | undefined) ?? component;
}

/** The binding texts of a component's own settings (for what they read, such as memory). */
export const componentBindingTexts = (component: Pick<Component, 'bindings'>) => Object.values(component.bindings ?? {}).flatMap(textsOf);
/** A binding's value and its converters' arguments, which can have placeholders too. */
const textsOf = (binding: Binding | undefined) => binding ? [binding.value, ...(binding.converters ?? []).flatMap(step => step.args)] : [];

/** The binding texts of a layer (for what they read, such as memory). */
export const bindingTexts = (node: Pick<DesignNode, 'bindings'>) => Object.values(node.bindings ?? {}).flatMap(textsOf);
