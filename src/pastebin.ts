/**
 * Pastebin, where many Tabletop Simulator mods keep their 3D models' meshes (OBJ files as pastes). Its pages and raw files
 * don't let other sites read them, so the TTS import reads a paste TTS hasn't cached through the Tablecraft server's
 * /route/pastebin (server/src/index.ts), which reads only pastebin's raw files. Shared by the client and the server.
 */

/** A paste's raw file address, from any address of the paste (its page, /raw/, /dl/ or the old raw.php?i=); else undefined. */
export function pastebinRaw(url: string): string | undefined {
  const match = /^https?:\/\/(?:www\.)?pastebin\.com\/(?:(?:raw|dl)\/|raw\.php\?i=)?([A-Za-z0-9]{4,16})\/?(?:[?#].*)?$/i.exec(url.trim());
  return match ? `https://pastebin.com/raw/${match[1]}` : undefined;
}

/** The largest paste the server reads for the import (pastebin's own pastes stop at 10 MB). */
export const PASTEBIN_LIMIT = 10 * 1024 * 1024;

/** Where the Tablecraft server at `server` (its ws:// or http:// address) and `database` reads paste `url` for the import. */
export function pastebinRoute(server: string, database: string, url: string) {
  return `${server.trim().replace(/^ws(s?):/i, 'http$1:').replace(/\/+$/, '')}/v1/database/${encodeURIComponent(database.trim())}/route/pastebin?url=${encodeURIComponent(url)}`;
}
