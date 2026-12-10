// Component (template) builders. Every card type is one component whose CSV rows are the cards. Icons, art and
// resource faces are designed once and nested, so changing them updates every card.
import type { Component } from '../../../../src/domain';
import { ART, NOTCH, RESOURCE_ART, boltPts, carvedOutlinePts, currentPts, factionGlyph, rarityOutline, rarityShape, shade, tint } from './art';
import {
  GAME, RARITIES, keywordsOf, fullOf, joinedOf, type Action, type Board, type Faction, type Module, type Piece, type Rarity, type Resource,
} from './content';
import { ALL_TRACKS, FACTIONS } from './factions';
import { HEAT_MAX } from './factions/boilerwrights';
import {
  type Draw, INK, Layers, MUTED, P, PAPER, TITLE, WHITE, WORDMARK, adjust, bound, circlePts, component, flamePts, gearPts, mix, rgba, roundRectPts,
  shownWhen, withRows, workerPts,
} from './kit';

/** The faction whose components the builders below make (see useFaction). */
let F: Faction = FACTIONS[0];
export function useFaction(faction: Faction) { F = faction; }
export const currentFaction = () => F;
const trackColor = (key: string) => ALL_TRACKS.find(t => t.key === key)!.color;
/** The stroke crossing out a faction's emblem: any faction but this one. */
const NOT = '#D2352B';
const SEAM = '#2B2F36', SEAM_MARK = '#D9DEE5', RULE = rgba(INK, 0.14);
export const ID = {
  // A faction's icons, resource art and illustrations are its own, holding only what it uses.
  get icons() { return `sc-${F.key}-icons`; }, res: (key: string) => `sc-${F.key}-resource-${key}`, art: (n: number) => `sc-${F.key}-art-${n}`,
  c: (part: string) => `sc-${F.key}-${part}`, of: (faction: Faction, part: string) => `sc-${faction.key}-${part}`, g: (part: string) => `sc-${part}`,
};

// ---------------------------------------------------------------- icon system
type IconRow = { code: string; kind: string; rarity: string; scope: string; socket: string; count: string; track: string; n: string };
const icon = (code: string, kind: string, extra: Partial<IconRow> = {}): IconRow =>
  ({ code, kind, rarity: '', scope: '', socket: '', count: '', track: '', n: '', ...extra });
/**
 * How many of one resource every rarity cost icon can ask for (its ×N badge); more only where the faction's cards ask
 * (the icon lookup has a length limit).
 */
export const MAX_COUNT = 3;
/** The code of a rarity cost (see src/content.ts): scope '' (any faction), 'in' or 'ex'; random; how many of one resource. */
export const rarityCode = (rarity: string, scope = '', random = false, count = 1) =>
  [rarity, scope, random ? 'o' : '', count > 1 ? `x${count}` : ''].filter(Boolean).join(':');
/** The faction's icons. Row 0 is the "unknown code" icon, so a typo in a card's data shows a question mark. */
export const iconRows = (): IconRow[] => [
  icon('?', 'unknown'),
  ...RARITIES.flatMap(rarity => ['', 'in', 'ex'].flatMap(scope => [false, true].flatMap(random => {
    const used = [...F.actions, ...F.supports].flatMap(card => [...card.pay ?? [], ...card.gain ?? []])
      .flatMap(code => code.startsWith(`${rarityCode(rarity, scope, random)}:x`) ? [Number(code.split(':x')[1])] : []);
    const most = Math.max(MAX_COUNT, ...used);
    return Array.from({ length: most }, (_, i) => i + 1).filter(n => n <= MAX_COUNT || used.includes(n))
      .map(n => icon(rarityCode(rarity, scope, random, n), 'rarity', { rarity, scope, socket: random ? 'o' : '', count: n > 1 ? `×${n}` : '' }));
  }))),
  ...F.resources.map(r => icon(r.key, 'resource', { rarity: r.rarity })),
  ...F.tracks.flatMap(t => Array.from({ length: t.max }, (_, i) => icon(`${t.key}:${i + 1}`, 'track', { track: t.key, n: String(i + 1) }))),
  icon('or', 'or'),
];
export const iconCodes = () => iconRows().map(r => r.code);
/** Converter that turns an icon code into its row of the faction's icon component ("/" also reads as "or"). */
const iconMap = () => ({ name: 'map', args: [[...iconRows().map((r, i) => `${r.code}=${i}`), `/=${iconCodes().indexOf('or')}`].join('; ')] });

function trackGlyph(d: Draw, track: string, color: string) {
  if (track === 'energy') d.path(boltPts(22, 6, 56, 88), color, { name: 'Bolt' });
  else if (track === 'heat') d.path(flamePts(50, 6, 64, 88), color, { name: 'Flame' });
  else if (track === 'efficiency' || track === 'metalurgy') { d.path(gearPts(50, 50, 42, 33, 9, 0.45), color, { name: 'Gear' }); }
  else if (track === 'usage' || track === 'cost' || track === 'upkeep') d.path(boltPts(22, 6, 56, 88), color, { name: 'Bolt' });
  else if (track === 'grid') d.path([P(50, 4), P(72, 96), P(28, 96)], color, { name: 'Pylon' });
  else d.star(8, 8, 84, 84, 8, 0.4, color, { name: 'Spark' });
}

export function icons(): Component {
  const L = new Layers('icon'), d = L.draw();
  d.ell(4, 4, 92, 92, WHITE, { name: 'Backing', visibilityField: '{{kind}}', visibilityValue: 'rarity' });
  // The outline says the rarity: ink for any faction's resource (or another faction's), this faction's colour for its own.
  for (const r of RARITIES) {
    rarityOutline(d, r, INK, 7, { visibilityField: '{{kind}}:{{rarity}}:{{scope}}', visibilityValue: `rarity:${r}:` });
    rarityOutline(d, r, INK, 7, { name: `${r} (other factions)`, visibilityField: '{{kind}}:{{rarity}}:{{scope}}', visibilityValue: `rarity:${r}:ex` });
    rarityOutline(d, r, F.primary, 9, { name: `${r} (${F.name})`, visibilityField: '{{kind}}:{{rarity}}:{{scope}}', visibilityValue: `rarity:${r}:in` });
  }
  // A random resource (filled when the card comes into play) is a socket: a circle, which this faction's emblem sits in
  // when the resource comes from this faction or another one. Another faction's is the emblem crossed out.
  d.ring(50, 50, 18, INK, 5, { name: 'Socket', visibilityField: '{{scope}}{{socket}}', visibilityValue: 'o' });
  d.ring(50, 50, 30, INK, 5, { name: 'Socket (faction)', visibilityField: '{{scope}}:{{socket}}', visibilityValue: 'in:o' });
  d.ring(50, 50, 30, INK, 5, { name: 'Socket (other factions)', visibilityField: '{{scope}}:{{socket}}', visibilityValue: 'ex:o' });
  for (const [scope, random] of [['in', false], ['in', true], ['ex', false], ['ex', true]] as const) {
    const r = random ? 19 : 25;
    const mark = d.frame(0, 0, 100, 100, { name: `${scope === 'in' ? F.name : 'Other factions'}${random ? ' (socket)' : ''} mark`, visibilityField: '{{scope}}:{{socket}}', visibilityValue: `${scope}:${random ? 'o' : ''}` });
    mark.ell(50 - r, 50 - r, r * 2, r * 2, F.primary); factionGlyph(F.key, mark, 50 - r * 0.7, 50 - r * 0.72, r * 1.4, F.secondary, F.primary);
    if (scope === 'ex') {
      const k = r * 0.78;
      mark.line([P(50 - k, 50 + k), P(50 + k, 50 - k)], WHITE, 10, { name: 'Not (edge)' });
      mark.line([P(50 - k, 50 + k), P(50 + k, 50 - k)], NOT, 6, { name: 'Not' });
    }
  }
  // Several of one resource: a ×N badge (separate icons are different resources).
  const many = d.frame(0, 0, 100, 100, { name: 'Count', bindings: shownWhen('{{count}}') });
  many.path(roundRectPts(36, 52, 66, 50, 25), INK, { name: 'Badge', stroke: WHITE, sw: 4 });
  many.text(36, 52, 66, 50, '{{count}}', { name: 'Amount', size: 42, font: TITLE, color: WHITE, align: 'center', verticalAlign: 'center' });
  for (const r of F.resources) d.nest(0, 0, 100, 100, ID.res(r.key), { name: r.name, visibilityField: '{{code}}', visibilityValue: r.key });
  for (const t of F.tracks.filter(item => item.max > 0)) {
    const chip = d.frame(0, 0, 100, 100, { name: t.name, visibilityField: '{{track}}', visibilityValue: t.key });
    chip.path(roundRectPts(4, 4, 92, 92, 24), t.color, { name: 'Badge', stroke: shade(t.color), sw: 4 });
    trackGlyph(chip, t.key, rgba(WHITE, 0.32));
    chip.text(0, 0, 100, 100, '{{n}}', { name: 'Amount', size: 60, font: TITLE, color: WHITE, align: 'center', verticalAlign: 'center', textStroke: shade(t.color), textStrokeWidth: 5 });
  }
  // Drawn in a narrow middle band: card slots show "or" narrow, cropping the sides.
  d.line([P(43, 94), P(57, 6)], MUTED, 8, { name: 'Or (slash)', visibilityField: '{{kind}}', visibilityValue: 'or' });
  const unknown = d.frame(0, 0, 100, 100, { name: 'Unknown code', visibilityField: '{{kind}}', visibilityValue: 'unknown' });
  unknown.ell(6, 6, 88, 88, '#B8BBC2'); unknown.text(0, 0, 100, 100, '?', { size: 56, font: TITLE, color: WHITE, align: 'center', verticalAlign: 'center' });
  // Where setup puts a socket's resource token: scripts find it on the cards (game.pivots), named Socket, in the layer
  // named after the card's pay or gain field it shows.
  d.pivot(50, 50, { name: 'Socket', visibilityField: '{{socket}}', visibilityValue: 'o' });
  const rows = iconRows();
  return component(ID.icons, `${F.name} · Icons · Costs and gains`, 'artwork', 100, 100, { front: L.nodes, ...withRows(Object.keys(rows[0]), rows) });
}

/** Each resource is its own artwork: a tinted rectangular token, the rarity outline in the resource colour and its picture. */
export function resourceArt(r: Resource): Component {
  const L = new Layers('res'), d = L.draw();
  d.path(r.key === 'current' ? currentPts() : roundRectPts(1.5, 1.5, 97, 97, 12), tint(r.color), { name: 'Token', stroke: shade(r.color), sw: 2 });
  // Electric Current's notch carves its outline too, so a marker sits in it.
  if (r.key === 'current') d.path(carvedOutlinePts(rarityShape(r.rarity), 6, NOTCH), r.color, { name: `${r.rarity} outline` });
  else rarityOutline(d, r.rarity, r.color, 6);
  RESOURCE_ART[r.key](d, r.color, shade(r.color), tint(r.color));
  return component(ID.res(r.key), `${F.name} · Resource · ${r.name}`, 'artwork', 100, 100, { front: L.nodes });
}

/**
 * A row of icon slots, one per field, each showing the icon whose code is in its field (hidden while empty). "or" is a
 * narrow slash hugged by its neighbours; the icon right before it is raised and every icon after it lowered, so the
 * alternatives read like a fraction. Slots space themselves with a left margin (`gap`), so the row needs no gap.
 */
function slots(d: Draw, fields: string[], size: number, gap: number) {
  const lift = String(Math.round(size * 0.5)), narrow = String(Math.round(size * 0.3));
  const isOr = (value: string) => ({ name: 'map', args: [`or=${value}; /=${value}`, '0'] });
  const hasOr = (template: string, value: string, otherwise: string) =>
    bound(template, { name: 'replace', args: ['|/|', '|or|'] }, { name: 'contains', args: ['|or|'] }, { name: 'map', args: [`true=${value}`, otherwise] });
  fields.forEach((field, i) => {
    const next = fields[i + 1], before = `|${fields.slice(0, i).map(f => `{{${f}}}`).join('|')}|`;
    // No space between the slash and the icons on either side of it.
    const touching = `|{{${field}}}|${i ? `{{${fields[i - 1]}}}|` : ''}`;
    d.nest(0, 0, size, size, ID.icons, {
      name: field, dataSource: 'row', dataRow: 0, nestedFit: 'cover',
      bindings: {
        dataRow: bound(`{{${field}}}`, iconMap()), ...shownWhen(`{{${field}}}`),
        width: bound(`{{${field}}}`, { name: 'map', args: [`or=${narrow}; /=${narrow}`, String(size)] }),
        marginLeft: hasOr(touching, '0', String(gap)),
        ...(next ? { marginBottom: bound(`{{${next}}}`, isOr(lift)) } : {}),
        ...(i ? { marginTop: hasOr(before, lift, '0') } : {}),
      },
    });
  });
}
/** A fixed icon, by code. */
function fixedIcon(d: Draw, code: string, x: number, y: number, size: number, props = {}) {
  return d.nest(x, y, size, size, ID.icons, { name: code, dataSource: 'row', dataRow: iconCodes().indexOf(code), ...props });
}
const PAY = ['pay1', 'pay2', 'pay3', 'pay4', 'pay5', 'pay6', 'pay7', 'pay8'], GAIN = ['gain1', 'gain2', 'gain3', 'gain4', 'gain5', 'gain6'];
const iconFields = (pay: string[] = [], gain: string[] = []) => ({
  ...Object.fromEntries(PAY.map((f, i) => [f, pay[i] ?? ''])), ...Object.fromEntries(GAIN.map((f, i) => [f, gain[i] ?? ''])),
});

// ---------------------------------------------------------------- card art library
/** The faction's illustrations: every one, or only those in `only` (those its components use; see usedArt). */
export function artLibrary(only?: Iterable<string>): Component[] {
  const wanted = only ? new Set(only) : undefined;
  const chunks: Component[] = [];
  let L = new Layers('art1'), keys: string[] = [];
  const flush = () => {
    const n = chunks.length + 1;
    chunks.push(component(ID.art(n), `${F.name} · Art · Illustrations ${n}`, 'artwork', 100, 100, { clipContent: true, front: L.nodes, ...withRows(['art'], keys.map(art => ({ art }))) }));
    L = new Layers(`art${n + 1}`); keys = [];
  };
  for (const key of Object.keys(ART).filter(item => !wanted || wanted.has(item))) {
    const probe = new Layers('probe'); ART[key](probe.draw(probe.draw().frame(0, 0, 100, 100).parent));
    if (L.nodes.length + probe.nodes.length + 1 > 290) flush();
    ART[key](L.draw().frame(0, 0, 100, 100, { name: key, visibilityField: '{{art}}', visibilityValue: key })); keys.push(key);
  }
  flush();
  return chunks;
}
const artChunks = new Map<string, Component[]>(), fixedKeys = new Map<string, Set<string>>();
/** Sets the current faction's illustrations, and forgets which of them its fixed art used. */
export function setArtChunks(chunks: Component[]) { artChunks.set(F.key, chunks); fixedKeys.set(F.key, new Set()); }
/** The illustrations a faction's components use: their rows' art and the fixed art drawn since setArtChunks. */
export function usedArt(components: Component[]): Set<string> {
  return new Set([...(fixedKeys.get(F.key) ?? []), ...components.flatMap(c => c.rows.map(r => r.art).filter(Boolean))]);
}
/** Card art from the row's {{art}} field. */
function art(d: Draw, x: number, y: number, size: number) { artChunks.get(F.key)!.forEach(c => d.nest(x, y, size, size, c.id, { name: 'Art' })); }
/** A fixed illustration, independent of the row data. */
function fixedArt(d: Draw, key: string, x: number, y: number, size: number, props = {}) {
  fixedKeys.get(F.key)?.add(key);
  const chunk = artChunks.get(F.key)!.find(c => c.rows.some(r => r.art === key));
  if (!chunk) throw new Error(`${F.name} has no illustration ${key}.`);
  d.nest(x, y, size, size, chunk.id, { name: key, dataSource: 'row', dataRow: chunk.rows.findIndex(r => r.art === key), ...props });
}
/** Lighter disc of the faction colour with a copper ring, behind art. */
function backdrop(d: Draw, cx: number, cy: number, r: number, ring = 2, square = false, toned = false) {
  const fill = mix(F.primary, WHITE, 0.14), bindings = toned ? { fill: bound('{{tone}}', { name: 'lighten', args: ['14'] }) } : {};
  d.path(square ? roundRectPts(cx - r, cy - r, r * 2, r * 2, r * 0.3) : circlePts(cx, cy, r), fill, { name: 'Art backdrop', stroke: F.secondary, sw: ring, bindings });
}

// ---------------------------------------------------------------- card parts
/** Worker cost: a worker bust with the number of workers on its chest. */
function workerBadge(d: Draw, x: number, y: number, w: number) {
  d.ell(x + w * 0.27, y, w * 0.46, w * 0.46, F.secondary, { name: 'Worker head' });
  d.rect(x, y + w * 0.4, w, w * 0.8, F.secondary, { name: 'Worker body', radius: w * 0.32 });
  d.text(x, y + w * 0.4, w, w * 0.8, '{{workers}}', { name: 'Workers', size: w * 0.62, font: TITLE, color: F.primary, align: 'center', verticalAlign: 'center' });
}
/**
 * A column of the card body: keyword chips, a pay row and a gain row below it, effect text, then `extra`. Costs sit on a
 * warm translucent panel and effects (gains, effect text and `extra`) on a cool one, so they tell apart at a glance. A
 * rules reminder goes under them, outside the panels.
 */
const COST_TINT = rgba('#C0533A', 0.13), EFFECT_TINT = rgba('#2F7F86', 0.13);
function body(d: Draw, x: number, y: number, w: number, h: number, size: number, textSize: number, opts: { extra?: (col: Draw) => void } = {}) {
  const col = d.frame(x, y, w, h, { name: 'Body', layout: 'column', gap: 5, align: 'start' });
  const chips = col.frame(0, 0, w, 16, { name: 'Keywords', layout: 'row', gap: 4, widthMode: 'fill', bindings: shownWhen(keywordsOf(F).map(k => `{{${k.key}}}`).join('')) });
  for (const k of keywordsOf(F)) {
    const chip = chips.frame(0, 0, k.width, 16, { name: k.label, fill: k.color, radius: 8, bindings: shownWhen(`{{${k.key}}}`) });
    chip.text(0, 0, k.width, 16, k.label.toUpperCase(), { name: 'Label', size: 7.5, color: WHITE, align: 'center', verticalAlign: 'center', letterSpacing: 0.8, fontWeight: 600 });
  }
  const row = (name: string, shown: string, fill: string) => col.frame(0, 0, w, size, {
    name, layout: 'row', gap: 0, wrap: true, widthMode: 'fill', heightMode: 'hug', align: 'center', fill, radius: 6, paddingLeft: 3, paddingRight: 1,
    bindings: shownWhen(shown),
  });
  const icons = (r: Draw, label: string, fields: string[]) => {
    r.text(0, 0, 20, size, label.toUpperCase(), { name: label, size: 6.5, color: MUTED, letterSpacing: 0.5, verticalAlign: 'center', fontWeight: 600, bindings: shownWhen(`{{${fields[0]}}}`) });
    slots(r, fields, size, 3);
  };
  icons(row('Pay', '{{pay1}}', COST_TINT), 'Pay', PAY);
  icons(row('Gain', '{{gain1}}', EFFECT_TINT), 'Gain', GAIN);
  const effect = col.frame(0, 0, w, 20, {
    name: 'Effect panel', layout: 'column', gap: 2, align: 'start', fill: EFFECT_TINT, radius: 6, padding: 3, paddingLeft: 5, paddingRight: 5,
    widthMode: 'fill', heightMode: 'fill', bindings: shownWhen('{{effect}}'),
  });
  effect.text(0, 0, w - 10, 20, '{{effect}}', { name: 'Effect', size: textSize, minFontSize: 7, autoFontSize: true, lineHeight: 1.25, widthMode: 'fill', heightMode: 'fill', verticalAlign: 'start' });
  opts.extra?.(effect);
  col.text(0, 0, w, 26, '{{reminder}}', { name: 'Reminder', size: textSize - 2.5, minFontSize: 7, autoFontSize: true, italic: true, color: MUTED, lineHeight: 1.25, widthMode: 'fill', verticalAlign: 'start', bindings: shownWhen('{{reminder}}') });
}
/** The faction's icon (its boiler on a disc of its colour) and name, in a card's bottom-left corner. */
function footer(d: Draw, x: number, y: number, w: number, text = F.name) {
  d.ell(x, y - 1.5, 12, 12, F.primary, { name: 'Faction icon' });
  factionGlyph(F.key, d, x + 2, y + 0.5, 8, F.secondary, F.primary);
  d.text(x + 16, y, w - 16, 12, text.toUpperCase(), { name: 'Faction', size: 6.5, color: MUTED, letterSpacing: 1.5 });
}
/** Where each rarity's joints sit on the seam, as fractions of the card height: a different count, and no position shared. */
export const JOINTS: Record<Rarity, number[]> = { common: [0.5], uncommon: [0.3, 0.7], rare: [0.2, 0.4, 0.6, 0.8] };
/** Half rarity shapes centred on the seam line x, so an action and its support complete each shape. */
function seam(d: Draw, x: number, h: number, field: string) {
  for (const r of RARITIES) {
    const g = d.frame(0, 0, 14, h, { name: `${r} seam`, visibilityField: `{{${field}}}`, visibilityValue: r });
    for (const at of JOINTS[r]) g.path(rarityShape(r, x, h * at, 12), SEAM_MARK, { name: r });
  }
}

/** Shared card back: faction colours, emblem, wordmark and the card type. */
function back(w: number, h: number, label: string, rarity = false) {
  const L = new Layers('back'), d = L.draw(), s = Math.min(w, h);
  d.rect(0, 0, w, h, F.primary, { name: 'Field' });
  for (let i = 0; i < 3; i++) d.line([P(0, h * 0.2 + i * 7), P(w, h * 0.2 + i * 7 - w * 0.25)], rgba(F.secondary, 0.16), 2, { name: 'Trace' });
  d.path(roundRectPts(8, 8, w - 16, h - 16, 8), 'transparent', { name: 'Inset', stroke: rgba(F.secondary, 0.5), sw: 1.5 });
  const cy = h / 2 - s * 0.1, r = s * 0.27;
  d.path(circlePts(w / 2, cy, r), mix(F.primary, WHITE, 0.12), { name: 'Emblem ring', stroke: F.secondary, sw: 3 });
  fixedArt(d, F.emblem, w / 2 - r * 0.66, cy - r * 0.66, r * 1.32);
  d.text(0, cy + r + 8, w, 24, F.name.toUpperCase(), { name: 'Wordmark', size: s > 200 ? 20 : 15, font: WORDMARK, color: F.secondary, align: 'center' });
  d.text(0, cy + r + 32, w, 14, rarity ? '{{rarity}} support' : label, { name: 'Type', size: 7.5, color: WHITE, align: 'center', opacity: 0.85, letterSpacing: 2, textTransform: 'uppercase' });
  if (rarity) for (const rr of RARITIES) d.path(rarityShape(rr, w / 2, cy + r + 64, 11), 'transparent', { name: `${rr} outline`, stroke: F.secondary, sw: 2.5, visibilityField: '{{rarity}}', visibilityValue: rr });
  return L.nodes;
}

// ---------------------------------------------------------------- actions
/** Action types: Production, Processing (the professions' regular actions) and Innovation (their special ones). */
export const TYPES = {
  production: { title: 'Production', art: 'factory' },
  processing: { title: 'Processing', art: 'gear' },
  innovation: { title: 'Innovation', art: 'bulb' },
} as const;
const actionLabel = (a: Action) => F.professions.find(p => p.key === a.module)?.label ?? 'Production';
/**
 * An action's header colour: the faction colour with its saturation set by the action's type (production muted,
 * Innovation vivid) and its hue turned slightly by profession (Harnessing bluer, Incineration greener).
 */
const TYPE_SATURATION = { production: 0.2, processing: 0.8, innovation: 1.6 };
const professionTurn = (module: Module) => module === F.professions[0].key ? 14 : module === F.professions[1].key ? -16 : 0;
export const toneOf = (module: Module, type: keyof typeof TYPE_SATURATION) => adjust(F.primary, professionTurn(module), TYPE_SATURATION[type]);
const actionType = (a: Action) => a.module === 'production' ? 'production' : a.special ? 'innovation' : 'processing';
/** The footer of an action: the faction on the left, the action type (with its name on whole cards) on a toned disc on the right. */
function actionFooter(d: Draw, x: number, y: number, w: number) {
  // Half cards have room for the faction's name or the type's, not both: they show the type by its icon alone.
  const named = w > 200;
  footer(d, x, y, named ? w - 78 : w - 20);
  if (named) d.text(x + w - 108, y, 88, 12, '{{type}}', { name: 'Type', size: 6.5, color: MUTED, letterSpacing: 1.5, align: 'end', textTransform: 'uppercase' });
  backdrop(d, x + w - 7, y + 5, 9, 1, false, true);
  for (const [key, t] of Object.entries(TYPES)) fixedArt(d, t.art, x + w - 14, y - 2, 14, { visibilityField: '{{type}}', visibilityValue: t.title, name: `${key} icon` });
}
const actionRow = (a: Action) => ({
  name: a.name, art: a.art, label: actionLabel(a), type: TYPES[actionType(a)].title, tone: toneOf(a.module, actionType(a)), workers: String(a.workers), slot: a.slot ?? '',
  ...Object.fromEntries(keywordsOf(F).map(k => [k.key, a.keywords?.includes(k.key) ? 'yes' : ''])),
  ...iconFields(a.pay, a.gain), effect: a.effect, reminder: a.reminder ?? '', ...(F.actions.some(item => item.choice) ? { choice: a.choice ? 'yes' : '' } : {}), copies: String(a.copies),
});
const keywordColumns = () => keywordsOf(F).map(k => k.key);
const actionColumns = () => ['name', 'art', 'label', 'type', 'tone', 'workers', 'slot', ...keywordColumns(), ...PAY, ...GAIN, 'effect', 'reminder', ...(F.actions.some(a => a.choice) ? ['choice'] : []), 'copies'];

/** Joined actions: the left half of a sideways card, with a support slot (rarity texture) on the right edge. */
export function joinedActions(): Component {
  const L = new Layers('front'), d = L.draw();
  d.rect(0, 0, 175, 78, F.primary, { name: 'Header', bindings: { fill: bound('{{tone}}') } });
  workerBadge(d, 9, 8, 28);
  d.text(44, 8, 64, 34, '{{label}}', { name: 'Type', size: 6.5, color: F.secondary, letterSpacing: 0.8, textTransform: 'uppercase', lineHeight: 1.3 });
  backdrop(d, 134, 28, 21, 2, false, true);
  art(d, 119, 13, 30);
  d.text(9, 46, 146, 28, '{{name}}', { name: 'Name', size: 16, minFontSize: 10, autoFontSize: true, font: TITLE, color: WHITE, verticalAlign: 'center' });
  body(d, 10, 86, 142, 144, 26, 12.5);
  actionFooter(d, 10, 234, 142);
  const edge = d.frame(161, 0, 14, 250, { name: 'Support slot' });
  edge.rect(0, 0, 14, 250, SEAM, { name: 'Edge' });
  seam(edge, 14, 250, 'slot');
  return component(ID.c('joined-actions'), `${F.name} · Joined actions`, 'card', 175, 250, { clipContent: true,
    color: PAPER, front: L.nodes, back: back(175, 250, 'Joined action'), ...withRows(actionColumns(), joinedOf(F).map(actionRow)),
    flippable: true, hand: true, stackable: true, gridTags: ['joined action'],
  });
}

/** Full actions: a whole sideways card. */
export function fullActions(): Component {
  const L = new Layers('front'), d = L.draw();
  d.rect(0, 0, 350, 78, F.primary, { name: 'Header', bindings: { fill: bound('{{tone}}') } });
  workerBadge(d, 12, 10, 32);
  d.text(54, 12, 220, 14, '{{label}}', { name: 'Type', size: 7, color: F.secondary, letterSpacing: 1.2, textTransform: 'uppercase' });
  d.text(54, 28, 222, 42, '{{name}}', { name: 'Name', size: 22, minFontSize: 12, autoFontSize: true, font: TITLE, color: WHITE, verticalAlign: 'center' });
  backdrop(d, 309, 39, 30, 2, false, true);
  art(d, 287, 17, 44);
  // A choice action (mark one of the faction's common resources) gets the row to mark it on; only factions with one have it.
  body(d, 14, 88, 322, 142, 26, 14, { extra: !F.actions.some(a => a.choice) ? undefined : col => {
    const choice = col.frame(0, 0, 312, 28, { name: 'Choice', layout: 'row', gap: 10, align: 'center', widthMode: 'fill', bindings: shownWhen('{{choice}}') });
    choice.text(0, 0, 92, 28, 'MARK ONE WITH YOUR PLAYER TOKEN', { name: 'Label', size: 6.5, color: MUTED, letterSpacing: 0.6, verticalAlign: 'center', fontWeight: 600 });
    for (const key of F.resources.filter(r => r.rarity === 'common').map(r => r.key)) {
      const spot = choice.frame(0, 0, 50, 28, { name: key, fill: rgba(F.primary, 0.08), radius: 14 });
      spot.nest(2, 2, 24, 24, ID.res(key), { name: key });
      spot.ring(38, 14, 9, rgba(F.primary, 0.45), 1.5, { name: 'Token spot' });
    }
  } });
  actionFooter(d, 14, 234, 322);
  return component(ID.c('actions'), `${F.name} · Actions`, 'card', 350, 250, { clipContent: true,
    color: PAPER, front: L.nodes, back: back(350, 250, 'Action'), ...withRows(actionColumns(), fullOf(F).map(actionRow)),
    flippable: true, hand: true, stackable: true, gridTags: ['action'],
  });
}

/** Supporting actions: the right half of a sideways card; the rarity texture on the left edge. */
export function supports(): Component {
  const L = new Layers('front'), d = L.draw();
  const edge = d.frame(0, 0, 14, 250, { name: 'Support edge' });
  edge.rect(0, 0, 14, 250, SEAM, { name: 'Edge' });
  seam(edge, 0, 250, 'rarity');
  d.rect(14, 0, 161, 78, F.primary, { name: 'Header' });
  d.text(22, 10, 96, 30, '{{rarity}} support', { name: 'Type', size: 6.5, color: F.secondary, letterSpacing: 0.8, textTransform: 'uppercase', lineHeight: 1.3 });
  backdrop(d, 146, 28, 21);
  art(d, 131, 13, 30);
  d.text(22, 46, 145, 28, '{{name}}', { name: 'Name', size: 16, minFontSize: 10, autoFontSize: true, font: TITLE, color: WHITE, verticalAlign: 'center' });
  body(d, 22, 86, 143, 144, 26, 12.5);
  footer(d, 22, 234, 143);
  const rows = F.supports.map(s => ({ name: s.name, art: s.art, rarity: s.rarity, ...Object.fromEntries(keywordColumns().map(k => [k, ''])), ...iconFields(s.pay, s.gain), effect: s.effect, reminder: s.reminder ?? '', copies: String(s.copies) }));
  return component(ID.c('supports'), `${F.name} · Supporting actions`, 'card', 175, 250, { clipContent: true,
    color: PAPER, front: L.nodes, back: back(175, 250, 'Support', true), ...withRows(['name', 'art', 'rarity', ...keywordColumns(), ...PAY, ...GAIN, 'effect', 'reminder', 'copies'], rows),
    flippable: true, hand: true, stackable: true, shufflable: true, gridTags: ['supporting action'],
  });
}

// ---------------------------------------------------------------- units, buildings, achievements, operators (templates)
const COST = ['cost1', 'cost2', 'cost3', 'cost4', 'cost5', 'cost6'];
function costRow(d: Draw, fields: string[], x: number, y: number, w: number, size: number, label = 'Cost') {
  const r = d.frame(x, y, w, size, { name: label, layout: 'row', gap: 0, align: 'center' });
  r.text(0, 0, 34, size, label.toUpperCase(), { name: 'Label', size: 7, color: MUTED, letterSpacing: 0.8, verticalAlign: 'center', fontWeight: 600 });
  slots(r, fields, size, 4);
}
function portraitHeader(d: Draw, label: string) {
  d.rect(0, 0, 250, 64, F.primary, { name: 'Header' });
  d.text(16, 8, 218, 32, '{{name}}', { name: 'Name', size: 20, minFontSize: 12, autoFontSize: true, font: TITLE, color: WHITE, verticalAlign: 'center' });
  d.text(16, 42, 218, 14, label, { name: 'Type', size: 7.5, color: F.secondary, letterSpacing: 1.5, textTransform: 'uppercase' });
}

export function units(): Component {
  const L = new Layers('front'), d = L.draw();
  portraitHeader(d, 'Unit · {{type}}');
  backdrop(d, 125, 124, 48);
  art(d, 91, 90, 68);
  costRow(d, COST, 14, 182, 222, 26);
  d.text(16, 216, 218, 14, '{{extra}}', { name: 'Extra cost', size: 8.5, color: MUTED, italic: true });
  d.text(16, 234, 218, 76, '{{effect}}', { name: 'Effect', size: 12, minFontSize: 7, autoFontSize: true, lineHeight: 1.25, verticalAlign: 'start' });
  d.text(16, 312, 218, 16, '', { name: 'Uses', size: 10, color: F.primary, letterSpacing: 2, bindings: { text: bound('{{uses}}', { name: 'repeat', args: ['◯', ' '] }, { name: 'prefix', args: ['USES  '] }), ...shownWhen('{{uses}}') } });
  footer(d, 16, 332, 218);
  const row = { name: 'New Unit', art: 'robot', type: 'Production', cost1: 'common:o', cost2: 'common', cost3: '', cost4: '', cost5: '', cost6: '', extra: '', effect: 'TBA. Add the faction’s units as rows in Data bindings (type: Production, Active or Consumable; uses: how many times a Consumable can be used).', uses: '', copies: '1' };
  return component(ID.c('units'), `${F.name} · Units`, 'card', 250, 350, { clipContent: true,
    color: PAPER, front: L.nodes, back: back(250, 350, 'Unit'), ...withRows(Object.keys(row), [row]), flippable: true, hand: true, stackable: true, shufflable: true,
  });
}

export function buildings(): Component {
  const L = new Layers('front'), d = L.draw();
  portraitHeader(d, 'Building · {{type}}');
  backdrop(d, 125, 130, 54, 2.5, true);
  art(d, 87, 92, 76);
  d.rect(16, 200, 218, 1.5, RULE, { name: 'Divider' });
  d.text(16, 212, 218, 106, '{{effect}}', { name: 'Effect', size: 13, minFontSize: 7, autoFontSize: true, lineHeight: 1.3, verticalAlign: 'start' });
  footer(d, 16, 332, 218);
  const row = { name: 'New Building', art: 'factory', type: 'Trigger', effect: 'TBA. Add the faction’s buildings as rows in Data bindings (type: End-game scoring or Trigger). Buildings are won by completing an achievement first.' };
  return component(ID.c('buildings'), `${F.name} · Buildings`, 'card', 250, 350, { clipContent: true,
    color: PAPER, front: L.nodes, back: back(250, 350, 'Building'), ...withRows(Object.keys(row), [row]), flippable: true, hand: true, stackable: true,
  });
}

export function achievements(): Component {
  const L = new Layers('front'), d = L.draw();
  d.rect(0, 0, 250, 106, F.primary, { name: 'Header' });
  backdrop(d, 52, 53, 36);
  art(d, 26, 27, 52);
  d.text(100, 12, 136, 46, '{{name}}', { name: 'Name', size: 17, minFontSize: 10, autoFontSize: true, font: TITLE, color: WHITE, verticalAlign: 'center' });
  d.text(100, 60, 90, 14, 'Achievement', { name: 'Type', size: 7, color: F.secondary, letterSpacing: 1.5, textTransform: 'uppercase' });
  const vp = d.frame(100, 78, 64, 20, { name: 'VP', fill: F.secondary, radius: 10 });
  vp.text(0, 0, 64, 20, '{{vp}} VP', { name: 'VP', size: 10, font: TITLE, color: F.primary, align: 'center', verticalAlign: 'center' });
  costRow(d, COST, 12, 116, 186, 24);
  d.ring(220, 128, 17, rgba(F.primary, 0.5), 2, { name: 'Token slot' });
  d.text(196, 148, 48, 12, 'FIRST', { name: 'Slot label', size: 6, color: MUTED, align: 'center', letterSpacing: 1 });
  footer(d, 14, 156, 160);
  const row = { name: 'New Achievement', art: 'trophy', vp: '?', cost1: 'uncommon', cost2: 'common:x2', cost3: '', cost4: '', cost5: '', cost6: '' };
  return component(ID.c('achievements'), `${F.name} · Achievements`, 'card', 250, 175, { clipContent: true,
    color: PAPER, front: L.nodes, back: back(250, 175, 'Achievement'), ...withRows(Object.keys(row), [row]), flippable: true, hand: true, stackable: true,
  });
}

export function operators(): Component {
  const L = new Layers('front'), d = L.draw();
  d.rect(0, 0, 350, 70, F.primary, { name: 'Header' });
  d.text(16, 8, 240, 34, '{{name}}', { name: 'Name', size: 22, minFontSize: 12, autoFontSize: true, font: TITLE, color: WHITE, verticalAlign: 'center' });
  d.text(16, 44, 240, 14, 'Operator', { name: 'Type', size: 7.5, color: F.secondary, letterSpacing: 1.5, textTransform: 'uppercase' });
  backdrop(d, 308, 35, 27);
  art(d, 289, 16, 38);
  const start = ['start1', 'start2', 'start3', 'start4', 'start5'];
  costRow(d, start, 16, 82, 318, 28, 'Start');
  d.text(16, 122, 318, 70, '{{effect}}', { name: 'Effect', size: 12.5, minFontSize: 7, autoFontSize: true, lineHeight: 1.3, verticalAlign: 'start' });
  d.rect(0, 200, 350, 50, rgba(F.primary, 0.1), { name: 'Activate band' });
  d.text(16, 200, 318, 50, 'ACTIVATE (once per round): buy a Unit as a free action.', { name: 'Activate', size: 10.5, color: F.primary, verticalAlign: 'center', fontWeight: 600 });
  const row = { name: 'New Operator', art: 'engineer', start1: 'steam', start2: 'oil', start3: '', start4: '', start5: '', effect: 'TBA. Add the faction’s operators as rows in Data bindings: starting resources and a minor effect.' };
  return component(ID.c('operators'), `${F.name} · Operators`, 'board', 350, 250, { clipContent: true,
    color: PAPER, front: L.nodes, back: back(350, 250, 'Operator'), ...withRows(Object.keys(row), [row]), flippable: true,
  });
}

// ---------------------------------------------------------------- reminder and rulebook
export function reminder(): Component {
  const L = new Layers('front'), d = L.draw();
  d.rect(0, 0, 280, 62, F.primary, { name: 'Header' });
  fixedArt(d, F.emblem, 228, 11, 40);
  d.text(16, 8, 200, 30, F.name, { name: 'Faction', size: 20, font: TITLE, color: WHITE });
  d.text(16, 40, 200, 14, 'Reminder', { name: 'Subtitle', size: 7.5, color: F.secondary, letterSpacing: 2, textTransform: 'uppercase' });
  const col = d.frame(16, 72, 248, 318, { name: 'Sections', layout: 'column', gap: 6, align: 'start' });
  const section = (label: string) => {
    col.text(0, 0, 248, 14, label.toUpperCase(), { name: label, size: 7, color: F.primary, letterSpacing: 1.5, fontWeight: 600, widthMode: 'fill', heightMode: 'hug' });
    col.rect(0, 0, 248, 1, rgba(F.primary, 0.3), { name: 'Rule', widthMode: 'fill' });
  };
  section('Resources');
  for (const r of F.resources) {
    const row = col.frame(0, 0, 248, 20, { name: r.name, layout: 'row', gap: 8, align: 'center', widthMode: 'fill' });
    row.nest(0, 0, 20, 20, ID.res(r.key), { name: 'Icon' });
    row.text(0, 0, 150, 20, r.name, { name: 'Name', size: 9.5, verticalAlign: 'center' });
    row.text(0, 0, 70, 20, r.rarity, { name: 'Rarity', size: 8, color: MUTED, verticalAlign: 'center', align: 'end' });
  }
  section('Tracks');
  col.text(0, 0, 248, 20, '{{tracks}}', { name: 'Tracks', size: 8.6, lineHeight: 1.35, widthMode: 'fill', heightMode: 'hug' });
  section('Keywords');
  col.text(0, 0, 248, 20, '{{keywords}}', { name: 'Keywords', size: 10, lineHeight: 1.35, widthMode: 'fill', heightMode: 'fill', autoFontSize: true, minFontSize: 6, verticalAlign: 'start' });
  return component(ID.c('reminder'), `${F.name} · Reminder card`, 'card', 280, 400, { clipContent: true,
    color: PAPER, front: L.nodes, back: back(280, 400, 'Reminder'), ...withRows(['tracks', 'keywords'], [F.reminder]), flippable: true, hand: true,
  });
}

export function rulebook(): Component {
  const L = new Layers('front'), d = L.draw();
  d.rect(0, 0, 420, 92, F.primary, { name: 'Header' });
  d.text(28, 16, 300, 14, `${F.name} · Rulebook`, { name: 'Kicker', size: 8.5, color: F.secondary, letterSpacing: 2, textTransform: 'uppercase' });
  d.text(28, 32, 300, 48, '{{title}}', { name: 'Title', size: 26, minFontSize: 14, autoFontSize: true, font: TITLE, color: WHITE, verticalAlign: 'center' });
  backdrop(d, 368, 46, 30);
  fixedArt(d, F.emblem, 346, 24, 44);
  const page = d.frame(30, 110, 360, 450, { name: 'Page', layout: 'column', gap: 0, align: 'start' });
  page.text(0, 0, 360, 450, '{{body}}', { name: 'Body', size: 15, minFontSize: 7, autoFontSize: true, lineHeight: 1.42, widthMode: 'fill', heightMode: 'fill', verticalAlign: 'start' });
  d.rect(30, 570, 360, 1, rgba(F.primary, 0.22), { name: 'Rule' });
  d.text(30, 576, 360, 14, `${GAME.name.toUpperCase()}   ·   ${F.name.toUpperCase()}   ·   {{page}}`, { name: 'Page number', size: 7.5, color: MUTED, align: 'end', letterSpacing: 1 });
  const rows = F.rulebook.map((p, i) => ({ page: String(i + 1), title: p.title, body: p.body }));
  return component(ID.c('rulebook'), `${F.name} · Rulebook`, 'book', 420, 600, { color: PAPER, front: L.nodes, ...withRows(['page', 'title', 'body'], rows) });
}

// ---------------------------------------------------------------- boards
export const TRACK_CELL = 66, TRACK_GAP = 8, TRACK_PAD = 24, TRACK_TOP = 72;
/** Centre of track cell i, relative to the board's top-left corner. */
export const trackCell = (i: number) => ({ x: TRACK_PAD + i * (TRACK_CELL + TRACK_GAP) + TRACK_CELL / 2, y: TRACK_TOP + TRACK_CELL / 2 });
export const trackWidth = (max: number) => TRACK_PAD * 2 + (max + 1) * (TRACK_CELL + TRACK_GAP) - TRACK_GAP;

const TRACK_LABEL = 18, REWARD_H = 44;
/** A faction board: its tracks one under another, each 0–max, with a reward row under each space when it has rewards. */
export function board(b: Board): Component {
  const L = new Layers('front'), d = L.draw(), w = trackWidth(Math.max(...b.tracks.map(t => t.max)));
  const labelled = b.tracks.some(t => t.label), rowH = (labelled ? TRACK_LABEL : 0) + TRACK_CELL + (b.rewards ? REWARD_H : 0) + 10;
  const h = TRACK_TOP + b.tracks.length * rowH + (b.note ? 34 : 0) + 8;
  d.text(TRACK_PAD, 12, 400, 30, b.title, { name: 'Title', size: 22, font: TITLE, color: WHITE });
  d.text(TRACK_PAD, 44, 600, 14, b.subtitle, { name: 'Subtitle', size: 7.5, color: F.secondary, letterSpacing: 2, textTransform: 'uppercase' });
  fixedArt(d, b.glyph, w - TRACK_PAD - 46, 12, 46, { opacity: 0.9 });
  b.tracks.forEach((t, k) => {
    const top = TRACK_TOP + k * rowH + (labelled ? TRACK_LABEL : 0);
    if (t.label) d.text(TRACK_PAD, top - TRACK_LABEL, 300, 14, t.label, { name: `${t.label} label`, size: 7.5, color: F.secondary, letterSpacing: 2, textTransform: 'uppercase' });
    for (let i = 0; i <= t.max; i++) {
      const cell = trackSpace(d, i, top, t.track, trackColor(t.track));
      // The Electricity Cost tokens go on spaces 1 and up, one for each player (setup finds them by these pivots).
      if (t.costTokens && i > 0) cell.pivot(TRACK_CELL / 2, TRACK_CELL / 2, { name: `Cost token ${i}` });
      if (b.rewards) {
        const field = b.tracks.length > 1 ? `${t.track}${i}` : `r${i}`;
        const reward = cell.frame(0, TRACK_CELL + 6, TRACK_CELL, 34, { name: 'Reward', bindings: shownWhen(`{{${field}}}`) });
        reward.rect(0, 0, TRACK_CELL, 34, rgba(F.secondary, 0.22), { radius: 8 });
        reward.text(2, 0, TRACK_CELL - 4, 34, `{{${field}}}`, { name: 'Text', size: 8, color: WHITE, align: 'center', verticalAlign: 'center', autoFontSize: true, minFontSize: 5 });
      }
    }
  });
  if (b.note) d.text(TRACK_PAD, h - 42, w - TRACK_PAD * 2, 30, b.note, { name: 'Note', size: 9.5, color: rgba(WHITE, 0.82), verticalAlign: 'center', autoFontSize: true, minFontSize: 6 });
  const fields = b.rewards ? b.tracks.flatMap(t => Array.from({ length: t.max + 1 }, (_, i) => b.tracks.length > 1 ? `${t.track}${i}` : `r${i}`)) : [];
  return component(ID.c(b.part), `${F.name} · ${b.title[0]}${b.title.slice(1).toLowerCase()} board`, 'board', w, h, { color: F.primary, front: L.nodes, ...(fields.length ? withRows(fields, [{}]) : {}) });
}
/**
 * Track space i at height `top`: big enough for four player tokens (one in each corner). Space 0 has a Start pivot,
 * where setup puts every player's marker.
 */
function trackSpace(d: Draw, i: number, top: number, track: string, color: string) {
  const cell = d.frame(TRACK_PAD + i * (TRACK_CELL + TRACK_GAP), top, TRACK_CELL, TRACK_CELL, { name: `Space ${i}` });
  if (i === 0) cell.pivot(TRACK_CELL / 2, TRACK_CELL / 2, { name: 'Start' });
  cell.path(roundRectPts(0, 0, TRACK_CELL, TRACK_CELL, 12), rgba(WHITE, i % 2 ? 0.06 : 0.11), { name: 'Cell', stroke: rgba(F.secondary, 0.45), sw: 1.5 });
  trackGlyphSmall(cell.frame(13, 13, 40, 40, { name: 'Glyph' }), track, rgba(color, 0.5));
  cell.text(0, 0, TRACK_CELL, TRACK_CELL, String(i), { name: 'Value', size: 24, font: TITLE, color: WHITE, align: 'center', verticalAlign: 'center' });
  return cell;
}
/** The track's glyph in a 40 × 40 box. */
function trackGlyphSmall(d: Draw, track: string, color: string) {
  if (track === 'energy') d.path(boltPts(9, 2, 22, 36), color, { name: 'Bolt' });
  else if (track === 'heat') d.path(flamePts(20, 2, 26, 36), color, { name: 'Flame' });
  else if (track === 'efficiency' || track === 'metalurgy') d.path(gearPts(20, 20, 18, 14, 9, 0.45), color, { name: 'Gear' });
  else if (track === 'usage' || track === 'cost' || track === 'upkeep') d.path(boltPts(9, 2, 22, 36), color, { name: 'Bolt' });
  else if (track === 'grid') d.path([P(20, 2), P(34, 38), P(6, 38)], color, { name: 'Pylon' });
  else d.star(2, 2, 36, 36, 8, 0.4, color, { name: 'Spark' });
}
/** Incinerator: a row per rarity (tall enough for resource tokens) above a Heat track with full-size spaces. */
const INC_ROW = { top: 72, h: 72, gap: 10 };
const INC_HEAT_TOP = INC_ROW.top + 3 * (INC_ROW.h + INC_ROW.gap) + 22;
export const INC = { w: trackWidth(HEAT_MAX), h: INC_HEAT_TOP + TRACK_CELL + 18 };
/** Centre of Heat space i, relative to the Incinerator's top-left corner. */
export const heatCell = (i: number) => ({ x: TRACK_PAD + i * (TRACK_CELL + TRACK_GAP) + TRACK_CELL / 2, y: INC_HEAT_TOP + TRACK_CELL / 2 });
export function incinerator(): Component {
  const L = new Layers('front'), d = L.draw();
  d.text(TRACK_PAD, 12, 400, 30, 'INCINERATOR', { name: 'Title', size: 22, font: TITLE, color: WHITE });
  d.text(TRACK_PAD, 44, 600, 14, 'One row per rarity · any number of resources in each', { name: 'Subtitle', size: 7.5, color: F.secondary, letterSpacing: 2, textTransform: 'uppercase' });
  fixedArt(d, 'flame', INC.w - TRACK_PAD - 46, 12, 46, { opacity: 0.9 });
  RARITIES.forEach((r, i) => {
    const y = INC_ROW.top + i * (INC_ROW.h + INC_ROW.gap);
    d.path(roundRectPts(TRACK_PAD, y, INC.w - TRACK_PAD * 2, INC_ROW.h, 14), 'rgba(0, 0, 0, 0.24)', { name: `${r} row`, stroke: rgba(F.secondary, 0.35), sw: 1.5 });
    fixedIcon(d, r, TRACK_PAD + 12, y + 12, 48);
    d.text(TRACK_PAD + 72, y, 120, INC_ROW.h, r.toUpperCase(), { name: 'Label', size: 11, color: rgba(WHITE, 0.75), letterSpacing: 1.5, verticalAlign: 'center' });
  });
  d.text(TRACK_PAD, INC_HEAT_TOP - 18, 200, 14, 'Heat', { name: 'Heat', size: 7.5, color: F.secondary, letterSpacing: 2, textTransform: 'uppercase' });
  for (let i = 0; i <= HEAT_MAX; i++) trackSpace(d, i, INC_HEAT_TOP, 'heat', trackColor('heat'));
  return component(ID.c('incinerator'), `${F.name} · Incinerator`, 'board', INC.w, INC.h, { color: F.primary, front: L.nodes });
}

/** Signs naming the action grid's sections on the table. */
export const signRows = () => [
  { key: 'production', title: 'Production', art: 'factory', tone: toneOf('production', 'production') },
  ...F.professions.map(p => ({ key: p.key, title: p.label, art: p.art, tone: toneOf(p.key, 'processing') })),
  { key: 'processing', title: 'Processing', art: TYPES.processing.art, tone: toneOf('production', 'processing') },
  { key: 'innovation', title: 'Innovation', art: TYPES.innovation.art, tone: toneOf('production', 'innovation') },
];
export const SIGN = { w: 340, h: 72 };
export function signs(): Component {
  const L = new Layers('front'), d = L.draw();
  d.rect(0, 0, SIGN.w, SIGN.h, F.primary, { name: 'Field', bindings: { fill: bound('{{tone}}') } });
  d.path(roundRectPts(6, 6, SIGN.w - 12, SIGN.h - 12, 10), 'transparent', { name: 'Inset', stroke: rgba(F.secondary, 0.6), sw: 1.5 });
  // A column centres the hugging row across the sign; the row centres its glyph and title vertically.
  const centre = d.frame(0, 0, SIGN.w, SIGN.h, { name: 'Centre', layout: 'column', align: 'center' });
  const row = centre.frame(0, 0, 10, SIGN.h, { name: 'Content', layout: 'row', gap: 12, align: 'center', widthMode: 'hug' });
  art(row.frame(0, 0, 40, 40, { name: 'Glyph', bindings: shownWhen('{{art}}') }), 0, 0, 40);
  row.text(0, 0, 10, 44, '{{title}}', { name: 'Title', size: 28, font: TITLE, color: WHITE, letterSpacing: 2, textTransform: 'uppercase', widthMode: 'hug', verticalAlign: 'center' });
  return component(ID.c('signs'), `${F.name} · Table signs`, 'board', SIGN.w, SIGN.h, { color: F.primary, front: L.nodes, ...withRows(['key', 'title', 'art', 'tone'], signRows()) });
}

/** The setup button: runs setup from the Setup script (src/setup.lua). Shows a marker and the three slot joints. */
export const SETUP_BUTTON = { w: SIGN.w, h: 64 };
export function setupButton(factions: Faction[] = [F]): Component {
  const L = new Layers('front'), d = L.draw(), { w, h } = SETUP_BUTTON, one = factions.length === 1;
  const plate = one ? F.secondary : GAME.secondary, ink = one ? F.primary : GAME.primary;
  d.rect(0, 0, w, h, plate, { name: 'Plate', radius: 14, stroke: shade(plate), strokeWidth: 2 });
  factions.forEach((f, i) => d.nest(12 + i * 12, h / 2 - 15 - (factions.length - 1) * 4 + i * 8, 30, 30, ID.of(f, 'markers'), { name: `${f.name} marker` }));
  const left = 54 + (factions.length - 1) * 12;
  RARITIES.forEach((r, i) => d.path(rarityShape(r, left + i * 18, h / 2, 7.5), ink, { name: `${r} joint` }));
  d.text(left + 54, 8, w - left - 64, 28, `Set up ${one ? F.name : GAME.name}`, { name: 'Label', size: 20, font: TITLE, color: ink, textTransform: 'uppercase', letterSpacing: 1.2, verticalAlign: 'center', autoFontSize: true, minFontSize: 12 });
  d.text(left + 54, 36, w - left - 64, 18, 'Markers · sockets · supports for empty slots', { name: 'Hint', size: 9, color: ink, verticalAlign: 'center', autoFontSize: true, minFontSize: 6 });
  return component(one ? ID.c('setup') : ID.g('setup'), one ? `${F.name} · Setup button` : `${GAME.name} · Setup button`, 'button', w, h, { front: L.nodes, action: 'setup' });
}

// ---------------------------------------------------------------- tokens and supplies
export function resourceTokens(): Component {
  const L = new Layers('front'), d = L.draw();
  F.resources.forEach(r => d.nest(0, 0, 64, 64, ID.res(r.key), { name: r.name, visibilityField: '{{key}}', visibilityValue: r.key }));
  return component(ID.c('resources'), `${F.name} · Resources`, 'token', 64, 64, {
    front: L.nodes, ...withRows(['key', 'name', 'rarity'], F.resources.map(r => ({ key: r.key, name: r.name, rarity: r.rarity }))), hand: true, stackable: true,
  });
}
export function flammable(): Component {
  const L = new Layers('front'), d = L.draw();
  const diamond = d.frame(0, 0, 52, 52, { name: 'Diamond', rotation: 45 });
  diamond.rect(9, 9, 34, 34, WHITE, { name: 'Sign', radius: 4, stroke: trackColor('heat'), strokeWidth: 3.5 });
  d.path(flamePts(26, 12, 20, 26), INK, { name: 'Flame' });
  d.rect(15, 38, 22, 3, INK, { name: 'Ground', radius: 1.5 });
  return component(ID.c('flammable'), `${F.name} · Flammable marker`, 'token', 52, 52, { front: L.nodes, stackable: true });
}

// One player plays each faction, so a faction brings the pieces of a single player: its workers and an endless supply of
// markers for every track and space it marks, both in its own colours.
/**
 * A worker in the faction's colours: a Boilerwrights worker has a pressure gauge on its chest, a Technocracy worker a
 * cog with a bolt.
 */
export function workers(): Component {
  const L = new Layers('front'), d = L.draw();
  d.ell(12, 1, 18, 18, F.secondary, { name: 'Head', stroke: shade(F.secondary), strokeWidth: 1.5 });
  d.path(workerPts(2, 16, 38, 31), mix(F.primary, WHITE, 0.12), { name: 'Body', stroke: F.secondary, sw: 2 });
  if (F.key === 'boilerwrights') {
    d.ell(14, 23, 14, 14, F.secondary, { name: 'Gauge' });
    d.line([P(21, 30), P(25, 26)], F.primary, 1.8, { name: 'Needle' });
  } else factionGlyph(F.key, d, 13, 22, 16, F.secondary, F.primary);
  return component(ID.c('workers'), `${F.name} · Worker`, 'token', 42, 48, { front: L.nodes, hand: true, stackable: true });
}
/** A faction's marker (its player tokens): a disc of its second colour with its glyph, used on every track and space its player marks. */
export function markers(): Component {
  const L = new Layers('front'), d = L.draw();
  d.ell(1, 1, 28, 28, F.secondary, { name: 'Disc', stroke: F.primary, strokeWidth: 2.5 });
  d.ring(15, 15, 9, rgba(F.primary, 0.35), 1.5, { name: 'Ring' });
  factionGlyph(F.key, d, 7, 6, 16, F.primary, F.secondary);
  return component(ID.c('markers'), `${F.name} · Marker`, 'token', 30, 30, { front: L.nodes, hand: true, stackable: true });
}
/** An infinite supply bin: taking its piece leaves another. */
export function supplyBag(key: string, label: string, componentId: string, row: number, picture: (d: Draw) => void, color = F.primary): Component {
  const L = new Layers('front'), d = L.draw();
  d.path(roundRectPts(4, 22, 112, 98, 16), color, { name: 'Bin', stroke: shade(color), sw: 2 });
  d.rect(0, 14, 120, 16, F.secondary, { name: 'Rim', radius: 6 });
  picture(d);
  d.text(8, 100, 104, 16, label, { name: 'Label', size: 8, color: WHITE, align: 'center', verticalAlign: 'center', letterSpacing: 1, textTransform: 'uppercase', autoFontSize: true, minFontSize: 5 });
  return component(ID.g(`supply-${key}`), `Supply · ${label}`, 'bag', 120, 124, { front: L.nodes, bag: { infinite: { componentId, row } } });
}
export const resourceSupplies = () => F.resources.map((r, row) =>
  supplyBag(`${F.key}-${r.key}`, r.plural, ID.c('resources'), row, d => d.nest(30, 38, 60, 60, ID.res(r.key), { name: r.name }), mix(F.primary, '#000000', 0.15)));
export const markerSupply = () => supplyBag(`${F.key}-markers`, `${F.name} markers`, ID.c('markers'), 0, d => {
  d.nest(38, 46, 44, 44, ID.c('markers'), { name: 'Marker' });
});
export const flammableSupply = () => supplyBag('flammable', 'Flammable', ID.c('flammable'), 0, d => {
  const f = d.frame(36, 44, 48, 48, { name: 'Sign', rotation: 45 }); f.rect(8, 8, 32, 32, WHITE, { radius: 4, stroke: trackColor('heat'), strokeWidth: 3 });
  d.path(flamePts(60, 52, 18, 24), INK, { name: 'Flame' });
}, mix(F.primary, '#000000', 0.15));

// ---------------------------------------------------------------- a faction's other tokens and its upgrades
/** A token of the faction's (Power Supply, Electricity Cost token, Resupplier): a disc in its colours with its art and name. */
export function pieceToken(piece: Piece): Component {
  const L = new Layers('front'), d = L.draw();
  d.ell(2, 2, 60, 60, F.primary, { name: 'Disc', stroke: F.secondary, strokeWidth: 3 });
  fixedArt(d, piece.art, 14, 10, 36);
  d.text(4, 44, 56, 12, piece.name.split(' ')[0].toUpperCase(), { name: 'Label', size: 6.5, color: WHITE, align: 'center', letterSpacing: 0.8, autoFontSize: true, minFontSize: 4 });
  return component(ID.c(piece.part), `${F.name} · ${piece.name}`, 'token', 64, 64, { front: L.nodes, hand: true, stackable: true });
}
export const pieceSupply = (piece: Piece) => supplyBag(`${F.key}-${piece.part}`, piece.plural, ID.c(piece.part), 0, d => {
  d.nest(34, 40, 52, 52, ID.c(piece.part), { name: piece.name });
}, mix(F.primary, '#000000', 0.15));

/** Upgrade cards: a portrait card with its name, art, effect and VP. */
export function upgrades(): Component {
  const L = new Layers('front'), d = L.draw();
  portraitHeader(d, 'Upgrade');
  backdrop(d, 125, 140, 54);
  art(d, 87, 102, 76);
  d.text(16, 214, 218, 90, '{{effect}}', { name: 'Effect', size: 14, minFontSize: 8, autoFontSize: true, lineHeight: 1.3, verticalAlign: 'start' });
  const vp = d.frame(170, 300, 64, 22, { name: 'VP', fill: F.secondary, radius: 11 });
  vp.text(0, 0, 64, 22, '{{vp}} VP', { name: 'VP', size: 11, font: TITLE, color: F.primary, align: 'center', verticalAlign: 'center' });
  footer(d, 16, 332, 140);
  const rows = (F.upgrades ?? []).map(u => ({ name: u.name, art: u.art, effect: u.effect, vp: u.vp, copies: String(u.copies) }));
  return component(ID.c('upgrades'), `${F.name} · Upgrades`, 'card', 250, 350, { clipContent: true,
    color: PAPER, front: L.nodes, back: back(250, 350, 'Upgrade'), ...withRows(['name', 'art', 'effect', 'vp', 'copies'], rows), flippable: true, hand: true, stackable: true, shufflable: true,
  });
}

// ---------------------------------------------------------------- the combined game's start popups
const POPUP_SETTINGS = { anchor: 'center' as const, blur: true, closable: false, draggable: true };
/** Asks the host how many play (for now, 2 only). Its layers named "N players" run choosePlayers. */
export function playersPopup(): Component {
  const L = new Layers('front'), d = L.draw(), w = 420, h = 230;
  d.rect(0, 0, w, h, GAME.primary, { name: 'Card', radius: 18, stroke: GAME.secondary, strokeWidth: 2 });
  d.text(0, 22, w, 40, GAME.name.toUpperCase(), { name: 'Title', size: 30, font: WORDMARK, color: GAME.secondary, align: 'center' });
  d.text(0, 70, w, 24, 'How many players will play?', { name: 'Question', size: 17, color: WHITE, align: 'center' });
  const option = d.frame(w / 2 - 90, 112, 180, 52, { name: '2 players', fill: GAME.secondary, radius: 12 });
  option.text(0, 0, 180, 52, '2 PLAYERS', { name: 'Label', size: 20, font: TITLE, color: GAME.primary, align: 'center', verticalAlign: 'center', letterSpacing: 1.5 });
  d.text(24, 178, w - 48, 36, 'The host chooses. Then each player takes a seat and picks a faction, which puts its table on the table.', { name: 'Note', size: 10.5, color: rgba(WHITE, 0.7), align: 'center', verticalAlign: 'center' });
  return component(ID.g('popup-players'), `${GAME.name} · Players`, 'popup', w, h, { front: L.nodes, action: 'choosePlayers', popup: POPUP_SETTINGS });
}
/** Asks a seat for its faction: one button per faction, dimmed and named once someone has taken it. Runs chooseFaction. */
export function factionPopup(): Component {
  const L = new Layers('front'), d = L.draw(), cardW = 200, gap = 20, w = FACTIONS.length * cardW + (FACTIONS.length + 1) * gap, h = 330;
  d.rect(0, 0, w, h, GAME.primary, { name: 'Card', radius: 18, stroke: GAME.secondary, strokeWidth: 2 });
  d.text(gap, 18, w - gap * 2, 30, '{{player}}, choose your faction', { name: 'Question', size: 20, font: TITLE, color: WHITE, align: 'center', autoFontSize: true, minFontSize: 12 });
  const current = F;
  FACTIONS.forEach((f, i) => {
    useFaction(f);
    const taken = `{{memory.takenBy.${f.key}}}`;
    const b = d.frame(gap + i * (cardW + gap), 64, cardW, 246, { name: f.name, fill: f.primary, radius: 14, stroke: f.secondary, strokeWidth: 2 });
    b.path(circlePts(cardW / 2, 66, 46), mix(f.primary, WHITE, 0.12), { name: 'Emblem ring', stroke: f.secondary, sw: 3 });
    fixedArt(b, f.emblem, cardW / 2 - 32, 34, 64);
    b.text(0, 122, cardW, 30, f.name.toUpperCase(), { name: 'Name', size: 20, font: WORDMARK, color: f.secondary, align: 'center' });
    b.text(14, 156, cardW - 28, 60, f.theme, { name: 'Theme', size: 11, color: WHITE, align: 'center', verticalAlign: 'start', lineHeight: 1.3, autoFontSize: true, minFontSize: 7 });
    const shade = b.frame(0, 0, cardW, 246, { name: 'Taken', fill: rgba('#000000', 0.55), radius: 14, bindings: shownWhen(taken) });
    shade.text(10, 200, cardW - 20, 34, `Taken by ${taken}`, { name: 'Taken by', size: 13, font: TITLE, color: WHITE, align: 'center', verticalAlign: 'center', autoFontSize: true, minFontSize: 8 });
  });
  useFaction(current);
  return component(ID.g('popup-faction'), `${GAME.name} · Choose a faction`, 'popup', w, h, {
    front: L.nodes, action: 'chooseFaction', popup: POPUP_SETTINGS, ...withRows(['player'], [{ player: 'Player 1' }]),
  });
}
