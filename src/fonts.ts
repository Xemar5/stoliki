/**
 * Fonts by where they come from: the ones that ship with the app (src/fonts/, the built-in projects' and the app's own,
 * so they show offline), the device's own system fonts, and Google fonts (loaded from fonts.googleapis.com by name, as
 * is any other name that isn't an imported font's).
 * Pure apart from `availableSystemFonts`, which measures text in the page.
 */

/**
 * Google fonts that ship with the app, as `npm run fonts:bundle` (scripts/bundle-fonts.ts) downloads them into src/fonts/
 * (every subset, variable weights where the font has them): the fonts the built-in projects (Wildwood and New project's
 * other games, the Add component templates and the predefined components) and the app's own interface use. tests/bundled-fonts.test.ts checks the built-in projects use no
 * other Google font.
 */
export const BUNDLED_FONTS = [
  { family: 'DM Sans', axes: 'ital,opsz,wght@0,9..40,100..1000;1,9..40,100..1000' },
  { family: 'Lora', axes: 'ital,wght@0,400..700;1,400..700' },
  // Chess's pieces (New project → Chess).
  { family: 'Noto Sans Symbols 2', axes: '' },
] as const;

const key = (family: string) => family.trim().toLowerCase();
const bundled = new Set(BUNDLED_FONTS.map(font => key(font.family)));
/** Whether a family ships with the app (so it's never loaded from Google, and works offline). */
export const isBundledFont = (family: string) => bundled.has(key(family));

/**
 * The generic families every device has (the browser maps each to one of the system's own fonts), written as CSS
 * keywords, never quoted. They show offline everywhere, though in each device's own typeface.
 */
export const GENERIC_FONTS = ['system-ui', 'sans-serif', 'serif', 'monospace', 'cursive'] as const;
const generic = new Set<string>(GENERIC_FONTS);
export const isGenericFont = (family: string) => generic.has(key(family));

/**
 * Fonts that come with Windows, macOS and iOS, and Linux, by name, that aren't Google fonts (those load from Google on
 * every device instead, as Roboto or Noto Sans do though Android has them). The font picker lists the ones this device
 * has (`availableSystemFonts`); a project naming one shows it in a fallback font on devices without it.
 */
export const SYSTEM_FONTS = [
  // Windows (and Office)
  'Arial', 'Arial Black', 'Bahnschrift', 'Calibri', 'Cambria', 'Candara', 'Cascadia Code', 'Cascadia Mono', 'Century Gothic',
  'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel', 'Courier New', 'Ebrima', 'Franklin Gothic Medium', 'Gabriola', 'Gadugi',
  'Georgia', 'Impact', 'Ink Free', 'Lucida Console', 'Lucida Sans Unicode', 'Palatino Linotype', 'Segoe Print', 'Segoe Script',
  'Segoe UI', 'Sitka Text', 'Sylfaen', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana',
  // macOS and iOS
  'American Typewriter', 'Avenir', 'Avenir Next', 'Baskerville', 'Bradley Hand', 'Chalkboard SE', 'Chalkduster', 'Charter',
  'Copperplate', 'Courier', 'Didot', 'Futura', 'Gill Sans', 'Helvetica', 'Helvetica Neue', 'Herculanum', 'Hoefler Text',
  'Iowan Old Style', 'Luminari', 'Marker Felt', 'Menlo', 'Monaco', 'Noteworthy', 'Optima', 'Palatino', 'Papyrus', 'Phosphate',
  'Rockwell', 'Skia', 'Snell Roundhand', 'Times', 'Trattatello', 'Zapfino',
  // Linux
  'DejaVu Sans', 'DejaVu Sans Mono', 'DejaVu Serif', 'Liberation Mono', 'Liberation Sans', 'Liberation Serif', 'FreeSans', 'FreeSerif',
] as const;
const system = new Set<string>(SYSTEM_FONTS.map(key));
/** Whether a family is a device's own (a generic family or a known system font), so it never loads from Google. */
export const isSystemFont = (family: string) => isGenericFont(family) || system.has(key(family));

/** A family as CSS font-family: quoted (a generic family as its keyword), then the fallback. */
export function fontStack(family: string, fallback = 'sans-serif') {
  const name = family.trim();
  if (isGenericFont(name)) return name.toLowerCase();
  return `"${name.replace(/["\\]/g, '')}", ${fallback}`;
}

/**
 * Names systems draw with another font when they lack them (Windows draws Helvetica as Arial; Linux, Arial as Liberation
 * Sans), so only the first of a group that measures the same is listed.
 */
export const FONT_ALIASES: readonly (readonly string[])[] = [
  ['Arial', 'Helvetica', 'Liberation Sans', 'FreeSans'], ['Times New Roman', 'Times', 'Liberation Serif', 'FreeSerif'],
  ['Courier New', 'Courier', 'Liberation Mono'],
];

/**
 * The candidates a device has, by measuring a sample in each against the three base families: an installed font
 * changes the width of at least one (a missing one falls back to the base itself). A name that measures exactly as an
 * earlier one of its alias group (`FONT_ALIASES`) is that font under another name, so it's left out. `measure` gives a
 * CSS font's width.
 */
export function detectFonts(candidates: readonly string[], measure: (font: string) => number): string[] {
  const bases = ['monospace', 'serif', 'sans-serif'];
  const widths = bases.map(base => measure(`72px ${base}`));
  const found = new Map<string, string>();
  const group = (family: string) => FONT_ALIASES.findIndex(names => names.includes(family));
  return candidates.filter(family => {
    const own = bases.map(base => measure(`72px "${family}", ${base}`));
    if (own.every((width, index) => Math.abs(width - widths[index]) <= .5)) return false;
    const signature = own.map(width => width.toFixed(1)).join();
    const twin = found.get(signature);
    if (twin !== undefined && group(family) >= 0 && group(twin) === group(family)) return false;
    if (twin === undefined) found.set(signature, family);
    return true;
  });
}

let available: string[] | undefined;
/** The device's own fonts: the generic families, then the system fonts it has (measured once, in a canvas). */
export function availableSystemFonts(): string[] {
  if (available) return available;
  const context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!context) return [...GENERIC_FONTS];
  const sample = 'mmmmmmmmmmlli WQ@#0123 ÅÉ';
  available = [...GENERIC_FONTS, ...detectFonts(SYSTEM_FONTS, font => { context.font = font; return context.measureText(sample).width; })];
  return available;
}
