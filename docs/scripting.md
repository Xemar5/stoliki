<!-- Written by npm run docs:scripting from src/scriptingGuide.ts: edit that file, not this one. -->
# Stoliki scripting guide

Stoliki projects can carry **Lua scripts**: buttons and table events run them for everyone at the table. This guide
covers everything a script can do, for people writing scripts and for AI assistants writing them for you. Give an
assistant this page’s address, or the raw file at https://raw.githubusercontent.com/Xemar5/stoliki/main/docs/scripting.md; Stoliki’s AI tools also return it from
`get_script_reference`. (This page: https://github.com/Xemar5/stoliki/blob/main/docs/scripting.md.)

- [Quick start](#quick-start)
- [How scripts run](#how-scripts-run)
- [Calling your functions](#calling-your-functions)
- [Events](#events)
- [Values scripts see](#values-scripts-see)
- [The game API](#the-game-api)
- [Memory](#memory)
- [Bindings](#bindings)
- [Undo](#undo)
- [Popups](#popups)
- [Messages for some seats](#messages-for-some-seats)
- [Turns](#turns)
- [Examples](#examples)
- [A complete example: Wildwood](#a-complete-example-wildwood)
- [Checklist for AI assistants](#checklist-for-ai-assistants)

## Quick start

1. Open **Actions → Scripting → Scripts**. **+** adds a script; a project’s scripts load in list order and share their globals.
2. Write a global function and press **Save** (Ctrl+S). Saving shares it with everyone and runs `onLoad`.
3. Run it: pick it in the editor and press **Run** (Ctrl+Enter), or make a button for it (**Create component → Buttons**,
   then **When pressed, run** in its Behavior tab).
4. Read the **Console** below the editor: `print()` output, errors with a link to the line, and announcements.

```lua
function press(button, player)
  memory.presses = (memory.presses or 0) + 1
  local who = player and player.name or "Someone"
  game.announce(who .. " pressed it (" .. memory.presses .. ")")
end
```

## How scripts run

- **Lua 5.3**, run by [Fengari](https://fengari.io/) inside the same command engine as every other table action.
- **Every run starts fresh:** it loads the scripts, calls one function and ends, so plain Lua globals don’t survive
  between runs. Keep anything that should last in [`memory`](#memory).
- **Deterministic:** `math.random` and `game.random` draw from a seed carried by the action, so every player sees the same
  result. There is no clock, file, network, `require` or `load`.
- **Limits:** a run that executes more than about 5 million Lua instructions is stopped. Integers are 32-bit (larger whole
  numbers become floats).
- **Live rooms:** the server runs scripts (each browser runs the same script at once to show the result early), so every
  player, and players who join later, see the same table and memory. Only the host edits scripts unless the host turns on
  **Table → Players can edit scripts**.
- **Table rules apply:** locked pieces must be unlocked (`game.unlock`) before they move, and taking from or giving to hands
  respects each hand’s permissions. Viewers (players without a seat) can’t run functions.
- **Errors:** a failing call (a Lua error or a refused action) changes nothing and logs its error with the script line.
  If an event handler fails, its error is logged and the player’s action still happens.

## Calling your functions

Global functions are what players and the app can call. Each gets the piece (or popup) it was called from and the seat
that called it, either of which may be `nil`:

| Called by | Arguments |
| --- | --- |
| A button piece (its **When pressed, run**), or **Run** on a selected piece with a **Script action** | `(piece, player)`; a button adds the pressed layer’s name and path |
| A button nested in another component’s piece (the nested button’s **When pressed, run**) | `(piece, player, layer, path)`, with the piece it’s in |
| Submitting an input field (its **When submitted, run**), on its own or nested in a piece | `(piece, player, value, field)`: `field` is `""` for the piece’s own field |
| A popup layer click (the popup’s **When a layer is clicked, run**) | `(popup, player, layer, path)`: the clicked layer’s name and the names of the layers it’s in, outermost first |
| **Run** in the script editor | `(nil, player)`, as yourself |
| Stoliki’s AI tools (`call_function`) | `(piece, player, ...args)` |
| Events | see [Events](#events) |

Local functions (`local function helper()`) can’t be called from outside; use them for helpers.

## Events

Define any of these global functions and the app calls them. `player` is the seat whose action caused the event, or
`nil`. Actions that scripts perform don’t trigger events.

| Event | When |
| --- | --- |
| `onLoad()` | After the scripts are saved or reloaded. Set up memory here. |
| `onUnload()` | Before the scripts are replaced or reloaded. |
| `update(dt)` | Every few seconds while players are at the table (Table settings choose how often); dt is the seconds since the last update. |
| `onMemoryChanged(changes, player)` | A player edited memory. Each change has path (such as "score.red"), keys, value and old. |
| `onSpawn(pieces, player)` | Pieces were added to the table. |
| `onDelete(pieces, player)` | Pieces were deleted (as they were just before). |
| `onDraw(hand, pieces, player)` | Pieces went into a hand; hand is the seat holding them now. |
| `onPlay(hand, pieces, player)` | Pieces left a hand for the table; hand is the seat that held them. |
| `onStack(stack, pieces, player)` | Pieces joined a stack. |
| `onMove(pieces, player)` | Table pieces moved. |
| `onRotate(pieces, player)` | Table pieces turned. |
| `onFlip(pieces, player)` | Table pieces turned over. |
| `onRoll(pieces, player)` | Dice were rolled; piece.row is the face they landed on. |
| `onShuffle(stack, player)` | A stack was shuffled. |
| `onTurnEnd(previous, next)` | The turn passed from one seat to the next. |
| `onTurnStart(player)` | A seat’s turn began. |
| `onSnap(pieces, player)` | Table pieces snapped to grid points; piece.snap is { grid, point } for each. |
| `onUnstack(stack, pieces, player)` | Pieces left a stack (taken off, drawn, or the stack spread out); stack is as it is now, or as it was when it’s gone. |
| `onLock(pieces, player)` | Table pieces were locked or unlocked; piece.locked tells which. |
| `onHide(pieces, player)` | Table pieces were hidden or shown again; piece.hidden and piece.hiddenFrom tell from whom. |
| `onScale(pieces, player)` | Table pieces were resized. |
| `onRowChange(pieces, player)` | Pieces show another variant, page or face (not by rolling, which is onRoll). |
| `onClick(piece, player)` | A player clicked a piece without dragging it (locked pieces too). |
| `onInput(piece, player, value, field)` | A player changed an input field’s text: as they type, or when they submit a delayed one. field is "" for the piece’s own field, or the path of a nested one (piece.inputs has every field’s text). |
| `onPickUp(pieces, player)` | A player started dragging table pieces (whole stacks, or a piece taken off one). |
| `onHover(piece, player)` | A player’s pointer came to rest on a piece (once, until it moves to another). |
| `onSeat(player, previous)` | A player sat down at a seat: player is the seat they took, previous the one they left (nil when they had none). At a shared screen, switching to another seat counts. |

## Values scripts see

Pieces, stacks and seats can be passed to the API as ids or as the tables it returns, and most actions take one or a list.

- **Piece:** `{ id, componentId, component, kind, row, data, x, y, rotation, scale, faceUp, locked, orderLocked, holder,
  stack, group, snap, lock, orderLock, hide }`. `row` is its variant, **counting from 1**; `data` is that variant’s CSV
  row (`piece.data.name`); `component` is the component’s name; `holder` is the seat id holding it in a hand; `x`, `y`
  are where its component’s pivot is (its centre unless the component sets another), the point it turns about;
  `snap` is `{ grid, point, label?, piece? }` when that point rests on a grid point. Pieces are snapshots: read them again after
  changing them.
- **Seat (player):** `{ id, name, color, seat, isTurn }`, where `seat` is its number in turn order (from 1). Wherever a
  seat is expected you can pass its id, its name, its number or the table.
- **Stack:** `{ id, pieces, top, count, x, y, persistent, filter, bag }`; `top` is its top piece and `pieces` lists them
  bottom to top. `bag` names the bag component when the stack is a bag (bags shuffle what goes in; an infinite bag
  always holds one copy of the piece it hands out).
- **Component:** `{ id, name, kind, variants, data, tags }`; `data` is its CSV rows.
- **Popup:** `{ id, component, row, data, players, closedBy, player }`.
- **Grids and points:** grids are named by id or name. Points are `"col,row"` on square grids, axial `"q,r"` on hex
  grids, and their own ids on points grids (with a `label`). A grid a piece carries has the id `"piece id/grid id"`.

## The game API

### Reading the table

#### `game.pieces(filter?)`

Every piece (table first, in table order, then hands). filter is a table such as { component = "Spirit cards", kind = "card", holder = false, stack = id, row = 2, locked = true } or a function(piece) returning true to keep it.

#### `game.piece(id)`

One piece, or nil. Pieces are snapshots: read them again after changing them.

#### `game.hand(player)`

The pieces in a seat’s hand, in order.

#### `game.stackOf(idOrPiece)`

The stack a piece is in (or a stack by id): { id, pieces (bottom to top), top, count, x, y, persistent, filter }, or nil. filter.anyOf lists rules { has = {...}, lacks = {...} }.

#### `game.stacks()`

Every stack on the table, including empty persistent ones.

#### `game.components()`

Every component: { id, name, kind, variants, data, tags } (tags are its stack tags).

#### `game.component(nameOrId)`

One component, or nil.

#### `game.players()`

The seats in turn order: { id, name, color, seat, isTurn, x, y, rotation, taken } (taken: a player sits in it).

#### `game.player(idOrNameOrSeat)`

One seat, or nil.

#### `game.currentPlayer()`

The seat whose turn it is, or nil.

#### `game.actor()`

The seat whose action ran this script, or nil (updates, or a player watching).

#### `game.settings()`

Table settings: { grid, snap, gridSize, hands, turns }.

### Moving and changing pieces

#### `game.move(pieces, x, y)`

Moves pieces (with their whole stacks) so the first lands at x, y; the others keep their places around it.

#### `game.moveBy(pieces, dx, dy)`

Moves pieces (with their whole stacks) by dx, dy.

#### `game.rotate(pieces, degrees)`

Turns pieces by degrees.

#### `game.setRotation(pieces, degrees)`

Turns pieces to an angle.

#### `game.flip(pieces)`

Turns pieces (or whole stacks) over.

#### `game.setFaceUp(pieces, faceUp)`

Shows the front (true) or the back (false).

#### `game.setScale(pieces, scale)`

Sizes pieces (0.01 to 5).

#### `game.setRow(pieces, row)`

Shows variant, page or face number row (from 1).

#### `game.setInput(piece, text, field?)`

Sets the text of an input field piece (or of the field nested at path field), as if a player typed it; a field bound two way sets its source.

#### `game.roll(dice)`

Rolls dice and returns them; piece.row is the face rolled.

#### `game.toFront(pieces)`

Raises pieces above the others.

#### `game.toBack(pieces)`

Lowers pieces below the others (boards stay underneath).

#### `game.spawn(component, options?)`

Adds a piece and returns its id. options: { x, y, row, rotation, scale, faceUp, locked, count } (count returns a list of ids).

#### `game.addBag(bag, options?)`

Puts a bag component on the table and returns its stack id: an endless bag hands out its piece without running out. options: { x, y }.

#### `game.delete(pieces)`

Removes pieces.

### Empty pieces, locks and hiding

#### `game.lock(pieces, locked?, players?)`

Locks pieces in place for everyone (or with false for no one), and players are the exceptions: with locked, seats that may still move them (seats that join later are locked out); with false, the only seats they’re locked for. Scripts follow locks for everyone: unlock pieces to move them.

#### `game.unlock(pieces)`

Unlocks pieces for everyone.

#### `game.lockOrder(pieces, locked?, players?)`

Keeps pieces in their places in the table order and in the pieces holding them (or lets them go with false), with players as for game.lock; they can still move on the table.

#### `game.hide(pieces, hidden?, players?)`

Hides table pieces (with their stacks) from everyone (or with false from no one), with players as the exceptions: with hidden, seats that still see them (seats that join later don’t); with false, the only seats they’re hidden from.

#### `game.group(pieces, options?)`

Puts pieces (whole stacks with them, and what they hold) in a new empty piece and returns its id: a piece with nothing to show that they move, turn, flip and scale with. options: { name, parent, x, y }: name defaults to "Empty"; parent is the piece it goes in (an empty piece by name or id, or any piece), by default the first piece’s; x, y is where it goes (by default the middle of its pieces; needed when pieces is an empty list). Pieces whose place in the order is locked can’t move into it: unlock their order first (game.lockOrder).

#### `game.setParent(pieces, parent?)`

Moves pieces (whole stacks with them, and what they hold) into another piece (an empty piece by name or id, or any piece on the table), or to the top level when parent is nil. They stay where they are, and from then on move, turn, flip and scale with it.

#### `game.combine(piece, combined?)`

Makes a piece one piece with everything it holds (or separate again with false): clicking any of them picks it, and it goes into hands, stacks and bags as one piece.

#### `game.ungroup(piece)`

Takes out what a piece holds (an empty piece by name or id, or any piece), up into its own parent; an empty piece is removed.

#### `game.lockGroup(piece, locked?, order?, players?)`

Locks a piece (an empty piece by name or id, or any piece), holding it and everything it holds in place, or unlocks it with false; with order true, it locks or unlocks its place in the order instead. players are the exceptions, as for game.lock.

#### `game.hideGroup(piece, hidden?, players?)`

Hides a piece and everything it holds (an empty piece by name or id, or any piece) from everyone, or with false from no one, with players as the exceptions, as for game.hide.

#### `game.hideFrom(pieces, players)`

Hides table pieces (with their stacks) from these seats only, the same as game.hide(pieces, false, players); an empty list {} shows them to everyone. piece.hiddenFrom lists the seats they are hidden from, and piece.hide their setting { everyone, players }.

### Stacks and hands

#### `game.stack(pieces)`

Stacks pieces (the first at the bottom) and returns the stack id.

#### `game.stackOnto(pieces, stack)`

Puts pieces on top of a stack or piece (or an empty persistent stack); cards from hands too.

#### `game.unstack(stack)`

Spreads a stack out.

#### `game.extract(piece, x?, y?)`

Takes one piece out of its stack onto the table, at x, y (where the stack is when left out).

#### `game.setStackFilter(stack, rules)`

Sets which pieces may join a stack: a list of rules { has = {"blue", "red"}, lacks = {"white"} }; a piece fits when it matches any rule (an empty list takes any piece).

#### `game.shuffle(stack)`

Shuffles a stack.

#### `game.draw(stack, player?, count?, faceUp?)`

Draws count pieces (1) from the top of a stack into a hand (the acting or current seat) and returns them.

#### `game.give(pieces, player, faceUp?)`

Puts pieces from the table or another hand into a seat’s hand.

#### `game.play(pieces, x, y)`

Puts held pieces on the table at x, y.

### Grids

#### `game.grids()`

The grids, first (highest priority) first: those pieces carry (topmost piece first), then the table’s. { id, name, shape ("square", "hex" or "points"), visible, snap, size, sizeY, offsetX, offsetY, orientation, rotation, radius, tags }; a grid a piece carries also has piece and bounds { x, y, width, height }, its id is "piece id/grid id", and its offsets and bounds are in the component’s own coordinates.

#### `game.gridPoint(grid, point)`

A grid point { grid, point, x, y, rotation, label } on the table, or nil. point is "col,row" (square), "q,r" (hex) or a point id (points grids); two numbers work too: game.gridPoint(grid, 2, 3).

#### `game.gridPoints(grid)`

The points of a points grid, on the table (nil for square and hex grids).

#### `game.addGridPoints(grid, points, groups?)`

Adds snap points to a table points grid (by name or id): each { id, x, y, group, rotation, label }, in table coordinates; a point with an existing id moves. groups adds point groups for the Points panel, each { id, name, parent }.

#### `game.nearestGridPoint(x, y, grid?)`

The grid point nearest to x, y: of one grid, or of any grid.

#### `game.snapTo(pieces, grid, point)`

Puts pieces (with their stacks) on a grid point, turned to its rotation if it has one.

#### `game.piecesAt(grid, point)`

The table pieces snapped to a grid point.

### Pivots

#### `game.pivots(piece)`

The pivot layers of the face a table piece shows, on the table: a list of { name, x, y, path } (path: the layers it is in, outermost first), in layer order. Hidden layers’ pivots are left out. A pivot whose place depends on a layer hugging its text (laid out by the font) raises an error.

#### `game.pivot(piece, name)`

The first pivot layer called name on the face a table piece shows, as { name, x, y, path } on the table, or nil.

### Turns and seats

#### `game.endTurn(player?)`

Ends the turn as the End turn button does, passing it to the next seat (or to player). It doesn’t pass yet: a shared (hotseat) screen first asks to pass the screen, and the turn passes when the next player takes it (Back to the current player keeps it); in a live room it passes right after. onTurnEnd and onTurnStart run when it passes, so do what a turn change brings there.

#### `game.setTurn(player)`

Gives the turn to a seat at once, without End turn’s curtain choice or the onTurnEnd and onTurnStart events (a shared screen still asks to pass the screen, with no way back). Moving the turn drops a turn pass waiting to be taken.

#### `game.lockTurn(reason?)`

Stops players ending the turn or giving it to another seat (End turn, or picking a seat at a shared screen) until game.unlockTurn(): End turn is unavailable and says reason (or “The turn can’t end yet.”). Scripts can still pass it. Undo puts the lock back as it was.

#### `game.unlockTurn()`

Lets players end the turn again (see game.lockTurn).

#### `game.setTurnOrder(players)`

Rearranges the seats into a new turn order: the seats listed (a seat or a list of seats) come first, in that order, and the others follow in the order they had. The turn stays with the same player; seat numbers follow the new order.

#### `game.addPlayer(options?)`

Adds an empty seat after the others in turn order and returns it. options: { name, color, x, y, rotation }; left out, it is called "Player N" and takes the next free spot around the table. Players take it like any empty seat.

#### `game.setPlayer(player, options)`

Changes a seat and returns it. options: { name, color, x, y, rotation, handFaceUp, allowHandInsert, allowHandTake, tableHandHidden, tableHandUnlocked }; what is left out stays. A taken seat keeps its player’s name.

#### `game.movePlayer(from, to?)`

Moves the player sitting in a seat to an empty seat, as when players change seats themselves: seats keep their hands, colours and places, and the seat they move to takes their name. Without to, they leave their seat and watch. A player moves only between seats that are both game masters’ seats, or both not. onSeat doesn’t run for it. Returns the seat they sit in now, or nil.

#### `game.removePlayer(player)`

Removes an empty seat; the cards in its hand are laid out on the table where it was. A taken seat stays (game.movePlayer can empty it first).

### Messages and popups

#### `game.announce(text, players?)`

Shows a message to everyone at the table, or only to these seats (a seat or a list of seats; an empty list reaches no one). The console lists it either way.

#### `game.ping(pieces, players?)`

Highlights pieces for every player (or only these seats), like pressing P (not an undo step).

#### `game.popup(popup, options?)`

Shows a popup component on screen and returns its id. options: { players, row, data = { field = "value" }, layout ("layout" or "fixed"), anchor ("center", "top", "top-left", ...), margin, fit ("none", "shrink" or "fill"), x, y, scale, blur, draggable, closable, dismiss ("each" or "all"), duration, closeOnAction }; settings left out come from the popup’s Behavior tab. players limits it to these seats; data fills its {{fields}}. Clicking one of its layers runs its script action with (popup, player, layer name).

#### `game.closePopup(popup?, players?)`

Closes a popup (by id, or every open popup of a popup component), or all popups when nil: for everyone, or only for these seats.

#### `game.popups()`

The open popups: { id, component, row, data, players (nil: everyone), closedBy, player (who opened it) }.

#### `game.log(...)`

Writes to the script console, like print.

### Randomness, undo and data

#### `game.random(m?, n?)`

A random number, like math.random. Both draw from the action’s seed, so every device agrees.

#### `game.beginNoUndo()`

Changes until game.endNoUndo() stay when players undo this action. Every begin needs its end before the function returns.

#### `game.endNoUndo()`

Ends a game.beginNoUndo() section.

#### `json.encode(value)`

Turns a value into JSON text.

#### `json.decode(text)`

Reads JSON text into a value.

#### `memory`

The shared memory table. Change it like any table; it is saved when the function returns. Lists are tables with keys 1..n.

## Memory

`memory` is a table shared by scripts and players and saved with the project (offline, in saves and in live rooms, so
players who join later get it). Change it like any Lua table; it is stored when the function returns.

- It holds text, numbers, true/false, lists and tables: no functions and no `nil` values, at most 512 KB as JSON.
- A table whose keys are exactly 1..n is a list; other tables become named values (number keys become text).
- Players edit it in **Actions → Scripting → Memory**; each edit is an undoable action that runs `onMemoryChanged`.

## Bindings

Component layers show memory with `{{memory.score}}`, `{{memory.score.red}}` or `{{memory.players.1.name}}` (list
positions from 1). `{{memory.players.#}}` is a list’s length, and a list of plain values reads as its items joined with
commas. Bindings work anywhere data bindings do (text, image and font names, visibility conditions), update for every
player as memory changes, and a CSV column of the same name wins.

## Undo

Everything one function call (or one action with its event handlers) does is a single undo step, memory included.
Changes between `game.beginNoUndo()` and `game.endNoUndo()` stay when players undo that step; every begin needs its end
before the function returns, or the call fails. `update`, `onLoad` and `onUnload` don’t add undo steps.

## Popups

A popup is a component (kind **Popup**) designed like any other, with `{{fields}}` from its data rows, that scripts show
on players’ screens instead of putting it on the table. `game.popup(name, options)` shows one and returns its id;
`options` can set `players` (only these seats see it), `row`, `data` (field values over the row’s) and any of its
on-screen settings for this showing: `layout` (`"layout"` or `"fixed"`), `anchor`, `margin`, `fit`, `x`, `y`,
`scale`, `blur`, `draggable`, `closable`, `dismiss` (`"each"` or `"all"`), `duration` and `closeOnAction`.
`game.closePopup(popup?, players?)` closes one by id, every open popup of a component, or all; `game.popups()` lists the
open ones. Open popups are shared table state (at most 50) but outside undo.

## Messages for some seats

`game.announce(text, players?)`, `game.popup` (its `players` option), `game.closePopup(popup, players?)` and
`game.ping(pieces, players?)` take an optional seat or list of seats: only those seats see the message, popup or pulse,
and without it everyone does (an empty list reaches no one). The console still lists every announcement. Like hidden
hands, this is visual privacy for trusted playtesters, not secrecy.

## Turns

With **Table → Turn tracker** on, one seat has the turn. `game.endTurn(player?)` works like the End turn button: the turn
passes to the next seat (or `player`) once they take the screen at a shared screen, or right away in a live room, and
`onTurnEnd`/`onTurnStart` run then. `game.setTurn(player)` moves it at once without the turn events.
`game.lockTurn(reason)` stops players from ending the turn or giving it away until `game.unlockTurn()` (scripts still
can). `game.setTurnOrder(players)` puts the listed seats first, in that order; the turn stays with the same player.

Seats can change too. `game.addPlayer(options)` adds an empty seat, `game.setPlayer(player, options)` moves, turns or
recolours one (and renames it while it's empty), `game.movePlayer(from, to)` moves a sitting player to an empty seat
(or out of their seat, without `to`), and `game.removePlayer(player)` removes an empty seat. A seat table's `taken`
says whether a player sits in it.

## Examples

Each of these runs as written (Stoliki’s tests run them on its Wildwood sample).

### A button that counts presses

Make a button component, choose `press` under **When pressed, run**, and add a text layer reading `{{memory.presses}}` to any component: it updates for every player.

```lua
function press(button, player)
  memory.presses = (memory.presses or 0) + 1
  local who = player and player.name or "Someone"
  game.announce(who .. " pressed it (" .. memory.presses .. ")")
end
```

### Shuffle a deck and deal to every seat

Finds the stack whose top card is a Spirit card, shuffles it, and deals two cards into every seat’s hand.

```lua
local function deckOf(componentName)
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
end
```

### React to dice

Event handlers run inside the player’s action. A die’s `row` is its face’s variant, counting from 1.

```lua
function onRoll(pieces, player)
  for _, die in ipairs(pieces) do
    if die.row == 6 then
      game.announce((player and player.name or "Someone") .. " rolled a six!")
    end
  end
end
```

### Keep the turn until the player has rolled

With **Table → Turn tracker** on, a locked turn can’t be ended or given away by players; End turn says why.

```lua
function onTurnStart(player)
  memory.rolled = false
  game.lockTurn("Roll the dice first.")
end

function onRoll(pieces, player)
  if player and player.isTurn then
    memory.rolled = true
    game.unlockTurn()
  end
end
```

### Ask with a popup

A popup component named “Choice” has layers named “Yes” and “No”, and `answer` under **When a layer is clicked, run**. Only the player who pressed sees it.

```lua
function ask(button, player)
  if not player then return end
  game.popup("Choice", { players = player, data = { question = "Draw a card?" } })
end

function answer(popup, player, layer)
  if layer == "Yes" then
    game.announce(player.name .. " said yes.")
  end
  game.closePopup(popup.id, player)
end
```

### A timer

`update(dt)` runs every few seconds while players are at the table (**Table → Script update every (s)**); in a live room the server runs it.

```lua
function startTimer(button, player)
  memory.timer = 30
end

function update(dt)
  if memory.timer and memory.timer > 0 then
    memory.timer = math.max(0, memory.timer - dt)
    if memory.timer == 0 then game.announce("Time's up!") end
  end
end
```

## A complete example: Wildwood

The sample project every new workspace starts with. Its script draws amber from a supply, counts it in memory (which a
card shows with a binding), shows popups to some seats, and reacts to pieces snapping onto a path.

```lua
-- Wildwood's table script: a small taste of scripting. Change it and press Save to try it out.
--
-- Gather amber (the button) draws an amber token from the amber supply into the hand of whoever pressed it (or the
-- current player) and counts it in memory.gathered, which the Amber tally card shows. Every fifth amber, the Amber
-- milestone popup shows on the gatherer's screen alone. Quick rules (the other button) shows a rules panel to whoever
-- pressed it. A wanderer that comes to rest on a stone of the Wanderer's path shows a popup saying where it is. The
-- Grove name field (an input field) keeps what a player types in it and, when they press Enter or click away, names
-- the grove in memory.grove and announces it.

local SUPPLY = "amber-supply"

function gatherAmber(button, player)
  local supply = game.stackOf(SUPPLY)
  if not supply or supply.count == 0 then
    memory.supplyEmpty = true
    game.announce("The amber supply is empty. Put some amber back on it.")
    return
  end
  local seat = player or game.currentPlayer() or game.players()[1]
  if not seat then
    -- No seat to gather into: the amber lands below the button, at its Drop pivot (a pivot layer in its design, which
    -- game.pivot finds on the table wherever the button lies).
    local drop = button and game.pivot(button, "Drop")
    if drop then game.extract(supply.top, drop.x, drop.y) end
    game.announce("Add a seat in Players to gather amber into your hand.")
    return
  end
  game.draw(SUPPLY, seat, 1, true)
  memory.gathered = (memory.gathered or 0) + 1
  -- The Amber tally's "Supply empty" note shows while memory.supplyEmpty is true (its Visible is bound to it).
  local left = game.stackOf(SUPPLY)
  memory.supplyEmpty = not left or left.count == 0
  game.announce(seat.name .. " gathers amber.")
  if memory.gathered % 5 == 0 then
    -- A popup only the gatherer sees (players), its {{name}} and {{count}} fields filled in by data.
    game.popup("Amber milestone", { players = seat, data = { name = seat.name, count = memory.gathered } })
  end
end

-- The Amber milestone popup's script action: clicking one of its layers runs it with that layer's name.
function amberMilestone(popup, player, layer)
  if layer == "Share" then
    game.announce(player.name .. " has gathered " .. popup.data.count .. " amber!")
  end
  if layer == "Share" or layer == "Keep gathering" then
    game.closePopup(popup.id, player)
  end
end

-- The Quick rules button: shows the Quick rules popup to whoever pressed it, or closes it if it's already open for them
-- (game.popups lists the open popups and who they're for).
function showRules(button, player)
  if not player then return end
  for _, popup in ipairs(game.popups()) do
    if popup.component == "Quick rules" and popup.players and popup.players[1] == player.id then
      game.closePopup(popup.id)
      return
    end
  end
  game.popup("Quick rules", { players = player })
end

-- The Grove name field's script action: it runs with what was typed once it's submitted (Enter, or clicking away).
function nameGrove(field, player, value)
  memory.grove = value
  if value ~= "" then
    game.announce((player and player.name or "Someone") .. " names the grove " .. value .. ".")
  end
end

-- Amber put back on the supply fills it again.
function onStack(stack, pieces, player)
  if stack.id == SUPPLY then memory.supplyEmpty = false end
end

function onSnap(pieces, player)
  for _, piece in ipairs(pieces) do
    -- The stones are a grid on the path board; each stone's label names it.
    if piece.component == "Wanderer" and piece.snap and piece.snap.label then
      if piece.snap.label == "Heart of the wood" then
        -- The last stone: a popup over the blurred table, showing the data row of the wanderer's own colour. Whoever
        -- brought it there goes first from now on (the turn stays with whoever has it).
        game.popup("Heart of the wood", { row = piece.row })
        if player then game.setTurnOrder(player) end
      else
        -- A small popup in the corner for everyone, which closes by itself.
        game.popup("Stone reached", { data = { name = piece.data.name, stone = piece.snap.label } })
      end
    end
  end
end
```

## Checklist for AI assistants

- Define functions players call as **globals** (`function name(piece, player)`); use `local` only for helpers.
- Keep state in `memory`: globals reset on every run. Initialise memory in `onLoad` or with `memory.x = memory.x or 0`.
- Use `math.random`/`game.random` for chance; never the clock.
- `player` and `piece` may be `nil` (in `update`, `onLoad`, editor runs): check before using them.
- Pieces are snapshots: read them again (`game.piece(id)`) after changing them.
- Lua sees `row` counting from **1**; Stoliki’s JSON commands and saved pieces count variants from **0**.
- Find things by name: `game.component("Spirit cards")`, `game.pieces({ component = "Spirit cards", holder = false })`.
- Unlock locked pieces before moving them; drawing into hands follows each hand’s permissions.
- Keep `update(dt)` light: each change it makes is sent to every player.
- Test as you go: **Run** in the editor, or `call_function` from the AI tools, and read the console for errors.
