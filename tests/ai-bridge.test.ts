import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AgentStep } from '../src/agent';
import { BridgeFailure, bridgePrompt, failureText, parseBridgeReply, readBridgeReply, repairJson, resultsText, runBridge } from '../src/aiBridge';
import { emptyPlaygroundHistory } from '../src/playgroundHistory';
import { wildwoodProject } from '../src/wildwood';

const context = () => { let n = 0; return { id: (prefix: string) => `${prefix}-${++n}`, seed: () => 7, as: 'player-1' }; };

describe('the copy-paste AI bridge', () => {
  it('reads calls from a fenced JSON block, a bare list or one call, and says what is wrong otherwise', () => {
    const reply = 'Sure! I’ll add a deck.\n\n```json\n{"calls": [{"tool": "add_component", "input": {"template": "card", "name": "Spell"}}, {"tool": "get_state", "input": {}}]}\n```\nThat’s it.';
    expect(parseBridgeReply(reply)).toEqual([{ tool: 'add_component', input: { template: 'card', name: 'Spell' } }, { tool: 'get_state', input: {} }]);
    expect(parseBridgeReply('[{"name": "undo", "arguments": {}}]')).toEqual([{ tool: 'undo', input: {} }]);
    expect(parseBridgeReply('Run this: {"tool": "get_guide"}')).toEqual([{ tool: 'get_guide', input: {} }]);
    // A first block that isn't calls (an example of a component, say) is skipped.
    expect(parseBridgeReply('```json\n{"width": 200}\n```\n```json\n{"calls": [{"tool": "undo"}]}\n```')).toEqual([{ tool: 'undo', input: {} }]);
    expect(() => parseBridgeReply('```json\n{"calls": [{"tool": "fly", "input": {}}]}\n```')).toThrow(/Call 1 names no tool Tablecraft has \(fly\)/);
    expect(() => parseBridgeReply('```json\n{"calls": [{"tool": "undo", "input": [1]}]}\n```')).toThrow(/input should be a JSON object/);
    expect(() => parseBridgeReply('I made you a lovely deck!')).toThrow(/no tool calls/);
    expect(() => parseBridgeReply('{"calls": []}')).toThrow(/empty/);
  });

  it('runs the calls as the player on a copy, recording the commands to apply, or fails as a whole', () => {
    const project = wildwoodProject();
    const state = { project, history: emptyPlaygroundHistory() };
    const run = runBridge([
      { tool: 'add_component', input: { template: 'card', name: 'Spell', fields: { csv: 'name\nFire\nIce' } } },
      { tool: 'spawn_pieces', input: { component: 'Spell', everyVariant: true, stack: true } },
      { tool: 'set_script', input: { name: 'Spells', source: 'function cast(piece, player) memory.caster = player.name end' } },
      // It runs as the player's own (hotseat) seat, whatever seat the AI names.
      { tool: 'call_function', input: { name: 'cast', actor: 'player-2' } },
    ], state, context());
    expect(run.results.map(item => item.tool)).toEqual(['add_component', 'spawn_pieces', 'set_script', 'call_function']);
    expect(run.results[3].result).toMatchObject({ memory: { caster: project.players[0].name } });
    expect(run.steps.map(step => 'command' in step ? [step.command.type, step.actor] : ['undo'])).toEqual([['component', 'player-1'], ['paste', 'player-1'], ['script', 'player-1'], ['call', 'player-1']]);
    expect(run.state.project.instances.length).toBe(project.instances.length + 2);
    // A failing call stops the batch; nothing is applied (the original project is unchanged) and its place is said.
    let failure: unknown;
    try { runBridge([{ tool: 'add_component', input: { template: 'card', name: 'Ok' } }, { tool: 'spawn_pieces', input: { component: 'Nothing' } }], state, context()); }
    catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(BridgeFailure);
    expect(failure).toMatchObject({ index: 1, tool: 'spawn_pieces', message: 'There is no component Nothing. get_state lists them.' });
    expect(failureText(failure)).toBe('Tablecraft didn’t apply your calls. Call 2 (spawn_pieces) failed: There is no component Nothing. get_state lists them.\nNothing changed. Send a corrected JSON block of calls.');
    expect(state.project).toBe(project);
  });

  it('records undo and saves, and writes the results to paste back', () => {
    const project = wildwoodProject();
    const changed = runBridge([{ tool: 'apply_commands', input: { commands: [{ type: 'settings', patch: { snap: true } }] } }], { project, history: emptyPlaygroundHistory() }, context());
    // A save keeps the table as the calls before it left it.
    const saved = runBridge([{ tool: 'save', input: { name: 'Snapped' } }], changed.state, context());
    expect(saved.steps).toEqual([{ save: 'Snapped', project: changed.state.project }] satisfies AgentStep[]);
    expect(saved.state).toBe(changed.state);
    const undone = runBridge([{ tool: 'undo', input: {} }, { tool: 'get_state', input: {} }], changed.state, context());
    expect(undone.steps).toEqual([{ undo: true }] satisfies AgentStep[]);
    const text = resultsText(undone);
    expect(text).toMatch(/^Tablecraft ran your 2 calls:\n\n1\. undo: \{"undone":true\}\n2\. get_state: \{"name":"Wildwood"/);
    expect(text).toMatch(/Continue with another JSON block of calls, or say you’re done\.$/);
  });

  it('writes a prompt with the reply format, the tools, the table and the request, and the guide when asked', () => {
    const project = wildwoodProject();
    const prompt = bridgePrompt({ project, request: 'Add a dragon card.', guide: true });
    expect(prompt).toContain('{"calls": [');
    for (const tool of ['get_state', 'add_component', 'spawn_pieces', 'set_script', 'call_function', 'apply_commands', 'undo']) expect(prompt, tool).toContain(`- ${tool}: `);
    expect(prompt).not.toContain('- get_guide: ');
    expect(prompt).toContain('- spawn: instances');
    expect(prompt).toContain('"name":"Spirit cards"');
    expect(prompt).toContain('# Tablecraft scripting guide');
    expect(prompt.trimEnd().endsWith('## What I want\nAdd a dragon card.')).toBe(true);
    const short = bridgePrompt({ project, request: '', guide: false });
    expect(short).not.toContain('# Tablecraft scripting guide');
    expect(short).toContain('I’ll tell you in my next message.');
    expect(short.length).toBeLessThan(prompt.length - 20000);
  });
});

describe('replies with broken JSON', () => {
  it('mends a real reply with a stray closing brace, says where, and runs its calls', () => {
    // A Gemini reply that built a mahjong table: one extra } closing the fourth call.
    const reply = readFileSync(new URL('./replies/ai-reply-stray-brace.txt', import.meta.url), 'utf8');
    expect(() => JSON.parse(reply)).toThrow();
    const { calls, repairs } = readBridgeReply(reply);
    expect(calls.map(call => call.tool)).toEqual(['set_script', 'add_component', 'spawn_pieces', 'add_component', 'spawn_pieces']);
    expect(repairs).toEqual(['removed a stray } at line 5, column 1301']);
    const run = runBridge(calls, { project: wildwoodProject(), history: emptyPlaygroundHistory() }, context());
    expect(run.state.project.components.find(component => component.name === 'Next Wind')).toMatchObject({ kind: 'button', action: 'nextRound' });
    expect(run.state.project.memory).toMatchObject({ roundWind: 'East', roundNumber: 1 });
    expect(resultsText(run, repairs)).toContain('(Your JSON had slips Tablecraft fixed first: removed a stray } at line 5, column 1301. Please check your brackets.)');
  });

  it('drops stray brackets and commas before closing brackets, closes what was left open, and leaves strings alone', () => {
    expect(repairJson('{"a": [1, 2,], "b": "x}]"}}')).toEqual({ text: '{"a": [1, 2], "b": "x}]"}', fixes: ['removed a comma before the ] at line 1, column 13', 'removed a stray } at line 1, column 27'] });
    expect(repairJson('{"calls": [{"tool": "undo", "input": {}}')).toEqual({ text: '{"calls": [{"tool": "undo", "input": {}}]}', fixes: ['added the missing ]} at the end'] });
    expect(repairJson('{"say": "a \\"quoted\\" ] word"}')).toEqual({ text: '{"say": "a \\"quoted\\" ] word"}', fixes: [] });
    expect(readBridgeReply('```json\n{"calls": [{"tool": "undo", "input": {}},]}\n```')).toEqual({ calls: [{ tool: 'undo', input: {} }], repairs: ['removed a comma before the ] at line 1, column 42'] });
  });

  it('says where JSON it can\'t mend breaks, instead of that there are no calls', () => {
    expect(() => parseBridgeReply('{"calls": [{"tool": "undo" "input": {}}]}')).toThrow(/^The reply’s JSON is broken, so Tablecraft can’t read its calls: .*(position|line)/);
  });
});
