// Downloads the Google fonts that ship with the app (BUNDLED_FONTS in src/fonts.ts) into src/fonts/: every subset's
// WOFF2 file and src/fonts/fonts.css, whose @font-face rules point at them (Vite bundles both, and the service worker
// keeps them, so they show offline). Run it (npm run fonts:bundle) after changing BUNDLED_FONTS; it needs the internet.
// The fonts are under the SIL Open Font License; keep each family's OFL text beside its files (src/fonts/OFL-*.txt).
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { BUNDLED_FONTS } from '../src/fonts';

const target = new URL('../src/fonts/', import.meta.url);
// Google sends WOFF2 files, with a unicode-range per subset, to browsers that take them.
const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const slug = (family: string) => family.toLowerCase().replace(/[^a-z0-9]+/g, '-');

async function get(url: string) {
  const response = await fetch(url, { headers: { 'user-agent': BROWSER } });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

await mkdir(target, { recursive: true });
for (const file of await readdir(target)) if (file.endsWith('.woff2')) await rm(new URL(file, target));
const rules = ['/* Written by scripts/bundle-fonts.ts (npm run fonts:bundle) from Google Fonts; don\'t edit by hand. */'];
for (const { family, axes } of BUNDLED_FONTS) {
  const css = await (await get(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}${axes ? `:${axes}` : ''}&display=swap`)).text();
  for (const [, subset, block] of css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*(@font-face\s*\{[^}]*\})/g)) {
    const style = /font-style:\s*(\w+)/.exec(block)?.[1] ?? 'normal';
    const url = /src:\s*url\(([^)]+)\)/.exec(block)?.[1];
    if (!url) throw new Error(`No file for ${family} ${style} ${subset}`);
    const file = `${slug(family)}-${style}-${subset}.woff2`;
    await writeFile(new URL(file, target), new Uint8Array(await (await get(url)).arrayBuffer()));
    rules.push(`/* ${family} ${style}, ${subset} */\n${block.replace(/url\([^)]+\)/, `url('./${file}')`)}`);
  }
}
await writeFile(new URL('fonts.css', target), `${rules.join('\n')}\n`, 'utf8');
console.log(`Wrote ${rules.length - 1} font faces to ${target.pathname}`);
