import { describe, expect, it } from 'vitest';
import { GOOGLE_FONTS } from '../src/assets';
import { detectFonts, fontStack, GENERIC_FONTS, isBundledFont, isSystemFont, SYSTEM_FONTS } from '../src/fonts';
import { fontGroups } from '../src/FontPicker';
import { externalAssets } from '../src/externalAssets';
import { makeNode } from '../src/domain';
import { starterTable } from './fixtures';

describe('system fonts', () => {
  it('finds the fonts a device has by how they change a sample’s width', () => {
    // A device with Georgia (wider than every base) and Menlo (only differs from serif); Papyrus falls back to the base.
    const widths: Record<string, number> = { monospace: 100, serif: 90, 'sans-serif': 95 };
    const measure = (font: string) => {
      const [, family, base] = /^72px (?:"([^"]+)", )?(.+)$/.exec(font)!;
      if (family === 'Georgia') return 120;
      if (family === 'Menlo' && base === 'serif') return 100;
      return widths[base];
    };
    expect(detectFonts(['Georgia', 'Papyrus', 'Menlo'], measure)).toEqual(['Georgia', 'Menlo']);
    // A name the system maps to a font found before it (Windows draws Helvetica as Arial) is that font: left out. Fonts
    // that only share their widths (Segoe UI and Gadugi, whose Latin letters are Segoe's) are both listed.
    const aliased = (font: string) => /"(Arial|Helvetica|Gadugi|Segoe UI)"/.test(font) ? 130 : measure(font);
    expect(detectFonts(['Arial', 'Gadugi', 'Georgia', 'Helvetica', 'Segoe UI'], aliased)).toEqual(['Arial', 'Gadugi', 'Georgia', 'Segoe UI']);
  });

  it('are the device’s own: never Google fonts nor the app’s, generic families included', () => {
    for (const font of SYSTEM_FONTS) {
      expect(GOOGLE_FONTS.some(google => google.toLowerCase() === font.toLowerCase()), font).toBe(false);
      expect(isBundledFont(font)).toBe(false);
    }
    expect(new Set(SYSTEM_FONTS.map(font => font.toLowerCase())).size).toBe(SYSTEM_FONTS.length);
    expect(isSystemFont(' segoe ui ')).toBe(true);
    expect(isSystemFont('MONOSPACE')).toBe(true);
    expect(isSystemFont('Cinzel')).toBe(false);
  });

  it('write generic families as their CSS keyword and quote the rest', () => {
    expect(fontStack('Serif')).toBe('serif');
    expect(fontStack(' system-ui ')).toBe('system-ui');
    expect(fontStack('Segoe UI')).toBe('"Segoe UI", sans-serif');
    expect(fontStack('Lora', '"DM Sans", sans-serif')).toBe('"Lora", "DM Sans", sans-serif');
    // A quote can't end the name early.
    expect(fontStack('Odd" Font\\')).toBe('"Odd Font", sans-serif');
  });

  it('group the picker as the app’s fonts, the device’s, then Google’s without the app’s', () => {
    const groups = fontGroups(GOOGLE_FONTS, [...GENERIC_FONTS, 'Georgia']);
    expect(groups.map(group => group.id)).toEqual(['app', 'device', 'google']);
    expect(groups[0].fonts).toEqual(['DM Sans', 'Lora', 'Noto Sans Symbols 2']);
    expect(groups[1].fonts).toEqual([...GENERIC_FONTS, 'Georgia']);
    expect(groups[2].fonts).toHaveLength(GOOGLE_FONTS.length - 2);
    expect(groups[2].fonts).not.toContain('Lora');
  });

  it('aren’t external assets: they don’t come from the web', () => {
    const project = starterTable();
    const card = { ...project.components[0], front: [makeNode('text', { font: 'Georgia' }), makeNode('text', { font: 'serif' }), makeNode('text', { font: 'Cinzel' })], back: [], rows: [], csv: '' };
    expect(externalAssets({ components: [card] }).map(asset => asset.name)).toEqual(['Cinzel']);
  });
});
