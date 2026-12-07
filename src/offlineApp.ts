// Build-time Vite plugin that writes the service worker (src/serviceWorker.ts) into the build as sw.js, after the list
// of the build's files and a version made from their contents, so an installed app starts without a network.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformWithEsbuild, type Plugin, type ResolvedConfig } from 'vite';

export const SERVICE_WORKER_FILE = 'sw.js';
const WORKER_SOURCE = fileURLToPath(new URL('./serviceWorker.ts', import.meta.url));

/** Files the worker keeps: all of the build but source maps and the worker itself. */
export const precached = (files: Iterable<string>) => [...new Set(files)]
  .filter(file => !file.endsWith('.map') && file !== SERVICE_WORKER_FILE && !file.split('/').some(part => part.startsWith('.')))
  .sort();

/** A version that changes whenever any file's name or contents change. */
export function buildVersion(files: Map<string, string | Uint8Array>) {
  const hash = createHash('sha256');
  for (const name of [...files.keys()].sort()) hash.update(name).update('\0').update(files.get(name)!).update('\0');
  return hash.digest('hex').slice(0, 16);
}

/** The worker's code for a build: its files and version, then the worker (types stripped, wrapped so it runs as a classic script). */
export async function serviceWorkerCode(build: { version: string; files: string[] }, source?: string) {
  const code = source ?? await readFile(WORKER_SOURCE, 'utf8');
  const { code: worker } = await transformWithEsbuild(code, WORKER_SOURCE, { loader: 'ts', format: 'iife', target: 'es2020', minify: true });
  return `const OFFLINE_BUILD = ${JSON.stringify(build)};\n${worker}`;
}

async function publicFiles(dir: string, root = dir): Promise<Map<string, Uint8Array>> {
  const found = new Map<string, Uint8Array>();
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return found; }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) for (const [name, bytes] of await publicFiles(path, root)) found.set(name, bytes);
    else if (entry.isFile()) found.set(relative(root, path).split(sep).join('/'), await readFile(path));
  }
  return found;
}

/** Adds sw.js to production builds (the dev server has none, so it never caches what Vite serves while editing). */
export function offlineApp(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'stoliki-offline-app',
    apply: 'build',
    // After Vite's own plugins, so the bundle has index.html.
    enforce: 'post',
    configResolved(resolved) { config = resolved; },
    async generateBundle(_options, bundle) {
      if (config.build.ssr) return;
      const files = new Map<string, string | Uint8Array>();
      if (config.publicDir && config.build.copyPublicDir !== false) for (const [name, bytes] of await publicFiles(config.publicDir)) files.set(name, bytes);
      for (const [name, output] of Object.entries(bundle)) files.set(name, output.type === 'chunk' ? output.code : output.source);
      const list = precached(files.keys());
      const version = buildVersion(new Map(list.map(name => [name, files.get(name)!])));
      this.emitFile({ type: 'asset', fileName: SERVICE_WORKER_FILE, source: await serviceWorkerCode({ version, files: list }) });
    },
  };
}
