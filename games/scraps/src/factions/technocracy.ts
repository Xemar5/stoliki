// The Technocracy (games/scraps/technocracy.md): powering up actions with electricity, and unit upgrades. 
import { costPage, count, fullOf, joinedOf, keywordPage, keywordReminder, list, type Action, type Faction, type Support } from '../content';

// FC: any of this faction's commons (an internal common).
const KEY = 'technocracy', FC = 'common:in';
/** E: Electricity Usage runs 0…E-1 (the design doc's E, for now 3). */
export const E = 3;
const COST_MAX = 4, UPKEEP_MAX = 6, GRID_MAX = 10, METALURGY_MAX = 10;

const actions: Action[] = [
  // ---- Production
  { name: 'Circuit Press', art: 'circuitBoard', module: 'production', copies: 4, workers: 1, slot: 'common', gain: ['circuit', 'circuit', 'circuit'], effect: '' },
  { name: 'Dynamo Line', art: 'circuitBoard', module: 'production', copies: 1, workers: 1, gain: ['circuit', 'circuit', 'current', 'current', 'current'], effect: '' },
  { name: 'Salvage Line', art: 'circuitBoard', module: 'production', copies: 1, workers: 1, gain: ['circuit', 'circuit', 'metal', 'metal', 'metal'], effect: '' },
  // ---- Electricity
  { name: 'Substation', art: 'pylon', module: 'electricity', copies: 3, workers: 1, slot: 'common', pay: [FC, 'common'], gain: ['current', 'current', 'current'], effect: '',
    reminder: 'Pay 1 more common resource and gain 3 more Electric Current for each other player.' },
  { name: 'Transmission Line', art: 'pylon', module: 'electricity', copies: 3, workers: 1, slot: 'uncommon', keywords: ['shared'], pay: ['common:o', 'or', 'common:o'], gain: ['grid:1'], effect: '',
    reminder: 'Paying the second resource also powers down 2 actions.' },
  { name: 'Power Switch', art: 'bolt', module: 'electricity', copies: 3, workers: 1, keywords: ['repeatable'], pay: ['current'], gain: ['usage:1'], effect: 'Power up an action.' },
  { name: 'Load Shedding', art: 'battery', module: 'electricity', copies: 2, workers: 1, pay: [`${FC}:x3`],
    effect: 'Power down 3 unoccupied actions to gain a Power Supply. You may repeat this effect any number of times.' },
  { name: 'Particle Accelerator', art: 'pylon', module: 'electricity', special: true, copies: 1, workers: 1, slot: 'rare', pay: ['uncommon', 'common', 'common'], gain: ['rareresource', 'rareresource'],
    effect: '', reminder: 'Also power down 5 unoccupied actions to pay for it.' },
  { name: 'Robotics Lab', art: 'robot', module: 'electricity', special: true, copies: 1, workers: 1, pay: ['uncommon'],
    effect: 'Purchase a Unit. Each point in Electricity Upkeep pays for a single common resource in its cost.' },
  { name: 'Grid Expansion', art: 'pylon', module: 'electricity', special: true, copies: 2, workers: 1, keywords: ['overtime'], pay: ['uncommon', `${FC}:x6`], gain: ['grid:1'], effect: '' },
  // ---- Mechanics
  { name: 'Parts Depot', art: 'crate', module: 'mechanics', copies: 3, workers: 1, keywords: ['resupply'], pay: [FC, 'common'], gain: ['metal'], effect: 'Gain the supply.',
    reminder: 'Resupply: put 1 Metal Part here.' },
  { name: 'Scrap Auction', art: 'crate', module: 'mechanics', copies: 3, workers: 1, keywords: ['resupply'], pay: [FC, 'common', 'common'], effect: 'Gain the supply.',
    reminder: 'Resupply: put 2 Metal Parts here.' },
  { name: 'Machine Shop', art: 'crate', module: 'mechanics', copies: 3, workers: 1, slot: 'common', keywords: ['resupply'], pay: [`${FC}:x2`, 'common', 'common'], gain: ['metal'], effect: 'Gain the supply.',
    reminder: 'Resupply: put 1 Metal Part here.' },
  { name: 'Workbench', art: 'wrench', module: 'mechanics', copies: 3, workers: 1, slot: 'uncommon', pay: ['common', 'common'], effect: 'Craft an upgrade.' },
  { name: 'Assembly Line', art: 'robot', module: 'mechanics', special: true, copies: 1, workers: 1,
    effect: 'Purchase a Unit. Craft an upgrade and attach it to the purchased Unit if applicable.' },
  { name: 'Alloy Foundry', art: 'anvil', module: 'mechanics', special: true, copies: 1, workers: 1, slot: 'rare', pay: ['uncommon', 'common', 'common', 'metal', 'metal', 'metal', 'metal'], gain: ['rareresource', 'rareresource'],
    effect: '' },
  { name: 'Metalurgy Lab', art: 'anvil', module: 'mechanics', special: true, copies: 1, workers: 1, keywords: ['open'], pay: ['uncommon', 'common'], gain: ['metalurgy:1'], effect: '',
    reminder: 'Also pay the current Metalurgy track cost.' },
  { name: 'Quartermaster', art: 'crate', module: 'mechanics', special: true, copies: 1, workers: 1, pay: ['uncommon:x2'], effect: 'Gain the Resupplier token, then resupply.' },
];

const supports: Support[] = [
  { name: 'Soldering Bench', art: 'circuitBoard', rarity: 'common', copies: 4, gain: ['circuit', 'circuit'], effect: '' },
  { name: 'Battery Cell', art: 'bolt', rarity: 'common', copies: 3, gain: ['current'], effect: '' },
  { name: 'Spare Parts', art: 'anvil', rarity: 'common', copies: 3, gain: ['metal'], effect: '' },
  { name: 'Relay Switch', art: 'bolt', rarity: 'uncommon', copies: 3, gain: ['usage:1'], effect: 'Power up an action.' },
  { name: 'Parts Shipment', art: 'anvil', rarity: 'uncommon', copies: 3, gain: ['metal', 'metal', 'metal'], effect: '' },
  { name: 'Grid Engineer', art: 'pylon', rarity: 'rare', copies: 1, gain: ['grid:1'], effect: '' },
  { name: 'Master Smith', art: 'anvil', rarity: 'rare', copies: 1, effect: 'You may pay the current Metalurgy cost to move to the next position on the Metalurgy track.' },
];

const faction: Faction = {
  key: KEY, name: 'Technocracy', tagline: 'Power it up. Build it better.',
  // Blueprint indigo and arc-light cyan.
  primary: '#2C2F63', secondary: '#7FDBEA', colourNames: 'indigo and arc-light cyan',
  theme: 'Powers up actions with electricity and crafts unit upgrades.',
  emblem: 'emblemTechnocracy',
  resources: [
    { key: 'circuit', name: 'Circuit Board', plural: 'Circuit Boards', rarity: 'common', color: '#3E9A5B' },
    { key: 'metal', name: 'Metal Part', plural: 'Metal Parts', rarity: 'uncommon', color: '#7D8896' },
    { key: 'current', name: 'Electric Current', plural: 'Electric Current', rarity: 'uncommon', color: '#E3B714' },
    // TBA: rename.
    { key: 'rareresource', name: 'Rare Resource', plural: 'Rare Resources', rarity: 'rare', color: '#B0458F' },
  ],
  tracks: [
    { key: 'usage', name: 'Electricity Usage', where: 'Electricity board', color: '#E3B714', max: 3 },
    { key: 'cost', name: 'Electricity Cost', where: 'Electricity board', color: '#E07A3A', max: 0 },
    { key: 'upkeep', name: 'Electricity Upkeep', where: 'Electricity board', color: '#C2463C', max: 0 },
    { key: 'grid', name: 'Power Grid', where: 'Power Grid board', color: '#3BA7D9', max: 3 },
    { key: 'metalurgy', name: 'Metalurgy', where: 'Metalurgy board', color: '#9AA4B1', max: 3 },
  ],
  professions: [{ key: 'electricity', label: 'Electricity', art: 'bolt' }, { key: 'mechanics', label: 'Mechanics', art: 'gear' }],
  actions, supports,
  boards: [
    { part: 'electricity', side: 'left', title: 'ELECTRICITY', subtitle: `E = ${E} · Usage, Cost and Upkeep`, glyph: 'bolt', tracks: [
      { track: 'usage', label: 'Usage', max: E - 1 },
      { track: 'cost', label: 'Cost', max: COST_MAX, costTokens: true },
      { track: 'upkeep', label: 'Upkeep', max: UPKEEP_MAX },
    ], note: `Past ${E - 1} Usage: lower Usage by X (TBA), raise Cost by 1. Past the last Cost token: lower Cost by the number of tokens, raise Upkeep by 1.` },
    { part: 'grid', side: 'left', title: 'POWER GRID', subtitle: `Unlocks & VP · TBA (fill r0…r${GRID_MAX} in Data bindings)`, glyph: 'pylon', rewards: true,
      tracks: [{ track: 'grid', label: '', max: GRID_MAX }] },
    { part: 'metalurgy', side: 'right', title: 'METALURGY', subtitle: `Upgrade progress, rewards & VP · TBA (fill r0…r${METALURGY_MAX} in Data bindings)`, glyph: 'anvil', rewards: true,
      tracks: [{ track: 'metalurgy', label: '', max: METALURGY_MAX }] },
  ],
  pieces: [
    { part: 'power-supply', name: 'Power Supply', plural: 'Power Supplies', art: 'battery',
      text: `Free: discard to pay up to ${E} for Electricity Upkeep, or to gain 3 Electric Current.` },
    { part: 'cost-token', name: 'Electricity Cost token', plural: 'Electricity Cost tokens', art: 'bolt',
      text: 'One on the Cost track for each player: how much Electricity raises the Upkeep.' },
    { part: 'resupplier', name: 'Resupplier token', plural: 'Resupplier', art: 'crate', count: 1,
      text: 'Whoever holds it resupplies.' },
  ],
  upgrades: [{ name: 'Overclock Module', art: 'wrench', copies: 20, effect: 'Gain 2 VP at the end of the game.', vp: '2' }],
  workers: 16,
  rulebook: [],
  reminder: { tracks: '', keywords: '' },
};

faction.rulebook = [
  {
    title: 'The Technocracy',
    body: `${faction.theme}\n\nELECTRICITY turns Electric Current into powered-up actions, at an upkeep that grows as the grid does, and climbs the Power Grid. MECHANICS buys Metal Parts from the actions’ supplies and crafts unit upgrades on the Metalurgy track.\n\nLike every faction, the Technocracy belongs to no one: every player may use its actions.\n\nIN THIS FACTION\n${list([
      `${count(actions)} actions (${count(joinedOf(faction))} joined, ${count(fullOf(faction))} full)`,
      `${count(supports)} supporting actions`,
      'Electricity, Power Grid and Metalurgy boards',
      'Power Supplies, Electricity Cost tokens and the Resupplier token',
      '20 upgrades',
      '16 workers and the Technocracy markers (an endless supply), for the player who plays the Technocracy',
      '4 resources, reminder card, this rulebook',
    ])}`,
  },
  {
    title: 'Resources and tracks',
    body: `RESOURCES\n${list(faction.resources.map(r => `${r.name}: ${r.rarity}`))}\n\nElectric Current is a token with a round notch in its right side. Put one on an action to power it up, with your marker in its notch to show who powered it.\n\nTRACKS\nEvery player marks these with their faction’s markers, starting at 0:\n${list(faction.tracks.map(t => `${t.name}: ${t.where}`))}`,
  },
  {
    title: 'Setup',
    body: list([
      `Add the ${count(actions)} actions to the action grid: Electricity actions on the left and Mechanics actions on the right, Innovation actions above Processing ones, and Production actions in a row below both.`,
      'Fill every action’s socket with a random resource token of its rarity, from the factions its icon allows, one the card doesn’t already show. Units and buildings fill theirs when bought or built.',
      `Deal supporting actions to joined actions of other factions with a slot of the same rarity, and fill this faction’s ${count(joinedOf(faction))} slots with other factions’ supporting actions. Played alone (to look the faction over), its own supporting actions fill its slots.`,
      'Put one Electricity Cost token on the Cost track for each player, from 1 up (0 has none).',
      'Every player puts a marker of their faction on 0 of the Usage, Cost and Upkeep tracks, the Power Grid and Metalurgy. The Technocracy player takes the 16 workers.',
      'The Set up button does all of this but placing the cards and boards.',
    ]),
  },
  {
    title: 'Electricity',
    body: `USAGE runs 0–${E - 1}. Moving beyond ${E - 1} lowers Usage by X (TBA) and raises your Cost by 1.\n\nCOST: players move their own markers on it, from 0. Moving beyond the number of Electricity Cost tokens lowers Cost by that number and raises your Upkeep by 1.\n\nUPKEEP: at the start of your turn, before powering up actions, pay a common resource for each point of Upkeep, or lower your Usage by X × the number of players (cascading to the other tracks).\n\nPOWER SUPPLY (free): discard it to pay up to ${E} for Electricity Upkeep, or to gain 3 Electric Current.\n\nPOWER GRID: a track of unlocks and VP (TBA).`,
  },
  {
    title: 'Mechanics',
    body: `Buy Metal Parts from the actions’ supplies and craft unit upgrades, which make units more efficient.\n\nRESUPPLY: put the Metal Parts each Resupply action shows on it. Taking such an action gains its supply too. The Resupplier token says who resupplies.\n\nMETALURGY: the track of progress in crafting unit upgrades, with rewards and VP (TBA). Moving on costs its current position’s cost.\n\nUPGRADES: for now there is one upgrade (20 copies), worth 2 VP at the end of the game. It can’t be attached to a unit yet.`,
  },
  keywordPage(faction),
  costPage(),
];
faction.reminder = {
  keywords: keywordReminder(faction),
  tracks: `USAGE  0–${E - 1} · past it: −X Usage, +1 Cost\nCOST  past the last token: −tokens, +1 Upkeep\nUPKEEP  each turn: a common per point, or −X × players Usage\nPOWER GRID · METALURGY  unlocks and VP (TBA)`,
};

export const TECHNOCRACY = faction;
