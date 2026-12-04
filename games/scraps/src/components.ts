// Component (template) builders. Every card type is one component whose CSV rows are the cards. Icons, art and
// resource faces are designed once and nested, so changing them updates every card.
import type { Component } from '../../../src/domain';
import { ART, RESOURCE_ART, boltPts, rarityOutline, rarityShape, shade, tint } from './art';
import {
  FACTION, GAME, JOINED, FULL, KEYWORDS, MODULES, RARITIES, REMINDER, RESOURCES, RULEBOOK, SUPPORTS, TRACKS,
  ENGINEERING_MAX, ENGINE_MAX, HEAT_MAX, PLASMA_MAX, type Action, type Module, type Rarity, type Resource,
} from './content';
import {
  type Draw, INK, Layers, MUTED, P, PAPER, TITLE, WHITE, WORDMARK, adjust, bound, circlePts, component, flamePts, gearPts, mix, rgba, roundRectPts,
  shownWhen, withRows, workerPts,
} from './kit';

const F = FACTION;
const SEAM = '#2B2F36', SEAM_MARK = '#D9DEE5', RULE = rgba(INK, 0.14);
export const ID = {
  icons: 'sc-icons', res: (key: string) => `sc-resource-${key}`, art: (n: number) => `sc-art-${n}`,
  c: (part: string) => `sc-conductors-${part}`, g: (part: string) => `sc-${part}`,
};

// ---------------------------------------------------------------- icon system
type IconRow = { code: string; kind: string; rarity: string; socket: string; letter: string; faction: string; track: string; n: string };
const icon = (code: string, kind: string, extra: Partial<IconRow> = {}): IconRow =>
  ({ code, kind, rarity: '', socket: '', letter: '', faction: '', track: '', n: '', ...extra });
const MARKS: [string, Partial<IconRow>][] = [
  ['', {}], ['o', { socket: 'o' }], ...['A', 'B', 'C'].map(l => [l, { letter: l }] as [string, Partial<IconRow>]),
  ...['A', 'B', 'C'].map(l => [`o${l}`, { socket: 'o', letter: l }] as [string, Partial<IconRow>]), [F.key, { faction: F.key }],
];
/** Row 0 is the "unknown code" icon, so a typo in a card's data shows a question mark. */
export const ICON_ROWS: IconRow[] = [
  icon('?', 'unknown'),
  ...RARITIES.flatMap(rarity => MARKS.map(([mark, extra]) => icon(mark ? `${rarity}:${mark}` : rarity, 'rarity', { rarity, ...extra }))),
  ...RESOURCES.map(r => icon(r.key, 'resource', { rarity: r.rarity })),
  ...TRACKS.flatMap(t => Array.from({ length: t.max }, (_, i) => icon(`${t.key}:${i + 1}`, 'track', { track: t.key, n: String(i + 1) }))),
  icon('or', 'or'),
];
export const ICON_CODES = ICON_ROWS.map(r => r.code);
/** Converter that turns an icon code into its row of the icon component ("/" also reads as "or"). */
const ICON_MAP = { name: 'map', args: [[...ICON_ROWS.map((r, i) => `${r.code}=${i}`), `/=${ICON_CODES.indexOf('or')}`].join('; ')] };

function trackGlyph(d: Draw, track: string, color: string) {
  if (track === 'energy') d.path(boltPts(22, 6, 56, 88), color, { name: 'Bolt' });
  else if (track === 'heat') d.path(flamePts(50, 6, 64, 88), color, { name: 'Flame' });
  else if (track === 'engineering') { d.path(gearPts(50, 50, 42, 33, 9, 0.45), color, { name: 'Gear' }); }
  else d.star(8, 8, 84, 84, 8, 0.4, color, { name: 'Spark' });
}

export function icons(): Component {
  const L = new Layers('icon'), d = L.draw();
  d.ell(4, 4, 92, 92, WHITE, { name: 'Backing', visibilityField: '{{kind}}', visibilityValue: 'rarity' });
  for (const r of RARITIES) {
    rarityOutline(d, r, INK, 7, { visibilityField: '{{kind}}:{{rarity}}:{{faction}}', visibilityValue: `rarity:${r}:` });
    rarityOutline(d, r, F.primary, 9, { name: `${r} (${F.name})`, visibilityField: '{{kind}}:{{rarity}}:{{faction}}', visibilityValue: `rarity:${r}:${F.key}` });
  }
  const mark = d.frame(0, 0, 100, 100, { name: `${F.name} mark`, visibilityField: '{{faction}}', visibilityValue: F.key });
  mark.ell(26, 26, 48, 48, F.primary); mark.path(boltPts(35, 31, 30, 38), F.secondary);
  d.ring(50, 50, 18, INK, 5, { name: 'Socket', visibilityField: '{{socket}}', visibilityValue: 'o' });
  d.text(0, 0, 100, 100, '{{letter}}', { name: 'Letter', size: 44, font: TITLE, align: 'center', verticalAlign: 'center', visibilityField: '{{socket}}', visibilityValue: '', bindings: shownWhen('{{letter}}') });
  d.text(30, 30, 40, 40, '{{letter}}', { name: 'Socket letter', size: 22, font: TITLE, align: 'center', verticalAlign: 'center', visibilityField: '{{socket}}', visibilityValue: 'o', bindings: shownWhen('{{letter}}') });
  for (const r of RESOURCES) d.nest(0, 0, 100, 100, ID.res(r.key), { name: r.name, visibilityField: '{{code}}', visibilityValue: r.key });
  for (const t of TRACKS) {
    const chip = d.frame(0, 0, 100, 100, { name: t.name, visibilityField: '{{track}}', visibilityValue: t.key });
    chip.path(roundRectPts(4, 4, 92, 92, 24), t.color, { name: 'Badge', stroke: shade(t.color), sw: 4 });
    trackGlyph(chip, t.key, rgba(WHITE, 0.32));
    chip.text(0, 0, 100, 100, '{{n}}', { name: 'Amount', size: 60, font: TITLE, color: WHITE, align: 'center', verticalAlign: 'center', textStroke: shade(t.color), textStrokeWidth: 5 });
  }
  // Drawn in a narrow middle band: card slots show "or" narrow, cropping the sides.
  d.line([P(43, 94), P(57, 6)], MUTED, 8, { name: 'Or (slash)', visibilityField: '{{kind}}', visibilityValue: 'or' });
  const unknown = d.frame(0, 0, 100, 100, { name: 'Unknown code', visibilityField: '{{kind}}', visibilityValue: 'unknown' });
  unknown.ell(6, 6, 88, 88, '#B8BBC2'); unknown.text(0, 0, 100, 100, '?', { size: 56, font: TITLE, color: WHITE, align: 'center', verticalAlign: 'center' });
  return component(ID.icons, 'Icons · Costs and gains', 'artwork', 100, 100, { front: L.nodes, ...withRows(Object.keys(ICON_ROWS[0]), ICON_ROWS) });
}

/** Each resource is its own artwork: a tinted rectangular token, the rarity outline in the resource colour and its picture. */
export function resourceArt(r: Resource): Component {
  const L = new Layers('res'), d = L.draw();
  d.path(roundRectPts(1.5, 1.5, 97, 97, 12), tint(r.color), { name: 'Token', stroke: shade(r.color), sw: 2 });
  rarityOutline(d, r.rarity, r.color, 6);
  RESOURCE_ART[r.key](d, r.color, shade(r.color), tint(r.color));
  return component(ID.res(r.key), `Resource · ${r.name}`, 'artwork', 100, 100, { front: L.nodes });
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
        dataRow: bound(`{{${field}}}`, ICON_MAP), ...shownWhen(`{{${field}}}`),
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
  return d.nest(x, y, size, size, ID.icons, { name: code, dataSource: 'row', dataRow: ICON_CODES.indexOf(code), ...props });
}
const PAY = ['pay1', 'pay2', 'pay3', 'pay4', 'pay5', 'pay6'], GAIN = ['gain1', 'gain2', 'gain3', 'gain4'];
const iconFields = (pay: string[] = [], gain: string[] = []) => ({
  ...Object.fromEntries(PAY.map((f, i) => [f, pay[i] ?? ''])), ...Object.fromEntries(GAIN.map((f, i) => [f, gain[i] ?? ''])),
});

// ---------------------------------------------------------------- card art library
export function artLibrary(): Component[] {
  const chunks: Component[] = [];
  let L = new Layers('art1'), keys: string[] = [];
  const flush = () => {
    const n = chunks.length + 1;
    chunks.push(component(ID.art(n), `Art · Illustrations ${n}`, 'artwork', 100, 100, { front: L.nodes, ...withRows(['art'], keys.map(art => ({ art }))) }));
    L = new Layers(`art${n + 1}`); keys = [];
  };
  for (const key of Object.keys(ART)) {
    const probe = new Layers('probe'); ART[key](probe.draw(probe.draw().frame(0, 0, 100, 100).parent));
    if (L.nodes.length + probe.nodes.length + 1 > 290) flush();
    ART[key](L.draw().frame(0, 0, 100, 100, { name: key, visibilityField: '{{art}}', visibilityValue: key })); keys.push(key);
  }
  flush();
  return chunks;
}
let artChunks: Component[] = [];
export function setArtChunks(chunks: Component[]) { artChunks = chunks; }
/** Card art from the row's {{art}} field. */
function art(d: Draw, x: number, y: number, size: number) { artChunks.forEach(c => d.nest(x, y, size, size, c.id, { name: 'Art' })); }
/** A fixed illustration, independent of the row data. */
function fixedArt(d: Draw, key: string, x: number, y: number, size: number, props = {}) {
  const chunk = artChunks.find(c => c.rows.some(r => r.art === key))!;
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
const CHIPS: Record<string, { color: string; width: number }> = {
  open: { color: '#2F7F86', width: 40 }, incinerate: { color: '#D9482B', width: 66 }, overtime: { color: '#5B5F97', width: 58 },
};
/**
 * A column of the card body: keyword chips, a pay row and a gain row below it, effect text, then `extra`. Costs sit on a
 * warm translucent panel and effects (gains, effect text and `extra`) on a cool one, so they tell apart at a glance. A
 * rules reminder goes under them, outside the panels.
 */
const COST_TINT = rgba('#C0533A', 0.13), EFFECT_TINT = rgba('#2F7F86', 0.13);
function body(d: Draw, x: number, y: number, w: number, h: number, size: number, textSize: number, opts: { extra?: (col: Draw) => void } = {}) {
  const col = d.frame(x, y, w, h, { name: 'Body', layout: 'column', gap: 5, align: 'start' });
  const chips = col.frame(0, 0, w, 16, { name: 'Keywords', layout: 'row', gap: 4, widthMode: 'fill', bindings: shownWhen('{{open}}{{incinerate}}{{overtime}}') });
  for (const k of KEYWORDS) {
    const chip = chips.frame(0, 0, CHIPS[k.key].width, 16, { name: k.label, fill: CHIPS[k.key].color, radius: 8, bindings: shownWhen(`{{${k.key}}}`) });
    chip.text(0, 0, CHIPS[k.key].width, 16, k.label.toUpperCase(), { name: 'Label', size: 7.5, color: WHITE, align: 'center', verticalAlign: 'center', letterSpacing: 0.8, fontWeight: 600 });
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
function footer(d: Draw, x: number, y: number, w: number, text = F.name) {
  d.text(x, y, w, 12, text.toUpperCase(), { name: 'Faction', size: 6.5, color: MUTED, letterSpacing: 1.5 });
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
  fixedArt(d, 'emblem', w / 2 - r * 0.66, cy - r * 0.66, r * 1.32);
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
const actionLabel = (a: Action) => MODULES[a.module].label;
/**
 * An action's header colour: the faction colour with its saturation set by the action's type (production muted,
 * Innovation vivid) and its hue turned slightly by profession (Engineering bluer, Incineration greener).
 */
const TYPE_SATURATION = { production: 0.2, processing: 0.8, innovation: 1.6 }, PROFESSION_TURN: Record<Module, number> = { production: 0, engineering: 14, incineration: -16 };
export const toneOf = (module: Module, type: keyof typeof TYPE_SATURATION) => adjust(F.primary, PROFESSION_TURN[module], TYPE_SATURATION[type]);
const actionType = (a: Action) => a.module === 'production' ? 'production' : a.special ? 'innovation' : 'processing';
/** The footer of an action: the faction on the left, the action type with its icon on a toned disc on the right. */
function actionFooter(d: Draw, x: number, y: number, w: number) {
  footer(d, x, y, w - 78);
  d.text(x + w - 108, y, 88, 12, '{{type}}', { name: 'Type', size: 6.5, color: MUTED, letterSpacing: 1.5, align: 'end', textTransform: 'uppercase' });
  backdrop(d, x + w - 7, y + 5, 9, 1, false, true);
  for (const [key, t] of Object.entries(TYPES)) fixedArt(d, t.art, x + w - 14, y - 2, 14, { visibilityField: '{{type}}', visibilityValue: t.title, name: `${key} icon` });
}
const actionRow = (a: Action) => ({
  name: a.name, art: a.art, label: actionLabel(a), type: TYPES[actionType(a)].title, tone: toneOf(a.module, actionType(a)), workers: String(a.workers), slot: a.slot ?? '',
  open: a.open ? 'yes' : '', incinerate: a.incinerate ? 'yes' : '', overtime: a.overtime ? 'yes' : '',
  ...iconFields(a.pay, a.gain), effect: a.effect, reminder: a.reminder ?? '', choice: a.choice ? 'yes' : '', copies: String(a.copies),
});
const ACTION_COLUMNS = ['name', 'art', 'label', 'type', 'tone', 'workers', 'slot', 'open', 'incinerate', 'overtime', ...PAY, ...GAIN, 'effect', 'reminder', 'choice', 'copies'];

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
  return component(ID.c('joined-actions'), `${F.name} · Joined actions`, 'card', 175, 250, {
    color: PAPER, front: L.nodes, back: back(175, 250, 'Joined action'), ...withRows(ACTION_COLUMNS, JOINED.map(actionRow)),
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
  body(d, 14, 88, 322, 142, 26, 14, { extra: col => {
    const choice = col.frame(0, 0, 312, 28, { name: 'Choice', layout: 'row', gap: 10, align: 'center', widthMode: 'fill', bindings: shownWhen('{{choice}}') });
    choice.text(0, 0, 92, 28, 'MARK ONE WITH YOUR PLAYER TOKEN', { name: 'Label', size: 6.5, color: MUTED, letterSpacing: 0.6, verticalAlign: 'center', fontWeight: 600 });
    for (const key of ['steam', 'oil', 'solar']) {
      const spot = choice.frame(0, 0, 50, 28, { name: key, fill: rgba(F.primary, 0.08), radius: 14 });
      spot.nest(2, 2, 24, 24, ID.res(key), { name: key });
      spot.ring(38, 14, 9, rgba(F.primary, 0.45), 1.5, { name: 'Token spot' });
    }
  } });
  actionFooter(d, 14, 234, 322);
  return component(ID.c('actions'), `${F.name} · Actions`, 'card', 350, 250, {
    color: PAPER, front: L.nodes, back: back(350, 250, 'Action'), ...withRows(ACTION_COLUMNS, FULL.map(actionRow)),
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
  const rows = SUPPORTS.map(s => ({ name: s.name, art: s.art, rarity: s.rarity, open: '', incinerate: '', overtime: '', ...iconFields(s.pay, s.gain), effect: s.effect, reminder: s.reminder ?? '', copies: String(s.copies) }));
  return component(ID.c('supports'), `${F.name} · Supporting actions`, 'card', 175, 250, {
    color: PAPER, front: L.nodes, back: back(175, 250, 'Support', true), ...withRows(['name', 'art', 'rarity', 'open', 'incinerate', 'overtime', ...PAY, ...GAIN, 'effect', 'reminder', 'copies'], rows),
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
  return component(ID.c('units'), `${F.name} · Units`, 'card', 250, 350, {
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
  return component(ID.c('buildings'), `${F.name} · Buildings`, 'card', 250, 350, {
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
  const row = { name: 'New Achievement', art: 'trophy', vp: '?', cost1: 'uncommon', cost2: 'common:A', cost3: 'common:A', cost4: '', cost5: '', cost6: '' };
  return component(ID.c('achievements'), `${F.name} · Achievements`, 'card', 250, 175, {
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
  costRow(d, start, 16, 82, 240, 28, 'Start');
  d.text(262, 82, 74, 28, '{{gold}} gold', { name: 'Gold', size: 12, font: TITLE, color: '#9C7417', align: 'end', verticalAlign: 'center' });
  d.text(16, 122, 318, 70, '{{effect}}', { name: 'Effect', size: 12.5, minFontSize: 7, autoFontSize: true, lineHeight: 1.3, verticalAlign: 'start' });
  d.rect(0, 200, 350, 50, rgba(F.primary, 0.1), { name: 'Activate band' });
  d.text(16, 200, 318, 50, 'ACTIVATE (once per round): buy a Unit as a free action.', { name: 'Activate', size: 10.5, color: F.primary, verticalAlign: 'center', fontWeight: 600 });
  const row = { name: 'New Operator', art: 'engineer', start1: 'steam', start2: 'oil', start3: '', start4: '', start5: '', gold: '2', effect: 'TBA. Add the faction’s operators as rows in Data bindings: starting resources, gold and a minor effect.' };
  return component(ID.c('operators'), `${F.name} · Operators`, 'board', 350, 250, {
    color: PAPER, front: L.nodes, back: back(350, 250, 'Operator'), ...withRows(Object.keys(row), [row]), flippable: true,
  });
}

// ---------------------------------------------------------------- reminder and rulebook
export function reminder(): Component {
  const L = new Layers('front'), d = L.draw();
  d.rect(0, 0, 280, 62, F.primary, { name: 'Header' });
  fixedArt(d, 'emblem', 228, 11, 40);
  d.text(16, 8, 200, 30, F.name, { name: 'Faction', size: 20, font: TITLE, color: WHITE });
  d.text(16, 40, 200, 14, 'Reminder', { name: 'Subtitle', size: 7.5, color: F.secondary, letterSpacing: 2, textTransform: 'uppercase' });
  const col = d.frame(16, 72, 248, 318, { name: 'Sections', layout: 'column', gap: 6, align: 'start' });
  const section = (label: string) => {
    col.text(0, 0, 248, 14, label.toUpperCase(), { name: label, size: 7, color: F.primary, letterSpacing: 1.5, fontWeight: 600, widthMode: 'fill', heightMode: 'hug' });
    col.rect(0, 0, 248, 1, rgba(F.primary, 0.3), { name: 'Rule', widthMode: 'fill' });
  };
  section('Resources');
  for (const r of RESOURCES) {
    const row = col.frame(0, 0, 248, 20, { name: r.name, layout: 'row', gap: 8, align: 'center', widthMode: 'fill' });
    row.nest(0, 0, 20, 20, ID.res(r.key), { name: 'Icon' });
    row.text(0, 0, 150, 20, r.name, { name: 'Name', size: 9.5, verticalAlign: 'center' });
    row.text(0, 0, 70, 20, r.rarity, { name: 'Rarity', size: 8, color: MUTED, verticalAlign: 'center', align: 'end' });
  }
  section('Tracks');
  col.text(0, 0, 248, 20, '{{tracks}}', { name: 'Tracks', size: 8.6, lineHeight: 1.35, widthMode: 'fill', heightMode: 'hug' });
  section('Keywords');
  col.text(0, 0, 248, 20, '{{keywords}}', { name: 'Keywords', size: 10, lineHeight: 1.35, widthMode: 'fill', heightMode: 'fill', autoFontSize: true, minFontSize: 6, verticalAlign: 'start' });
  return component(ID.c('reminder'), `${F.name} · Reminder card`, 'card', 280, 400, {
    color: PAPER, front: L.nodes, back: back(280, 400, 'Reminder'), ...withRows(['tracks', 'keywords'], [REMINDER]), flippable: true, hand: true,
  });
}

export function rulebook(): Component {
  const L = new Layers('front'), d = L.draw();
  d.rect(0, 0, 420, 92, F.primary, { name: 'Header' });
  d.text(28, 16, 300, 14, `${F.name} · Rulebook`, { name: 'Kicker', size: 8.5, color: F.secondary, letterSpacing: 2, textTransform: 'uppercase' });
  d.text(28, 32, 300, 48, '{{title}}', { name: 'Title', size: 26, minFontSize: 14, autoFontSize: true, font: TITLE, color: WHITE, verticalAlign: 'center' });
  backdrop(d, 368, 46, 30);
  fixedArt(d, 'emblem', 346, 24, 44);
  const page = d.frame(30, 110, 360, 450, { name: 'Page', layout: 'column', gap: 0, align: 'start' });
  page.text(0, 0, 360, 450, '{{body}}', { name: 'Body', size: 15, minFontSize: 7, autoFontSize: true, lineHeight: 1.42, widthMode: 'fill', heightMode: 'fill', verticalAlign: 'start' });
  d.rect(30, 570, 360, 1, rgba(F.primary, 0.22), { name: 'Rule' });
  d.text(30, 576, 360, 14, `${GAME.name.toUpperCase()}   ·   ${F.name.toUpperCase()}   ·   {{page}}`, { name: 'Page number', size: 7.5, color: MUTED, align: 'end', letterSpacing: 1 });
  const rows = RULEBOOK.map((p, i) => ({ page: String(i + 1), title: p.title, body: p.body }));
  return component(ID.c('rulebook'), `${F.name} · Rulebook`, 'book', 420, 600, { color: PAPER, front: L.nodes, ...withRows(['page', 'title', 'body'], rows) });
}

// ---------------------------------------------------------------- boards
export const TRACK_CELL = 66, TRACK_GAP = 8, TRACK_PAD = 24, TRACK_TOP = 72;
/** Centre of track cell i, relative to the board's top-left corner. */
export const trackCell = (i: number) => ({ x: TRACK_PAD + i * (TRACK_CELL + TRACK_GAP) + TRACK_CELL / 2, y: TRACK_TOP + TRACK_CELL / 2 });
export const trackWidth = (max: number) => TRACK_PAD * 2 + (max + 1) * (TRACK_CELL + TRACK_GAP) - TRACK_GAP;

function trackBoard(part: string, title: string, subtitle: string, track: string, max: number, glyph: string, rewards: boolean, note = ''): Component {
  const L = new Layers('front'), d = L.draw(), w = trackWidth(max), color = TRACKS.find(t => t.key === track)!.color;
  const h = TRACK_TOP + TRACK_CELL + (rewards ? 44 : 0) + (note ? 34 : 0) + 18;
  d.text(TRACK_PAD, 12, 400, 30, title, { name: 'Title', size: 22, font: TITLE, color: WHITE });
  d.text(TRACK_PAD, 44, 600, 14, subtitle, { name: 'Subtitle', size: 7.5, color: F.secondary, letterSpacing: 2, textTransform: 'uppercase' });
  fixedArt(d, glyph, w - TRACK_PAD - 46, 12, 46, { opacity: 0.9 });
  for (let i = 0; i <= max; i++) {
    const cell = trackSpace(d, i, TRACK_TOP, track, color);
    if (rewards) {
      const reward = cell.frame(0, TRACK_CELL + 6, TRACK_CELL, 34, { name: 'Reward', bindings: shownWhen(`{{r${i}}}`) });
      reward.rect(0, 0, TRACK_CELL, 34, rgba(F.secondary, 0.22), { radius: 8 });
      reward.text(2, 0, TRACK_CELL - 4, 34, `{{r${i}}}`, { name: 'Text', size: 8, color: WHITE, align: 'center', verticalAlign: 'center', autoFontSize: true, minFontSize: 5 });
    }
  }
  if (note) d.text(TRACK_PAD, h - 44, w - TRACK_PAD * 2, 24, note, { name: 'Note', size: 10, color: rgba(WHITE, 0.82), verticalAlign: 'center' });
  const rows = rewards ? withRows(Array.from({ length: max + 1 }, (_, i) => `r${i}`), [{}]) : {};
  return component(ID.c(part), `${F.name} · ${title[0]}${title.slice(1).toLowerCase()} board`, 'board', w, h, { color: F.primary, front: L.nodes, ...rows });
}
/** Track space i at height `top`: big enough for four player tokens (one in each corner). */
function trackSpace(d: Draw, i: number, top: number, track: string, color: string) {
  const cell = d.frame(TRACK_PAD + i * (TRACK_CELL + TRACK_GAP), top, TRACK_CELL, TRACK_CELL, { name: `Space ${i}` });
  cell.path(roundRectPts(0, 0, TRACK_CELL, TRACK_CELL, 12), rgba(WHITE, i % 2 ? 0.06 : 0.11), { name: 'Cell', stroke: rgba(F.secondary, 0.45), sw: 1.5 });
  trackGlyphSmall(cell.frame(13, 13, 40, 40, { name: 'Glyph' }), track, rgba(color, 0.5));
  cell.text(0, 0, TRACK_CELL, TRACK_CELL, String(i), { name: 'Value', size: 24, font: TITLE, color: WHITE, align: 'center', verticalAlign: 'center' });
  return cell;
}
/** The track's glyph in a 40 × 40 box. */
function trackGlyphSmall(d: Draw, track: string, color: string) {
  if (track === 'energy') d.path(boltPts(9, 2, 22, 36), color, { name: 'Bolt' });
  else if (track === 'heat') d.path(flamePts(20, 2, 26, 36), color, { name: 'Flame' });
  else if (track === 'engineering') d.path(gearPts(20, 20, 18, 14, 9, 0.45), color, { name: 'Gear' });
  else d.star(2, 2, 36, 36, 8, 0.4, color, { name: 'Spark' });
}
export const engineBoard = () => trackBoard('engine', 'ENGINE', `Energy · 0–${ENGINE_MAX}`, 'energy', ENGINE_MAX, 'bolt', false, 'Compressed Energy is worth 3 Energy. Spending Energy also gains Engineering (rate TBA).');
export const engineeringBoard = () => trackBoard('engineering', 'ENGINEERING', 'Unlocks & VP · TBA (fill r0…r15 in Data bindings)', 'engineering', ENGINEERING_MAX, 'gear', true);
export const plasmaBoard = () => trackBoard('plasma', 'PLASMA', 'Rewards & VP · TBA (fill r0…r10 in Data bindings)', 'plasma', PLASMA_MAX, 'plasma', true);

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
  for (let i = 0; i <= HEAT_MAX; i++) trackSpace(d, i, INC_HEAT_TOP, 'heat', TRACKS[1].color);
  return component(ID.c('incinerator'), `${F.name} · Incinerator`, 'board', INC.w, INC.h, { color: F.primary, front: L.nodes });
}

/** Signs naming the action grid's sections on the table. */
export const SIGNS = [
  { key: 'production', title: 'Production', art: 'factory', tone: toneOf('production', 'production') },
  { key: 'engineering', title: 'Engineering', art: 'bolt', tone: toneOf('engineering', 'processing') },
  { key: 'incineration', title: 'Incineration', art: 'flame', tone: toneOf('incineration', 'processing') },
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
  return component(ID.c('signs'), `${F.name} · Table signs`, 'board', SIGN.w, SIGN.h, { color: F.primary, front: L.nodes, ...withRows(['key', 'title', 'art', 'tone'], SIGNS) });
}

/** The setup button: runs setup from the Setup script (src/setup.lua). Shows a marker and the three slot joints. */
export const SETUP_BUTTON = { w: SIGN.w, h: 64 };
export function setupButton(): Component {
  const L = new Layers('front'), d = L.draw(), { w, h } = SETUP_BUTTON;
  d.rect(0, 0, w, h, F.secondary, { name: 'Plate', radius: 14, stroke: shade(F.secondary), strokeWidth: 2 });
  d.nest(12, h / 2 - 15, 30, 30, ID.c('markers'), { name: 'Marker' });
  RARITIES.forEach((r, i) => d.path(rarityShape(r, 54 + i * 18, h / 2, 7.5), F.primary, { name: `${r} joint` }));
  d.text(108, 8, w - 118, 28, `Set up ${F.name}`, { name: 'Label', size: 20, font: TITLE, color: F.primary, textTransform: 'uppercase', letterSpacing: 1.2, verticalAlign: 'center', autoFontSize: true, minFontSize: 12 });
  d.text(108, 36, w - 118, 18, 'Markers on the tracks · supports for empty slots', { name: 'Hint', size: 9, color: F.primary, verticalAlign: 'center', autoFontSize: true, minFontSize: 6 });
  return component(ID.c('setup'), `${F.name} · Setup button`, 'button', w, h, { front: L.nodes, action: 'setup' });
}

// ---------------------------------------------------------------- tokens and supplies
export function resourceTokens(): Component {
  const L = new Layers('front'), d = L.draw();
  RESOURCES.forEach(r => d.nest(0, 0, 64, 64, ID.res(r.key), { name: r.name, visibilityField: '{{key}}', visibilityValue: r.key }));
  return component(ID.c('resources'), `${F.name} · Resources`, 'token', 64, 64, {
    front: L.nodes, ...withRows(['key', 'name', 'rarity'], RESOURCES.map(r => ({ key: r.key, name: r.name, rarity: r.rarity }))), hand: true, stackable: true,
  });
}
export function flammable(): Component {
  const L = new Layers('front'), d = L.draw();
  const diamond = d.frame(0, 0, 52, 52, { name: 'Diamond', rotation: 45 });
  diamond.rect(9, 9, 34, 34, WHITE, { name: 'Sign', radius: 4, stroke: TRACKS[1].color, strokeWidth: 3.5 });
  d.path(flamePts(26, 12, 20, 26), INK, { name: 'Flame' });
  d.rect(15, 38, 22, 3, INK, { name: 'Ground', radius: 1.5 });
  return component(ID.c('flammable'), `${F.name} · Flammable marker`, 'token', 52, 52, { front: L.nodes, stackable: true });
}

// One player plays each faction, so a faction brings the pieces of a single player: its workers and an endless supply of
// markers for every track and space it marks, both in its own colours.
/** A Conductors worker: a verdigris figure with copper trim and a bolt on its chest. */
export function workers(): Component {
  const L = new Layers('front'), d = L.draw();
  d.ell(12, 1, 18, 18, F.secondary, { name: 'Head', stroke: shade(F.secondary), strokeWidth: 1.5 });
  d.path(workerPts(2, 16, 38, 31), mix(F.primary, WHITE, 0.12), { name: 'Body', stroke: F.secondary, sw: 2 });
  d.path(boltPts(15, 22, 12, 20), F.secondary, { name: 'Bolt' });
  return component(ID.c('workers'), `${F.name} · Worker`, 'token', 42, 48, { front: L.nodes, hand: true, stackable: true });
}
/** A Conductors marker: a copper disc with a verdigris bolt, used on every track and space the faction marks. */
export function markers(): Component {
  const L = new Layers('front'), d = L.draw();
  d.ell(1, 1, 28, 28, F.secondary, { name: 'Disc', stroke: F.primary, strokeWidth: 2.5 });
  d.ring(15, 15, 9, rgba(F.primary, 0.35), 1.5, { name: 'Ring' });
  d.path(boltPts(9, 6, 12, 18), F.primary, { name: 'Bolt' });
  return component(ID.c('markers'), `${F.name} · Marker`, 'token', 30, 30, { front: L.nodes, hand: true, stackable: true });
}
export function gold(): Component {
  const L = new Layers('front'), d = L.draw();
  d.path(gearPts(25, 25, 24.5, 22, 18, 0.5), '#C9961F', { name: 'Rim' });
  d.ell(4, 4, 42, 42, '#E8B83C', { name: 'Face', stroke: '#9C7417', strokeWidth: 1.5 });
  d.text(0, 0, 50, 50, '1', { name: 'Value', size: 22, font: TITLE, color: '#7A5A0E', align: 'center', verticalAlign: 'center' });
  return component(ID.g('gold'), 'Gold', 'token', 50, 50, { front: L.nodes, hand: true, stackable: true });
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
export const resourceSupplies = () => RESOURCES.map((r, row) =>
  supplyBag(r.key, r.plural, ID.c('resources'), row, d => d.nest(30, 38, 60, 60, ID.res(r.key), { name: r.name }), mix(F.primary, '#000000', 0.15)));
export const goldSupply = () => supplyBag('gold', 'Gold', ID.g('gold'), 0, d => {
  d.path(gearPts(60, 68, 28, 25, 18, 0.5), '#C9961F', { name: 'Coin rim' }); d.ell(36, 44, 48, 48, '#E8B83C', { name: 'Coin' });
}, '#4A4D55');
export const markerSupply = () => supplyBag(`${F.key}-markers`, `${F.name} markers`, ID.c('markers'), 0, d => {
  d.nest(38, 46, 44, 44, ID.c('markers'), { name: 'Marker' });
});
export const flammableSupply = () => supplyBag('flammable', 'Flammable', ID.c('flammable'), 0, d => {
  const f = d.frame(36, 44, 48, 48, { name: 'Sign', rotation: 45 }); f.rect(8, 8, 32, 32, WHITE, { radius: 4, stroke: TRACKS[1].color, strokeWidth: 3 });
  d.path(flamePts(60, 52, 18, 24), INK, { name: 'Flame' });
}, mix(F.primary, '#000000', 0.15));

