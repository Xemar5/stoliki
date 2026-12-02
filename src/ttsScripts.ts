/**
 * Lua scripts from Tabletop Simulator saves, adapted to Tablecraft's scripting (src/scripting.ts).
 *
 * TTS scripts stay as they were, each in its own environment (`TTS.script(objects, function(_ENV) … end)`), so the
 * global script and every object's script keep their own globals and `self`, as in TTS. The "TTS compatibility" script
 * in front of them implements the parts of the TTS API a 2D table can follow on top of the `game` API: objects by
 * GUID (pieces are named `tts-<GUID>`, decks and bags are stacks with that id, zones keep their bounds), positions in
 * TTS units, Player, Turns, Wait, Vector, Color and JSON. The "TTS events" script after them turns Tablecraft's events
 * into the TTS events the scripts use and makes their functions callable from Tablecraft buttons and Run.
 *
 * Tablecraft runs scripts from scratch every time, so the layer keeps what the TTS scripts' globals hold between runs
 * in memory (`memory.tts.vars`), next to the saved script states (`tts.state`), and runs their onLoad once, the first
 * time anything runs. What can't work (XML UI, object buttons, spawning, physics, timers that wait) is found by a
 * static reading of the code, listed in the import report and noted under each script.
 */
import { checkScriptSyntax, SCRIPT_HANDLERS } from './scripting';
import { MAX_SCRIPT_LENGTH, uid, type Memory, type MemoryTable, type MemoryValue, type Script } from './domain';
import type { TtsNote } from './tts';

export interface TtsScriptSource {
  /** The Tablecraft id of the object it belongs to: a piece, a stack (decks and bags) or a zone; "Global" for the global script. */
  id: string; guid: string; name: string; kind: string; lua: string; state: string; xml: string;
}
export interface TtsZone { id: string; guid: string; name: string; kind: string; x: number; y: number; width: number; height: number; rotation: number }
export interface TtsScriptInput {
  global: TtsScriptSource;
  objects: TtsScriptSource[];
  zones: TtsZone[];
  /** TTS tags by GUID. */
  tags: Record<string, string[]>;
  frame: { px: number; cx: number; cy: number };
  facing: number;
  /** Seat ids by TTS colour. */
  seats: Record<string, string>;
  /** Component sizes and TTS types (type: "Card", "Tile"…; name: the object's TTS name such as "Custom_Tile"), by component id. */
  components: Record<string, { width: number; height: number; type: string; name: string }>;
  /** Table pieces, to know which zones they start in. */
  pieces: { id: string; x: number; y: number }[];
  /** The notebook's pages. */
  notebook: string[];
}
export interface TtsScripts { scripts: Script[]; memory?: Memory; notes: TtsNote[]; quietUpdates: boolean }

type Finding = { level: TtsNote['level']; topic: string; detail: string };
/** TTS API the layer can't follow (or follows only roughly), found by reading the code. */
const FEATURES: (Finding & { pattern: RegExp })[] = [
  { pattern: /\bUI\s*\.\s*[A-Za-z_]\w*/g, level: 'unsupported', topic: 'XML UI calls', detail: 'UI.* calls (the XML user interface) do nothing: panels, buttons and inputs drawn over the screen aren\'t shown.' },
  { pattern: /\.\s*createButton\s*\(/g, level: 'approximated', topic: 'Object buttons', detail: 'Buttons on objects aren\'t drawn: clicking the object runs its button\'s click function instead (its first button\'s, when it has several; the others run by name from Run in the script editor or a Tablecraft button piece).' },
  { pattern: /\.\s*(?:createInput|editInput|removeInput|clearInputs)\s*\(/g, level: 'unsupported', topic: 'Object inputs', detail: 'Text inputs on objects (createInput…) aren\'t shown and never call their functions.' },
  { pattern: /\bspawnObject(?:JSON|Data)?\s*\(/g, level: 'unsupported', topic: 'Spawning objects', detail: 'spawnObject, spawnObjectJSON and spawnObjectData make nothing; clone() and takeObject() work, and game.spawn adds pieces of existing components.' },
  { pattern: /\bPhysics\s*\.\s*\w+|\.\s*(?:addForce|addTorque|setVelocity|setAngularVelocity|getVelocity|getAngularVelocity|jointTo|drop)\s*\(/g, level: 'unsupported', topic: 'Physics', detail: 'Physics casts find nothing and forces, velocities and joints do nothing.' },
  { pattern: /\bWait\s*\.\s*(?:time|frames|condition)\b/g, level: 'approximated', topic: 'Timers', detail: 'Wait.time, Wait.frames and Wait.condition run their function right after the code that started them (Tablecraft scripts have no clock); a repeating timer runs a few times at most, and a condition that isn\'t met yet is dropped.' },
  { pattern: /\bstartLuaCoroutine\s*\(|\bcoroutine\s*\.\s*yield\b/g, level: 'approximated', topic: 'Coroutines', detail: 'Coroutines run to their end at once instead of a frame at a time.' },
  { pattern: /\bonUpdate\b/g, level: 'approximated', topic: 'onUpdate', detail: 'onUpdate runs on the table\'s update interval (Table settings, every second by default) rather than every frame.' },
  { pattern: /\bonFixedUpdate\b/g, level: 'unsupported', topic: 'onFixedUpdate', detail: 'onFixedUpdate never runs.' },
  { pattern: /\bos\s*\.\s*(?:time|clock|date)\b|\bTime\s*\.\s*\w+/g, level: 'approximated', topic: 'Clock', detail: 'os.time, os.clock, os.date and Time read 0: Tablecraft scripts have no clock, so every player\'s device computes the same result.' },
  { pattern: /\.\s*(?:setPositionSmooth|setRotationSmooth)\s*\(/g, level: 'approximated', topic: 'Smooth moves', detail: 'Smooth moves happen at once.' },
  { pattern: /\b(?:Lighting|MusicPlayer|Backgrounds|Tables|Hands|Grid|Info)\s*\.\s*\w+/g, level: 'unsupported', topic: 'Table environment', detail: 'Lighting, music, backgrounds, tables, hand and grid settings and game info can\'t be read or changed from scripts.' },
  { pattern: /\bWebRequest\s*\.\s*\w+/g, level: 'unsupported', topic: 'Web requests', detail: 'WebRequest does nothing: Tablecraft scripts have no network access.' },
  { pattern: /\b(?:addContextMenuItem|clearContextMenu)\s*\(/g, level: 'unsupported', topic: 'Context menus', detail: 'Items added to the right-click menu aren\'t shown.' },
  { pattern: /\b(?:onCollisionEnter|onCollisionExit|onCollisionStay|onChat|onScriptingButtonDown|onScriptingButtonUp|onPlayerChangeTeam|onPlayerConnect|onPlayerDisconnect|onObjectPeek|onPeek|onObjectSearchStart|onObjectSearchEnd|onSearchStart|onSearchEnd|onObjectNumberTyped|onNumberTyped|onExternalMessage|onPlayerAction|onPlayerPing|onBlindfold|onObjectFlick|onFlick|onObjectPageChange|onPageChange|onObjectStateChange|onStateChange|onObjectTriggerEffect|onObjectLoopingEffect|filterObjectEnter\w*|tryObject\w+|tryRandomize)\b/g, level: 'unsupported', topic: 'Events Tablecraft doesn\'t have', detail: 'These events never run: Tablecraft has nothing that matches them (chat, collisions, scripting buttons, peeking, searching…).' },
  { pattern: /\.\s*(?:setVectorLines|getVectorLines|setDecals|addDecal|getDecals)\s*\(|\b(?:setVectorLines|getVectorLines)\s*\(/g, level: 'unsupported', topic: 'Drawings and decals', detail: 'Lines drawn on the table and decals do nothing.' },
  { pattern: /\b(?:setSnapPoints|getSnapPoints)\s*\(/g, level: 'unsupported', topic: 'Snap points from scripts', detail: 'Snap points can\'t be read or changed from scripts (edit the grids instead).' },
  { pattern: /\.\s*(?:setCustomObject|getCustomObject|setState|getStates|getStateId|setColorTint|getColorTint|getComponent|getComponents|getComponentInChildren|getChildren|reload|AssetBundle|getMaterials|setRotationValues)\s*\(/g, level: 'unsupported', topic: 'Object appearance', detail: 'Object states, colour tints, custom meshes and Unity components can\'t be read or changed (make another component variant instead).' },
  { pattern: /\.\s*(?:setHiddenFrom|setInvisibleTo|attachHider|attachInvisibleHider)\s*\(/g, level: 'approximated', topic: 'Hiding objects', detail: 'setHiddenFrom and setInvisibleTo hide pieces with Tablecraft\'s hiding (visual privacy only); hiders do nothing.' },
  { pattern: /\b(?:loadstring|dofile)\s*\(|(?<![.:\w])load\s*\(/g, level: 'unsupported', topic: 'Running code from text', detail: 'load, loadstring and dofile aren\'t available.' },
  { pattern: /\.\s*(?:dealToColorWithOffset|cut|split|reset)\s*\(/g, level: 'approximated', topic: 'Deck tricks', detail: 'dealToColorWithOffset deals into the hand; cut, split and reset do nothing.' },
  { pattern: /\.\s*(?:getData|getJSON)\s*\(/g, level: 'approximated', topic: 'Object data', detail: 'getData and getJSON return only the type, nickname, description and GUID.' },
  { pattern: /\b(?:copy|paste|flipTable|clearPixelPaint|clearVectorPaint|getSeatedPlayers|sendExternalMessage)\s*\(/g, level: 'approximated', topic: 'Other global functions', detail: 'copy, paste, flipTable, painting and external messages do nothing; getSeatedPlayers lists every seat.' },
];
/** Tablecraft events the layer listens to, and the TTS events each one runs. */
const EVENTS: { handler: string; tts: string[] }[] = [
  { handler: 'onMove', tts: ['onObjectDrop', 'onDrop', 'onObjectEnterZone', 'onObjectLeaveZone'] },
  { handler: 'onPlay', tts: ['onObjectEnterZone', 'onObjectLeaveZone'] },
  { handler: 'onDraw', tts: ['onObjectEnterZone', 'onObjectLeaveZone'] },
  { handler: 'onSpawn', tts: ['onObjectSpawn', 'onObjectEnterZone'] },
  { handler: 'onDelete', tts: ['onObjectDestroy', 'onDestroy', 'onObjectLeaveZone'] },
  { handler: 'onRotate', tts: ['onObjectRotate'] },
  { handler: 'onFlip', tts: ['onObjectRotate'] },
  { handler: 'onRoll', tts: ['onObjectRandomize', 'onRandomize'] },
  { handler: 'onShuffle', tts: ['onObjectRandomize', 'onRandomize'] },
  { handler: 'onStack', tts: ['onObjectEnterContainer'] },
  { handler: 'onUnstack', tts: ['onObjectLeaveContainer'] },
  { handler: 'onPickUp', tts: ['onObjectPickUp', 'onPickUp'] },
  { handler: 'onHover', tts: ['onObjectHover'] },
  { handler: 'onSeat', tts: ['onPlayerChangeColor'] },
  // Buttons on objects (createButton) run when their object is clicked.
  { handler: 'onClick', tts: ['createButton'] },
  { handler: 'onTurnEnd', tts: ['onPlayerTurn'] },
  { handler: 'update', tts: ['onUpdate'] },
  { handler: 'onLoad', tts: ['onLoad'] },
];
const TAG_FUNCTIONS = /\b(?:getTags|hasTag|hasAnyTag|hasMatchingTag|addTag|removeTag|setTags|getObjectsWithTag|getObjectsWithAnyTags|getObjectsWithAllTags)\b/;
/** How much of a script's MAX_SCRIPT_LENGTH characters a TTS script may take (the rest is for its notes). */
const SCRIPT_BUDGET = MAX_SCRIPT_LENGTH - 5_000;
const TOO_LONG = `A Tablecraft script holds at most ${MAX_SCRIPT_LENGTH.toLocaleString('en-US')} characters; longer TTS scripts were left out.`;

/**
 * TTS runs Lua with MoonSharp, which also reads `!=` as `~=`: those become `~=` (outside strings and comments), so the
 * scripts load as Lua 5.3.
 */
export function moonSharpToLua(source: string): string {
  if (!source.includes('!=')) return source;
  let out = '', i = 0;
  const closing = (from: number, level: string) => { const close = source.indexOf(`]${level}]`, from); return close < 0 ? source.length : close + level.length + 2; };
  while (i < source.length) {
    const pair = source.slice(i, i + 2);
    let end = i + 1;
    if (pair === '--') {
      // A comment: a long one to its closing bracket, the others to the end of the line.
      const long = /^\[(=*)\[/.exec(source.slice(i + 2, i + 200));
      const line = source.indexOf('\n', i);
      end = long ? closing(i + 2 + long[0].length, long[1]) : line < 0 ? source.length : line;
    } else if (source[i] === '[' && /^\[(=*)\[/.test(source.slice(i, i + 200))) {
      const long = /^\[(=*)\[/.exec(source.slice(i, i + 200))!;
      end = closing(i + long[0].length, long[1]);
    } else if (source[i] === '"' || source[i] === "'") {
      while (end < source.length && source[end] !== source[i] && source[end] !== '\n') end += source[end] === '\\' ? 2 : 1;
      end = Math.min(source.length, end + 1);
    } else if (pair === '!=') { out += '~='; i += 2; continue; }
    out += source.slice(i, end);
    i = end;
  }
  return out;
}

/** Removes comments, keeping line breaks, so the reading below doesn't find words in them. */
export function stripLuaComments(source: string): string {
  return source.replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, match => match.replace(/[^\n]/g, ' ')).replace(/--[^\n]*/g, '');
}
/** Which TTS features a script uses that Tablecraft can't follow (or follows roughly), with their lines (from 1). */
export function analyzeTtsLua(source: string): (Finding & { line: number; text: string })[] {
  const code = stripLuaComments(source);
  const lineAt = (index: number) => code.slice(0, index).split('\n').length;
  const found: (Finding & { line: number; text: string })[] = [];
  for (const feature of FEATURES) {
    for (const match of code.matchAll(feature.pattern)) found.push({ level: feature.level, topic: feature.topic, detail: feature.detail, line: lineAt(match.index ?? 0), text: match[0].replace(/^[.\s]+|[\s(]+$/g, '').replace(/\s+/g, '') });
  }
  return found.sort((a, b) => a.line - b.line);
}
const defines = (code: string, name: string) => new RegExp(`(?:\\bfunction\\s+(?:[A-Za-z_]\\w*\\s*[.:]\\s*)?${name}\\s*\\(|\\b${name}\\s*=\\s*function\\b)`).test(code);

/** A Lua literal for JSON-like data. */
export function luaLiteral(value: unknown, indent = ''): string {
  if (value === null || value === undefined) return 'nil';
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0';
  if (typeof value === 'string') return `"${value.replace(/[\\"\x00-\x1f\x7f]/g, char => char === '\\' ? '\\\\' : char === '"' ? '\\"' : char === '\n' ? '\\n' : `\\${char.charCodeAt(0).toString().padStart(3, '0')}`)}"`;
  if (Array.isArray(value)) return `{ ${value.map(item => luaLiteral(item, indent)).join(', ')} }`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined);
    if (!entries.length) return '{}';
    return `{ ${entries.map(([key, item]) => `${/^[A-Za-z_]\w*$/.test(key) && !LUA_KEYWORDS.has(key) ? key : `[${luaLiteral(key)}]`} = ${luaLiteral(item, indent)}`).join(', ')} }`;
  }
  return 'nil';
}
const LUA_KEYWORDS = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while']);

/** A long-bracket comment level that the text doesn't close early. */
function longComment(text: string): string {
  let level = '';
  while (text.includes(`]${level}]`)) level += '=';
  return `--[${level}[\n${text}\n]${level}]`;
}

/** Turns a save's scripts into Tablecraft scripts, the memory they start with and notes for the report. */
export function convertTtsScripts(input: TtsScriptInput): TtsScripts {
  const notes: TtsNote[] = [];
  const note = (level: TtsNote['level'], topic: string, detail: string, example?: string, count = 1) => {
    let item = notes.find(entry => entry.topic === topic && entry.level === level);
    if (!item) notes.push(item = { level, area: 'scripts', topic, detail, count: 0, examples: [] });
    item.count += count;
    if (example && item.examples.length < 8 && !item.examples.includes(example)) item.examples.push(example);
  };
  const sources = [input.global, ...input.objects].filter(source => source.lua.trim());
  for (const source of [input.global, ...input.objects]) if (source.xml.trim()) note('unsupported', 'XML UI', 'XML user interfaces (the global UI and objects\' UI) can\'t be shown.', source === input.global ? 'Global' : `${source.name} (${source.guid})`);
  const memory: MemoryTable = {};
  if (input.notebook.length) memory.notes = input.notebook.map(page => page.slice(0, 100_000));
  if (!sources.length) return { scripts: [], memory: Object.keys(memory).length ? { tts: memory } : undefined, notes, quietUpdates: false };

  // Identical scripts (often the same script on many objects) are written once, for all their objects.
  const groups = new Map<string, TtsScriptSource[]>();
  for (const source of sources) groups.set(source.lua, [...groups.get(source.lua) ?? [], source]);
  const code = [...groups.keys()].map(stripLuaComments).join('\n');
  const used = (name: string) => defines(code, name);

  type Chunk = { text: string; label: string; findings: ReturnType<typeof analyzeTtsLua> };
  /** A chunk's size in its script: its text and (at most) the line listing what Tablecraft lacks, written after it. */
  const sizeOf = (chunk: Chunk) => chunk.text.length + 80 + [...new Set(chunk.findings.map(finding => finding.text))].slice(0, 40).reduce((size, text) => size + text.length + 20, 0);
  const chunks: Chunk[] = [];
  for (const [lua, owners] of groups) {
    const first = owners[0];
    const label = first.id === 'Global' ? 'Global' : owners.length > 1 ? `${first.name} (${first.guid}) and ${owners.length - 1} more` : `${first.name} (${first.guid || first.id})`;
    const list = luaLiteral(owners.map(owner => [owner.id, owner.id === 'Global' ? 'Global' : `${owner.name} (${owner.guid || owner.id})`]));
    const body = moonSharpToLua(lua.replace(/\r\n?/g, '\n'));
    const head = `-- ${first.id === 'Global' ? 'The global script' : owners.length > 1 ? `The script of ${owners.length} objects` : 'The script'} of ${label.replace(/\n/g, ' ')}, as TTS had it (see "TTS compatibility").\nTTS.script(${list}, function(_ENV)\n`;
    let text = `${head}${body}\nend)\n`;
    const syntax = checkScriptSyntax(`local TTS = {}\n${text}`, label);
    if (syntax) {
      const reason = /^\s*#include\b/m.test(body) ? 'it has #include lines (unbundled Atom/VS Code includes)' : `line ${Math.max(1, syntax.line - 3)} doesn't read as Lua 5.3: ${syntax.message}`;
      note('unsupported', 'Scripts that don\'t load', 'Scripts that aren\'t valid Lua 5.3 (or still have #include lines) are kept as a comment and don\'t run.', `${label}: ${reason}`);
      text = `-- ${label}: kept as a comment because ${reason}.\n${longComment(body)}\n`;
      if (text.length > SCRIPT_BUDGET) { note('unsupported', 'Scripts too long', TOO_LONG, `${label}: ${body.length.toLocaleString('en-US')} characters`); continue; }
      chunks.push({ text, label, findings: [] });
      continue;
    }
    const findings = analyzeTtsLua(body);
    if (sizeOf({ text, label, findings }) > SCRIPT_BUDGET) { note('unsupported', 'Scripts too long', TOO_LONG, `${label}: ${body.length.toLocaleString('en-US')} characters`); continue; }
    chunks.push({ text, label, findings });
  }

  // Scripts in order: the layer, the global script, the objects' scripts (packed together), the events.
  const scripts: Script[] = [];
  const add = (name: string, source: string) => scripts.push({ id: uid('script'), name, source });
  const packed: { name: string; parts: Chunk[] }[] = [];
  for (const chunk of chunks) {
    const global = chunk.label === 'Global';
    const last = packed.at(-1);
    if (!global && last && last.name !== 'TTS Global' && last.parts.reduce((size, part) => size + sizeOf(part), 0) + sizeOf(chunk) < SCRIPT_BUDGET) last.parts.push(chunk);
    else packed.push({ name: global ? 'TTS Global' : `TTS objects ${packed.filter(item => item.name !== 'TTS Global').length + 1}`, parts: [chunk] });
  }
  if (packed.length > 47) {
    const dropped = packed.splice(47).flatMap(item => item.parts);
    note('unsupported', 'Too many scripts', 'A project holds at most 50 scripts; the scripts of the remaining objects were left out.', dropped[0]?.label, dropped.length);
  }
  const zoneEvents = used('onObjectEnterZone') || used('onObjectLeaveZone');
  const tagsUsed = TAG_FUNCTIONS.test(code);
  add('TTS compatibility', runtime(input));
  for (const script of packed) {
    let line = 1;
    const text = script.parts.map(part => {
      const start = line + 2;
      const findings = part.findings.map(finding => ({ ...finding, line: finding.line + start - 1 }));
      for (const finding of findings) note(finding.level, finding.topic, finding.detail, `${script.name} line ${finding.line} (${finding.text})`);
      const notesText = findings.length ? `-- Not in Tablecraft (see the import report): ${[...new Map(findings.map(finding => [finding.text, finding])).values()].slice(0, 40).map(finding => `${finding.text} (line ${finding.line})`).join(', ')}.\n` : '';
      const full = `${part.text}${notesText}\n`;
      line += full.split('\n').length - 1;
      return full;
    }).join('');
    add(script.name.slice(0, 100), text);
  }
  const buttons = /\.\s*createButton\s*\(/.test(code);
  const handlers = EVENTS.filter(event => event.tts.some(name => name === 'onLoad' ? used('onLoad') : name === 'createButton' ? buttons : used(name) && (!name.includes('Zone') || zoneEvents)));
  add('TTS events', eventsScript(handlers.map(event => event.handler), zoneEvents));

  // Memory: saved script states, tags, which zones pieces start in, the notebook.
  const states: MemoryTable = {};
  for (const source of sources) {
    if (!source.state) continue;
    if (source.state.length > 100_000) { note('unsupported', 'Large script states', 'Script states longer than 100,000 characters were left out; those scripts start without them.', `${source.name} (${source.guid || source.id})`); continue; }
    states[source.id] = source.state;
  }
  if (Object.keys(states).length) memory.state = states;
  if (tagsUsed && Object.keys(input.tags).length) memory.tags = Object.fromEntries(Object.entries(input.tags).map(([guid, tags]) => [guid, tags as MemoryValue[]]));
  if (zoneEvents) {
    const inZone: MemoryTable = {};
    for (const piece of input.pieces) {
      const zones = input.zones.filter(zone => inside(zone, piece.x, piece.y)).map(zone => zone.id);
      if (zones.length) inZone[piece.id] = zones;
    }
    if (Object.keys(inZone).length) memory.inZone = inZone;
  }
  if (JSON.stringify(memory).length > 400_000) {
    for (const key of ['tags', 'inZone', 'state', 'notes']) if (JSON.stringify(memory).length > 400_000 && key in memory) { delete memory[key]; note('unsupported', 'Script memory', 'Script states, tags and notes are kept in memory, which holds at most 512 KB; some were left out.', key); }
  }
  // A word "update" anywhere in the scripts makes Tablecraft run them on every update tick; without onUpdate that's waste.
  const quietUpdates = !handlers.some(event => event.handler === 'update') && scripts.some(script => /\bupdate\b/.test(script.source));
  return { scripts, memory: Object.keys(memory).length ? { tts: memory } : undefined, notes, quietUpdates };
}

function inside(zone: Pick<TtsZone, 'x' | 'y' | 'width' | 'height' | 'rotation'>, x: number, y: number) {
  const r = -zone.rotation * Math.PI / 180, dx = x - zone.x, dy = y - zone.y;
  const lx = dx * Math.cos(r) - dy * Math.sin(r), ly = dx * Math.sin(r) + dy * Math.cos(r);
  return Math.abs(lx) <= zone.width / 2 && Math.abs(ly) <= zone.height / 2;
}

/** The Tablecraft event handlers that run the TTS events. Only the ones the TTS scripts need, so other actions don't start Lua. */
function eventsScript(handlers: string[], zones: boolean): string {
  const lines = ['-- Tablecraft events that run the TTS scripts\' events, and their functions made callable from buttons and Run.', ''];
  const has = (name: string) => handlers.includes(name);
  const zoneCheck = zones ? '\n  TTS.zoneCheck(pieces)' : '';
  if (has('onMove')) lines.push(`function onMove(pieces, player)\n  TTS.enter()\n  local color = TTS.colorOf(player)\n  for _, o in ipairs(TTS.objectsOf(pieces)) do\n    TTS.each("onObjectDrop", color, o)\n    TTS.own(o, "onDrop", color)\n  end${zoneCheck}\n  TTS.leave()\nend`);
  if (has('onPlay')) lines.push(`function onPlay(hand, pieces, player)\n  TTS.enter()${zoneCheck}\n  TTS.leave()\nend`);
  if (has('onDraw')) lines.push(`function onDraw(hand, pieces, player)\n  TTS.enter()${zoneCheck}\n  TTS.leave()\nend`);
  if (has('onSpawn')) lines.push(`function onSpawn(pieces, player)\n  TTS.enter()\n  for _, o in ipairs(TTS.objectsOf(pieces)) do TTS.each("onObjectSpawn", o) end${zoneCheck}\n  TTS.leave()\nend`);
  if (has('onDelete')) lines.push(`function onDelete(pieces, player)\n  TTS.enter()\n  TTS.remember(pieces)\n  for _, o in ipairs(TTS.objectsOf(pieces)) do\n    TTS.each("onObjectDestroy", o)\n    TTS.own(o, "onDestroy")\n  end${zones ? '\n  TTS.zoneCheck(pieces, true)' : ''}\n  TTS.leave()\nend`);
  for (const name of ['onRotate', 'onFlip']) if (has(name)) lines.push(`function ${name}(pieces, player)\n  TTS.enter()\n  local color = TTS.colorOf(player)\n  for _, o in ipairs(TTS.objectsOf(pieces)) do\n    local r = o.getRotation()\n    TTS.each("onObjectRotate", o, r.y, r.z, color, r.y, r.z)\n  end\n  TTS.leave()\nend`);
  if (has('onRoll')) lines.push(`function onRoll(pieces, player)\n  TTS.enter()\n  local color = TTS.colorOf(player)\n  for _, o in ipairs(TTS.objectsOf(pieces)) do\n    TTS.each("onObjectRandomize", o, color)\n    TTS.own(o, "onRandomize", color)\n  end\n  TTS.leave()\nend`);
  if (has('onShuffle')) lines.push(`function onShuffle(stack, player)\n  TTS.enter()\n  local color, o = TTS.colorOf(player), TTS.wrap(stack.id)\n  TTS.each("onObjectRandomize", o, color)\n  TTS.own(o, "onRandomize", color)\n  TTS.leave()\nend`);
  if (has('onStack')) lines.push(`function onStack(stack, pieces, player)\n  TTS.enter()\n  local container = TTS.wrap(stack.id)\n  for _, piece in ipairs(pieces) do TTS.each("onObjectEnterContainer", container, TTS.wrap(piece.id)) end\n  TTS.leave()\nend`);
  if (has('onUnstack')) lines.push(`function onUnstack(stack, pieces, player)\n  TTS.enter()\n  local container = TTS.wrap(stack and stack.id)\n  for _, piece in ipairs(pieces) do TTS.each("onObjectLeaveContainer", container, TTS.wrap(piece.id)) end\n  TTS.leave()\nend`);
  if (has('onPickUp')) lines.push(`function onPickUp(pieces, player)\n  TTS.enter()\n  local color = TTS.colorOf(player)\n  for _, o in ipairs(TTS.objectsOf(pieces)) do\n    TTS.each("onObjectPickUp", color, o)\n    TTS.own(o, "onPickUp", color)\n  end\n  TTS.leave()\nend`);
  if (has('onHover')) lines.push(`function onHover(piece, player)\n  TTS.enter()\n  TTS.each("onObjectHover", TTS.colorOf(player), TTS.wrap(piece.stack or piece.id))\n  TTS.leave()\nend`);
  if (has('onSeat')) lines.push(`function onSeat(player, previous)\n  TTS.enter()\n  TTS.each("onPlayerChangeColor", TTS.colorOf(player) or "White")\n  TTS.leave()\nend`);
  if (has('onClick')) lines.push(`-- Buttons on objects aren't drawn: clicking the object runs its button.\nfunction onClick(piece, player)\n  TTS.enter()\n  TTS.click(piece, TTS.colorOf(player))\n  TTS.leave()\nend`);
  if (has('onTurnEnd')) lines.push(`function onTurnEnd(previous, next)\n  TTS.enter()\n  TTS.each("onPlayerTurn", Player[TTS.colorOf(next) or "White"], previous and Player[TTS.colorOf(previous) or "White"] or nil)\n  TTS.leave()\nend`);
  if (has('update')) lines.push(`function update(dt)\n  TTS.enter()\n  TTS.each("onUpdate")\n  TTS.leave()\nend`);
  if (has('onLoad')) lines.push('-- When the scripts are saved or reloaded, the TTS scripts load again (onSave, then onLoad), as in TTS.\nfunction onLoad()\n  TTS.enter(true)\n  TTS.reload()\n  TTS.leave()\nend');
  lines.push('', 'TTS.expose()', '');
  return lines.join('\n\n').replace(/\n{3,}/g, '\n\n');
}

/** The compatibility layer, with the import's data (frame, seats, zones and component sizes) filled in. */
function runtime(input: TtsScriptInput): string {
  const zones = Object.fromEntries(input.zones.map(zone => [zone.id, { guid: zone.guid, name: zone.name, kind: zone.kind, x: zone.x, y: zone.y, w: zone.width, h: zone.height, r: zone.rotation }]));
  const components = Object.fromEntries(Object.entries(input.components).map(([id, info]) => [id, { w: info.width, h: info.height, type: info.type, name: info.name }]));
  const data = [
    `TTS.px, TTS.cx, TTS.cy, TTS.facing = ${input.frame.px}, ${input.frame.cx}, ${input.frame.cy}, ${input.facing}`,
    `TTS.seats = ${luaLiteral(input.seats)}`,
    `TTS.zones = ${luaLiteral(zones)}`,
    `TTS.components = ${luaLiteral(components)}`,
  ].join('\n');
  const handlers = SCRIPT_HANDLERS.map(handler => `RESERVED["${handler.name.slice(0, 2)}" .. "${handler.name.slice(2)}"] = true`).join('\n');
  return RUNTIME.replace('--[[DATA]]', data).replace('--[[HANDLERS]]', handlers);
}

const RUNTIME = String.raw`-- Tabletop Simulator compatibility: the TTS API that a 2D table can follow, on top of Tablecraft's game API, for the
-- scripts imported from TTS (the next scripts). Each TTS script runs in its own environment with its own self, as in
-- TTS. Positions are TTS units (x across, z away from the bottom seat); TTS's y (height) reads 1. Objects are found by
-- GUID: pieces are "tts-<GUID>", decks and bags are stacks with that id. What the TTS scripts' globals hold is kept in
-- memory.tts.vars between runs, since Tablecraft starts every run afresh. The import report lists what doesn't work.
TTS = { envs = {}, order = {}, labels = {}, initial = {}, wrappers = {}, ghosts = {}, depth = 0, queue = {} }
--[[DATA]]

local ARRAY = getmetatable(json.decode("[]"))
local unpack = table.unpack
local function tts()
  memory.tts = memory.tts or {}
  return memory.tts
end
function TTS.warnOnce(text)
  local t = tts()
  t.warned = t.warned or {}
  if t.warned[text] then return end
  t.warned[text] = true
  game.log("TTS: " .. text)
end

-- ---- Vector and Color ----
local Vec, VecMeta = {}, {}
VecMeta.__index = function(v, k)
  if k == 1 then return rawget(v, "x") elseif k == 2 then return rawget(v, "y") elseif k == 3 then return rawget(v, "z") end
  return Vec[k]
end
VecMeta.__newindex = function(v, k, value)
  if k == 1 then k = "x" elseif k == 2 then k = "y" elseif k == 3 then k = "z" end
  rawset(v, k, value)
end
local function vec(x, y, z) return setmetatable({ x = x or 0, y = y or 0, z = z or 0 }, VecMeta) end
local function toVec(t)
  if type(t) ~= "table" then return nil end
  if getmetatable(t) == VecMeta then return t end
  return vec(tonumber(t.x or t[1]) or 0, tonumber(t.y or t[2]) or 0, tonumber(t.z or t[3]) or 0)
end
TTS.vec, TTS.toVec = vec, toVec
VecMeta.__add = function(a, b) a, b = toVec(a), toVec(b) return vec(a.x + b.x, a.y + b.y, a.z + b.z) end
VecMeta.__sub = function(a, b) a, b = toVec(a), toVec(b) return vec(a.x - b.x, a.y - b.y, a.z - b.z) end
VecMeta.__mul = function(a, b)
  if type(a) == "number" then a, b = b, a end
  a = toVec(a)
  if type(b) == "number" then return vec(a.x * b, a.y * b, a.z * b) end
  b = toVec(b)
  return vec(a.x * b.x, a.y * b.y, a.z * b.z)
end
VecMeta.__div = function(a, b) a = toVec(a) return vec(a.x / b, a.y / b, a.z / b) end
VecMeta.__unm = function(a) return vec(-a.x, -a.y, -a.z) end
VecMeta.__eq = function(a, b) return a.x == b.x and a.y == b.y and a.z == b.z end
VecMeta.__tostring = function(a) return string.format("%f, %f, %f", a.x, a.y, a.z) end
function Vec.copy(a) return vec(a.x, a.y, a.z) end
function Vec.get(a) return a.x, a.y, a.z end
function Vec.set(a, x, y, z) a.x, a.y, a.z = x or a.x, y or a.y, z or a.z return a end
function Vec.setAt(a, k, value) a[k] = value return a end
function Vec.add(a, b) b = toVec(b) a.x, a.y, a.z = a.x + b.x, a.y + b.y, a.z + b.z return a end
function Vec.sub(a, b) b = toVec(b) a.x, a.y, a.z = a.x - b.x, a.y - b.y, a.z - b.z return a end
function Vec.scale(a, n) if type(n) == "number" then a.x, a.y, a.z = a.x * n, a.y * n, a.z * n else n = toVec(n) a.x, a.y, a.z = a.x * n.x, a.y * n.y, a.z * n.z end return a end
function Vec.sqrMagnitude(a) return a.x * a.x + a.y * a.y + a.z * a.z end
function Vec.magnitude(a) return math.sqrt(Vec.sqrMagnitude(a)) end
function Vec.normalized(a) local m = Vec.magnitude(a) if m == 0 then return vec(0, 0, 0) end return vec(a.x / m, a.y / m, a.z / m) end
function Vec.normalize(a) local n = Vec.normalized(a) a.x, a.y, a.z = n.x, n.y, n.z return a end
function Vec.dot(a, b) b = toVec(b) return a.x * b.x + a.y * b.y + a.z * b.z end
function Vec.cross(a, b) b = toVec(b) return vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x) end
function Vec.distance(a, b) return Vec.magnitude(toVec(a) - toVec(b)) end
function Vec.sqrDistance(a, b) return Vec.sqrMagnitude(toVec(a) - toVec(b)) end
function Vec.equals(a, b, margin) b = toVec(b) return Vec.distance(a, b) <= (margin or 0.001) end
function Vec.lerp(a, b, t) b = toVec(b) return vec(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t) end
function Vec.rotateOver(a, axis, degrees)
  local r = math.rad(degrees)
  local c, s = math.cos(r), math.sin(r)
  if axis == "y" then a.x, a.z = a.x * c + a.z * s, -a.x * s + a.z * c
  elseif axis == "x" then a.y, a.z = a.y * c - a.z * s, a.y * s + a.z * c
  else a.x, a.y = a.x * c - a.y * s, a.x * s + a.y * c end
  return a
end
function Vec.heading(a, axis) return math.deg(math.atan(a.x, a.z)) % 360 end
Vector = setmetatable({ new = function(x, y, z) if type(x) == "table" then return toVec(x):copy() end return vec(x, y, z) end,
  max = function(a, b) return vec(math.max(a.x, b.x), math.max(a.y, b.y), math.max(a.z, b.z)) end,
  min = function(a, b) return vec(math.min(a.x, b.x), math.min(a.y, b.y), math.min(a.z, b.z)) end,
  between = function(a, b) return toVec(b) - toVec(a) end }, { __call = function(_, x, y, z) if type(x) == "table" then return toVec(x):copy() end return vec(x, y, z) end })

local ColorLib, ColorMeta = {}, {}
ColorMeta.__index = function(c, k)
  if k == 1 then return rawget(c, "r") elseif k == 2 then return rawget(c, "g") elseif k == 3 then return rawget(c, "b") elseif k == 4 then return rawget(c, "a") end
  return ColorLib[k]
end
local function color(r, g, b, a) return setmetatable({ r = r or 0, g = g or 0, b = b or 0, a = a or 1 }, ColorMeta) end
local NAMED = { White = { 1, 1, 1 }, Brown = { 0.443, 0.231, 0.09 }, Red = { 0.856, 0.1, 0.094 }, Orange = { 0.956, 0.392, 0.113 },
  Yellow = { 0.905, 0.898, 0.172 }, Green = { 0.192, 0.701, 0.168 }, Teal = { 0.129, 0.694, 0.607 }, Blue = { 0.118, 0.53, 1 },
  Purple = { 0.627, 0.125, 0.941 }, Pink = { 0.96, 0.439, 0.807 }, Grey = { 0.5, 0.5, 0.5 }, Black = { 0.25, 0.25, 0.25 } }
function ColorLib.toHex(c, alpha) local s = string.format("%02x%02x%02x", math.floor(c.r * 255 + 0.5), math.floor(c.g * 255 + 0.5), math.floor(c.b * 255 + 0.5)) if alpha then s = s .. string.format("%02x", math.floor(c.a * 255 + 0.5)) end return s end
function ColorLib.toString(c) for name, rgb in pairs(NAMED) do if math.abs(rgb[1] - c.r) < 0.01 and math.abs(rgb[2] - c.g) < 0.01 and math.abs(rgb[3] - c.b) < 0.01 then return name end end return nil end
function ColorLib.copy(c) return color(c.r, c.g, c.b, c.a) end
function ColorLib.get(c) return c.r, c.g, c.b, c.a end
function ColorLib.equals(c, d) return math.abs(c.r - d.r) < 0.01 and math.abs(c.g - d.g) < 0.01 and math.abs(c.b - d.b) < 0.01 end
function ColorLib.lerp(c, d, t) return color(c.r + (d.r - c.r) * t, c.g + (d.g - c.g) * t, c.b + (d.b - c.b) * t, c.a + (d.a - c.a) * t) end
Color = setmetatable({
  new = function(r, g, b, a) return color(r, g, b, a) end,
  fromString = function(name) local rgb = NAMED[name] or NAMED.White return color(rgb[1], rgb[2], rgb[3], 1) end,
  fromHex = function(hex) hex = tostring(hex):gsub("#", "") return color(tonumber(hex:sub(1, 2), 16) / 255, tonumber(hex:sub(3, 4), 16) / 255, tonumber(hex:sub(5, 6), 16) / 255, #hex >= 8 and tonumber(hex:sub(7, 8), 16) / 255 or 1) end,
}, { __call = function(_, r, g, b, a) if type(r) == "table" then return color(r.r or r[1], r.g or r[2], r.b or r[3], r.a or r[4]) end return color(r, g, b, a) end })
for name, rgb in pairs(NAMED) do Color[name] = color(rgb[1], rgb[2], rgb[3], 1) end
function stringColorToRGB(name) return Color.fromString(name) end
TTS.Color = ColorMeta

-- ---- Positions: TTS units and table pixels ----
local function toUnits(x, y) return (x - TTS.cx) / TTS.px, (TTS.cy - y) / TTS.px end
local function toTable(ux, uz) return TTS.cx + ux * TTS.px, TTS.cy - uz * TTS.px end
TTS.toUnits, TTS.toTable = toUnits, toTable

-- ---- Seats by TTS colour ----
function TTS.seatOf(c)
  if type(c) == "table" then c = rawget(c, "color") end
  if c == nil then return nil end
  local id = TTS.seats[c]
  if id and game.player(id) then return id end
  local seat = game.player(c)
  return seat and seat.id or nil
end
function TTS.colorOf(seat)
  if seat == nil then return nil end
  local id = type(seat) == "table" and seat.id or seat
  for c, sid in pairs(TTS.seats) do if sid == id then return c end end
  local info = game.player(id)
  return info and info.name or nil
end

-- ---- Objects: pieces, stacks (decks and bags) and zones, by id ----
local Obj, Props, ObjMeta = {}, {}, {}
TTS.Obj, TTS.ObjMeta = Obj, ObjMeta
local function idOf(o) return type(o) == "table" and rawget(o, "__id") or o end
TTS.idOf = idOf
function TTS.wrap(id)
  if id == nil then return nil end
  local w = TTS.wrappers[id]
  if not w then w = setmetatable({ __id = id }, ObjMeta) TTS.wrappers[id] = w end
  return w
end
local function guidOf(id)
  if id == "Global" then return "-1" end
  return id:match("^tts%-([^%-]+)") or id
end
-- What an id is now: "piece", "stack", "zone" or "global", with its game table.
local function look(id)
  if id == "Global" then return "global", {} end
  local piece = game.piece(id)
  if piece then return "piece", piece end
  local stack = game.stackOf(id)
  if stack then return "stack", stack end
  if TTS.zones[id] then return "zone", TTS.zones[id] end
  if TTS.ghosts[id] then return "piece", TTS.ghosts[id] end
end
TTS.look = look
local function need(o)
  local kind, info = look(idOf(o))
  if not kind then error("TTS: object " .. guidOf(idOf(o)) .. " isn't on the table any more", 3) end
  return kind, info
end
local function members(kind, info)
  if kind == "piece" then return { info } end
  if kind == "stack" then return info.pieces end
  return {}
end
local function ids(list) local out = {} for i, p in ipairs(list) do out[i] = p.id end return out end
-- Scripts follow locks in Tablecraft; TTS scripts move locked objects freely.
local function unlocked(list, fn)
  local locked = {}
  for _, p in ipairs(list) do if p.locked and not p.holder then locked[#locked + 1] = p.id end end
  if #locked > 0 then game.unlock(locked) end
  local ok, err = pcall(fn)
  if #locked > 0 then game.lock(locked) end
  if not ok then error(err, 0) end
end
local function meta(id)
  local t = tts()
  t.meta = t.meta or {}
  t.meta[id] = t.meta[id] or {}
  return t.meta[id]
end
local function field(o, key, dataKey)
  local id = idOf(o)
  local t = tts()
  if t.meta and t.meta[id] and t.meta[id][key] ~= nil then return t.meta[id][key] end
  local kind, info = look(id)
  if kind == "piece" then return info.data and info.data[dataKey] or "" end
  if kind == "zone" and key == "name" then return info.name end
  return ""
end
local function componentOf(kind, info)
  local p = kind == "piece" and info or (kind == "stack" and info.top) or nil
  return p and TTS.components[p.componentId] or nil
end
local function rotationOf(kind, info)
  if kind == "zone" then return info.r or 0 end
  return info.rotation or (info.top and info.top.rotation) or 0
end
local function faceDown(kind, info)
  if kind == "piece" then return info.faceUp == false end
  if kind == "stack" and info.top then return info.top.faceUp == false end
  return false
end
local function inZone(zone, x, y)
  local r = -math.rad(zone.r or 0)
  local dx, dy = x - zone.x, y - zone.y
  local lx, ly = dx * math.cos(r) - dy * math.sin(r), dx * math.sin(r) + dy * math.cos(r)
  return math.abs(lx) <= zone.w / 2 and math.abs(ly) <= zone.h / 2
end
TTS.inZone = inZone
-- The TTS objects for pieces: a stacked piece stands for its stack (a deck), as TTS reports decks rather than their cards.
function TTS.objectsOf(pieces)
  local seen, out = {}, {}
  for _, piece in ipairs(pieces or {}) do
    local id = piece.stack or piece.id
    if not seen[id] then seen[id] = true out[#out + 1] = TTS.wrap(id) end
  end
  return out
end
function TTS.remember(pieces) for _, piece in ipairs(pieces or {}) do TTS.ghosts[piece.id] = piece end end
local function zoneObjects(zone)
  local out, seen = {}, {}
  for _, piece in ipairs(game.pieces({ holder = false })) do
    if inZone(zone, piece.x, piece.y) then
      local id = piece.stack or piece.id
      if not seen[id] then seen[id] = true out[#out + 1] = TTS.wrap(id) end
    end
  end
  return out
end

Props.guid = function(o) return guidOf(idOf(o)) end
Props.name = function(o) local kind, info = look(idOf(o)) local c = componentOf(kind, info) if kind == "stack" then return info.persistent and "Bag" or "Deck" end if kind == "zone" then return info.kind end return c and c.name or "Object" end
Props.type = function(o) local kind, info = look(idOf(o)) if kind == "stack" then return info.persistent and "Bag" or "Deck" end if kind == "zone" then return info.kind == "ScriptingTrigger" and "Scripting" or "Generic" end local c = componentOf(kind, info) return c and c.type or "Generic" end
Props.tag = Props.type
Props.is_face_down = function(o) local kind, info = look(idOf(o)) return kind ~= nil and faceDown(kind, info) end
Props.resting = function() return true end
Props.held_by_color = function(o) local kind, info = look(idOf(o)) return kind == "piece" and info.holder and TTS.colorOf(info.holder) or nil end
Props.script_state = function(o) local t = tts() return t.state and t.state[idOf(o)] or "" end
Props.script_code = function() return "" end
Props.UI = function() return UI end
Props.value = function(o) return Obj.getValue(o) end
local DEFAULTS = { interactable = true, use_hands = true, use_snap_points = true, use_grid = true, use_gravity = true, auto_raise = true, sticky = true,
  drag_selectable = true, tooltip = true, grid_projection = false, hide_when_face_down = false, ignore_fog_of_war = false, spawning = false, loading_custom = false, mass = 1 }
ObjMeta.__index = function(o, k)
  local m = Obj[k]
  if m then return function(first, ...) if first == o then return m(o, ...) end return m(o, first, ...) end end
  local p = Props[k]
  if p then return p(o) end
  return DEFAULTS[k]
end
ObjMeta.__newindex = function(o, k, v)
  if k == "script_state" then local t = tts() t.state = t.state or {} t.state[idOf(o)] = tostring(v) return end
  rawset(o, k, v)
end
ObjMeta.__tostring = function(o) local name = field(o, "name", "name") return (name ~= "" and name or Props.type(o)) .. " (" .. guidOf(idOf(o)) .. ")" end

function Obj.getGUID(o) return guidOf(idOf(o)) end
function Obj.getName(o) return field(o, "name", "name") end
function Obj.getDescription(o) return field(o, "description", "description") end
function Obj.getGMNotes(o) return field(o, "gm_notes", "gm_notes") end
function Obj.setName(o, v) meta(idOf(o)).name = tostring(v) return true end
function Obj.setDescription(o, v) meta(idOf(o)).description = tostring(v) return true end
function Obj.setGMNotes(o, v) meta(idOf(o)).gm_notes = tostring(v) return true end
function Obj.getPosition(o)
  local kind, info = need(o)
  if kind == "global" then return vec(0, 0, 0) end
  local x, z = toUnits(info.x or 0, info.y or 0)
  return vec(x, 1, z)
end
function Obj.setPosition(o, p)
  p = toVec(p)
  local kind, info = need(o)
  local x, y = toTable(p.x, p.z)
  if kind == "zone" then info.x, info.y = x, y return true end
  if kind == "piece" and info.holder then game.play(info.id, x, y) return true end
  local list = members(kind, info)
  if #list > 0 then unlocked(list, function() game.move(list[1].id, x, y) end) end
  return true
end
Obj.setPositionSmooth = Obj.setPosition
function Obj.translate(o, d)
  d = toVec(d)
  local kind, info = need(o)
  local list = members(kind, info)
  if #list > 0 then unlocked(list, function() game.moveBy(list[1].id, d.x * TTS.px, -d.z * TTS.px) end) end
  return true
end
function Obj.getRotation(o)
  local kind, info = need(o)
  return vec(0, (rotationOf(kind, info) + TTS.facing) % 360, faceDown(kind, info) and 180 or 0)
end
function Obj.setRotation(o, r)
  r = toVec(r)
  local kind, info = need(o)
  if kind == "zone" then info.r = r.y - TTS.facing return true end
  local list = members(kind, info)
  if #list == 0 then return false end
  local down = math.cos(math.rad(r.x)) * math.cos(math.rad(r.z)) < 0
  unlocked(list, function()
    game.setRotation(list[1].id, (r.y - TTS.facing) % 360)
    if kind == "stack" then if faceDown(kind, info) ~= down then game.flip(list[1].id) end
    else game.setFaceUp(list[1].id, not down) end
  end)
  return true
end
Obj.setRotationSmooth = Obj.setRotation
function Obj.rotate(o, r)
  r = toVec(r)
  local kind, info = need(o)
  local list = members(kind, info)
  if #list == 0 then return false end
  unlocked(list, function()
    if r.y ~= 0 then game.rotate(list[1].id, r.y) end
    if math.cos(math.rad(r.x)) * math.cos(math.rad(r.z)) < 0 then game.flip(list[1].id) end
  end)
  return true
end
function Obj.flip(o)
  local kind, info = need(o)
  local list = members(kind, info)
  if #list > 0 then unlocked(list, function() game.flip(list[1].id) end) end
  return true
end
function Obj.getScale(o)
  local kind, info = need(o)
  local s = (kind == "piece" and info.scale) or (kind == "stack" and info.top and info.top.scale) or 1
  return vec(s, 1, s)
end
function Obj.setScale(o, s)
  local n = type(s) == "number" and s or (toVec(s).x + toVec(s).z) / 2
  local kind, info = need(o)
  local list = members(kind, info)
  if #list > 0 then game.setScale(ids(list), math.max(0.1, math.min(5, n))) end
  return true
end
function Obj.scale(o, s)
  local current = Obj.getScale(o).x
  local n = type(s) == "number" and s or (toVec(s).x + toVec(s).z) / 2
  return Obj.setScale(o, current * n)
end
function Obj.getLock(o)
  local kind, info = need(o)
  if kind == "piece" then return info.locked end
  if kind == "stack" then for _, p in ipairs(info.pieces) do if not p.locked then return false end end return #info.pieces > 0 end
  return false
end
function Obj.setLock(o, locked)
  local kind, info = need(o)
  local list = members(kind, info)
  if #list > 0 then if locked then game.lock(ids(list)) else game.unlock(ids(list)) end end
  return true
end
function Obj.getQuantity(o) local kind, info = need(o) if kind == "stack" then return info.count end return -1 end
function Obj.getObjects(o)
  local kind, info = need(o)
  if kind == "zone" then return zoneObjects(info) end
  if kind == "global" then return getAllObjects() end
  if kind ~= "stack" then return {} end
  local out = {}
  for i = #info.pieces, 1, -1 do
    local p = info.pieces[i]
    local data = p.data or {}
    out[#out + 1] = { guid = guidOf(p.id), name = data.name or "", nickname = data.name or "", description = data.description or "", gm_notes = data.gm_notes or "",
      index = #out, lua_script = "", lua_script_state = "", memo = "", tags = {} }
  end
  return out
end
function Obj.takeObject(o, params)
  params = params or {}
  local kind, info = need(o)
  if kind ~= "stack" then error("TTS: takeObject needs a deck or a bag", 2) end
  local list, chosen = info.pieces, nil
  if #list == 0 then return nil end
  if params.guid then for _, p in ipairs(list) do if guidOf(p.id) == params.guid then chosen = p end end
  elseif params.index then chosen = list[#list - params.index]
  elseif params.top == false then chosen = list[1]
  else chosen = list[#list] end
  if not chosen then return nil end
  local x, y = info.x, info.y
  if params.position then local p = toVec(params.position) x, y = toTable(p.x, p.z) else x = x + TTS.px * 1.5 end
  unlocked(list, function() game.extract(chosen.id, x, y) end)
  local taken = TTS.wrap(chosen.id)
  if params.rotation then taken.setRotation(params.rotation) end
  if params.flip then taken.flip() end
  if params.callback_function then TTS.later(params.callback_function, taken) end
  return taken
end
function Obj.putObject(o, other)
  local kind, info = need(o)
  local target = kind == "piece" and info.id or idOf(o)
  local okind, oinfo = look(idOf(other))
  local list = members(okind, oinfo)
  if #list > 0 then unlocked(list, function() game.stackOnto(list[1].id, target) end) end
  return o
end
function Obj.deal(o, count, c, index)
  local kind, info = need(o)
  local seats = {}
  if c then seats = { TTS.seatOf(c) } else for _, p in ipairs(game.players()) do seats[#seats + 1] = p.id end end
  for _, seat in ipairs(seats) do
    if seat then
      if kind == "stack" then game.draw(idOf(o), seat, count or 1) elseif kind == "piece" then game.give(info.id, seat) end
    end
  end
  return true
end
function Obj.dealToColor(o, count, c) return Obj.deal(o, count, c) end
function Obj.dealToColorWithOffset(o, offset, flip, c) Obj.deal(o, 1, c) return nil end
function Obj.shuffle(o)
  local kind, info = need(o)
  if kind == "stack" and info.count > 1 then game.shuffle(idOf(o)) end
  return true
end
function Obj.randomize(o, c)
  local kind, info = need(o)
  if kind == "stack" then return Obj.shuffle(o) end
  local comp = componentOf(kind, info)
  if comp and comp.type == "Dice" then game.roll(info.id) end
  return true
end
Obj.roll = Obj.randomize
function Obj.getValue(o)
  local kind, info = look(idOf(o))
  if kind ~= "piece" then return 0 end
  local value = info.data and info.data.value
  if value ~= nil then return tonumber(value) or value end
  return info.row
end
function Obj.setValue(o, value)
  local kind, info = need(o)
  if kind ~= "piece" then return false end
  local comp = game.component(info.componentId)
  if comp then for row, data in ipairs(comp.data or {}) do if data.value == tostring(value) then game.setRow(info.id, row) return true end end end
  if type(value) == "number" and value >= 1 and value <= (comp and comp.variants or 1) then game.setRow(info.id, math.floor(value)) end
  return true
end
Obj.getRotationValue, Obj.setRotationValue = Obj.getValue, Obj.setValue
function Obj.getRotationValues(o)
  local kind, info = need(o)
  local comp = kind == "piece" and game.component(info.componentId)
  local out = {}
  for _, data in ipairs(comp and comp.data or {}) do out[#out + 1] = { value = tonumber(data.value) or data.value, rotation = vec(0, 0, 0) } end
  return out
end
function Obj.destruct(o)
  local kind, info = look(idOf(o))
  if kind == "piece" or kind == "stack" then local list = members(kind, info) if #list > 0 then game.delete(ids(list)) end end
  return true
end
Obj.destroy = Obj.destruct
function Obj.highlightOn(o) local kind, info = look(idOf(o)) local list = members(kind, info) if #list > 0 then game.ping(list[#list].id) end return true end
function Obj.highlightOff() return true end
function Obj.clone(o, params)
  params = params or {}
  local kind, info = need(o)
  if kind ~= "piece" then TTS.warnOnce("clone works on single pieces, not on decks or bags.") return nil end
  local x, y = info.x + TTS.px, info.y
  if params.position then local p = toVec(params.position) x, y = toTable(p.x, p.z) end
  local id = game.spawn(info.componentId, { x = x, y = y, row = info.row, rotation = info.rotation, scale = info.scale, faceUp = info.faceUp })
  return TTS.wrap(id)
end
function Obj.getBounds(o)
  local kind, info = need(o)
  local c = componentOf(kind, info)
  local s = Obj.getScale(o).x
  local w, h = c and c.w or TTS.px, c and c.h or TTS.px
  if kind == "zone" then w, h, s = info.w, info.h, 1 end
  return { center = Obj.getPosition(o), size = vec(w * s / TTS.px, 0.2, h * s / TTS.px), offset = vec(0, 0, 0) }
end
Obj.getBoundsNormalized = Obj.getBounds
function Obj.getVisualBoundsNormalized(o) return Obj.getBounds(o) end
local function axes(o)
  local r = math.rad(Obj.getRotation(o).y)
  return math.cos(r), math.sin(r)
end
function Obj.positionToWorld(o, p)
  p = toVec(p)
  local c, s = axes(o)
  local k = Obj.getScale(o).x
  local base = Obj.getPosition(o)
  return vec(base.x + (p.x * c + p.z * s) * k, base.y + p.y, base.z + (-p.x * s + p.z * c) * k)
end
function Obj.positionToLocal(o, p)
  p = toVec(p)
  local c, s = axes(o)
  local k = Obj.getScale(o).x
  local base = Obj.getPosition(o)
  local dx, dz = (p.x - base.x) / k, (p.z - base.z) / k
  return vec(dx * c - dz * s, p.y - base.y, dx * s + dz * c)
end
function Obj.getTransformForward(o) local c, s = axes(o) return vec(s, 0, c) end
function Obj.getTransformRight(o) local c, s = axes(o) return vec(c, 0, -s) end
function Obj.getTransformUp(o) return vec(0, Props.is_face_down(o) and -1 or 1, 0) end
function Obj.call(o, name, params)
  local env = TTS.envs[idOf(o)]
  if not env then error("TTS: " .. tostring(o) .. " has no script", 2) end
  local fn = rawget(env, name)
  if type(fn) ~= "function" then error("TTS: " .. tostring(o) .. "'s script has no function " .. tostring(name), 2) end
  return fn(params)
end
function Obj.getVar(o, name) local env = TTS.envs[idOf(o)] return env and rawget(env, name) end
function Obj.setVar(o, name, value) local env = TTS.envs[idOf(o)] if env then rawset(env, name, value) return true end return false end
Obj.getTable, Obj.setTable = Obj.getVar, Obj.setVar
local function tagsOf(o)
  local t = tts()
  t.tags = t.tags or {}
  local guid = guidOf(idOf(o))
  t.tags[guid] = t.tags[guid] or {}
  return t.tags[guid]
end
function Obj.getTags(o) local out = {} for i, tag in ipairs(tagsOf(o)) do out[i] = tag end return out end
function Obj.hasTag(o, tag) for _, t in ipairs(tagsOf(o)) do if t == tag then return true end end return false end
function Obj.hasAnyTag(o) return #tagsOf(o) > 0 end
function Obj.hasMatchingTag(o, other) for _, t in ipairs(tagsOf(o)) do if Obj.hasTag(other, t) then return true end end return false end
function Obj.addTag(o, tag) if not Obj.hasTag(o, tag) then local list = tagsOf(o) list[#list + 1] = tag end return true end
function Obj.removeTag(o, tag) local list = tagsOf(o) for i = #list, 1, -1 do if list[i] == tag then table.remove(list, i) end end return true end
function Obj.setTags(o, tags) local t = tts() t.tags = t.tags or {} t.tags[guidOf(idOf(o))] = tags or {} return true end
function Obj.setHiddenFrom(o, colors)
  local kind, info = need(o)
  local seats = {}
  for _, c in ipairs(colors or {}) do local id = TTS.seatOf(c) if id then seats[#seats + 1] = id end end
  local list = members(kind, info)
  if #list > 0 then game.hideFrom(ids(list), seats) end
  return true
end
Obj.setInvisibleTo = Obj.setHiddenFrom
function Obj.getData(o) local kind, info = need(o) return { Name = Props.name(o), Nickname = Obj.getName(o), Description = Obj.getDescription(o), GUID = guidOf(idOf(o)) } end
function Obj.getJSON(o) return json.encode(Obj.getData(o)) end
function Obj.isDestroyed(o) return look(idOf(o)) == nil end
function Obj.isSmoothMoving() return false end
function Obj.spread(o) local kind = need(o) if kind == "stack" then game.unstack(idOf(o)) end return true end
local function nothing() return nil end
local function yes() return true end
local function none() return {} end
-- ---- Buttons: not drawn; clicking their object runs its first button's click function (see TTS.click) ----
local function buttonsOf(o, make)
  local t, id = tts(), idOf(o)
  if make then t.buttons = t.buttons or {} t.buttons[id] = t.buttons[id] or {} end
  return t.buttons and t.buttons[id]
end
function Obj.createButton(o, p)
  p = type(p) == "table" and p or {}
  local list = buttonsOf(o, true)
  list[#list + 1] = { fn = tostring(p.click_function or ""), owner = p.function_owner and idOf(p.function_owner) or nil, label = tostring(p.label or "") }
  return true
end
function Obj.editButton(o, p)
  p = type(p) == "table" and p or {}
  local list = buttonsOf(o)
  local button = list and list[(tonumber(p.index) or 0) + 1]
  if not button then return false end
  if p.click_function ~= nil then button.fn = tostring(p.click_function) end
  if p.function_owner ~= nil then button.owner = idOf(p.function_owner) end
  if p.label ~= nil then button.label = tostring(p.label) end
  return true
end
function Obj.removeButton(o, index)
  local list, i = buttonsOf(o), (tonumber(index) or 0) + 1
  if not list or not list[i] then return false end
  table.remove(list, i)
  if #list == 0 then tts().buttons[idOf(o)] = nil end
  return true
end
function Obj.clearButtons(o) local t = tts() if t.buttons then t.buttons[idOf(o)] = nil end return true end
function Obj.getButtons(o)
  local out = {}
  for i, b in ipairs(buttonsOf(o) or {}) do out[i] = { index = i - 1, click_function = b.fn, function_owner = TTS.wrap(b.owner or "Global"), label = b.label } end
  return out
end
-- A click on a piece runs its object's first button (the piece's own, or its stack's), as TTS calls a button's click
-- function: (object, player_color, alt_click), from its function_owner's script (the global one by default).
function TTS.click(piece, color)
  local t = tts()
  local id = t.buttons and (t.buttons[piece.id] and piece.id or piece.stack and t.buttons[piece.stack] and piece.stack)
  local button = id and t.buttons[id][1]
  if not button or button.fn == "" then return end
  for _, owner in ipairs({ button.owner or "Global", id, "Global" }) do
    local fn = TTS.envs[owner] and rawget(TTS.envs[owner], button.fn)
    if type(fn) == "function" then TTS.try(owner, button.fn, fn, TTS.wrap(id), color or "White", false) return end
  end
  TTS.warnOnce("the button on " .. tostring(TTS.wrap(id)) .. " calls " .. button.fn .. ", which no script defines.")
end
for _, name in ipairs({ "createInput", "editInput", "removeInput", "clearInputs",
  "setColorTint", "setCustomObject", "reload", "addForce", "addTorque", "setVelocity", "setAngularVelocity", "jointTo", "drop", "cut", "split", "reset",
  "setSnapPoints", "setVectorLines", "setDecals", "addDecal", "addContextMenuItem", "clearContextMenu", "attachHider", "attachInvisibleHider",
  "setState", "setRotationValues", "addAttachment", "removeAttachment", "removeAttachments", "destroyAttachment", "destroyAttachments", "mute", "setFogOfWarReveal",
  "registerCollisions", "unregisterCollisions", "setLuaScript", "setDescriptionSmooth", "setFlippable" }) do Obj[name] = yes end
for _, name in ipairs({ "getInputs", "getSnapPoints", "getVectorLines", "getDecals", "getStates", "getAttachments", "getCustomObject", "getComponents", "getChildren", "getJoints", "getFogOfWarReveal", "getZones", "getMaterials" }) do Obj[name] = none end
for _, name in ipairs({ "getComponent", "getComponentInChildren", "getVelocity", "getAngularVelocity" }) do Obj[name] = nothing end
function Obj.getColorTint() return Color(1, 1, 1) end
function Obj.getStateId() return -1 end
function Obj.getLuaScript() return "" end
function Obj.getHoverObject() return nil end

-- ---- XML UI: nothing is drawn ----
UI = setmetatable({ getXml = function() return "" end, getXmlTable = none, getAttributes = none, getCustomAssets = none }, { __index = function() return nothing end })

-- ---- Global ----
Global = TTS.wrap("Global")
self = Global
function getObjectFromGUID(guid)
  if guid == nil then return nil end
  guid = tostring(guid)
  if guid == "-1" then return Global end
  for _, id in ipairs({ "tts-" .. guid, guid }) do if look(id) then return TTS.wrap(id) end end
  return nil
end
function getAllObjects()
  local out, seen = {}, {}
  for _, piece in ipairs(game.pieces({ holder = false })) do
    local id = piece.stack or piece.id
    if not seen[id] then seen[id] = true out[#out + 1] = TTS.wrap(id) end
  end
  for _, stack in ipairs(game.stacks()) do if not seen[stack.id] then seen[stack.id] = true out[#out + 1] = TTS.wrap(stack.id) end end
  for id in pairs(TTS.zones) do out[#out + 1] = TTS.wrap(id) end
  return out
end
getObjects = getAllObjects
function getObjectsWithTag(tag) local out = {} for _, o in ipairs(getAllObjects()) do if o.hasTag(tag) then out[#out + 1] = o end end return out end
function getObjectsWithAnyTags(tags) local out = {} for _, o in ipairs(getAllObjects()) do for _, tag in ipairs(tags) do if o.hasTag(tag) then out[#out + 1] = o break end end end return out end
function getObjectsWithAllTags(tags) local out = {} for _, o in ipairs(getAllObjects()) do local all = true for _, tag in ipairs(tags) do if not o.hasTag(tag) then all = false end end if all then out[#out + 1] = o end end return out end
function destroyObject(o) return Obj.destruct(o) end
function group(objects)
  local list = {}
  for _, o in ipairs(objects or {}) do local kind, info = look(idOf(o)) for _, p in ipairs(members(kind, info)) do list[#list + 1] = p.id end end
  if #list > 1 then return { TTS.wrap(game.stack(list)) } end
  return objects
end
function spawnObject() TTS.warnOnce("spawnObject isn't supported: nothing was spawned.") return nil end
spawnObjectJSON, spawnObjectData = spawnObject, spawnObject
local function message(text, c) return tostring(text) end
function broadcastToAll(text, c) game.announce(message(text, c)) return true end
function broadcastToColor(text, target, c) local seat = TTS.seatOf(target) if seat then game.announce(message(text, c), { seat }) end return true end
function printToAll(text, c) game.log(message(text, c)) return true end
function printToColor(text, target, c) game.log(message(text, c)) return true end
function log(value, label, tags)
  local text = type(value) == "table" and getmetatable(value) == nil and json.encode(value) or tostring(value)
  game.log((label and (tostring(label) .. " ") or "") .. text)
  return true
end
function logStyle() return true end
function getSeatedPlayers() local out = {} for _, p in ipairs(game.players()) do out[#out + 1] = TTS.colorOf(p) end return out end
for _, name in ipairs({ "copy", "paste", "flipTable", "clearPixelPaint", "clearVectorPaint", "sendExternalMessage", "setLookingForPlayers", "addNotebookTab", "editNotebookTab", "removeNotebookTab" }) do _G[name] = yes end
function getNotebookTabs() local out = {} for i, body in ipairs(tts().notes or {}) do out[i] = { index = i - 1, title = "", body = body, color = "Grey" } end return out end
Notes = { getNotes = function() return (tts().notes or {})[1] or "" end, setNotes = function(text) local t = tts() t.notes = t.notes or {} t.notes[1] = tostring(text) return true end,
  getNotebookTabs = getNotebookTabs, addNotebookTab = yes, editNotebookTab = yes, removeNotebookTab = yes }
JSON = { encode = function(v) return json.encode(v) end, encode_pretty = function(v) return json.encode(v) end, decode = function(text) return json.decode(text) end }
os = { time = function() return 0 end, clock = function() return 0 end, date = function() return "" end, difftime = function(a, b) return (a or 0) - (b or 0) end }
Time = setmetatable({}, { __index = function() return 0 end })
local stub = setmetatable({}, { __index = function() return nothing end })
Physics = setmetatable({ cast = none }, { __index = function() return nothing end })
Lighting, MusicPlayer, Backgrounds, Tables, Hands, Grid, Info, WebRequest = stub, stub, stub, stub, stub, stub, stub, stub

-- ---- Players by colour ----
local PlayerMeta, PlayerFns = {}, {}
function PlayerFns.getHandObjects(p) local seat = TTS.seatOf(p.color) local out = {} if seat then for _, piece in ipairs(game.hand(seat)) do out[#out + 1] = TTS.wrap(piece.id) end end return out end
PlayerFns.getHandCount = function(p) return 1 end
function PlayerFns.getHandTransform(p)
  if not TTS.seatOf(p.color) then return nil end
  return { position = vec(0, 1, 0), rotation = vec(0, 0, 0), scale = vec(10, 5, 4), forward = vec(0, 0, 1), right = vec(1, 0, 0), up = vec(0, 1, 0) }
end
function PlayerFns.broadcast(p, text) local seat = TTS.seatOf(p.color) if seat then game.announce(tostring(text), { seat }) end return true end
PlayerFns.print = PlayerFns.broadcast
for _, name in ipairs({ "changeColor", "kick", "mute", "promote", "lookAt", "pingTable", "attachCameraToObject", "setCameraMode", "setHandTransform", "setUITheme", "clearSelectedObjects", "copy", "paste", "showInfoDialog", "showInputDialog", "showConfirmDialog", "showMemoDialog", "showOptionsDialog", "showColorDialog" }) do PlayerFns[name] = yes end
function PlayerFns.getSelectedObjects() return {} end
function PlayerFns.getHoverObject() return nil end
function PlayerFns.getPointerPosition() return vec(0, 1, 0) end
PlayerMeta.__index = function(p, k)
  local fn = PlayerFns[k]
  if fn then return function(first, ...) if first == p then return fn(p, ...) end return fn(p, first, ...) end end
  if k == "steam_name" then local seat = game.player(TTS.seatOf(p.color) or "") return seat and seat.name or p.color end
  if k == "seated" then return TTS.seatOf(p.color) ~= nil end
  if k == "host" or k == "promoted" or k == "blindfolded" or k == "lift_height" then return false end
  if k == "admin" then return true end
  if k == "team" then return "None" end
  if k == "steam_id" then return "" end
  return nil
end
local players = {}
local function playerOf(c)
  if not players[c] then players[c] = setmetatable({ color = c }, PlayerMeta) end
  return players[c]
end
Player = setmetatable({
  getPlayers = function() local out = {} for _, p in ipairs(game.players()) do out[#out + 1] = playerOf(TTS.colorOf(p)) end return out end,
  getColors = function() local out = {} for _, p in ipairs(game.players()) do out[#out + 1] = TTS.colorOf(p) end return out end,
  getSpectators = none,
}, { __index = function(_, c) if type(c) == "string" then return playerOf(c) end end })
Player.getAvailableColors = Player.getColors
TTS.player = playerOf

-- ---- Turns ----
local function turnColors() local out = {} for _, p in ipairs(game.players()) do out[#out + 1] = TTS.colorOf(p) end return out end
local function stepColor(step)
  local list, current = turnColors(), Turns.turn_color
  for i, c in ipairs(list) do if c == current then return list[(i - 1 + step) % #list + 1] end end
  return list[1] or ""
end
Turns = setmetatable({ getNextTurnColor = function() return stepColor(1) end, getPreviousTurnColor = function() return stepColor(-1) end }, {
  __index = function(_, k)
    if k == "turn_color" then local s = game.currentPlayer() return s and TTS.colorOf(s) or "" end
    if k == "enable" then return game.settings().turns end
    if k == "order" then return turnColors() end
    if k == "type" then return 1 end
    if k == "reverse_order" or k == "skip_empty_hands" or k == "disable_interactations" then return false end
    if k == "pass_turns" then return true end
  end,
  __newindex = function(_, k, v)
    if k == "turn_color" then local seat = TTS.seatOf(v) if seat then game.setTurn(seat) end
    elseif k == "order" then local list = {} for _, c in ipairs(v or {}) do local seat = TTS.seatOf(c) if seat then list[#list + 1] = seat end end if #list > 0 then game.setTurnOrder(list) end
    else TTS.warnOnce("Turns." .. tostring(k) .. " can't be changed from scripts.") end
  end,
})

-- ---- Timers and coroutines run right after the code that started them ----
local waits = 0
function TTS.later(fn, ...)
  waits = waits + 1
  TTS.queue[#TTS.queue + 1] = { fn = fn, args = { ... }, id = waits }
  return waits
end
Wait = {
  time = function(fn, seconds, repetitions) return TTS.later(fn) end,
  frames = function(fn, frames) return TTS.later(fn) end,
  condition = function(fn, condition, timeout, timeoutFn) waits = waits + 1 TTS.queue[#TTS.queue + 1] = { fn = fn, condition = condition, otherwise = timeoutFn, args = {}, id = waits } return waits end,
  stop = function(id) for _, entry in ipairs(TTS.queue) do if entry.id == id then entry.stopped = true end end return true end,
  stopAll = function() for _, entry in ipairs(TTS.queue) do entry.stopped = true end return true end,
}
function startLuaCoroutine(owner, name)
  local env = owner and TTS.envs[idOf(owner)] or TTS.envs.Global
  local fn = env and rawget(env, name) or rawget(_G, name)
  if type(fn) ~= "function" then error("TTS: there is no function " .. tostring(name) .. " to run as a coroutine", 2) end
  local co = coroutine.create(fn)
  for _ = 1, 1000 do
    local ok, err = coroutine.resume(co)
    if not ok then error(err, 0) end
    if coroutine.status(co) == "dead" then break end
  end
  return true
end
local function drain()
  local runs, total = {}, 0
  while #TTS.queue > 0 and total < 200 do
    local entry = table.remove(TTS.queue, 1)
    local n = (runs[entry.fn] or 0) + 1
    runs[entry.fn] = n
    if not entry.stopped and n <= 3 then
      total = total + 1
      if entry.condition then
        local ok, met = pcall(entry.condition)
        if ok and met then entry.fn() elseif entry.otherwise then entry.otherwise() end
      else entry.fn(unpack(entry.args)) end
    end
  end
  TTS.queue = {}
end

-- ---- What the TTS scripts' globals hold, kept in memory between runs ----
-- Memory holds strings up to 100,000 characters, lists up to 10,000 items and keys up to 200 characters.
local function freeze(value, depth, seen)
  local t = type(value)
  if t == "string" then if #value > 90000 then return nil end return value end
  if t == "number" or t == "boolean" then return value end
  if t ~= "table" then return nil end
  local mt = getmetatable(value)
  if mt == ObjMeta then return { ["$obj"] = rawget(value, "__id") } end
  if mt == VecMeta then return { ["$vec"] = { value.x, value.y, value.z } } end
  if mt == ColorMeta then return { ["$color"] = { value.r, value.g, value.b, value.a } } end
  if (mt ~= nil and mt ~= ARRAY) or depth > 24 or seen[value] then return nil end
  seen[value] = true
  local n, count, strings = #value, 0, true
  for k in pairs(value) do
    count = count + 1
    if type(k) ~= "string" or k:sub(1, 1) == "$" then strings = false elseif #k > 200 then seen[value] = nil return nil end
  end
  if count > 10000 then seen[value] = nil return nil end
  local out = {}
  if count == n then
    for i = 1, n do local v = freeze(value[i], depth + 1, seen) if v == nil then seen[value] = nil return nil end out[i] = v end
  elseif strings then
    for k, item in pairs(value) do local v = freeze(item, depth + 1, seen) if v == nil then seen[value] = nil return nil end out[k] = v end
  else
    local pairsList = {}
    for k, item in pairs(value) do
      local fk, fv = freeze(k, depth + 1, seen), freeze(item, depth + 1, seen)
      if fk == nil or fv == nil then seen[value] = nil return nil end
      pairsList[#pairsList + 1] = { fk, fv }
    end
    out = { ["$map"] = pairsList }
  end
  seen[value] = nil
  return out
end
local function thaw(value)
  if type(value) ~= "table" then return value end
  if value["$obj"] then return TTS.wrap(value["$obj"]) end
  if value["$vec"] then return vec(value["$vec"][1], value["$vec"][2], value["$vec"][3]) end
  if value["$color"] then local c = value["$color"] return color(c[1], c[2], c[3], c[4]) end
  if value["$nil"] then return nil end
  local out = {}
  if value["$map"] then for _, kv in ipairs(value["$map"]) do local k = thaw(kv[1]) if k ~= nil then out[k] = thaw(kv[2]) end end return out end
  for k, v in pairs(value) do out[k] = thaw(v) end
  return out
end
local function same(a, b)
  if type(a) ~= "table" or type(b) ~= "table" then return a == b end
  for k, v in pairs(a) do if not same(v, b[k]) then return false end end
  for k in pairs(b) do if a[k] == nil then return false end end
  return true
end
local KEEP = { self = false, _G = false }
local function snapshot(env)
  local out = {}
  for k, v in pairs(env) do
    if type(k) == "string" and KEEP[k] == nil and type(v) ~= "function" then out[k] = freeze(v, 0, {}) or false end
  end
  return out
end

-- Registers a TTS script for its objects (ids from the import, "Global" for the global script) and loads it.
function TTS.script(objects, body)
  for _, entry in ipairs(objects) do
    local id, label = entry[1], entry[2]
    local env = setmetatable({}, { __index = _G })
    rawset(env, "self", TTS.wrap(id))
    rawset(env, "_G", env)
    TTS.envs[id] = env
    TTS.order[#TTS.order + 1] = id
    TTS.labels[id] = label
    local ok, err = pcall(body, env)
    if not ok then TTS.warnOnce(label .. " failed to load: " .. tostring(err)) end
    TTS.initial[id] = snapshot(env)
  end
end
function TTS.try(id, name, fn, ...)
  local ok, err = pcall(fn, ...)
  if not ok then game.log("TTS " .. TTS.labels[id] .. ": " .. name .. ": " .. tostring(err)) end
end
-- A TTS event, in every script that has it (the global script first).
function TTS.each(name, ...)
  for _, id in ipairs(TTS.order) do
    local fn = rawget(TTS.envs[id], name)
    if type(fn) == "function" then TTS.try(id, name, fn, ...) end
  end
end
-- An object event, in that object's own script.
function TTS.own(o, name, ...)
  local id = idOf(o)
  local env = TTS.envs[id]
  local fn = env and rawget(env, name)
  if type(fn) == "function" then TTS.try(id, name, fn, ...) end
end
local function loadAll(saved)
  tts().loaded = true
  -- Buttons come from the scripts' onLoad, so loading again makes them afresh.
  tts().buttons = nil
  for _, id in ipairs(TTS.order) do
    local fn = rawget(TTS.envs[id], "onLoad")
    if type(fn) == "function" then TTS.try(id, "onLoad", fn, saved and saved[id] or (tts().state or {})[id] or "") end
  end
end
-- Before the TTS scripts run: their globals as the last run left them, and their onLoad the first time.
function TTS.enter(noLoad)
  TTS.depth = TTS.depth + 1
  if TTS.depth > 1 then return end
  local vars = tts().vars or {}
  for id, saved in pairs(vars) do
    local env = TTS.envs[id]
    if env then for k, v in pairs(saved) do rawset(env, k, thaw(v)) end end
  end
  if not noLoad and not tts().loaded then loadAll() end
end
-- After them: timers, then what their globals hold now (only what differs from what the scripts set up when they load).
function TTS.leave()
  if TTS.depth == 1 then drain() end
  TTS.depth = TTS.depth - 1
  if TTS.depth > 0 then return end
  local t = tts()
  local vars = {}
  for _, id in ipairs(TTS.order) do
    local now, initial, changed = snapshot(TTS.envs[id]), TTS.initial[id] or {}, {}
    for k, v in pairs(now) do if v ~= false and not same(v, initial[k]) then changed[k] = v end end
    for k in pairs(initial) do if now[k] == nil then changed[k] = { ["$nil"] = true } end end
    if next(changed) then vars[id] = changed end
  end
  if same(vars, t.vars or {}) then return end
  local text = json.encode(vars)
  if #text > 400000 then TTS.warnOnce("the TTS scripts' variables are too large to keep in memory (" .. #text .. " characters); they weren't kept.") return end
  t.vars = next(vars) and vars or nil
end
-- Scripts saved or reloaded: like TTS's Save & Play, each script saves its state (onSave) and loads again (onLoad).
function TTS.reload()
  local saved = {}
  if tts().loaded then
    for _, id in ipairs(TTS.order) do
      local fn = rawget(TTS.envs[id], "onSave")
      if type(fn) == "function" then local ok, state = pcall(fn) if ok and type(state) == "string" then saved[id] = state end end
    end
  end
  loadAll(saved)
end
-- Pieces that went in or out of scripting zones run onObjectEnterZone and onObjectLeaveZone.
function TTS.zoneCheck(pieces, gone)
  local t = tts()
  t.inZone = t.inZone or {}
  for _, piece in ipairs(pieces or {}) do
    local now, was = {}, t.inZone[piece.id] or {}
    if not gone then
      local current = game.piece(piece.id)
      if current and not current.holder then for id, zone in pairs(TTS.zones) do if inZone(zone, current.x, current.y) then now[#now + 1] = id end end end
    end
    table.sort(now)
    local o = TTS.wrap(piece.stack or piece.id)
    for _, id in ipairs(was) do local still = false for _, z in ipairs(now) do if z == id then still = true end end if not still then TTS.each("onObjectLeaveZone", TTS.wrap(id), o) end end
    for _, id in ipairs(now) do local before = false for _, z in ipairs(was) do if z == id then before = true end end if not before then TTS.each("onObjectEnterZone", TTS.wrap(id), o) end end
    t.inZone[piece.id] = #now > 0 and now or nil
  end
end
-- The TTS scripts' functions, callable by name from Tablecraft (buttons, Run): every function of the global script,
-- and object-script functions whose name no other script uses. They get the piece and the player's colour, as TTS
-- click functions get (object, player_color, alt_click).
local RESERVED = { onLoad = true, onSave = true, onUpdate = true, onFixedUpdate = true }
-- Tablecraft's own event names (split, so that naming them here doesn't make Tablecraft run the scripts for them).
--[[HANDLERS]]
function TTS.expose()
  local count = {}
  for _, id in ipairs(TTS.order) do for k, v in pairs(TTS.envs[id]) do if type(k) == "string" and type(v) == "function" then count[k] = (count[k] or 0) + 1 end end end
  for _, id in ipairs(TTS.order) do
    local env = TTS.envs[id]
    for k, v in pairs(env) do
      if type(k) == "string" and type(v) == "function" and rawget(_G, k) == nil and not RESERVED[k] and not k:match("^onObject") and (id == "Global" or count[k] == 1) then
        _G[k] = function(piece, player, ...)
          TTS.enter()
          local o = type(piece) == "table" and piece.id and TTS.wrap(piece.stack or piece.id) or rawget(env, "self")
          local result = { pcall(rawget(env, k), o, TTS.colorOf(player) or "White", false, ...) }
          TTS.leave()
          if not result[1] then error(result[2], 0) end
          return unpack(result, 2)
        end
      end
    end
  end
end
`;
