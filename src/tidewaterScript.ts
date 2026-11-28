import { seatPlacementAt } from './domain';

/** The four colours of Tidewater Isles, in seat order. */
export const TIDEWATER_COLORS = [
  { color: 'crimson', name: 'Crimson', fill: '#b8483a', edge: '#5e2018' }, { color: 'azure', name: 'Azure', fill: '#3b6fa8', edge: '#1c3657' },
  { color: 'ivory', name: 'Ivory', fill: '#efe8d4', edge: '#7c7259' }, { color: 'amber', name: 'Amber', fill: '#d99a2b', edge: '#6e4c10' },
];

/** The middle of the table, which the seats face. */
const TABLE_MIDDLE = { x: 980, y: 550 };
const round = (value: number) => Math.round(value * 10) / 10;

/**
 * Where each colour's player sits, clockwise from the bottom: the bottom, left, top and right of the table. `ring` is the
 * spot on the seat ring their pieces are laid out from; the top and bottom seats themselves sit 60 px further out, so
 * the cards fanned above their table hands stay clear of the pieces in front of them. `spots` are where their piles
 * (huts, lighthouses, boardwalks), building costs card and award cards (Longest boardwalk, Strongest guard) lie, in a
 * row across the seat between it and the island.
 */
export const TIDEWATER_SEATS = TIDEWATER_COLORS.map((color, index) => {
  const ring = seatPlacementAt(index * 90);
  const out = index % 2 ? 0 : index ? -60 : 60;
  const dx = TABLE_MIDDLE.x - ring.x, dy = TABLE_MIDDLE.y - ring.y, length = Math.hypot(dx, dy), ux = dx / length, uy = dy / length;
  const reach = Math.abs(ux) > Math.abs(uy) ? 150 : 105, baseX = ring.x + ux * reach, baseY = ring.y + uy * reach;
  const at = (offset: number) => ({ x: round(baseX - uy * offset), y: round(baseY + ux * offset) });
  return { ...color, ring, x: ring.x, y: ring.y + out, rotation: ring.rotation,
    spots: { hut: at(-72), lighthouse: at(-24), boardwalk: at(24), costs: at(110), awards: [at(-150), at(230)] } };
});

/** Where the award cards (Longest boardwalk, Strongest guard) wait in the supply while nobody holds them. */
export const TIDEWATER_AWARDS = [{ x: 520, y: 460 }, { x: 520, y: 530 }];

/**
 * The beginner island of Tidewater Isles, which the sample lays out and the host can deal again: the terrains of its
 * rows of 3, 4, 5, 4 and 3 tiles (top row first, each row left to right), the tide marker numbers on them (0 on the
 * dunes, which take the squall) and the harbor rows (data rows of the Harbor component, from 0) clockwise from the top.
 * Its 6 and 8 markers aren't next to each other.
 */
export const TIDEWATER_ISLAND = {
  terrains: [
    ['stone', 'reed', 'fish'], ['clay', 'salt', 'fish', 'reed'], ['salt', 'stone', 'dunes', 'reed', 'clay'], ['reed', 'fish', 'clay', 'salt'], ['fish', 'salt', 'stone'],
  ],
  markers: [[10, 2, 9], [12, 6, 4, 10], [9, 11, 0, 3, 8], [8, 3, 4, 5], [5, 6, 11]],
  harbors: [0, 1, 0, 2, 3, 0, 4, 0, 5],
};

const luaList = (values: (string | number)[]) => `{ ${values.map(value => typeof value === 'string' ? `"${value}"` : value).join(', ')} }`;
const luaSpots = (spots: { x: number; y: number }[]) => `{ ${spots.map(spot => `{ x = ${spot.x}, y = ${spot.y} }`).join(', ')} }`;
const luaSeats = () => `{\n${TIDEWATER_SEATS.map(seat =>
  `  { color = "${seat.color}", name = "${seat.name}", fill = "${seat.fill}", x = ${seat.x}, y = ${seat.y}, rotation = ${seat.rotation}, awards = ${luaSpots(seat.spots.awards)} },`).join('\n')}\n}`;

/**
 * The Tidewater Isles rules script (Lua, run by the table's scripting engine; see Scripting in the README). The game
 * goes through three phases, kept in memory.phase:
 *
 * - "setup": the table starts with the host's seat alone. The host chooses the settings in the Game setup popup and
 *   deals the island: the number of players (3 or 4; an unused colour's pieces are hidden), the beginner island or a
 *   shuffled one (terrains, tide markers and harbors, with no 6 and 8 next to each other), the points to win and
 *   whether the dice roll by themselves.
 * - "placing": the setup rounds. Seats for the other players are added clockwise (left, top, right), each colour's
 *   pieces are locked (and order-locked) for every seat but its own, and in turn order (then reversed with
 *   game.setTurnOrder for the second round, and put back when the game begins), each player
 *   places a hut on a corner of the island and a boardwalk beside it. They can move the pair around until they end
 *   their turn (End turn in their banner, or the turn tracker's, which only passes the turn once the pair is down);
 *   then it's locked. Pieces placed out of turn, too close to another hut or away from the new hut go back to their
 *   pile with a note saying why.
 * - "playing": it begins by itself after the last placement, dealing each player one resource for every tile
 *   touching the hut they placed in the second round. The dice roll once a turn (as it starts, or with Roll dice), huts
 *   and lighthouses beside the rolled tiles take resources, and a 7 (or a harbor guard) lets the player move the squall
 *   and take a card from someone beside it (after a 7, once everyone holding more than 7 resource cards has discarded
 *   half in the Discard popup). After rolling, players build by putting pieces on the island: the script
 *   checks where they may stand, takes the cost from the builder's hand, gives it back when a piece is taken back
 *   (off the island or onto its pile) the same turn, and locks what was built when the turn ends. The banner of the
 *   seat whose turn it is has Trade (with the supply, at 4:1 or the rates of harbors beside its buildings), Tide card
 *   (buys one) and End turn. Played harbor guards, shipwrights (two free boardwalks), relics (a point) and market days
 *   and good catches (a resource named in the Pick resource popup) count, the
 *   award cards move to whoever holds them, and the scoreboard keeps the points, with a Victory popup once the seat
 *   whose turn it is reaches the goal. The dice are locked for every seat (the script rolls them) and so is the
 *   squall, except for the seat whose turn it is while it may move it.
 *
 * It tells players what happens with popups: the Status banner says whose turn it is (with the buttons for that seat),
 * Notice shows rolls and events in the corner (also written to the console), Trade, Squall and Pick resource ask the
 * seat whose turn it is, Discard asks whoever owes discards, and buttons that don't apply are hidden from every seat.
 *
 * Memory it uses: `colors` (the colours in play, in seat order), `playerCount`, `inPlay` (each colour: in play or
 * not, for the scoreboard), `phase`, `host`, `randomIsland`, `shuffled`, `goal`, `autoRoll`, `round`, `lastRoll`,
 * `points` (per colour), `winner`, `seatColors` (each seat's colour, by seat id, from the setup rounds on); for the
 * setup rounds `order` (seat ids in placing order), `step`, `stepHut`,
 * `stepWalk`, `secondHuts` and `placedPieces`; and during the game `rolled`, `built` (what was built this turn, with its
 * cost), `freeWalks`, `squallFor`, `squallChoice`, `discards` and `discarding` (what each seat owes and has chosen), `picking`, `trade`, `guards`, `relics`, `playedCards`, `longest` and
 * `strongest` (the award holders).
 */
export const TIDEWATER_SCRIPT = String.raw`-- Tidewater Isles: the game setup, the setup rounds, and the game itself: rolls, building, trading and the squall.
--
-- Seats play the colours in memory.colors, in seat order (seat 1 crimson, 2 azure, 3 ivory, 4 amber), sitting clockwise
-- from the bottom of the table (bottom, left, top, right).
--
-- 1. Game setup (memory.phase "setup"): the table starts with the host's seat alone. The host chooses the number of
--    players (memory.playerCount), the island (memory.randomIsland), the points to win (memory.goal) and whether the
--    dice roll by themselves (memory.autoRoll) in the Game setup popup, which also deals the island. Game setup (the
--    button, which only the host sees) opens the popup again.
-- 2. The setup rounds ("placing"): the other players' seats are added, each colour's pieces are locked for every
--    other seat, and in turn order and back again, each player places a hut on a corner of the island and a boardwalk
--    beside it. They can move them around until they end their turn (End turn in their banner, or the turn tracker's);
--    then the pair is locked. Pieces placed out of turn, next to another hut or away from the new hut go back to their
--    pile.
-- 3. The game ("playing") begins after the last placement: each player takes one resource for every tile touching the
--    hut they placed in the second round. Each turn the dice roll once (by themselves as the turn starts, or with Roll
--    dice while memory.autoRoll is false). Every hut on a corner of a tile showing the rolled number takes one of its
--    resource and every lighthouse two, unless the squall is on that tile. On a 7, everyone holding more than 7
--    resource cards discards half (in the Discard popup); then the player moves the squall to another tile (as after a
--    harbor guard) and takes a card from a player beside it.
--    After rolling, players build by putting pieces on the island: the script checks where they may go, takes the
--    cost from their hand, and gives it back if they take the piece back (off the island or onto its pile) before
--    their turn ends. What they built is locked when the turn ends. Their banner has Trade (with the supply, at 4:1 or
--    their harbors' rates), Tide card (buys one) and End turn. Played tide cards count: harbor guards towards the
--    Strongest guard, shipwrights give two free boardwalks, relics a point, and Market day and Good catch name a
--    resource in the Pick resource popup. The award cards move to whoever holds them.

local CORNER = 56        -- from a tile's centre to its corners, and between neighbouring corners
local HALF_EDGE = 28     -- from the middle of a tile edge (a boardwalk) to its corners (huts)
local HARBOR_POST = 33   -- from a harbor's centre to the two corners it serves
local ON_TILE = 45       -- a tide marker or the squall this close to a tile's centre is on that tile
local SLOT_DOWN = 23     -- a tile's number slot sits this far below its centre
local NEIGHBOURS = 100   -- tiles whose centres are closer than this share an edge
local TERRAINS = { "reed", "clay", "salt", "fish", "stone" }
local PRODUCES = { reed = true, clay = true, salt = true, fish = true, stone = true }
local BUILDINGS = { { "Hut", 1 }, { "Lighthouse", 2 } }
local COSTS = {
  Boardwalk = { reed = 1, clay = 1 },
  Hut = { reed = 1, clay = 1, salt = 1, fish = 1 },
  Lighthouse = { fish = 2, stone = 3 },
  ["Tide card"] = { salt = 1, fish = 1, stone = 1 },
}
local LONGEST = 5        -- the shortest line of boardwalks that takes the Longest boardwalk
local GUARDS = 3         -- the fewest harbor guards played that take the Strongest guard

-- The beginner island, in reading order (top row first, each row left to right); harbor rows clockwise from the top.
local BEGINNER = {
  terrains = ${luaList(TIDEWATER_ISLAND.terrains.flat())},
  numbers = ${luaList(TIDEWATER_ISLAND.markers.flat().filter(number => number))},
  harbors = ${luaList(TIDEWATER_ISLAND.harbors.map(row => row + 1))},
}

-- Each colour's seat, clockwise from the bottom, with the name of its pieces' group ("Crimson pieces") and where its
-- award cards go.
local SEATS = ${luaSeats()}

-- Where the award cards (Longest boardwalk, Strongest guard) wait while nobody holds them.
local AWARD_HOME = ${luaSpots(TIDEWATER_AWARDS)}

local function distance(a, b) return math.sqrt((a.x - b.x) ^ 2 + (a.y - b.y) ^ 2) end
local function near(a, b, length) return math.abs(distance(a, b) - length) < 4 end
local function onTable(component) return game.pieces({ component = component, holder = false }) end
local function snappedOn(piece, grid) return piece.snap ~= nil and piece.snap.grid == grid end
local function isBuilding(piece) return piece.component == "Hut" or piece.component == "Lighthouse" end
local function isConstruction(piece) return isBuilding(piece) or piece.component == "Boardwalk" end
local function gridOf(piece) return piece.component == "Boardwalk" and "grid-edges" or "grid-corners" end
-- A piece's pile: hut-crimson, boardwalk-azure, ...
local function pileOf(piece) return piece.component:lower() .. "-" .. piece.data.color end
-- A hut, lighthouse or boardwalk standing on the island (snapped onto its corner or edge, not in a pile).
local function onIsland(piece) return piece ~= nil and not piece.holder and not piece.stack and snappedOn(piece, gridOf(piece)) end

-- The laid-out island: face-up tiles that aren't in a stack.
local function islandTiles()
  local tiles = {}
  for _, tile in ipairs(onTable("Island tile")) do
    if tile.faceUp and not tile.stack then table.insert(tiles, tile) end
  end
  return tiles
end

local function tileUnder(piece, tiles)
  for _, tile in ipairs(tiles or islandTiles()) do
    if distance(piece, tile) < ON_TILE then return tile end
  end
end

local function onCorner(building, tile) return math.abs(distance(building, tile) - CORNER) < 6 end

-- Pieces of a component standing on the island.
local function placed(component)
  local list = {}
  for _, piece in ipairs(onTable(component)) do
    if onIsland(piece) then table.insert(list, piece) end
  end
  return list
end

local function buildingsPlaced()
  local list = placed("Hut")
  for _, piece in ipairs(placed("Lighthouse")) do table.insert(list, piece) end
  return list
end

-- The building standing on a corner (other than the piece except).
local function buildingAt(spot, except)
  for _, building in ipairs(buildingsPlaced()) do
    if building.id ~= except and distance(building, spot) < 6 then return building end
  end
end

-- The island's corners (read once per run) and the two at the ends of a boardwalk.
local cornerPoints
local function endsOf(walk)
  cornerPoints = cornerPoints or game.gridPoints("grid-corners") or {}
  local ends = {}
  for _, corner in ipairs(cornerPoints) do
    if near(corner, walk, HALF_EDGE) then table.insert(ends, corner) end
  end
  return ends
end

local function colors() return memory.colors or { "crimson", "azure", "ivory", "amber" } end
-- Each seat's colour: by seat number until the setup rounds start, then by seat (memory.seatColors), so it stays with
-- its player when the turn order changes.
local function colorOf(seat)
  if not seat then return nil end
  if memory.seatColors then return memory.seatColors[seat.id] end
  return colors()[seat.seat]
end

local function seatFor(color)
  for _, seat in ipairs(game.players()) do
    if colorOf(seat) == color then return seat end
  end
end

local function seatName(color)
  local seat = seatFor(color)
  return seat and seat.name or (color:sub(1, 1):upper() .. color:sub(2))
end

-- The seats that play a colour, in turn order.
local function seated()
  local seats = {}
  for _, seat in ipairs(game.players()) do
    if colorOf(seat) then table.insert(seats, seat) end
  end
  return seats
end

local function isTurn(seat)
  local current = game.currentPlayer()
  return seat ~= nil and current ~= nil and current.id == seat.id
end

-- The colours in play: the first playerCount colours. Out-of-play colours' pieces are hidden from everyone, and so
-- is their scoreboard row (memory.inPlay).
local function setPlayerCount(count)
  local list, inPlay = {}, {}
  for index, seat in ipairs(SEATS) do
    inPlay[seat.color] = index <= count
    if index <= count then table.insert(list, seat.color) end
    game.hideGroup(seat.name .. " pieces", index > count)
  end
  memory.playerCount = count
  memory.colors = list
  memory.inPlay = inPlay
end

-- Adds the seats still missing for the colours in play, each at its colour's place: clockwise from the host at the
-- bottom, the left, top and right of the table.
local function addSeats()
  for index = #game.players() + 1, #colors() do
    local seat = SEATS[index]
    game.addPlayer({ name = "Player " .. index, color = seat.fill, x = seat.x, y = seat.y, rotation = seat.rotation })
  end
end

-- Each colour's pieces are its player's: locked for every other seat, and so is their place in the order. An
-- out-of-play colour's pieces are locked for everyone (and stay hidden).
local function claimPieces()
  local seats = game.players()
  for index, seat in ipairs(SEATS) do
    local group, owner = seat.name .. " pieces", seats[index]
    if index <= #colors() and owner then
      local others = {}
      for _, other in ipairs(seats) do
        if other.id ~= owner.id then table.insert(others, other.id) end
      end
      game.lockGroup(group, false, false, others)
      game.lockGroup(group, false, true, others)
    else
      game.lockGroup(group, true)
    end
  end
end

-- Resources --------------------------------------------------------------------------------------------------------

-- "2 fish, stone" for a cost table such as { fish = 2, stone = 1 }.
local function costText(cost)
  local parts = {}
  for _, terrain in ipairs(TERRAINS) do
    local count = cost[terrain] or 0
    if count > 0 then table.insert(parts, (count > 1 and (count .. " ") or "") .. terrain) end
  end
  return #parts > 0 and table.concat(parts, ", ") or "nothing"
end

-- The resource cards in a seat's hand, by terrain.
local function handCards(seat)
  local cards = {}
  for _, card in ipairs(game.hand(seat)) do
    if card.component == "Resource" then
      local terrain = card.data.terrain
      cards[terrain] = cards[terrain] or {}
      table.insert(cards[terrain], card)
    end
  end
  return cards
end

-- The resource cards of a terrain left on the table (the supply).
local function supplyOf(terrain)
  local cards = {}
  for _, card in ipairs(onTable("Resource")) do
    if card.data.terrain == terrain then table.insert(cards, card) end
  end
  return cards
end

-- What a seat is missing to pay a cost, or nil when it can pay it.
local function missing(seat, cost)
  local cards, lack, short = handCards(seat), {}, false
  for _, terrain in ipairs(TERRAINS) do
    local have = cards[terrain] and #cards[terrain] or 0
    if have < (cost[terrain] or 0) then lack[terrain], short = cost[terrain] - have, true end
  end
  return short and lack or nil
end

-- Pays a cost from a seat's hand onto the supply piles (resource-reed, ...). The seat must be able to pay it.
local function pay(seat, cost)
  local cards = handCards(seat)
  for _, terrain in ipairs(TERRAINS) do
    local count, paid = cost[terrain] or 0, {}
    for index = 1, count do table.insert(paid, cards[terrain][index]) end
    if #paid > 0 then game.stackOnto(paid, "resource-" .. terrain) end
  end
end

-- Gives a cost back to a seat from the supply (as much of it as the supply has).
local function refund(seat, cost)
  local cards = {}
  for _, terrain in ipairs(TERRAINS) do
    local pile = supplyOf(terrain)
    for _ = 1, math.min(cost[terrain] or 0, #pile) do table.insert(cards, table.remove(pile)) end
  end
  if #cards > 0 then game.give(cards, seat) end
end

-- How many resource cards a seat holds.
local function resourceCount(seat)
  local count = 0
  for _, card in ipairs(game.hand(seat)) do
    if card.component == "Resource" then count = count + 1 end
  end
  return count
end

-- Cards from one seat's hand into another's.
local function handOver(cards, to)
  if #cards == 0 then return end
  game.play(cards, cards[1].x, cards[1].y)
  game.give(cards, to)
end

-- Popups ----------------------------------------------------------------------------------------------------------

-- A note in the corner (the Notice popup) for everyone or only some seats, closing by itself after seconds (6 when
-- left out; 0 keeps it until it's closed). It replaces the notes those seats still have open, and the console keeps
-- a copy.
local function notify(title, text, players, seconds)
  for _, open in ipairs(game.popups()) do
    if open.component == "Notice" then
      if players then game.closePopup(open.id, players) else game.closePopup(open.id) end
    end
  end
  game.popup("Notice", { players = players, data = { title = title, text = text }, duration = seconds or 6 })
  game.log(title .. ": " .. text)
end

-- The banner at the bottom (the Status popup): text for everyone (watchers too), or with a seat, its own text for
-- that seat (nothing when mine is nil) and text for everyone else. buttons gives the seat's banner its buttons:
-- "end" (End turn) or "play" (Trade, Tide card and End turn). Without text, the banner goes away.
local function status(text, seat, mine, buttons)
  game.closePopup("Status")
  if not text then return end
  local shown = game.popup("Status", { data = { text = text, buttons = "none" } })
  if seat then
    game.closePopup(shown, seat)
    if mine then game.popup("Status", { players = seat, data = { text = mine, buttons = buttons or "none" } }) end
  end
end

-- Whether some players still owe discards after a 7, and their names, in seat order.
local function pendingDiscards() return next(memory.discards or {}) ~= nil end
local function discarders()
  local names = {}
  for _, seat in ipairs(game.players()) do
    if (memory.discards or {})[seat.id] then table.insert(names, seat.name) end
  end
  return names
end

-- What must happen first during the game before the seat whose turn it is trades, builds or ends its turn (nil when
-- nothing): discards after a 7, a tide card's choice, then the squall.
local function blocker(seat)
  if pendingDiscards() then return "Wait until everyone holding more than 7 resource cards has discarded." end
  if memory.picking then return "Choose a resource for your tide card first." end
  if memory.squallChoice then return "Choose whom to take a card from first." end
  if seat and memory.squallFor == seat.id then return "Move the squall to another tile first." end
end

-- Shows each button only to the seat it's for, hidden from everyone else (seats that join later too): Game setup to
-- the host until the setup rounds start, and Roll dice to the seat whose turn it is during the game until it has
-- rolled, while the dice don't roll by themselves (memory.autoRoll is false).
local function showButtons()
  local function showTo(component, seat)
    local pieces = onTable(component)
    if #pieces > 0 then game.hide(pieces, true, seat and { seat } or {}) end
  end
  local host = memory.host and game.player(memory.host)
  showTo("Game setup button", memory.phase == "setup" and host and host.id or nil)
  local current = game.currentPlayer()
  local rolling = memory.phase == "playing" and memory.autoRoll == false and not memory.rolled and not memory.winner
  showTo("Roll dice", rolling and current and current.id or nil)
end

-- The dice are rolled by the script alone, so they're locked for every seat. The squall is too, except for the seat
-- whose turn it is while it may move it (after a 7, once everyone has discarded, or a harbor guard). (The locks name the seats they cover, so the
-- script can still roll and move them.)
local function turnLocks()
  local current = memory.phase == "playing" and game.currentPlayer() or nil
  local everyone, others = {}, {}
  for _, seat in ipairs(game.players()) do
    table.insert(everyone, seat.id)
    if not (current and seat.id == current.id) then table.insert(others, seat.id) end
  end
  local dice, squalls = onTable("Die"), onTable("Squall")
  if #dice > 0 then game.lock(dice, false, everyone) end
  local moving = current and memory.squallFor == current.id and not pendingDiscards()
  if #squalls > 0 then game.lock(squalls, false, moving and others or everyone) end
end

-- During the game, the banner says whose turn it is, and tells that seat what to do next, with its buttons. The turn
-- is locked (the turn tracker's End turn, and giving the turn to another seat) until it may end, and once the game is won.
local function turnStatus()
  if memory.phase == "playing" then
    local why = memory.winner and "The game is over." or blocker(game.currentPlayer()) or (not memory.rolled and "Roll the dice first.") or nil
    if why then game.lockTurn(why) else game.unlockTurn() end
  end
  if memory.phase ~= "playing" or memory.winner then return status(nil) end
  local seat = game.currentPlayer()
  if not seat then return status(nil) end
  local mine, waiting = nil, discarders()
  if #waiting > 0 then mine = "Waiting for " .. table.concat(waiting, ", ") .. " to discard."
  elseif memory.picking then mine = "Choose a resource for your tide card."
  elseif memory.squallChoice then mine = "Choose whom to take a card from."
  elseif memory.squallFor == seat.id then mine = "Move the squall to another tile."
  elseif not memory.rolled then mine = "Your turn: roll the dice."
  else mine = "Your turn: trade and build, then end your turn." end
  local free = memory.freeWalks or 0
  if free > 0 then mine = mine .. " " .. free .. " free boardwalk" .. (free > 1 and "s" or "") .. " left." end
  status(seat.name .. "'s turn.", seat, mine, "play")
end

-- Discards after a 7 ------------------------------------------------------------------------------------------------

-- The Discard popup's fields for a seat: what it holds, what it has chosen, and whether that's the half it owes.
local function discardData(seat)
  local need, chosen, cards = memory.discards[seat.id], memory.discarding[seat.id] or {}, handCards(seat)
  local data, total = { need = need }, 0
  for _, terrain in ipairs(TERRAINS) do
    data["have_" .. terrain] = cards[terrain] and #cards[terrain] or 0
    data[terrain] = chosen[terrain] or 0
    total = total + data[terrain]
  end
  data.ready = total == need and "yes" or "no"
  data.left = total == need and ("Discard these " .. need .. " cards onto the supply.") or ("Choose " .. (need - total) .. " more of the " .. need .. " cards to discard.")
  return data
end

local function closeDiscard(seat)
  for _, open in ipairs(game.popups()) do
    if open.component == "Discard" and open.players and open.players[1] == seat.id then game.closePopup(open.id) end
  end
end

local function showDiscard(seat)
  closeDiscard(seat)
  game.popup("Discard", { players = seat, data = discardData(seat) })
end

-- A 7: every player holding more than 7 resource cards owes half of them (rounded down), chosen in the Discard popup.
local function startDiscards()
  memory.discards, memory.discarding = {}, {}
  for _, seat in ipairs(seated()) do
    local count = resourceCount(seat)
    if count > 7 then
      memory.discards[seat.id] = math.floor(count / 2)
      memory.discarding[seat.id] = {}
      showDiscard(seat)
    end
  end
end

-- A seat discards what it chose onto the supply; once everyone has, the squall can move.
local function finishDiscard(seat, chosen)
  local need = memory.discards[seat.id]
  pay(seat, chosen)
  memory.discards[seat.id] = nil
  memory.discarding[seat.id] = nil
  closeDiscard(seat)
  notify(seat.name .. " discards " .. need .. " cards", costText(chosen) .. ".", nil, 6)
  turnLocks()
  turnStatus()
end

-- Scoring ---------------------------------------------------------------------------------------------------------

-- The longest unbroken line of a colour's boardwalks: a line can end at another player's building, but not pass it.
local function longestLine(color)
  local walks, blocked = {}, {}
  for _, walk in ipairs(placed("Boardwalk")) do
    if walk.data.color == color then
      local ends = endsOf(walk)
      if #ends == 2 then table.insert(walks, { ends[1].point, ends[2].point }) end
    end
  end
  for _, building in ipairs(buildingsPlaced()) do
    if building.data.color ~= color then blocked[building.snap.point] = true end
  end
  local best, used = 0, {}
  local function follow(corner, length)
    if length > best then best = length end
    if length > 0 and blocked[corner] then return end
    for index, walk in ipairs(walks) do
      if not used[index] and (walk[1] == corner or walk[2] == corner) then
        used[index] = true
        follow(walk[1] == corner and walk[2] or walk[1], length + 1)
        used[index] = false
      end
    end
  end
  for _, walk in ipairs(walks) do
    follow(walk[1], 0)
    follow(walk[2], 0)
  end
  return best
end

-- Who holds an award: the holder keeps it while nobody beats them; otherwise the one colour with the most (at least
-- least) takes it, and nobody when colours tie.
local function holderOf(counts, holder, least)
  local top = 0
  for _, color in ipairs(colors()) do top = math.max(top, counts[color] or 0) end
  if top < least then return nil end
  if holder and (counts[holder] or 0) == top then return holder end
  local who, ties = nil, 0
  for _, color in ipairs(colors()) do
    if (counts[color] or 0) == top then who, ties = color, ties + 1 end
  end
  return ties == 1 and who or nil
end

-- Moves an award card to its holder's seat, or back to the supply.
local function moveAward(row, color)
  local spot, rotation = AWARD_HOME[row], 0
  for _, seat in ipairs(SEATS) do
    if seat.color == color then spot, rotation = seat.awards[row], seat.rotation end
  end
  for _, award in ipairs(onTable("Award")) do
    if award.row == row then
      game.unlock(award)
      game.move(award, spot.x, spot.y)
      game.setRotation(award, rotation)
      game.lock(award)
    end
  end
end

local function updateAwards()
  local lengths = {}
  for _, color in ipairs(colors()) do lengths[color] = longestLine(color) end
  local longest = holderOf(lengths, memory.longest, LONGEST)
  local strongest = holderOf(memory.guards or {}, memory.strongest, GUARDS)
  if longest ~= memory.longest then
    memory.longest = longest
    moveAward(1, longest)
    if longest then notify("Longest boardwalk", seatName(longest) .. " has the longest boardwalk (" .. lengths[longest] .. "): 2 points.", nil, 8) end
  end
  if strongest ~= memory.strongest then
    memory.strongest = strongest
    moveAward(2, strongest)
    if strongest then notify("Strongest guard", seatName(strongest) .. " has played the most harbor guards: 2 points.", nil, 8) end
  end
end

-- Points: 1 for each hut and 2 for each lighthouse standing on the island, 2 for each award and 1 for each relic
-- played. Once the colour whose turn it is reaches the goal during the game, the Victory popup shows for everyone.
local function tally()
  if memory.phase == "playing" then updateAwards() end
  local points, counts, tiles = {}, {}, islandTiles()
  for _, color in ipairs(colors()) do
    points[color] = (memory.relics or {})[color] or 0
    counts[color] = { Hut = 0, Lighthouse = 0 }
  end
  for _, kind in ipairs(BUILDINGS) do
    for _, building in ipairs(onTable(kind[1])) do
      for _, tile in ipairs(tiles) do
        if onCorner(building, tile) then
          local color = building.data.color
          points[color] = (points[color] or 0) + kind[2]
          if counts[color] then counts[color][kind[1]] = counts[color][kind[1]] + 1 end
          break
        end
      end
    end
  end
  for _, color in ipairs({ memory.longest or "", memory.strongest or "" }) do
    if points[color] then points[color] = points[color] + 2 end
  end
  memory.points = points
  local goal, seat = memory.goal or 10, game.currentPlayer()
  local color = colorOf(seat)
  if memory.phase ~= "playing" or memory.winner or not color or (points[color] or 0) < goal then return end
  memory.winner = color
  local function many(count, word) return count .. " " .. word .. (count == 1 and "" or "s") end
  local parts = { many(counts[color].Hut, "hut"), many(counts[color].Lighthouse, "lighthouse") }
  if memory.longest == color then table.insert(parts, "the longest boardwalk") end
  if memory.strongest == color then table.insert(parts, "the strongest guard") end
  local relics = (memory.relics or {})[color] or 0
  if relics > 0 then table.insert(parts, many(relics, "relic")) end
  game.popup("Victory", { data = { name = seat.name,
    text = seat.name .. " reaches " .. points[color] .. " points (the goal is " .. goal .. "): " .. table.concat(parts, ", ") .. "." } })
  game.log("Victory: " .. seat.name .. " wins with " .. points[color] .. " points.")
  status(nil)
  showButtons()
  game.lockTurn("The game is over.")
end

-- What each colour gains when a number is rolled: gains[color][terrain] = count.
local function production(number)
  local gains, tiles = {}, islandTiles()
  local markers, squalls = onTable("Tide marker"), onTable("Squall")
  for _, tile in ipairs(tiles) do
    local terrain, numbered, stormy = tile.data.terrain, false, false
    for _, marker in ipairs(markers) do
      if tonumber(marker.data.number) == number and distance(marker, tile) < ON_TILE then numbered = true end
    end
    for _, squall in ipairs(squalls) do
      if distance(squall, tile) < ON_TILE then stormy = true end
    end
    if numbered and not stormy and PRODUCES[terrain] then
      for _, kind in ipairs(BUILDINGS) do
        for _, building in ipairs(onTable(kind[1])) do
          if onCorner(building, tile) then
            local color = building.data.color
            gains[color] = gains[color] or {}
            gains[color][terrain] = (gains[color][terrain] or 0) + kind[2]
          end
        end
      end
    end
  end
  return gains
end

-- Gives each colour's gains from the resource cards on the table, in seat order. Returns what was given, as text, and
-- the resources the supply ran out of.
local function handOut(gains)
  local supply = {}
  for _, terrain in ipairs(TERRAINS) do supply[terrain] = supplyOf(terrain) end
  local lines, short, missingTerrain = {}, {}, {}
  for _, color in ipairs(colors()) do
    local wanted, seat = gains[color], seatFor(color)
    if wanted and seat then
      local cards, parts = {}, {}
      for _, terrain in ipairs(TERRAINS) do
        local count, pile, given = wanted[terrain] or 0, supply[terrain], 0
        while given < count and #pile > 0 do
          table.insert(cards, table.remove(pile))
          given = given + 1
        end
        if given > 0 then table.insert(parts, given .. " " .. terrain) end
        if given < count and not missingTerrain[terrain] then
          missingTerrain[terrain] = true
          table.insert(short, terrain)
        end
      end
      if #cards > 0 then
        game.give(cards, seat)
        table.insert(lines, seat.name .. " takes " .. table.concat(parts, ", "))
      end
    end
  end
  return lines, short
end

local function squallWarning(player)
  local text = (player and player.name or "The player") .. " moves the squall to another tile and takes a card from a player beside it."
  local heavy = {}
  for _, seat in ipairs(seated()) do
    local count = resourceCount(seat)
    if count > 7 then table.insert(heavy, seat.name .. " (" .. math.floor(count / 2) .. " of " .. count .. ")") end
  end
  if #heavy > 0 then text = text .. " First, players holding more than 7 resource cards discard half: " .. table.concat(heavy, ", ") .. "." end
  return text
end

-- Rolls the dice and hands out what the roll brings. A 7 lets the player move the squall. Returns a title and text to
-- show (nil when there are no dice).
local function roll(player)
  local dice = onTable("Die")
  if #dice == 0 then return nil end
  local total, faces = 0, {}
  -- One roll per die: dice rolled together in one call come out of one seed and aren't independent.
  for _, die in ipairs(dice) do
    local rolled = game.roll(die)[1]
    total = total + tonumber(rolled.data.value)
    table.insert(faces, rolled.data.value)
  end
  memory.lastRoll = total
  memory.rolled = true
  local title = (player and player.name or "The table") .. " rolled " .. total .. " (" .. table.concat(faces, " + ") .. ")"
  if total == 7 then
    if player and memory.phase == "playing" then
      memory.squallFor = player.id
      startDiscards()
    end
    return title .. ": the squall!", squallWarning(player)
  end
  local lines, short = handOut(production(total))
  local text = #lines == 0 and "Nothing comes in." or (table.concat(lines, "; ") .. ".")
  if #short > 0 then text = text .. " The supply ran out of " .. table.concat(short, ", ") .. "." end
  return title, text
end

-- Rolls for a player and shows what came of it.
local function rollFor(player)
  local title, text = roll(player)
  if not title then
    notify("No dice", "Put the dice on the table to roll them.", game.actor())
    return
  end
  notify(title, text, nil, memory.lastRoll == 7 and 15 or 8)
end

-- Turns ------------------------------------------------------------------------------------------------------------

-- A turn of the game begins: the dice roll if they roll by themselves (title and intro, when given, open the note
-- that shows the roll), and the buttons, locks and banner follow the turn.
local function startTurn(player, title, intro)
  memory.rolled, memory.built, memory.freeWalks = false, {}, 0
  memory.squallFor, memory.squallChoice, memory.picking = nil, nil, nil
  memory.discards, memory.discarding = {}, {}
  local rolledTitle, rolledText
  if memory.autoRoll ~= false and player then rolledTitle, rolledText = roll(player) end
  if title then
    notify(title, intro .. (rolledTitle and (" " .. rolledTitle .. ": " .. rolledText) or ""), nil, 15)
  elseif rolledTitle then
    notify(rolledTitle, rolledText, nil, memory.lastRoll == 7 and 15 or 8)
  elseif memory.autoRoll ~= false then
    notify("No dice", "Put the dice on the table to roll them.", player)
  end
  showButtons()
  turnLocks()
  tally()
  turnStatus()
end

-- What a seat must still do before its turn can end (nil when it can end it).
local function stepMissing() end
local function unfinished(seat)
  if memory.phase == "placing" then return stepMissing() end
  if memory.phase == "playing" and not memory.winner then
    local why = blocker(seat)
    if why then return why end
    if not memory.rolled then return "Roll the dice first." end
  end
end

-- The turn ends: what was built this turn is locked from now on.
local function finishTurn()
  local ids = {}
  for _, entry in ipairs(memory.built or {}) do
    if game.piece(entry.id) then table.insert(ids, entry.id) end
  end
  if #ids > 0 then game.lock(ids) end
  memory.built = {}
  game.closePopup("Trade")
end

local function nextTurn(player)
  if player and player.seat == 1 then memory.round = (memory.round or 0) + 1 end
  startTurn(player)
end

-- Building -----------------------------------------------------------------------------------------------------------

-- The entry in memory.built (what the seat whose turn it is built this turn) for a piece: its index and the entry.
local function builtEntry(id)
  for index, entry in ipairs(memory.built or {}) do
    if entry.id == id then return index, entry end
  end
end

-- Whether a colour may have this construction where it stands (the piece itself left out): nil when it may, or why
-- it may not.
local function whyNot(piece, color)
  if piece.component == "Boardwalk" then
    local walks = placed("Boardwalk")
    for _, other in ipairs(walks) do
      if other.id ~= piece.id and distance(other, piece) < 6 then return "Another boardwalk is already on that edge." end
    end
    for _, corner in ipairs(endsOf(piece)) do
      local building = buildingAt(corner, piece.id)
      if building and building.data.color == color then return nil end
      if not building then
        for _, other in ipairs(walks) do
          if other.id ~= piece.id and other.data.color == color and near(other, corner, HALF_EDGE) then return nil end
        end
      end
    end
    return "A boardwalk must join one of your huts, lighthouses or boardwalks (and can't pass another player's building)."
  elseif piece.component == "Hut" then
    for _, other in ipairs(buildingsPlaced()) do
      if other.id ~= piece.id and distance(other, piece) < 6 then return "That corner is taken." end
      if other.id ~= piece.id and distance(other, piece) < CORNER + 4 then return "Too close: no hut may stand on a corner next to another building." end
    end
    for _, walk in ipairs(placed("Boardwalk")) do
      if walk.data.color == color and near(walk, piece, HALF_EDGE) then return nil end
    end
    return "A hut must stand at the end of one of your boardwalks."
  elseif piece.component == "Lighthouse" then
    local hut = buildingAt(piece, piece.id)
    if hut and hut.component == "Hut" and hut.data.color == color then return nil end
    return "A lighthouse replaces one of your huts: put it on the corner of a hut of yours."
  end
end

-- A lighthouse built on a hut sends the hut back to its pile (entry remembers where it stood, and the hut's own entry
-- if it was built this turn too).
local function replaceHut(lighthouse, entry)
  entry.hut, entry.hx, entry.hy = nil, nil, nil
  local hut = buildingAt(lighthouse, lighthouse.id)
  if not hut then return end
  local index, hutEntry = builtEntry(hut.id)
  if hutEntry then
    table.remove(memory.built, index)
    entry.hut = hutEntry
  end
  entry.hx, entry.hy = hut.x, hut.y
  game.unlock(hut)
  game.stackOnto(hut, pileOf(hut))
end

-- Puts back the hut a lighthouse replaced (one from the top of its colour's pile), locked unless it was built this turn.
local function restoreHut(entry)
  if not entry.hx then return end
  local pile = game.stackOf("hut-" .. entry.color)
  local hut = pile and pile.top
  if not hut then return end
  game.extract(hut, entry.hx, entry.hy)
  if entry.hut then
    entry.hut.id = hut.id
    table.insert(memory.built, entry.hut)
  else
    game.lock(hut)
  end
  entry.hut, entry.hx, entry.hy = nil, nil, nil
end

-- Takes back something built this turn: its cost goes back to whoever paid (or the free boardwalk), a replaced hut
-- comes back, and the piece goes back to its pile.
local function unbuild(index)
  local entry = table.remove(memory.built, index)
  local seat = game.player(entry.seat)
  if entry.free then memory.freeWalks = (memory.freeWalks or 0) + 1
  elseif seat then refund(seat, entry.cost) end
  restoreHut(entry)
  local piece = game.piece(entry.id)
  if piece and piece.stack ~= pileOf(piece) then game.stackOnto(piece, pileOf(piece)) end
  return entry
end

-- The ids of a colour's pieces joined, through its own boardwalks, to what it had before this turn (and to lighthouses
-- built this turn on huts from earlier turns). A line can't pass another player's building.
local function joinedPieces(color)
  local thisTurn, seeds = {}, {}
  for _, entry in ipairs(memory.built or {}) do
    if not (entry.hx and not entry.hut) then thisTurn[entry.id] = true end
  end
  local walks, buildings, reached, frontier = {}, {}, {}, {}
  for _, walk in ipairs(placed("Boardwalk")) do
    if walk.data.color == color then table.insert(walks, walk) end
  end
  for _, building in ipairs(buildingsPlaced()) do
    if building.data.color == color then table.insert(buildings, building) end
  end
  for _, building in ipairs(buildings) do
    if not thisTurn[building.id] then reached[building.id] = true; table.insert(frontier, building) end
  end
  for _, walk in ipairs(walks) do
    if not thisTurn[walk.id] then
      reached[walk.id] = true
      for _, corner in ipairs(endsOf(walk)) do table.insert(frontier, corner) end
    end
  end
  while #frontier > 0 do
    local corner = table.remove(frontier)
    local there = buildingAt(corner)
    if not there or there.data.color == color then
      if there then reached[there.id] = true end
      for _, walk in ipairs(walks) do
        if not reached[walk.id] and near(walk, corner, HALF_EDGE) then
          reached[walk.id] = true
          for _, other in ipairs(endsOf(walk)) do table.insert(frontier, other) end
        end
      end
    end
  end
  return reached
end

-- After something built this turn moves or is taken back, whatever else was built this turn that no longer joins the
-- player's pieces goes back too (the latest first). Returns how many went back.
local function settleBuilt(color)
  local count = 0
  while true do
    local reached, dropped = joinedPieces(color), false
    for index = #(memory.built or {}), 1, -1 do
      local entry = memory.built[index]
      local piece = game.piece(entry.id)
      if piece and not reached[piece.id] and not (entry.hx and not entry.hut) then
        unbuild(index)
        count, dropped = count + 1, true
        break
      end
    end
    if not dropped then return count end
  end
end

local function article(component) return component == "Hut" and "a hut" or component == "Lighthouse" and "a lighthouse" or "a boardwalk" end

-- A piece back in its pile, with a note to whoever placed it saying why.
local function sendBack(piece, player, why)
  game.stackOnto(piece, pileOf(piece))
  if player then notify("Not there", why, player, 8) end
end

-- A hut, lighthouse or boardwalk came to rest on the island during the game.
local function build(piece, player)
  local seat = game.currentPlayer()
  local color = colorOf(seat)
  local index, entry = builtEntry(piece.id)
  local function refuse(why)
    if entry then
      unbuild(index)
      settleBuilt(color)
      notify("Taken back", why .. " Your " .. piece.component:lower() .. " went back to its pile and its cost to your hand.", player, 8)
    else
      sendBack(piece, player, why)
    end
  end
  if memory.winner then return refuse("The game is over.") end
  if not seat or piece.data.color ~= color then return refuse("Build on your own turn: it's " .. (seat and seat.name or "nobody") .. "'s turn.") end
  local blocked = blocker(seat)
  if blocked then return refuse(blocked) end
  if not memory.rolled then return refuse("Roll the dice first: you build after the roll.") end
  local why = whyNot(piece, color)
  if why then return refuse(why) end
  if entry then
    -- Moved to another spot it may stand on: it's paid for already.
    if piece.component == "Lighthouse" then
      restoreHut(entry)
      replaceHut(piece, entry)
    end
    entry.x, entry.y = piece.x, piece.y
    local dropped = settleBuilt(color)
    if dropped > 0 then notify("Taken back", "What you built this turn that no longer joins your pieces went back, and its cost to your hand.", player, 8) end
  else
    local cost, free = COSTS[piece.component], false
    if piece.component == "Boardwalk" and (memory.freeWalks or 0) > 0 then cost, free = {}, true end
    local lack = missing(seat, cost)
    if lack then return refuse(article(piece.component):sub(1, 1):upper() .. article(piece.component):sub(2) .. " costs " .. costText(cost) .. ": you're missing " .. costText(lack) .. ".") end
    pay(seat, cost)
    if free then memory.freeWalks = memory.freeWalks - 1 end
    entry = { id = piece.id, seat = seat.id, color = color, cost = cost, free = free, x = piece.x, y = piece.y }
    table.insert(memory.built, entry)
    if piece.component == "Lighthouse" then replaceHut(piece, entry) end
    notify(seat.name .. " builds " .. article(piece.component), free and "Free, from the shipwright." or ("For " .. costText(cost) .. ". Taking it back this turn gives the cost back."), nil, 5)
  end
  tally()
  turnStatus()
end

-- A hut, lighthouse or boardwalk left the island during the game (onto the table or a pile): if it was built this
-- turn, that's taking it back.
local function takeBack(piece, player)
  local index, entry = builtEntry(piece.id)
  if not entry then return end
  unbuild(index)
  local dropped = settleBuilt(entry.color)
  local text = "Its cost went back to your hand."
  if entry.free then text = "Your free boardwalk is yours to build again." end
  if dropped > 0 then text = text .. " What you built this turn that no longer joins your pieces went back too." end
  notify("Taken back", text, player, 6)
  tally()
  turnStatus()
end

-- The squall and tide cards -----------------------------------------------------------------------------------------

-- A random resource card from one seat's hand for another.
local function stealFrom(thief, victim, where)
  local cards = {}
  for _, card in ipairs(game.hand(victim)) do
    if card.component == "Resource" then table.insert(cards, card) end
  end
  if #cards == 0 then
    notify("The squall settles on the " .. where, victim.name .. " has no resource cards to take.", nil, 8)
    return
  end
  local card = cards[game.random(#cards)]
  game.play(card, card.x, card.y)
  game.give(card, thief)
  notify("The squall settles on the " .. where, thief.name .. " takes a card from " .. victim.name .. ".", nil, 8)
  notify("You take " .. card.data.name:lower(), "From " .. victim.name .. "'s hand.", thief, 8)
  notify(thief.name .. " takes your " .. card.data.name:lower(), "The squall settled on the " .. where .. ".", victim, 8)
end

-- The squall came to rest on another tile during the game: the player takes a card from someone beside it (choosing
-- in the Squall popup when there are several).
local function squallMoved(squall, player)
  local tile = tileUnder(squall)
  local seat = game.currentPlayer()
  -- Only the move a 7 or a harbor guard allows takes a card.
  if not tile or not seat or memory.squallFor ~= seat.id then return end
  memory.squallFor = nil
  turnLocks()
  local color, victims, seen = colorOf(seat), {}, {}
  for _, building in ipairs(buildingsPlaced()) do
    local other = building.data.color
    local victim = seatFor(other)
    if other ~= color and not seen[other] and victim and onCorner(building, tile) then
      seen[other] = true
      local cards = 0
      for _, card in ipairs(game.hand(victim)) do
        if card.component == "Resource" then cards = cards + 1 end
      end
      if cards > 0 then table.insert(victims, victim) end
    end
  end
  if #victims == 0 then
    notify("The squall settles on the " .. tile.data.name, "Nobody beside it has a resource card to take.", nil, 8)
  elseif #victims == 1 then
    stealFrom(seat, victims[1], tile.data.name)
  else
    local data = { text = "The squall settles on the " .. tile.data.name .. ". Take a random card from:", tile = tile.data.name }
    for index = 1, 3 do
      local victim = victims[index]
      data["show" .. index] = victim and "yes" or "no"
      data["name" .. index] = victim and victim.name or ""
      data["id" .. index] = victim and victim.id or ""
    end
    memory.squallChoice = true
    game.closePopup("Squall")
    game.popup("Squall", { players = seat, data = data })
  end
  turnStatus()
end

-- The Pick resource popup for the tide card being played (memory.picking): Market day or Good catch.
local function showPick(seat)
  local picking = memory.picking
  game.closePopup("Pick resource")
  local data = picking.kind == "market" and { title = "Market day", text = "Name a resource: every other player gives you all of theirs." }
    or { title = "Good catch", text = "Take a resource card from the supply (" .. picking.left .. " to take)." }
  game.popup("Pick resource", { players = seat, data = data })
end

-- Tide cards played from a hand onto the table during the game, on the player's own turn (other than relics, which
-- go back to the hand otherwise). Each card counts once.
local function played(hand, cards)
  local color = colorOf(hand)
  memory.playedCards = memory.playedCards or {}
  for _, card in ipairs(cards) do
    if card.component == "Tide card" and not memory.playedCards[card.id] and color then
      memory.playedCards[card.id] = true
      local name = card.data.name
      if name ~= "Relic" and not isTurn(hand) then
        memory.playedCards[card.id] = nil
        game.give(card, hand)
        notify("Not now", "Play the " .. name:lower() .. " on your own turn: it's back in your hand.", hand)
      elseif name == "Harbor guard" then
        memory.guards = memory.guards or {}
        memory.guards[color] = (memory.guards[color] or 0) + 1
        memory.squallFor = hand.id
        turnLocks()
        notify(hand.name .. " plays a harbor guard", "They move the squall to another tile and take a card from a player beside it.", nil, 8)
      elseif name == "Shipwright" then
        memory.freeWalks = (memory.freeWalks or 0) + 2
        notify(hand.name .. " plays a shipwright", "Their next two boardwalks this turn are free.", nil, 8)
      elseif name == "Relic" then
        memory.relics = memory.relics or {}
        memory.relics[color] = (memory.relics[color] or 0) + 1
        notify(hand.name .. " reveals a relic", "It's worth 1 point.", nil, 8)
      elseif name == "Market day" or name == "Good catch" then
        local market = name == "Market day"
        memory.picking = { kind = market and "market" or "catch", left = market and 1 or 2, got = {} }
        notify(hand.name .. " plays " .. name:lower(), card.data.text, nil, 8)
        showPick(hand)
      end
    end
  end
  tally()
  turnStatus()
end

-- Trading with the supply: the rates a seat gets, 4:1 or 3:1 and 2:1 at harbors beside its buildings.
local function rates(seat)
  local color, rate = colorOf(seat), {}
  for _, terrain in ipairs(TERRAINS) do rate[terrain] = 4 end
  local buildings = buildingsPlaced()
  for _, harbor in ipairs(onTable("Harbor")) do
    for _, building in ipairs(buildings) do
      if harbor.faceUp and building.data.color == color and near(building, harbor, HARBOR_POST) then
        local good = harbor.data.good:lower()
        if rate[good] then rate[good] = 2
        else for _, terrain in ipairs(TERRAINS) do rate[terrain] = math.min(rate[terrain], 3) end end
      end
    end
  end
  return rate
end

-- The Trade popup's lines, in memory.trade: the seat's rates and what the chosen trade would be.
local function describeTrade(seat)
  local trade, rate, cards = memory.trade or {}, rates(seat), handCards(seat)
  local parts = {}
  for _, terrain in ipairs(TERRAINS) do table.insert(parts, terrain .. " " .. rate[terrain] .. ":1") end
  trade.rates = "Your rates: " .. table.concat(parts, " · ")
  if not (trade.give and trade.take) then trade.text = "Choose what to give and what to take."
  elseif trade.give == trade.take then trade.text = "Choose two different resources."
  else
    local have = cards[trade.give] and #cards[trade.give] or 0
    trade.text = "Give " .. rate[trade.give] .. " " .. trade.give .. " for 1 " .. trade.take .. " (you have " .. have .. " " .. trade.give .. ")."
  end
  memory.trade = trade
end

-- What keeps the seat whose turn it is from trading and building now (nil when nothing does).
local function notReady(seat)
  if memory.phase ~= "playing" or memory.winner then return "The game isn't on." end
  if not isTurn(seat) then return "Wait for your turn." end
  local blocked = blocker(seat)
  if blocked then return blocked end
  if not memory.rolled then return "Roll the dice first." end
end

local function openTrade(seat)
  local why = notReady(seat)
  if why then return notify("Not yet", why, seat) end
  memory.trade = {}
  describeTrade(seat)
  game.closePopup("Trade")
  game.popup("Trade", { players = seat })
end

local function buyTideCard(seat)
  local why = notReady(seat)
  if why then return notify("Not yet", why, seat) end
  local deck = game.stackOf("tide-deck")
  if not deck or deck.count == 0 then return notify("No tide cards left", "The tide card deck is empty.", seat) end
  local lack = missing(seat, COSTS["Tide card"])
  if lack then return notify("Not enough", "A tide card costs " .. costText(COSTS["Tide card"]) .. ": you're missing " .. costText(lack) .. ".", seat) end
  pay(seat, COSTS["Tide card"])
  game.draw("tide-deck", seat, 1)
  notify(seat.name .. " buys a tide card", "For " .. costText(COSTS["Tide card"]) .. ".", nil, 5)
end

-- Dealing the island ----------------------------------------------------------------------------------------------

-- The island tiles in reading order (top row first, each row left to right), as BEGINNER lists them.
local function tilesInOrder()
  local tiles = islandTiles()
  table.sort(tiles, function(a, b)
    if math.abs(a.y - b.y) > 20 then return a.y < b.y end
    return a.x < b.x
  end)
  return tiles
end

-- The harbors clockwise around the island from the top, as BEGINNER lists them.
local function harborsInOrder(tiles)
  local middle = { x = 0, y = 0 }
  for _, tile in ipairs(tiles) do middle.x, middle.y = middle.x + tile.x / #tiles, middle.y + tile.y / #tiles end
  local function bearing(piece)
    local angle = math.atan(piece.x - middle.x, middle.y - piece.y)
    return angle < 0 and angle + 2 * math.pi or angle
  end
  local harbors = onTable("Harbor")
  table.sort(harbors, function(a, b) return bearing(a) < bearing(b) end)
  return harbors
end

-- The data row (from 1) of a component whose field has a value.
local function rowOf(component, field, value)
  for index, row in ipairs(game.component(component).data) do
    if row[field] == value then return index end
  end
  error(component .. " has no row with " .. field .. " " .. value)
end

-- Shows each piece's row (rows[i] for pieces[i]), with one change per row.
local function setRows(pieces, rows)
  local byRow, order = {}, {}
  for index, piece in ipairs(pieces) do
    local row = rows[index]
    if not byRow[row] then byRow[row] = {}; table.insert(order, row) end
    table.insert(byRow[row], piece)
  end
  for _, row in ipairs(order) do game.setRow(byRow[row], row) end
end

local function shuffled(list)
  local copy = {}
  for index, value in ipairs(list) do copy[index] = value end
  for index = #copy, 2, -1 do
    local other = game.random(index)
    copy[index], copy[other] = copy[other], copy[index]
  end
  return copy
end

local function markerOn(tile, markers)
  for _, marker in ipairs(markers) do
    if distance(marker, tile) < ON_TILE then return marker end
  end
end

-- Lays out the island on the tiles where they are: terrains (in reading order), the tide marker numbers of the tiles
-- that aren't the dunes (in reading order) and harbor rows (clockwise from the top). The squall moves to the dunes,
-- and the tide marker on the tile that becomes the dunes moves to the tile that stops being them. Returns false (and
-- says why) when the island isn't laid out as it should be.
local function layIsland(terrains, numbers, harbors)
  local tiles, markers = tilesInOrder(), onTable("Tide marker")
  local bare = {}
  for _, tile in ipairs(tiles) do
    if not markerOn(tile, markers) then table.insert(bare, tile) end
  end
  if #tiles ~= #terrains or #markers ~= #numbers or #bare ~= 1 then
    notify("The island can't be dealt", "It needs all " .. #terrains .. " island tiles face up with a tide marker on every tile but one. Put the island back together first.", game.actor(), 10)
    return false
  end
  local dunes
  for index, tile in ipairs(tiles) do
    if terrains[index] == "dunes" then dunes = tile end
  end
  local rows = {}
  for index, terrain in ipairs(terrains) do rows[index] = rowOf("Island tile", "terrain", terrain) end
  setRows(tiles, rows)
  -- The tide markers are held in place by their group, which the script unlocks for the move.
  local moving = markerOn(dunes, markers)
  if moving then
    game.lockGroup("Tide markers", false)
    game.move(moving, bare[1].x, bare[1].y + SLOT_DOWN)
    game.lockGroup("Tide markers", true)
  end
  for _, squall in ipairs(onTable("Squall")) do game.move(squall, dunes.x, dunes.y + SLOT_DOWN) end
  markers = onTable("Tide marker")
  local numbered = {}
  for _, tile in ipairs(tiles) do
    if tile.id ~= dunes.id then table.insert(numbered, markerOn(tile, markers)) end
  end
  rows = {}
  for index, number in ipairs(numbers) do rows[index] = rowOf("Tide marker", "number", tostring(number)) end
  setRows(numbered, rows)
  local piers = harborsInOrder(tiles)
  if #piers == #harbors then setRows(piers, harbors) end
  return true
end

-- A shuffled island: terrains, tide markers (no 6 or 8 next to another 6 or 8) and harbors.
local function randomIsland()
  local terrains, tiles = shuffled(BEGINNER.terrains), tilesInOrder()
  local spots = {}
  for index, tile in ipairs(tiles) do
    if terrains[index] ~= "dunes" then table.insert(spots, tile) end
  end
  local numbers
  for attempt = 1, 500 do
    numbers = shuffled(BEGINNER.numbers)
    local apart = true
    for i = 1, #spots do
      for j = i + 1, #spots do
        local red = (numbers[i] == 6 or numbers[i] == 8) and (numbers[j] == 6 or numbers[j] == 8)
        if red and distance(spots[i], spots[j]) < NEIGHBOURS then apart = false end
      end
    end
    if apart then break end
  end
  if layIsland(terrains, numbers, shuffled(BEGINNER.harbors)) then memory.shuffled = true end
end

-- The setup rounds --------------------------------------------------------------------------------------------------

local function placer()
  local id = memory.order and memory.order[memory.step]
  return id and game.player(id)
end

-- The hut and boardwalk the placer has on the island this step, and whether the boardwalk is beside the hut.
local function stepPieces()
  local hut = memory.stepHut and game.piece(memory.stepHut)
  if not onIsland(hut) then hut = nil end
  local walk = memory.stepWalk and game.piece(memory.stepWalk)
  if not onIsland(walk) then walk = nil end
  return hut, walk, hut ~= nil and walk ~= nil and near(hut, walk, HALF_EDGE)
end

stepMissing = function()
  local hut, walk, joined = stepPieces()
  if not hut then return "Place your hut on a corner of the island first." end
  if not joined then return "Place a boardwalk on an edge beside your hut first." end
end

-- Gives the placer the turn and the banner: what to place next, and End turn once the pair is down (until then the
-- turn is locked, the turn tracker's End turn too).
local function promptPlacer()
  local seat = placer()
  if not seat then return end
  if not isTurn(seat) then game.setTurn(seat) end
  local why = stepMissing()
  if why then game.lockTurn(why) else game.unlockTurn() end
  local which = memory.step > #memory.order / 2 and "second" or "first"
  local hut, walk, joined = stepPieces()
  local mine
  if not hut then mine = "Your turn: place your " .. which .. " hut on a corner of the island."
  elseif not joined then mine = "Now place a boardwalk on an edge beside your hut."
  else mine = "Move them if you like, then end your turn." end
  status(seat.name .. " is placing their " .. which .. " hut and boardwalk.", seat, mine, joined and "end" or "none")
end

local function beginPlacing()
  addSeats()
  claimPieces()
  local seatColors = {}
  for index, seat in ipairs(game.players()) do seatColors[seat.id] = colors()[index] end
  memory.seatColors = seatColors
  local order, seats = {}, seated()
  for _, seat in ipairs(seats) do table.insert(order, seat.id) end
  for index = #seats, 1, -1 do table.insert(order, seats[index].id) end
  memory.phase = "placing"
  memory.order = order
  memory.step = 1
  memory.stepHut, memory.stepWalk = nil, nil
  memory.secondHuts = {}
  memory.placedPieces = {}
  showButtons()
  turnLocks()
  notify("The setup rounds", "In turn order, each player places a hut on a corner of the island and a boardwalk beside it, then ends their turn; then the turn order is reversed for a second pair. The second hut earns your starting resources.", nil, 10)
  promptPlacer()
end

-- The last placement starts the game: starting resources for the second huts, then the first turn. The pieces placed
-- in the setup rounds stay locked.
local function beginGame()
  memory.phase = "playing"
  memory.round = 1
  memory.stepHut, memory.stepWalk = nil, nil
  memory.guards, memory.relics, memory.playedCards = {}, {}, {}
  local gains, tiles = {}, islandTiles()
  for color, id in pairs(memory.secondHuts or {}) do
    local hut = game.piece(id)
    for _, tile in ipairs(hut and tiles or {}) do
      local terrain = tile.data.terrain
      if PRODUCES[terrain] and onCorner(hut, tile) then
        gains[color] = gains[color] or {}
        gains[color][terrain] = (gains[color][terrain] or 0) + 1
      end
    end
  end
  local lines = handOut(gains)
  -- The second round reversed the turn order: the game is played in the first round's order.
  local firstRound = {}
  for index = 1, #memory.order // 2 do table.insert(firstRound, memory.order[index]) end
  game.setTurnOrder(firstRound)
  local first = seated()[1]
  if first then game.setTurn(first) end
  local text = (#lines > 0 and ("Starting resources: " .. table.concat(lines, "; ") .. ".") or "Nobody's second hut touches a producing tile.")
  text = text .. " First to " .. (memory.goal or 10) .. " points wins."
  startTurn(first, "The game begins", text)
end

-- The placer ends their turn: the pair is locked and the next player places (or the game begins). After the first
-- round the turn order is reversed for the second.
local function completeStep()
  local seat = placer()
  local hut, walk = stepPieces()
  game.lock({ hut, walk })
  table.insert(memory.placedPieces, hut.id)
  table.insert(memory.placedPieces, walk.id)
  if memory.step > #memory.order / 2 then memory.secondHuts[colorOf(seat)] = hut.id end
  memory.stepHut, memory.stepWalk = nil, nil
  memory.step = memory.step + 1
  if memory.step == #memory.order // 2 + 1 then
    local secondRound = {}
    for index = memory.step, #memory.order do table.insert(secondRound, memory.order[index]) end
    game.setTurnOrder(secondRound)
  end
  tally()
  if memory.step > #memory.order then beginGame() else promptPlacer() end
end

-- A piece snapped onto the island during the setup rounds. The placer can move their hut and boardwalk around until
-- they end their turn.
local function placing(piece, player)
  local seat = placer()
  if not seat then return end
  local color = colorOf(seat)
  if piece.component == "Lighthouse" then
    return sendBack(piece, player, "Lighthouses come later: during the game, one replaces a hut of yours.")
  end
  if piece.data.color ~= color then
    return sendBack(piece, player, "It's " .. seat.name .. "'s turn to place a hut and a boardwalk.")
  end
  local function refuse(why)
    if memory.stepHut == piece.id then memory.stepHut = nil end
    if memory.stepWalk == piece.id then memory.stepWalk = nil end
    sendBack(piece, player, why)
  end
  if piece.component == "Hut" then
    local current = memory.stepHut and game.piece(memory.stepHut)
    if current and current.id ~= piece.id and onIsland(current) then
      refuse("One hut per turn: move the hut you placed instead.")
    else
      local close
      for _, other in ipairs(buildingsPlaced()) do
        if other.id ~= piece.id and distance(other, piece) < CORNER + 4 then close = true end
      end
      if close then refuse("Too close: no hut may stand on a corner next to another hut.") else memory.stepHut = piece.id end
    end
  else
    local current = memory.stepWalk and game.piece(memory.stepWalk)
    local hut = memory.stepHut and game.piece(memory.stepHut)
    if current and current.id ~= piece.id and onIsland(current) then
      refuse("One boardwalk per turn: move the boardwalk you placed instead.")
    elseif not onIsland(hut) then
      refuse("Place your hut first, then a boardwalk beside it.")
    elseif not near(hut, piece, HALF_EDGE) then
      refuse("The boardwalk goes on an edge beside your new hut.")
    else
      memory.stepWalk = piece.id
    end
  end
  promptPlacer()
end

-- End turn in the banner of the seat whose turn it is ends the turn as the turn tracker's End turn does: once the next
-- player takes the screen (a shared screen asks them; Back to the current player keeps the turn), onTurnEnd and
-- onTurnStart move the game on. In the setup rounds the turn goes to the next placer; when that's the same seat (the
-- order reverses after the first round, and the game begins after the last pair), its pair is locked and it carries on.
local function passTurn(seat)
  local why = unfinished(seat)
  if why then return notify("Not yet", why, seat) end
  if memory.phase == "placing" then
    local nextPlacer = memory.order[memory.step + 1]
    if not nextPlacer or nextPlacer == seat.id then return completeStep() end
    return game.endTurn(nextPlacer)
  end
  if memory.phase ~= "playing" or memory.winner then return end
  game.endTurn()
end

-- Buttons and popup actions -----------------------------------------------------------------------------------------

-- Game setup (the button): opens the Game setup popup for whoever presses it, who becomes the host.
function openSetup(button, player)
  if not player then return end
  if memory.phase ~= "setup" then
    notify("Game setup", "The game has already been set up.", player)
    return
  end
  memory.host = player.id
  game.closePopup("Game setup")
  game.popup("Game setup", { players = player })
  status("Waiting for " .. player.name .. " to choose the settings and deal the island.", player, nil)
end

-- The Game setup popup's choices, by the layer clicked.
function gameSetup(popup, player, layer)
  if memory.phase ~= "setup" or not player then return end
  if layer == "Random island" or layer == "Shuffle island" then
    memory.randomIsland = true
    randomIsland()
  elseif layer == "Beginner island" then
    memory.randomIsland = false
    if layIsland(BEGINNER.terrains, BEGINNER.numbers, BEGINNER.harbors) then memory.shuffled = false end
  elseif layer == "Three players" then
    setPlayerCount(3)
  elseif layer == "Four players" then
    setPlayerCount(4)
  elseif layer == "Fewer points" then
    memory.goal = math.max(5, (memory.goal or 10) - 1)
  elseif layer == "More points" then
    memory.goal = math.min(15, (memory.goal or 10) + 1)
  elseif layer == "Automatic dice" then
    memory.autoRoll = true
  elseif layer == "Dice button" then
    memory.autoRoll = false
  elseif layer == "Start placing" then
    -- A random island that hasn't been shuffled yet is shuffled now.
    if memory.randomIsland and not memory.shuffled then randomIsland() end
    game.closePopup("Game setup")
    beginPlacing()
  end
end

-- The buttons in the banner of the seat whose turn it is: End turn, Trade and Tide card.
function turnBar(popup, player, layer)
  if not isTurn(player) then return end
  if layer == "End turn" then passTurn(player)
  elseif layer == "Trade" then openTrade(player)
  elseif layer == "Tide card" then buyTideCard(player) end
end

-- The Trade popup: choose what to give and what to take, then Make the trade (it stays open for more trades).
function trade(popup, player, layer)
  local why = notReady(player)
  if why then
    game.closePopup(popup.id)
    return notify("Not now", why, player)
  end
  memory.trade = memory.trade or {}
  local give, take = layer:match("^Give (%a+)$"), layer:match("^Take (%a+)$")
  if give then memory.trade.give = give:lower()
  elseif take then memory.trade.take = take:lower()
  elseif layer == "Make trade" then
    local chosen = memory.trade
    if not (chosen.give and chosen.take) or chosen.give == chosen.take then
      notify("Choose a trade", "Choose one resource to give and another to take.", player)
    else
      local rate = rates(player)[chosen.give]
      local cards, supply = handCards(player)[chosen.give] or {}, supplyOf(chosen.take)
      if #cards < rate then
        notify("Not enough", "You need " .. rate .. " " .. chosen.give .. " for that trade.", player)
      elseif #supply == 0 then
        notify("None left", "The supply has no " .. chosen.take .. " left.", player)
      else
        local paid = {}
        for index = 1, rate do paid[index] = cards[index] end
        game.stackOnto(paid, "resource-" .. chosen.give)
        game.give(supply[#supply], player)
        notify(player.name .. " trades with the supply", rate .. " " .. chosen.give .. " for 1 " .. chosen.take .. ".", nil, 5)
      end
    end
  end
  describeTrade(player)
end

-- The Squall popup: whom the player takes a random card from.
function squallChoice(popup, player, layer)
  local index = tonumber(layer:match("^Choice (%d)$") or "")
  if not index or not isTurn(player) then return end
  local victim = popup.data["id" .. index] ~= "" and game.player(popup.data["id" .. index])
  game.closePopup(popup.id)
  memory.squallChoice = nil
  if victim then stealFrom(player, victim, popup.data.tile) end
  turnStatus()
end

-- The Discard popup: − and + choose how many of each resource to discard, Discard discards them once they're the
-- half owed, and At random discards that many at random.
function discard(popup, player, layer)
  local need = player and (memory.discards or {})[player.id]
  if not need then return game.closePopup(popup.id) end
  local chosen, cards = memory.discarding[player.id] or {}, handCards(player)
  local total = 0
  for _, terrain in ipairs(TERRAINS) do total = total + (chosen[terrain] or 0) end
  local more, less = layer:match("^More (%a+)$"), layer:match("^Less (%a+)$")
  if more and total < need and (chosen[more] or 0) < (cards[more] and #cards[more] or 0) then
    chosen[more] = (chosen[more] or 0) + 1
  elseif less and (chosen[less] or 0) > 0 then
    chosen[less] = chosen[less] - 1
  elseif layer == "At random" then
    local pool, random = {}, {}
    for _, terrain in ipairs(TERRAINS) do
      for _ = 1, cards[terrain] and #cards[terrain] or 0 do table.insert(pool, terrain) end
    end
    for _ = 1, need do
      local terrain = table.remove(pool, game.random(#pool))
      random[terrain] = (random[terrain] or 0) + 1
    end
    return finishDiscard(player, random)
  elseif layer == "Discard" and total == need and not missing(player, chosen) then
    return finishDiscard(player, chosen)
  end
  memory.discarding[player.id] = chosen
  showDiscard(player)
end

-- The Pick resource popup: Market day takes every card of the resource from the other players; Good catch takes two
-- from the supply, one pick at a time.
function pickResource(popup, player, layer)
  local terrain, picking = layer:match("^Pick (%a+)$"), memory.picking
  if not terrain or not picking or not isTurn(player) then return end
  terrain = terrain:lower()
  if picking.kind == "market" then
    local parts = {}
    for _, seat in ipairs(seated()) do
      local cards = seat.id ~= player.id and handCards(seat)[terrain] or {}
      if #cards > 0 then
        handOver(cards, player)
        table.insert(parts, seat.name .. " gives " .. #cards)
      end
    end
    memory.picking = nil
    game.closePopup("Pick resource")
    notify(player.name .. " calls a market day for " .. terrain, #parts > 0 and (table.concat(parts, "; ") .. ".") or "Nobody else had any.", nil, 8)
  else
    local supply = supplyOf(terrain)
    if #supply == 0 then return notify("None left", "The supply has no " .. terrain .. " left.", player) end
    game.give(supply[#supply], player)
    picking.left = picking.left - 1
    table.insert(picking.got, terrain)
    if picking.left > 0 then
      memory.picking = picking
      showPick(player)
    else
      memory.picking = nil
      game.closePopup("Pick resource")
      notify(player.name .. " has a good catch", "They take " .. table.concat(picking.got, " and ") .. " from the supply.", nil, 8)
    end
  end
  turnStatus()
end

function rollDice(piece, player)
  if memory.phase ~= "playing" or memory.winner then
    notify("Not yet", "The dice roll once the game has begun.", player)
    return
  end
  if not isTurn(player) then
    notify("Not your turn", "The dice roll on your own turn.", player)
    return
  end
  if memory.rolled then
    notify("Already rolled", "The dice roll once a turn.", player)
    return
  end
  rollFor(player)
  showButtons()
  turnLocks()
  tally()
  turnStatus()
end

-- Events ----------------------------------------------------------------------------------------------------------

-- Set when onTurnEnd has already started the next turn itself, so onTurnStart leaves it.
local turnTaken = false

-- The turn passed (the turn tracker's End turn, End turn in the banner, or anything else passing it): it only passes
-- once the seat has done what it must; otherwise the turn goes back to it.
function onTurnEnd(previous, next)
  if memory.phase == "placing" then
    turnTaken = true
    local seat = placer()
    if not seat then return end
    local why = previous and previous.id == seat.id and unfinished(seat)
    if why then notify("Not yet", why, seat) end
    if why or not (previous and previous.id == seat.id) then return promptPlacer() end
    return completeStep()
  end
  if memory.phase ~= "playing" or memory.winner or not previous then return end
  local why = unfinished(previous)
  if why then
    turnTaken = true
    game.setTurn(previous)
    return notify("Not yet", why, previous)
  end
  finishTurn()
end

function onTurnStart(player)
  if turnTaken then
    turnTaken = false
    return
  end
  if memory.phase ~= "playing" or memory.winner or not isTurn(player) then return end
  nextTurn(player)
end

function onSnap(pieces, player)
  for _, snapped in ipairs(pieces) do
    local piece = game.piece(snapped.id)
    if piece and not piece.stack and not piece.holder then
      if isConstruction(piece) then
        if memory.phase == "setup" then
          sendBack(piece, player, "Wait for the game setup: the setup rounds start once the host has dealt the island.")
        elseif memory.phase == "placing" then
          placing(piece, player)
        elseif memory.phase == "playing" then
          build(piece, player)
        end
      elseif piece.component == "Squall" and memory.phase == "playing" and not memory.winner then
        squallMoved(piece, player)
      end
    end
  end
end

-- Huts, lighthouses and boardwalks moved off the island (onto the table, or a pile) during the game are taken back.
local function leftIsland(pieces, player)
  local any = false
  for _, moved in ipairs(pieces) do
    local piece = game.piece(moved.id)
    if piece and isConstruction(piece) then
      any = true
      if memory.phase == "playing" and not onIsland(piece) then takeBack(piece, player) end
    end
  end
  if not any then return end
  if memory.phase == "placing" then promptPlacer() end
  tally()
end

function onMove(pieces, player) leftIsland(pieces, player) end
function onStack(stack, pieces, player) leftIsland(pieces, player) end

function onPlay(hand, pieces, player)
  if memory.phase == "playing" and hand then played(game.player(hand.id), pieces) end
end

-- Changing memory.autoRoll or memory.phase in the Memory window shows or hides the buttons to match.
function onMemoryChanged(changes, player)
  for _, change in ipairs(changes) do
    if change.keys[1] == "autoRoll" or change.keys[1] == "phase" then
      showButtons()
      return
    end
  end
end
`;
