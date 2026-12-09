// The scripting guide: docs/scripting.md is written from this (npm run docs:scripting), and AI tools return it from
// get_script_reference. The events and the game API come from the same lists as the script editor's Reference tab, and
// the examples are run by tests/scripting-guide.test.ts, so the guide can't drift from the engine.
import { SCRIPT_API, SCRIPT_HANDLERS } from './scripting';
import { WILDWOOD_SCRIPT } from './wildwood';
import { SCRIPTING_GUIDE_RAW_URL, SCRIPTING_GUIDE_URL } from './links';

/** An example script, and the functions tests run on a Wildwood table (with the extra components it names) to prove it works. */
export interface GuideExample {
  title: string; intro: string; source: string;
  run: { name: string; args?: unknown[] }[];
  /** Components the example needs that Wildwood doesn't have. */
  needs?: { kind: 'popup' | 'button'; name: string }[];
  /** update(dt) ticks to run after the functions. */
  ticks?: number;
}

export const GUIDE_EXAMPLES: GuideExample[] = [
  {
    title: 'A button that counts presses',
    intro: 'Make a button component, choose `press` under **When pressed, run**, and add a text layer reading `{{memory.presses}}` to any component: it updates for every player.',
    source: String.raw`function press(button, player)
  memory.presses = (memory.presses or 0) + 1
  local who = player and player.name or "Someone"
  game.announce(who .. " pressed it (" .. memory.presses .. ")")
end`,
    run: [{ name: 'press' }, { name: 'press' }],
  },
  {
    title: 'Shuffle a deck and deal to every seat',
    intro: 'Finds the stack whose top card is a Spirit card, shuffles it, and deals two cards into every seat’s hand.',
    source: String.raw`local function deckOf(componentName)
  for _, stack in ipairs(game.stacks()) do
    if stack.top and stack.top.component == componentName then return stack end
  end
end

function deal(button, player)
  local deck = deckOf("Spirit cards")
  if not deck then
    game.announce("There is no deck of Spirit cards on the table.")
    return
  end
  game.shuffle(deck)
  for _, seat in ipairs(game.players()) do
    game.draw(deck, seat, 2)
  end
end`,
    run: [{ name: 'deal' }],
  },
  {
    title: 'React to dice',
    intro: 'Event handlers run inside the player’s action. A die’s `row` is its face’s variant, counting from 1.',
    source: String.raw`function onRoll(pieces, player)
  for _, die in ipairs(pieces) do
    if die.row == 6 then
      game.announce((player and player.name or "Someone") .. " rolled a six!")
    end
  end
end`,
    run: [],
  },
  {
    title: 'Keep the turn until the player has rolled',
    intro: 'With **Table → Turn tracker** on, a locked turn can’t be ended or given away by players; End turn says why.',
    source: String.raw`function onTurnStart(player)
  memory.rolled = false
  game.lockTurn("Roll the dice first.")
end

function onRoll(pieces, player)
  if player and player.isTurn then
    memory.rolled = true
    game.unlockTurn()
  end
end`,
    run: [],
  },
  {
    title: 'Ask with a popup',
    intro: 'A popup component named “Choice” has layers named “Yes” and “No”, and `answer` under **When a layer is clicked, run**. Only the player who pressed sees it.',
    source: String.raw`function ask(button, player)
  if not player then return end
  game.popup("Choice", { players = player, data = { question = "Draw a card?" } })
end

function answer(popup, player, layer)
  if layer == "Yes" then
    game.announce(player.name .. " said yes.")
  end
  game.closePopup(popup.id, player)
end`,
    run: [{ name: 'ask' }],
    needs: [{ kind: 'popup', name: 'Choice' }],
  },
  {
    title: 'A timer',
    intro: '`update(dt)` runs every few seconds while players are at the table (**Table → Script update every (s)**); in a live room the server runs it.',
    source: String.raw`function startTimer(button, player)
  memory.timer = 30
end

function update(dt)
  if memory.timer and memory.timer > 0 then
    memory.timer = math.max(0, memory.timer - dt)
    if memory.timer == 0 then game.announce("Time's up!") end
  end
end`,
    run: [{ name: 'startTimer' }],
    ticks: 2,
  },
];

/** The API's sections, in order, by entry name; anything not listed lands in "Other". */
const SECTIONS: { title: string; names: string[] }[] = [
  { title: 'Reading the table', names: ['game.pieces', 'game.piece', 'game.hand', 'game.stackOf', 'game.stacks', 'game.components', 'game.component', 'game.players', 'game.player', 'game.currentPlayer', 'game.actor', 'game.settings'] },
  { title: 'Moving and changing pieces', names: ['game.move', 'game.moveBy', 'game.rotate', 'game.setRotation', 'game.flip', 'game.setFaceUp', 'game.setScale', 'game.setRow', 'game.setInput', 'game.roll', 'game.toFront', 'game.toBack', 'game.spawn', 'game.addBag', 'game.delete'] },
  { title: 'Empty pieces, locks and hiding', names: ['game.lock', 'game.unlock', 'game.lockOrder', 'game.hide', 'game.group', 'game.setParent', 'game.combine', 'game.ungroup', 'game.lockGroup', 'game.hideGroup', 'game.hideFrom'] },
  { title: 'Stacks and hands', names: ['game.stack', 'game.stackOnto', 'game.unstack', 'game.extract', 'game.setStackFilter', 'game.shuffle', 'game.draw', 'game.give', 'game.play'] },
  { title: 'Grids', names: ['game.grids', 'game.gridPoint', 'game.gridPoints', 'game.addGridPoints', 'game.nearestGridPoint', 'game.snapTo', 'game.piecesAt'] },
  { title: 'Pivots', names: ['game.pivots', 'game.pivot'] },
  { title: 'Turns and seats', names: ['game.endTurn', 'game.setTurn', 'game.lockTurn', 'game.unlockTurn', 'game.setTurnOrder', 'game.addPlayer', 'game.setPlayer', 'game.movePlayer', 'game.removePlayer'] },
  { title: 'Messages and popups', names: ['game.announce', 'game.ping', 'game.popup', 'game.closePopup', 'game.popups', 'game.log'] },
  { title: 'Randomness, undo and data', names: ['game.random', 'game.beginNoUndo', 'game.endNoUndo', 'json.encode', 'json.decode', 'memory'] },
];
const anchor = (title: string) => title.toLowerCase().replace(/[^a-z0-9 -]/g, '').trim().replace(/ +/g, '-');
const lua = (source: string) => '```lua\n' + source.trim() + '\n```';

function apiReference() {
  const listed = new Set(SECTIONS.flatMap(section => section.names));
  const sections = [...SECTIONS, { title: 'Other', names: SCRIPT_API.map(entry => entry.name).filter(name => !listed.has(name)) }].filter(section => section.names.length);
  return sections.map(section => [`### ${section.title}`, '', ...section.names.flatMap(name => {
    const entry = SCRIPT_API.find(item => item.name === name);
    return entry ? [`#### \`${entry.name}${entry.args}\``, '', entry.doc, ''] : [];
  })].join('\n')).join('\n');
}
function events() {
  return ['| Event | When |', '| --- | --- |', ...SCRIPT_HANDLERS.map(handler => `| \`${handler.name}${handler.args}\` | ${handler.doc.replace(/\|/g, '\\|')} |`)].join('\n');
}

/** The whole guide, as Markdown. */
export function scriptingGuide() {
  const contents = ['Quick start', 'How scripts run', 'Calling your functions', 'Events', 'Values scripts see', 'The game API', 'Memory', 'Bindings', 'Undo',
    'Popups', 'Messages for some seats', 'Turns', 'Examples', 'A complete example: Wildwood', 'Checklist for AI assistants'];
  return `<!-- Written by npm run docs:scripting from src/scriptingGuide.ts: edit that file, not this one. -->
# Stoliki scripting guide

Stoliki projects can carry **Lua scripts**: buttons and table events run them for everyone at the table. This guide
covers everything a script can do, for people writing scripts and for AI assistants writing them for you. Give an
assistant this page’s address, or the raw file at ${SCRIPTING_GUIDE_RAW_URL}; Stoliki’s AI tools also return it from
\`get_script_reference\`. (This page: ${SCRIPTING_GUIDE_URL}.)

${contents.map(title => `- [${title}](#${anchor(title)})`).join('\n')}

## Quick start

1. Open **Actions → Scripting → Scripts**. **+** adds a script; a project’s scripts load in list order and share their globals.
2. Write a global function and press **Save** (Ctrl+S). Saving shares it with everyone and runs \`onLoad\`.
3. Run it: pick it in the editor and press **Run** (Ctrl+Enter), or make a button for it (**Create component → Buttons**,
   then **When pressed, run** in its Behavior tab).
4. Read the **Console** below the editor: \`print()\` output, errors with a link to the line, and announcements.

${lua(GUIDE_EXAMPLES[0].source)}

## How scripts run

- **Lua 5.3**, run by [Fengari](https://fengari.io/) inside the same command engine as every other table action.
- **Every run starts fresh:** it loads the scripts, calls one function and ends, so plain Lua globals don’t survive
  between runs. Keep anything that should last in [\`memory\`](#memory).
- **Deterministic:** \`math.random\` and \`game.random\` draw from a seed carried by the action, so every player sees the same
  result. There is no clock, file, network, \`require\` or \`load\`.
- **Limits:** a run that executes more than about 5 million Lua instructions is stopped. Integers are 32-bit (larger whole
  numbers become floats).
- **Live rooms:** the server runs scripts (each browser runs the same script at once to show the result early), so every
  player, and players who join later, see the same table and memory. Only the host edits scripts unless the host turns on
  **Table → Players can edit scripts**.
- **Table rules apply:** locked pieces must be unlocked (\`game.unlock\`) before they move, and taking from or giving to hands
  respects each hand’s permissions. Viewers (players without a seat) can’t run functions.
- **Errors:** a failing call (a Lua error or a refused action) changes nothing and logs its error with the script line.
  If an event handler fails, its error is logged and the player’s action still happens.

## Calling your functions

Global functions are what players and the app can call. Each gets the piece (or popup) it was called from and the seat
that called it, either of which may be \`nil\`:

| Called by | Arguments |
| --- | --- |
| A button piece (its **When pressed, run**), or **Run** on a selected piece with a **Script action** | \`(piece, player)\`; a button adds the pressed layer’s name and path |
| A button nested in another component’s piece (the nested button’s **When pressed, run**) | \`(piece, player, layer, path)\`, with the piece it’s in |
| Submitting an input field (its **When submitted, run**), on its own or nested in a piece | \`(piece, player, value, field)\`: \`field\` is \`""\` for the piece’s own field |
| A popup layer click (the popup’s **When a layer is clicked, run**) | \`(popup, player, layer, path)\`: the clicked layer’s name and the names of the layers it’s in, outermost first |
| **Run** in the script editor | \`(nil, player)\`, as yourself |
| Stoliki’s AI tools (\`call_function\`) | \`(piece, player, ...args)\` |
| Events | see [Events](#events) |

Local functions (\`local function helper()\`) can’t be called from outside; use them for helpers.

## Events

Define any of these global functions and the app calls them. \`player\` is the seat whose action caused the event, or
\`nil\`. Actions that scripts perform don’t trigger events.

${events()}

## Values scripts see

Pieces, stacks and seats can be passed to the API as ids or as the tables it returns, and most actions take one or a list.

- **Piece:** \`{ id, componentId, component, kind, row, data, x, y, rotation, scale, faceUp, locked, orderLocked, holder,
  stack, group, snap, lock, orderLock, hide }\`. \`row\` is its variant, **counting from 1**; \`data\` is that variant’s CSV
  row (\`piece.data.name\`); \`component\` is the component’s name; \`holder\` is the seat id holding it in a hand; \`x\`, \`y\`
  are where its component’s pivot is (its centre unless the component sets another), the point it turns about;
  \`snap\` is \`{ grid, point, label?, piece? }\` when that point rests on a grid point. Pieces are snapshots: read them again after
  changing them.
- **Seat (player):** \`{ id, name, color, seat, isTurn }\`, where \`seat\` is its number in turn order (from 1). Wherever a
  seat is expected you can pass its id, its name, its number or the table.
- **Stack:** \`{ id, pieces, top, count, x, y, persistent, filter, bag }\`; \`top\` is its top piece and \`pieces\` lists them
  bottom to top. \`bag\` names the bag component when the stack is a bag (bags shuffle what goes in; an infinite bag
  always holds one copy of the piece it hands out).
- **Component:** \`{ id, name, kind, variants, data, tags }\`; \`data\` is its CSV rows.
- **Popup:** \`{ id, component, row, data, players, closedBy, player }\`.
- **Grids and points:** grids are named by id or name. Points are \`"col,row"\` on square grids, axial \`"q,r"\` on hex
  grids, and their own ids on points grids (with a \`label\`). A grid a piece carries has the id \`"piece id/grid id"\`.

## The game API

${apiReference()}
## Memory

\`memory\` is a table shared by scripts and players and saved with the project (offline, in saves and in live rooms, so
players who join later get it). Change it like any Lua table; it is stored when the function returns.

- It holds text, numbers, true/false, lists and tables: no functions and no \`nil\` values, at most 512 KB as JSON.
- A table whose keys are exactly 1..n is a list; other tables become named values (number keys become text).
- Players edit it in **Actions → Scripting → Memory**; each edit is an undoable action that runs \`onMemoryChanged\`.

## Bindings

Component layers show memory with \`{{memory.score}}\`, \`{{memory.score.red}}\` or \`{{memory.players.1.name}}\` (list
positions from 1). \`{{memory.players.#}}\` is a list’s length, and a list of plain values reads as its items joined with
commas. Bindings work anywhere data bindings do (text, image and font names, visibility conditions), update for every
player as memory changes, and a CSV column of the same name wins.

## Undo

Everything one function call (or one action with its event handlers) does is a single undo step, memory included.
Changes between \`game.beginNoUndo()\` and \`game.endNoUndo()\` stay when players undo that step; every begin needs its end
before the function returns, or the call fails. \`update\`, \`onLoad\` and \`onUnload\` don’t add undo steps.

## Popups

A popup is a component (kind **Popup**) designed like any other, with \`{{fields}}\` from its data rows, that scripts show
on players’ screens instead of putting it on the table. \`game.popup(name, options)\` shows one and returns its id;
\`options\` can set \`players\` (only these seats see it), \`row\`, \`data\` (field values over the row’s) and any of its
on-screen settings for this showing: \`layout\` (\`"layout"\` or \`"fixed"\`), \`anchor\`, \`margin\`, \`fit\`, \`x\`, \`y\`,
\`scale\`, \`blur\`, \`draggable\`, \`closable\`, \`dismiss\` (\`"each"\` or \`"all"\`), \`duration\` and \`closeOnAction\`.
\`game.closePopup(popup?, players?)\` closes one by id, every open popup of a component, or all; \`game.popups()\` lists the
open ones. Open popups are shared table state (at most 50) but outside undo.

## Messages for some seats

\`game.announce(text, players?)\`, \`game.popup\` (its \`players\` option), \`game.closePopup(popup, players?)\` and
\`game.ping(pieces, players?)\` take an optional seat or list of seats: only those seats see the message, popup or pulse,
and without it everyone does (an empty list reaches no one). The console still lists every announcement. Like hidden
hands, this is visual privacy for trusted playtesters, not secrecy.

## Turns

With **Table → Turn tracker** on, one seat has the turn. \`game.endTurn(player?)\` works like the End turn button: the turn
passes to the next seat (or \`player\`) once they take the screen at a shared screen, or right away in a live room, and
\`onTurnEnd\`/\`onTurnStart\` run then. \`game.setTurn(player)\` moves it at once without the turn events.
\`game.lockTurn(reason)\` stops players from ending the turn or giving it away until \`game.unlockTurn()\` (scripts still
can). \`game.setTurnOrder(players)\` puts the listed seats first, in that order; the turn stays with the same player.

Seats can change too. \`game.addPlayer(options)\` adds an empty seat, \`game.setPlayer(player, options)\` moves, turns or
recolours one (and renames it while it's empty), \`game.movePlayer(from, to)\` moves a sitting player to an empty seat
(or out of their seat, without \`to\`), and \`game.removePlayer(player)\` removes an empty seat. A seat table's \`taken\`
says whether a player sits in it.

## Examples

Each of these runs as written (Stoliki’s tests run them on its Wildwood sample).

${GUIDE_EXAMPLES.map(example => `### ${example.title}\n\n${example.intro}\n\n${lua(example.source)}\n`).join('\n')}
## A complete example: Wildwood

The sample project every new workspace starts with. Its script draws amber from a supply, counts it in memory (which a
card shows with a binding), shows popups to some seats, and reacts to pieces snapping onto a path.

${lua(WILDWOOD_SCRIPT)}

## Checklist for AI assistants

- Define functions players call as **globals** (\`function name(piece, player)\`); use \`local\` only for helpers.
- Keep state in \`memory\`: globals reset on every run. Initialise memory in \`onLoad\` or with \`memory.x = memory.x or 0\`.
- Use \`math.random\`/\`game.random\` for chance; never the clock.
- \`player\` and \`piece\` may be \`nil\` (in \`update\`, \`onLoad\`, editor runs): check before using them.
- Pieces are snapshots: read them again (\`game.piece(id)\`) after changing them.
- Lua sees \`row\` counting from **1**; Stoliki’s JSON commands and saved pieces count variants from **0**.
- Find things by name: \`game.component("Spirit cards")\`, \`game.pieces({ component = "Spirit cards", holder = false })\`.
- Unlock locked pieces before moving them; drawing into hands follows each hand’s permissions.
- Keep \`update(dt)\` light: each change it makes is sent to every player.
- Test as you go: **Run** in the editor, or \`call_function\` from the AI tools, and read the console for errors.
`;
}
