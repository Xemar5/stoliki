import { describe, expect, it, vi } from 'vitest';
import { EMPTY_PIECE, applyCommand, setMemory, type Command, type Project } from '../src/domain';
import { applyPlaygroundCommand, emptyPlaygroundHistory, redoPlayground, undoPlayground } from '../src/playgroundHistory';
import { checkScriptSyntax, prepareScripts, scriptFunctions } from '../src/scripting';
import { starterTable } from './fixtures';

const withScript = (source: string, project = starterTable()): Project => applyCommand(project, { type: 'script', script: { id: 'rules', name: 'Rules', source } });
const call = (name: string, extra: Partial<Extract<Command, { type: 'call' }>> = {}): Command => ({ type: 'call', name, args: [], seed: 7, ...extra });
const errors = (p: Project) => (p.scriptLog ?? []).filter(line => line.level === 'error').map(line => line.text);
const tokens = (p: Project) => p.instances.filter(i => p.components.find(c => c.id === i.componentId)?.kind === 'token');

describe('table scripts', () => {
  it('compile each script once, and run the same way whether it was just compiled or kept', () => {
    const source = `-- Compiled once, then kept.
      function show()
        print(tostring({}), tostring(show))
        error("stop here")
      end`;
    const p = withScript(source);
    const first = applyCommand(p, call('show')), again = applyCommand(p, call('show'));
    // The same objects every run (tostring shows the same addresses), with the script's name and lines in errors.
    expect(again.scriptLog).toEqual(first.scriptLog);
    expect(errors(first)).toEqual(['show: Rules:4: stop here']);
    // A changed or renamed script compiles again; one that doesn't compile says why, and runs once it's fixed.
    expect(errors(applyCommand(withScript(source.replace('stop here', 'edited'), p), call('show')))).toEqual(['show: Rules:4: edited']);
    const renamed = applyCommand(p, { type: 'script', script: { id: 'rules', name: 'Setup', source } });
    expect(errors(applyCommand(renamed, call('show')))).toEqual(['show: Setup:4: stop here']);
    const broken = withScript('function show(', p), error = errors(applyCommand(broken, call('show')));
    expect(error[0]).toMatch(/^show: Rules:1: /);
    expect(errors(applyCommand(broken, call('show')))).toEqual(error);
    expect(errors(applyCommand(p, call('show')))).toEqual(['show: Rules:4: stop here']);
    // Compiling ahead of the first run changes nothing about it.
    const ahead = withScript(source.replace('stop here', 'compiled ahead'), p);
    prepareScripts(ahead.scripts);
    prepareScripts([{ name: 'Rules', source: 'function (' }]);
    expect(applyCommand(ahead, call('show')).scriptLog?.at(-1)?.text).toBe('show: Rules:4: compiled ahead');
  });

  it('call functions that act on the table and memory, as one action that a single undo reverts', () => {
    const p = withScript(`
      function gather(piece, player)
        local tokens = game.pieces({ kind = "token" })
        for index, token in ipairs(tokens) do game.move(token, 100 + index * 10, 200) end
        memory.gathered = (memory.gathered or 0) + #tokens
        memory.by = player.name
        print("gathered", #tokens)
      end`);
    let state = { project: p, history: emptyPlaygroundHistory() };
    state = applyPlaygroundCommand(state.project, state.history, call('gather'), 'player-1');
    expect(errors(state.project)).toEqual([]);
    expect(tokens(state.project).map(t => [t.x, t.y])).toEqual([[110, 200], [120, 200], [130, 200], [140, 200], [150, 200]]);
    expect(state.project.memory).toEqual({ gathered: 5, by: 'Player 1' });
    expect(state.project.scriptLog?.at(-1)).toMatchObject({ level: 'info', text: 'gathered\t5', player: 'player-1' });
    expect(state.history.entries).toHaveLength(1);
    const undone = undoPlayground(state.project, state.history);
    expect(tokens(undone.project).map(t => t.x)).toEqual(tokens(p).map(t => t.x));
    expect(undone.project.memory).toBeUndefined();
  });

  it('keep changes between beginNoUndo and endNoUndo when the action is undone', () => {
    const p = withScript(`
      function score()
        local token = game.pieces({ kind = "token" })[1]
        game.move(token, 10, 10)
        game.beginNoUndo()
        memory.rounds = 1
        game.setRotation(token, 45)
        game.endNoUndo()
      end
      function unbalanced() game.beginNoUndo() end`);
    const done = applyPlaygroundCommand(p, emptyPlaygroundHistory(), call('score'));
    const undone = undoPlayground(done.project, done.history).project;
    const token = tokens(undone)[0], original = tokens(p)[0];
    expect([token.x, token.y]).toEqual([original.x, original.y]);
    expect(token.rotation).toBe(45);
    expect(undone.memory).toEqual({ rounds: 1 });
    // A begin without its end is an error, and the action changes nothing.
    const failed = applyCommand(p, call('unbalanced'));
    expect(errors(failed).at(-1)).toMatch(/needs a matching game\.endNoUndo/);
    expect(failed.instances).toEqual(p.instances);
  });

  it('log errors with the script line and leave the table as it was', () => {
    const p = withScript('function broken()\n  game.move("nope", 1, 2)\nend\nfunction loop() while true do end end');
    const broken = applyCommand(p, call('broken'), 'player-2');
    expect(broken.instances).toEqual(p.instances);
    expect(broken.scriptLog?.at(-1)).toMatchObject({ level: 'error', player: 'player-2', text: 'broken: Rules:2: There is no piece or stack nope.' });
    expect(errors(applyCommand(p, call('loop'))).at(-1)).toMatch(/ran too long/);
    expect(errors(applyCommand(p, call('missing'))).at(-1)).toMatch(/no function called missing/);
    // Repeating the same error counts it instead of filling the log.
    const twice = applyCommand(broken, call('broken'), 'player-2');
    expect(twice.scriptLog).toHaveLength(broken.scriptLog!.length);
    expect(twice.scriptLog?.at(-1)?.count).toBe(2);
  });

  it('run the same way everywhere: random numbers and new ids come from the action’s seed', () => {
    const p = withScript(`function deal() memory.roll = math.random(1, 1000); memory.piece = game.spawn("Amber token", { x = 5, y = 6 }) end`);
    const first = applyCommand(p, call('deal', { seed: 42 })), again = applyCommand(p, call('deal', { seed: 42 }));
    expect(first.memory).toEqual(again.memory);
    expect(first.instances.find(i => i.id === first.memory!.piece)).toMatchObject({ x: 5, y: 6 });
    expect(applyCommand(p, call('deal', { seed: 43 })).memory).not.toEqual(first.memory);
  });

  it('pass the pressed piece and the acting seat, and resolve dotted function names', () => {
    const token = starterTable().instances.find(i => i.scale === .65)!;
    const p = withScript(`ui = {} function ui.press(piece, player, bonus) memory.pressed = { piece.id, player.seat, bonus } end`);
    const pressed = applyCommand({ ...p, instances: p.instances.map(i => i.id === token.id ? token : i) }, call('ui.press', { piece: p.instances.find(i => i.scale === .65)!.id, args: [3] }), 'player-2');
    expect(pressed.memory?.pressed).toEqual([p.instances.find(i => i.scale === .65)!.id, 2, 3]);
  });

  it('react to players’ actions through event handlers, in the same undo step', () => {
    let p = withScript(`
      function onLoad() memory.draws = memory.draws or 0 end
      function onDraw(hand, pieces, player) memory.draws = memory.draws + #pieces; memory.last = hand.name end
      function onTurnStart(player) memory.turn = player.name end
      function onMemoryChanged(changes) memory.changed = changes[1].path end`);
    // onLoad runs when scripts are saved, without an undo step.
    expect(p.memory).toEqual({ draws: 0 });
    const deck = p.instances.find(i => i.stack === 'starter-deck')!;
    const drawn = applyPlaygroundCommand(p, emptyPlaygroundHistory(), { type: 'drawMany', id: deck.id, playerId: 'player-1', count: 2 }, 'player-1');
    expect(drawn.project.memory).toMatchObject({ draws: 2, last: 'Player 1' });
    expect(undoPlayground(drawn.project, drawn.history).project.memory).toEqual({ draws: 0 });
    p = applyCommand(applyCommand(p, { type: 'settings', patch: { turns: true } }), { type: 'endTurn' });
    expect(p.memory?.turn).toBe('Player 2');
    p = applyCommand(p, { type: 'memory', changes: [{ path: ['score', 'red'], value: 4 }] });
    expect(p.memory).toMatchObject({ score: { red: 4 }, changed: 'score.red' });
  });

  it('raise events for leaving stacks, locks, hiding, sizes and variants, and for clicks, pick-ups, hovers and seats', () => {
    let p = withScript(`
      local function names(pieces) local out = {} for i, piece in ipairs(pieces) do out[i] = piece.component end return table.concat(out, ",") end
      function onUnstack(stack, pieces, player) memory.unstack = stack.id .. ":" .. #pieces end
      function onLock(pieces) memory.lock = tostring(pieces[1].locked) end
      function onHide(pieces) memory.hide = #pieces end
      function onScale(pieces) memory.scale = pieces[1].scale end
      function onRowChange(pieces) memory.row = pieces[1].row end
      function onClick(piece, player) memory.click = piece.id .. " by " .. player.name end
      function onPickUp(pieces, player) memory.pickUp = names(pieces) end
      function onHover(piece, player) memory.hover = piece.id end
      function onSeat(player, previous) memory.seat = player.name .. " from " .. (previous and previous.name or "nowhere") end`);
    const token = tokens(p)[0];
    const deck = p.instances.filter(i => i.stack === 'starter-deck').sort((a, b) => b.order - a.order);
    p = applyCommand(p, { type: 'extractMove', id: deck[0].id, x: 0, y: 0 }, 'player-1');
    expect(p.memory?.unstack).toBe('starter-deck:1');
    p = applyCommand(p, { type: 'move', ids: [token.id], patch: { scale: 1.5 } }, 'player-1');
    expect(p.memory?.scale).toBe(1.5);
    p = applyCommand(p, { type: 'move', ids: [token.id], patch: { locked: true, lockPlayers: [] } }, 'player-1');
    expect(p.memory?.lock).toBe('true');
    const card = deck[0];
    p = applyCommand(p, { type: 'setRow', ids: [card.id], row: 1 }, 'player-1');
    expect(p.memory?.row).toBe(2);
    // What players do that changes nothing by itself reaches the scripts through interact commands.
    const history = applyPlaygroundCommand(p, emptyPlaygroundHistory(), { type: 'interact', event: 'click', ids: [token.id], seed: 1 }, 'player-1');
    expect(history.project.memory?.click).toBe(`${token.id} by Player 1`);
    expect(history.history.entries).toHaveLength(1);
    p = applyCommand(history.project, { type: 'interact', event: 'pickUp', ids: [card.id, token.id], seed: 2 }, 'player-1');
    expect(p.memory?.pickUp).toMatch(/,/);
    p = applyCommand(p, { type: 'interact', event: 'hover', ids: [card.id], seed: 3 }, 'player-2');
    expect(p.memory?.hover).toBe(card.id);
    p = applyCommand(p, { type: 'interact', event: 'seat', ids: [], previous: 'player-1', seed: 4 }, 'player-2');
    expect(p.memory?.seat).toBe('Player 2 from Player 1');
    // A piece that's gone raises nothing.
    expect(applyCommand(p, { type: 'interact', event: 'click', ids: ['gone'], seed: 5 }, 'player-1')).toBe(p);
  });

  it('keep a handler’s mistakes from blocking the player’s action', () => {
    const p = withScript('function onMove() error("boom") end');
    const token = tokens(p)[0];
    const moved = applyCommand(p, { type: 'transform', ids: [token.id], dx: 5, dy: 0 });
    expect(tokens(moved)[0].x).toBe(token.x + 5);
    expect(errors(moved).at(-1)).toMatch(/onMove: Rules:1: boom/);
  });

  it('run update(dt) on ticks without adding undo steps', () => {
    const p = withScript('function update(dt) memory.time = (memory.time or 0) + dt end');
    const ticked = applyPlaygroundCommand(p, emptyPlaygroundHistory(), { type: 'tick', dt: 1.5, seed: 1 });
    expect(ticked.project.memory).toEqual({ time: 1.5 });
    expect(ticked.history.entries).toHaveLength(0);
    // Without an update function a tick changes nothing at all.
    expect(applyCommand(starterTable(), { type: 'tick', dt: 1, seed: 1 }).memory).toBeUndefined();
  });

  it('add empty seats after the others, at a given place or the next free spot', () => {
    const source = `function seat() local placed = game.addPlayer({ name = "Guest", color = "#336699", x = 100, y = 200, rotation = 90 }); memory.seat = placed.seat; memory.id = placed.id end
      function free() game.addPlayer() end
      function wrong() game.addPlayer("Guest") end`;
    const p = withScript(source), before = p.players.length;
    const added = applyCommand(p, call('seat'), p.players[0].id);
    expect(errors(added)).toEqual([]);
    expect(added.players.at(-1)).toMatchObject({ id: added.memory!.id, name: 'Guest', color: '#336699', x: 100, y: 200, rotation: 90, owner: '' });
    expect(added.memory!.seat).toBe(before + 1);
    const named = applyCommand(added, call('free'), p.players[0].id);
    expect(named.players.at(-1)).toMatchObject({ name: `Player ${before + 2}`, owner: '' });
    expect(errors(applyCommand(p, call('wrong'), p.players[0].id))[0]).toMatch(/game.addPlayer options should be a table/);
  });

  it('put pieces in an empty piece or any other, combine them, and take them out again', () => {
    const base = starterTable(), [a, b] = base.instances.filter(item => !item.holder && !item.stack);
    const p = withScript(`function make() memory.id = game.group({ "${a.id}", "${b.id}" }, { name = "Pair" }) end
      function nested() local outer = game.group({ "${a.id}" }, { name = "Outer" }); memory.inner = game.group({ "${b.id}" }, { parent = outer }) end
      function undo() game.ungroup("Pair") end
      function read() local pair = game.piece(memory.id); memory.kind = pair.kind; memory.component = pair.component; memory.parent = game.piece("${a.id}").parent end
      function adopt() game.setParent({ "${b.id}" }, "${a.id}"); game.combine("${a.id}"); memory.parent = game.piece("${b.id}").parent; memory.combined = game.piece("${a.id}").combined end
      function release() game.combine("${a.id}", false); game.setParent({ "${b.id}" }) end`, base);
    const made = applyCommand(p, call('make'));
    expect(errors(made)).toEqual([]);
    const empty = made.instances.find(item => item.id === made.memory!.id)!;
    expect(empty).toMatchObject({ componentId: EMPTY_PIECE, empty: { name: 'Pair' } });
    expect(empty.parent).toBeUndefined();
    expect(made.instances.filter(item => item.parent === empty.id).map(item => item.id).sort()).toEqual([a.id, b.id].sort());
    // Scripts read an empty piece's name as its component, and what holds a piece as its parent.
    expect(applyCommand(made, call('read')).memory).toMatchObject({ kind: 'empty', component: 'Pair', parent: empty.id });
    const nested = applyCommand(p, call('nested'));
    expect(nested.instances.find(item => item.id === nested.memory!.inner)).toMatchObject({ empty: { name: 'Empty' }, parent: nested.instances.find(item => item.empty?.name === 'Outer')!.id });
    const undone = applyCommand(made, call('undo'));
    expect(undone.instances.filter(item => item.empty)).toEqual([]);
    expect(undone.instances.find(item => item.id === a.id)!.parent).toBeUndefined();
    // Any piece can hold others, and be one piece with them.
    const adopted = applyCommand(p, call('adopt'));
    expect(errors(adopted)).toEqual([]);
    expect(adopted.memory).toMatchObject({ parent: a.id, combined: true });
    const released = applyCommand(adopted, call('release'));
    expect(released.instances.find(item => item.id === a.id)!.combine).toBeUndefined();
    expect(released.instances.find(item => item.id === b.id)!.parent).toBeUndefined();
  });

  it('nest empty pieces, add bags and add snap points to a points grid', () => {
    const base = starterTable(), [a, b] = base.instances.filter(item => !item.holder && !item.stack);
    const card = base.components.find(c => c.stackable && c.kind !== 'bag')!;
    const bag = { ...card, id: 'bag-coins', name: 'Coins', kind: 'bag' as const, bag: { infinite: { componentId: card.id, row: 0 } } };
    const grid = { id: 'cells', name: 'Cells', shape: 'points' as const, visible: true, snap: true, size: 50, offsetX: 0, offsetY: 0, points: [{ id: 'old', x: 0, y: 0 }] };
    const p = withScript(`function build()
        local inner = game.group({ "${a.id}" }, { name = "Inner" })
        memory.outer = game.group({}, { name = "Outer", groups = { inner } })
        memory.spot = game.group({}, { name = "Spot", x = 5, y = 6 })
        memory.bag = game.addBag("Coins", { x = 300, y = 400 })
        game.addGridPoints("Cells", { { id = "a-1", x = 10, y = 20, group = "row" }, { id = "old", x = 5, y = 6 } }, { { id = "row", name = "Row" } })
      end
      function empty() game.group({}) end
      function notBag() game.addBag("${card.name}") end`, { ...base, components: [...base.components, bag], grids: [grid] });
    const built = applyCommand(p, call('build'));
    expect(errors(built)).toEqual([]);
    const outer = built.memory!.outer as string;
    expect(built.instances.find(item => item.empty?.name === 'Inner')!.parent).toBe(outer);
    // An empty piece holding nothing goes where it's told.
    expect(built.instances.find(item => item.id === built.memory!.spot)).toMatchObject({ x: 5, y: 6, empty: { name: 'Spot' } });
    expect(built.stacks!.find(stack => stack.id === built.memory!.bag)).toMatchObject({ x: 300, y: 400, bag: 'bag-coins' });
    expect(built.grids!.find(item => item.id === 'cells')).toMatchObject({ points: [{ id: 'old', x: 5, y: 6 }, { id: 'a-1', x: 10, y: 20, group: 'row' }], pointGroups: [{ id: 'row', name: 'Row', parent: null }] });
    expect(built.instances.find(item => item.id === b.id)!.parent).toBeUndefined();
    expect(errors(applyCommand(p, call('empty')))[0]).toMatch(/needs pieces, or options.x and options.y/);
    expect(errors(applyCommand(p, call('notBag')))[0]).toMatch(/is not a bag component/);
  });

  it('change, move players between and remove seats', () => {
    const base = starterTable();
    const seats = [...base.players, { ...base.players[0], id: 'seat-extra', name: 'Extra' }];
    const seated: Project = { ...base, players: seats.map((seat, index) => ({ ...seat, owner: index === 0 ? 'someone' : '' })) };
    const [first, second, third] = seated.players;
    const source = `function place() local seat = game.setPlayer("${first.id}", { x = 10, y = 20, rotation = 180, color = "#112233", handFaceUp = true }); memory.taken = seat.taken; memory.x = seat.x end
      function rename() game.setPlayer("${first.id}", { name = "Someone else" }) end
      function renameEmpty() game.setPlayer("${second.id}", { name = "Guest" }) end
      function move() memory.now = game.movePlayer("${first.id}", "${second.id}").id end
      function leave() memory.left = game.movePlayer("${first.id}") == nil end
      function remove() game.removePlayer("${third.id}") end
      function removeTaken() game.removePlayer("${first.id}") end
      function wrong() game.setPlayer("${first.id}", { owner = "me" }) end`;
    const p = withScript(source, seated);
    const placed = applyCommand(p, call('place'));
    expect(errors(placed)).toEqual([]);
    expect(placed.players[0]).toMatchObject({ x: 10, y: 20, rotation: 180, color: '#112233', handFaceUp: true, owner: 'someone', name: first.name });
    expect(placed.memory).toMatchObject({ taken: true, x: 10 });
    expect(errors(applyCommand(p, call('rename')))[0]).toMatch(/keeps its player's name/);
    expect(applyCommand(p, call('renameEmpty')).players[1].name).toBe('Guest');
    const moved = applyCommand(p, call('move'));
    expect(moved.players.slice(0, 2)).toMatchObject([{ id: first.id, owner: '' }, { id: second.id, owner: 'someone', name: first.name }]);
    expect(moved.memory!.now).toBe(second.id);
    const left = applyCommand(p, call('leave'));
    expect(left.players[0].owner).toBe('');
    expect(left.memory!.left).toBe(true);
    expect(applyCommand(p, call('remove')).players.map(seat => seat.id)).not.toContain(third.id);
    expect(errors(applyCommand(p, call('removeTaken')))[0]).toMatch(/is taken: move its player first/);
    expect(errors(applyCommand(p, call('wrong')))[0]).toMatch(/has no option owner/);
  });

  it('rearrange the seats into a new turn order as part of the action, keeping the turn with the same player', () => {
    const source = `function order() game.setTurnOrder({ "Player 3", 1 }); memory.seats = game.players()[1].name .. "," .. game.players()[3].seat end
      function first() game.setTurnOrder(game.players()[2]) end
      function wrong() game.setTurnOrder({ "Nobody" }) end
      function missing() game.setTurnOrder() end`;
    let p = withScript(source);
    p = applyCommand(p, { type: 'player', player: { ...p.players[0], id: 'player-3', name: 'Player 3', owner: '' } });
    p = applyCommand(p, { type: 'settings', patch: { turns: true, turn: 1 } });
    const names = (project: Project) => project.players.map(seat => seat.name);
    const holder = (project: Project) => project.players[project.settings.turn].name;
    const ordered = applyPlaygroundCommand(p, emptyPlaygroundHistory(), call('order'), 'player-1');
    expect(errors(ordered.project)).toEqual([]);
    expect(names(ordered.project)).toEqual(['Player 3', 'Player 1', 'Player 2']);
    expect(holder(ordered.project)).toBe('Player 2');
    // Seat numbers follow the new order at once.
    expect(ordered.project.memory).toMatchObject({ seats: 'Player 3,3' });
    // One undo step puts the seats (and memory) back, the turn still with Player 2; redo rearranges them again.
    const undone = undoPlayground(ordered.project, ordered.history);
    expect(names(undone.project)).toEqual(['Player 1', 'Player 2', 'Player 3']);
    expect(holder(undone.project)).toBe('Player 2');
    expect(undone.project.memory?.seats).toBeUndefined();
    const redone = redoPlayground(undone.project, undone.history);
    expect(names(redone.project)).toEqual(['Player 3', 'Player 1', 'Player 2']);
    expect(holder(redone.project)).toBe('Player 2');
    // A single seat moves to the front; a script that only rearranges the seats is still an undo step.
    const moved = applyPlaygroundCommand(p, emptyPlaygroundHistory(), call('first'), 'player-1');
    expect(names(moved.project)).toEqual(['Player 2', 'Player 1', 'Player 3']);
    expect(moved.history.entries).toHaveLength(1);
    expect(errors(applyCommand(p, call('wrong'), 'player-1'))[0]).toMatch(/There is no seat Nobody/);
    expect(errors(applyCommand(p, call('missing'), 'player-1'))[0]).toMatch(/game.setTurnOrder needs the seats/);
  });

  it('end the turn as End turn does: asking for the pass, which runs the turn events once it is taken', () => {
    const source = `function pass() game.endTurn() end
      function toFirst() game.endTurn(1) end
      function stay() game.endTurn(game.currentPlayer()) end
      function give() game.setTurn(2) end
      function onTurnEnd(previous, next) memory.ended = previous.name .. ">" .. next.name end
      function onTurnStart(player) memory.started = player.name end`;
    let p = withScript(source);
    p = applyCommand(p, { type: 'player', player: { ...p.players[0], id: 'player-3', name: 'Player 3', owner: '' } });
    p = applyCommand(p, { type: 'settings', patch: { turns: true, turn: 0 } });
    const run = (project: Project, name: string) => applyPlaygroundCommand(project, emptyPlaygroundHistory(), call(name), 'player-1');
    // The turn doesn't pass yet, and asking is no undo step.
    const asked = run(p, 'pass');
    expect(errors(asked.project)).toEqual([]);
    expect([asked.project.turnPass, asked.project.settings.turn, asked.project.memory]).toEqual([{ to: 'player-2' }, 0, undefined]);
    expect(asked.history.entries).toHaveLength(0);
    // Taking it passes the turn and runs the turn events, as one undo step; declining it keeps the turn.
    const taken = applyPlaygroundCommand(asked.project, asked.history, { type: 'answerPass', accept: true }, 'player-1');
    expect([taken.project.turnPass, taken.project.settings.turn]).toEqual([undefined, 1]);
    expect(taken.project.memory).toEqual({ ended: 'Player 1>Player 2', started: 'Player 2' });
    expect(taken.history.entries).toHaveLength(1);
    expect(undoPlayground(taken.project, taken.history).project.settings.turn).toBe(0);
    const declined = applyPlaygroundCommand(asked.project, asked.history, { type: 'answerPass', accept: false }, 'player-1');
    expect([declined.project.turnPass, declined.project.settings.turn, declined.project.memory]).toEqual([undefined, 0, undefined]);
    expect(declined.history.entries).toHaveLength(0);
    // With nothing waiting, answering does nothing.
    expect(applyCommand(p, { type: 'answerPass', accept: true }, 'player-1')).toEqual(p);
    // A seat to pass it to; the seat that has the turn passes nothing.
    const later = applyCommand(p, { type: 'settings', patch: { turn: 2 } });
    expect(run(later, 'toFirst').project.turnPass).toEqual({ to: 'player-1' });
    expect(run(p, 'stay').project.turnPass).toBeUndefined();
    // Moving the turn any other way (game.setTurn, End turn in a live room, the tracker going off, a removed seat) drops it.
    const given = run(asked.project, 'give').project;
    expect([given.turnPass, given.settings.turn, given.memory]).toEqual([undefined, 1, undefined]);
    expect(applyCommand(asked.project, { type: 'endTurn' }).turnPass).toBeUndefined();
    expect(applyCommand(asked.project, { type: 'settings', patch: { turns: false } }).turnPass).toBeUndefined();
    expect(applyCommand(asked.project, { type: 'settings', patch: { grid: false } }).turnPass).toEqual({ to: 'player-2' });
    expect(applyCommand(asked.project, { type: 'removePlayer', playerId: 'player-3' }).turnPass).toBeUndefined();
    // Reordering the seats keeps the turn with the same player: no turn events.
    expect(applyCommand(p, { type: 'reorderPlayers', ids: ['player-3', 'player-1', 'player-2'] }).memory).toBeUndefined();
    // Without the turn tracker there's no turn to end.
    expect(errors(run(applyCommand(p, { type: 'settings', patch: { turns: false } }), 'pass').project)[0]).toMatch(/Turn on the turn tracker first/);
  });

  it('lock the turn so players can neither end it nor give it away, while scripts still can', () => {
    const source = `function lock() game.lockTurn("Roll the dice first.") end
      function plain() game.lockTurn() end
      function unlock() game.unlockTurn() end
      function pass() game.endTurn() end
      function give() game.setTurn(2) end`;
    const p = applyCommand(withScript(source), { type: 'settings', patch: { turns: true, turn: 0 } });
    const run = (project: Project, name: string) => applyPlaygroundCommand(project, emptyPlaygroundHistory(), call(name), 'player-1');
    const locked = run(p, 'lock');
    expect(errors(locked.project)).toEqual([]);
    expect(locked.project.settings.turnLock).toBe('Roll the dice first.');
    // Players can't end the turn (live, or asking at a shared screen) or give it to another seat.
    for (const command of [{ type: 'endTurn' }, { type: 'passTurn', to: 'player-2' }, { type: 'settings', patch: { turn: 1 } }] as Command[]) {
      expect(() => applyCommand(locked.project, command, 'player-1')).toThrow('Roll the dice first.');
    }
    // Everything else goes on as usual, the turn tracker going off included (the lock only holds while it's on).
    expect(applyCommand(locked.project, { type: 'settings', patch: { turn: 0, grid: false } }, 'player-1').settings.grid).toBe(false);
    expect(applyCommand(applyCommand(locked.project, { type: 'settings', patch: { turns: false } }, 'player-1'), { type: 'settings', patch: { turns: true, turn: 1 } }, 'player-1').settings.turn).toBe(1);
    // Only scripts lock and unlock it.
    expect(() => applyCommand(locked.project, { type: 'lockTurn', reason: null }, 'player-1')).toThrow('Only scripts can lock or unlock the turn.');
    expect(() => applyCommand(p, { type: 'settings', patch: { turnLock: 'Mine' } }, 'player-1')).toThrow('Only scripts can lock or unlock the turn.');
    // Scripts still pass it.
    expect(run(locked.project, 'pass').project.turnPass).toEqual({ to: 'player-2' });
    expect(run(locked.project, 'give').project.settings.turn).toBe(1);
    // Undo puts the lock back as it was; unlocking lets players end the turn again.
    expect(undoPlayground(locked.project, locked.history).project.settings.turnLock).toBeUndefined();
    const unlocked = run(locked.project, 'unlock').project;
    expect(unlocked.settings.turnLock).toBeUndefined();
    expect(applyCommand(unlocked, { type: 'endTurn' }, 'player-1').settings.turn).toBe(1);
    expect(run(p, 'plain').project.settings.turnLock).toBe('The turn can’t end yet.');
  });

  it('keep lists, empty lists and tables apart in memory', () => {
    const p = withScript(`function shape()
      memory.list = { "a", "b" }; memory.empty = memory.empty; memory.map = { [3] = true }; memory.nested = { x = { 1, 2 } }
    end`, { ...starterTable(), memory: { empty: [] } });
    expect(applyCommand(p, call('shape')).memory).toEqual({ empty: [], list: ['a', 'b'], map: { 3: true }, nested: { x: [1, 2] } });
    const stored = withScript('function bad() memory.f = print end');
    expect(errors(applyCommand(stored, call('bad'))).at(-1)).toMatch(/memory\.f can't hold a function/);
  });

  it('edit memory by path, counting list positions from 1', () => {
    let memory = setMemory(undefined, ['players', 1, 'name'], 'Ada');
    memory = setMemory(memory, ['players', 2], { name: 'Bo' });
    expect(memory).toEqual({ players: [{ name: 'Ada' }, { name: 'Bo' }] });
    expect(() => setMemory(memory, ['players', 4], 1)).toThrow(/skips positions/);
    memory = setMemory(memory, ['players', 1], undefined);
    expect(memory).toEqual({ players: [{ name: 'Bo' }] });
    expect(setMemory(memory, [], undefined)).toBeUndefined();
  });

  it('edit memory where structuredClone is missing, as in the server module, keeping copies apart', () => {
    vi.stubGlobal('structuredClone', undefined);
    try {
      const value = { name: 'Ada', tags: ['red', { seat: 1 }] };
      const memory = setMemory({ old: [1, 2], keep: { a: true } }, ['players', 1], value);
      expect(memory).toEqual({ old: [1, 2], keep: { a: true }, players: [{ name: 'Ada', tags: ['red', { seat: 1 }] }] });
      value.tags.push('changed');
      expect(memory!.players).toEqual([{ name: 'Ada', tags: ['red', { seat: 1 }] }]);
      expect(setMemory(memory, ['old'], undefined)).toEqual({ keep: { a: true }, players: [{ name: 'Ada', tags: ['red', { seat: 1 }] }] });
      expect(memory!.old).toEqual([1, 2]);
      expect(setMemory(undefined, [], { score: { red: 3 } })).toEqual({ score: { red: 3 } });
      const p = applyCommand({ ...starterTable(), memory: { sockets: ['a', 'b'], score: 1 } }, { type: 'memory', changes: [{ path: ['sockets'] }] });
      expect(p.memory).toEqual({ score: 1 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('find the functions buttons can call and report syntax errors with their line', () => {
    expect(scriptFunctions([{ source: 'function rollAll() end\nlocal function hidden() end\nui = {}\nfunction ui.reset() end\nscore = function() end\n-- function commented() end\nfunction onLoad() end' }]))
      .toEqual(['rollAll', 'score', 'ui.reset']);
    expect(checkScriptSyntax('function x()\n  if true then\nend', 'Rules')).toMatchObject({ line: 3 });
    expect(checkScriptSyntax('return 1')).toBeUndefined();
  });

  it('let scripts deal from stacks and turn pieces', () => {
    const p = withScript(`function deal()
      local deck = game.stacks()[1]
      local cards = game.draw(deck.id, "player-2", 3)
      memory.dealt = #cards
      local die = game.pieces({ kind = "dice" })[1]
      game.setRow(die, 6)
      game.shuffle(deck.id)
    end`);
    const dealt = applyCommand(p, call('deal'));
    expect(errors(dealt)).toEqual([]);
    expect(dealt.instances.filter(i => i.holder === 'player-2')).toHaveLength(3);
    expect(dealt.instances.find(i => p.components.find(c => c.id === i.componentId)?.kind === 'dice')?.row).toBe(5);
  });

  it('let scripts take one piece out of a stack, and put cards from hands back onto a stack', () => {
    const p = withScript(`function pull()
        local top = game.stacks()[1].top
        game.extract(top, 50, 60)
        memory.pulled = top.id
      end
      function back()
        local deck = game.stacks()[1]
        game.stackOnto(game.draw(deck.id, "player-2", 2), deck.id)
        memory.before, memory.after = deck.count, game.stackOf(deck.id).count
      end
      function loose() game.extract(game.pieces({ kind = "dice" })[1]) end`);
    const pulled = applyCommand(p, call('pull'));
    expect(errors(pulled)).toEqual([]);
    const top = pulled.instances.find(i => i.id === pulled.memory!.pulled)!;
    expect([top.x, top.y, top.stack ?? undefined]).toEqual([50, 60, undefined]);
    const back = applyCommand(p, call('back'));
    expect(errors(back)).toEqual([]);
    expect(back.memory!.after).toBe(back.memory!.before);
    expect(back.instances.some(i => i.holder === 'player-2')).toBe(false);
    expect(errors(applyCommand(p, call('loose')))[0]).toMatch(/game.extract takes a piece that is in a stack/);
  });
});
