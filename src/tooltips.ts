import { z } from 'zod';
import { bindingSchema, bindingValue, type Binding } from './bindings';
import type { Converter } from './converters';
import type { Component } from './domain';

/**
 * Hover tooltips. A component's `tooltip` names a popup component that its pieces show next to the pointer while it
 * rests on them (face up, or showing their back too when `flipped` allows it; see tooltipWhenFlipped): on that screen
 * only, as presentation (nothing is shared, saved or undone). The popup's
 * {{fields}} read the piece's data row; `fields` fills some of them another way, through bindings over that row (with
 * converters), as layer bindings do.
 */
export const TOOLTIP_DELAY = 500;
export const tooltipSchema = z.object({
  /** The popup component it shows. */
  popup: z.string().min(1).max(100),
  /** Popup fields filled through bindings over the piece's row, by field name. */
  fields: z.record(z.string().min(1).max(100), bindingSchema).refine(fields => Object.keys(fields).length <= 50, 'A tooltip binds at most 50 fields.').optional(),
  /** How long (ms) the pointer rests on a piece before it shows (TOOLTIP_DELAY when absent). */
  delay: z.number().int().min(0).max(5000).optional(),
  /** Whether it also shows while a piece shows its back; absent, as tooltipWhenFlipped says for the component's kind. */
  flipped: z.boolean().optional(),
});
export type Tooltip = z.infer<typeof tooltipSchema>;

/**
 * Whether a tooltip shows while its piece shows its back: as set, or by default for every kind but cards (whose backs
 * keep their fronts secret, while the tooltip reads the front's data row).
 */
export const tooltipWhenFlipped = (tooltip: Pick<Tooltip, 'flipped'>, kind: Component['kind']) => tooltip.flipped ?? kind !== 'card';

const PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** The fields a popup shows: its data columns, then the {{placeholders}} its layers use (scripts' memory paths aside). */
export function popupFields(popup: { front: unknown[]; rows: Record<string, string>[] }): string[] {
  const used = [...JSON.stringify(popup.front).matchAll(PLACEHOLDER)].map(match => match[1]).filter(name => !name.startsWith('memory.'));
  return [...new Set([...Object.keys(popup.rows[0] ?? {}), ...used])];
}

/** What a piece's tooltip shows: the piece's data row, with the tooltip's bound fields over it. */
export function tooltipData(tooltip: Pick<Tooltip, 'fields'>, row: Record<string, string>, converters: readonly Converter[] = []): Record<string, string> {
  const data = { ...row };
  for (const [field, binding] of Object.entries(tooltip.fields ?? {})) data[field] = String(bindingValue(binding, row, converters).value);
  return data;
}

/** The popup with that data over its first row, as an open popup shows the data its call passed. */
export function withTooltipData<T extends { rows: Record<string, string>[] }>(popup: T, data: Record<string, string>): T {
  return { ...popup, rows: popup.rows.length ? popup.rows.map((row, index) => index ? row : { ...row, ...data }) : [data] };
}

/** A tooltip with one field's binding set (or removed); no fields left drops the record. */
export function withTooltipField(tooltip: Tooltip, field: string, binding: Binding | undefined): Tooltip {
  const { [field]: _, ...rest } = tooltip.fields ?? {};
  const fields = binding ? { ...rest, [field]: binding } : rest;
  const { fields: __, ...base } = tooltip;
  return Object.keys(fields).length ? { ...base, fields } : base;
}
