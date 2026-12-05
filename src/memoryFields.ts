/**
 * Memory as binding fields, without React, so the table engine (on the server too) can bind component settings to
 * memory the way layers do (see src/memoryBindings.ts for the React side).
 */
import type { Memory, MemoryValue } from './domain';

const none: Record<string, string> = {};

/**
 * Memory values as binding fields for component layers: `{{memory.score.red}}`, with list positions from 1 as in Lua
 * (`{{memory.players.1.name}}`) and `#` for a list's or table's size (`{{memory.players.#}}`). A list of plain values
 * reads as its items joined with commas; other tables read as JSON.
 */
export function flattenMemory(memory: Memory | undefined): Record<string, string> {
  const fields: Record<string, string> = {};
  const visit = (value: MemoryValue, key: string) => {
    if (value && typeof value === 'object') {
      const items = Array.isArray(value) ? value.map((item, index) => [String(index + 1), item] as const) : Object.entries(value);
      fields[key] = Array.isArray(value) && value.every(item => typeof item !== 'object') ? value.join(', ') : JSON.stringify(value);
      fields[`${key}.#`] = String(items.length);
      for (const [name, item] of items) visit(item, `${key}.${name}`);
    } else fields[key] = String(value);
  };
  for (const [key, value] of Object.entries(memory ?? {})) visit(value, `memory.${key}`);
  return fields;
}

/**
 * A piece's own memory as binding fields: `{{piece.value}}` reads `memory.pieces[<the piece's id>].value`, so pieces
 * of one component can each show their own state (a counter's number, say). Empty off the table (no piece).
 */
const pieceCache = new WeakMap<Record<string, string>, Map<string, Record<string, string>>>();
export function pieceMemoryFields(fields: Record<string, string>, piece: string | undefined): Record<string, string> {
  if (!piece) return none;
  let byPiece = pieceCache.get(fields);
  if (!byPiece) pieceCache.set(fields, byPiece = new Map());
  let own = byPiece.get(piece);
  if (!own) {
    const prefix = `memory.pieces.${piece}`;
    own = {};
    for (const [key, value] of Object.entries(fields)) {
      if (key === prefix) own.piece = value;
      else if (key.startsWith(`${prefix}.`)) own[`piece${key.slice(prefix.length)}`] = value;
    }
    if (!Object.keys(own).length) own = none;
    byPiece.set(piece, own);
  }
  return own;
}
