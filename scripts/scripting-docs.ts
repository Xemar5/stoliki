// Writes docs/scripting.md from src/scriptingGuide.ts. Run it (npm run docs:scripting) after changing the guide, the
// script API's descriptions (src/scripting.ts) or Wildwood's script; tests/scripting-guide.test.ts checks it's current.
import { writeFile } from 'node:fs/promises';
import { scriptingGuide } from '../src/scriptingGuide';

const target = new URL('../docs/scripting.md', import.meta.url);
await writeFile(target, scriptingGuide(), 'utf8');
console.log(`Wrote ${target.pathname}`);
