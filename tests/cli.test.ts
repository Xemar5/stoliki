import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { starterProject } from '../src/templates';
import { linkComponent } from '../src/projectLinks';
import { createPortableZip } from '../src/portable';

let dir: string;
const runner = resolve('node_modules/tsx/dist/cli.mjs');
const cli = resolve('scripts/stoliki.ts');
function run(...args: string[]) {
  return JSON.parse(execFileSync(process.execPath, [runner, cli, ...args], { encoding: 'utf8' }));
}
function fail(...args: string[]) {
  const result = spawnSync(process.execPath, [runner, cli, ...args], { encoding: 'utf8' });
  expect(result.status).not.toBe(0);
  return JSON.parse(result.stderr).error as string;
}
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'stoliki-cli-test-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('agent CLI', () => {
  it('imports portable readonly links and refreshes source edits across an archive', () => {
    const source = { ...starterProject(), id: 'source' };
    const empty = { ...starterProject(), id: 'target', components: [], instances: [] };
    const linked = linkComponent(empty, source, source.components[0].id);
    const file = join(dir, 'workspace.json'), batch = join(dir, 'commands.json'), bundle = join(dir, 'linked.json'), imported = join(dir, 'imported.json');
    writeFileSync(file, createPortableZip({ format: 'tablecraft', version: 1, projects: [source, linked.project] }));
    writeFileSync(batch, JSON.stringify({ type: 'component', component: { ...source.components[0], name: 'Refreshed by CLI' } }));
    run('apply', '--file', file, '--project', source.id, '--commands', batch);
    const target = run('inspect', '--file', file, '--project', 'target');
    expect(target.components.find((c: { id: string }) => c.id === linked.rootId).name).toBe('Refreshed by CLI');
    run('export', '--file', file, '--project', 'target', '--component', linked.rootId, '--out', bundle);
    run('new', '--out', imported);
    run('import', '--file', imported, '--bundle', bundle);
    expect(run('inspect', '--file', imported).components.every((c: { source?: unknown }) => !!c.source)).toBe(true);
  }, 30000);

  it('generates artwork and exposes its kind in help and the component schema', () => {
    const help = execFileSync(process.execPath, [runner, cli, '--help'], { encoding: 'utf8' });
    expect(help).toContain('blank|card|token|board|dice|book|artwork');
    expect(run('schema', '--what', 'component').properties.kind.enum).toContain('artwork');
    const file = join(dir, 'game.json'), data = join(dir, 'artwork.json');
    run('new', '--out', file);
    const artwork = run('generate', '--file', file, '--template', 'artwork', '--name', 'Leaf').component;
    expect(artwork).toMatchObject({ kind: 'artwork', name: 'Leaf', color: 'transparent',
      front: [], back: [], hand: false, flippable: false, stackable: false, shufflable: false });
    writeFileSync(data, JSON.stringify({ width: 320, height: 180 }));
    const custom = run('generate', '--file', file, '--template', 'artwork', '--data', data).component;
    expect(custom).toMatchObject({ kind: 'artwork', width: 320, height: 180 });
    expect(run('validate', '--file', file).valid).toBe(true);
    expect(run('list', '--file', file, '--what', 'components').every((item: { kind: string }) => item.kind === 'artwork')).toBe(true);
  }, 30000);

  it('creates, generates templates, spawns, exports and imports bundles', () => {
    const file = join(dir, 'game.json'), other = join(dir, 'other.json'), bundle = join(dir, 'card.json');
    run('new', '--out', file, '--template', 'blank');
    expect(fail('new', '--out', file)).toMatch(/exist/i);
    const component = run('generate', '--file', file, '--template', 'card').component;
    // A template draws its art in, so it adds just itself.
    expect(run('inspect', '--file', file).components).toHaveLength(1);
    run('spawn', '--file', file, '--component', component.id, '--count', '2');
    expect(run('list', '--file', file, '--what', 'instances')).toHaveLength(2);
    run('export', '--file', file, '--component', component.id, '--out', bundle);
    run('new', '--out', other);
    const imported = run('import', '--file', other, '--bundle', bundle);
    expect(imported.rootId).not.toBe(component.id);
    expect(run('validate', '--file', other).valid).toBe(true);
    expect(run('inspect', '--file', other).components).toHaveLength(imported.components.length);
  }, 30000);

  it('applies batches atomically and supports undo within a batch', () => {
    const file = join(dir, 'game.json'), batch = join(dir, 'commands.json');
    run('new', '--out', file);
    const before = readFileSync(file, 'utf8');
    writeFileSync(batch, JSON.stringify([{ type: 'rename', name: 'changed' }, { type: 'removeComponent', id: 'missing' }]));
    expect(fail('apply', '--file', file, '--commands', batch)).toMatch(/no longer exists/i);
    expect(readFileSync(file, 'utf8')).toBe(before);
    writeFileSync(batch, JSON.stringify([{ type: 'settings', patch: { snap: true } }, { type: 'undo' }]));
    run('apply', '--file', file, '--commands', batch);
    expect(run('inspect', '--file', file).settings.snap).toBe(false);
    writeFileSync(batch, JSON.stringify({ type: 'undo' }));
    expect(fail('apply', '--file', file, '--commands', batch)).toMatch(/nothing to undo/i);
  }, 30000);

  it('creates, renames, nests, moves, combines, lists and ungroups empty pieces', () => {
    const file = join(dir, 'game.json');
    run('new', '--out', file, '--template', 'wildwood');
    // Wildwood has empty pieces of its own; these checks look only at the ones made here.
    const instances: { id: string; stack: string | null; parent?: string }[] = run('list', '--file', file, '--what', 'instances');
    // The boards' empty pieces keep their place in the order, so the loose pieces moved here come from elsewhere.
    const deck = instances.find(i => i.stack === 'starter-deck')!, loose = instances.filter(i => !i.stack && i.parent === 'group-spirits');
    type Empty = { id: string; empty: { name: string }; parent?: string; combine?: true; pieces: string[] };
    const ours = (groups: Empty[]) => groups.filter(group => ['deck', 'outer'].includes(group.id)).map(({ id, empty, parent }) => ({ id, name: empty.name, parent: parent ?? null }));
    const created = run('group', 'create', '--file', file, '--name', 'Deck', '--pieces', deck.id, '--id', 'deck');
    expect(ours(created.groups)).toEqual([{ id: 'deck', name: 'Deck', parent: null }]);
    run('group', 'create', '--file', file, '--pieces', `${loose[0].id}, ${loose[1].id}`, '--groups', 'deck', '--id', 'outer');
    run('group', 'rename', '--file', file, '--group', 'outer', '--name', 'Table');
    const listed: Empty[] = run('list', '--file', file, '--what', 'groups');
    // Listed in table order: each empty piece right under what it holds.
    expect(ours(listed)).toEqual([{ id: 'outer', name: 'Table', parent: null }, { id: 'deck', name: 'Deck', parent: 'outer' }]);
    expect(listed.find(g => g.id === 'outer')!.pieces).toHaveLength(instances.filter(i => i.stack === deck.stack).length + 2);
    const combined: Empty[] = run('group', 'combine', '--file', file, '--group', 'deck').groups;
    expect(combined.find(g => g.id === 'deck')!.combine).toBe(true);
    expect((run('group', 'uncombine', '--file', file, '--group', 'deck').groups as Empty[]).find(g => g.id === 'deck')!.combine).toBeUndefined();
    run('group', 'move', '--file', file, '--groups', 'deck', '--parent', 'root');
    run('group', 'ungroup', '--file', file, '--group', 'outer');
    expect(ours(run('list', '--file', file, '--what', 'groups'))).toEqual([{ id: 'deck', name: 'Deck', parent: null }]);
    // The pieces taken out of it stay on the table, at the top level.
    const out = (run('list', '--file', file, '--what', 'instances') as { id: string; parent?: string }[]).filter(i => i.id === loose[0].id || i.id === loose[1].id);
    expect(out.map(i => i.parent)).toEqual([undefined, undefined]);
    expect(fail('group', 'move', '--file', file, '--groups', 'deck', '--parent', 'missing')).toMatch(/no longer exists/i);
    expect(fail('group', 'rename', '--file', file, '--group', 'deck')).toMatch(/--name is required/);
    expect(fail('group', 'split', '--file', file)).toMatch(/Choose group create/);
    expect(run('validate', '--file', file).valid).toBe(true);
  }, 30000);

  it('creates the ready-to-play games and locks or unlocks pieces, stacks and empty pieces', () => {
    const file = join(dir, 'go.json');
    run('new', '--out', file, '--template', 'go');
    type Row = { id: string; stack: string | null; locked: boolean; parent?: string };
    const instances = () => run('list', '--file', file, '--what', 'instances') as Row[];
    const groups: { id: string; empty: { name: string }; pieces: string[] }[] = run('list', '--file', file, '--what', 'groups');
    // The board sits in its own locked empty piece; each player's stones and bowl in another.
    expect(groups.map(group => group.empty.name)).toEqual(['Board', 'Black stones', 'White stones']);
    const black = groups[1];
    // The bowl is already locked, so only the empty piece and its stones change; a piece brings its whole stack.
    expect(run('lock', '--file', file, '--groups', black.id).locked).toHaveLength(182);
    expect(instances().filter(item => item.id === black.id || item.parent === black.id).every(item => item.locked)).toBe(true);
    const stone = instances().find(item => item.parent === black.id && item.stack)!;
    expect(run('unlock', '--file', file, '--pieces', stone.id).unlocked).toHaveLength(181);
    expect(run('unlock', '--file', file, '--pieces', stone.id).unlocked).toEqual([]);
    expect(fail('lock', '--file', file)).toMatch(/--pieces or --groups/);
    expect(fail('lock', '--file', file, '--groups', 'missing')).toMatch(/does not exist/);
    // --order locks places in the order instead: a stone's whole stack, and with group lock the empty piece itself.
    expect(run('lock', '--file', file, '--pieces', stone.id, '--order')).toMatchObject({ order: true });
    expect((instances() as (Row & { orderLocked?: boolean })[]).filter(item => item.stack === stone.stack).every(item => item.orderLocked && !item.locked)).toBe(true);
    expect(run('group', 'lock', '--file', file, '--group', black.id, '--order').groups.find((group: { id: string }) => group.id === black.id)).toMatchObject({ orderLocked: true });
    // --except and --only choose seats, as the Selection tab does; --hide hides pieces (their whole stacks) instead.
    type Seated = Row & { lockPlayers?: string[]; hidden?: boolean; hidePlayers?: string[] };
    const seats = (run('list', '--file', file, '--what', 'players') as { id: string; name: string }[]);
    run('lock', '--file', file, '--pieces', stone.id, '--except', seats[0].name);
    expect((instances() as Seated[]).find(item => item.id === stone.id)).toMatchObject({ locked: true, lockPlayers: [seats[0].id] });
    expect(run('lock', '--file', file, '--pieces', stone.id, '--hide', '--only', seats[1].id).hidden).toHaveLength(181);
    expect((instances() as Seated[]).filter(item => item.stack === stone.stack).every(item => !item.hidden && item.hidePlayers?.[0] === seats[1].id)).toBe(true);
    expect(run('unlock', '--file', file, '--pieces', stone.id, '--hide').shown).toHaveLength(181);
    expect(run('group', 'lock', '--file', file, '--group', black.id, '--hide', '--except', seats[1].id).groups.find((group: { id: string }) => group.id === black.id))
      .toMatchObject({ hidden: true, hidePlayers: [seats[1].id] });
    expect(fail('lock', '--file', file, '--pieces', stone.id, '--only', 'nobody')).toMatch(/no seat nobody/);
    expect(run('validate', '--file', file).valid).toBe(true);
    const island = join(dir, 'tidewater.json');
    expect(run('new', '--out', island, '--template', 'tidewater', '--name', 'Isles').project).toMatchObject({ name: 'Isles' });
    expect(fail('new', '--out', join(dir, 'other.json'), '--template', 'poker')).toMatch(/Unknown project template/);
  }, 30000);

  it('exposes schemas and rejects invalid flags or untrusted live URLs', () => {
    expect(run('schema', '--what', 'command').oneOf.length).toBeGreaterThan(1);
    expect(fail('schema', '--what', 'command', '--typo', 'x')).toMatch(/unknown option/i);
    expect(fail('live', 'join', '--code', 'TEST', '--uri', 'http://example.com:3000')).toMatch(/require HTTPS/i);
    expect(fail('live', 'join', '--code', 'TEST', '--uri', 'https://user:pass@example.com')).toMatch(/without credentials/i);
  }, 30000);
});
