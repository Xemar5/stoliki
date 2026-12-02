import { describe, expect, it } from 'vitest';
import { BUILT_IN_CONVERTERS, convert, isBuiltInConverter, runCustomConverter, truthy, type ConverterStep } from '../src/converters';
import { applyCommand, projectSchema } from '../src/domain';
import { applyPlaygroundCommand, emptyPlaygroundHistory } from '../src/playgroundHistory';
import { starterTable } from './fixtures';

const run = (value: string, ...steps: [string, ...string[]][]) => convert(value, steps.map(([name, ...args]): ConverterStep => ({ name, args })));
const value = (input: string, ...steps: [string, ...string[]][]) => run(input, ...steps).value;

describe('built-in converters', () => {
  it('format text', () => {
    expect(value('dragon', ['upper'])).toBe('DRAGON');
    expect(value('ANCIENT Dragon', ['lower'])).toBe('ancient dragon');
    expect(value('the red dragon', ['title'])).toBe('The Red Dragon');
    expect(value('  hi  ', ['trim'])).toBe('hi');
    expect(value('5', ['prefix', '$'])).toBe('$5');
    expect(value('', ['prefix', '$'])).toBe('');
    expect(value('12', ['suffix', ' HP'])).toBe('12 HP');
    expect(value('3', ['format', 'Costs {} gold'])).toBe('Costs 3 gold');
    expect(value('a-b-c', ['replace', '-', '+'])).toBe('a+b+c');
    expect(value('A very long card name', ['truncate', '10'])).toBe('A very lo…');
    expect(value(' ', ['default', '—'])).toBe('—');
    expect(value('3', ['repeat', '★'])).toBe('★★★');
    expect(value('héllo', ['length'])).toBe('5');
  });

  it('format numbers the same in every locale', () => {
    expect(value('1234.5', ['number', '2'])).toBe('1,234.50');
    expect(value('1234567', ['number', '0', '.', ','])).toBe('1.234.567');
    expect(value('0.255', ['percent'])).toBe('26%');
    expect(value('42', ['percent', '0', 'no'])).toBe('42%');
    expect(value('2.5', ['round'])).toBe('3');
    expect(value('-2.5', ['round'])).toBe('-3');
    expect(value('3.14159', ['round', '2'])).toBe('3.14');
    expect(value('14', ['clamp', '0', '10'])).toBe('10');
    expect(value('5', ['add', '-2'], ['multiply', '3'])).toBe('9');
    expect(value('5', ['divide', '0'])).toBe('5');
    expect(value('5', ['scale', '0', '10', '0', '200'])).toBe('100');
    expect(value('2', ['signed'])).toBe('+2');
    expect(['1', '2', '3', '4', '11', '12', '13', '22', '101'].map(n => value(n, ['ordinal']))).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '22nd', '101st']);
    expect(value('1994', ['roman'])).toBe('MCMXCIV');
    expect(value('lots', ['round'])).toBe('lots');
  });

  it('answer true or false for visibility and Yes/No text', () => {
    expect(value('Gold', ['equals', 'gold'])).toBe('true');
    expect(value('10', ['equals', '10.0'])).toBe('true');
    expect(value('9', ['greaterThan', '10'])).toBe('false');
    expect(value('10', ['greaterThan', '9'])).toBe('true');
    expect(value('5', ['between', '1', '5'])).toBe('true');
    expect(value('', ['notEmpty'])).toBe('false');
    expect(value('yes', ['not'])).toBe('false');
    expect(value('1', ['boolText', 'Ready', 'Tapped'])).toBe('Ready');
    expect(value('fire', ['map', 'fire=#d9603b; water=#3b7bd9'])).toBe('#d9603b');
    expect(value('earth', ['map', 'fire=#d9603b', '#888'])).toBe('#888');
    expect(value('earth', ['map', 'fire=#d9603b'])).toBe('earth');
    expect(['yes', 'on', '1', 'true', 'visible'].every(truthy)).toBe(true);
    expect(['no', 'off', '0', 'false', '', 'hidden'].some(truthy)).toBe(false);
  });

  it('change colours and pick readable text', () => {
    expect(value('#000000', ['lighten', '50'])).toBe('#808080');
    expect(value('#ffffff', ['darken', '100'])).toBe('#000000');
    expect(value('#ff0000', ['invert'])).toBe('#00ffff');
    expect(value('#ff0000', ['alpha', '0.5'])).toBe('#ff000080');
    expect(value('#ffffff', ['contrastText'])).toBe('#1f2a24');
    expect(value('#101010', ['contrastText'])).toBe('#ffffff');
    expect(value('not a colour', ['darken'])).toBe('not a colour');
  });

  it('pick list items', () => {
    expect(value('red, green, blue', ['item', '2'])).toBe('green');
    expect(value('red, green, blue', ['item', '-1'])).toBe('blue');
    expect(value('a|b', ['count', '|'])).toBe('2');
  });

  it('report an unknown converter and keep running the others', () => {
    const result = run('5', ['nope'], ['add', '1']);
    expect(result).toEqual({ value: '6', error: 'There is no converter called nope.' });
    expect(BUILT_IN_CONVERTERS.every(converter => isBuiltInConverter(converter.name))).toBe(true);
  });
});

describe("a project's own converters", () => {
  it('run Lua with value and args', () => {
    expect(runCustomConverter('return tonumber(value) * 2', '21')).toEqual({ value: '42' });
    expect(runCustomConverter('return value .. args[1] .. select(2, ...)', 'a', ['b'])).toEqual({ value: 'abb' });
    expect(runCustomConverter('return #value > 3', 'long')).toEqual({ value: 'true' });
    expect(runCustomConverter('return nil', 'x')).toEqual({ value: '' });
    expect(runCustomConverter('return string.upper(value):rep(2, "-")', 'ok')).toEqual({ value: 'OK-OK' });
    expect(convert('3', [{ name: 'double', args: [] }, { name: 'suffix', args: [' gold'] }], [{ name: 'double', source: 'return value * 2' }])).toEqual({ value: '6 gold' });
  });

  it('report syntax and runtime errors and keep the value', () => {
    expect(runCustomConverter('return (', '7', [], 'broken')).toMatchObject({ value: '7', error: expect.stringContaining('broken') });
    expect(runCustomConverter('error("no way")', '7', [], 'fails')).toMatchObject({ value: '7', error: expect.stringContaining('no way') });
    expect(runCustomConverter('return {}', '7', [], 'table')).toEqual({ value: '7', error: 'table should return text, a number or true/false.' });
  });

  it('stop endless loops', () => {
    const result = runCustomConverter('while true do end', '1', [], 'spin');
    expect(result.error).toMatch(/spin ran too long/);
    expect(result.value).toBe('1');
  });

  it('have no clock, IO, load or random numbers', () => {
    for (const source of ['return os.time()', 'return io.read()', 'return load("return 1")()', 'return math.random()', 'return require("x")', 'return dofile("x")'])
      expect(runCustomConverter(source, '1', [], 'sandbox').error, source).toBeTruthy();
    expect(runCustomConverter('return math.floor(tonumber(value) / 2)', '9')).toEqual({ value: '4' });
  });

  it('are saved as design changes that refuse built-in and duplicate names', () => {
    const project = starterTable();
    const converter = { id: 'double', name: 'double', source: 'return value * 2' };
    const added = applyCommand(project, { type: 'converter', converter });
    expect(added.converters).toEqual([converter]);
    expect(projectSchema.parse(added).converters).toEqual([converter]);
    expect(applyCommand(added, { type: 'converter', converter: { ...converter, source: 'return value * 3' } }).converters).toEqual([{ ...converter, source: 'return value * 3' }]);
    expect(() => applyCommand(added, { type: 'converter', converter: { id: 'upper', name: 'upper', source: 'return value' } })).toThrow();
    expect(() => applyCommand(added, { type: 'converter', converter: { id: 'other', name: 'Double', source: 'return value' } })).toThrow();
    expect(() => applyCommand(added, { type: 'converter', converter: { id: 'bad', name: 'two words', source: '' } })).toThrow();
    expect(applyCommand(added, { type: 'removeConverter', id: 'double' }).converters).toBeUndefined();
  });

  it("stay out of the playground's undo", () => {
    const history = emptyPlaygroundHistory();
    const result = applyPlaygroundCommand(starterTable(), history, { type: 'converter', converter: { id: 'c', name: 'c', source: 'return value' } });
    expect(result.project.converters).toHaveLength(1);
    expect(result.history.entries).toHaveLength(0);
  });
});
