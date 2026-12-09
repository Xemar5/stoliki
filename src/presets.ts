/**
 * Predefined components (Add component → Predefined): ready-made bundles of components and script functions, such as a
 * counter or an End turn button, built from shared parts. Every part carries a preset key (`preset` on components and
 * scripts): adding a preset reuses the parts the project already has, restyled or renamed ones included, and adds only
 * what's missing, and the shared Table buttons script gets only the functions it lacks. So nothing is added twice.
 * Pure; App adds what `planPreset` returns. (The PDF book preset reads a file, so App imports it; see src/pdfBook.ts.)
 */
import { makeNode, uid, type Component, type DesignNode, type Project, type Script } from './domain';
import { scriptFunctions } from './scripting';

export type PresetKind = 'counter' | 'end-turn' | 'roll-dice' | 'draw';
type Part = (key: string, make: () => Component) => Component;
type Preset = {
  title: string; description: string;
  /** What it's made of, for its card: each part's preset key, kind and name. */
  parts: { key: string; kind: string; name: string }[];
  build: (part: Part) => Component;
  /** The functions it needs in the Table buttons script. */
  functions: { name: string; source: string }[];
};

export const TABLE_BUTTONS_SCRIPT = { preset: 'table-buttons', name: 'Table buttons' } as const;
const SCRIPT_HEADER = '-- Table buttons: the functions of the predefined buttons (Add component → Predefined).\n'
  + '-- A button runs its function when pressed, with (piece, player, layer name, layer path): the layer is where it was pressed.\n';

// New components, so they don't clip their content to their bounds (see Component.clipContent).
const fixed = { flippable: false, hand: false, hideInHand: false, stackable: false, shufflable: false, stackTag: '', csv: '', rows: [] as Component['rows'], back: [] as DesignNode[], clipContent: false };

/** The rounded plate the predefined buttons sit on: one artwork they all nest, so restyling it restyles them all. */
function buttonPlate(): Component {
  return { ...fixed, id: uid('component'), name: 'Button plate', kind: 'artwork', preset: 'button-plate', width: 170, height: 56, color: 'transparent', front: [
    // Its edge is an inside stroke, so the plate stays within its box.
    makeNode('shape', { name: 'Plate', x: 0, y: 0, width: 170, height: 56, fill: '#365d46', stroke: '#24413a', strokeWidth: 2, strokeAlign: 'inside', radius: 14 }),
    makeNode('shape', { name: 'Shine', x: 8, y: 5, width: 154, height: 16, fill: '#ffffff', opacity: .12, radius: 8 }),
  ] };
}
const plateLayer = (plate: Component, width: number, height: number) => makeNode('component', { name: 'Plate', componentId: plate.id, x: 0, y: 0, width, height, fill: 'transparent' });
const label = (text: string, values: Partial<DesignNode> = {}) =>
  makeNode('text', { name: 'Label', x: 0, y: 0, width: 170, height: 56, text, color: '#eef6e2', fontSize: 18, font: 'DM Sans', fontWeight: 600, align: 'center', ...values });

/** A labelled button on the plate that runs one of the Table buttons functions. */
function plateButton(plate: Component, key: string, name: string, text: string, action: string): Component {
  return { ...fixed, id: uid('component'), name, kind: 'button', preset: key, width: 170, height: 56, color: 'transparent', action,
    front: [plateLayer(plate, 170, 56), label(text)] };
}

/** A counter like Tabletop Simulator's: − and + areas around its number, which each counter piece keeps for itself. */
function counter(plate: Component): Component {
  const area = (name: string, x: number, sign: string) => {
    const frame = makeNode('frame', { name, x, y: 7, width: 50, height: 50, fill: '#24413a', radius: 12 });
    return [frame, makeNode('text', { name: `${name} sign`, parent: frame.id, x: 0, y: 0, width: 50, height: 50, text: sign, color: '#eef6e2', fontSize: 30, fontWeight: 600, align: 'center' })];
  };
  return { ...fixed, id: uid('component'), name: 'Counter', kind: 'button', preset: 'counter', width: 210, height: 64, color: 'transparent', action: 'counterPress', front: [
    plateLayer(plate, 210, 64), ...area('Minus', 7, '−'),
    label('0', { name: 'Value', x: 57, width: 96, height: 64, fontSize: 30, fontWeight: 700, bindings: { text: { value: '{{piece.value}}', converters: [{ name: 'default', args: ['0'] }] } } }),
    ...area('Plus', 153, '+'),
  ] };
}

const PLATE = { key: 'button-plate', kind: 'artwork', name: 'Button plate' };
const SCRIPT_PART = { key: TABLE_BUTTONS_SCRIPT.preset, kind: 'script', name: TABLE_BUTTONS_SCRIPT.name };
export const PRESETS: Record<PresetKind, Preset> = {
  counter: {
    title: 'Counter', description: 'A number with − and + to press, like Tabletop Simulator’s counter. Each counter keeps its own.',
    parts: [{ key: 'counter', kind: 'button', name: 'Counter' }, PLATE, SCRIPT_PART],
    build: part => part('counter', () => counter(part('button-plate', buttonPlate))),
    functions: [{ name: 'counterPress', source: `-- Counter: − and + change the number the piece keeps in memory.pieces[piece.id].value (its Value layer shows {{piece.value}}).
function counterPress(piece, player, layer, path)
  local area = path and path[1]
  if area ~= 'Minus' and area ~= 'Plus' then return end
  memory.pieces = memory.pieces or {}
  local own = memory.pieces[piece.id] or {}
  own.value = (tonumber(own.value) or 0) + (area == 'Plus' and 1 or -1)
  memory.pieces[piece.id] = own
end` }],
  },
  'end-turn': {
    title: 'End turn button', description: 'Passes the turn to the next seat when the seat whose turn it is presses it.',
    parts: [{ key: 'end-turn', kind: 'button', name: 'End turn' }, PLATE, SCRIPT_PART],
    build: part => part('end-turn', () => plateButton(part('button-plate', buttonPlate), 'end-turn', 'End turn', 'End turn', 'endTurnPress')),
    functions: [{ name: 'endTurnPress', source: `-- End turn: passes the turn, when it's the turn of the seat that pressed it.
function endTurnPress(piece, player)
  local current = game.currentPlayer()
  if current and player and current.id ~= player.id then
    game.log(player.name .. ' pressed End turn, but it is ' .. current.name .. '’s turn.')
    return
  end
  game.endTurn()
end` }],
  },
  'roll-dice': {
    title: 'Roll dice button', description: 'Rolls every die on the table at once.',
    parts: [{ key: 'roll-dice', kind: 'button', name: 'Roll dice' }, PLATE, SCRIPT_PART],
    build: part => part('roll-dice', () => plateButton(part('button-plate', buttonPlate), 'roll-dice', 'Roll dice', 'Roll dice', 'rollDicePress')),
    functions: [{ name: 'rollDicePress', source: `-- Roll dice: rolls every die on the table.
function rollDicePress(piece, player)
  local dice = game.pieces({ kind = 'dice', holder = false })
  if #dice == 0 then game.log('There are no dice on the table to roll.') return end
  game.roll(dice)
end` }],
  },
  draw: {
    title: 'Draw button', description: 'Draws the top piece of the nearest stack into the hand of whoever presses it.',
    parts: [{ key: 'draw', kind: 'button', name: 'Draw' }, PLATE, SCRIPT_PART],
    build: part => part('draw', () => plateButton(part('button-plate', buttonPlate), 'draw', 'Draw', 'Draw a card', 'drawPress')),
    functions: [{ name: 'drawPress', source: `-- Draw: draws the top of the stack nearest the button into the presser's hand.
function drawPress(piece, player)
  local nearest, best
  for _, stack in ipairs(game.stacks()) do
    if stack.count > 0 then
      local distance = (stack.x - piece.x) ^ 2 + (stack.y - piece.y) ^ 2
      if not best or distance < best then nearest, best = stack, distance end
    end
  end
  if not nearest then game.log('There is no stack to draw from.') return end
  game.draw(nearest.id)
end` }],
  },
};

export type PresetPlan = {
  /** The component to open: the preset's own, new or already in the project. */
  root: string;
  /** Components to add (the parts the project doesn't have yet), nested parts first. */
  components: Component[];
  /** The Table buttons script to save (new, or with the functions it lacked), when it changes. */
  script?: Script;
  /** The names of the parts the project already had, reused. */
  reused: string[];
};

/** What adding a preset takes: its parts the project lacks, reusing (by preset key) every part it already has. */
export function planPreset(project: Project, kind: PresetKind): PresetPlan {
  const preset = PRESETS[kind], components: Component[] = [], reused: string[] = [];
  const part: Part = (key, make) => {
    const existing = project.components.find(component => component.preset === key);
    if (existing) { if (!reused.includes(existing.name)) reused.push(existing.name); return existing; }
    const known = components.find(component => component.preset === key);
    if (known) return known;
    const made = make();
    components.push(made);
    return made;
  };
  const root = preset.build(part);
  const existing = project.scripts?.find(script => script.preset === TABLE_BUTTONS_SCRIPT.preset);
  const defined = scriptFunctions(existing ? [existing] : []);
  const missing = preset.functions.filter(fn => !defined.includes(fn.name));
  let script: Script | undefined;
  if (existing && !missing.length) reused.push(existing.name);
  else if (existing) script = { ...existing, source: `${existing.source.trimEnd()}\n\n${missing.map(fn => fn.source).join('\n\n')}\n` };
  else {
    const taken = new Set((project.scripts ?? []).map(other => other.name.toLowerCase()));
    let name: string = TABLE_BUTTONS_SCRIPT.name;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${TABLE_BUTTONS_SCRIPT.name} ${n}`;
    script = { id: uid('script'), name, preset: TABLE_BUTTONS_SCRIPT.preset, source: `${SCRIPT_HEADER}\n${missing.map(fn => fn.source).join('\n\n')}\n` };
  }
  return { root: root.id, components, script, reused };
}
