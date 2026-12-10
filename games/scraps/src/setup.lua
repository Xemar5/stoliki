-- Scraps setup. A faction's project has its faction's Set up button; the combined game has one Set up Scraps button,
-- which sets up every faction, and asks at the start how many play and which faction each player takes.
--
-- build.ts puts these ahead of this file:
--   FACTIONS    each faction in this project: { key, name, color, marker,
--               resources = { { key, rarity, component, row } } }
--   COMBINED    true in the combined game: players choose their factions (memory.factions, by seat id)
--   COST_TOKEN  the Electricity Cost token's component (Technocracy), or nil
--   SEAT_SPOTS  where the combined game's seats wait for their factions, by seat number: { x, y }
--   POPUPS      the combined game's popups: { players = …, faction = … }
-- and in the combined game, which starts with no seats and no tables:
--   LAYOUTS     each faction's table, laid out from x = 0, which picking the faction lays out (see layOut)
--   CELL        where each action grid's snap point sits in a cell, from its left edge; middle: from its top
--   TABLE_GAP   the space between two factions' tables
--   SETUP_BUTTON  the Set up Scraps button's component, and how high above the tables it goes
--
-- Setup finds its places on the pieces by their pivot layers (game.pivots):
--   "Start"         space 0 of every track: every player's marker, one in each corner of the space
--   "Cost token N"  the Electricity Cost track's spaces: an Electricity Cost token on 1…number of players
--   "Socket"        a socket on a card in play (actions and achievements; units and buildings fill theirs when bought
--                   or built), in the layer named after the card's field showing it, such as "pay2": a random resource
--                   token of its rarity and scope (any faction in play; ":in" the card's own; ":ex" the others in play),
--                   that the card doesn't show and none of its other sockets got, unless there aren't enough (then as
--                   evenly as it can)
-- and deals a supporting action of the right rarity to every joined action whose slot is empty, from another faction:
-- never its own, unless only one faction is on the table (a faction's project, to look it over).
--
-- Pressing again only fills what is still missing.

local RARITIES = { "common", "uncommon", "rare" }
local HALF_CARD = 175  -- a joined action is the left half of a 350-wide cell; its support takes the right half
local NEAR = 40        -- a support this close to a slot's place already fills it
local ON_SPOT = 12     -- a marker or token this close to its place is already there
local CORNERS = { { -16, -16 }, { 16, -16 }, { -16, 16 }, { 16, 16 } }  -- where each player's marker sits on a track space
local TOKEN_SCALE = 0.45  -- a socket's resource token, scaled to the socket

local function shuffle(list)
  for i = #list, 2, -1 do
    local j = math.random(i)
    list[i], list[j] = list[j], list[i]
  end
  return list
end

local function factionByKey(key)
  for _, f in ipairs(FACTIONS) do if f.key == key then return f end end
end

-- "Boilerwrights · Joined actions" -> "Boilerwrights".
local function factionOf(piece)
  return piece.component:match("^(.-) · ") or piece.component
end

local function near(piece, x, y, distance)
  return math.abs(piece.x - x) < distance and math.abs(piece.y - y) < distance
end

-- The players in play, in seat order: { seat, faction }. In a faction's project, its one seat plays it. In the combined
-- game, every seat needs a faction first; otherwise this returns nil and the seat still choosing.
local function playersInPlay()
  if not COMBINED then return { { seat = game.players()[1], faction = FACTIONS[1] } } end
  local players = {}
  for _, seat in ipairs(game.players()) do
    local key = memory.factions and memory.factions[seat.id]
    if not key then return nil, seat end
    table.insert(players, { seat = seat, faction = factionByKey(key) })
  end
  return players
end

-- ---------------------------------------------------------------- markers and Cost tokens
local function placeMarkers(players)
  local placed, tokens = 0, 0
  local onTable = game.pieces({ holder = false })
  for _, board in ipairs(game.pieces({ kind = "board", holder = false })) do
    for _, pivot in ipairs(game.pivots(board)) do
      if pivot.name == "Start" then
        for i, player in ipairs(players) do
          local corner = CORNERS[(i - 1) % #CORNERS + 1]
          local x, y = pivot.x + corner[1] * board.scale, pivot.y + corner[2] * board.scale
          local taken = false
          for _, piece in ipairs(onTable) do
            if piece.componentId == player.faction.marker and near(piece, x, y, ON_SPOT) then taken = true break end
          end
          if not taken then
            game.spawn(player.faction.marker, { x = x, y = y })
            placed = placed + 1
          end
        end
      end
      local n = COST_TOKEN and tonumber(pivot.name:match("^Cost token (%d+)$"))
      if n and n <= #players then
        local taken = false
        for _, piece in ipairs(onTable) do
          if piece.componentId == COST_TOKEN and near(piece, pivot.x, pivot.y, ON_SPOT) then taken = true break end
        end
        if not taken then
          game.spawn(COST_TOKEN, { x = pivot.x, y = pivot.y, scale = 0.6 })
          tokens = tokens + 1
        end
      end
    end
  end
  return placed, tokens
end

-- ---------------------------------------------------------------- sockets
-- Every resource of the factions in play, with the faction it's from, and the resource token components.
local function resourcePool(players)
  local pool, byComponent, seen = {}, {}, {}
  for _, player in ipairs(players) do
    local f = player.faction
    if not seen[f.key] then
      seen[f.key] = true
      for _, r in ipairs(f.resources) do
        table.insert(pool, { resource = r, faction = f.name })
        byComponent[r.component] = true
      end
    end
  end
  return pool, byComponent
end
-- A socket's code ("common:o", "uncommon:in:o:x2", …): its rarity and scope ("", "in" or "ex"); nil when it isn't one.
local function socketOf(code)
  local rarity, scope, random = nil, "", false
  for part in code:gmatch("[^:]+") do
    if not rarity then rarity = part
    elseif part == "in" or part == "ex" then scope = part
    elseif part == "o" then random = true end
  end
  if random then return rarity, scope end
end
-- The resources a socket may get: of its rarity, from the card's faction ("in"), the others ("ex") or any.
local function candidates(pool, rarity, scope, faction)
  local list = {}
  for _, item in ipairs(pool) do
    local own = item.faction == faction
    if item.resource.rarity == rarity and (scope == "" or (scope == "in") == own) then table.insert(list, item.resource) end
  end
  return list
end
-- Units and buildings come into play when they're bought or built: their sockets are filled then, not at setup.
local NOT_IN_PLAY = { ["Units"] = true, ["Buildings"] = true, ["Upgrades"] = true }

-- The empty pieces whose place in the order is locked (a faction's project: each part of its table; the combined game:
-- each faction's table). Setup opens them while it puts pieces into cards, and locks them again after.
local function orderLockedGroups()
  if not COMBINED then return { "group-boards", "group-grid", "group-supports", "group-rules", "group-supply", "group-players" } end
  local list = {}
  for _, id in pairs(memory.tableGroups or {}) do table.insert(list, id) end
  return list
end
local function withOrderOpen(work)
  local opened = {}
  for _, id in ipairs(orderLockedGroups()) do
    if pcall(game.lockGroup, id, false, true) then table.insert(opened, id) end
  end
  local ok, problem = pcall(work)
  for _, id in ipairs(opened) do game.lockGroup(id, true, true) end
  if not ok then error(problem, 0) end
end
-- Puts pieces into a card and combines them with it: one piece, which moves as one and is picked by any part (a joined
-- action with its supporting action, a card with the resource tokens on its sockets).
local function attach(card, pieces)
  if #pieces == 0 then return end
  game.setParent(pieces, card)
  game.combine(card)
end

local function fillSockets(players)
  local pool, resourceComponents = resourcePool(players)
  local tokens = {}
  for _, piece in ipairs(game.pieces({ holder = false })) do
    if resourceComponents[piece.componentId] then table.insert(tokens, piece) end
  end
  local filled, socketed = 0, {}
  for _, card in ipairs(game.pieces({ kind = "card", holder = false })) do
    if card.faceUp and not card.stack and not NOT_IN_PLAY[card.component:match(" · (.+)$") or ""] then
      local sockets = {}
      for _, pivot in ipairs(game.pivots(card)) do
        if pivot.name == "Socket" then table.insert(sockets, pivot) end
      end
      if #sockets > 0 then
        local data = card.data or {}
        local onCard, added = {}, false
        -- How often each resource is on the card already: printed, or in a socket.
        local uses = {}
        for field, value in pairs(data) do
          if field:match("^pay%d") or field:match("^gain%d") then uses[value] = (uses[value] or 0) + 1 end
        end
        local open = {}
        for _, socket in ipairs(sockets) do
          local code = data[socket.path[#socket.path]] or ""
          local rarity, scope = socketOf(code)
          local there
          for _, token in ipairs(tokens) do
            if near(token, socket.x, socket.y, ON_SPOT) then there = token break end
          end
          if there then
            table.insert(onCard, there.id)
            local key = there.data and there.data.key
            if key then uses[key] = (uses[key] or 0) + 1 end
          elseif rarity then
            table.insert(open, { socket = socket, choices = candidates(pool, rarity, scope, factionOf(card)) })
          end
        end
        for _, item in ipairs(open) do
          local pick
          if #item.choices > 0 then
            -- The resources the card has least of (none, while there are enough), one of them at random.
            local fewest, best = math.huge, {}
            for _, r in ipairs(item.choices) do
              local n = uses[r.key] or 0
              if n < fewest then fewest, best = n, { r } elseif n == fewest then table.insert(best, r) end
            end
            pick = best[math.random(#best)]
          end
          if pick then
            uses[pick.key] = (uses[pick.key] or 0) + 1
            table.insert(onCard, game.spawn(pick.component, { x = item.socket.x, y = item.socket.y, row = pick.row, scale = TOKEN_SCALE * card.scale, locked = true }))
            filled = filled + 1
            added = true
          end
        end
        if added then table.insert(socketed, { card = card, tokens = onCard }) end
      end
    end
  end
  for _, item in ipairs(socketed) do attach(item.card.id, item.tokens) end
  return filled
end

-- ---------------------------------------------------------------- supporting actions
-- Where a joined action's support goes: the right half of its cell.
local function placeOf(action)
  return action.x + HALF_CARD * action.scale, action.y
end

-- The joined actions with an empty slot, the supports left in the decks, and the loose supports on the table.
local function survey()
  local slots, decks, loose = {}, {}, {}
  for _, rarity in ipairs(RARITIES) do slots[rarity], decks[rarity] = {}, {} end
  for _, card in ipairs(game.pieces({ kind = "card", holder = false })) do
    local data = card.data or {}
    if slots[data.slot] then
      if card.faceUp and not card.stack then table.insert(slots[data.slot], card) end
    elseif decks[data.rarity] then
      if card.stack then table.insert(decks[data.rarity], card) else table.insert(loose, card) end
    end
  end
  return slots, decks, loose
end

local function filledSlot(action, loose)
  local x, y = placeOf(action)
  for _, support in ipairs(loose) do
    if near(support, x, y, NEAR) then return true end
  end
  return false
end

-- Takes a support out of its deck (or moves it, if it was the deck's last card) onto an action's support half.
local function deal(support, action)
  local x, y = placeOf(action)
  local now = game.piece(support.id)
  if now.locked then game.unlock(now) end
  if now.stack then game.extract(now, x, y) else game.move(now, x, y) end
  game.setFaceUp(now.id, true)
  attach(action.id, { now.id })
end

-- Deals a support to every empty slot; returns how many it dealt and a note on slots left empty.
local function dealSupports()
  local slots, decks, loose = survey()
  -- With a single faction on the table, its own supports fill its slots; otherwise a slot takes another faction's.
  local factions, count = {}, 0
  for _, rarity in ipairs(RARITIES) do
    for _, card in ipairs(slots[rarity]) do if not factions[factionOf(card)] then factions[factionOf(card)] = true count = count + 1 end end
    for _, card in ipairs(decks[rarity]) do if not factions[factionOf(card)] then factions[factionOf(card)] = true count = count + 1 end end
  end
  local alone = count <= 1
  local dealt, empty = 0, {}
  for _, rarity in ipairs(RARITIES) do
    local pool, missing = shuffle(decks[rarity]), 0
    for _, action in ipairs(shuffle(slots[rarity])) do
      if not filledSlot(action, loose) then
        local pick
        for i, support in ipairs(pool) do
          if alone or factionOf(support) ~= factionOf(action) then pick = i break end
        end
        if pick then
          deal(table.remove(pool, pick), action)
          dealt = dealt + 1
        else
          missing = missing + 1
        end
      end
    end
    if missing > 0 then table.insert(empty, missing .. " " .. rarity) end
  end
  local note = #empty > 0 and ((alone and " No supports left for " or " No other faction’s supports left for ") .. table.concat(empty, ", ") .. " slots.") or ""
  return dealt, note
end

-- ---------------------------------------------------------------- the Set up button
function setup(button, player)
  local players, waiting = playersInPlay()
  if not players then
    game.announce("Set up waits until every player has chosen a faction" .. (waiting and (": " .. waiting.name .. " hasn’t yet.") or "."))
    return
  end
  local placed, tokens = placeMarkers(players)
  -- Supports first, so the sockets of those dealt are filled too.
  local dealt, note, sockets
  withOrderOpen(function()
    dealt, note = dealSupports()
    sockets = fillSockets(players)
  end)
  local who = player and player.name or "Setup"
  game.announce(who .. " set up: " .. placed .. " markers on the tracks, " .. (COST_TOKEN and (tokens .. " Electricity Cost tokens, ") or "") ..
    sockets .. " sockets filled, " .. dealt .. " supporting actions dealt." .. note)
  if COMBINED then memory.phase = "playing" end
end

-- ---------------------------------------------------------------- the combined game's tables
-- Lays out a faction's table to the right of the tables already there, as the faction's own project shows it: its pieces
-- (boards first, the player's pieces last), decks, bags, its cells on the action grids and its Pieces panel groups, in
-- one group for the table whose place in the order is locked. Returns where its left edge went.
local function layOut(f)
  memory.tables = memory.tables or {}
  if memory.tables[f.key] then return memory.tables[f.key] end
  local layout = LAYOUTS[f.key]
  local ox = memory.nextX or 0
  memory.nextX = ox + layout.width + TABLE_GAP
  memory.tables[f.key] = ox
  local ids = {}
  for _, p in ipairs(layout.pieces) do
    ids[p.k] = game.spawn(p.c, { x = ox + p.x, y = p.y, row = p.r, faceUp = p.up, locked = p.lock })
  end
  for _, keys in ipairs(layout.stacks) do
    local list = {}
    for _, key in ipairs(keys) do table.insert(list, ids[key]) end
    game.stack(list)
  end
  for _, bag in ipairs(layout.bags) do
    local stack = game.stackOf(game.addBag(bag.c, { x = ox + bag.x, y = bag.y }))
    if stack and stack.pieces[1] then ids[bag.k] = stack.pieces[1].id end
  end
  for grid, at in pairs(CELL) do
    if grid ~= "middle" then
      local points = {}
      for _, cell in ipairs(layout.cells) do
        table.insert(points, { id = cell.id, x = ox + cell.x + at, y = cell.y + CELL.middle, group = cell.g })
      end
      game.addGridPoints(grid, points, layout.pointGroups)
    end
  end
  -- Each part of the table is an empty piece holding its pieces and the parts inside it (made inside out).
  local function makeGroup(node)
    local pieces = {}
    for _, key in ipairs(node.keys) do if ids[key] then table.insert(pieces, ids[key]) end end
    for _, child in ipairs(node.children) do
      local part = makeGroup(child)
      if part then table.insert(pieces, part) end
    end
    if #pieces == 0 then return nil end
    return game.group(pieces, { name = node.name })
  end
  local tableGroup = makeGroup(layout.group)
  game.lockGroup(tableGroup, true, true)
  memory.tableGroups = memory.tableGroups or {}
  memory.tableGroups[f.key] = tableGroup
  return ox
end

-- Once every player has a faction: the Set up Scraps button, above the middle of the tables.
local function placeSetupButton()
  if memory.setupButton then return end
  memory.setupButton = game.spawn(SETUP_BUTTON.component, { x = ((memory.nextX or TABLE_GAP) - TABLE_GAP) / 2, y = SETUP_BUTTON.y, locked = true })
end

-- ---------------------------------------------------------------- the combined game's start
-- The Players popup, shown to everyone as the table opens: how many play (for now, 2). The host answers it, with or
-- without a seat. Adds that many empty seats, each asking whoever takes it for a faction.
function choosePlayers(popup, player, layer, path)
  local count
  for _, name in ipairs(path or {}) do count = count or tonumber(string.match(tostring(name), "^(%d+) players$")) end
  count = count or tonumber(string.match(tostring(layer or ""), "^(%d+) players$"))
  if not count then return end
  memory.playerCount = count
  local seats = game.players()
  for i = #seats + 1, count do
    local spot = SEAT_SPOTS[i] or {}
    game.addPlayer({ name = "Player " .. i, x = spot.x, y = spot.y, rotation = spot.rotation or 0 })
  end
  game.closePopup(popup.id)
  memory.phase = "factions"
  memory.factions = memory.factions or {}
  memory.taken = memory.taken or {}
  for _, seat in ipairs(game.players()) do
    game.popup(POPUPS.faction, { players = seat, data = { player = seat.name } })
  end
  game.announce(count .. " players. Each player chooses a faction.")
end

-- The Faction popup: a seat takes a faction no one else has.
function chooseFaction(popup, player, layer, path)
  if not player then return end
  local chosen
  for _, name in ipairs(path or {}) do
    for _, f in ipairs(FACTIONS) do if f.name == name then chosen = f end end
  end
  for _, f in ipairs(FACTIONS) do if f.name == layer then chosen = f end end
  if not chosen then return end
  memory.factions = memory.factions or {}
  memory.taken = memory.taken or {}
  local holder = memory.taken[chosen.key]
  if holder and holder ~= player.id then
    game.announce(chosen.name .. " is taken. Choose another faction.", player)
    return
  end
  if memory.factions[player.id] then
    game.closePopup(popup.id, player)
    return
  end
  memory.factions[player.id] = chosen.key
  memory.taken[chosen.key] = player.id
  -- The popup shows who took which faction by name.
  memory.takenBy = memory.takenBy or {}
  memory.takenBy[chosen.key] = player.name
  -- The faction's table goes on the table, and the seat moves to its place there and takes its colour.
  local ox = layOut(chosen)
  local seat = LAYOUTS[chosen.key].seat
  game.setPlayer(player.id, { x = ox + seat.x, y = seat.y, rotation = 0, color = chosen.color })
  game.closePopup(popup.id, player)
  game.announce(player.name .. " plays the " .. chosen.name .. ".")
  local players = playersInPlay()
  if players and #players == (memory.playerCount or #players) then
    memory.phase = "setup"
    placeSetupButton()
    game.announce("Every player has a faction. Press Set up Scraps.")
  end
end
