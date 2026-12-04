-- Scraps setup: fills the sockets on the action cards.
--
-- A socket is a cost or gain written as a rarity with "o" (common:o, uncommon:o, rare:o), or lettered (common:oA).
-- At the start of the game each socket takes a random resource of its rarity, from any faction, and that resource stays
-- next to the action for the whole game. On one card, sockets with the same letter take the same resource and sockets
-- with different letters different ones, never one the card already names.
--
-- Resources are the variants of every token component with "key" and "rarity" columns, so other factions' resources
-- join the draw. Pressing the button again takes back the resources it placed and deals new ones.

local FIELDS = { "pay1", "pay2", "pay3", "pay4", "pay5", "pay6", "gain1", "gain2", "gain3", "gain4" }
local CARD_HALF_HEIGHT = 125  -- action cards (and their halves) are 250 tall
local TOKEN_SCALE = 0.75      -- resource tokens are 64 wide; 48 on the card
local TOKEN_STEP = 52

-- Every resource on the table's components, by rarity: { component, row, key, name }.
local function resourcePool()
  local pool = { common = {}, uncommon = {}, rare = {} }
  for _, component in ipairs(game.components()) do
    if component.kind == "token" then
      for row, data in ipairs(component.data) do
        if data.key and data.rarity and pool[data.rarity] then
          table.insert(pool[data.rarity], { component = component.id, row = row, key = data.key, name = data.name or data.key })
        end
      end
    end
  end
  return pool
end

-- The resources one card's sockets take, in field order.
local function resourcesFor(card, pool, known)
  local named, used, byLetter, chosen = {}, {}, {}, {}
  for _, field in ipairs(FIELDS) do
    local code = card.data[field]
    if code and known[code] then named[code] = true end
  end
  for _, field in ipairs(FIELDS) do
    local rarity, letter = tostring(card.data[field] or ""):match("^(%a+):o(%u?)$")
    local options = rarity and pool[rarity]
    if options and #options > 0 then
      local choice = letter ~= "" and byLetter[letter]
      if not choice then
        local allowed = options
        if letter ~= "" then
          allowed = {}
          for _, resource in ipairs(options) do
            if not named[resource.key] and not used[resource.key] then table.insert(allowed, resource) end
          end
          if #allowed == 0 then allowed = options end
        end
        choice = allowed[math.random(#allowed)]
        if letter ~= "" then byLetter[letter] = choice; used[choice.key] = true end
      end
      table.insert(chosen, choice)
    end
  end
  return chosen
end

-- Takes back the resources an earlier press placed.
local function clearSockets()
  local ids = {}
  for _, id in ipairs(memory.sockets or {}) do
    if game.piece(id) then table.insert(ids, id) end
  end
  if #ids > 0 then
    game.unlock(ids)
    game.delete(ids)
  end
  memory.sockets = {}
end

-- The Fill sockets button.
function fillSockets(button, player)
  clearSockets()
  local pool, known = resourcePool(), {}
  for _, list in pairs(pool) do
    for _, resource in ipairs(list) do known[resource.key] = true end
  end
  local placed, cards = {}, 0
  for _, card in ipairs(game.pieces({ holder = false })) do
    if card.kind == "card" and card.faceUp and card.data then
      local chosen = resourcesFor(card, pool, known)
      if #chosen > 0 then
        cards = cards + 1
        -- In a row along the card's bottom edge, centred under it.
        for i, resource in ipairs(chosen) do
          local x = card.x + (i - (#chosen + 1) / 2) * TOKEN_STEP
          local y = card.y + CARD_HALF_HEIGHT - 30
          table.insert(placed, game.spawn(resource.component, { x = x, y = y, row = resource.row, scale = TOKEN_SCALE, locked = true }))
        end
      end
    end
  end
  memory.sockets = placed
  local who = player and player.name or "Setup"
  game.announce(who .. " filled " .. #placed .. " sockets on " .. cards .. " actions.")
end
