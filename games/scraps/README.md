# Scraps

A worker-placement engine builder with no base game: every faction is an expansion, and a game uses one faction per
player. Built as Stoliki projects. The design documents are [scraps.md](scraps.md) (core),
[boilerwrights.md](boilerwrights.md) and [technocracy.md](technocracy.md) (the factions).

The build makes three projects:

| Project | What it is |
|---|---|
| **Scraps · Boilerwrights** | The Boilerwrights alone, to look the faction over. Its **Set up Boilerwrights** button pairs its own cards. |
| **Scraps · Technocracy** | The Technocracy alone, the same way. |
| **Scraps** | The game: every faction's table side by side, one **Set up Scraps** button. Its components are links to the faction projects' components (by project name), so a faction's changes reach the game through **Refresh linked components**. |

A faction project holds only what that faction uses: its own icons, resource art and illustrations (`<Faction> · Icons`,
`<Faction> · Art · Illustrations 1`), and only the keyword columns its cards use.

| File | What it is |
|---|---|
| `*.md` | The design documents, and this file. |
| `scraps.tablecraft.zip`, `scraps-<faction>.tablecraft.zip` | Portable projects, written by the build with `--zip`. Import them from Stoliki's Home (**Import projects**), the faction projects first, so the game's links find them. |
| `project/` | Everything that makes them: |
| `project/build.ts` | Regenerates the projects through the Stoliki CLI, lays out the tables and rebuilds the hosted rooms. |
| `project/src/content.ts` | What every faction shares: rarities, keywords, the faction, card and board types, the game's name. |
| `project/src/factions/*.ts` | Each faction's resources, tracks, cards, boards, pieces and rules text. |
| `project/src/components.ts`, `project/src/art.ts` | Card templates, boards, tokens, popups and vector art. |
| `project/src/setup.lua` | The **Setup** script behind the Set up buttons and the game's start popups. |
| `project/scraps.tablecraft.json` | Internal source snapshot of the game for the contact sheet; not a portable import file. |
| `project/preview.html` | Contact sheet of every card (`npm run dev`, then open `/games/scraps/project/preview.html`; add `?c=supports`, `?pairs`, `?pairs=technocracy` or `?back`). |

Rebuild after editing the content or templates (from the repository root):

```powershell
npx tsx games/scraps/project/build.ts
```

Name projects to build only those (`boilerwrights`, `technocracy`, `scraps`). The build rebuilds the table of each
project's hosted room in place. Host the project in Stoliki, copy the room's MCP address from **AI access**, and put it
in `games/scraps/project/.env` (git ignores it, since the address holds the room's key):

```
TABLECRAFT_ROOM_BOILERWRIGHTS=http://127.0.0.1:3000/v1/database/<database>/route/mcp?key=<key>
TABLECRAFT_ROOM_TECHNOCRACY=…
TABLECRAFT_ROOM_SCRAPS=…
```

(`TABLECRAFT_ROOM` is the Boilerwrights' room too.) The build sends the components that changed, then one batch,
applied completely or not at all, that resets the table: it closes its popups, clears it, resets the script memory and
lays it out again from scratch. Players keep their seats (moved to one of the build's seats first if they sit
elsewhere), and hands keep their cards. Add `--zip` to also write the ZIPs. Add `--dry` to write each table batch to
`scraps-room-batch-<project>.json` in the temp folder instead of sending it.

The room is the only place that holds the rebuilt table until the host saves it: right after a build, save it in the
host's Stoliki (**Save** in the Actions menu, to the draft or the open session). Closing or reloading the project
otherwise returns it to its last saved snapshot, and a room closes when its host's connection drops (for example when the
server module is republished, or the page hosting it navigates away) unless the host rejoins within a minute.

## A faction's table

Each faction's table has the same layout, in its own colours:

| Component | On the table |
|---|---|
| Joined actions (left half of a sideways card, support slot on the right edge) | one per copy |
| Actions (whole sideways card) | one per copy |
| Supporting actions (right half), in face-down decks by rarity | one per copy |
| Table signs naming the action grid's sections | 5 |
| Boards with the faction's tracks | 1 each, locked |
| Resource supplies and the faction's other token supplies | endless bags |
| Reminder card, rulebook | 1 each |
| Workers, in a stack by the seat (a placeholder count) | 16 |
| The faction's markers, by the seat | endless bag |
| Units, Buildings, Achievements, Operators | templates only (one placeholder row each), not on the table |

Actions come in three types, each with its icon in the card's footer and on its sign: Production (factory),
Processing (gear), a profession's regular actions, and Innovation (light bulb), its special ones. In the action grid the
faction's first profession fills the left half and its second the right half, Innovation actions above Processing ones,
with signs in the spine between the halves. Every tier has six cells on each side: each half of the Processing tier is
a grid of 6 by 3 cells, with room to spare, and Innovation is one row. Production actions run in a row below both,
split between the sides. The boards lie under their half, with the decks, reminder card and
rulebook below the left ones, and the supplies in the spine.

- **Boilerwrights** (verdigris and copper; Harnessing and Incineration): the Engine and Efficiency boards on the left, two
  Incinerators and the Plasma board on the right, Flammable markers.
- **Technocracy** (navy and cyan; Electricity and Mechanics): the Electricity board (Usage, Electricity Cost and Upkeep)
  and the Grid board on the left, the Metalurgy board on the right; Power Supply and Electricity Cost token supplies,
  the Resupplier and the Overclock Module upgrade deck (one upgrade, 20 copies, for now).

Every piece is in an empty piece (a part of the table), and the parts keep a fixed table order, bottom first: boards, the action grid,
supporting actions, rules and setup, supplies, and the player's workers and marker bag on top. Their order is locked, so
picking up a card doesn't raise it over the pieces on it; markers and pieces taken from the supplies come in on top. In
the game each of these groups holds one group per faction.

The action grid is a set of snap points, one per cell, in three grids: whole actions snap to the cell's centre, joined
actions to its left half and supporting actions to its right half. Each grid only takes its own kind of card, and
every other component is tagged so it ignores them.

## Starting a game

The game's table opens empty, with no seats and no factions, and a **Players** popup: how many play (only 2, for now).
Everyone sees it, and the host answers it without needing a seat. Choosing adds that many empty seats, and whoever takes
one gets a **Faction** popup. Each player takes a faction no one else has (a taken faction shows who took it; a pick is
final). Picking a faction lays out its table, to the right of the tables already there, as its own project shows it,
with its pieces in one empty piece (`<Faction> table`) whose place in the order is locked, and the seat moves to
it and takes the faction's colour. More factions only add more choices: only the factions in play reach the table.
Once everyone has one, the **Set up Scraps** button appears above the tables, and sets them up.

## Set up

A Set up button runs the `setup` function of the **Setup** script, for every faction in play:

- **Markers**: each player puts one of their markers on 0 of every track (the boards' and the Incinerators'), each
  player in their own corner of the space. The places are the boards' **Start** pivot layers, which the script reads
  with `game.pivots`. With the Technocracy, each player also puts an Electricity Cost token on that track's space for
  their number (the board's **Cost token N** pivots).
- **Sockets**: every socket icon (`common:o`, `uncommon:in:o`, …) on a face-up card in play (actions and
  achievements; units and buildings fill theirs when bought or built) gets a resource token of that rarity, locked
  over the socket (the icons' **Socket** pivot). It's a resource of a faction in play (`:in` the card's own faction;
  `:ex` the others) that the card doesn't print and hasn't already got. When the choice runs out of unique resources,
  they repeat as evenly as possible. The tokens go into the card, combined with it: one piece, moved and picked
  as one.
- **Supports** (dealt first, so their sockets are filled too): every joined action whose slot is empty gets a
  supporting action of the same rarity, face up on the right half of its cell, at random, always from another faction.
  A faction set up alone pairs its own cards. The support goes into the joined action, combined with it.

What is already in place stays, so pressing it again only fills what is still empty.

## Editing cards in Stoliki

Every card type is one component whose CSV rows are the cards, so cards can be added or changed in **Data bindings**
without touching the design. `copies` records how many of each card the faction has. `tone` is the header colour.
Leave `effect` empty when the icons already say what the card does. `reminder` is a rules reminder rather than an effect
("Compressed Energy is worth 3 Energy."): it's printed small, in italics, under the effect panel.

| Component | Columns |
|---|---|
| `<Faction> · Joined actions` / `· Actions` | `name, art, label, type, tone, workers, slot`, the faction's keywords (of `open, shared, repeatable, incinerate, resupply, overtime`), `pay1…pay8, gain1…gain6, effect, reminder`, `choice` (Boilerwrights), `copies` |
| `<Faction> · Supporting actions` | `name, art, rarity`, the faction's keywords, `pay1…pay8, gain1…gain6, effect, reminder, copies` |
| `<Faction> · Units` | `name, art, type, cost1…cost6, extra, effect, uses, copies` |
| `<Faction> · Buildings` | `name, art, type, effect` |
| `<Faction> · Achievements` | `name, art, vp, cost1…cost6` |
| `<Faction> · Operators` | `name, art, start1…start5, effect` |
| A board with rewards | `r0…` the reward under each track space (empty: none); `<track>0…` when the board has several tracks |

`slot` (joined actions) and `rarity` (supports) are `common`, `uncommon` or `rare`, and pick the edge joints: 1 circle,
2 hexagons or 4 sawblades, each count at its own heights on the edge. The halves become whole shapes when an action and
a support of the same rarity sit together. The keyword columns (`open` … `overtime`) show their keyword when filled in.

Pay, gain and cost cells take one icon code each:

- a resource key: `steam`, `oil`, `solar`, `compressed`, `nuclear`, `circuit`, `metal`, `current`, `rareresource`
- `common`, `uncommon`, `rare` (`[common]`): a resource of that rarity from any faction (an empty outline)
- `common:in` (`[internal common]`): from this faction, the card's own (its emblem, in an outline of its colour)
- `common:ex` (`[external common]`): from any other faction (the emblem crossed out)
- add `:o` (`<common>`, `<internal common>`, `<external common>`): random, a socket filled with a random resource token
  of that rarity and scope when the card comes into play (actions at setup, units and buildings when bought or built)
- add `:x2` … (`2x [common]`): that many of one resource, a ×2 badge. Separate icons are different resources:
  `common, common` is two commons of different types, `common:x2` two of the same. Every rarity cost has ×2 and ×3;
  higher counts are added where a faction's cards use them (`common:in:x6`)
- `<track>:<n>`: a track amount, such as `energy:4` or `heat:2`
- `or` (or `/`): drawn as a slash. The icon right before it is raised and every icon after it lowered: the two sides
  are alternatives. Put a single icon before the slash and the alternative group after it (`energy:4, or, heat:2, heat:2`).

An unknown code shows a question mark. The codes are the rows of the faction's **Icons · Costs and gains**; `art` picks
an illustration from its **Art · Illustrations 1** (its variant list shows every key). The build puts in a faction's
illustrations only those its cards and pieces use.
