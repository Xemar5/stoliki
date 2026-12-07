import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { darkThemePlugin } from '../src/darkTheme';
import { touchHoverPlugin } from '../src/touchHover';

const run = async (css: string, plugins: object[] = [touchHoverPlugin()]) => (await postcss(plugins as never).process(css, { from: undefined })).css;

describe('touch hover PostCSS plugin', () => {
  it('moves hover highlights under (hover: hover), in place, so a tapped toggle doesn\'t look on', async () => {
    const css = await run('.a{color:red}.a:hover{background:#eee}.b{color:blue}');
    expect(css).toBe('.a{color:red}@media (hover: hover){.a:hover{background:#eee}}.b{color:blue}');
  });

  it('splits a selector list, leaving the selectors without hover where they were', async () => {
    const css = await run('.x:hover,.x.active,.y:is(.p,.q):hover{background:#eee;color:#000}');
    expect(css).toBe('.x.active{background:#eee;color:#000}@media (hover: hover){.x:hover,.y:is(.p,.q):hover{background:#eee;color:#000}}');
  });

  it('leaves rules that reveal something on hover, keyframes and hover media queries alone', async () => {
    const reveal = '.row:hover .eye{display:flex}.tile:hover .grip{opacity:1}.name:hover>small{visibility:hidden}';
    expect(await run(reveal)).toBe(reveal);
    const settled = '@media (hover: none){.a:hover{color:red}}@media (any-hover: hover){.b:hover{color:red}}@keyframes k{from{color:red}}';
    expect(await run(settled)).toBe(settled);
  });

  it('keeps media queries around the rule it moves', async () => {
    expect(await run('@media (max-width: 700px){.a:hover{background:#eee}}')).toBe('@media (max-width: 700px){@media (hover: hover){.a:hover{background:#eee}}}');
  });

  it('runs after the dark theme, so night hover colours move too', async () => {
    const css = await run('.a:hover{background:#eeeeee}', [darkThemePlugin(), touchHoverPlugin()]);
    expect(css).toMatch(/^@media \(hover: hover\)\{\.a:hover\{background:#eeeeee\}\}@media \(hover: hover\)\{:root\[data-theme=dark\] \.a:hover\{background:#[0-9a-f]{6}\}\}/);
  });
});
