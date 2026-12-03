// Game content for Scraps: the Conductors faction (from games/scraps/conductors.md), its cards and rules text.
//
// Icon codes (pay/gain columns), one per cell:
//   "steam", "oil", "solar", "compressed", "nuclear"   that exact resource
//   "common", "uncommon", "rare"                        any resource of that rarity
//   "common:o"                                          socket: filled with a random common at setup, stays for the game
//   "common:A" … "common:C"                             lettered (same letter = same resource, different = different)
//   "common:oA" … "common:oC"                           lettered socket
//   "common:conductors"                                 any Conductors resource of that rarity ([faction common])
//   "energy:2", "heat:3", "engineering:2", "plasma:1"   track amounts
//   "or"                                                the costs or gains on either side are alternatives

export type Rarity = 'common' | 'uncommon' | 'rare';
export const RARITIES: Rarity[] = ['common', 'uncommon', 'rare'];
export type Module = 'production' | 'engineering' | 'incineration';

export type Resource = { key: string; name: string; plural: string; rarity: Rarity; color: string };
export type Action = {
  name: string; art: string; module: Module; copies: number; workers: number;
  /** Special actions (upper rows of the action grid). */
  special?: boolean;
  /** Joined action: the rarity of the supporting action it takes (a slot on its right edge). */
  slot?: Rarity;
  open?: boolean; incinerate?: boolean; overtime?: boolean;
  pay?: string[]; gain?: string[]; effect: string;
  /** Refueling: three resource spaces players mark with a player token. */
  choice?: boolean;
};
export type Support = { name: string; art: string; rarity: Rarity; copies: number; pay?: string[]; gain?: string[]; effect: string };
export type Page = { title: string; body: string };

export const GAME = { name: 'Scraps', primary: '#2B2F36', secondary: '#D9DEE5' };

export const FACTION = {
  key: 'conductors', name: 'Conductors', tagline: 'Every scrap burns. Every spark is spent.',
  // Verdigris and copper: the colours of an old conductor.
  primary: '#174B4F', secondary: '#E39A5F', colourNames: 'verdigris and copper',
  theme: 'Converts resources into energy or heat.',
};

export const RESOURCES: Resource[] = [
  { key: 'steam', name: 'Steam Capsule', plural: 'Steam Capsules', rarity: 'common', color: '#5E8FB8' },
  { key: 'oil', name: 'Oil Tank', plural: 'Oil Tanks', rarity: 'common', color: '#8A5A2B' },
  { key: 'solar', name: 'Solar Battery', plural: 'Solar Batteries', rarity: 'common', color: '#D9A21B' },
  { key: 'compressed', name: 'Compressed Energy', plural: 'Compressed Energy', rarity: 'uncommon', color: '#2A9DB5' },
  { key: 'nuclear', name: 'Nuclear Fuel', plural: 'Nuclear Fuel', rarity: 'rare', color: '#4E9E2F' },
];

/** Track amounts are not tokens: players move their player token on a track. */
export const TRACKS = [
  { key: 'energy', name: 'Energy', where: 'Engine board', color: '#E8A800', max: 12 },
  { key: 'heat', name: 'Heat', where: 'your Incinerator', color: '#D9482B', max: 12 },
  { key: 'engineering', name: 'Engineering', where: 'Engineering board', color: '#3477B8', max: 6 },
  { key: 'plasma', name: 'Plasma', where: 'Plasma board', color: '#A63CC9', max: 3 },
] as const;

export const MODULES: Record<Module, { label: string; art: string }> = {
  production: { label: 'Production', art: 'factory' },
  engineering: { label: 'Engineering', art: 'bolt' },
  incineration: { label: 'Incineration', art: 'flame' },
};

const FC = 'common:conductors';
export const ACTIONS: Action[] = [
  // ---- Production
  { name: 'Steam Machine', art: 'steamMachine', module: 'production', copies: 2, workers: 1, slot: 'common', gain: ['steam', 'steam', 'steam'], effect: 'Gain 3 Steam Capsules.' },
  { name: 'Oil Burner', art: 'oilBurner', module: 'production', copies: 2, workers: 1, slot: 'common', gain: ['oil', 'oil', 'oil'], effect: 'Gain 3 Oil Tanks.' },
  { name: 'Solar Panel', art: 'solarPanel', module: 'production', copies: 2, workers: 1, slot: 'common', gain: ['solar', 'solar', 'solar'], effect: 'Gain 3 Solar Batteries.' },
  // ---- Engineering
  { name: 'Energy Compressor', art: 'compressor', module: 'engineering', copies: 2, workers: 1, slot: 'common', pay: [FC, 'common', 'energy:2'], gain: ['compressed', 'compressed'],
    effect: 'Gain 2 Compressed Energy (worth 3 Energy each).' },
  { name: 'Wires', art: 'wires', module: 'engineering', copies: 4, workers: 1, overtime: true, pay: ['common:o'], gain: ['energy:3'], effect: 'Gain 3 Energy.' },
  { name: 'Accumulator', art: 'accumulator', module: 'engineering', copies: 2, workers: 1, slot: 'uncommon', pay: ['common', 'common', 'energy:2'], gain: ['engineering:2'],
    effect: 'Gain 2 Engineering (on top of the Engineering you gain for spending Energy).' },
  { name: 'Refueling', art: 'refuel', module: 'engineering', copies: 1, workers: 1, open: true, pay: ['common'], gain: ['energy:2'], choice: true,
    effect: 'Gain 2 Energy. Mark Steam Capsule, Oil Tank or Solar Battery: until the end of the round, whenever you pay it, gain 1 Energy.' },
  { name: 'Nuclear Power Plant', art: 'nuclearPlant', module: 'engineering', special: true, copies: 1, workers: 1, slot: 'rare', pay: ['uncommon', 'common', 'common', 'energy:6'],
    gain: ['nuclear', 'nuclear'], effect: 'Gain 2 Nuclear Fuel.' },
  { name: 'Atomic Infuser', art: 'atom', module: 'engineering', special: true, copies: 1, workers: 1, pay: ['uncommon'],
    effect: 'Purchase a Unit. For each common resource in that Unit’s cost, you may pay 2 Energy instead of that resource.' },
  // ---- Incineration
  { name: 'Burn Scraps', art: 'burnScraps', module: 'incineration', copies: 2, workers: 1, slot: 'common', incinerate: true, pay: [FC, 'common', 'heat:2'], gain: ['heat:6'],
    effect: 'Gain 6 Heat.' },
  { name: 'Turbine Hall', art: 'turbine', module: 'incineration', copies: 4, workers: 1, open: true, incinerate: true, pay: [FC, 'common:o', 'or', 'heat:3'], gain: ['compressed'],
    effect: 'Pay a Conductors common, plus the socketed resource or 3 Heat. Gain 1 Compressed Energy.' },
  { name: 'Stoker’s Shift', art: 'shift', module: 'incineration', copies: 1, workers: 1, open: true, incinerate: true, overtime: true,
    effect: 'Fuel an Incinerator, then work overtime.' },
  { name: 'Accelerant', art: 'accelerant', module: 'incineration', copies: 3, workers: 1, slot: 'uncommon', incinerate: true, pay: ['heat:1', 'heat:1', 'heat:1', 'heat:1'],
    effect: 'Mark a resource type as Flammable: until the end of the round, you may incinerate any number of it as a free action on your turn.' },
  { name: 'Blast Furnace', art: 'blastFurnace', module: 'incineration', special: true, copies: 2, workers: 1, incinerate: true, pay: ['heat:3', 'heat:3', 'heat:3'],
    effect: 'Purchase a Unit for up to 3 common resources less.' },
  { name: 'Breeder Reactor', art: 'reactor', module: 'incineration', special: true, copies: 1, workers: 1, slot: 'rare', incinerate: true,
    pay: ['uncommon', 'common', 'common', 'heat:2', 'heat:2', 'heat:2'], gain: ['nuclear', 'nuclear'], effect: 'Gain 2 Nuclear Fuel.' },
  { name: 'Plasma Torch', art: 'plasmaTorch', module: 'incineration', special: true, copies: 2, workers: 1, incinerate: true, pay: ['heat:8'], gain: ['plasma:1'],
    effect: 'Move up the Plasma track.' },
];
export const JOINED = ACTIONS.filter(a => a.slot);
export const FULL = ACTIONS.filter(a => !a.slot);

export const SUPPORTS: Support[] = [
  { name: 'Boiler Tap', art: 'valve', rarity: 'common', copies: 2, gain: ['steam', 'steam'], effect: 'Gain 2 Steam Capsules.' },
  { name: 'Fuel Pump', art: 'pumpjack', rarity: 'common', copies: 2, gain: ['oil', 'oil'], effect: 'Gain 2 Oil Tanks.' },
  { name: 'Sun Catcher', art: 'sun', rarity: 'common', copies: 2, gain: ['solar', 'solar'], effect: 'Gain 2 Solar Batteries.' },
  { name: 'Thermocouple', art: 'thermocouple', rarity: 'common', copies: 4, gain: ['energy:2', 'or', 'heat:2'], effect: 'Gain 2 Energy or 2 Heat.' },
  { name: 'Capacitor Bank', art: 'capacitor', rarity: 'uncommon', copies: 2, gain: ['compressed'], effect: 'Gain 1 Compressed Energy.' },
  { name: 'Cogenerator', art: 'cogenerator', rarity: 'uncommon', copies: 2, gain: ['energy:4', 'or', 'heat:2', 'heat:2'], effect: 'Gain 4 Energy, or 2 Heat and 2 Heat.' },
  { name: 'Chief Engineer', art: 'engineer', rarity: 'rare', copies: 1, gain: ['engineering:2'], effect: 'Gain 2 Engineering.' },
  { name: 'Plasma Coil', art: 'teslaCoil', rarity: 'rare', copies: 1, gain: ['plasma:1'], effect: 'Move 1 on the Plasma track.' },
];

export const KEYWORDS = [
  { key: 'open', label: 'Open', text: 'Any number of workers can visit this action.' },
  { key: 'incinerate', label: 'Incinerate', text: 'Fuel an Incinerator with a single resource. You may do it before paying any cost.' },
  { key: 'overtime', label: 'Overtime', text: 'After this, work for another faction for 1 less worker. That action can’t have overtime.' },
];

/** The table's track lengths (Engine and Heat come from the design doc; the others are placeholders until their rewards are set). */
export const ENGINE_MAX = 12, HEAT_MAX = 12, ENGINEERING_MAX = 15, PLASMA_MAX = 10;

export const PLAYER_COLORS = [
  { name: 'Red', color: '#C8423B' }, { name: 'Blue', color: '#3D72C4' }, { name: 'Green', color: '#3E9455' },
  { name: 'Yellow', color: '#E0B12E' }, { name: 'Purple', color: '#8253C2' }, { name: 'White', color: '#ECEAE4' },
];

const list = (items: string[]) => items.map(i => `• ${i}`).join('\n');
const count = <T extends { copies: number }>(items: T[]) => items.reduce((n, i) => n + i.copies, 0);

export const RULEBOOK: Page[] = [
  {
    title: 'The Conductors',
    body: `${FACTION.theme}\n\nThe Conductors feed scraps of every faction into two engines. ENGINEERING turns resources into Energy on the Engine board, and Energy into Engineering and Nuclear Fuel. INCINERATION burns resources in your Incinerator for Heat, and turns Heat into Compressed Energy, cheaper Units and Plasma.\n\nLike every faction, the Conductors belong to no one: every player may use their actions.\n\nIN THIS FACTION\n${list([
      `${count(ACTIONS)} actions (${count(JOINED)} joined, ${count(FULL)} full)`,
      `${count(SUPPORTS)} supporting actions`,
      'Engine, Engineering and Plasma boards',
      '6 Incinerators and the Flammable markers',
      '5 resources, reminder card, this rulebook',
    ])}`,
  },
  {
    title: 'Resources and tracks',
    body: `RESOURCES\n${list(RESOURCES.map(r => `${r.name}: ${r.rarity}${r.key === 'compressed' ? ', worth 3 Energy' : ''}`))}\n\nTRACKS\nEnergy, Heat, Engineering and Plasma are not tokens. Each player marks them with a player token, starting at 0:\n${list(TRACKS.map(t => `${t.name}: ${t.where}`))}\n\nCosts and gains such as 2 Energy or 3 Heat move your token down or up that track.`,
  },
  {
    title: 'Setup',
    body: list([
      'Add the 32 actions to the action grid. Special actions (Nuclear Power Plant, Atomic Infuser, Breeder Reactor, Blast Furnace, Plasma Torch) go in the upper rows.',
      'Fill every socket (Wires, Turbine Hall) with a random common resource token from any faction. It stays there for the whole game.',
      'Shuffle the supporting actions by rarity and assign them to joined actions of other factions with a slot of the same rarity. Fill this faction’s 17 slots with other factions’ supporting actions.',
      'Place the Engine, Engineering and Plasma boards. Each player takes an Incinerator.',
      'Each player puts a player token on 0 of the Engine, Engineering and Plasma tracks and of their Incinerator’s Heat track.',
      'Put the resource tokens and Flammable markers in the supply.',
    ]),
  },
  {
    title: 'Engineering',
    body: `Energy lives on the Engine board (0–12). Wires, Refueling and supporting actions raise it; Energy Compressor, Accumulator, Nuclear Power Plant and Atomic Infuser spend it.\n\nSpending Energy also gains Engineering (rate TBA), which climbs the Engineering board towards its unlocks and VP (TBA).\n\nCompressed Energy is an uncommon resource worth 3 Energy.\n\nRefueling: mark one of the three resources on the card with your player token. Until the end of the round, whenever you pay that resource, gain 1 Energy.\n\nAtomic Infuser: purchase a Unit, paying 2 Energy instead of any of the common resources in its cost.`,
  },
  {
    title: 'Incineration',
    body: `INCINERATE: fuel an Incinerator with a single resource. You may do it before paying the action’s cost. Burnt resources go on the Incinerator row of their rarity (common, uncommon, rare). How the rows must be spread evenly is TBA.\n\nHeat lives on your Incinerator’s Heat track (0–12).\n\nFLAMMABLE (Accelerant): put a Flammable marker on a resource type. Until the end of the round, you may incinerate any number of it as a free action during your turn.\n\nPlasma Torch and Plasma Coil move you up the Plasma board, towards its rewards and VP (TBA).`,
  },
  {
    title: 'Keywords',
    body: `${KEYWORDS.map(k => `${k.label.toUpperCase()}\n${k.text}`).join('\n\n')}\n\nSOCKET\nA rarity outline with a circle inside is filled at setup with a random resource of that rarity, which stays on the card. Pay that exact resource.\n\nOR\nPay (or gain) what is on one side of “or”, not both.`,
  },
];

export const REMINDER = {
  keywords: KEYWORDS.map(k => `${k.label.toUpperCase()}  ${k.text}`).join('\n'),
  tracks: 'ENERGY  Engine board · Compressed Energy = 3 Energy\nHEAT  your Incinerator · burn 1 resource per Incinerate\nENGINEERING  Engineering board · also gained by spending Energy\nPLASMA  Plasma board',
};
