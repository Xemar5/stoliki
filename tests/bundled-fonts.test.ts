import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bind, type Component } from '../src/domain';
import { BUNDLED_FONTS, isBundledFont, isSystemFont } from '../src/fonts';
import { GAME_PROJECTS, gameProject } from '../src/gameProjects';
import { PRESETS, planPreset, type PresetKind } from '../src/presets';
import { blankProject, templateBundle, type TemplateKind } from '../src/templates';
import { wildwoodProject } from '../src/wildwood';

/** The font families a component's text layers name, with each data row's values for bound ones. */
function fontsOf(components: Component[]) {
  const families = new Set<string>();
  for (const component of components) for (const node of [...component.front, ...component.back]) {
    if (node.type !== 'text' || node.fontId) continue;
    for (const row of component.rows.length ? component.rows : [{}]) families.add(bind(node.font, row).trim() || 'DM Sans');
    if (node.bindings?.font) families.add(node.bindings.font.value);
  }
  return families;
}
const KINDS: TemplateKind[] = ['blank', 'card', 'token', 'board', 'dice', 'book', 'artwork', 'button', 'input', 'popup', 'bag'];

describe('fonts that ship with the app', () => {
  it('cover every font the built-in projects (New project’s games), templates and predefined components use', () => {
    const profile = { name: 'Player 1', color: '#b7cc91' };
    const games = GAME_PROJECTS.flatMap(game => gameProject(game.id, game.name, game.description, profile).components);
    const components = [...wildwoodProject().components, ...games, ...blankProject().components,
      ...KINDS.flatMap(kind => templateBundle(kind).components),
      ...(Object.keys(PRESETS) as PresetKind[]).flatMap(kind => planPreset(blankProject(), kind).components)];
    // The device's own fonts (Wildwood shows one) are on every device without a download.
    const used = new Set([...fontsOf(components)].filter(family => !isSystemFont(family)));
    expect([...used].filter(family => !isBundledFont(family))).toEqual([]);
    // Both are used: neither is shipped for nothing.
    expect([...used].sort()).toEqual(BUNDLED_FONTS.map(font => font.family).sort());
  });

  it('have their faces (italic too where the font has it) in src/fonts/fonts.css, each file beside it', () => {
    const css = readFileSync(new URL('../src/fonts/fonts.css', import.meta.url), 'utf8');
    const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => ({
      family: /font-family:\s*'([^']+)'/.exec(body)?.[1], style: /font-style:\s*(\w+)/.exec(body)?.[1], file: /url\('\.\/([^']+)'\)/.exec(body)?.[1],
      range: /unicode-range:/.test(body),
    }));
    for (const { family, axes } of BUNDLED_FONTS) for (const style of axes.includes('ital') ? ['normal', 'italic'] : ['normal']) {
      expect(faces.some(face => face.family === family && face.style === style), `${family} ${style}`).toBe(true);
    }
    for (const face of faces) {
      expect(face.range).toBe(true);
      expect(existsSync(new URL(`../src/fonts/${face.file}`, import.meta.url)), face.file).toBe(true);
      expect(readFileSync(new URL(`../src/fonts/${face.file}`, import.meta.url)).subarray(0, 4).toString('latin1')).toBe('wOF2');
    }
    // Each family's licence travels with it.
    for (const name of ['OFL-DMSans.txt', 'OFL-Lora.txt', 'OFL-NotoSansSymbols2.txt']) expect(readFileSync(new URL(`../src/fonts/${name}`, import.meta.url), 'utf8')).toContain('SIL Open Font License');
  });

  it('match names however they are written', () => {
    expect(isBundledFont(' dm sans ')).toBe(true);
    expect(isBundledFont('LORA')).toBe(true);
    expect(isBundledFont('Cinzel')).toBe(false);
  });
});
