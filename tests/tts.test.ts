import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_COMPONENTS, applyCommand, projectSchema, type Command, type Instance, type Project } from '../src/domain';
import { importTts, parseTtsSave, reportMarkdown, summarizeTts, tableFrame, ttsCacheNames, ttsKind, ttsModelUrls, ttsUrl, type TtsJson } from '../src/tts';
import { quaternionOf, ttsView } from '../src/modelMath';
import { visibleWhen } from '../src/bindings';
import { unityModel } from '../src/unityModel';
import { pawnBundle } from './unityFixture';
import { analyzeTtsLua, convertTtsScripts, luaLiteral, moonSharpToLua } from '../src/ttsScripts';
import { SCRIPT_HANDLERS, scriptsMention } from '../src/scripting';
import { buildFamily, combinedRootOf } from '../src/pieceFamilies';

const sample = () => parseTtsSave(readFileSync(new URL('./tts/sample-save.json', import.meta.url), 'utf8'));
const imported = (save: TtsJson = sample()) => importTts(save, { now: 0 });
const byId = (p: Project, id: string) => p.instances.find(item => item.id === id)!;
const componentOf = (p: Project, piece: Instance) => p.components.find(item => item.id === piece.componentId)!;
const call = (name: string, extra: Partial<Extract<Command, { type: 'call' }>> = {}): Command => ({ type: 'call', name, args: [], seed: 7, ...extra });
const log = (p: Project) => (p.scriptLog ?? []).map(line => `${line.level}: ${line.text}`);

describe('Tabletop Simulator saves', () => {
  it('move retired Steam addresses to the current backend and drop cache hints', () => {
    expect(ttsUrl('http://cloud-3.steamusercontent.com/ugc/123/ABC/')).toBe('https://steamusercontent-a.akamaihd.net/ugc/123/ABC/');
    expect(ttsUrl('https://cloud-3.steamusercontent.com/ugc/1/2/')).toBe('https://steamusercontent-a.akamaihd.net/ugc/1/2/');
    expect(ttsUrl('{verifycache}http://cloud-3.steampowered.com/ugc/9/X/')).toBe('https://steamusercontent-a.akamaihd.net/ugc/9/X/');
    expect(ttsUrl(' https://i.imgur.com/abc.png ')).toBe('https://i.imgur.com/abc.png');
    // TTS caches files under the address the save has, or (for retired Steam addresses, mostly) the current one.
    expect(ttsCacheNames('http://cloud-3.steamusercontent.com/ugc/123/ABC/')).toEqual(['httpcloud3steamusercontentcomugc123ABC', 'httpssteamusercontentaakamaihdnetugc123ABC']);
    expect(ttsCacheNames('http://i.imgur.com/a.png')).toEqual(['httpiimgurcomapng', 'httpsiimgurcomapng']);
    expect(ttsCacheNames('https://example.com/a.obj')).toEqual(['httpsexamplecomaobj']);
  });

  it('read only TTS saves', () => {
    expect(() => parseTtsSave('not json')).toThrow(/valid JSON/);
    expect(() => parseTtsSave('{"name":"x"}')).toThrow(/ObjectStates/);
    expect(parseTtsSave('﻿{"SaveName":"A","ObjectStates":[]}').SaveName).toBe('A');
    expect(['Card', 'DeckCustom', 'Custom_Tile_Stack', 'Custom_Model_Bag', 'Infinite_Bag', 'Die_20', 'HandTrigger', 'ScriptingTrigger', 'Chess_Pawn', '3DText'].map(ttsKind))
      .toEqual(['card', 'deck', 'tile', 'bag', 'bag', 'dice', 'hand', 'zone', 'piece', 'text']);
  });

  it('summarize a save for the list: name, date, mode and what it holds', () => {
    expect(summarizeTts(sample())).toEqual({
      name: 'Sample Treasure Hunt', date: '10/27/2024 3:33:20 AM', epochTime: 1730000000, gameMode: 'Treasure Hunt', gameType: 'Card Game', version: 'v13.2.2',
      tags: ['Cards', 'Family'], players: '2–4', objects: 11,
      counts: { cards: 5, decks: 1, tiles: 1, tokens: 5, boards: 1, dice: 1, bags: 1, models: 1, other: 2 },
      scripts: 2, xmlUi: true,
    });
  });

  it('fit the table into the view Stoliki opens on', () => {
    expect(tableFrame([])).toEqual({ px: 100, cx: 950, cy: 500 });
    const frame = tableFrame([{ x: -30, z: -20 }, { x: 30, z: 20 }]);
    expect(frame.px).toBe(50);
    expect(frame.cx + -30 * frame.px).toBeGreaterThanOrEqual(-600);
  });

  it('turn card sheets into one component per layout and back, with a row and a cropping layer per card', () => {
    const { project } = imported();
    const cards = project.components.filter(item => item.kind === 'card');
    expect(cards).toHaveLength(1);
    const [card] = cards;
    expect(card.name).toBe('Treasure');
    expect(card.rows.map(row => [row.name, row.cell])).toEqual([['Gold', '0'], ['Silver', '1'], ['Bronze', '2'], ['Map piece', '3']]);
    expect(card.rows[0].face).toBe('https://steamusercontent-a.akamaihd.net/ugc/111/FACES/');
    expect(card.back[0].text).toBe('https://steamusercontent-a.akamaihd.net/ugc/222/BACK/');
    expect(card.csv.split('\n')[0]).toBe('name,description,face,cell,card_id');
    // Each cell's layer shows the sheet at twice the card's size, moved so that cell fills the card.
    const cell3 = card.front.find(node => node.name === 'Face cell 3')!;
    expect(cell3).toMatchObject({ type: 'image', text: '{{face}}', bindings: { visible: visibleWhen('cell', '3') }, imageScaleX: 2, imageScaleY: 2, imageFit: 'stretch' });
    expect(cell3.imageOffsetX).toBeCloseTo(-card.width / 2);
    expect(cell3.imageOffsetY).toBeCloseTo(-card.height / 2);
    expect(card.front).toHaveLength(4);
  });

  it('lay out the table: decks as stacks, held cards, locks, rotation, dice faces, bags and placeholders', () => {
    const { project } = imported();
    const deck = project.instances.filter(item => item.stack === 'tts-d00001');
    // TTS lists a deck from the top; the first card listed ends up on top, face down.
    expect(deck.sort((a, b) => a.order - b.order).map(item => item.id)).toEqual(['tts-c00003', 'tts-c00002', 'tts-c00001']);
    expect(deck.every(item => item.flipped && item.x === deck[0].x)).toBe(true);
    // Named decks and bags are empty pieces at the top level, holding their pieces.
    const empties = project.instances.filter(item => item.empty).sort((a, b) => a.id.localeCompare(b.id));
    expect(empties.map(item => [item.id, item.empty!.name, item.parent])).toEqual([['tts-group-1', 'Deck: Treasure', undefined], ['tts-group-2', 'Bag: Coins', undefined]]);
    expect(deck.every(item => item.parent === 'tts-group-1')).toBe(true);
    const held = byId(project, 'tts-c00010');
    expect(held).toMatchObject({ holder: 'tts-seat-white', stack: null });
    const faceUp = byId(project, 'tts-c00011');
    expect(faceUp).toMatchObject({ flipped: false, rotation: -90 });
    expect(byId(project, 'tts-b00001')).toMatchObject({ locked: true, rotation: 0 });
    expect(project.instances[0].id).toBe('tts-b00001');
    const die = byId(project, 'tts-e00001');
    expect(componentOf(project, die).rows[die.row]).toEqual({ value: '3', face: '3' });
    // A standard d6 shows pips: three on its 3 face, in a colour that reads on the die's.
    const pips = componentOf(project, die).front.filter(node => node.name.startsWith('Pip 3.'));
    expect(pips).toHaveLength(3);
    expect(pips[0]).toMatchObject({ type: 'shape', shapeKind: 'ellipse', bindings: { visible: visibleWhen('face', '3') }, fill: '#fbf8ef' });
    // Notecards read upright for the bottom seat at TTS's rotY 0 (other objects at 180).
    expect(byId(project, 'tts-n00001').rotation).toBe(0);
    expect(project.stacks).toEqual([expect.objectContaining({ id: 'tts-g00001', tag: '' })]);
    // A bag's objects lie where the bag is, but keep their own turn, size and side as TTS saved them (the coins: rotY 0,
    // scale 0.3, face up), not the bag's (rotY 180, scale 1).
    const bagged = project.instances.filter(item => item.stack === 'tts-g00001'), bagRecord = project.stacks!.find(record => record.id === 'tts-g00001')!;
    expect(bagged.map(item => [item.flipped, item.rotation, item.x, item.y])).toEqual([[false, 180, bagRecord.x, bagRecord.y], [false, 180, bagRecord.x, bagRecord.y]]);
    expect(bagged.map(item => item.scale)).toEqual([0.3, 0.3]);
    expect(bagged.every(item => item.parent === 'tts-group-2')).toBe(true);
    const food = project.instances.filter(item => item.stack === 'tts-k00001');
    expect(food).toHaveLength(3);
    expect(food[0].scale).toBeCloseTo(0.3);
    expect(componentOf(project, byId(project, 'tts-m00001'))).toMatchObject({ kind: 'token', name: '3D model' });
    expect(componentOf(project, byId(project, 'tts-p00001')).name).toBe('Knight');
    // Tile shape (circle) and its art.
    const tile = componentOf(project, byId(project, 'tts-t00001'));
    expect(tile.front[0]).toMatchObject({ type: 'image', text: 'https://example.com/camp.png' });
    expect(tile.front[0].radius).toBeCloseTo(Math.min(tile.width, tile.height) / 2);
  });

  it('make seats from hand zones, in turn order, with the turn and hands from the save', () => {
    const { project } = imported();
    expect(project.players.map(player => [player.id, player.name, player.color, player.rotation])).toEqual([
      ['tts-seat-white', 'White', '#ffffff', 0], ['tts-seat-red', 'Red', '#da1917', 180]]);
    expect(project.players[0].y).toBeGreaterThan(project.players[1].y);
    expect(project.settings).toMatchObject({ hands: true, turns: true, turn: 1, grid: true, snap: true });
  });

  it('keep the grid, the snap points and the snap points a board carries', () => {
    const { project } = imported();
    expect(project.grids?.map(grid => [grid.id, grid.shape, grid.visible, grid.snap])).toEqual([['tts-grid', 'square', true, true], ['tts-snap-points', 'points', true, true]]);
    const points = project.grids![1].points!;
    expect(points[0].rotation).toBeUndefined();
    expect(points[1].rotation).toBe(90);
    const board = componentOf(project, byId(project, 'tts-b00001'));
    expect(board.grids?.[0].points).toHaveLength(2);
    // A grid a component carries imports hidden (TTS doesn't draw a board's snap points), still taking pieces.
    expect(board.grids?.[0]).toMatchObject({ visible: false, snap: true });
  });


  it('read the grid as saves keep it: snapping flags, line colour and opacity', () => {
    const gridOf = (grid: TtsJson) => importTts({ ...sample(), Grid: { Type: 0, xSize: 2, ySize: 2, PosOffset: { x: 0, y: 1, z: 0 }, ...grid } });
    const flags = { Snapping: false, Offset: false, BothSnapping: false };
    // Offset: snap to the cells' centres, a half cell from the lines; the lines black at 75% unless saved otherwise.
    const centres = gridOf({ ...flags, Lines: true, Offset: true, Color: { r: 1, g: 0, b: 0 }, Opacity: 0.5, ThickLines: true });
    const square = centres.project.grids!.find(grid => grid.id === 'tts-grid')!;
    expect(square).toMatchObject({ visible: true, snap: true, color: '#ff000080' });
    const plain = gridOf({ ...flags, Lines: true, Color: { r: 0, g: 0, b: 0 }, Opacity: 0.75 }).project.grids!.find(grid => grid.id === 'tts-grid')!;
    expect(plain).toMatchObject({ visible: true, snap: false, color: '#000000bf' });
    expect((square.offsetX - plain.offsetX + 100) % 100).toBe(50);
    expect(centres.report.notes.map(note => note.topic)).toContain('Thick grid lines');
    // Snapping to the lines (or both) snaps to their crossings here; snapping alone keeps an invisible grid.
    const toLines = gridOf({ ...flags, Lines: false, Snapping: true });
    expect(toLines.project.grids!.find(grid => grid.id === 'tts-grid')).toMatchObject({ visible: false, snap: true });
    expect(toLines.report.notes.map(note => note.topic)).toContain('Grid snapping');
    expect(gridOf({ ...flags, Lines: false, BothSnapping: true }).project.grids!.find(grid => grid.id === 'tts-grid')).toMatchObject({ snap: true });
    expect(gridOf({ ...flags, Lines: false }).project.grids!.some(grid => grid.id === 'tts-grid')).toBe(false);
  });

  it('place a board\'s snap points on its picture, which spans ±8.35 units both ways before WidthScale stretches it', () => {
    const save = sample();
    save.Table = 'Table_Square';
    const board = (save.ObjectStates as TtsJson[]).find(object => object.GUID === 'b00001')!;
    Object.assign(board, { Transform: { ...(board.Transform as TtsJson), scaleX: 1.3, scaleZ: 1.3 }, CustomImage: { ImageURL: 'https://example.com/board.png', ImageScalar: 1, WidthScale: 2 },
      // A corner, the centre, and a point a quarter of the way in from the right edge and up from the bottom (seen from the bottom seat).
      AttachedSnapPoints: [{ Position: { x: 8.35, y: 0.6, z: -8.35 } }, { Position: { x: 0, y: 0.6, z: 0 } }, { Position: { x: -4.175, y: 0.6, z: 4.175 } }] });
    const { project } = importTts(save, { imageSizes: new Map([['https://example.com/board.png', { width: 2288, height: 1144 }]]) });
    const piece = byId(project, 'tts-b00001'), component = componentOf(project, piece);
    expect(component).toMatchObject({ width: 2288, height: 1144 });
    expect(component.grids![0].points!.map(point => [point.x, point.y])).toEqual([[0, 0], [1144, 572], [1716, 858]]);
    // TTS makes it 16.7 units deep and twice that across (WidthScale), at scale 1.3: 43.42 units, 50 px a unit here.
    expect(piece.scale * component.width).toBeCloseTo(16.7 * 2 * 1.3 * 50, 0);
  });

  it('draw boards bigger on the tables TTS enlarges them on, their snap points still on the picture', () => {
    const boardOn = (table?: string) => {
      const save = sample();
      if (table) save.Table = table; else delete save.Table;
      const board = (save.ObjectStates as TtsJson[]).find(object => object.GUID === 'b00001')!;
      Object.assign(board, { Transform: { ...(board.Transform as TtsJson), scaleX: 1, scaleZ: 1 }, CustomImage: { ImageURL: 'https://example.com/board.png', ImageScalar: 1, WidthScale: 0.82 },
        AttachedSnapPoints: [{ Position: { x: 8.35, y: 0.6, z: -8.35 } }] });
      const { project } = importTts(save, { imageSizes: new Map([['https://example.com/board.png', { width: 3460, height: 4220 }]]) });
      const piece = byId(project, 'tts-b00001'), component = componentOf(project, piece);
      return { deep: piece.scale * component.height, corner: component.grids![0].points!.map(point => [point.x, point.y]) };
    };
    const plain = boardOn('Table_Square');
    expect(plain.deep).toBeCloseTo(16.7 * 50, 0);
    expect(boardOn().deep).toBeCloseTo(plain.deep, 0);
    expect(boardOn('Table_Glass').deep).toBeCloseTo(plain.deep, 0);
    expect(boardOn('Table_Circular').deep).toBeCloseTo(16.7 * 1.2 * 50, 0);
    expect(boardOn('Table_RPG').deep).toBeCloseTo(16.7 * 1.4 * 50, 0);
    // Caverna's supply board, on its custom rectangle: 26.7 units deep, as its tiles' places on it say.
    const custom = boardOn('Table_Custom');
    expect(custom.deep).toBeCloseTo(16.7 * 1.6 * 50, 0);
    expect(custom.corner).toEqual([[0, 0]]);
  });

  it('report what the save has that Stoliki can\'t keep', () => {
    const { report, project } = imported();
    const topics = report.notes.map(note => `${note.level}: ${note.topic}`);
    expect(topics).toEqual(expect.arrayContaining(['unsupported: 3D models', 'approximated: Built-in pieces', 'unsupported: XML UI',
      'unsupported: XML UI calls', 'approximated: Object buttons', 'approximated: Timers', 'approximated: Scripting zones']));
    expect(report.notes.find(note => note.topic === 'Object buttons')!.examples[0]).toMatch(/^TTS objects 1 line \d+ \(createButton\)$/);
    // The red die and the dark knight take their colour, so neither is a coloured object the import couldn't follow.
    expect(report.notes.map(note => note.topic)).not.toContain('Coloured objects');
    // The empty pieces named decks and bags become aren't objects from the save.
    expect(report.imported).toEqual({ components: project.components.length, pieces: project.instances.filter(item => !item.empty).length, seats: 2, scripts: 4 });
    const markdown = reportMarkdown(report, project.name);
    expect(markdown).toContain('## Not supported (left out)');
    expect(markdown).toContain('**3D models**');
  });

  it('size cards and tiles by their (cropped) images, scaling their pieces to TTS\'s sizes', () => {
    const imageSizes = new Map([['https://steamusercontent-a.akamaihd.net/ugc/111/FACES/', { width: 1000, height: 1400 }], ['https://example.com/camp.png', { width: 300, height: 200 }]]);
    const { project } = importTts(sample(), { imageSizes });
    const card = project.components.find(item => item.kind === 'card')!;
    expect([card.width, card.height]).toEqual([500, 700]);
    // A TTS card is about 3.08 units long, 154 px at this table's 50 px per unit.
    expect(byId(project, 'tts-c00011').scale).toBeCloseTo(154 / 700, 3);
    const tile = componentOf(project, byId(project, 'tts-t00001'));
    expect([tile.width, tile.height]).toEqual([300, 200]);
    // A tile is 2 units deep and stretched across to its picture's shape: 3 × 2 units, 150 px across.
    expect(byId(project, 'tts-t00001').scale).toBeCloseTo(150 / 300, 3);
  });

  it('place a tile\'s snap points on its picture, in units of half its depth', () => {
    const save = sample();
    const tile = (save.ObjectStates as TtsJson[]).find(object => object.GUID === 't00001')!;
    // A corner (the top left, seen from the bottom seat), the centre, and halfway to the right edge.
    tile.AttachedSnapPoints = [{ Position: { x: 1.5, y: 0.1, z: -1 } }, { Position: { x: 0, y: 0.1, z: 0 } }, { Position: { x: -0.75, y: 0.1, z: 0 } }];
    const { project } = importTts(save, { imageSizes: new Map([['https://example.com/camp.png', { width: 300, height: 200 }]]) });
    expect(componentOf(project, byId(project, 'tts-t00001')).grids![0].points!.map(point => [point.x, point.y])).toEqual([[0, 0], [150, 100], [225, 100]]);
  });

  it('put a custom table under everything, locked in place and in the order', () => {
    const { project, report } = importTts({ ...sample(), Table: 'Table_Custom', TableURL: 'http://i.imgur.com/table.jpg' }, { imageSizes: new Map([['https://i.imgur.com/table.jpg', { width: 4000, height: 2500 }]]) });
    const table = project.instances[0];
    expect(table).toMatchObject({ locked: true, orderLocked: true, rotation: 0 });
    const component = componentOf(project, table);
    // TTS stretches the picture over its custom rectangle's top, 87.5 × 51.8 units: the component is that shape, as many
    // pixels across as the picture.
    expect(component).toMatchObject({ name: 'Table', kind: 'board', width: 4000, height: 2368 });
    expect(component.front[0]).toMatchObject({ text: 'https://i.imgur.com/table.jpg', width: 4000, height: 2368, imageFit: 'stretch' });
    expect(table.scale).toBeCloseTo(87.5 * 50 / 4000, 3);
    // On the custom square, 52.4 units a side, the same picture is squeezed square.
    const square = importTts({ ...sample(), Table: 'Table_Custom_Square', TableURL: 'http://i.imgur.com/table.jpg' }, { imageSizes: new Map([['https://i.imgur.com/table.jpg', { width: 4000, height: 2500 }]]) }).project;
    expect(componentOf(square, square.instances[0])).toMatchObject({ width: 4000, height: 4000 });
    expect(square.instances[0].scale).toBeCloseTo(52.4 * 50 / 4000, 3);
    // A small picture makes a component big enough that its piece stays within 5 times its size and still covers the table.
    const small = importTts({ ...sample(), Table: 'Table_Custom', TableURL: 'http://i.imgur.com/table.jpg' }, { imageSizes: new Map([['https://i.imgur.com/table.jpg', { width: 800, height: 800 }]]) }).project;
    const smallTable = componentOf(small, small.instances[0]);
    expect(smallTable).toMatchObject({ width: 875 });
    expect(smallTable.height).toBeCloseTo(875 * 51.8 / 87.5, 0);
    expect(small.instances[0].scale * smallTable.width).toBeCloseTo(87.5 * 50, 0);
    // Without the picture's size, the component is the table's size at 1.
    const unmeasured = importTts({ ...sample(), Table: 'Table_Custom', TableURL: 'http://i.imgur.com/table.jpg' }).project;
    expect(componentOf(unmeasured, unmeasured.instances[0])).toMatchObject({ width: 87.5 * 50, height: 51.8 * 50 });
    expect(unmeasured.instances[0].scale).toBe(1);
    // No note about the table.
    expect(report.notes.map(note => note.topic)).not.toContain('Custom table');
    expect(report.notes.map(note => note.topic)).not.toContain('Large pictures');
    // Only pictures beyond the component limit (100,000 pixels a side) make a smaller component.
    const huge = importTts({ ...sample(), Table: 'Table_Custom', TableURL: 'https://example.com/huge.png' }, { imageSizes: new Map([['https://example.com/huge.png', { width: 200_000, height: 100_000 }]]) });
    expect(componentOf(huge.project, huge.project.instances[0])).toMatchObject({ width: 100_000, height: 59_200 });
    expect(huge.report.notes.find(note => note.topic === 'Large pictures')).toMatchObject({ level: 'approximated' });
  });

  it('keep components at their pictures\' pixel size, however small their pieces are on the table', () => {
    const save = sample();
    const tile = (save.ObjectStates as TtsJson[]).find(object => object.GUID === 't00001')!;
    (tile.Transform as TtsJson).scaleX = (tile.Transform as TtsJson).scaleZ = 0.2;
    const { project } = importTts(save, { imageSizes: new Map([['https://example.com/camp.png', { width: 1800, height: 1200 }]]) });
    expect(componentOf(project, byId(project, 'tts-t00001'))).toMatchObject({ width: 1800, height: 1200 });
    // 3 units across (2 deep, at its shape) at 50 px a unit, at TTS's scale 0.2: 30 px of 1800.
    expect(byId(project, 'tts-t00001').scale).toBeCloseTo(30 / 1800, 4);
  });

  it('note objects tinted with a colour of their own, which their art doesn\'t take on', () => {
    const save = sample();
    (save.ObjectStates as TtsJson[]).find(object => object.GUID === 't00001')!.ColorDiffuse = { r: 1, g: 0, b: 0 };
    // Cards come tinted grey by default: that's no colour of their own.
    for (const card of (save.ObjectStates as TtsJson[]).filter(object => object.Name === 'Card')) card.ColorDiffuse = { r: 0.713, g: 0.713, b: 0.713 };
    const { report } = importTts(save);
    expect(report.notes.find(note => note.topic === 'Coloured objects')).toMatchObject({ level: 'approximated', count: 1, examples: ['Camp (t00001): #ff0000'] });
  });

  it('make 3D text one component with a variant per text, in its colour and at its size', () => {
    const save = sample();
    const text = (GUID: string, Text: string, color: number, fontSize: number) => ({ GUID, Name: '3DText', Transform: { posX: 0, posZ: 0, rotX: 90, rotY: 0, rotZ: 0, scaleX: 1, scaleZ: 1 },
      Text: { Text, colorstate: { r: color, g: color, b: color }, fontSize } });
    (save.ObjectStates as unknown[]).push(text('x00001', 'Market', 1, 64), text('x00002', 'Mission 10', 0, 128), text('x00003', 'Market', 1, 64));
    const { project } = importTts(save);
    const components = project.components.filter(item => item.name === '3D text');
    expect(components).toHaveLength(1);
    const [component] = components;
    expect(component.rows).toEqual([{ text: 'Market', color: '#ffffff' }, { text: 'Mission 10', color: '#000000' }]);
    expect(component.front.map(node => [node.color, node.bindings?.visible])).toEqual([['#ffffff', visibleWhen('color', '#ffffff')], ['#000000', visibleWhen('color', '#000000')]]);
    expect(byId(project, 'tts-x00002')).toMatchObject({ row: 1, rotation: 0, scale: 2 });
    expect(byId(project, 'tts-x00003').row).toBe(0);
  });

  it('keep a deck in an unnamed bag in the bag\'s group (none), as every piece in a stack shares its group', () => {
    const save = sample();
    const deck = (save.ObjectStates as TtsJson[]).find(object => object.GUID === 'd00001')!;
    (save.ObjectStates as unknown[]).push({ GUID: 'g00003', Name: 'Bag', Transform: { posX: 4, posZ: 4, rotY: 180, scaleX: 1, scaleZ: 1 },
      ContainedObjects: [{ ...deck, GUID: 'd00002', ContainedObjects: (deck.ContainedObjects as TtsJson[]).map(card => ({ ...card, GUID: `${card.GUID}b` })) },
        { GUID: 'k00030', Name: 'Custom_Token', CustomImage: { ImageURL: 'https://example.com/gold.png' } }] });
    const { project } = importTts(save);
    expect(project.instances.filter(item => item.stack === 'tts-g00003').map(item => item.group ?? null)).toEqual([null, null, null, null]);
  });

  it('make the save\'s cover the project\'s icon', () => {
    const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhAH/1RTV0wAAAABJRU5ErkJggg==';
    const { project } = importTts(sample(), { cover: { mime: 'image/png', data, width: 256, height: 128 } });
    const icon = project.components.find(item => item.id === project.icon)!;
    expect(icon).toMatchObject({ name: 'Cover', kind: 'artwork', width: 256, height: 128 });
    const texture = project.components.find(item => item.id === icon.front[0].textureId)!;
    expect(texture).toMatchObject({ kind: 'texture', asset: { mime: 'image/png', data } });
    expect(project.instances.some(piece => piece.componentId === icon.id)).toBe(false);
  });

  it('make the notebook a Notes book in the library, a page per note, long notes over several pages', () => {
    const long = Array.from({ length: 40 }, (_, n) => `[b]Step ${n + 1}[/b]: [FF0000]take[-] a card and pass it on to the player on your left.`).join('\n');
    const save = { ...sample(), TabStates: { 0: { title: 'Rules', body: 'Take turns.' }, 1: { title: 'Setup', body: long } } };
    const { project, report } = importTts(save);
    const book = project.components.find(item => item.name === 'Notes')!;
    expect(book).toMatchObject({ kind: 'book' });
    expect(book.rows.map(row => [row.page, row.title])).toEqual([['1', 'Notes'], ['2', 'Rules'], ['3', 'Setup (1/2)'], ['4', 'Setup (2/2)']]);
    expect(book.rows[2].text).toMatch(/^Step 1: take a card/);
    // It stays in the library: no piece, popup or script.
    expect(project.instances.some(piece => piece.componentId === book.id)).toBe(false);
    expect(project.popups).toBeUndefined();
    expect(project.scripts!.map(script => script.name)).not.toContain('TTS notes');
    expect(report.notes.find(note => note.topic === 'Notes')).toMatchObject({ level: 'approximated', area: 'table' });
  });

  it('crop custom dice faces out of their texture', () => {
    const save = sample();
    const die = { GUID: 'e00002', Name: 'Custom_Dice', Transform: { posX: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, scaleX: 1, scaleZ: 1 },
      CustomImage: { ImageURL: 'https://example.com/d6.png', CustomDice: { Type: 1 } }, RotationValues: ['1', '2', '3', '4', '5', '6'].map(Value => ({ Value, Rotation: { x: 0, y: 0, z: 0 } })) };
    (save.ObjectStates as unknown[]).push(die);
    const { project } = importTts(save);
    const component = componentOf(project, byId(project, 'tts-e00002'));
    expect(component.rows).toEqual(['1', '2', '3', '4', '5', '6'].map((value, index) => ({ value, face: String(index + 1) })));
    expect(component.front).toHaveLength(6);
    // Face 1 sits upside down in the template's bottom-left cell.
    const one = component.front[0];
    expect(one).toMatchObject({ type: 'image', text: 'https://example.com/d6.png', bindings: { visible: visibleWhen('face', '1') }, imageRotation: 180 });
    expect(one.imageScaleX).toBeCloseTo(1 / 0.32, 2);
    expect(one.imageOffsetX).toBeCloseTo((1 / 6 - 0.5) * component.width / 0.32, 0);
    expect(one.imageOffsetY).toBeCloseTo((5 / 6 - 0.5) * component.height / 0.32, 0);
  });

  it('turn bags into bags, and infinite bags into bags handing out their object', () => {
    const save = sample();
    (save.ObjectStates as unknown[]).push({ GUID: 'g00002', Name: 'Infinite_Bag', Nickname: 'Gold mine', Transform: { posX: 2, posZ: 6, rotY: 180, scaleX: 1, scaleZ: 1 },
      ContainedObjects: [{ GUID: 'k00020', Name: 'Custom_Token', Nickname: 'Gold', CustomImage: { ImageURL: 'https://example.com/gold.png' } }] });
    const { project } = importTts(save);
    const coins = project.stacks!.find(record => record.id === 'tts-g00001')!;
    expect(project.components.find(item => item.id === coins.bag)).toMatchObject({ kind: 'bag', name: 'Coins' });
    expect(project.instances.filter(item => item.stack === coins.id)).toHaveLength(2);
    const mine = project.stacks!.find(record => record.id === 'tts-g00002')!;
    const bag = project.components.find(item => item.id === mine.bag)!;
    const gold = project.instances.find(item => item.id === 'tts-k00020')!;
    expect(gold.stack).toBe(mine.id);
    expect(bag).toMatchObject({ kind: 'bag', name: 'Gold mine', bag: { infinite: { componentId: gold.componentId, row: gold.row } } });
    // Taking the gold leaves another.
    const taken = applyCommand(project, { type: 'extractMove', id: gold.id, x: 0, y: 0 }, 'tts-seat-white');
    expect(taken.instances.filter(item => item.stack === mine.id && item.componentId === gold.componentId)).toHaveLength(1);
  });

  it('make what a bag holds stackable, since bags (like stacks) hold stackable pieces only', () => {
    const save = sample();
    const wonder = (GUID: string, url: string) => ({ GUID, Name: 'Custom_Tile', Nickname: GUID, CustomImage: { ImageURL: url, CustomTile: { Type: 0, Stackable: false, Stretch: true } } });
    (save.ObjectStates as unknown[]).push({ GUID: 'g00004', Name: 'Bag', Nickname: 'Wonders', Transform: { posX: 6, posZ: -6, rotY: 180, scaleX: 1, scaleZ: 1 },
      ContainedObjects: [wonder('w00001', 'https://example.com/gizah.png'), wonder('w00002', 'https://example.com/rhodos.png')] });
    const { project } = importTts(save);
    const inBag = project.instances.filter(item => item.stack === 'tts-g00004');
    expect(inBag).toHaveLength(2);
    expect(inBag.every(item => componentOf(project, item).stackable)).toBe(true);
  });

  it('make custom models 3D models in the library and tokens showing them from above and below, as they lay', () => {
    const save = sample();
    // A 4 × 1 × 2 box: from above it's twice as wide as it's deep.
    const BOX = 'v -2 0 -1\nv 2 0 -1\nv 2 1 1\nv -2 1 1\nf 1 2 3 4\n';
    const ship = (save.ObjectStates as TtsJson[]).find(object => object.GUID === 'm00001')!;
    ship.CustomMesh = { ...ship.CustomMesh as TtsJson, MaterialIndex: 2 };
    const copy = (GUID: string, rotX: number, rotZ: number) => ({ ...ship, GUID, Transform: { ...ship.Transform as TtsJson, rotX, rotZ } });
    // Upside down, tipped forward (settled a little off 90°), and turned over again: two more tilts.
    (save.ObjectStates as TtsJson[]).push(copy('m00002', 0, 180), copy('m00003', 90.4, 0), copy('m00004', 359.2, 180.6));
    const { project, report, views } = importTts(save, { now: 0, meshes: new Map([['https://example.com/ship.obj', BOX]]) });
    const models = project.components.filter(item => item.kind === 'model');
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({ name: 'Ship model', asset: { name: 'Ship model.obj', mime: 'model/obj', data: Buffer.from(BOX).toString('base64') },
      model: { url: 'https://example.com/ship.obj', materials: [{ name: '', color: '#ffffff', texture: 'https://example.com/ship.png', roughness: 0.35, metalness: 0.7 }], snapshots: [] } });
    const level = byId(project, 'tts-m00001'), upsideDown = byId(project, 'tts-m00002'), tipped = byId(project, 'tts-m00003');
    const token = componentOf(project, level);
    expect(token).toMatchObject({ kind: 'token', name: 'Ship', flippable: true,
      front: [expect.objectContaining({ type: 'image', textureId: models[0].id, snapshot: 'Top', imageFit: 'contain' })],
      back: [expect.objectContaining({ type: 'image', textureId: models[0].id, snapshot: 'Bottom' })] });
    expect(token.width / token.height).toBeCloseTo(2);
    // Each tilt is a token of its own; the pictures already show which side is up, so no piece is turned over.
    expect(componentOf(project, upsideDown).front[0].snapshot).toBe('Top (x 0°, z 180°)');
    expect(componentOf(project, byId(project, 'tts-m00004')).id).toBe(componentOf(project, upsideDown).id);
    expect(componentOf(project, tipped).front[0].snapshot).toBe('Top (x 90°, z 0°)');
    expect(componentOf(project, tipped).width / componentOf(project, tipped).height).toBeCloseTo(4);
    expect([level, upsideDown, tipped].map(piece => piece.flipped)).toEqual([false, false, false]);
    // On the table it's TTS's size: the box is 4 units across.
    const px = tableFrame((sample().ObjectStates as TtsJson[]).filter(object => ttsKind(String(object.Name)) !== 'zone')
      .map(object => ({ x: Number((object.Transform as TtsJson | undefined)?.posX ?? 0), z: Number((object.Transform as TtsJson | undefined)?.posZ ?? 0) }))).px;
    expect(token.width * level.scale).toBeCloseTo(4 * px, 0);
    // The pictures to take: above and below for each tilt, turned as ttsView has it.
    expect(views.map(view => view.snapshot)).toEqual(['Top', 'Bottom', 'Top (x 0°, z 180°)', 'Bottom (x 0°, z 180°)', 'Top (x 90°, z 0°)', 'Bottom (x 90°, z 0°)']);
    expect(views[0]).toMatchObject({ componentId: models[0].id, mesh: 'https://example.com/ship.obj', rotation: quaternionOf(ttsView(0, 0, 'top')) });
    expect(views.every(view => view.longSide >= 256 && view.longSide <= 1024)).toBe(true);
    const topics = report.notes.map(note => `${note.level}: ${note.topic}`);
    expect(topics).toContain('approximated: 3D models');
    expect(topics).not.toContain('unsupported: 3D models');
    expect(ttsModelUrls(save)).toEqual({ meshes: [{ original: 'https://example.com/ship.obj', url: 'https://example.com/ship.obj' }], textures: [{ original: 'https://example.com/ship.png', url: 'https://example.com/ship.png' }], bundles: [] });
  });

  it('read meshes too large to import from their address, and keep placeholders for models without a mesh', () => {
    const save = sample();
    const huge = `v -2 0 -1\nv 2 1 1\n${'v 1 0.5 0\n'.repeat(560_000)}`;
    (save.ObjectStates as TtsJson[]).push({ GUID: 'm00009', Name: 'Custom_Model', Nickname: 'Castle', Transform: { posX: 4, posZ: 4, rotY: 180, scaleX: 1, scaleZ: 1 },
      CustomMesh: { MeshURL: 'file:///C:/models/castle.obj' } });
    const { project, report } = importTts(save, { now: 0, meshes: new Map([['https://example.com/ship.obj', huge], ['file:///C:/models/castle.obj', huge]]) });
    const ship = project.components.find(item => item.kind === 'model')!;
    expect(ship.asset).toBeUndefined();
    expect(ship.model?.url).toBe('https://example.com/ship.obj');
    expect(report.notes.map(note => note.topic)).toContain('Large 3D models');
    // A mesh at a file path can't be read again later, so too large to import it stays a placeholder.
    expect(componentOf(project, byId(project, 'tts-m00009'))).toMatchObject({ kind: 'token', name: '3D model' });
    expect(report.notes.find(note => note.level === 'unsupported' && note.topic === '3D models')?.examples).toEqual(['Castle (m00009)']);
    // That mesh was read, so it isn't one to fetch by opening the mod in TTS.
    expect(report.notes.find(note => note.topic === 'Open the mod in Tabletop Simulator first')?.examples ?? []).not.toContain('Castle (m00009)');
  });

  it('say to open the mod in TTS first when models\' meshes weren\'t cached and their hosts don\'t let other sites download them', () => {
    const save = sample();
    (save.ObjectStates as TtsJson[]).push(
      { GUID: 'p00001', Name: 'Custom_Model', Nickname: 'Dwarf', Transform: { posX: 4, posZ: 4, scaleX: 1, scaleZ: 1 }, CustomMesh: { MeshURL: 'https://pastebin.com/raw/xAbABVf9' } },
      { GUID: 'p00002', Name: 'Custom_Model', Nickname: 'Dog', Transform: { posX: 5, posZ: 4, scaleX: 1, scaleZ: 1 }, CustomMesh: { MeshURL: 'https://pastebin.com/raw/R39hZSSZ' } });
    const { report } = importTts(save, { now: 0, meshes: new Map([['https://example.com/ship.obj', 'v 0 0 0\nv 1 1 1\nv 1 0 1\nf 1 2 3\n']]) });
    const note = report.notes.find(item => item.topic === 'Open the mod in Tabletop Simulator first')!;
    expect(note).toMatchObject({ level: 'unsupported', count: 2, examples: ['Dwarf (p00001)', 'Dog (p00002)'] });
    expect(note.detail).toContain('their host, pastebin.com, doesn\'t let other sites download them');
    expect(note.detail).toContain('Open the mod in Tabletop Simulator once');
  });

  it('make asset bundles 3D models with their materials\' textures, and tokens showing them from above and below', () => {
    const save = sample();
    const BUNDLE = 'http://cloud-3.steamusercontent.com/ugc/5/PAWN/', url = 'https://steamusercontent-a.akamaihd.net/ugc/5/PAWN/';
    (save.ObjectStates as TtsJson[]).push({ GUID: 'a00001', Name: 'Custom_Assetbundle', Transform: { posX: 3, posZ: -3, rotY: 180, scaleX: 1, scaleY: 1, scaleZ: 1 },
      CustomAssetbundle: { AssetbundleURL: BUNDLE, TypeIndex: 0 } });
    expect(ttsModelUrls(save).bundles).toEqual([{ original: BUNDLE, url }]);
    const model = unityModel(pawnBundle());
    const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhAH/1RTV0wAAAABJRU5ErkJggg==';
    const bundles = new Map([[url, { name: model.name, obj: model.obj, notes: ['Its lights were left out.'],
      materials: model.materials.map(({ picture: _, ...material }) => ({ ...material, texture: { name: 'Wood grain', mime: 'image/png' as const, data: PNG, width: 1, height: 1 } })) }]]);
    const { project, report, views } = importTts(save, { now: 0, bundles });
    const pawn = project.components.find(item => item.kind === 'model')!;
    const texture = project.components.find(item => item.kind === 'texture' && item.name === 'Wood grain')!;
    expect(pawn).toMatchObject({ name: 'Pawn model', asset: { mime: 'model/obj' }, model: { url, materials: [{ name: 'Wood', color: '#ff8000', texture: texture.id, metalness: 0.25, roughness: 0.25 }] } });
    expect(texture.asset).toMatchObject({ name: 'Wood grain.png', mime: 'image/png', data: PNG });
    expect(componentOf(project, byId(project, 'tts-a00001'))).toMatchObject({ kind: 'token', name: '3D model', front: [expect.objectContaining({ textureId: pawn.id, snapshot: 'Top' })] });
    expect(views.filter(view => view.componentId === pawn.id).map(view => [view.snapshot, view.mesh])).toEqual([['Top', url], ['Bottom', url]]);
    // What the bundle held that didn't come along is listed with it.
    expect(report.notes.find(item => item.topic === 'Asset bundles')).toMatchObject({ level: 'approximated', examples: ['Custom_Assetbundle (a00001): Its lights were left out.'] });
    // Without the bundle it stays a placeholder.
    const without = importTts(save, { now: 0 }).project;
    expect(componentOf(without, byId(without, 'tts-a00001'))).toMatchObject({ kind: 'token', name: '3D model', front: [expect.objectContaining({ type: 'shape' }), expect.anything()] });
    // Another bundle with the same texture (as a set's tiles share theirs) uses the same texture component.
    const OTHER = 'http://cloud-3.steamusercontent.com/ugc/6/ROOK/';
    (save.ObjectStates as TtsJson[]).push({ GUID: 'a00002', Name: 'Custom_Assetbundle', Transform: { posX: 6, posZ: -3, scaleX: 1, scaleY: 1, scaleZ: 1 },
      CustomAssetbundle: { AssetbundleURL: OTHER, TypeIndex: 0 } });
    bundles.set('https://steamusercontent-a.akamaihd.net/ugc/6/ROOK/', { ...bundles.get(url)!, name: 'Rook' });
    const shared = importTts(save, { now: 0, bundles }).project;
    const textures = shared.components.filter(item => item.kind === 'texture');
    expect(textures.map(item => item.name)).toEqual(['Wood grain']);
    expect(shared.components.filter(item => item.kind === 'model').map(item => [item.name, item.model!.materials[0].texture])).toEqual([['Pawn model', textures[0].id], ['Rook model', textures[0].id]]);
  });

  it('leave room for bundles\' textures before linked meshes, which the designer can read again from their address', () => {
    const save = sample();
    const MiB = 1024 * 1024;
    const model = unityModel(pawnBundle());
    // Pawn's mesh takes 4.5 of the 8 MiB and Knight's would take 3 more, but Rook's texture (1 MiB) comes later: Knight's
    // mesh leaves room for it and is linked instead (the other way round, the texture would be left out).
    const bundle = (name: string, meshMiB: number, texture: string) => ({ name, obj: `${model.obj}# ${'x'.repeat(Math.round(meshMiB * MiB))}\n`, notes: [],
      materials: model.materials.map(({ picture: _, ...material }) => ({ ...material, texture: { name: `${name} wood`, mime: 'image/png' as const, data: texture, width: 1, height: 1 } })) });
    const address = (path: string) => `https://steamusercontent-a.akamaihd.net/ugc/${path}/`;
    const bundles = new Map([
      [address('5/PAWN'), bundle('Pawn', 4.5, 'iVBORw0K')],
      [address('6/KNIGHT'), bundle('Knight', 3, 'iVBORw0KAAAA')],
      [address('7/ROOK'), bundle('Rook', 0, `iVBORw0K${'A'.repeat(Math.round(MiB / 3) * 4 - 8)}`)],
    ]);
    ['5/PAWN', '6/KNIGHT', '7/ROOK'].forEach((path, n) => (save.ObjectStates as TtsJson[]).push({ GUID: `a0000${n + 1}`, Name: 'Custom_Assetbundle',
      Transform: { posX: 3 * n, posZ: -3, scaleX: 1, scaleY: 1, scaleZ: 1 }, CustomAssetbundle: { AssetbundleURL: `http://cloud-3.steamusercontent.com/ugc/${path}/`, TypeIndex: 0 } }));
    const { project, report } = importTts(save, { now: 0, bundles });
    const models = project.components.filter(item => item.kind === 'model');
    const textures = project.components.filter(item => item.kind === 'texture');
    expect(models.map(item => [item.name, !!item.asset, item.model!.url])).toEqual([['Pawn model', true, address('5/PAWN')], ['Knight model', false, address('6/KNIGHT')], ['Rook model', true, address('7/ROOK')]]);
    expect(textures.map(item => item.name)).toEqual(['Pawn wood', 'Knight wood', 'Rook wood']);
    expect(models.map(item => item.model!.materials[0].texture)).toEqual(textures.map(item => item.id));
    expect(report.notes.find(item => item.topic === 'Large 3D models')?.examples).toEqual(['Custom_Assetbundle (a00002)']);
    expect(report.notes.find(item => item.topic === 'Model textures')).toBeUndefined();
  });

  it('keep the components of big mods (hundreds of distinct pieces), up to a project\'s 2,000', () => {
    const token = (n: number) => ({ GUID: `t${n}`, Name: 'Custom_Token', Nickname: `Token ${n}`, CustomImage: { ImageURL: `https://example.com/token-${n}.png` } });
    const big = importTts({ SaveName: 'Big', ObjectStates: Array.from({ length: 600 }, (_, n) => token(n)) }, { now: 0 });
    expect(MAX_COMPONENTS).toBe(2000);
    expect(big.project.components).toHaveLength(600);
    expect(big.project.instances).toHaveLength(600);
    expect(big.report.notes.find(item => item.topic === 'Too many components')).toBeUndefined();
    expect(projectSchema.safeParse(big.project).success).toBe(true);
    // Beyond the limit, the others' pieces are left out and the report says so.
    const over = importTts({ SaveName: 'Over', ObjectStates: Array.from({ length: MAX_COMPONENTS + 5 }, (_, n) => token(n)) }, { now: 0 });
    expect(over.project.components).toHaveLength(MAX_COMPONENTS);
    expect(over.report.notes.find(item => item.topic === 'Too many components')?.detail).toContain('at most 2000 components');
  });

  it('keep a global script of 600,000 characters, as big mods have, which a project\'s scripts can hold', () => {
    const LuaScript = `function onLoad() print('loaded') end\n${'padding = 1 -- a long script\n'.repeat(21_000)}`;
    expect(LuaScript.length).toBeGreaterThan(600_000);
    const { project, report } = importTts({ ...sample(), LuaScript }, { now: 0 });
    expect(report.notes.find(item => item.topic === 'Scripts too long')).toBeUndefined();
    expect(project.scripts?.find(script => script.name === 'TTS Global')?.source).toContain('padding = 1 -- a long script');
    expect(projectSchema.safeParse(project).success).toBe(true);
    // Past a script's 1,000,000 characters it's left out, and the report says so.
    const over = importTts({ ...sample(), LuaScript: LuaScript.repeat(2) }, { now: 0 });
    expect(over.report.notes.find(item => item.topic === 'Scripts too long')?.detail).toContain('at most 1,000,000 characters');
  });

  it('import an empty save as a table with one seat', () => {
    const { project, report } = importTts({ SaveName: 'Empty', ObjectStates: [] }, { profile: { name: 'Ada', color: '#123456' } });
    expect(project).toMatchObject({ name: 'Empty', components: [], instances: [], players: [expect.objectContaining({ name: 'Ada', color: '#123456' })] });
    expect(report.notes).toEqual([]);
    expect(project.scripts).toBeUndefined();
  });
});

describe('Tabletop Simulator scripts', () => {
  it('wrap the global and object scripts in the compatibility layer, with events only for what they use', () => {
    const { project } = imported();
    expect(project.scripts!.map(script => script.name)).toEqual(['TTS compatibility', 'TTS Global', 'TTS objects 1', 'TTS events']);
    const events = project.scripts!.find(script => script.name === 'TTS events')!.source;
    expect(events).toContain('function onMove(pieces, player)');
    expect(events).toContain('function onLoad()');
    // The camp's button runs when it's clicked.
    expect(events).toContain('function onClick(piece, player)');
    expect(events).not.toContain('function update(');
    expect(events).not.toContain('function onHover(');
    // Stoliki starts Lua for an event only when a script names its handler: the layer itself names none.
    const layer = project.scripts![0].source;
    expect(SCRIPT_HANDLERS.filter(handler => handler.name !== 'onLoad' && scriptsMention([{ source: layer }], handler.name))).toEqual([]);
    // Tags go to memory only when the scripts read tags (see the next tests).
    expect(project.memory).toEqual({ tts: { notes: ['Notes\nFind the gold before the others do.'], state: { Global: '{"round":2}' } } });
  });

  it('run TTS functions from Stoliki: objects by GUID, dealing, broadcasts, saved state and globals kept between runs', () => {
    let { project } = imported();
    project = applyCommand(project, call('dealTreasure'), 'tts-seat-red');
    expect(log(project).filter(line => line.startsWith('error'))).toEqual([]);
    expect(project.instances.filter(item => item.holder === 'tts-seat-red').map(item => item.id)).toEqual(['tts-c00001']);
    // onLoad ran first, with the saved state (round 2); the UI call did nothing.
    expect(log(project)).toContain('announce: Dealt 1 in round 2');
    expect(project.memory?.tts).toMatchObject({ loaded: true, vars: { Global: { dealt: 1, round: 2 } } });
    project = applyCommand(project, call('dealTreasure'), 'tts-seat-red');
    expect(log(project)).toContain('announce: Dealt 2 in round 2');
    project = applyCommand(project, call('nextRound'), 'tts-seat-red');
    expect(log(project).at(-1)).toBe('info: Round 3');
  });

  it('turn Stoliki events into TTS events, in the global script and the moved object\'s own script', () => {
    let { project } = imported();
    const tile = byId(project, 'tts-t00001');
    project = applyCommand(project, { type: 'transform', ids: [tile.id], dx: 100, dy: 0 }, 'tts-seat-white');
    expect(log(project)).toContain('announce: Camp moved by White');
    // The table fits at 50 px per TTS unit here, so 100 px is 2 units.
    expect(project.memory?.tts).toMatchObject({ vars: { Global: { lastDrop: 'White 4.0 -3.0', round: 2 } } });
    // An object script's own function runs from Stoliki with the piece and the player's colour, as a TTS button would.
    project = applyCommand(project, call('rest', { piece: tile.id }), 'tts-seat-white');
    expect(log(project).at(-1)).toBe('announce: White rests at Camp');
  });

  it('run an object\'s button when the object is clicked, and TTS events for picking up, hovering and changing colour', () => {
    const save = sample();
    save.LuaScript = `${save.LuaScript}
function onObjectPickUp(color, obj) print("picked " .. obj.getGUID() .. " by " .. color) end
function onObjectHover(color, obj) if obj then print("hover " .. obj.getGUID()) end end
function onPlayerChangeColor(color) print("seated " .. color) end
function onObjectLeaveContainer(container, obj) print("left " .. container.getGUID()) end`;
    let { project } = imported(save);
    const events = project.scripts!.find(script => script.name === 'TTS events')!.source;
    for (const name of ['onClick', 'onPickUp', 'onHover', 'onSeat', 'onUnstack']) expect(events).toContain(`function ${name}(`);
    const tile = byId(project, 'tts-t00001');
    project = applyCommand(project, { type: 'interact', event: 'click', ids: [tile.id], seed: 3 }, 'tts-seat-white');
    expect(log(project).filter(line => line.startsWith('error'))).toEqual([]);
    expect(log(project).at(-1)).toBe('announce: White rests at Camp');
    // The buttons the scripts made when they loaded are kept, so the next click finds them too.
    expect(project.memory?.tts).toMatchObject({ buttons: { [tile.id]: [{ fn: 'rest', owner: tile.id, label: 'Rest' }] } });
    project = applyCommand(project, { type: 'interact', event: 'click', ids: [tile.id], seed: 4 }, 'tts-seat-red');
    expect(log(project).at(-1)).toBe('announce: Red rests at Camp');
    project = applyCommand(project, { type: 'interact', event: 'pickUp', ids: [tile.id], seed: 5 }, 'tts-seat-red');
    expect(log(project).at(-1)).toBe('info: picked t00001 by Red');
    project = applyCommand(project, { type: 'interact', event: 'hover', ids: ['tts-b00001'], seed: 6 }, 'tts-seat-red');
    expect(log(project).at(-1)).toBe('info: hover b00001');
    project = applyCommand(project, { type: 'interact', event: 'seat', ids: [], previous: 'tts-seat-red', seed: 7 }, 'tts-seat-white');
    expect(log(project).at(-1)).toBe('info: seated White');
    const top = project.instances.filter(item => item.stack === 'tts-d00001').sort((a, b) => b.order - a.order)[0];
    project = applyCommand(project, { type: 'extractMove', id: top.id, x: 0, y: 0 }, 'tts-seat-white');
    expect(log(project).at(-1)).toBe('info: left d00001');
  });

  it('read MoonSharp\'s != as ~=, outside strings and comments', () => {
    expect(moonSharpToLua('if a != b then print("a != b") end -- != here\nlocal s = [[!=]]')).toBe('if a ~= b then print("a != b") end -- != here\nlocal s = [[!=]]');
    const result = convertTtsScripts({
      global: { id: 'Global', guid: '', name: 'Global', kind: 'Global', lua: 'function f(a) if a != 1 then return 2 end end', state: '', xml: '' },
      objects: [], zones: [], tags: {}, frame: { px: 50, cx: 0, cy: 0 }, facing: 180, seats: {}, components: {}, pieces: [], notebook: [],
    });
    expect(result.scripts[1].source).toContain('if a ~= 1 then');
    expect(result.notes).toEqual([]);
  });

  it('read zones, positions and tags through the TTS API', () => {
    const save = sample();
    save.LuaScript = `function check()
  local zone = getObjectFromGUID("z00001")
  local names = {}
  for _, o in ipairs(zone.getObjects()) do names[#names + 1] = o.getGUID() end
  local board = getObjectFromGUID("b00001")
  local p = board.getPosition()
  local camp = getObjectFromGUID("t00001")
  local deck = getObjectFromGUID("d00001")
  print(table.concat(names, ","), p.x, p.z, camp.hasTag("camp"), deck.getQuantity(), deck.is_face_down, deck.type, Turns.turn_color, Player.Red.steam_name)
  camp.setPosition({ 0, 1, 0 })
  local moved = camp.getPosition()
  print(moved.x, moved.z, camp.getRotation().y)
end`;
    let { project } = imported(save);
    project = applyCommand(project, call('check'), 'tts-seat-white');
    expect(log(project).filter(line => line.startsWith('error'))).toEqual([]);
    const lines = log(project).filter(line => line.startsWith('info'));
    expect(lines.at(-2)).toBe('info: m00001\t0.0\t0.0\ttrue\t3\ttrue\tDeck\tRed\tRed');
    expect(lines.at(-1)).toBe('info: 0.0\t0.0\t180');
  });

  it('find what a script uses that Stoliki can\'t follow, ignoring comments', () => {
    const found = analyzeTtsLua('-- UI.setAttribute in a comment\nfunction onLoad()\n  self.createButton({})\n  UI.setXml("")\n  Physics.cast({})\nend\nfunction onChat() end');
    expect(found.map(item => [item.line, item.topic, item.text])).toEqual([
      [3, 'Object buttons', 'createButton'], [4, 'XML UI calls', 'UI.setXml'], [5, 'Physics', 'Physics.cast'], [7, 'Events Stoliki doesn\'t have', 'onChat']]);
  });

  it('keep scripts that aren\'t Lua 5.3 as comments, and write data as Lua', () => {
    const result = convertTtsScripts({
      global: { id: 'Global', guid: '', name: 'Global', kind: 'Global', lua: '#include rules\nfunction x() end', state: '', xml: '' },
      objects: [], zones: [], tags: {}, frame: { px: 50, cx: 0, cy: 0 }, facing: 180, seats: {}, components: {}, pieces: [], notebook: [],
    });
    expect(result.scripts.map(script => script.name)).toEqual(['TTS compatibility', 'TTS Global', 'TTS events']);
    expect(result.scripts[1].source).toMatch(/kept as a comment because it has #include lines/);
    expect(result.notes[0]).toMatchObject({ level: 'unsupported', topic: 'Scripts that don\'t load' });
    expect(luaLiteral({ a: [1, 'x"\n'], 'b c': true, end: false })).toBe('{ a = { 1, "x\\"\\n" }, ["b c"] = true, ["end"] = false }');
  });
  it('combine attached and jointed objects with the object they hang on', () => {
    const save = sample();
    const token = (GUID: string, posX: number, posZ: number, extra: Record<string, unknown> = {}) => ({ GUID, Name: 'Custom_Token', Nickname: GUID,
      Transform: { posX, posY: 1, posZ, rotX: 0, rotY: 180, rotZ: 0, scaleX: 1, scaleY: 1, scaleZ: 1 }, CustomImage: { ImageURL: `https://example.com/${GUID}.png` }, ...extra });
    // A shield with a badge attached one unit along its own x (turned with it), and a cart joined to a horse.
    (save.ObjectStates as unknown[]).push(token('s00001', 2, 2, { ChildObjects: [{ ...token('s00002', 0, 0), Transform: { posX: 1, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0, scaleX: 1, scaleY: 1, scaleZ: 1 } }] }),
      token('w00001', -4, 2), token('w00002', -5, 2, { JointFixed: { ConnectedBodyGUID: 'w00001' } }));
    const { project, report } = importTts(save);
    const shield = byId(project, 'tts-s00001'), badge = byId(project, 'tts-s00002');
    // The shield holds the badge, combined into one piece with it.
    const family = buildFamily(project.instances);
    expect([shield.combine, shield.parent, badge.parent]).toEqual([true, undefined, shield.id]);
    expect(combinedRootOf(family, badge)).toBe(shield);
    // Turned 180° in TTS, the shield's own +x points the other way on the table: the badge sits on its left.
    expect(badge.x).toBeLessThan(shield.x);
    expect(badge.y).toBeCloseTo(shield.y, 3);
    const horse = byId(project, 'tts-w00001'), cart = byId(project, 'tts-w00002');
    // The cart is joined to the horse, so the horse holds it.
    expect([horse.combine, horse.parent, cart.parent]).toEqual([true, undefined, horse.id]);
    expect(combinedRootOf(family, cart)).toBe(horse);
    expect(report.notes.map(note => note.topic)).toEqual(expect.arrayContaining(['Attached objects', 'Joints']));
    // They move as one.
    const moved = applyCommand(project, { type: 'transform', ids: [shield.id], dx: 30, dy: 0 });
    expect(byId(moved, badge.id).x).toBeCloseTo(badge.x + 30, 4);
  });
});
