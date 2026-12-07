/**
 * Fonts by where they come from: the ones that ship with the app (src/fonts/, the built-in projects' and the app's own,
 * so they show offline), the device's own system fonts, and Google fonts (loaded from fonts.googleapis.com by name).
 * Pure apart from `availableSystemFonts`, which measures text in the page.
 */

/**
 * Google fonts that ship with the app, as `npm run fonts:bundle` (scripts/bundle-fonts.ts) downloads them into src/fonts/
 * (every subset, variable weights): the fonts the built-in projects (Wildwood, the Add component templates and the
 * predefined components) and the app's own interface use. tests/bundled-fonts.test.ts checks the built-in projects use no
 * other Google font.
 */
export const BUNDLED_FONTS = [
  { family: 'DM Sans', axes: 'ital,opsz,wght@0,9..40,100..1000;1,9..40,100..1000' },
  { family: 'Lora', axes: 'ital,wght@0,400..700;1,400..700' },
] as const;

const key = (family: string) => family.trim().toLowerCase();
const bundled = new Set(BUNDLED_FONTS.map(font => key(font.family)));
/** Whether a family ships with the app (so it's never loaded from Google, and works offline). */
export const isBundledFont = (family: string) => bundled.has(key(family));
