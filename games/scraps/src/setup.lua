-- Scraps setup. A faction's project has its faction's Set up button; the combined game has one Set up Scraps button,
-- which sets up every faction, and asks at the start how many play and which faction each player takes.
--
-- build.ts puts these ahead of this file:
--   FACTIONS    each faction in this project: { key, name, color, spot = { x, y } (its seat's place), marker,
--               resources = { { key, rarity, component, row } } }
--   COMBINED    true in the combined game: players choose their factions (memory.factions, by seat id)
--   COST_TOKEN  the Electricity Cost token's component (Technocracy), or nil
--   SEAT_SPOTS  where the combined game's seats sit, by seat number: { x, y }
--   POPUPS      the combined game's popups: { players = …, faction = … }
--
-- Setup finds its places on the pieces by their pivot layers (game.pivots):
--   "Start"         space 0 of every track: every player's marker, one in each corner of the space
--   "Cost token N"  the Electricity Cost track's spaces: an Electricity Cost token on 1…number of players
--   "Socket"        a socket on a card (in the layer named after the card's field showing it, such as "pay2"): a random
--                   resource token of its rarity, from every faction in play, that the card doesn't show and none of its
--                   other sockets got, unless there aren't enough of that rarity (then as evenly as it can)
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
-- Every resource of the factions in play, by rarity, and each resource token component's resources by row.
local function resourcePool(players)
  local pool, byComponent, seen = {}, {}, {}
  for _, rarity in ipairs(RARITIES) do pool[rarity] = {} end
  for _, player in ipairs(players) do
    local f = player.faction
    if not seen[f.key] then
      seen[f.key] = true
      for _, r in ipairs(f.resources) do
        table.insert(pool[r.rarity], r)
        byComponent[r.component] = true
      end
    end
  end
  return pool, byComponent
end

-- A card with sockets and the resource tokens on them make one Pieces-panel group, named after the card, in the card's
-- group. The action grid's place in the order is locked, so its lock opens while the groups form.
local GRID_GROUP = "group-grid"
local function groupSocketed(card, tokens)
  memory.socketGroups = memory.socketGroups or {}
  local ids = { card.id }
  for _, token in ipairs(tokens) do table.insert(ids, token) end
  local before = memory.socketGroups[card.id]
  if before and pcall(game.ungroup, before) == false then before = nil end
  local name = (card.data and card.data.name ~= "" and card.data.name) or card.component
  memory.socketGroups[card.id] = game.group(ids, { name = name })
end

local function fillSockets(players)
  local pool, resourceComponents = resourcePool(players)
  local tokens = {}
  for _, piece in ipairs(game.pieces({ holder = false })) do
    if resourceComponents[piece.componentId] then table.insert(tokens, piece) end
  end
  local filled, socketed = 0, {}
  for _, card in ipairs(game.pieces({ kind = "card", holder = false })) do
    if card.faceUp and not card.stack then
      local sockets = {}
      for _, pivot in ipairs(game.pivots(card)) do
        if pivot.name == "Socket" then table.insert(sockets, pivot) end
      end
      if #sockets > 0 then
        local data = card.data or {}
        local onCard, added = {}, false
        -- How often each resource is on the card already: printed, or in a socket.
        local uses, letters = {}, {}
        for field, value in pairs(data) do
          if field:match("^pay%d") or field:match("^gain%d") then uses[value] = (uses[value] or 0) + 1 end
        end
        local open = {}
        for _, socket in ipairs(sockets) do
          local code = data[socket.path[#socket.path]] or ""
          local rarity, letter = code:match("^(%a+):o(%a?)$")
          local there
          for _, token in ipairs(tokens) do
            if near(token, socket.x, socket.y, ON_SPOT) then there = token break end
          end
          if there then
            table.insert(onCard, there.id)
            local key = there.data and there.data.key
            if key then uses[key] = (uses[key] or 0) + 1 end
            if letter and letter ~= "" and key then letters[letter] = key end
          elseif rarity and pool[rarity] then
            table.insert(open, { socket = socket, rarity = rarity, letter = letter })
          end
        end
        for _, item in ipairs(open) do
          local pick
          if item.letter ~= "" and letters[item.letter] then
            for _, r in ipairs(pool[item.rarity]) do if r.key == letters[item.letter] then pick = r end end
          end
          if not pick and #pool[item.rarity] > 0 then
            -- The resources the card has least of (none, while there are enough), one of them at random.
            local fewest, best = math.huge, {}
            for _, r in ipairs(pool[item.rarity]) do
              local n = uses[r.key] or 0
              if n < fewest then fewest, best = n, { r } elseif n == fewest then table.insert(best, r) end
            end
            pick = best[math.random(#best)]
          end
          if pick then
            uses[pick.key] = (uses[pick.key] or 0) + 1
            if item.letter ~= "" then letters[item.letter] = pick.key end
            table.insert(onCard, game.spawn(pick.component, { x = item.socket.x, y = item.socket.y, row = pick.row, scale = TOKEN_SCALE * card.scale, locked = true }))
            filled = filled + 1
            added = true
          end
        end
        if added then table.insert(socketed, { card = card, tokens = onCard }) end
      end
    end
  end
  if #socketed > 0 then
    local gridLocked = pcall(game.lockGroup, GRID_GROUP, false, true)
    for _, item in ipairs(socketed) do groupSocketed(item.card, item.tokens) end
    if gridLocked then game.lockGroup(GRID_GROUP, true, true) end
  end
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
  local sockets = fillSockets(players)
  local dealt, note = dealSupports()
  local who = player and player.name or "Setup"
  game.announce(who .. " set up: " .. placed .. " markers on the tracks, " .. (COST_TOKEN and (tokens .. " Electricity Cost tokens, ") or "") ..
    sockets .. " sockets filled, " .. dealt .. " supporting actions dealt." .. note)
  if COMBINED then memory.phase = "playing" end
end

-- ---------------------------------------------------------------- the combined game's start
-- The Players popup: how many play (for now, 2). Adds the seats still missing and asks each seat for its faction.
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
  local before = memory.factions[player.id]
  if before then memory.taken[before] = nil end
  memory.factions[player.id] = chosen.key
  memory.taken[chosen.key] = player.id
  -- The popup shows who took which faction by name.
  memory.takenBy = memory.takenBy or {}
  if before then memory.takenBy[before] = nil end
  memory.takenBy[chosen.key] = player.name
  -- The seat moves to its faction's place at the table and takes its colour.
  game.setPlayer(player.id, { x = chosen.spot.x, y = chosen.spot.y, rotation = chosen.spot.rotation or 0, color = chosen.color })
  game.closePopup(popup.id, player)
  game.announce(player.name .. " plays the " .. chosen.name .. ".")
  local players = playersInPlay()
  if players and #players == (memory.playerCount or #players) then
    memory.phase = "setup"
    game.announce("Every player has a faction. Press Set up Scraps.")
  end
end
