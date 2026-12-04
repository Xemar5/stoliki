import { describe, expect, it } from 'vitest';
import { applyCommand, componentSchema, makeInstance, makeNode, memoryAt, type Command, type Component, type Project } from '../src/domain';
import { applyPlaygroundCommand, emptyPlaygroundHistory, undoPlayground } from '../src/playgroundHistory';
import { bindingSourceValue, bindingValue, sourceOf, type Binding } from '../src/bindings';
import { convertBack } from '../src/converters';
import { cleanInput, fieldAt, fieldText, inputProblem, type InputSettings } from '../src/inputFields';
import { template } from '../src/templates';
import { starterTable } from './fixtures';

/** An input field component, its value's text layer bound as given. */
function field(input: InputSettings = {}, binding?: Binding, id = 'field'): Component {
  const component = template('input');
  component.id = id;
  component.input = { ...component.input, ...input };
  const text = component.front.find(node => node.type === 'text')!;
  if (binding) text.bindings = { text: binding };
  return component;
}
/** A table with an input field piece ('name-piece'), and a panel piece ('panel-piece') with that field nested in it. */
function table(component = field(), scripts = ''): Project {
  const project = starterTable();
  const panel = { ...template('card'), id: 'panel', name: 'Panel', front: [makeNode('component', { id: 'slot', componentId: component.id, width: 240, height: 52 })] };
  project.components = [...project.components, component, panel];
  project.instances = [...project.instances, { ...makeInstance(component.id), id: 'name-piece' }, { ...makeInstance(panel.id), id: 'panel-piece' }];
  if (scripts) project.scripts = [{ id: 'rules', name: 'Rules', source: scripts }];
  return project;
}
const input = (value: string, extra: Partial<Extract<Command, { type: 'input' }>> = {}): Command => ({ type: 'input', id: 'name-piece', field: '', value, ...extra });
const piece = (p: Project, id = 'name-piece') => p.instances.find(item => item.id === id)!;

describe('input field values', () => {
  it('keep only what a field accepts, as typed or pasted, and say why a value can’t be submitted', () => {
    expect(cleanInput({}, 'Ada\nLovelace')).toBe('Ada Lovelace');
    expect(cleanInput({ multiline: true }, 'Ada\r\nLovelace')).toBe('Ada\nLovelace');
    expect(cleanInput({ accept: 'integer' }, '1a2-3')).toBe('12-3');
    expect(inputProblem({ accept: 'integer' }, '12-3')).toBe('Type a whole number.');
    expect(inputProblem({ accept: 'integer' }, '-123')).toBeUndefined();
    expect(cleanInput({ accept: 'decimal' }, '3,5 kg')).toBe('3,5');
    expect(inputProblem({ accept: 'decimal' }, '3,5')).toBeUndefined();
    expect(cleanInput({ accept: 'letters' }, 'Zoë 2nd')).toBe('Zoë nd');
    expect(cleanInput({ accept: 'alphanumeric' }, 'R2-D2!')).toBe('R2D2');
    expect(inputProblem({ accept: 'email' }, 'ada@')).toMatch(/email/);
    expect(inputProblem({ accept: 'email' }, 'ada@example.com')).toBeUndefined();
    // Custom: a character set and a pattern; ones that don't compile take anything.
    const code: InputSettings = { accept: 'custom', characters: 'A-Z0-9-', pattern: '[A-Z]{3}-\\d{2}' };
    expect(cleanInput(code, 'abC-12x')).toBe('C-12');
    expect(inputProblem(code, 'AB-12')).toMatch(/\[A-Z\]\{3\}/);
    expect(inputProblem(code, 'ABC-12')).toBeUndefined();
    expect(cleanInput({ accept: 'custom', characters: '[' }, 'any')).toBe('any');
    expect(inputProblem({ accept: 'custom', pattern: '(' }, 'any')).toBeUndefined();
    // Empty always submits; the length counts characters, not UTF-16 units.
    expect(inputProblem({ accept: 'email' }, '')).toBeUndefined();
    expect(cleanInput({ maxLength: 3 }, '🎲🎲🎲🎲')).toBe('🎲🎲🎲');
  });

  it('show the source of a binding, what was typed over a one-way one until the source changes, or their own', () => {
    expect(fieldText(field(), 'own text', undefined)).toBe('own text');
    expect(fieldText(field(), 'own text', { text: 'typed' })).toBe('typed');
    const oneWay = field({}, { value: '{{memory.name}}' });
    expect(fieldText(oneWay, 'Ada', { text: 'Grace', from: 'Ada' })).toBe('Grace');
    expect(fieldText(oneWay, 'Linus', { text: 'Grace', from: 'Ada' })).toBe('Linus');
    expect(fieldText(field({}, { value: '{{memory.name}}', mode: 'twoWay' }), 'Ada', { text: 'stale' })).toBe('Ada');
    expect(fieldText(field({}, { value: '{{memory.name}}', mode: 'oneWayToSource' }), 'layer text', { text: 'typed' })).toBe('typed');
  });

  it('find fields nested in other components by the path of nested component layers', () => {
    const p = table();
    const panel = p.components.find(item => item.id === 'panel')!;
    expect(fieldAt(panel, p.components, 'slot')?.id).toBe('field');
    expect(fieldAt(panel, p.components, '')).toBeUndefined();
    expect(fieldAt(panel, p.components, 'missing')).toBeUndefined();
  });
});

describe('bindings that write back', () => {
  it('write only to one memory or piece placeholder', () => {
    expect(sourceOf({ value: '{{memory.players.2.name}}' })).toEqual(['players', 2, 'name']);
    expect(sourceOf({ value: '{{piece.label}}' }, 'p1')).toEqual(['pieces', 'p1', 'label']);
    expect(sourceOf({ value: 'Hi {{memory.name}}' })).toBeUndefined();
    expect(sourceOf({ value: '{{name}}' })).toBeUndefined();
  });

  it('run their converters backwards, last first, and pass values through those that can’t', () => {
    const binding: Binding = { value: '{{memory.hp}}', converters: [{ name: 'add', args: ['10'] }, { name: 'suffix', args: [' HP'] }], mode: 'twoWay' };
    expect(bindingValue(binding, { 'memory.hp': '5' }).value).toBe('15 HP');
    expect(bindingSourceValue(binding, '42 HP').value).toBe('32');
    expect(convertBack('Yes', [{ name: 'boolText', args: [] }]).value).toBe('true');
    expect(convertBack('XIV', [{ name: 'roman', args: [] }]).value).toBe('14');
    expect(convertBack('50%', [{ name: 'percent', args: [] }]).value).toBe('0.5');
    expect(convertBack('Gold', [{ name: 'map', args: ['g=Gold; s=Silver'] }]).value).toBe('g');
    expect(convertBack('HELLO', [{ name: 'upper', args: [] }]).value).toBe('HELLO');
    // A project's own converter writes back when it reads `back`; one that doesn't passes the value on.
    const double = { name: 'double', source: 'if back then return tonumber(value) / 2 end\nreturn tonumber(value) * 2' };
    const shout = { name: 'shout', source: 'return value .. "!"' };
    expect(convertBack('8', [{ name: 'double', args: [] }], [double]).value).toBe('4');
    expect(convertBack('8!', [{ name: 'shout', args: [] }], [shout]).value).toBe('8!');
    expect(convertBack('8', [{ name: 'gone', args: [] }]).error).toMatch(/gone/);
  });

  it('keep their direction in the schema', () => {
    const component = field({}, { value: '{{memory.name}}', mode: 'oneWayToSource' });
    expect(componentSchema.parse(component).front.find(node => node.type === 'text')?.bindings?.text?.mode).toBe('oneWayToSource');
    expect(() => componentSchema.parse(field({}, { value: '{{memory.name}}', mode: 'sideways' as never }))).toThrow();
  });
});

describe('typing into input fields', () => {
  it('keeps the value on the piece, only in characters the field takes, and checks it on submit', () => {
    let p = applyCommand(table(field({ accept: 'integer' })), input('12'));
    expect(piece(p).inputs).toEqual({ '': { text: '12' } });
    expect(() => applyCommand(p, input('12a'))).toThrow(/characters/);
    expect(() => applyCommand(p, input('1-2', { submit: true }))).toThrow('Type a whole number.');
    p = applyCommand(p, input('', { clear: true }));
    expect(piece(p).inputs).toBeUndefined();
    // Into a field nested in another piece, by its path.
    p = applyCommand(p, { type: 'input', id: 'panel-piece', field: 'slot', value: '7' });
    expect(piece(p, 'panel-piece').inputs).toEqual({ slot: { text: '7' } });
    expect(() => applyCommand(p, { type: 'input', id: 'panel-piece', field: 'nowhere', value: '7' })).toThrow(/no longer there/);
  });

  it('writes two-way and to-source fields to memory through their converters, as numbers where they are numbers', () => {
    const twoWay = table(field({ accept: 'integer' }, { value: '{{memory.score}}', converters: [{ name: 'suffix', args: [' pts'] }], mode: 'twoWay' }));
    let p = applyCommand(twoWay, input('42 pts'.replace(' pts', '')));
    expect(memoryAt(p.memory, ['score'])).toBe(42);
    expect(piece(p).inputs).toBeUndefined();
    p = applyCommand(p, input(''));
    expect(memoryAt(p.memory, ['score'])).toBeUndefined();
    // To source: memory gets it, and the piece keeps what was typed (its layer doesn't show the source).
    const toSource = table(field({}, { value: '{{piece.nickname}}', mode: 'oneWayToSource' }));
    p = applyCommand(toSource, input('Ada'));
    expect(memoryAt(p.memory, ['pieces', 'name-piece', 'nickname'])).toBe('Ada');
    expect(piece(p).inputs).toEqual({ '': { text: 'Ada' } });
    // One way: nothing goes back.
    p = applyCommand(table(field({}, { value: '{{memory.name}}' })), input('Ada', { from: 'Grace' }));
    expect(p.memory?.name).toBeUndefined();
    expect(piece(p).inputs).toEqual({ '': { text: 'Ada', from: 'Grace' } });
  });

  it('makes a live edit one undo step back to the value from before, and drops an edit that changed nothing', () => {
    const before = applyCommand(table(), input('Grace'));
    const run = (state: { project: Project; history: ReturnType<typeof emptyPlaygroundHistory> }, command: Command) =>
      applyPlaygroundCommand(state.project, state.history, command, 'player-1');
    let state = { project: before, history: emptyPlaygroundHistory() };
    for (const value of ['A', 'Ad', 'Ada']) state = run(state, input(value, { open: true }));
    expect(state.history.entries).toHaveLength(1);
    expect(state.history.entries[0].open).toBeTruthy();
    // Submitting closes it; the next edit is a step of its own.
    state = run(state, input('Ada', { submit: true }));
    expect(state.history.entries).toHaveLength(1);
    expect(state.history.entries[0].open).toBeFalsy();
    expect(piece(state.project).inputs?.['']?.text).toBe('Ada');
    expect(piece(undoPlayground(state.project, state.history).project).inputs?.['']?.text).toBe('Grace');
    // Typing and then Escape (putting the value back) leaves no step behind.
    state = run(state, input('Adx', { open: true }));
    state = run(state, input('Ada'));
    expect(state.history.entries).toHaveLength(1);
    // A delayed field's submit is one step too.
    state = run(state, input('Linus', { submit: true }));
    expect(state.history.entries).toHaveLength(2);
    expect(piece(undoPlayground(state.project, state.history).project).inputs?.['']?.text).toBe('Ada');
  });

  it('tells scripts: onInput on each change, the field’s action on submit, and piece.input', () => {
    const component = { ...field(), action: 'named' };
    const p = table(component, `
      function onInput(piece, player, value, field) memory.heard = (memory.heard or "") .. value .. "|" .. field .. ";" end
      function named(piece, player, value, field) memory.named = player.name .. ":" .. value .. ":" .. piece.input end
      function rename() game.setInput(game.pieces({ component = "Input field" })[1], "Set by script") end`);
    let next = applyCommand(p, input('Ad', { open: true }), 'player-1');
    next = applyCommand(next, input('Ada', { submit: true }), 'player-1');
    expect(next.memory?.heard).toBe('Ad|;Ada|;');
    expect(next.memory?.named).toBe('Player 1:Ada:Ada');
    // Nothing changed: no onInput (the submit still runs the action).
    next = applyCommand(next, input('Ada', { submit: true }), 'player-1');
    expect(next.memory?.heard).toBe('Ad|;Ada|;');
    next = applyCommand(next, { type: 'call', name: 'rename', args: [], seed: 1 });
    expect(piece(next).inputs?.['']?.text).toBe('Set by script');
  });
});
