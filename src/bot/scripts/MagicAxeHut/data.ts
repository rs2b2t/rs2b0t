import Tile from '../../geometry/Tile.js';
import { BANK_LOCATIONS } from '../../api/bank/BankLocations.js';

/** Verified camps, each with the monster it trains on. */
export const CAMPS = {
    'Magic axe hut': { spot: new Tile(3191, 3960, 0), target: 'Magic axe' },
    'Taverley dungeon': { spot: new Tile(2960, 9785, 0), target: 'Magic axe' },
    'Fire giant dungeon': { spot: new Tile(2578, 9896, 0), target: 'Fire giant' }
} as const;

export const DEFAULT_CAMP = 'Magic axe hut';
export const DEFAULT_SPOT = CAMPS[DEFAULT_CAMP].spot;
export const DEFAULT_TARGET = CAMPS[DEFAULT_CAMP].target;
export const TARGET_OPTIONS: readonly string[] = ['Magic axe', 'Fire giant'];
export const DEFAULT_LEASH = 6;
/** When nothing is inside the leash, walk out to the nearest live monster within this radius instead of idling. */
export const DEFAULT_ROAM = 12;

/** Both boosts the flicker keeps up around each swing. */
export const FLICK_PRAYERS: readonly string[] = ['Ultimate Strength', 'Incredible Reflexes'];

/** The same two boosts plus protection, for the single-tick timer-clear reset. */
export const PROTECT_PRAYERS: readonly string[] = [...FLICK_PRAYERS, 'Protect from Melee'];

/**
 * The bank route out of the hut: Deserted Keep lever → East Ardougne, bank, Ardougne lever → back.
 * The web at 3158,3951 is the walker's own slashable transport; the levers are pulled by the script.
 */
export const KEEP_LEVER = new Tile(3153, 3923, 0);
export const KEEP_LAND = new Tile(3154, 3924, 0);
export const ARDOUGNE_LEVER = new Tile(2561, 3311, 0);
export const ARDOUGNE_LAND = new Tile(2562, 3311, 0);
export const ARDOUGNE_BANK = new Tile(2655, 3283, 0);
/** The locked loc_2557 door on the south wall and the ground tile outside it. */
export const HUT_DOOR = new Tile(3190, 3957, 0);
export const HUT_APPROACH = new Tile(3190, 3956, 0);

/** Nearest unlocked bank, or a forced named bank. */
export const BANK_LOCATION_OPTIONS: readonly string[] = ['Nearest', ...BANK_LOCATIONS.map(bank => bank.name)];

export const PRAYER_POTION_RE = /^Prayer potion\(\d\)$/i;

/** The magic axe hut door is a level-23 lock that needs this tool. */
export const LOCKPICK = 'Lockpick';
