import { describe, expect, it } from 'vitest';
import { usesLoadedFont } from '../src/ComponentView';

describe('auto-sized text and loading fonts', () => {
  const typography = '"Lora", sans-serif{"fontWeight":700}';

  it('is measured again only when a font it is set in loads', () => {
    expect(usesLoadedFont(typography, ['Lora'])).toBe(true);
    expect(usesLoadedFont(typography, ['DM Sans', 'Lora'])).toBe(true);
    // The interface loading a font of its own leaves every card's text alone.
    expect(usesLoadedFont(typography, ['DM Sans'])).toBe(false);
  });

  it('is measured again on any load when the browser does not say which fonts loaded', () => {
    expect(usesLoadedFont(typography, [])).toBe(true);
  });
});
