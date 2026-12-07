// Game content for Scraps shared by every faction: card types, keywords and the shape of a faction. Each faction's own
// content (from games/scraps/<faction>.md) is in src/factions/.
//
// Icon codes (pay/gain columns), one per cell:
//   a resource key ("steam", "circuit", …)              that exact resource
//   "common", "uncommon", "rare"                        any resource of that rarity
//   "common:o"                                          socket: filled with a random common at setup, stays for the game
//   "common:A" … "common:C"                             lettered (same letter = same resource, different = different)
//   "common:oA" … "common:oC"                           lettered socket
//   "common:<faction>"                                  any resource of that rarity from that faction ([faction common])
//   "<track>:<n>" ("energy:2", "grid:1", …)             track amounts
//   "or" (or "/")                                       drawn as a slash: the icon right before it (raised) or the icons after it (lowered)

export type Rarity = 'common' | 'uncommon' | 'rare';
export const RARITIES: Rarity[] = ['common', 'uncommon', 'rare'];

export type Resource = { key: string; name: string; plural: string; rarity: Rarity; color: string };
export type Track = { key: string; name: string; where: string; color: string; max: number };
/** A faction's two professions (left and right halves of its action grid) and its Production actions. */
export type Module = string;
export type Profession = { key: Module; label: string; art: string };
export type Action = {
  name: string; art: string; module: Module; copies: number; workers: number;
  /** Special actions (upper rows of the action grid). */
  special?: boolean;
  /** Joined action: the rarity of the supporting action it takes (a slot on its right edge). */
  slot?: Rarity;
  /** Keywords it has (see KEYWORDS), shown as chips. */
  keywords?: KeywordKey[];
  pay?: string[]; gain?: string[]; effect: string;
  /** A rules reminder, not an effect: printed under the effect panel. */
  reminder?: string;
  /** Refueling: three resource spaces players mark with a marker. */
  choice?: boolean;
};
export type Support = { name: string; art: string; rarity: Rarity; copies: number; pay?: string[]; gain?: string[]; effect: string; reminder?: string };
export type Page = { title: string; body: string };

/** One track on a board: its spaces run 0–max. `costTokens` marks spaces 1…n for the Electricity Cost tokens. */
export type BoardTrack = { track: string; label: string; max: number; costTokens?: boolean };
/** A board of tracks; rewards adds a row under each space for its unlocks and VP (filled in Data bindings). */
export type Board = { part: string; title: string; subtitle: string; glyph: string; tracks: BoardTrack[]; rewards?: boolean; note?: string;
  /** Which half of the table it lies under: the first profession's (left) or the second's (right). */
  side: 'left' | 'right' };
/** Tokens a faction brings besides resources, workers and markers: each has its own supply. */
export type Piece = { part: string; name: string; plural: string; text: string; art: string; count?: number };

export type Faction = {
  key: string; name: string; tagline: string;
  primary: string; secondary: string; colourNames: string;
  theme: string;
  /** The faction's emblem in ART (the card backs, rulebook and reminder card show it). */
  emblem: string;
  resources: Resource[];
  tracks: Track[];
  professions: [Profession, Profession];
  actions: Action[];
  supports: Support[];
  boards: Board[];
  /** Incinerators (Boilerwrights): shared boards with rows per rarity and a Heat track. */
  incinerators?: number;
  pieces: Piece[];
  /** Upgrade cards (Technocracy). */
  upgrades?: { name: string; art: string; copies: number; effect: string; vp: string }[];
  workers: number;
  rulebook: Page[];
  reminder: { tracks: string; keywords: string };
};

export const GAME = { name: 'Scraps', primary: '#2B2F36', secondary: '#D9DEE5' };

export const KEYWORDS = [
  { key: 'open', label: 'Open', color: '#2F7F86', width: 40, text: 'Any number of workers can visit this action.' },
  { key: 'shared', label: 'Shared', color: '#3F8F5A', width: 50, text: 'Each player can visit this action if it doesn’t have their worker yet.' },
  { key: 'repeatable', label: 'Repeatable', color: '#7A6A2E', width: 70, text: 'You may repeat this action any number of times.' },
  { key: 'incinerate', label: 'Incinerate', color: '#D9482B', width: 66, text: 'Fuel an Incinerator with a single resource. You may do it before paying any cost.' },
  { key: 'resupply', label: 'Resupply', color: '#6C7A89', width: 60, text: 'When resupplying, put the shown Metal Parts on this action. Its supply goes to whoever takes it.' },
  { key: 'overtime', label: 'Overtime', color: '#5B5F97', width: 58, text: 'After this, work for another faction for 1 less worker. That action can’t have overtime.' },
] as const;
export type KeywordKey = typeof KEYWORDS[number]['key'];

export const list = (items: string[]) => items.map(i => `• ${i}`).join('\n');
export const count = <T extends { copies: number }>(items: T[]) => items.reduce((n, i) => n + i.copies, 0);
export const joinedOf = (f: Faction) => f.actions.filter(a => a.slot);
export const fullOf = (f: Faction) => f.actions.filter(a => !a.slot);
export const keywordsOf = (f: Faction) => KEYWORDS.filter(k => f.actions.some(a => a.keywords?.includes(k.key)));
/** The Keywords rulebook page: the faction's keywords, sockets and slashes. */
export const keywordPage = (f: Faction): Page => ({
  title: 'Keywords',
  body: `${keywordsOf(f).map(k => `${k.label.toUpperCase()}\n${k.text}`).join('\n\n')}\n\nSOCKET\nA rarity outline with a circle inside is filled at setup with a random resource of that rarity (from every faction in play), which stays on the card. A card never gets a resource it already shows, or one of its other sockets got, unless there aren’t enough of that rarity. Pay that exact resource.\n\nSLASH ( / )\nThe raised icon before a slash and the lowered icons after it are alternatives: pay (or gain) one side, not both.`,
});
export const keywordReminder = (f: Faction) => keywordsOf(f).map(k => `${k.label.toUpperCase()}  ${k.text}`).join('\n');
