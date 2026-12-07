import type { Faction } from '../content';
import { BOILERWRIGHTS } from './boilerwrights';
import { TECHNOCRACY } from './technocracy';

/** Every faction, in the order the combined table lays them out (left to right). */
export const FACTIONS: Faction[] = [BOILERWRIGHTS, TECHNOCRACY];
export const ALL_RESOURCES = FACTIONS.flatMap(f => f.resources).filter((r, i, all) => all.findIndex(o => o.key === r.key) === i);
export const ALL_TRACKS = FACTIONS.flatMap(f => f.tracks);
export const factionOf = (key: string) => FACTIONS.find(f => f.key === key)!;
export { BOILERWRIGHTS, TECHNOCRACY };
