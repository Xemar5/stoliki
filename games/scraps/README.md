# Scraps

A worker-placement engine builder with no base game: every faction is an expansion, and a game uses one faction per
player. Built as a Tablecraft project. The design documents are [scraps.md](scraps.md) (core) and
[boilerwrights.md](boilerwrights.md) (the first faction).

| File | What it is |
|---|---|
| `scraps.tablecraft.zip` | Portable project, written by the build with `--zip`. Import it from Tablecraft's Home (**Import projects**). |
| `scraps.tablecraft.json` | Internal source snapshot for the contact sheet; not a portable import file. |
| `build.ts` | Regenerates the project through the Tablecraft CLI, lays out the table and rebuilds the hosted room. |
| `src/content.ts` | Factions, resources, cards and rules text. |
| `src/components.ts`, `src/art.ts` | Card templates, boards, tokens and vector art. |
| `src/setup.lua` | The **Setup** script behind the Setup button. |
| `preview.html` | Contact sheet of every card (`npm run dev`, then open `/games/scraps/preview.html`; add `?c=supports`, `?pairs` or `?back`). |

Rebuild after editing the content or templates (from the repository root):

```powershell
npx tsx games/scraps/build.ts
```

The build rebuilds the table of a hosted room in place. Host the project in Tablecraft, copy the room's MCP address from
**AI access**, and put it in `games/scraps/.env` (git ignores it, since the address holds the room's key):

```
TABLECRAFT_ROOM=http://127.0.0.1:3000/v1/database/<database>/route/mcp?key=<key>
```

or set `TABLECRAFT_ROOM` for one run. The build sends the components that changed, then one batch, applied completely or
not at all, that resets the table: it clears it and lays it out again from scratch. Players keep their seats (moved to
the faction's seat first if they sit elsewhere), and hands keep their cards. Add `--zip` to also write `scraps.tablecraft.zip`. Add `--dry` to write the table batch to
`scraps-room-batch.json` in the temp folder instead of sending it.

The room is the only place that holds the rebuilt table until the host saves it: right after a build, save it in the
host's Tablecraft (**Save** in the Actions menu, to the draft or the open session). Closing or reloading the project
otherwise returns it to its last saved snapshot, and a room closes when its host's connection drops (for example when the
server module is republished, or the page hosting it navigates away) unless the host rejoins within a minute.

## Boilerwrights

Verdigris and copper. Converts resources into energy (Harnessing) or heat (Incineration).

| Component | Pieces on the table |
|---|---|
| Joined actions (left half of a sideways card, support slot on the right edge) | 18 |
| Actions (whole sideways card) | 15 |
| Supporting actions (right half), in three face-down decks by rarity | 18 |
| Table signs naming the action grid's sections | 5 |
| Setup button | 1 |
| Engine, Efficiency and Plasma boards | 1 each |
| Incinerators (shared) | 2 |
| Resource supplies (Steam Capsule, Oil Tank, Solar Battery, Compressed Energy, Nuclear Fuel), Flammable markers | endless bags |
| Reminder card, rulebook (6 pages) | 1 each |
| Workers, in a stack by the seat (a placeholder count) | 16 |
| Boilerwrights markers, by the seat | endless bag |
| Units, Buildings, Achievements, Operators | templates only (one placeholder row each), not on the table |

Actions come in three types, each with its icon in the card's footer and on its sign: Production (factory),
Processing (gear), a profession's regular actions, and Innovation (light bulb), its special ones. In the action grid,
Harnessing actions fill the left half and Incineration actions the right half, Innovation actions above Processing
ones, with signs in the spine between the halves. Production actions run in a row below both, one copy of each card
on either side of the spine, so every row has the same five cells on each side. The Engine and Efficiency boards lie
under the Harnessing half with the decks, reminder card and rulebook below them, the two Incinerators and the Plasma
board below them under the Incineration half, and the supplies in the spine. Boards, Incinerators, signs and the button are
locked. Every track space, the Incinerators' Heat track included, fits four tokens.

Every piece is in a Pieces panel group, and the groups keep a fixed table order, bottom first: boards, the action grid,
supporting actions, rules and setup, supplies, and the Boilerwrights player's workers and marker bag on top. Their order is
locked, so picking up a card doesn't raise it over the pieces on it; markers and pieces taken from the supplies come in
on top.

The action grid is a set of snap points, one per cell, in three grids: whole actions snap to the cell's centre, joined
actions to its left half and supporting actions to its right half. Each grid only takes its own kind of card, and
every other component is tagged so it ignores them.

**Set up Boilerwrights** (top of the spine) runs the `setup` function of the **Setup** script. It puts a Boilerwrights marker
on 0 of the Engine, Efficiency and Plasma tracks and of each Incinerator's Heat track (the table starts without them;
the build hands the script the marker and those places), and deals the supporting actions: every face-up joined action
(a card with a `slot`) whose slot is empty gets a supporting action of the same rarity from the decks, face up on the
right half of its cell, at random. Supports go to other factions' actions; only when no other faction's support of
that rarity is left does one go to its own faction, so a single-faction table still fills up. Markers and supports
already in place stay, so pressing it again only fills what is still empty.

Action headers are coloured by type and profession: Production is greyest, Processing is mid, Innovation is
the most saturated; Harnessing leans blue and Incineration leans green. On every card, costs (the Pay row) sit on a warm
translucent panel and effects (the Gain row and the effect text) on a cool one.

A faction is played by one player, so it brings one player's pieces: one seat, 16 workers (a placeholder until the core
rules set a number) and an endless bag of Boilerwrights markers, used on every track and space the faction marks. The
rebuild moves a player sitting in any other seat to the faction's seat while it's empty, then removes the seats the build
doesn't make.

## Editing cards in Tablecraft

Every card type is one component whose CSV rows are the cards, so cards can be added or changed in **Data bindings**
without touching the design. `copies` records how many of each card the faction has. `tone` is the header colour.
Leave `effect` empty when the icons already say what the card does. `reminder` is a rules reminder rather than an effect
("Compressed Energy is worth 3 Energy."): it's printed small, in italics, under the effect panel.

| Component | Columns |
|---|---|
| `Boilerwrights · Joined actions` / `· Actions` | `name, art, label, type, tone, workers, slot, open, incinerate, overtime, pay1…pay6, gain1…gain4, effect, reminder, choice, copies` |
| `Boilerwrights · Supporting actions` | `name, art, rarity, pay1…pay6, gain1…gain4, effect, reminder, copies` |
| `Boilerwrights · Units` | `name, art, type, cost1…cost6, extra, effect, uses, copies` |
| `Boilerwrights · Buildings` | `name, art, type, effect` |
| `Boilerwrights · Achievements` | `name, art, vp, cost1…cost6` |
| `Boilerwrights · Operators` | `name, art, start1…start5, effect` |
| `Boilerwrights · Efficiency board` / `· Plasma board` | `r0…` the reward shown under each track space (empty: none) |

`slot` (joined actions) and `rarity` (supports) are `common`, `uncommon` or `rare`, and pick the edge joints: 1 circle,
2 hexagons or 4 sawblades, each count at its own heights on the edge. The halves become whole shapes when an action and
a support of the same rarity sit together.
`open`, `incinerate` and `overtime` show their keyword when filled in.

Pay, gain and cost cells take one icon code each:

- a resource key: `steam`, `oil`, `solar`, `compressed`, `nuclear`
- `common`, `uncommon`, `rare`: any resource of that rarity
- `common:o`: socket (filled with a random resource during setup)
- `common:A` … `common:C`: lettered; `common:oA` … `common:oC`: lettered socket
- `common:boilerwrights`: any Boilerwrights resource of that rarity
- `energy:1`…`energy:12`, `heat:1`…`heat:12`, `efficiency:1`…`efficiency:6`, `plasma:1`…`plasma:3`: track amounts
- `or` (or `/`): drawn as a slash. The icon right before it is raised and every icon after it lowered: the two sides
  are alternatives. Put a single icon before the slash and the alternative group after it (`energy:4, or, heat:2, heat:2`).

An unknown code shows a question mark. The codes are the rows of **Icons · Costs and gains**; `art` picks an
illustration from **Art · Illustrations 1** (its variant list shows every key).
