import { describe, expect, it } from 'vitest';
import { AGENT_TOOLS, AgentError, apiReply, mcpReply, openApiSpec, runAgentTool, type AgentContext, type AgentState, type AgentStep } from '../src/agent';
import { emptyPlaygroundHistory } from '../src/playgroundHistory';
import { blankProject } from '../src/templates';

const context = (): AgentContext => { let n = 0; return { id: prefix => `${prefix}-${++n}`, seed: () => 42 }; };
/** A live room's project: the host has taken the first seat, and the second is empty. */
const room = (): AgentState => {
  const project = blankProject('Test');
  project.players = [{ ...project.players[0], id: 'host', owner: 'abc123' }, { ...project.players[0], id: 'empty', name: 'Player 2', owner: '' }];
  return { project, history: emptyPlaygroundHistory() };
};
const run = (name: string, input: unknown, state: AgentState | undefined, ctx = context()) => runAgentTool(name, input, state, ctx);

describe('AI tools', () => {
  it('describe commands one type at a time, and refuse unknown ones', () => {
    const list = run('get_schema', { what: 'command' }, undefined).result as { types: { type: string; required: string[] }[] };
    expect(list.types.find(item => item.type === 'spawn')).toEqual({ type: 'spawn', required: ['instances'], optional: [] });
    expect(run('get_schema', { what: 'command', type: 'spawn' }, undefined).result).toMatchObject({ type: 'object', properties: { type: { const: 'spawn' } } });
    expect(() => run('get_schema', { what: 'command', type: 'teleport' }, undefined)).toThrow(AgentError);
    // Room tools need the room.
    expect(() => run('get_state', {}, undefined)).toThrow(/connect with the address/);
  });

  it('add a component from a template with CSV variants, spawn a face-down deck of every variant, and say what changed', () => {
    let state = room();
    const added = run('add_component', { template: 'card', name: 'Spell', fields: { csv: 'name,cost\nFire,2\n"Ice, cold",3' } }, state);
    expect(added.result).toMatchObject({ id: 'component-1', name: 'Spell', kind: 'card', rows: [{ name: 'Fire', cost: '2' }, { name: 'Ice, cold', cost: '3' }] });
    state = added.state!;
    const spawned = run('spawn_pieces', { component: 'spell', everyVariant: true, stack: true, faceDown: true, x: 300, y: 200 }, state);
    expect(spawned.result).toMatchObject({ addedPieces: { count: 2 }, stack: 'stack-1' });
    expect(spawned.state!.project.instances.map(item => [item.row, item.stack, item.order, item.flipped, item.x, item.y])).toEqual([[0, 'stack-1', 0, true, 300, 200], [1, 'stack-1', 1, true, 300, 200]]);
    // Table changes are undo steps (design changes aren't, as for players).
    expect(spawned.state!.history.entries).toHaveLength(1);
    const summary = run('get_state', {}, spawned.state).result as { components: unknown[]; pieces: unknown; players: unknown[] };
    expect(summary.components).toEqual([{ id: 'component-1', name: 'Spell', kind: 'card', width: expect.any(Number), height: expect.any(Number), variants: 2, pieces: 2 }]);
    expect(summary.pieces).toEqual({ onTable: 2, inHands: 0, stacks: 1 });
    expect(summary.players).toEqual([expect.objectContaining({ id: 'host', seat: 'taken by a player' }), expect.objectContaining({ id: 'empty', seat: 'empty' })]);
    expect(() => run('add_component', { template: 'card', fields: { csv: 'name,name\na,b' } }, state)).toThrow(/unique/);
  });

  it('write a script and run its functions, failing (and changing nothing) on a script error', () => {
    let state = room();
    const set = run('set_script', { name: 'Rules', source: 'function gain(piece, player, n) memory.gold = (memory.gold or 0) + n; game.log("gold " .. memory.gold) end\nfunction broken() error("nope") end' }, state);
    expect(set.result).toMatchObject({ functions: expect.arrayContaining(['gain', 'broken']), addedScripts: ['Rules'] });
    state = set.state!;
    const called = run('call_function', { name: 'gain', args: [3] }, state);
    expect(called.result).toMatchObject({ memory: { gold: 3 }, scriptLog: ['gold 3'] });
    expect(() => run('call_function', { name: 'broken' }, called.state)).toThrow(/nope/);
    // Setting it again under the same name replaces it.
    expect(run('set_script', { name: 'rules', source: 'function other() end' }, called.state).state!.project.scripts).toHaveLength(1);
  });

  it('apply a batch all or nothing, filling in seeds, and leave players\' seats to them', () => {
    const state = room();
    const piece = { id: 'p1', componentId: 'missing', row: 0, x: 0, y: 0, rotation: 0, scale: 1, flipped: false, holder: null, stack: null, order: 0, locked: false };
    expect(() => run('apply_commands', { commands: [{ type: 'settings', patch: { snap: true } }, { type: 'spawn', instances: [piece] }] }, state)).toThrow(/^Command 2 \(spawn\): /);
    expect(state.project.settings.snap).not.toBe(true);
    expect(() => run('apply_commands', { commands: [{ type: 'teleport' }] }, state)).toThrow(AgentError);
    const ok = run('apply_commands', { commands: [{ type: 'settings', patch: { snap: true } }, { type: 'player', player: { ...state.project.players[1], name: 'Guest' } }] }, state);
    expect(ok.result).toMatchObject({ applied: 2 });
    expect(ok.state!.project.players[1].name).toBe('Guest');
    // Seats players have taken are theirs.
    const refused = (commands: unknown[], actor?: string) => () => run('apply_commands', { commands, actor }, state);
    expect(refused([{ type: 'settings', patch: { snap: true } }], 'host')).toThrow(/belongs to a player/);
    expect(refused([{ type: 'player', player: { ...state.project.players[0], name: 'Mine' } }])).toThrow(/belongs to a player/);
    expect(refused([{ type: 'player', player: { ...state.project.players[1], owner: 'someone' } }])).toThrow(/stay empty/);
    expect(refused([{ type: 'player', player: { ...state.project.players[1], gameMaster: true } }])).toThrow(/game masters/);
    expect(refused([{ type: 'removePlayer', playerId: 'host' }])).toThrow(/belongs to a player/);
    expect(refused([{ type: 'tick', dt: 1, seed: 1 }])).toThrow(/server runs update/);
    // A random command without a seed gets one.
    const scripted = run('set_script', { name: 'R', source: 'function roll() memory.r = 1 end' }, state).state!;
    expect(run('apply_commands', { commands: [{ type: 'call', name: 'roll' }] }, scripted).state!.project.memory).toEqual({ r: 1 });
  });

  it('move a player to an empty seat or out of their seat, outside undo, never changing who is a game master', () => {
    const state = room();
    state.project.players[0].name = 'Ada';
    state.project.players.push({ ...state.project.players[1], id: 'master', name: 'Master seat', gameMaster: true });
    state.project.scripts = [{ id: 'rules', name: 'Rules', source: 'function onSeat(player, previous) memory.seated = player.name .. " from " .. previous.id end' }];
    // By name: the player's identity and name go to the empty seat, which runs onSeat; undo history is untouched.
    const moved = run('move_player', { from: 'Ada', to: 'player 2' }, state);
    const seats = moved.state!.project.players;
    expect(seats.map(seat => [seat.id, seat.owner, seat.name])).toEqual([['host', '', 'Ada'], ['empty', 'abc123', 'Ada'], ['master', '', 'Master seat']]);
    expect(moved.state!.project.memory).toEqual({ seated: 'Ada from host' });
    expect(moved.state!.history).toBe(state.history);
    expect(moved.result).toMatchObject({ moved: 'Ada', from: 'host', to: 'empty' });
    // Both seats are called Ada now: from picks the taken one, to an empty one.
    const back = run('move_player', { from: 'Ada', to: 'host' }, moved.state);
    expect(back.state!.project.players.find(seat => seat.owner === 'abc123')?.id).toBe('host');
    // Without to, they leave their seat to watch.
    const unseated = run('move_player', { from: 'empty' }, moved.state);
    expect(unseated.state!.project.players.every(seat => !seat.owner)).toBe(true);
    expect(unseated.result).toMatchObject({ unseated: 'Ada', seat: 'empty' });
    // Refused: an empty seat to move from, a taken seat to move to, a game master's seat, and the copy-paste bridge.
    expect(() => run('move_player', { from: 'empty' }, state)).toThrow(/Nobody sits/);
    const two = room();
    two.project.players[1].owner = 'def456';
    expect(() => run('move_player', { from: 'host', to: 'empty' }, two)).toThrow(/taken by another player/);
    expect(() => run('move_player', { from: 'host', to: 'master' }, state)).toThrow(/Only the host chooses game masters/);
    expect(() => run('move_player', { from: 'host', to: 'nowhere' }, state)).toThrow(/no seat nowhere/);
    expect(() => run('move_player', { from: 'host', to: 'empty' }, state, { ...context(), as: '' })).toThrow(/AI access/);
  });

  it('undo the latest change', () => {
    const changed = run('apply_commands', { commands: [{ type: 'settings', patch: { snap: true } }] }, room()).state!;
    const undone = run('undo', {}, changed);
    expect(undone.state!.project.settings.snap).not.toBe(true);
    expect(() => run('undo', {}, room())).toThrow(/Nothing to undo/);
  });

  it('ask to save the table as it is, and show in get_state when the host saved it', () => {
    const state = room();
    const steps: AgentStep[] = [];
    const saved = run('save', { name: '  Round 1 ' }, state, { ...context(), record: step => steps.push(step) });
    // Saving changes nothing in the room: the host's Tablecraft keeps the snapshot.
    expect(saved).toEqual({ result: { saving: 'Round 1', note: expect.stringContaining('get_state') }, save: 'Round 1' });
    expect(steps).toEqual([{ save: 'Round 1', project: state.project }]);
    expect(run('save', {}, state)).toMatchObject({ result: { saving: 'the project\'s name and the time' }, save: '' });
    // Through the copy-paste bridge, Tablecraft saves as it applies the calls.
    expect(run('save', {}, state, { ...context(), as: 'host' }).result).toMatchObject({ note: expect.stringContaining('applies your calls') });
    expect(() => run('save', { name: 3 }, state)).toThrow(/string/);
    expect(() => run('save', { name: 'x'.repeat(101) }, state)).toThrow(/100 characters/);
    expect(() => run('save', {}, undefined)).toThrow(/connect with the address/);
    // get_state shows the room's latest save, waiting or done.
    expect(run('get_state', {}, state).result).not.toHaveProperty('save');
    const waiting = { name: 'Round 1', requestedAt: '2026-12-04T10:00:00.000Z' };
    expect(run('get_state', {}, { ...state, save: waiting }).result).toMatchObject({ save: waiting });
    const done = { ...waiting, savedAt: '2026-12-04T10:00:01.000Z', result: 'Saved the draft snapshot “Round 1”.' };
    expect(run('get_state', {}, { ...state, save: done }).result).toMatchObject({ save: done });
  });
});

describe('MCP and the JSON API', () => {
  const call = (name: string, input: unknown) => {
    if (name === 'get_state') throw new AgentError('This key doesn’t open a room.');
    return runAgentTool(name, input, undefined, context()).result;
  };
  const rpc = (body: unknown) => mcpReply(JSON.stringify(body), call);

  it('negotiate a version, list the tools and call them, with tool failures as results', () => {
    expect(rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } }))
      .toMatchObject({ status: 200, body: { id: 1, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'tablecraft' } } } });
    expect((rpc({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }).body as { result: { protocolVersion: string } }).result.protocolVersion).toBe('2025-11-25');
    expect(rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual({ status: 202 });
    expect(rpc({ jsonrpc: '2.0', id: 3, method: 'ping' })).toEqual({ status: 200, body: { jsonrpc: '2.0', id: 3, result: {} } });
    const tools = (rpc({ jsonrpc: '2.0', id: 4, method: 'tools/list' }).body as { result: { tools: { name: string; inputSchema: { type: string } }[] } }).result.tools;
    expect(tools.map(tool => tool.name)).toEqual(AGENT_TOOLS.map(tool => tool.name));
    expect(tools.every(tool => tool.inputSchema.type === 'object')).toBe(true);
    // Saving only adds a snapshot, so clients needn't confirm it as destructive.
    expect(tools.find(tool => tool.name === 'save')).toMatchObject({ annotations: { readOnlyHint: false, destructiveHint: false } });
    expect(tools.find(tool => tool.name === 'undo')).toMatchObject({ annotations: { destructiveHint: true } });
    expect(rpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_guide', arguments: {} } }).body)
      .toMatchObject({ result: { isError: false, content: [{ type: 'text', text: expect.stringContaining('Tablecraft is a board game workshop') }] } });
    expect(rpc({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'get_state', arguments: {} } }).body)
      .toMatchObject({ result: { isError: true, content: [{ text: 'This key doesn’t open a room.' }] } });
    expect(rpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'fly' } }).body).toMatchObject({ error: { code: -32602 } });
    expect(rpc({ jsonrpc: '2.0', id: 8, method: 'sampling/createMessage' }).body).toMatchObject({ error: { code: -32601 } });
    expect(mcpReply('{oops', call)).toMatchObject({ status: 400, body: { error: { code: -32700 } } });
    expect(rpc([{ jsonrpc: '2.0', id: 9, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }]).body).toEqual([{ jsonrpc: '2.0', id: 9, result: {} }]);
  });

  it('answer the JSON API and describe it with OpenAPI', () => {
    expect(apiReply('get_schema', '{"what":"command","type":"roll"}', call)).toMatchObject({ status: 200, body: { result: { type: 'object' } } });
    expect(apiReply('get_state', '', call)).toEqual({ status: 401, body: { error: 'This key doesn’t open a room.' } });
    expect(apiReply('get_schema', '{"what":"nothing"}', call).status).toBe(400);
    expect(apiReply('fly', '{}', call).status).toBe(404);
    const spec = openApiSpec('https://example.test/v1/database/db/route');
    expect(Object.keys(spec.paths)).toEqual(AGENT_TOOLS.map(tool => `/api/${tool.name}`));
    expect(spec.servers).toEqual([{ url: 'https://example.test/v1/database/db/route' }]);
  });
});

describe('CSV for components made by AI tools', () => {
  it('reads quoted cells and checks headers and row lengths as the designer does', async () => {
    const { csvRows } = await import('../src/agent');
    const { parseCsvData } = await import('../src/csv');
    const csv = 'name,text\nFire,"Burns, a lot"\nIce,"Says ""brr""\nand freezes"\n\n';
    expect(csvRows(csv)).toEqual(parseCsvData(csv));
    expect(csvRows(csv)).toEqual([{ name: 'Fire', text: 'Burns, a lot' }, { name: 'Ice', text: 'Says "brr"\nand freezes' }]);
    expect(csvRows('name\r\nA\r\nB')).toEqual([{ name: 'A' }, { name: 'B' }]);
    expect(() => csvRows('a,a\n1,2')).toThrow('unique');
    expect(() => csvRows('a,b\n1')).toThrow('row 2 has 1 cells');
    expect(() => csvRows('a\n"open')).toThrow('never closed');
    expect(csvRows('')).toEqual([]);
  });
});

describe('the scripting reference for AI tools', () => {
  it('lists the API with the guide\'s addresses, or returns the whole guide', async () => {
    const { scriptingGuide } = await import('../src/scriptingGuide');
    expect(runAgentTool('get_script_reference', {}, undefined, context()).result).toMatchObject({ guide: expect.stringContaining('docs/scripting.md'), rawGuide: expect.stringContaining('raw.githubusercontent.com') });
    expect(runAgentTool('get_script_reference', { part: 'guide' }, undefined, context()).result).toBe(scriptingGuide());
    expect(() => runAgentTool('get_script_reference', { part: 'everything' }, undefined, context())).toThrow('part should be api or guide.');
  });
});
