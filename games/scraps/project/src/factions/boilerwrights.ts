// The Boilerwrights (games/scraps/boilerwrights.md): resources burnt into energy or heat.
import { costPage, count, fullOf, joinedOf, keywordPage, keywordReminder, list, type Action, type Faction, type Support } from '../content';

// FC: any of this faction's commons (an internal common).
const KEY = 'boilerwrights', FC = 'common:in';
/** The table's track lengths (Engine and Heat come from the design doc; the others are placeholders until their rewards are set). */
export const ENGINE_MAX = 12, HEAT_MAX = 12, EFFICIENCY_MAX = 15, PLASMA_MAX = 10;

const actions: Action[] = [
  // ---- Production
  { name: 'Steam Machine', art: 'steamMachine', module: 'production', copies: 2, workers: 1, slot: 'common', gain: ['steam', 'steam', 'steam'], effect: '' },
  { name: 'Oil Burner', art: 'oilBurner', module: 'production', copies: 2, workers: 1, slot: 'common', gain: ['oil', 'oil', 'oil'], effect: '' },
  { name: 'Solar Panel', art: 'solarPanel', module: 'production', copies: 2, workers: 1, slot: 'common', gain: ['solar', 'solar', 'solar'], effect: '' },
  // ---- Harnessing
  { name: 'Energy Compressor', art: 'compressor', module: 'harnessing', copies: 2, workers: 1, slot: 'common', pay: [FC, 'common', 'energy:2'], gain: ['compressed', 'compressed'],
    effect: '', reminder: 'Compressed Energy is worth 3 Energy.' },
  { name: 'Wires', art: 'wires', module: 'harnessing', copies: 4, workers: 1, keywords: ['overtime'], pay: ['common:o'], gain: ['energy:3'], effect: '' },
  { name: 'Accumulator', art: 'accumulator', module: 'harnessing', copies: 3, workers: 1, slot: 'uncommon', pay: ['common:x2', 'energy:2'], gain: ['efficiency:2'],
    effect: '', reminder: 'You still gain Efficiency for the Energy you spend.' },
  { name: 'Refueling', art: 'refuel', module: 'harnessing', copies: 1, workers: 1, keywords: ['open'], pay: ['common'], gain: ['energy:2'], choice: true,
    effect: 'Mark Steam Capsule, Oil Tank or Solar Battery: until the end of the round, whenever you pay it, gain 1 Energy.' },
  { name: 'Nuclear Power Plant', art: 'nuclearPlant', module: 'harnessing', special: true, copies: 1, workers: 1, slot: 'rare', pay: ['uncommon', 'common', 'common', 'energy:6'],
    gain: ['nuclear', 'nuclear'], effect: '' },
  { name: 'Atomic Infuser', art: 'atom', module: 'harnessing', special: true, copies: 1, workers: 1, pay: ['uncommon'],
    effect: 'Purchase a Unit. For each common resource in that Unit’s cost, you may pay 2 Energy instead of that resource.' },
  // ---- Incineration
  { name: 'Burn Scraps', art: 'burnScraps', module: 'incineration', copies: 2, workers: 1, slot: 'common', keywords: ['incinerate'], pay: [FC, 'common', 'heat:2'], gain: ['heat:6'], effect: '' },
  { name: 'Turbine Hall', art: 'turbine', module: 'incineration', copies: 4, workers: 1, keywords: ['open', 'incinerate'], pay: [FC, 'common:o', 'or', 'heat:3'], gain: ['compressed'], effect: '' },
  { name: 'Stoker’s Shift', art: 'shift', module: 'incineration', copies: 1, workers: 1, keywords: ['open', 'incinerate', 'overtime'], effect: '' },
  { name: 'Accelerant', art: 'accelerant', module: 'incineration', copies: 3, workers: 1, slot: 'uncommon', keywords: ['incinerate'], pay: ['heat:2', 'heat:2'],
    effect: 'Mark a resource type as Flammable: until the end of the round, you may incinerate any number of it as a free action on your turn.' },
  { name: 'Blast Furnace', art: 'blastFurnace', module: 'incineration', special: true, copies: 1, workers: 1, keywords: ['incinerate'], pay: ['heat:3', 'heat:3'],
    effect: 'Purchase a Unit for up to 3 common resources less.' },
  { name: 'Breeder Reactor', art: 'reactor', module: 'incineration', special: true, copies: 1, workers: 1, slot: 'rare', keywords: ['incinerate'],
    pay: ['uncommon', 'common', 'common', 'heat:2', 'heat:2'], gain: ['nuclear', 'nuclear'], effect: '' },
  { name: 'Plasma Torch', art: 'plasmaTorch', module: 'incineration', special: true, copies: 2, workers: 1, keywords: ['incinerate'], pay: ['heat:8'], gain: ['plasma:1'], effect: '' },
];

const supports: Support[] = [
  { name: 'Boiler Tap', art: 'valve', rarity: 'common', copies: 2, gain: ['steam', 'steam'], effect: '' },
  { name: 'Fuel Pump', art: 'pumpjack', rarity: 'common', copies: 2, gain: ['oil', 'oil'], effect: '' },
  { name: 'Sun Catcher', art: 'sun', rarity: 'common', copies: 2, gain: ['solar', 'solar'], effect: '' },
  { name: 'Thermocouple', art: 'thermocouple', rarity: 'common', copies: 4, gain: ['energy:2', 'or', 'heat:2'], effect: '' },
  { name: 'Supply Train', art: 'freight', rarity: 'uncommon', copies: 2, gain: ['steam', 'oil', 'solar', FC], effect: '' },
  { name: 'Capacitor Bank', art: 'capacitor', rarity: 'uncommon', copies: 2, gain: ['compressed'], effect: '' },
  { name: 'Cogenerator', art: 'cogenerator', rarity: 'uncommon', copies: 2, gain: ['energy:4', 'or', 'heat:2', 'heat:2'], effect: '' },
  { name: 'Chief Engineer', art: 'engineer', rarity: 'rare', copies: 1, gain: ['efficiency:2'], effect: '' },
  { name: 'Plasma Coil', art: 'teslaCoil', rarity: 'rare', copies: 1, gain: ['plasma:1'], effect: '' },
];

const faction: Faction = {
  key: KEY, name: 'Boilerwrights', tagline: 'Every scrap burns. Every spark is spent.',
  // Verdigris and copper: the colours of an old boiler's pipework.
  primary: '#174B4F', secondary: '#E39A5F', colourNames: 'verdigris and copper',
  theme: 'Converts resources into energy or heat.',
  emblem: 'emblem',
  resources: [
    { key: 'steam', name: 'Steam Capsule', plural: 'Steam Capsules', rarity: 'common', color: '#5E8FB8' },
    { key: 'oil', name: 'Oil Tank', plural: 'Oil Tanks', rarity: 'common', color: '#8A5A2B' },
    { key: 'solar', name: 'Solar Battery', plural: 'Solar Batteries', rarity: 'common', color: '#D9A21B' },
    { key: 'compressed', name: 'Compressed Energy', plural: 'Compressed Energy', rarity: 'uncommon', color: '#2A9DB5' },
    { key: 'nuclear', name: 'Nuclear Fuel', plural: 'Nuclear Fuel', rarity: 'rare', color: '#4E9E2F' },
  ],
  /** Track amounts are not tokens: players move their marker on a track. */
  tracks: [
    { key: 'energy', name: 'Energy', where: 'Engine board', color: '#E8A800', max: 12 },
    { key: 'heat', name: 'Heat', where: 'each Incinerator', color: '#D9482B', max: 12 },
    { key: 'efficiency', name: 'Efficiency', where: 'Efficiency board', color: '#3477B8', max: 6 },
    { key: 'plasma', name: 'Plasma', where: 'Plasma board', color: '#A63CC9', max: 3 },
  ],
  professions: [{ key: 'harnessing', label: 'Harnessing', art: 'bolt' }, { key: 'incineration', label: 'Incineration', art: 'flame' }],
  actions, supports,
  boards: [
    { part: 'engine', side: 'left', title: 'ENGINE', subtitle: `Energy · 0–${ENGINE_MAX}`, glyph: 'bolt', tracks: [{ track: 'energy', label: '', max: ENGINE_MAX }],
      note: 'Compressed Energy is worth 3 Energy. Spending Energy also gains Efficiency (rate TBA).' },
    { part: 'efficiency', side: 'left', title: 'EFFICIENCY', subtitle: `Unlocks & VP · TBA (fill r0…r${EFFICIENCY_MAX} in Data bindings)`, glyph: 'gear', rewards: true,
      tracks: [{ track: 'efficiency', label: '', max: EFFICIENCY_MAX }] },
    { part: 'plasma', side: 'right', title: 'PLASMA', subtitle: `Rewards & VP · TBA (fill r0…r${PLASMA_MAX} in Data bindings)`, glyph: 'plasma', rewards: true,
      tracks: [{ track: 'plasma', label: '', max: PLASMA_MAX }] },
  ],
  incinerators: 2,
  pieces: [{ part: 'flammable', name: 'Flammable marker', plural: 'Flammable', art: 'flammable',
    text: 'Accelerant marks a resource type as Flammable until the end of the round.' }],
  workers: 16,
  rulebook: [],
  reminder: { tracks: '', keywords: '' },
};

faction.rulebook = [
  {
    title: 'The Boilerwrights',
    body: `${faction.theme}\n\nThe Boilerwrights feed scraps of every faction into two engines. HARNESSING turns resources into Energy on the Engine board, and Energy into Efficiency and Nuclear Fuel. INCINERATION burns resources in your Incinerator for Heat, and turns Heat into Compressed Energy, cheaper Units and Plasma.\n\nLike every faction, the Boilerwrights belong to no one: every player may use their actions.\n\nIN THIS FACTION\n${list([
      `${count(actions)} actions (${count(joinedOf(faction))} joined, ${count(fullOf(faction))} full)`,
      `${count(supports)} supporting actions`,
      'Engine, Efficiency and Plasma boards',
      '2 Incinerators and the Flammable markers',
      '16 workers and the Boilerwrights markers (an endless supply), for the player who plays the Boilerwrights',
      '5 resources, reminder card, this rulebook',
    ])}`,
  },
  {
    title: 'Resources and tracks',
    body: `RESOURCES\n${list(faction.resources.map(r => `${r.name}: ${r.rarity}${r.key === 'compressed' ? ', worth 3 Energy' : ''}`))}\n\nTRACKS\nEnergy, Heat, Efficiency and Plasma are not tokens. Every player marks them with their faction’s markers, starting at 0:\n${list(faction.tracks.map(t => `${t.name}: ${t.where}`))}\n\nCosts and gains such as 2 Energy or 3 Heat move your marker down or up that track.`,
  },
  {
    title: 'Setup',
    body: list([
      `Add the ${count(actions)} actions to the action grid: Harnessing actions on the left and Incineration actions on the right, Innovation actions above Processing ones, and Production actions in a row below both, one copy of each on either side.`,
      'Fill every action’s socket (Wires, Turbine Hall) with a random resource token of its rarity, from the factions its icon allows, one the card doesn’t already show. It stays there for the whole game. Units and buildings fill theirs when bought or built.',
      `Shuffle the supporting actions by rarity and assign them to joined actions of other factions with a slot of the same rarity (1 joint on the edge: common, 2: uncommon, 4: rare). Fill this faction’s ${count(joinedOf(faction))} slots with other factions’ supporting actions. Played alone (to look the faction over), its own supporting actions fill its slots.`,
      'Place the Engine, Efficiency and Plasma boards and the two Incinerators.',
      'Every player puts a marker of their faction on 0 of the Engine, Efficiency and Plasma tracks and of each Incinerator’s Heat track. The Boilerwrights player takes the 16 workers.',
      'Put the resource tokens and Flammable markers in the supply.',
      'The Set up button does all of this but placing the cards and boards.',
    ]),
  },
  {
    title: 'Harnessing',
    body: `Energy lives on the Engine board (0–12). Wires, Refueling and supporting actions raise it; Energy Compressor, Accumulator, Nuclear Power Plant and Atomic Infuser spend it.\n\nSpending Energy also gains Efficiency (rate TBA), which climbs the Efficiency board towards its unlocks and VP (TBA).\n\nCompressed Energy is an uncommon resource worth 3 Energy.\n\nRefueling: mark one of the three resources on the card with a marker. Until the end of the round, whenever you pay that resource, gain 1 Energy.\n\nAtomic Infuser: purchase a Unit, paying 2 Energy instead of any of the common resources in its cost.`,
  },
  {
    title: 'Incineration',
    body: `INCINERATE: fuel an Incinerator with a single resource. You may do it before paying the action’s cost. Burnt resources go on the Incinerator row of their rarity (common, uncommon, rare). How the rows must be spread evenly is TBA.\n\nBoth Incinerators are shared. Each player has a Heat token on each Incinerator’s Heat track (0–12).\n\nFLAMMABLE (Accelerant): put a Flammable marker on a resource type. Until the end of the round, you may incinerate any number of it as a free action during your turn.\n\nPlasma Torch and Plasma Coil move you up the Plasma board, towards its rewards and VP (TBA).`,
  },
  keywordPage(faction),
  costPage(),
];
faction.reminder = {
  keywords: keywordReminder(faction),
  tracks: 'ENERGY  Engine board · Compressed Energy = 3 Energy\nHEAT  each Incinerator · burn 1 resource per Incinerate\nEFFICIENCY  Efficiency board · also gained by spending Energy\nPLASMA  Plasma board',
};

export const BOILERWRIGHTS = faction;
