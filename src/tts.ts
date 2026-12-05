/**
 * Tabletop Simulator (TTS) saves and workshop mods as Stoliki projects. Pure: the caller reads the save's JSON (see
 * src/ttsFolder.ts) and, optionally, the sizes of its images; this module turns it into a project and a report of what
 * couldn't come along.
 *
 * TTS is a 3D physics sandbox and Stoliki a 2D table, so the import keeps what a 2D table can show: positions (posX
 * and posZ, seen from above), the turn about the vertical axis (rotY), the scale, which side is up, locks, decks and
 * bags (stacks), hands and seats, grids and snap points. Art keeps its web addresses (old Steam addresses move to the
 * current Steam backend, see ttsUrl). Cards come from the CustomDeck sheets: one component per sheet layout and back,
 * one row per card, each card's cell cropped out of the sheet by an image layer. Custom 3D models whose meshes the
 * caller read become 3D model components and tokens showing them from above and below (pictures the caller takes, see
 * TtsModelView). Objects with no 2D counterpart (other models, built-in pieces, tools) become labelled placeholder
 * tokens, and every such approximation is listed in the report. Scripts are adapted by src/ttsScripts.ts.
 *
 * Sizes are approximate: a TTS card is about 2.2 × 3.1 units, and one unit becomes `px` pixels, chosen so the table
 * fits Stoliki's view (see tableFrame).
 */
import Papa from 'papaparse';
import { visibleWhen } from './bindings';
import { MAX_ASSET_BYTES, MAX_COMPONENTS, MAX_SIZE, MIN_PIECE_SCALE, makeNode, safeImage, uid, validateProject, type Component, type DesignNode, type Instance, type PersistentStack, type PieceGroup, type Player, type Project } from './domain';
import type { ComponentGrid, Grid } from './grids';
import { convertTtsScripts, type TtsScriptSource, type TtsZone } from './ttsScripts';
import { pdfAsset, pdfBookComponent } from './pdfBook';
import { bytesToBase64 } from './assets';
import { objVertices, quaternionOf, ttsView, viewSize, type Quaternion } from './modelMath';
import type { BundleModel } from './unityImport';
import { partOf } from './combinedGroups';
import { pastebinRaw } from './pastebin';

export type TtsJson = Record<string, unknown>;
const isObject = (value: unknown): value is TtsJson => !!value && typeof value === 'object' && !Array.isArray(value);
const objectOf = (value: unknown): TtsJson => isObject(value) ? value : {};
const objectsOf = (value: unknown): TtsJson[] => Array.isArray(value) ? value.filter(isObject) : [];
const textOf = (value: unknown): string => typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
const numberOf = (value: unknown, fallback = 0): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return fallback;
};
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** A value to the nearest `step`, without the binary fractions multiplying leaves (6195.9, not 6195.900000000001). */
const round = (value: number, step = 0.01) => Number((Math.round(value / step) * step).toFixed(10));
/** An angle in degrees, from -180 (exclusive) to 180. */
const angle = (degrees: number) => { const turned = ((degrees % 360) + 540) % 360 - 180; return round(turned === -180 ? 180 : turned, 0.1) || 0; };

/** Reads a TTS save or mod file. TTS writes plain JSON (sometimes with a byte-order mark). */
export function parseTtsSave(text: string): TtsJson {
  let json: unknown;
  try { json = JSON.parse(text.replace(/^﻿/, '')); } catch (error) { throw new Error(`This file isn't valid JSON: ${error instanceof Error ? error.message : String(error)}`); }
  if (!isObject(json) || !(Array.isArray(json.ObjectStates) || typeof json.SaveName === 'string')) throw new Error("This isn't a Tabletop Simulator save or mod (it has no ObjectStates).");
  return json;
}

const OLD_STEAM = /^https?:\/\/cloud-3\.(?:steamusercontent\.com|steampowered\.com)\/ugc\//i;
/**
 * A TTS asset address as Stoliki uses it: TTS's cache hints such as `{verifycache}` dropped, and Steam's retired
 * `http://cloud-3.steamusercontent.com/ugc/` (and the older cloud-3.steampowered.com) moved to the current backend,
 * `https://steamusercontent-a.akamaihd.net/ugc/`, and other `http://` addresses asked for over https.
 */
export function ttsUrl(url: string): string {
  const trimmed = url.trim().replace(/^(?:\{[a-z]+\})+/i, '').trim();
  // Stoliki runs on https, where browsers ask for http pictures over https anyway (or block them).
  return trimmed.replace(OLD_STEAM, 'https://steamusercontent-a.akamaihd.net/ugc/').replace(/^http:\/\//i, 'https://');
}

export type TtsKind = 'card' | 'deck' | 'tile' | 'token' | 'board' | 'dice' | 'bag' | 'model' | 'figurine' | 'hand' | 'zone' | 'note' | 'text' | 'pdf' | 'tool' | 'piece';
/** What kind of TTS object an ObjectStates entry is, by its `Name` (its type). */
export function ttsKind(name: string): TtsKind {
  if (/^(?:Card|CardCustom)$/.test(name)) return 'card';
  if (/^(?:Deck|DeckCustom)$/.test(name)) return 'deck';
  if (/^Custom_Tile(?:_Stack)?$/.test(name)) return 'tile';
  if (/^Custom_Token(?:_Stack)?$/.test(name)) return 'token';
  if (name === 'Custom_Board') return 'board';
  if (/^(?:Custom_Dice|Die_\w+)$/.test(name)) return 'dice';
  if (/Bag$/.test(name)) return 'bag';
  if (/^Custom_(?:Model|Assetbundle|AssetBundle)(?:_Stack)?$/.test(name)) return 'model';
  if (/^Figurine/.test(name)) return 'figurine';
  if (name === 'HandTrigger') return 'hand';
  if (/Trigger$|Zone$/.test(name)) return 'zone';
  if (name === 'Notecard') return 'note';
  if (name === '3DText') return 'text';
  if (name === 'Custom_PDF') return 'pdf';
  if (/^(?:Counter|Calculator|Digital_Clock|Clock|Tablet|Tileset_\w*|Chess_Board|Checker_Board|Go_Board|Backgammon_Board)$/.test(name)) return 'tool';
  return 'piece';
}

/** What Home's TTS window shows about a save or mod before it is imported. */
export interface TtsSummary {
  name: string;
  /** The save's own date text and its EpochTime (seconds since 1970), when it has them. */
  date?: string; epochTime?: number;
  gameMode?: string; gameType?: string; version?: string; tags: string[];
  /** Player counts the mod declares, such as "2–4". */
  players?: string;
  /** Objects on the table (top level) and, counting the contents of decks and bags, by kind. */
  objects: number;
  counts: { cards: number; decks: number; tiles: number; tokens: number; boards: number; dice: number; bags: number; models: number; other: number };
  /** Lua scripts with code (the global script and objects'), and whether it has XML UI. */
  scripts: number; xmlUi: boolean;
}

/** Reads what the TTS window lists about a save, without importing it. */
export function summarizeTts(save: TtsJson): TtsSummary {
  const counts = { cards: 0, decks: 0, tiles: 0, tokens: 0, boards: 0, dice: 0, bags: 0, models: 0, other: 0 };
  let scripts = textOf(save.LuaScript).trim() ? 1 : 0, xmlUi = !!textOf(save.XmlUI).trim();
  const visit = (object: TtsJson) => {
    const kind = ttsKind(textOf(object.Name));
    if (kind === 'card') counts.cards++;
    else if (kind === 'deck') { counts.decks++; if (!objectsOf(object.ContainedObjects).length) counts.cards += Array.isArray(object.DeckIDs) ? object.DeckIDs.length : 0; }
    else if (kind === 'tile') counts.tiles += stackCount(object);
    else if (kind === 'token') counts.tokens += stackCount(object);
    else if (kind === 'board') counts.boards++;
    else if (kind === 'dice') counts.dice++;
    else if (kind === 'bag') counts.bags++;
    else if (kind === 'model' || kind === 'figurine') counts.models++;
    else if (kind !== 'hand' && kind !== 'zone') counts.other++;
    if (textOf(object.LuaScript).trim()) scripts++;
    if (textOf(object.XmlUI).trim()) xmlUi = true;
    objectsOf(object.ContainedObjects).forEach(visit);
  };
  const top = objectsOf(save.ObjectStates);
  top.forEach(visit);
  const playerCounts = Array.isArray(save.PlayerCounts) ? save.PlayerCounts.map(value => numberOf(value)).filter(Boolean) : [];
  const epoch = numberOf(save.EpochTime, NaN);
  return {
    name: textOf(save.SaveName).trim() || 'Untitled TTS game',
    ...(textOf(save.Date).trim() ? { date: textOf(save.Date).trim() } : {}), ...(Number.isFinite(epoch) && epoch > 0 ? { epochTime: epoch } : {}),
    ...(textOf(save.GameMode).trim() ? { gameMode: textOf(save.GameMode).trim() } : {}),
    ...(textOf(save.GameType).trim() ? { gameType: textOf(save.GameType).trim() } : {}),
    ...(textOf(save.VersionNumber).trim() ? { version: textOf(save.VersionNumber).trim() } : {}),
    tags: Array.isArray(save.Tags) ? save.Tags.map(textOf).filter(Boolean).slice(0, 20) : [],
    ...(playerCounts.length ? { players: playerCounts.length > 1 && playerCounts[0] !== playerCounts.at(-1) ? `${Math.min(...playerCounts)}–${Math.max(...playerCounts)}` : String(playerCounts[0]) } : {}),
    objects: top.filter(object => !['hand', 'zone'].includes(ttsKind(textOf(object.Name)))).length, counts, scripts, xmlUi,
  };
}
const stackCount = (object: TtsJson) => /_Stack$/.test(textOf(object.Name)) ? clamp(Math.round(numberOf(object.Number, 1)), 1, 1000) : 1;

/** The images that size their components (card sheets, tiles, tokens, boards, figurines, the table), to measure before importing. */
export function ttsImageUrls(save: TtsJson): string[] {
  const urls = new Set<string>();
  const visit = (object: TtsJson) => {
    const kind = ttsKind(textOf(object.Name));
    if (kind === 'tile' || kind === 'token' || kind === 'board' || kind === 'figurine') {
      const url = ttsUrl(textOf(objectOf(object.CustomImage).ImageURL));
      if (safeImage(url)) urls.add(url);
    }
    // Card sheets: their cells size the cards.
    for (const sheet of objectsOf(Object.values(objectOf(object.CustomDeck)))) {
      const url = ttsUrl(textOf(sheet.FaceURL));
      if (safeImage(url)) urls.add(url);
    }
    objectsOf(object.ContainedObjects).forEach(visit);
  };
  objectsOf(save.ObjectStates).forEach(visit);
  const table = ttsUrl(textOf(save.TableURL));
  if (safeImage(table)) urls.add(table);
  return [...urls];
}

/** The name TTS gives a downloaded file in its cache (Mods\PDF, Mods\Images…): the address as the save has it, letters and digits only. */
export const ttsCacheName = (url: string) => url.replace(/[^A-Za-z0-9]/g, '');
/**
 * The names TTS may have cached an address's file under: as the save has it, and as its current address (TTS fetches
 * old cloud-3.steamusercontent.com files from Steam's current backend, and caches most under that address).
 */
export const ttsCacheNames = (url: string) => [...new Set([ttsCacheName(url.trim()), ttsCacheName(ttsUrl(url))])];

/** The PDFs a save shows (Custom_PDF objects): each one's address as the save has it and as Stoliki uses it. */
export function ttsPdfUrls(save: TtsJson): { original: string; url: string }[] {
  const found = new Map<string, { original: string; url: string }>();
  const visit = (object: TtsJson) => {
    if (ttsKind(textOf(object.Name)) === 'pdf') {
      const original = textOf(objectOf(object.CustomPDF).PDFUrl).trim();
      if (original) found.set(ttsUrl(original), { original, url: ttsUrl(original) });
    }
    objectsOf(object.ContainedObjects).forEach(visit);
  };
  objectsOf(save.ObjectStates).forEach(visit);
  return [...found.values()];
}

/**
 * The meshes and textures of a save's custom models (Custom_Model objects) and its asset bundles (Custom_AssetBundle):
 * each address as the save has it and as Stoliki uses it.
 */
export function ttsModelUrls(save: TtsJson): { meshes: { original: string; url: string }[]; textures: { original: string; url: string }[]; bundles: { original: string; url: string }[] } {
  const meshes = new Map<string, { original: string; url: string }>(), textures = new Map<string, { original: string; url: string }>(), bundles = new Map<string, { original: string; url: string }>();
  const add = (into: typeof meshes, value: unknown) => { const original = textOf(value).trim(); if (original) into.set(ttsUrl(original), { original, url: ttsUrl(original) }); };
  const visit = (object: TtsJson) => {
    if (/^Custom_Model(?:_Stack)?$/.test(textOf(object.Name))) {
      const mesh = objectOf(object.CustomMesh);
      add(meshes, mesh.MeshURL); add(textures, mesh.DiffuseURL);
    }
    if (/^Custom_Assetbundle(?:_Stack)?$/i.test(textOf(object.Name))) add(bundles, objectOf(object.CustomAssetbundle).AssetbundleURL);
    objectsOf(object.ContainedObjects).forEach(visit);
  };
  objectsOf(save.ObjectStates).forEach(visit);
  return { meshes: [...meshes.values()], textures: [...textures.values()], bundles: [...bundles.values()] };
}

/** One line of the import report: something TTS has that the project leaves out or only approximates. */
export interface TtsNote {
  /** unsupported: left out; approximated: imported, but not as TTS has it. */
  level: 'unsupported' | 'approximated';
  area: 'objects' | 'table' | 'scripts' | 'limits';
  topic: string; detail: string;
  count: number;
  /** A few of the objects or script lines it concerns. */
  examples: string[];
}
export interface TtsReport {
  /** The save's name and when it was imported (ms since 1970). */
  source: string; importedAt: number;
  imported: { components: number; pieces: number; seats: number; scripts: number };
  notes: TtsNote[];
}
const EXAMPLES = 8;
export class TtsNotes {
  readonly notes: TtsNote[] = [];
  add(level: TtsNote['level'], area: TtsNote['area'], topic: string, detail: string, example?: string, count = 1) {
    let note = this.notes.find(item => item.topic === topic && item.level === level && item.area === area);
    if (!note) this.notes.push(note = { level, area, topic, detail, count: 0, examples: [] });
    note.count += count;
    if (example && note.examples.length < EXAMPLES && !note.examples.includes(example)) note.examples.push(example);
  }
}

/** The TTS seat colours, in TTS's own seating order, with their colours on the table. */
export const TTS_COLORS: Record<string, string> = {
  White: '#ffffff', Brown: '#713b17', Red: '#da1917', Orange: '#f3631c', Yellow: '#e6e42b', Green: '#30b22a',
  Teal: '#20b09a', Blue: '#1e87ff', Purple: '#9f1fef', Pink: '#f46fcd', Grey: '#7f7f7f', Black: '#3f3f3f',
};

export interface TtsImportOptions {
  /** The project's name (the workshop mod's title, say); the save's SaveName otherwise. */
  name?: string;
  description?: string;
  /** Pixel sizes of images by address (after ttsUrl), measured by the caller, so tiles, tokens and boards keep their shape. */
  imageSizes?: ReadonlyMap<string, { width: number; height: number }>;
  /** The seat to add when the save has no hands. */
  profile?: { name: string; color: string };
  /**
   * The PDFs the caller could read, by address (after ttsUrl): their page count and first page's size, and their bytes
   * when read from TTS's cache (then the PDF is imported with the project; otherwise the book reads it from the web).
   */
  pdfs?: ReadonlyMap<string, { pages: number; width: number; height: number; bytes?: Uint8Array }>;
  /**
   * The OBJ meshes of custom models the caller could read, by address (after ttsUrl). Their models become 3D model
   * components and tokens showing them from above and below, whose pictures the caller takes (see TtsImport.views).
   */
  meshes?: ReadonlyMap<string, string>;
  /**
   * The asset bundles (Custom_AssetBundle) the caller could read, by address (after ttsUrl): each one's model as an OBJ
   * mesh with its materials and their textures (see src/unityImport.ts). They become 3D models as custom models do.
   */
  bundles?: ReadonlyMap<string, BundleModel>;
  /** The thumbnail TTS keeps beside the save (base64), to stand for the project on Home. */
  cover?: { mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; data: string; width?: number; height?: number };
  now?: number;
}
/**
 * A picture of an imported model that its tokens show, for the caller to take (drawing 3D needs a browser): snapshot
 * `snapshot` of model component `componentId` (whose mesh is `mesh`, an address in TtsImportOptions.meshes), the model
 * turned by `rotation`, `longSide` pixels along its longer side.
 */
export interface TtsModelView { componentId: string; mesh: string; snapshot: string; rotation: Quaternion; longSide: number }
export interface TtsImport { project: Project; report: TtsReport; views: TtsModelView[] }

/**
 * Where each face sits on TTS's custom dice textures (the templates in TTS's Modding\Dice Templates folder): the face's
 * centre as fractions of the texture, the turn that shows its number upright (d4s: with the value along the bottom
 * edge), and the share of the texture a face takes. d6 faces are exact squares; the others are crops around triangles,
 * kites and pentagons, so bits of the neighbouring faces show at the corners. A 6 is the barred digit; upside-down
 * faces read as 9 with a bar above.
 */
const DICE_TEXTURES: Record<number, { size: number; faces: Record<number, [x: number, y: number, rotation: number]> }> = {
  4: { size: 0.47, faces: { 1: [0.245, 0.371, 120], 2: [0.245, 0.371, 0], 3: [0.245, 0.371, 240], 4: [0.755, 0.245, 60] } },
  6: { size: 0.32, faces: { 1: [1 / 6, 5 / 6, 180], 2: [1 / 6, 0.5, 0], 3: [0.5, 5 / 6, 0], 4: [0.5, 0.5, 0], 5: [5 / 6, 0.5, 0], 6: [5 / 6, 5 / 6, 180] } },
  8: { size: 0.36, faces: { 1: [0.183, 0.89, 0], 2: [0.569, 0.526, 0], 3: [0.381, 0.395, 180], 4: [0.807, 0.767, 180], 5: [0.757, 0.39, 180],
    6: [0.39, 0.767, 180], 7: [0.186, 0.526, 0], 8: [0.595, 0.89, 0] } },
  10: { size: 0.35, faces: { 1: [0.136, 0.39, 0], 2: [0.579, 0.25, 180], 3: [0.429, 0.41, 0], 4: [0.871, 0.66, 180], 5: [0.429, 0.83, 0],
    6: [0.293, 0.25, 180], 7: [0.143, 0.82, 0], 8: [0.286, 0.66, 0], 9: [0.729, 0.83, 180], 10: [0.571, 0.66, 0] } },
  12: { size: 0.28, faces: { 1: [0.85, 0.879, 0], 2: [0.279, 0.414, 0], 3: [0.279, 0.879, 0], 4: [0.564, 0.879, 0], 5: [0.429, 0.229, 180],
    6: [0.136, 0.229, 180], 7: [0.707, 0.229, 180], 8: [0.707, 0.664, 180], 9: [0.136, 0.664, 180], 10: [0.421, 0.664, 180], 11: [0.564, 0.414, 0], 12: [0.85, 0.414, 0] } },
  20: { size: 0.25, faces: { 1: [0.507, 0.643, 180], 2: [0.871, 0.086, 180], 3: [0.507, 0.357, 180], 4: [0.257, 0.643, 180], 5: [0.764, 0.357, 180],
    6: [0.257, 0.357, 180], 7: [0.143, 0.079, 180], 8: [0.629, 0.086, 180], 9: [0.379, 0.086, 180], 10: [0.757, 0.629, 180], 11: [0.879, 0.757, 0],
    12: [0.636, 0.75, 0], 13: [0.757, 0.186, 0], 14: [0.514, 0.186, 0], 15: [0.129, 0.771, 0], 16: [0.129, 0.471, 0], 17: [0.379, 0.471, 0],
    18: [0.636, 0.457, 0], 19: [0.271, 0.186, 0], 20: [0.386, 0.771, 0] } },
};

/** A d6's pips for each value, as fractions of the face. */
const PIPS: Record<number, [x: number, y: number][]> = {
  1: [[0.5, 0.5]], 2: [[0.27, 0.27], [0.73, 0.73]], 3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
  4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]], 5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
  6: [[0.27, 0.25], [0.73, 0.25], [0.27, 0.5], [0.73, 0.5], [0.27, 0.75], [0.73, 0.75]],
};
/** Objects that read upright for the bottom seat at rotY 0 (the others face it at TTS_FACING). */
const UPRIGHT_AT_ZERO = new Set(['Notecard', '3DText']);
/** The colour tint TTS gives objects by default (white for the others); a different one is the object's own colour. */
const DEFAULT_TINT: Record<string, number> = { Card: 0.713, CardCustom: 0.713, Deck: 0.713, DeckCustom: 0.713, Custom_Board: 0.79, Figurine_Custom: 0 };
/** The size of 3D text at TTS's default font size (64), in TTS units: its letters' height. */
const TEXT_EM = 1;

/** Base sizes of TTS objects at scale 1, in TTS units (about an inch). Approximations: TTS measures meshes, not images. */
const CARD = { width: 2.2, height: 3.08 };
const LONG_SIDE = { token: 3, figurine: 2.4, note: 4, dice: 1, piece: 1.2, bag: 2.4 } as const;
/**
 * A custom tile's depth (z) at scale 1, in TTS units; stretched (as tiles are by default) it's its picture's width over
 * height times that across, square otherwise. Its snap points are in these units. Measured from a Mechs vs Minions save
 * whose tracker tile's 35 snap points then sit on the gears and slots drawn on it.
 */
const TILE = 2;
/**
 * A custom board's depth (z) at scale 1, in TTS units, on most tables; it's WidthScale times that across (TTS stretches
 * the board, and the snap points on it, by its picture's width over height). Its snap points are in these units, on any
 * table. Measured from table-less saves whose tokens sit on boards' snap points, which line up with the boards' art
 * within a few pixels at this size.
 */
const BOARD = 16.7;
/**
 * How much bigger TTS draws custom boards on some tables, by the save's Table: the round table 1.2 times, the rectangle
 * (RPG) 1.4 and the custom rectangle 1.6; the square, hexagon, octagon, poker, glass and custom square tables, and none,
 * leave them be. Measured in TTS by switching a Caverna save between tables. A board's snap points are taken to grow
 * with it, as they do with WidthScale.
 */
const BOARD_TABLE: Record<string, number> = { Table_Circular: 1.2, Table_RPG: 1.4, Table_Custom: 1.6 };
/**
 * Custom tables' tops, which TTS stretches their picture over whatever its shape, in TTS units: the custom rectangle's
 * (Table_Custom) and the custom square's (Table_Custom_Square). Measured from screenshots of a Caverna save on each, by
 * where its boards sit, and in line with a Mechs vs Minions save's custom rectangle.
 */
const TABLE = { rectangle: { width: 87.5, height: 51.8 }, square: { width: 52.4, height: 52.4 } };
/** Stoliki's rotation 0 faces the bottom seat; TTS objects face it at rotY 180. */
export const TTS_FACING = 180;
const MAX_PIECES = 10_000, MAX_LAYERS = 300, MAX_ROWS = 10_000, MAX_CSV = 1_000_000;
/** How much of a project's 20 MiB of imported files custom models' meshes may take (the rest is for pictures, PDFs…). */
const MESH_BUDGET = 8 * 1024 * 1024;

/** Where TTS units land on the table: x = cx + posX × px, y = cy − posZ × px. */
export interface TableFrame { px: number; cx: number; cy: number }
/** The frame that fits the objects' spread into the view Stoliki fits on load (about 1600 × 900 around 950, 500). */
export function tableFrame(points: { x: number; z: number }[]): TableFrame {
  if (!points.length) return { px: 100, cx: 950, cy: 500 };
  const xs = points.map(point => point.x), zs = points.map(point => point.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const width = Math.max(maxX - minX + 6, 10), height = Math.max(maxZ - minZ + 6, 6);
  const px = Math.round(clamp(Math.min(1600 / width, 900 / height), 50, 100));
  return { px, cx: round(950 - (minX + maxX) / 2 * px), cy: round(500 + (minZ + maxZ) / 2 * px) };
}

type Size = { width: number; height: number };
type Place = { x: number; y: number; rotation: number; scale: number; faceDown: boolean; locked: boolean; height: number };
type Row = Record<string, string>;
type Card = { object: TtsJson; deck: TtsJson };

/** Turns a TTS save into a project and a report of what it couldn't keep. Throws when the result isn't a valid project. */
export function importTts(save: TtsJson, options: TtsImportOptions = {}): TtsImport {
  const now = options.now ?? Date.now();
  const notes = new TtsNotes();
  const summary = summarizeTts(save);
  const top = objectsOf(save.ObjectStates);
  const named = (object: TtsJson) => textOf(object.Nickname).trim() || textOf(object.Name) || 'Object';
  const label = (object: TtsJson) => `${named(object)}${textOf(object.GUID) ? ` (${textOf(object.GUID)})` : ''}`;
  const transform = (object: TtsJson) => objectOf(object.Transform);

  // ---- The table frame, from where the objects are (zones can be huge and are left out) ----
  const frame = tableFrame(top.filter(object => ttsKind(textOf(object.Name)) !== 'zone').map(object => ({ x: numberOf(transform(object).posX), z: numberOf(transform(object).posZ) })));
  const toX = (x: number) => round(frame.cx + x * frame.px), toY = (z: number) => round(frame.cy - z * frame.px);
  const place = (object: TtsJson): Place => {
    const t = transform(object), rad = Math.PI / 180;
    const up = Math.cos(numberOf(t.rotX) * rad) * Math.cos(numberOf(t.rotZ) * rad);
    const scale = (Math.abs(numberOf(t.scaleX, 1)) + Math.abs(numberOf(t.scaleZ, 1))) / 2;
    // Notecards and 3D text read upright for the bottom seat at rotY 0; other objects face it at TTS_FACING.
    const facing = UPRIGHT_AT_ZERO.has(textOf(object.Name)) ? 0 : TTS_FACING;
    return { x: toX(numberOf(t.posX)), y: toY(numberOf(t.posZ)), rotation: angle(numberOf(t.rotY) - facing), scale: Math.max(0.01, scale),
      faceDown: up < 0, locked: object.Locked === true, height: numberOf(t.posY) };
  };

  // ---- Components, deduplicated by what they look like; rows by what tells their pieces apart ----
  const components: Component[] = [];
  const byKey = new Map<string, Component>();
  const rowKeys = new Map<Component, Map<string, number>>();
  const full = new Set<string>();
  const component = (key: string, make: () => Component): Component | undefined => {
    const known = byKey.get(key);
    if (known) return known;
    if (components.length >= MAX_COMPONENTS) {
      if (!full.has(key)) { full.add(key); notes.add('unsupported', 'limits', 'Too many components', `A project holds at most ${MAX_COMPONENTS} components; the pieces of the others were left out.`, key.split('|')[0]); }
      return undefined;
    }
    const made = make();
    components.push(made); byKey.set(key, made);
    return made;
  };
  const row = (target: Component, values: Row): number => {
    let keys = rowKeys.get(target);
    if (!keys) rowKeys.set(target, keys = new Map());
    const key = JSON.stringify(values);
    const known = keys.get(key);
    if (known !== undefined) return known;
    if (target.rows.length >= MAX_ROWS) return 0;
    target.rows.push(values); keys.set(key, target.rows.length - 1);
    return target.rows.length - 1;
  };
  const base = (name: string, kind: Component['kind'], size: Size, extra: Partial<Component> = {}): Component => ({
    id: uid('component'), name: name.trim().slice(0, 100) || 'Imported object', kind,
    width: clamp(round(size.width, 0.1), 20, MAX_SIZE), height: clamp(round(size.height, 0.1), 20, MAX_SIZE), color: 'transparent',
    front: [], back: [], csv: '', rows: [], flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '', ...extra,
  });
  const imageLayer = (name: string, text: string, size: Size, extra: Partial<DesignNode> = {}) =>
    makeNode('image', { name, x: 0, y: 0, width: size.width, height: size.height, text, fill: 'transparent', imageFit: 'stretch', ...extra });
  const textLayer = (name: string, text: string, box: Size & { x: number; y: number }, extra: Partial<DesignNode> = {}) =>
    makeNode('text', { name, ...box, text, fill: 'transparent', color: '#253d37', fontSize: clamp(Math.round(box.height * 0.45), 8, 120), align: 'center', autoFontSize: true, minFontSize: 6, ...extra });
  const art = (url: string, owner: TtsJson, what: string): string => {
    const address = ttsUrl(url);
    if (!address) return '';
    if (!safeImage(address)) notes.add('unsupported', 'objects', 'Images on this computer', 'Images TTS loads from a file path (not a web address) can\'t be shown; their layers show a placeholder.', `${what} of ${label(owner)}`);
    return address;
  };
  const measured = (url: string) => {
    const size = url ? options.imageSizes?.get(url) : undefined;
    return size && size.width > 0 && size.height > 0 ? size : undefined;
  };
  const shapeOf = (url: string, longSide: number, fallback = 1): Size => {
    const natural = measured(url);
    const ratio = natural ? natural.width / natural.height : fallback;
    return ratio >= 1 ? { width: longSide * frame.px, height: longSide / ratio * frame.px } : { width: longSide * ratio * frame.px, height: longSide * frame.px };
  };
  /**
   * A component the pixel size of its (cropped) image, and the scale its pieces need to be `desired` (TTS's size) on the
   * table. Only images beyond the component limits (20 to MAX_SIZE pixels a side) are resized, keeping their shape. Without
   * a measured image: `desired`, at 1.
   */
  const scales = new Map<Component, number>();
  const sizeFor = (natural: Size | undefined, desired: Size, owner?: TtsJson): { size: Size; scale: number } => {
    if (!natural) return { size: desired, scale: 1 };
    const longest = Math.max(natural.width, natural.height), shortest = Math.min(natural.width, natural.height);
    const k = longest > MAX_SIZE ? MAX_SIZE / longest : shortest < 20 ? Math.min(20 / shortest, MAX_SIZE / longest) : 1;
    if (longest > MAX_SIZE && owner) notes.add('approximated', 'objects', 'Large pictures', `A component is at most ${MAX_SIZE.toLocaleString('en-US')} pixels a side, so pictures larger than that make a smaller component (its pieces are still the size they are in TTS).`, `${label(owner)}: ${Math.round(natural.width)} × ${Math.round(natural.height)}`);
    const size = { width: round(natural.width * k, 0.1), height: round(natural.height * k, 0.1) };
    return { size, scale: Math.max(desired.width, desired.height) / Math.max(size.width, size.height) };
  };
  const describe = (object: TtsJson): Row => {
    const values: Row = { name: textOf(object.Nickname).trim(), description: textOf(object.Description) };
    if (textOf(object.GMNotes)) values.gm_notes = textOf(object.GMNotes);
    return values;
  };
  const colorOf = (object: TtsJson, fallback = '#c9c3b2') => {
    const c = objectOf(object.ColorDiffuse);
    if (!('r' in c)) return fallback;
    const hex = (value: unknown) => Math.round(clamp(numberOf(value), 0, 1) * 255).toString(16).padStart(2, '0');
    return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`;
  };
  /** Notes an object TTS tints with a colour of its own (not its type's default), which its art doesn't take on here. */
  const noteTint = (object: TtsJson) => {
    const c = objectOf(object.ColorDiffuse), base = DEFAULT_TINT[textOf(object.Name)] ?? 1;
    if (!('r' in c) || [c.r, c.g, c.b].every(value => Math.abs(numberOf(value, base) - base) < 0.03)) return;
    notes.add('approximated', 'objects', 'Coloured objects', 'These objects have a colour tint in TTS (given with each), which tints their art or edges there; here their art shows as it is. Recolour their components in the designer if the colour matters.', `${label(object)}: ${colorOf(object)}`);
  };

  // Cards: one component per sheet layout and back; each row names its face sheet and cell.
  const deckNames = new Map<Component, string>();
  const cardPiece = ({ object, deck }: Card): { target: Component; row: number } | undefined => {
    const id = Math.round(numberOf(object.CardID, -1));
    const sheets = { ...objectOf(deck.CustomDeck), ...objectOf(object.CustomDeck) };
    const sheet = objectOf(sheets[String(Math.floor(id / 100))]);
    if (id < 0 || !textOf(sheet.FaceURL)) {
      notes.add('approximated', 'objects', 'Built-in cards', 'Cards without a custom deck sheet (TTS\'s own playing cards) are blank cards named after the card.', label(object));
      const target = component('card|builtin', () => base('Cards', 'card', { width: CARD.width * frame.px, height: CARD.height * frame.px }, { color: '#fbf8ef', flippable: true, hand: true, hideInHand: true, stackable: true, shufflable: true,
        front: [textLayer('Name', '{{name}}', { x: 8, y: 8, width: CARD.width * frame.px - 16, height: CARD.height * frame.px - 16 })] }));
      return target && { target, row: row(target, describe(object)) };
    }
    const wide = Math.max(1, Math.round(numberOf(sheet.NumWidth, 10))), high = Math.max(1, Math.round(numberOf(sheet.NumHeight, 7)));
    const unique = sheet.UniqueBack === true, sideways = object.SidewaysCard === true;
    const desired = sideways ? { width: CARD.height * frame.px, height: CARD.width * frame.px } : { width: CARD.width * frame.px, height: CARD.height * frame.px };
    const face = art(textOf(sheet.FaceURL), object, 'Card face'), back = art(textOf(sheet.BackURL), object, 'Card back');
    // The card is the size of one cell of its sheet (cards from sheets with other cell sizes get their own component).
    const sheetSize = measured(face);
    const cellSize = sheetSize && { width: Math.round(sheetSize.width / wide), height: Math.round(sheetSize.height / high) };
    const { size, scale } = sizeFor(cellSize, desired, object);
    const key = `card|${wide}x${high}|${unique ? 'unique' : back}|${sideways}|${cellSize ? `${cellSize.width}x${cellSize.height}` : ''}`;
    const target = component(key, () => {
      const made = base('Cards', 'card', size, { color: '#e9e5d7', flippable: true, hand: true, hideInHand: true, stackable: true, shufflable: true,
        back: unique ? [] : [imageLayer('Back', back, size)] });
      scales.set(made, scale);
      return made;
    });
    if (!target) return undefined;
    if (!deckNames.has(target)) deckNames.set(target, textOf(deck.Nickname).trim());
    const cell = id % 100;
    const values: Row = { ...describe(object), face, ...(unique ? { back } : {}), cell: String(cell), card_id: String(id) };
    // A layer per cell of the sheet that some card uses: the sheet scaled up so that cell fills the card.
    const cellLayer = (side: 'front' | 'back', field: 'face' | 'back') => {
      const nodes = target[side];
      if (wide * high === 1) { if (!nodes.length) nodes.push(imageLayer(side === 'front' ? 'Face' : 'Back', `{{${field}}}`, target)); return; }
      const shown = JSON.stringify(visibleWhen('cell', String(cell)));
      if (nodes.some(node => JSON.stringify(node.bindings?.visible) === shown)) return;
      if (nodes.length >= MAX_LAYERS) { notes.add('unsupported', 'limits', 'Card sheet cells', `A card face holds at most ${MAX_LAYERS} layers; cards in further sheet cells show blank.`, label(object)); return; }
      const col = cell % wide, line = Math.floor(cell / wide);
      nodes.push(imageLayer(`${side === 'front' ? 'Face' : 'Back'} cell ${cell}`, `{{${field}}}`, target, {
        imageScaleX: wide, imageScaleY: high, imageOffsetX: round(target.width * (wide / 2 - col - 0.5)), imageOffsetY: round(target.height * (high / 2 - line - 0.5)),
        bindings: { visible: visibleWhen('cell', String(cell)) },
      }));
    };
    cellLayer('front', 'face');
    if (unique) cellLayer('back', 'back');
    return { target, row: row(target, values) };
  };

  const imageComponent = (object: TtsJson, kind: 'tile' | 'token' | 'board' | 'figurine') => {
    const image = objectOf(object.CustomImage);
    const front = art(textOf(image.ImageURL), object, 'Image');
    const secondary = textOf(image.ImageSecondaryURL) ? art(textOf(image.ImageSecondaryURL), object, 'Back image') : '';
    const scalar = kind === 'board' ? clamp(numberOf(image.ImageScalar, 1), 0.05, 10) : 1;
    const tile = objectOf(image.CustomTile), token = objectOf(image.CustomToken);
    const tileType = Math.round(numberOf(tile.Type));
    // The component is the size of its image; its pieces are scaled to TTS's size for it.
    // A custom board is BOARD deep (more on some tables) and WidthScale (its picture's width over height, which TTS
    // saves) times that across.
    const natural = measured(front), widthScale = numberOf(image.WidthScale) > 0 ? numberOf(image.WidthScale) : natural ? natural.width / natural.height : 1;
    const tileShape = tile.Stretch !== false && natural ? natural.width / natural.height : 1;
    const deep = BOARD * (BOARD_TABLE[textOf(save.Table)] ?? 1) * scalar * frame.px;
    const desired = kind === 'board' ? { width: deep * widthScale, height: deep }
      : kind === 'tile' ? { width: TILE * tileShape * frame.px, height: TILE * frame.px }
      : shapeOf(front, LONG_SIDE[kind] * scalar, kind === 'figurine' ? 0.6 : 1);
    const { size, scale } = sizeFor(natural, desired, object);
    const stackable = kind === 'tile' ? tile.Stackable === true || /_Stack$/.test(textOf(object.Name)) : kind === 'token' ? token.Stackable === true || /_Stack$/.test(textOf(object.Name)) : false;
    const radius = kind === 'tile' && tileType === 2 ? Math.min(size.width, size.height) / 2 : kind === 'tile' && tileType === 3 ? Math.min(size.width, size.height) * 0.1 : 0;
    if (kind === 'tile' && tileType === 1) notes.add('approximated', 'objects', 'Hex tiles', 'Hex tiles show their whole image as a rectangle.', label(object));
    if (kind === 'figurine') notes.add('approximated', 'objects', 'Figurines', 'Custom figurines (standees) lie flat on the table as tokens showing their image.', label(object));
    if (kind === 'token' && token.StandUp === true) notes.add('approximated', 'objects', 'Standing tokens', 'Standing tokens lie flat on the table.', label(object));
    const kindName = { tile: 'Tile', token: 'Token', board: 'Board', figurine: 'Figurine' }[kind];
    const target = component(`${kind}|${front}|${secondary}|${scalar}|${tileType}|${stackable}`, () => {
      const made = base(named(object) === textOf(object.Name) ? kindName : named(object), kind === 'board' ? 'board' : 'token', size, {
        flippable: kind !== 'board' || !!secondary, stackable, shufflable: stackable,
        front: [imageLayer('Image', front, size, { radius })],
        back: [imageLayer(secondary ? 'Back image' : 'Image', secondary || front, size, { radius })],
      });
      scales.set(made, scale);
      return made;
    });
    return target && { target, row: rowFor(target, object) };
  };
  // Rows only when pieces tell themselves apart (a name, description or GM notes); pieces placed before that use row 0.
  const plain = new Set<Component>();
  const rowFor = (target: Component, object: TtsJson) => {
    const values = describe(object);
    if (!values.name && !values.description && !values.gm_notes && !target.rows.length) { plain.add(target); return 0; }
    if (!target.rows.length && plain.has(target)) row(target, { name: '', description: '' });
    return row(target, values);
  };

  const DICE_SIDES: Record<string, number> = { Die_4: 4, Die_6: 6, Die_6_Rounded: 6, Die_8: 8, Die_10: 10, Die_12: 12, Die_20: 20, Die_Piecepack: 6 };
  const CUSTOM_DICE_SIDES = [4, 6, 8, 10, 12, 20];
  const diceComponent = (object: TtsJson) => {
    const name = textOf(object.Name), custom = name === 'Custom_Dice';
    const values = objectsOf(object.RotationValues);
    const sides = custom ? CUSTOM_DICE_SIDES[clamp(Math.round(numberOf(objectOf(objectOf(object.CustomImage).CustomDice).Type, 1)), 0, 5)] : DICE_SIDES[name] ?? 6;
    const faces = values.length ? values.map(value => textOf(value.Value)) : Array.from({ length: sides }, (_, n) => String(n + 1));
    const size = { width: LONG_SIDE.dice * frame.px, height: LONG_SIDE.dice * frame.px };
    const color = colorOf(object, '#f3efe2');
    const texture = custom ? art(textOf(objectOf(object.CustomImage).ImageURL), object, 'Dice texture') : '';
    const template = DICE_TEXTURES[sides];
    if (custom && texture && template && sides !== 6) notes.add('approximated', 'objects', 'Custom dice', 'Custom dice show each face cropped out of their texture; on dice other than d6s the crop also shows bits of the neighbouring faces.', label(object));
    // A face's art: the texture scaled up so the face fills the die, turned upright about the face's centre.
    const faceLayer = (value: string, index: number) => {
      const number = Number(value), labelled = Number.isInteger(number) ? (sides === 10 && number === 0 ? 10 : number) : NaN;
      const [fx, fy, turn] = template.faces[labelled] ?? template.faces[index + 1] ?? [0.5, 0.5, 0];
      const scale = 1 / template.size, rad = turn * Math.PI / 180;
      const cx = (fx - 0.5) * size.width * scale, cy = (fy - 0.5) * size.height * scale;
      return imageLayer(`Face ${index + 1}`, texture, size, { imageScaleX: round(scale, 0.001), imageScaleY: round(scale, 0.001), imageRotation: turn,
        imageOffsetX: round(-(cx * Math.cos(rad) - cy * Math.sin(rad))), imageOffsetY: round(-(cx * Math.sin(rad) + cy * Math.cos(rad))),
        bindings: { visible: visibleWhen('face', String(index + 1)) }, radius: size.width * 0.14 });
    };
    const textured = !!(texture && template);
    // TTS's standard d6s show pips: each face's pips are layers shown on that face.
    const pips = !custom && (name === 'Die_6' || name === 'Die_6_Rounded') && faces.every(value => /^[1-6]$/.test(value.trim()));
    const pipLayers = () => faces.flatMap((value, index) => PIPS[Number(value.trim())].map(([px, py], n) => makeNode('shape', {
      name: `Pip ${index + 1}.${n + 1}`, shapeKind: 'ellipse', x: round(size.width * (px - 0.09)), y: round(size.height * (py - 0.09)), width: round(size.width * 0.18), height: round(size.height * 0.18),
      fill: contrast(color) === '#253d37' ? '#1f2421' : '#fbf8ef', bindings: { visible: visibleWhen('face', String(index + 1)) } })));
    const die = () => makeNode('shape', { name: 'Die', x: 0, y: 0, width: size.width, height: size.height, fill: color, stroke: '#00000040', strokeWidth: 1, radius: size.width * (name === 'Die_6_Rounded' ? 0.26 : 0.18), shapeKind: 'rectangle' });
    const target = component(`dice|${name}|${faces.join('\u0001')}|${color}|${texture}`, () => base(named(object) === name ? `d${faces.length}` : named(object), 'dice', size, { color: 'transparent',
      front: textured ? faces.map(faceLayer) : pips ? [die(), ...pipLayers()] : [die(),
        textLayer('Value', '{{value}}', { x: size.width * 0.1, y: size.height * 0.1, width: size.width * 0.8, height: size.height * 0.8 }, { color: contrast(color), fontWeight: 700 })] }));
    if (!target) return undefined;
    if (!target.rows.length) faces.forEach((value, index) => target.rows.push(textured || pips ? { value, face: String(index + 1) } : { value }));
    // The face up is the rotation value whose up direction is nearest the die's.
    const t = transform(object), upOf = (x: number, z: number) => { const r = Math.PI / 180; return [Math.sin(z * r) * Math.cos(x * r), Math.cos(z * r) * Math.cos(x * r), -Math.sin(x * r)]; };
    const up = upOf(numberOf(t.rotX), numberOf(t.rotZ));
    let best = 0, bestDot = -Infinity;
    values.forEach((value, index) => {
      const r = objectOf(value.Rotation), v = upOf(numberOf(r.x), numberOf(r.z));
      const dot = v[0] * up[0] + v[1] * up[1] + v[2] * up[2];
      if (dot > bestDot) { bestDot = dot; best = index; }
    });
    return { target, row: best };
  };

  const placeholder = (object: TtsJson, kind: TtsKind) => {
    const name = textOf(object.Name);
    const title = kind === 'model' ? '3D model' : kind === 'pdf' ? 'PDF' : kind === 'tool' ? name.replace(/_/g, ' ') : prettyPieceName(name);
    if (kind === 'model') notes.add('unsupported', 'objects', '3D models', 'Custom 3D models and asset bundles whose mesh couldn\'t be read (see Open the mod in Tabletop Simulator first), or whose bundle has nothing Stoliki can show, are round placeholder tokens with their name, in their place.', label(object));
    else if (kind === 'pdf') notes.add('unsupported', 'objects', 'PDFs', 'PDFs can\'t be shown; each is a placeholder token with its name (its address is in its description).', label(object));
    else if (kind === 'tool') notes.add('unsupported', 'objects', 'Tools', 'Counters, calculators, clocks, tablets and built-in game boards are placeholder tokens.', label(object));
    else notes.add('approximated', 'objects', 'Built-in pieces', 'TTS\'s built-in 3D pieces (chess and checkers pieces, pawns, blocks, coins…) are flat round tokens in their colour, labelled with their type.', label(object));
    const color = colorOf(object, kind === 'piece' ? '#c9c3b2' : '#dfe5da');
    const size = kind === 'pdf' || kind === 'tool' ? { width: 2.4 * frame.px, height: 1.6 * frame.px } : { width: LONG_SIDE.piece * frame.px, height: LONG_SIDE.piece * frame.px };
    const circular = kind === 'piece' || kind === 'model';
    const target = component(`placeholder|${kind}|${name}|${color}`, () => base(title, 'token', size, {
      front: [makeNode('shape', { name: 'Shape', x: 0, y: 0, width: size.width, height: size.height, fill: color, stroke: '#00000055', strokeWidth: 1.5, shapeKind: circular ? 'ellipse' : 'rectangle', radius: circular ? 0 : 6 }),
        textLayer('Label', kind === 'piece' ? title : `${title}\n{{name}}`, { x: size.width * 0.08, y: size.height * 0.2, width: size.width * 0.84, height: size.height * 0.6 }, { color: contrast(color) })] }));
    if (!target) return undefined;
    if (kind === 'pdf') object = { ...object, Description: [textOf(object.Description), ttsUrl(textOf(objectOf(object.CustomPDF).PDFUrl))].filter(Boolean).join('\n') };
    if (kind === 'tool' && name === 'Counter') object = { ...object, Nickname: `${named(object) === name ? '' : `${named(object)}: `}${numberOf(object.Number ?? objectOf(object.Counter).value)}` };
    return { target, row: rowFor(target, object) };
  };
  // 3D models: a model component per mesh, texture, colour and finish (its mesh imported while there's room, read from
  // its address otherwise), and a token per model and tilt showing it from above (its front) and below (its back) as it
  // lay on the table. The caller takes those pictures (views) after the import.
  const views: TtsModelView[] = [];
  const vertexCache = new Map<string, Float64Array>();
  const plannedViews = new Map<Component, Set<string>>();
  /** Names of the models and textures the import made (asset names are unique). */
  const assetNames = new Set<string>();
  const assetName = (stem: string) => { let name = stem; for (let n = 2; assetNames.has(name.toLowerCase()); n++) name = `${stem.slice(0, 95)} ${n}`; assetNames.add(name.toLowerCase()); return name; };
  let meshBytes = 0;
  /** TTS's materials (CustomMesh.MaterialIndex): plastic, wood, metal and cardboard. */
  const FINISHES: Record<number, { roughness: number; metalness?: number }> = { 0: { roughness: 0.4 }, 1: { roughness: 0.75 }, 2: { roughness: 0.35, metalness: 0.7 }, 3: { roughness: 0.9 } };
  /** Texture components made for bundles' textures, by their file's data: bundles of a set often share textures. */
  const bundleTextures = new Map<string, Component>();
  /**
   * Bundles' textures not imported yet (each picture once), which meshes that can be linked leave room for: the designer
   * can read such a mesh again from its address (Steam's lets other sites read it), but a bundle's textures only as
   * imported.
   */
  const texturesDue = new Map<string, number>();
  for (const bundle of options.bundles?.values() ?? []) for (const { texture } of bundle.materials) if (texture) texturesDue.set(texture.data, texture.data.length * 3 / 4);
  let dueBytes = [...texturesDue.values()].reduce((sum, bytes) => sum + bytes, 0);
  const settle = (data: string) => { dueBytes -= texturesDue.get(data) ?? 0; texturesDue.delete(data); };
  /** An asset bundle's materials, their textures imported (as texture components, each once) while there's room. */
  const bundleMaterials = (object: TtsJson, bundle: BundleModel) => bundle.materials.map(({ texture, ...settings }) => {
    if (!texture) return settings;
    const known = bundleTextures.get(texture.data);
    if (known) return { ...settings, texture: known.id };
    settle(texture.data);
    const bytes = texture.data.length * 3 / 4;
    if (meshBytes + bytes > MESH_BUDGET || components.length >= MAX_COMPONENTS - 1) {
      notes.add('approximated', 'objects', 'Model textures', `Asset bundles' textures beyond the ${MESH_BUDGET / 1024 / 1024} MiB an import keeps for models were left out of the library's models: their materials keep their colour. Their tokens' pictures show them.`, label(object));
      return settings;
    }
    meshBytes += bytes;
    const name = assetName(texture.name.trim().slice(0, 90) || 'Texture');
    const made: Component = { id: uid('asset'), name, kind: 'texture', width: 200, height: 200, color: 'transparent', front: [], back: [], csv: '', rows: [],
      flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '',
      asset: { name: `${name}.${texture.mime === 'image/webp' ? 'webp' : 'png'}`, mime: texture.mime, data: texture.data } };
    components.push(made);
    bundleTextures.set(texture.data, made);
    return { ...settings, texture: made.id };
  });
  const modelAsset = (object: TtsJson, url: string, text: string, bundle?: BundleModel): Component | undefined => {
    const mesh = objectOf(object.CustomMesh);
    const diffuse = textOf(mesh.DiffuseURL).trim() ? art(textOf(mesh.DiffuseURL), object, 'Model texture') : '';
    const tint = colorOf(object, '#ffffff');
    const finishIndex = Math.round(numberOf(mesh.MaterialIndex));
    const finish = FINISHES[finishIndex] ?? FINISHES[0];
    const key = bundle ? `bundle|${url}` : `model|${url}|${diffuse}|${tint}|${finishIndex}`;
    const known = byKey.get(key);
    if (known) return known;
    const bytes = new TextEncoder().encode(text);
    // Pastebin's pastes can't be read again from the designer (only the import reads them, through the server).
    const linkable = /^https:\/\/\S+$/i.test(url) && url.length <= 2000 && !pastebinRaw(url);
    // A mesh that can be linked leaves room for the bundles' textures still to come (texturesDue).
    const fits = () => bytes.length <= MAX_ASSET_BYTES && meshBytes + bytes.length + (linkable ? dueBytes : 0) <= MESH_BUDGET;
    if (!linkable && !fits()) return undefined;
    // So a linked bundle's own textures come before its mesh.
    const linkedBundle = bundle && linkable ? bundleMaterials(object, bundle) : undefined;
    const embed = fits();
    return component(key, () => {
      if (embed) meshBytes += bytes.length;
      else notes.add('approximated', 'objects', 'Large 3D models', `Meshes over 5 MiB, or beyond the ${MESH_BUDGET / 1024 / 1024} MiB of meshes and textures an import keeps for models, aren't imported: the designer reads them from their address (where their host lets other sites read them). Their tokens' pictures are imported.`, label(object));
      // Named apart from its tokens (which take the object's name) in the library.
      const stem = named(object) !== textOf(object.Name) ? `${named(object).slice(0, 90)} model` : bundle?.name.trim() ? `${bundle.name.trim().slice(0, 90)} model` : '3D model';
      const name = assetName(stem);
      return {
        id: uid('asset'), name, kind: 'model', width: 200, height: 200, color: 'transparent', front: [], back: [], csv: '', rows: [],
        flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '',
        ...(embed ? { asset: { name: `${name}.obj`, mime: 'model/obj' as const, data: bytesToBase64(bytes) } } : {}),
        model: {
          ...(linkable ? { url } : {}),
          materials: bundle ? linkedBundle ?? bundleMaterials(object, bundle)
            : [{ name: '', color: tint, ...(diffuse && safeImage(diffuse) ? { texture: diffuse } : {}), roughness: finish.roughness, ...(finish.metalness ? { metalness: finish.metalness } : {}) }],
          snapshots: [],
        },
      };
    });
  };
  /** A tilt (rotX or rotZ) to the nearest 5°, so pieces that settled a little askew share their pictures. */
  const tilt = (degrees: number) => { const turned = Math.round(angle(degrees) / 5) * 5; return turned === -180 ? 180 : turned; };
  // Models whose mesh (or bundle) couldn't be read at all, with its host: TTS hadn't cached it, and the host doesn't let
  // other sites download it (pastebin.com doesn't, say). Reported after the objects, naming the hosts.
  const unreadModels: { host: string; label: string }[] = [];
  const modelPiece = (object: TtsJson) => {
    const isBundle = /^Custom_Assetbundle/i.test(textOf(object.Name));
    const url = ttsUrl(textOf(isBundle ? objectOf(object.CustomAssetbundle).AssetbundleURL : objectOf(object.CustomMesh).MeshURL));
    const bundle = isBundle && url ? options.bundles?.get(url) : undefined;
    const text = !url ? undefined : isBundle ? bundle?.obj : options.meshes?.get(url);
    if (url && (isBundle ? !bundle : !options.meshes?.has(url))) {
      let host = '';
      try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* not a web address */ }
      unreadModels.push({ host, label: label(object) });
    }
    const model = text ? modelAsset(object, url, text, bundle) : undefined;
    if (!text || !model) return placeholder(object, 'model');
    let vertices = vertexCache.get(url);
    if (!vertices) vertexCache.set(url, vertices = objVertices(text));
    const t = transform(object);
    let rotX = tilt(numberOf(t.rotX)), rotZ = tilt(numberOf(t.rotZ));
    // A model keeps at most 50 snapshots: tilts beyond those show it lying level.
    const planned = plannedViews.get(model) ?? new Set<string>();
    plannedViews.set(model, planned);
    const suffixOf = (x: number, z: number) => x || z ? ` (x ${x}°, z ${z}°)` : '';
    if (!planned.has(`Top${suffixOf(rotX, rotZ)}`) && planned.size >= 48) {
      notes.add('approximated', 'objects', 'Tilted 3D models', 'A model keeps at most 50 pictures, so its copies lying at many different tilts show some of them lying level.', label(object));
      rotX = 0; rotZ = 0;
    }
    const top = ttsView(rotX, rotZ, 'top'), extent = viewSize(vertices, top);
    if (!extent || !(extent.width > 0) || !(extent.height > 0)) return placeholder(object, 'model');
    if (bundle) notes.add('approximated', 'objects', 'Asset bundles', 'Asset bundles are 3D models made from their meshes and their materials\' colours, smoothness and main textures (custom shaders are drawn as standard materials); what else they hold, given with each, was left out.',
      bundle.notes.length ? `${label(object)}: ${bundle.notes.join(' ')}`.slice(0, 300) : label(object));
    notes.add('approximated', 'objects', '3D models', 'Custom 3D models are flat tokens showing the model from above (their front) and from below (their back) as it lay on the table. Their meshes are 3D models in the library, where you can turn them, change their materials and take other pictures.', label(object));
    const suffix = suffixOf(rotX, rotZ);
    const target = component(`model-piece|${model.id}|${rotX}|${rotZ}`, () => {
      // At scale 1 the model is its mesh's size in TTS units; the picture is drawn twice the size its piece shows at.
      const natural = { width: extent.width * frame.px, height: extent.height * frame.px };
      const { size, scale } = sizeFor(natural, natural);
      const longSide = clamp(Math.round(Math.max(natural.width, natural.height) * place(object).scale * 2), 256, 1024);
      const picture = (name: string, snapshot: string) => imageLayer(name, '', size, { textureId: model.id, snapshot, imageFit: 'contain' });
      const made = base(named(object) === textOf(object.Name) ? '3D model' : named(object), 'token', size, { flippable: true, front: [picture('Top', `Top${suffix}`)], back: [picture('Bottom', `Bottom${suffix}`)] });
      scales.set(made, scale);
      planned.add(`Top${suffix}`).add(`Bottom${suffix}`);
      views.push({ componentId: model.id, mesh: url, snapshot: `Top${suffix}`, rotation: quaternionOf(top), longSide },
        { componentId: model.id, mesh: url, snapshot: `Bottom${suffix}`, rotation: quaternionOf(ttsView(rotX, rotZ, 'bottom')), longSide });
      return made;
    });
    // The pictures already show which side is up.
    return target && { target, row: rowFor(target, object), upright: true };
  };
  // PDFs are books, a page per row: imported with the project when TTS's cache had them, read from the web otherwise.
  const pdfAssets = new Map<string, Component>();
  const pdfBook = (object: TtsJson) => {
    const pdf = objectOf(object.CustomPDF);
    const url = ttsUrl(textOf(pdf.PDFUrl));
    const info = options.pdfs?.get(url);
    const shownPage = Math.max(0, Math.round(numberOf(pdf.PDFPage)));
    if (!url) return placeholder(object, 'pdf');
    if (!info?.bytes) notes.add('approximated', 'objects', 'PDFs from the web', 'PDFs that weren\'t in TTS\'s cache (Mods\\PDF) are read from the web, which works only where their host lets other sites read them; import the PDF itself (Add component → PDF books) to keep it offline.', label(object));
    const pages = info?.pages ?? shownPage + 1;
    let asset: Component | undefined;
    if (info?.bytes && components.length < MAX_COMPONENTS - 1) {
      try { asset = pdfAssets.get(url) ?? pdfAsset(named(object), info.bytes, info); }
      catch { notes.add('unsupported', 'limits', 'Large PDFs', 'PDFs over 5 MiB (the limit for an imported file) are read from the web instead of imported.', label(object)); }
    }
    const target = component(`pdf|${url}`, () => {
      if (asset && !pdfAssets.has(url)) { pdfAssets.set(url, asset); components.push(asset); }
      return pdfBookComponent(named(object) === textOf(object.Name) ? 'PDF' : named(object), asset ? { asset } : { url }, { pages, width: info?.width ?? 612, height: info?.height ?? 792 });
    });
    return target && { target, row: Math.min(shownPage, Math.max(0, target.rows.length - 1)) };
  };
  const noteComponent = (object: TtsJson) => {
    const size = { width: LONG_SIDE.note * frame.px, height: LONG_SIDE.note * 0.7 * frame.px };
    const target = component('note', () => base('Notecards', 'token', size, {
      front: [makeNode('shape', { name: 'Paper', x: 0, y: 0, width: size.width, height: size.height, fill: '#fbf3c8', stroke: '#c9bb7a', strokeWidth: 1, shapeKind: 'rectangle', radius: 4 }),
        textLayer('Title', '{{name}}', { x: 8, y: 6, width: size.width - 16, height: size.height * 0.2 }, { fontWeight: 700 }),
        textLayer('Text', '{{description}}', { x: 8, y: size.height * 0.26, width: size.width - 16, height: size.height * 0.68 }, { align: 'start', verticalAlign: 'start', fontSize: Math.max(8, Math.round(size.height * 0.09)) })],
    }));
    return target && { target, row: row(target, { name: textOf(object.Nickname), description: textOf(object.Description) }) };
  };
  // 3D text: one component, a variant per text with its colour; its pieces are scaled to the text's font size.
  const texts: TtsJson[] = [];
  const findTexts = (object: TtsJson) => { if (textOf(object.Name) === '3DText') texts.push(object); objectsOf(object.ContainedObjects).forEach(findTexts); };
  top.forEach(findTexts);
  const wordsOf = (object: TtsJson) => (textOf(objectOf(object.Text).Text) || named(object)).replace(/\r\n?/g, '\n');
  const inkOf = (object: TtsJson) => colorOf({ ColorDiffuse: objectOf(objectOf(object.Text).colorstate) }, '#ffffff');
  const textInks = [...new Set(texts.map(inkOf))];
  const textComponent = (object: TtsJson) => {
    // The box fits the longest line and the most lines of any 3D text, at the default font size.
    const em = TEXT_EM * frame.px, lines = texts.map(item => wordsOf(item).split('\n'));
    const longest = Math.max(1, ...lines.flat().map(line => line.length)), most = Math.max(1, ...lines.map(list => list.length));
    const size = { width: clamp(longest * em * 0.62 + em * 0.6, 20, MAX_SIZE), height: clamp(most * em * 1.25 + em * 0.3, 20, MAX_SIZE) };
    const box = { x: 0, y: 0, width: size.width, height: size.height };
    const target = component('text', () => base('3D text', 'artwork', size, {
      front: textInks.map(ink => textLayer(textInks.length > 1 ? `Text ${ink}` : 'Text', '{{text}}', box, {
        color: ink, fontSize: Math.round(em), lineHeight: 1.2, ...(textInks.length > 1 ? { bindings: { visible: visibleWhen('color', ink) } } : {}) })),
    }));
    if (!target) return undefined;
    return { target, row: row(target, { text: wordsOf(object), color: inkOf(object) }), scale: clamp(numberOf(objectOf(object.Text).fontSize, 64), 1, 1000) / 64 };
  };

  /** The TTS type and object name of each component, for the scripts (obj.type, obj.name). */
  const ttsTypes = new Map<Component, { type: string; name: string }>();
  const TYPE_NAMES: Partial<Record<TtsKind, string>> = { card: 'Card', tile: 'Tile', token: 'Token', board: 'Board', dice: 'Dice', figurine: 'Figurine', note: 'Notecard', text: '3D Text' };
  /** The component and row an object's pieces use (decks and bags have none: their contents do). */
  const visual = (object: TtsJson, kind = ttsKind(textOf(object.Name))): { target: Component; row: number; scale?: number; upright?: boolean } | undefined => {
    const look = kind === 'card' ? cardPiece({ object, deck: object })
      : kind === 'tile' || kind === 'token' || kind === 'board' || kind === 'figurine' ? imageComponent(object, kind)
      : kind === 'dice' ? diceComponent(object)
      : kind === 'note' ? noteComponent(object)
      : kind === 'text' ? textComponent(object)
      : kind === 'pdf' ? pdfBook(object)
      : kind === 'model' ? modelPiece(object)
      : kind === 'tool' || kind === 'piece' ? placeholder(object, kind) : undefined;
    if (look && !ttsTypes.has(look.target)) ttsTypes.set(look.target, { type: TYPE_NAMES[kind] ?? 'Generic', name: textOf(object.Name) || 'Custom_Model' });
    // Built-in pieces and plain dice take the object's colour; the others show their art as it is.
    if (look && (['card', 'tile', 'token', 'board', 'figurine', 'note', 'pdf'].includes(kind) || textOf(object.Name) === 'Custom_Dice')) noteTint(object);
    return look;
  };

  // ---- Seats from the hand zones ----
  const players: Player[] = [];
  const hands: { player: Player; object: TtsJson }[] = [];
  const handObjects = top.filter(object => ttsKind(textOf(object.Name)) === 'hand');
  const turns = objectOf(save.Turns);
  const order = (Array.isArray(turns.TurnOrder) ? turns.TurnOrder.map(textOf) : []).filter(color => handObjects.some(hand => textOf(hand.FogColor) === color));
  const seatOrder = (color: string) => { const index = order.indexOf(color); return index >= 0 ? index : order.length + Object.keys(TTS_COLORS).indexOf(color) + (color in TTS_COLORS ? 0 : 100); };
  for (const object of [...handObjects].sort((a, b) => seatOrder(textOf(a.FogColor)) - seatOrder(textOf(b.FogColor)))) {
    const color = textOf(object.FogColor).trim() || 'White';
    if (players.some(player => player.name === color)) { notes.add('approximated', 'table', 'Extra hand zones', 'Only the first hand zone of each colour is a seat; its other hands were left out.', color); continue; }
    const at = place(object);
    const player: Player = { id: `tts-seat-${color.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`.slice(0, 100), owner: 'local', name: color.slice(0, 50), color: TTS_COLORS[color] ?? colorOf(object, '#b7cc91'),
      x: at.x, y: at.y, rotation: angle(numberOf(transform(object).rotY)) };
    players.push(player); hands.push({ player, object });
  }
  if (!players.length) players.push({ id: uid('player'), owner: 'local', name: options.profile?.name || 'Player 1', color: options.profile?.color || '#b7cc91', x: 980, y: 1000, rotation: 0 });
  /** The seat whose hand zone an object lies in, with where along the hand (left to right, for the seat) it lies. */
  const heldBy = (object: TtsJson): { player: Player; along: number } | undefined => {
    const t = transform(object);
    for (const { player, object: hand } of hands) {
      const h = transform(hand), r = -numberOf(h.rotY) * Math.PI / 180;
      const dx = numberOf(t.posX) - numberOf(h.posX), dz = numberOf(t.posZ) - numberOf(h.posZ);
      const along = dx * Math.cos(r) - dz * Math.sin(r), across = dx * Math.sin(r) + dz * Math.cos(r);
      if (Math.abs(along) <= Math.abs(numberOf(h.scaleX, 1)) / 2 && Math.abs(across) <= Math.abs(numberOf(h.scaleZ, 1)) / 2 + 1) return { player, along };
    }
    return undefined;
  };

  // ---- Pieces ----
  const instances: (Instance & { height: number })[] = [];
  const stacks: PersistentStack[] = [];
  const groups: PieceGroup[] = [];
  const ids = new Set<string>();
  const freshId = (guid: string) => {
    const stem = `tts-${guid.replace(/[^A-Za-z0-9_-]/g, '') || 'object'}`.slice(0, 90);
    let id = stem;
    for (let n = 2; ids.has(id); n++) id = `${stem}-${n}`;
    ids.add(id);
    return id;
  };
  let dropped = 0;
  const addPiece = (look: { target: Component; row: number; scale?: number; upright?: boolean }, object: TtsJson, at: Place, extra: Partial<Instance> = {}): Instance | undefined => {
    if (instances.length >= MAX_PIECES) { dropped++; return undefined; }
    const piece = { id: freshId(textOf(object.GUID)), componentId: look.target.id, row: look.row, x: at.x, y: at.y, rotation: at.rotation,
      scale: clamp(round(at.scale * (look.scale ?? 1) * (scales.get(look.target) ?? 1), 0.0001), MIN_PIECE_SCALE, 5), flipped: at.faceDown && look.target.flippable && !look.upright, holder: null, stack: null, order: 0, locked: at.locked, height: at.height, ...extra };
    instances.push(piece);
    return piece;
  };
  const scriptObjects: TtsScriptSource[] = [];
  const zones: TtsZone[] = [];
  const tags: Record<string, string[]> = {};
  /** Notes what an object has that won't come along, and keeps its script (and tags) for the object's Stoliki id. */
  const collect = (object: TtsJson, id: string) => {
    const guid = textOf(object.GUID);
    const objectTags = Array.isArray(object.Tags) ? object.Tags.map(textOf).filter(Boolean) : [];
    if (guid && objectTags.length) tags[guid] = objectTags.slice(0, 50);
    if (textOf(object.LuaScript).trim() || textOf(object.XmlUI).trim()) scriptObjects.push({ id, guid, name: named(object), kind: textOf(object.Name), lua: textOf(object.LuaScript), state: textOf(object.LuaScriptState), xml: textOf(object.XmlUI) });
    const states = Object.keys(objectOf(object.States)).length;
    if (states) notes.add('approximated', 'objects', 'Object states', 'Objects with several states keep only the state they were saved in.', label(object), states);
    if (objectsOf(object.ChildObjects).length && (!pieceOf.has(object) || pieceOf.get(object)!.holder)) notes.add('unsupported', 'objects', 'Attached objects', 'Objects attached to decks, stacks, bags or pieces in hands were left out.', label(object), objectsOf(object.ChildObjects).length);
    if (objectsOf(object.AttachedDecals).length) notes.add('unsupported', 'objects', 'Decals', 'Decals on objects were left out.', label(object));
  };
  /** The piece each top-level object became, for the snap points objects carry. */
  const pieceOf = new Map<TtsJson, Instance>();

  const cardsOf = (deck: TtsJson): Card[] => {
    const contained = objectsOf(deck.ContainedObjects);
    if (contained.length) return contained.map(object => ({ object, deck }));
    return (Array.isArray(deck.DeckIDs) ? deck.DeckIDs : []).map(id => ({ object: { Name: 'Card', CardID: id, GUID: '' }, deck }));
  };
  const groupFor = (object: TtsJson, kind: string) => {
    const name = textOf(object.Nickname).trim();
    if (!name) return undefined;
    const group: PieceGroup = { id: `tts-group-${groups.length + 1}`, name: `${kind}: ${name}`.slice(0, 100), parent: null };
    groups.push(group);
    return group.id;
  };

  /** Where a bag's object goes: the bag's place, with the object's own turn, size and side as TTS saved them. */
  const within = (item: TtsJson, at: Place): Place => isObject(item.Transform) ? { ...place(item), x: at.x, y: at.y, height: at.height, locked: at.locked } : at;
  /**
   * Adds an object (and what it holds) to the table, a stack or a hand. In a stack, `faceDown` turns every piece one way
   * (a deck's cards); without it each keeps its own side.
   */
  const addObject = (object: TtsJson, at: Place, stack?: { id: string; group?: string; faceDown?: boolean }) => {
    const kind = ttsKind(textOf(object.Name));
    if (kind === 'deck') {
      const cards = cardsOf(object);
      // A deck in a bag joins the bag; its own scripts keep its GUID.
      const id = stack?.id ?? freshId(textOf(object.GUID));
      collect(object, stack ? freshId(textOf(object.GUID)) : id);
      // A deck in a bag takes the bag's group (or none): every piece in a stack shares its group.
      const group = stack ? stack.group : groupFor(object, 'Deck');
      // TTS lists a deck from the top card down; Stoliki stacks from the bottom up.
      for (const card of [...cards].reverse()) {
        const look = cardPiece(card);
        const piece = look && addPiece(look, card.object, { ...at, faceDown: stack?.faceDown ?? at.faceDown }, { stack: id, ...(group ? { group } : {}) });
        if (card.object.GUID) collect(card.object, piece?.id ?? freshId(textOf(card.object.GUID)));
      }
      return;
    }
    if (kind === 'bag') {
      const inside = objectsOf(object.ContainedObjects);
      if (stack) {
        notes.add('approximated', 'objects', 'Bags in bags', 'A bag inside a bag is emptied into the outer bag.', label(object));
        collect(object, freshId(textOf(object.GUID)));
        inside.forEach(item => addObject(item, within(item, at), stack));
        return;
      }
      const id = freshId(textOf(object.GUID));
      collect(object, id);
      // An infinite bag hands out copies of the one object it holds.
      const infinite = /Infinite/.test(textOf(object.Name));
      const template = infinite && inside[0] ? visual(inside[0]) : undefined;
      if (/Custom_(?:Model|AssetBundle|Assetbundle)/.test(textOf(object.Name))) notes.add('approximated', 'objects', 'Bag models', 'Bags with a 3D model show a drawn pouch instead.', label(object));
      noteTint(object);
      const name = named(object) === textOf(object.Name) ? infinite ? 'Infinite bag' : 'Bag' : named(object);
      const bag = component(`bag|${name}|${template ? `${template.target.id}/${template.row}` : ''}`, () => bagComponent(name, LONG_SIDE.bag * frame.px, template && { componentId: template.target.id, row: template.row }));
      if (!bag) return;
      stacks.push({ id, tag: '', x: at.x, y: at.y, rotation: at.rotation, scale: clamp(round(at.scale, 0.001), 0.1, 5), bag: bag.id });
      const group = groupFor(object, 'Bag');
      for (const item of template ? inside.slice(0, 1) : inside) addObject(item, within(item, at), { id, group });
      return;
    }
    if (kind === 'hand') { collect(object, freshId(textOf(object.GUID))); return; }
    if (kind === 'zone') {
      const id = freshId(textOf(object.GUID));
      collect(object, id);
      const t = transform(object);
      zones.push({ id, guid: textOf(object.GUID), name: named(object), kind: textOf(object.Name), x: at.x, y: at.y, rotation: at.rotation,
        width: round(Math.abs(numberOf(t.scaleX, 1)) * frame.px), height: round(Math.abs(numberOf(t.scaleZ, 1)) * frame.px) });
      const zoneKind = textOf(object.Name), scripting = zoneKind === 'ScriptingTrigger';
      notes.add(scripting ? 'approximated' : 'unsupported', 'table', scripting ? 'Scripting zones' : 'Zones',
        scripting ? 'Scripting zones aren\'t drawn on the table; scripts can still read the objects inside them (getObjects) and their enter and leave events.' : 'Fog of war, hidden, randomize and layout zones have no counterpart and were left out (scripts can still read what lies inside them).', `${label(object)}: ${zoneKind}`);
      return;
    }
    const look = visual(object, kind);
    if (!look) { collect(object, freshId(textOf(object.GUID))); return; }
    if (stack) {
      // Stacks and bags hold stackable pieces only: what TTS keeps in a deck or bag (tiles, tokens, boards…) stacks here.
      if (!look.target.stackable) Object.assign(look.target, { stackable: true });
      const piece = addPiece(look, object, { ...at, faceDown: stack.faceDown ?? at.faceDown }, { stack: stack.id, ...(stack.group ? { group: stack.group } : {}) });
      collect(object, piece?.id ?? freshId(textOf(object.GUID)));
      return;
    }
    const count = stackCount(object);
    if (count > 1) {
      const id = freshId(textOf(object.GUID));
      collect(object, id);
      Object.assign(look.target, { stackable: true });
      for (let n = 0; n < count; n++) addPiece(look, { GUID: textOf(object.GUID) }, at, { stack: id });
      return;
    }
    const held = look.target.kind !== 'board' ? heldBy(object) : undefined;
    if (held) Object.assign(look.target, { hand: true });
    const piece = held ? addPiece(look, object, at, { holder: held.player.id, order: held.along, locked: false }) : addPiece(look, object, at);
    if (piece) pieceOf.set(object, piece);
    collect(object, piece?.id ?? freshId(textOf(object.GUID)));
    if (piece && !held) attach(object, piece);
  };
  /** Where an attached object is on the table: TTS keeps it in its parent's space (turned and scaled with it). */
  const worldOf = (parent: TtsJson, child: TtsJson): TtsJson => {
    const pt = transform(parent), ct = transform(child), turn = numberOf(pt.rotY) * Math.PI / 180;
    const sx = numberOf(pt.scaleX, 1), sy = numberOf(pt.scaleY, 1), sz = numberOf(pt.scaleZ, 1);
    const lx = numberOf(ct.posX) * sx, lz = numberOf(ct.posZ) * sz;
    // A turn about y takes +x towards -z (Unity is left-handed).
    return { ...child, Transform: { ...ct,
      posX: numberOf(pt.posX) + lx * Math.cos(turn) + lz * Math.sin(turn), posY: numberOf(pt.posY) + numberOf(ct.posY) * sy, posZ: numberOf(pt.posZ) - lx * Math.sin(turn) + lz * Math.cos(turn),
      rotX: numberOf(pt.rotX) + numberOf(ct.rotX), rotY: numberOf(pt.rotY) + numberOf(ct.rotY), rotZ: numberOf(pt.rotZ) + numberOf(ct.rotZ),
      scaleX: sx * numberOf(ct.scaleX, 1), scaleY: sy * numberOf(ct.scaleY, 1), scaleZ: sz * numberOf(ct.scaleZ, 1) } };
  };
  /**
   * Objects attached to a piece (TTS ChildObjects, their own attachments included) are placed where they are on the
   * table and combined with it into one object (see src/combinedGroups.ts): they move, turn, flip and go into hands
   * and stacks with it, as attachments do in TTS.
   */
  const attach = (object: TtsJson, piece: Instance) => {
    const children: Instance[] = [];
    const visit = (parent: TtsJson, child: TtsJson) => {
      const world = worldOf(parent, child), from = instances.length;
      addObject({ ...world, ChildObjects: [] }, place(world));
      children.push(...instances.slice(from).filter(item => !item.holder));
      for (const grandchild of objectsOf(child.ChildObjects)) visit(world, grandchild);
    };
    for (const child of objectsOf(object.ChildObjects)) visit(object, child);
    if (!children.length) return;
    combine([piece, ...children], piece, `Attached: ${named(object)}`);
    notes.add('approximated', 'objects', 'Attached objects', 'Objects attached to other objects are combined groups: they move, turn, flip and go into hands and stacks with the object they are attached to.', label(object), children.length);
  };
  /** Groups pieces into one combined group around `reference`. */
  const combine = (members: Instance[], reference: Instance, name: string) => {
    const group: PieceGroup = { id: `tts-combined-${groups.length + 1}`, name: name.slice(0, 100), parent: null,
      combined: { reference: reference.id, parts: members.filter(item => item !== reference).map(item => partOf(reference, item)) } };
    groups.push(group);
    for (const item of members) item.group = group.id;
  };

  // A custom table is a board under everything else, locked in place and in the order.
  const tableUrl = ttsUrl(textOf(save.TableURL));
  if (tableUrl) {
    // The table's shape, as many pixels across as its picture's longer side, or more where its piece would otherwise be
    // over 5 times its size, as large as pieces go.
    const top = /square/i.test(textOf(save.Table)) ? TABLE.square : TABLE.rectangle;
    const desired = { width: top.width * frame.px, height: top.height * frame.px };
    const natural = measured(tableUrl), across = natural && Math.max(natural.width, natural.height, Math.ceil(desired.width / 5));
    const { size, scale } = sizeFor(across ? { width: across, height: across * top.height / top.width } : undefined, desired, { Nickname: 'Custom table' });
    const target = component(`table|${tableUrl}`, () => {
      const made = base('Table', 'board', size, { front: [imageLayer('Table', tableUrl, size)] });
      scales.set(made, scale);
      return made;
    });
    if (target) addPiece({ target, row: 0 }, { GUID: 'table' }, { x: toX(0), y: toY(0), rotation: 0, scale: 1, faceDown: false, locked: true, height: -1e9 }, { orderLocked: true });
  }
  for (const object of top) addObject(object, place(object));
  // Objects joined to each other (fixed, hinge or spring joints) are combined groups too, around the object most of
  // them are joined to; loose pieces only, outside other groups.
  {
    const byGuid = new Map(top.flatMap(object => textOf(object.GUID) && pieceOf.has(object) ? [[textOf(object.GUID), object] as const] : []));
    const links = top.flatMap(object => Object.entries(object).flatMap(([key, value]) => {
      const to = key.startsWith('Joint') && isObject(value) ? byGuid.get(textOf(objectOf(value).ConnectedBodyGUID)) : undefined;
      return to && to !== object && pieceOf.has(object) ? [{ from: object, to, kind: key }] : [];
    }));
    const root = new Map<TtsJson, TtsJson>();
    const find = (object: TtsJson): TtsJson => { let at = object; while (root.has(at)) at = root.get(at)!; return at; };
    for (const { from, to } of links) { const a = find(from), b = find(to); if (a !== b) root.set(a, b); }
    const sets = new Map<TtsJson, TtsJson[]>();
    for (const object of new Set(links.flatMap(link => [link.from, link.to]))) sets.set(find(object), [...sets.get(find(object)) ?? [], object]);
    for (const objects of sets.values()) {
      const pieces = objects.map(object => pieceOf.get(object)!).filter(piece => !piece.group && !piece.stack && !piece.holder);
      if (pieces.length < 2) continue;
      const joinedTo = (object: TtsJson) => links.filter(link => link.to === object).length;
      const main = [...objects].sort((a, b) => joinedTo(b) - joinedTo(a))[0];
      const reference = pieces.includes(pieceOf.get(main)!) ? pieceOf.get(main)! : pieces[0];
      combine(pieces, reference, `Joined: ${named(main)}`);
      const kinds = [...new Set(links.filter(link => objects.includes(link.from)).map(link => link.kind))];
      notes.add(kinds.every(kind => kind === 'JointFixed') ? 'approximated' : 'unsupported', 'objects', 'Joints', 'Objects joined together are combined groups that move as one; hinges and springs are held rigid.', label(main), pieces.length);
    }
  }

  if (dropped) notes.add('unsupported', 'limits', 'Too many pieces', `A project holds at most ${MAX_PIECES} pieces; the rest were left out.`, undefined, dropped);

  // Decks and bags hold their pieces in order; hands by where they lay; the rest of the table bottom up, boards first.
  const tableOrder = new Map<string, number>();
  instances.forEach((piece, index) => { if (piece.stack && !tableOrder.has(piece.stack)) tableOrder.set(piece.stack, index); });
  const stackCounters = new Map<string, number>();
  for (const piece of instances) if (piece.stack) { const n = stackCounters.get(piece.stack) ?? 0; piece.order = n; stackCounters.set(piece.stack, n + 1); }
  for (const player of players) instances.filter(piece => piece.holder === player.id).sort((a, b) => a.order - b.order).forEach((piece, index) => { piece.order = index; });
  const boards = new Set(components.filter(item => item.kind === 'board').map(item => item.id));
  const sorted = instances.map((piece, index) => ({ piece, index })).sort((a, b) =>
    Number(!boards.has(a.piece.componentId)) - Number(!boards.has(b.piece.componentId)) || a.piece.height - b.piece.height || a.index - b.index);
  const placed: Instance[] = sorted.map(({ piece: { height: _, ...piece } }) => piece);
  for (const record of stacks) record.componentId = placed.find(piece => piece.stack === record.id)?.componentId;

  // ---- Data rows as CSV ----
  // Cards list in sheet order (sheet, then cell), whatever order the decks held them in.
  for (const item of components) {
    if (item.kind !== 'card' || !item.rows.some(values => values.cell !== undefined)) continue;
    const order = item.rows.map((values, index) => ({ values, index }))
      .sort((a, b) => (a.values.face ?? '').localeCompare(b.values.face ?? '') || Number(a.values.cell) - Number(b.values.cell) || a.index - b.index);
    const moved = new Map(order.map(({ index }, position) => [index, position]));
    item.rows = order.map(({ values }) => values);
    for (const piece of placed) if (piece.componentId === item.id) piece.row = moved.get(piece.row) ?? piece.row;
  }
  for (const item of components) {
    if (!item.rows.length) continue;
    const fields = [...new Set(item.rows.flatMap(values => Object.keys(values)))];
    item.rows = item.rows.map(values => Object.fromEntries(fields.map(field => [field, values[field] ?? ''])));
    item.csv = Papa.unparse({ fields, data: item.rows.map(values => fields.map(field => values[field])) }, { newline: '\n' });
    if (item.csv.length > MAX_CSV) throw new Error(`${item.name} has more card data than a component can hold.`);
  }
  // Card components take the name of the first deck they were in.
  const names = new Map<string, number>();
  for (const item of components) if (item.kind === 'card' && item.name === 'Cards') {
    const deck = deckNames.get(item);
    const name = deck || 'Cards';
    const n = (names.get(name) ?? 0) + 1; names.set(name, n);
    item.name = (n > 1 ? `${name} ${n}` : name).slice(0, 100);
  }

  // ---- Grids: the TTS grid and snap points ----
  const grids: Grid[] = [];
  const grid = objectOf(save.Grid);
  // Snapping: 0 off, 1 to lines, 2 to cell centres, 3 both. Saves keep it as three flags (Snapping: lines, Offset:
  // centres, BothSnapping), older ones as that number.
  const flagged = [grid.Snapping, grid.Offset, grid.BothSnapping].some(value => typeof value === 'boolean');
  const snapping = flagged ? grid.BothSnapping === true ? 3 : grid.Offset === true ? 2 : grid.Snapping === true ? 1 : 0 : clamp(Math.round(numberOf(grid.Snapping)), 0, 3);
  const lines = grid.Lines === true;
  // The lines' colour and opacity (TTS draws them black at 75% by default).
  const lineColor = isObject(grid.Color) && 'r' in grid.Color
    ? `${colorOf({ ColorDiffuse: grid.Color })}${Math.round(clamp(numberOf(grid.Opacity, 0.75), 0, 1) * 255).toString(16).padStart(2, '0')}` : undefined;
  if (lines || snapping > 0) {
    const type = Math.round(numberOf(grid.Type));
    const sizeX = clamp(round(numberOf(grid.xSize, 2) * frame.px), 5, 2000), sizeY = clamp(round(numberOf(grid.ySize, numberOf(grid.xSize, 2)) * frame.px), 5, 2000);
    const offset = objectOf(grid.PosOffset), centred = snapping === 2;
    const ox = toX(numberOf(offset.x)) + (centred ? sizeX / 2 : 0), oy = toY(numberOf(offset.z)) + (centred ? sizeY / 2 : 0);
    const mod = (value: number, size: number) => round(((value % size) + size) % size);
    grids.push(type === 0
      ? { id: 'tts-grid', name: 'TTS grid', shape: 'square', visible: lines, snap: snapping > 0, size: sizeX, ...(sizeY !== sizeX ? { sizeY } : {}), offsetX: mod(ox, sizeX), offsetY: mod(oy, sizeY), ...(lineColor ? { color: lineColor } : {}) }
      : { id: 'tts-grid', name: 'TTS grid', shape: 'hex', visible: lines, snap: snapping > 0, size: sizeX, offsetX: round(ox), offsetY: round(oy), orientation: type === 1 ? 'pointy' : 'flat', ...(lineColor ? { color: lineColor } : {}) });
    if (lines && grid.ThickLines === true) notes.add('approximated', 'table', 'Thick grid lines', 'Thick grid lines are drawn at the usual width.', undefined);
    if (snapping === 3 || snapping === 1) notes.add('approximated', 'table', 'Grid snapping', 'Pieces snap to the grid\'s points (line crossings or cell centres), not along its lines.', undefined);
  }
  const snapPoints = objectsOf(save.SnapPoints);
  if (snapPoints.length) {
    const points = snapPoints.slice(0, 2000).map((point, index) => {
      const p = objectOf(point.Position), r = isObject(point.Rotation) ? objectOf(point.Rotation) : undefined;
      return { id: `p${index + 1}`, x: toX(numberOf(p.x)), y: toY(numberOf(p.z)), ...(r ? { rotation: angle(numberOf(r.y) - TTS_FACING) } : {}) };
    });
    grids.push({ id: 'tts-snap-points', name: 'TTS snap points', shape: 'points', visible: true, snap: true, size: 25, offsetX: 0, offsetY: 0, points, radius: round(frame.px * 0.75) });
    if (snapPoints.length > 2000) notes.add('unsupported', 'limits', 'Snap points', 'A points grid holds at most 2000 points; the others were left out.', undefined, snapPoints.length - 2000);
    if (snapPoints.some(point => Array.isArray(point.Tags) && point.Tags.length)) notes.add('approximated', 'table', 'Snap point tags', 'Snap points take every piece, whatever its tags.', undefined);
  }
  // Snap points on objects (boards, mostly) become the grids their components carry.
  for (const object of top) {
    const attached = objectsOf(object.AttachedSnapPoints);
    const piece = pieceOf.get(object);
    const look = piece && components.find(item => item.id === piece.componentId);
    if (!attached.length || !piece || !look || look.grids?.length) continue;
    notes.add('approximated', 'table', 'Snap points on objects', 'Snap points on objects (boards, mostly) are points grids their components carry. On custom boards they line up with the picture; on other objects their places are worked out from TTS\'s object sizes, which the import can only estimate, so check them in the designer.', label(object));
    // A custom board's points lie in its own space, where its picture spans ±BOARD/2 both ways (WidthScale stretches it
    // across afterwards, and some tables enlarge it). Other objects' grow with the object's scale: the component is the object at scale 1. Either
    // way the component is turned to face the bottom seat, so local x runs right to left and z top to bottom.
    const board = textOf(object.Name) === 'Custom_Board';
    const points = attached.slice(0, 2000).map((point, index) => {
      const p = objectOf(point.Position);
      const kx = board ? look.width / BOARD : frame.px / (scales.get(look) ?? 1), kz = board ? look.height / BOARD : kx;
      return { id: `p${index + 1}`, x: round(look.width / 2 - numberOf(p.x) * kx), y: round(look.height / 2 + numberOf(p.z) * kz) };
    });
    // Hidden, as in TTS, where a board's snap points don't show over its picture: pieces still snap to them, and the
    // designer (or the grid's eye in its Layers panel) shows them.
    const carried: ComponentGrid = { id: 'tts-snap-points', name: 'TTS snap points', shape: 'points', visible: false, snap: true, size: 25, offsetX: 0, offsetY: 0, points,

      radius: round(frame.px * 0.75 / piece.scale), bounds: { x: 0, y: 0, width: look.width, height: look.height } };
    look.grids = [carried];
  }

  // ---- Table settings ----
  const turnColor = textOf(turns.TurnColor);
  const turnIndex = Math.max(0, players.findIndex(player => player.name === turnColor));
  const settings: Project['settings'] = { grid: grids.some(item => item.visible), snap: grids.some(item => item.snap), gridSize: 25, hands: objectOf(save.Hands).Enable !== false, turns: turns.Enable === true, turn: turnIndex };
  const present = (value: unknown) => Array.isArray(value) ? value.length > 0 : isObject(value) ? Object.keys(value).length > 0 : !!textOf(value).trim();
  if (present(save.CustomUIAssets)) notes.add('unsupported', 'table', 'UI assets', 'Images and fonts for the XML UI were left out.', undefined);
  if (present(save.VectorLines)) notes.add('unsupported', 'table', 'Drawings', 'Lines drawn on the table were left out.', undefined);
  if (present(save.DecalPallet)) notes.add('unsupported', 'table', 'Decals', 'The decal palette was left out.', undefined);
  if (present(objectOf(save.MusicPlayer).AudioLibrary)) notes.add('unsupported', 'table', 'Music', 'The music player and its playlist were left out.', undefined);
  if (present(save.CameraStates)) notes.add('unsupported', 'table', 'Camera views', 'Saved camera views were left out.', undefined);
  if (present(save.SkyURL)) notes.add('unsupported', 'table', 'Custom sky', 'The custom sky was left out.', undefined);

  // ---- The notebook: a Notes book in the library, a page per note ----
  const pages = [
    ...(textOf(save.Note).trim() ? [{ title: 'Notes', text: textOf(save.Note) }] : []),
    ...objectsOf(Object.values(objectOf(save.TabStates))).filter(tab => textOf(tab.body).trim()).map(tab => ({ title: textOf(tab.title).trim() || 'Notes', text: textOf(tab.body) })),
  ];
  const notebook = pages.length && components.length < MAX_COMPONENTS ? notesBook(pages) : undefined;
  if (notebook) {
    components.push(notebook);
    notes.add('approximated', 'table', 'Notes', 'The save\'s notes and notebook pages are a Notes book in the library, a page per note: drag it onto the table to read it (Q and E turn its pages).', pages.map(page => page.title).join(', ').slice(0, 200));
  }

  if (unreadModels.length) {
    const hosts = [...new Set(unreadModels.map(item => item.host).filter(Boolean))];
    const named = hosts.length > 3 ? `${hosts.slice(0, 3).join(', ')} and ${hosts.length - 3} more` : hosts.length === 2 ? hosts.join(' and ') : hosts.join(', ');
    const where = !hosts.length ? 'they can\'t be downloaded from where they are'
      : hosts.length === 1 ? `their host, ${named}, doesn't let other sites download them` : `their hosts (${named}) don't let other sites download them`;
    const detail = `These 3D models' meshes weren't in Tabletop Simulator's cache, and ${where}. Open the mod in Tabletop Simulator once, so it saves them in Mods\\Models and Mods\\Assetbundles, then import it again from your Tabletop Simulator folder.`;
    for (const item of unreadModels) notes.add('unsupported', 'objects', 'Open the mod in Tabletop Simulator first', detail, item.label);
  }

  // ---- Scripts ----
  const converted = convertTtsScripts({
    global: { id: 'Global', guid: '', name: 'Global', kind: 'Global', lua: textOf(save.LuaScript), state: textOf(save.LuaScriptState), xml: textOf(save.XmlUI) },
    objects: scriptObjects, zones, tags, frame, facing: TTS_FACING,
    seats: Object.fromEntries(hands.map(({ player }) => [player.name, player.id])),
    components: Object.fromEntries(components.map(item => [item.id, { width: item.width, height: item.height, ...ttsTypes.get(item) ?? { type: 'Generic', name: 'Custom_Model' } }])),
    pieces: placed.filter(piece => !piece.holder).map(piece => ({ id: piece.id, x: piece.x, y: piece.y })),
    notebook: pages.map(page => `${page.title}\n${page.text}`),
  });
  notes.notes.push(...converted.notes);
  if (converted.quietUpdates) settings.updateInterval = 3600;

  const description = (options.description ?? [`Imported from Tabletop Simulator: ${summary.name}.`, textOf(save.Note).trim()].filter(Boolean).join('\n\n')).slice(0, 1000);
  const project: Project = {
    id: uid('project'), name: (options.name?.trim() || summary.name).slice(0, 100), description,
    components, instances: placed, players,
    ...(groups.length ? { groups: groups.filter(group => placed.some(piece => piece.group === group.id)) } : {}),
    ...(stacks.length ? { stacks } : {}),
    ...(converted.scripts.length ? { scripts: converted.scripts } : {}),
    ...(converted.memory ? { memory: converted.memory } : {}),
    grids,
    settings,
  };
  // The save's cover (its thumbnail) stands for the project on Home; without one, a board or the cards.
  const cover = options.cover && components.length + 2 <= MAX_COMPONENTS ? coverComponents(options.cover) : undefined;
  if (cover) components.push(...cover);
  const icon = cover?.[1] ?? components.find(item => item.kind === 'board') ?? components.find(item => item.kind === 'card');
  if (icon) project.icon = icon.id;
  validateProject(project);
  const levels = { unsupported: 0, approximated: 1 };
  const areas = { objects: 0, table: 1, scripts: 2, limits: 3 };
  return {
    project, views,
    report: {
      source: summary.name, importedAt: now,
      imported: { components: components.length, pieces: placed.length, seats: players.length, scripts: project.scripts?.length ?? 0 },
      notes: [...notes.notes].sort((a, b) => levels[a.level] - levels[b.level] || areas[a.area] - areas[b.area]),
    },
  };
}

/** A bag: a drawn pouch with its name (TTS draws bags as 3D models), handing out `infinite`'s piece if it's infinite. */
function bagComponent(name: string, size: number, infinite?: { componentId: string; row: number }): Component {
  const w = Math.round(size), h = Math.round(size * 1.13), k = w / 150;
  const at = (x: number, y: number, width: number, height: number) => ({ x: x * k, y: y * k, width: width * k, height: height * k });
  return {
    id: uid('component'), name: name.slice(0, 100), kind: 'bag', width: clamp(w, 20, MAX_SIZE), height: clamp(h, 20, MAX_SIZE), color: 'transparent', csv: '', rows: [], back: [],
    flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '', ...(infinite ? { bag: { infinite } } : {}),
    front: [
      makeNode('shape', { name: 'Pouch', shapeKind: 'ellipse', ...at(8, 48, 134, 118), fill: '#9b7650', stroke: '#5b4129', strokeWidth: 2 }),
      makeNode('shape', { name: 'Neck', ...at(47, 30, 56, 34), fill: '#8a6743', stroke: '#5b4129', strokeWidth: 2, radius: 10 * k }),
      makeNode('shape', { name: 'Frill', shapeKind: 'ellipse', ...at(34, 8, 82, 32), fill: '#a9845c', stroke: '#5b4129', strokeWidth: 2 }),
      makeNode('shape', { name: 'Tie', ...at(40, 52, 70, 9), fill: '#e3c27d', radius: 4 * k }),
      makeNode('text', { name: 'Name', ...at(22, 88, 106, 50), text: name.slice(0, 200), fill: 'transparent', color: '#fbf3df', fontSize: Math.max(8, Math.round(16 * k)),
        fontWeight: 600, align: 'center', autoFontSize: true, minFontSize: 6 }),
    ],
  };
}

/** About how much text fits a page of the Notes book. */
const NOTE_PAGE = 1400;
/** TTS formatting codes in notes ([b], [i], [FF0000], [-]…), which the book shows as plain text. */
const NOTE_CODES = /\[(?:\/?(?:b|i|u|s|sup|sub)|-|[0-9a-fA-F]{6})\]/g;
/**
 * The notebook as a book in the library (not on the table), a page per note; long notes run over several pages, split
 * between paragraphs (or words).
 */
function notesBook(notes: { title: string; text: string }[]): Component {
  const pages: { title: string; text: string }[] = [];
  for (const note of notes) {
    const parts: string[] = [];
    let current = '';
    for (const paragraph of note.text.replace(/\r\n?/g, '\n').replace(NOTE_CODES, '').trim().split('\n')) {
      let rest = paragraph;
      while (rest.length > NOTE_PAGE) {
        const cut = rest.lastIndexOf(' ', NOTE_PAGE) > NOTE_PAGE / 2 ? rest.lastIndexOf(' ', NOTE_PAGE) : NOTE_PAGE;
        if (current) { parts.push(current); current = ''; }
        parts.push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trim();
      }
      if (current && current.length + rest.length + 1 > NOTE_PAGE) { parts.push(current); current = ''; }
      current = current ? `${current}\n${rest}` : rest;
    }
    if (current.trim()) parts.push(current);
    parts.forEach((text, index) => pages.push({ title: (parts.length > 1 ? `${note.title} (${index + 1}/${parts.length})` : note.title).slice(0, 200), text }));
  }
  const rows = pages.slice(0, MAX_ROWS).map((page, index) => ({ page: String(index + 1), title: page.title, text: page.text }));
  const width = 420, height = 560;
  return {
    id: uid('component'), name: 'Notes', kind: 'book', width, height, color: '#fbf8ef', rows, back: [],
    csv: Papa.unparse({ fields: ['page', 'title', 'text'], data: rows.map(row => [row.page, row.title, row.text]) }, { newline: '\n' }),
    flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '',
    front: [
      makeNode('shape', { name: 'Page edge', x: 10, y: 10, width: width - 20, height: height - 20, fill: 'transparent', stroke: '#d8d0b4', strokeWidth: 1.5, radius: 6 }),
      makeNode('text', { name: 'Title', x: 30, y: 28, width: width - 60, height: 40, text: '{{title}}', fill: 'transparent', color: '#24413a', fontSize: 22, font: 'Lora', align: 'start', autoFontSize: true, minFontSize: 10 }),
      makeNode('text', { name: 'Text', x: 30, y: 80, width: width - 60, height: height - 130, text: '{{text}}', fill: 'transparent', color: '#4e5b4f', fontSize: 14,
        align: 'start', verticalAlign: 'start', autoFontSize: true, minFontSize: 7 }),
      makeNode('text', { name: 'Page number', x: width / 2 - 30, y: height - 44, width: 60, height: 22, text: '{{page}}', fill: 'transparent', color: '#9a9172', fontSize: 11, align: 'center' }),
    ],
  };
}

/** The cover: its picture as a texture, and an artwork showing it, which stands for the project on Home. */
function coverComponents(cover: NonNullable<TtsImportOptions['cover']>): [Component, Component] {
  const longest = Math.max(cover.width ?? 256, cover.height ?? 256), k = clamp(512 / longest, 0.05, 1);
  const size = { width: clamp(Math.round((cover.width ?? 256) * k), 20, MAX_SIZE), height: clamp(Math.round((cover.height ?? 256) * k), 20, MAX_SIZE) };
  const plain = { csv: '', rows: [], flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '', color: 'transparent', back: [] };
  const extension = cover.mime.split('/')[1].replace('jpeg', 'jpg');
  const texture: Component = { id: uid('component'), name: 'Cover image', kind: 'texture', ...size, ...plain, front: [], asset: { name: `cover.${extension}`, mime: cover.mime, data: cover.data } };
  const artwork: Component = { id: uid('component'), name: 'Cover', kind: 'artwork', ...size, ...plain,
    front: [makeNode('image', { name: 'Cover', x: 0, y: 0, ...size, text: '', fill: 'transparent', textureId: texture.id, imageFit: 'cover' })] };
  return [texture, artwork];
}

/** Text that reads on a fill colour. */
function contrast(color: string): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color);
  if (!match) return '#253d37';
  const [r, g, b] = match.slice(1).map(part => parseInt(part, 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#253d37' : '#fbf8ef';
}
/** "Chess_Knight" → "Knight", "Checker_red" → "Checker". */
function prettyPieceName(name: string): string {
  const parts = name.split('_').filter(Boolean);
  if (/^(?:Chess|go|Chinese)$/i.test(parts[0] ?? '') && parts.length > 1) return parts.slice(1).filter(part => !/^(?:white|black|game|piece|checkers)$/i.test(part)).join(' ') || parts[0];
  return parts.filter(part => !/^(?:white|black|red|blue|green|yellow)$/i.test(part)).join(' ') || name;
}

/** The import report as Markdown, for downloading and for keeping beside the project. */
export function reportMarkdown(report: TtsReport, projectName: string): string {
  const lines = [`# Tabletop Simulator import: ${projectName}`, '',
    `Imported from **${report.source}** on ${new Date(report.importedAt).toISOString().slice(0, 16).replace('T', ' ')} (UTC):`,
    `${report.imported.components} components, ${report.imported.pieces} pieces, ${report.imported.seats} seats and ${report.imported.scripts} scripts.`, ''];
  if (!report.notes.length) lines.push('Everything in the save has a counterpart in Stoliki.');
  for (const level of ['unsupported', 'approximated'] as const) {
    const items = report.notes.filter(note => note.level === level);
    if (!items.length) continue;
    lines.push(level === 'unsupported' ? '## Not supported (left out)' : '## Approximated', '');
    for (const note of items) {
      lines.push(`- **${note.topic}**${note.count > 1 ? ` (${note.count})` : ''}: ${note.detail}`);
      if (note.examples.length) lines.push(`  - ${note.examples.join('; ')}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
