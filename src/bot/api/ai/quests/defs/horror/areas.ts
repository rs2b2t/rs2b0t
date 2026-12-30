import Tile from '../../../../../geometry/Tile.js';
import { barbarianOutpostPlankSpawns } from '../../data/barbarianOutpost.js';
import type { NpcStop } from '../../exec/primitives.js';

export const HD_QUEST = 'Horror from the Deep';

/** Exact `%horrorquest` values from quest_horror.constant + quest.constant. */
export const HD_STAGE = {
    NOT_STARTED: 0,
    STARTED: 1,
    ENTERED_LIGHTHOUSE: 2,
    FIXING_LIGHTHOUSE: 3,
    REPAIRED_LIGHTHOUSE: 4,
    DEFEATED_DAGJR: 5,
    COMPLETE: 10
} as const;

export const HD_ID = {
    ZAMORAK_BOOK: 3841,
    KEY: 3848,
    CASKET: 3849,
    PLANK: 960,
    NAILS: 1539,
    HAMMER: 2347,
    SWAMP_TAR: 1939,
    MOLTEN_GLASS: 1775,
    TINDERBOX: 590,
    BARCRAWL_CARD: 455,
    AIR_RUNE: 556,
    WATER_RUNE: 555,
    EARTH_RUNE: 557,
    FIRE_RUNE: 554,
    MIND_RUNE: 558,
    CHAOS_RUNE: 562,
    DEATH_RUNE: 560,
    LAW_RUNE: 563,
    DAGGER: 1205,
    ARROW: 882,
    BUCKET: 1925,
    BUCKET_OF_SAND: 1783,
    SODA_ASH: 1781,
    SEAWEED: 401,
    STEEL_BAR: 2353,
    COINS: 995
} as const;

export const HD_ITEM = {
    KEY: 'Lighthouse key',
    CASKET: 'Rusty casket',
    PLANK: 'Plank',
    NAILS: 'Nails',
    HAMMER: 'Hammer',
    SWAMP_TAR: 'Swamp tar',
    MOLTEN_GLASS: 'Molten glass',
    TINDERBOX: 'Tinderbox',
    BARCRAWL_CARD: 'Barcrawl card',
    AIR_RUNE: 'Air rune',
    WATER_RUNE: 'Water rune',
    EARTH_RUNE: 'Earth rune',
    FIRE_RUNE: 'Fire rune',
    MIND_RUNE: 'Mind rune',
    CHAOS_RUNE: 'Chaos rune',
    DEATH_RUNE: 'Death rune',
    LAW_RUNE: 'Law rune',
    DAGGER: 'Bronze dagger',
    ARROW: 'Bronze arrow',
    BUCKET: 'Bucket',
    BUCKET_OF_SAND: 'Bucket of sand',
    SODA_ASH: 'Soda ash',
    SEAWEED: 'Seaweed',
    COINS: 'Coins'
} as const;

/** Loc display names, from quest_horror.loc and barbarian_course.loc. */
export const HD_LOC = {
    BASALT: 'Basalt rock',
    BRIDGE: 'Broken bridge',
    PIPE: 'Obstacle pipe',
    DOORWAY: 'Doorway',
    STAIRS: 'Staircase',
    LADDER: 'Iron ladder',
    BOOKCASE: 'Bookcase',
    /** The broken cog has no ops; it's a use-on target only. */
    LIGHT: 'Lighting mechanism',
    WALL: 'Strange wall',
    SAND_PIT: 'Sand pit',
    RANGE: 'Range',
    FURNACE: 'Furnace'
} as const;

// Why: during the quest the lighthouse interior is the broken copy in mapsquare 38_71; repairing the light teleports you (+64,-960) into the live one in 39_56.
// Why: the doorway and stairs teleport, so nothing walks between them and every staircase from the live one routes back into the copy.
export const HD_TILE = {
    /** South shore of the causeway, one tile before the first basalt gap. */
    CAUSEWAY_SOUTH: new Tile(2522, 3594, 0),
    LARRISSA: new Tile(2508, 3635, 0),
    /** South of the lighthouse doorway at (2509,3636). */
    LIGHTHOUSE_DOOR: new Tile(2509, 3635, 0),
    BRIDGE_WEST: new Tile(2596, 3608, 0),
    BRIDGE_EAST: new Tile(2598, 3608, 0),

    /** Landing tile inside the broken copy, one north of its doorway. */
    QUEST_LIGHTHOUSE_L0: new Tile(2445, 4597, 0),
    QUEST_STAIRS_BASE: new Tile(2443, 4600, 0),
    QUEST_LADDER: new Tile(2444, 4603, 0),
    QUEST_STAIRS_L1: new Tile(2441, 4601, 1),
    QUEST_BOOKCASE: new Tile(2444, 4603, 1),
    QUEST_STAIRS_L2: new Tile(2441, 4601, 2),
    QUEST_LIGHT: new Tile(2443, 4598, 2),

    /** Lighthouse, where repairing the light drops the player. */
    REAL_STAIRS_L2: new Tile(2506, 3640, 2),
    REAL_LIGHTHOUSE_L0: new Tile(2509, 3637, 0),

    /** Lighthouse basement, a pocket of mapsquare 39_72 at level 1. */
    BASEMENT_LADDER: new Tile(2519, 4619, 1),
    /** South of the strange wall: the only side its slots can be loaded from. */
    WALL_SOUTH: new Tile(2515, 4626, 1),
    WALL_NORTH: new Tile(2515, 4628, 1),
    BASEMENT_DOWN: new Tile(2515, 4629, 1),

    CAVERN_LANDING: new Tile(2515, 4633, 0),
    JOSSIK: new Tile(2518, 4634, 0),
    // Why: both dagannoths walk straight at the player and catch on the cavern's edge 2 tiles north of here; only a junior put down on Jossik's own body ends beside this tile.
    /** The tile both dagannoths are fought from, beside the injured Jossik. */
    SAFESPOT: new Tile(2519, 4633, 0),

    /** Post-quest cavern the completion teleport drops the player into. */
    POSTQUEST_CAVERN: new Tile(2515, 10001, 1),
    /** Its own iron ladder, the only way out of that pocket. */
    POSTQUEST_LADDER: new Tile(2519, 9995, 1),

    OUTPOST_PIPE_NORTH: new Tile(2552, 3561, 0),
    OUTPOST_PIPE_SOUTH: new Tile(2552, 3558, 0),
    GUNNJORN: new Tile(2540, 3548, 0),
    /** Four `woodplank` ground spawns north-east of the outpost. */
    PLANK_SPAWNS: barbarianOutpostPlankSpawns(),

    /** Lumbridge swamp tar patch, the nearest spawns outside Morytania. */
    SWAMP_TAR: new Tile(3173, 3178, 0),
    // Why: Rellekka's north-east shore has 9 seaweed spawns and is nearest to the lighthouse; Catherby's are on an islet the walker can't reach.
    SEAWEED: new Tile(2708, 3728, 0),
    /** Yanille: the sand pit and a Range stand 7 tiles apart. */
    SAND_PIT: new Tile(2541, 3103, 0),
    /** East side of the Yanille range, required by `forceapproach=east` at angle 0. */
    YANILLE_RANGE: new Tile(2550, 3099, 0),
    // Why: Rellekka's furnace refuses anyone without The Fremennik Trials, so this is East Ardougne's: `forceapproach=east` at angle 2, so the legal side is west of its (2601-2603,3310-3312) footprint.
    FURNACE: new Tile(2600, 3310, 0),

    VARROCK_SWORDSHOP: new Tile(3203, 3395, 0),
    VARROCK_ARCHERY: new Tile(3232, 3424, 0),
    VARROCK_RUNES: new Tile(3253, 3401, 0),
    VARROCK_GENERAL: new Tile(3218, 3415, 0)
} as const;

export const SWORD_SHOP = { npc: 'Shop keeper', anchor: HD_TILE.VARROCK_SWORDSHOP };
export const ARCHERY_SHOP = { npc: 'Lowe', anchor: HD_TILE.VARROCK_ARCHERY };
export const RUNE_SHOP = { npc: 'Aubury', anchor: HD_TILE.VARROCK_RUNES };
export const BETTY = { npc: 'Betty', anchor: new Tile(3012, 3259, 0) };
export const GENERAL_SHOP = { npc: 'Shop keeper', anchor: HD_TILE.VARROCK_GENERAL };

export const LARRISSA: NpcStop = {
    npc: 'Larrissa',
    anchor: HD_TILE.LARRISSA,
    leash: 8,
    prefer: [
        'With what?',
        'But how can I help?',
        "Okay, I'll help!",
        "I'll see what I can do",
        'How can I fix the bridge?',
        'Where is your cousin?'
    ]
};

export const GUNNJORN: NpcStop = {
    npc: 'Gunnjorn',
    anchor: HD_TILE.GUNNJORN,
    leash: 8,
    prefer: []
};

export const JOSSIK: NpcStop = {
    npc: 'Jossik',
    anchor: HD_TILE.JOSSIK,
    leash: 8,
    prefer: []
};
