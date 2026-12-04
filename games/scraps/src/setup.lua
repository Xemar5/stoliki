-- Scraps setup: the faction's Setup button puts its markers on the tracks and deals the supporting actions.
--
-- MARKER (the faction's marker component) and MARKER_STARTS (each board component with the offset of a marker's start
-- from its centre) come from build.ts, ahead of this file. Every board of that component gets a marker there, taken
-- from nowhere but the script: a start that already has a marker on it is left alone, so pressing again adds none.
--
-- A joined action is a card with a "slot" column (common, uncommon or rare): the right half of its cell waits for a
-- supporting action, a card with a "rarity" column, of the same rarity. The button also takes supporting actions
-- from the decks and puts one, face up, next to every face-up joined action whose slot is still empty, matching each slot
-- with a random support of its rarity. Supports go to other factions' actions; only when no other faction's support of
-- that rarity is left does one go to its own faction (so a table with a single faction still fills up).
--
-- Supports already next to an action stay where they are, so pressing again only fills slots that are still empty.

local RARITIES = { "common", "uncommon", "rare" }
local HALF_CARD = 175  -- a joined action is the left half of a 350-wide cell; its support takes the right half
local NEAR = 40        -- a support this close to a slot's place already fills it
local ON_START = 12    -- a marker this close to a track's start already marks it

-- Puts a marker on every start that has none; returns how many it placed.
local function placeMarkers()
  local markers = {}
  for _, piece in ipairs(game.pieces({ holder = false })) do
    if piece.componentId == MARKER then table.insert(markers, piece) end
  end
  local placed = 0
  for _, board in ipairs(game.pieces({ holder = false })) do
    for _, start in ipairs(MARKER_STARTS) do
      if board.componentId == start.board then
        local x, y = board.x + start.dx * board.scale, board.y + start.dy * board.scale
        local taken = false
        for _, m in ipairs(markers) do
          if math.abs(m.x - x) < ON_START and math.abs(m.y - y) < ON_START then taken = true break end
        end
        if not taken then
          game.spawn(MARKER, { x = x, y = y })
          placed = placed + 1
        end
      end
    end
  end
  return placed
end

-- "Boilerwrights · Joined actions" -> "Boilerwrights".
local function factionOf(piece)
  return piece.component:match("^(.-) · ") or piece.component
end

local function shuffle(list)
  for i = #list, 2, -1 do
    local j = math.random(i)
    list[i], list[j] = list[j], list[i]
  end
  return list
end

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

local function filled(action, loose)
  local x, y = placeOf(action)
  for _, support in ipairs(loose) do
    if math.abs(support.x - x) < NEAR and math.abs(support.y - y) < NEAR then return true end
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
  local dealt, empty = 0, {}
  for _, rarity in ipairs(RARITIES) do
    local pool, missing = shuffle(decks[rarity]), 0
    for _, action in ipairs(shuffle(slots[rarity])) do
      if not filled(action, loose) then
        local pick
        for i, support in ipairs(pool) do
          if factionOf(support) ~= factionOf(action) then pick = i break end
        end
        pick = pick or (#pool > 0 and 1 or nil)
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
  local note = #empty > 0 and (" No supports left for " .. table.concat(empty, ", ") .. " slots.") or ""
  return dealt, note
end

-- The Setup button.
function setup(button, player)
  local placed = placeMarkers()
  local dealt, note = dealSupports()
  local who = player and player.name or "Setup"
  game.announce(who .. " set up: " .. placed .. " markers on the tracks, " .. dealt .. " supporting actions dealt." .. note)
end
