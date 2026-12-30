import Tile from '../../../../../geometry/Tile.js';
import type { WorldTile } from '../../../../../adapter/ClientAdapter.js';
import type { NpcStop } from '../../exec/primitives.js';
import { TILE as TROLL_TILE } from '../trollstronghold/areas.js';

// Why: the sled and the waxed sled are both called "Sled", so every check on them goes by id.

/** Ids and display names from the content obj configs. */
export const TR_ITEM = {
    SLED: { id: 4083, name: 'Sled' },
    WAXED_SLED: { id: 4084, name: 'Sled' },
    WAX: { id: 4085, name: 'Wax' },
    TROLLWEISS: { id: 4086, name: 'Trollweiss' },
    BUCKET_OF_WAX: { id: 30, name: 'Bucket of wax' },
    BUCKET: { id: 1925, name: 'Bucket' },
    INSECT_REPELLENT: { id: 28, name: 'Insect repellent' },
    SWAMP_TAR: { id: 1939, name: 'Swamp tar' },
    CAKE_TIN: { id: 1887, name: 'Cake tin' },
    IRON_BAR: { id: 2351, name: 'Iron bar' },
    ROPE: { id: 954, name: 'Rope' },
    YEW_LOGS: { id: 1515, name: 'Yew logs' },
    MAPLE_LOGS: { id: 1517, name: 'Maple logs' },
    CLIMBING_BOOTS: { id: 3105, name: 'Climbing boots' },
    COINS: { id: 995, name: 'Coins' }
} as const;

export type TrItem = (typeof TR_ITEM)[keyof typeof TR_ITEM];

/** `trollromance_dunstan_has_materials` takes either log. */
export const SLED_LOGS: readonly TrItem[] = [TR_ITEM.YEW_LOGS, TR_ITEM.MAPLE_LOGS];

export const TR_NPC = {
    /** `trollromance_arrg_attackable`, added 4 tiles west of the arena landing for 500 ticks by the talk. */
    ARRG_FIGHT: 1556,
    /** Ice wolves 1558-1559 and Ice Trolls 1560-1566, every one a melee hunter. */
    HUNTER_FIRST: 1558,
    HUNTER_LAST: 1566
} as const;

export const TR_TILE = {
    UG: new Tile(2827, 10064, 1),
    AGA: new Tile(2828, 10104, 1),
    ARRG: new Tile(2828, 10095, 1),
    TENZING: TROLL_TILE.TENZING,
    DUNSTAN: TROLL_TILE.DUNSTAN,
    /** `trollromance_caveentrance` north-west of Trollheim; it lands at 2803,10187. */
    CAVE_MOUTH: new Tile(2820, 3743, 0),
    /** The crevasse is a wall loc on the cave's north edge; it is entered from the tile south of it and lands at 2778,3869. */
    CREVASSE: new Tile(2772, 10233, 0),
    CREVASSE_STAND: new Tile(2772, 10232, 0),
    /** The first slope, at 2772-2773,3835; the ride lands at 2790,3794. */
    SLOPE_1: new Tile(2772, 3835, 0),
    FLOWERS: new Tile(2778, 3782, 0),
    /** The second slope, at 2785-2786,3771; the ride lands at 2794,3719. */
    SLOPE_2: new Tile(2785, 3771, 0),
    /** The exit tunnel below the second slope, into the Rellekka cave (2799,10134). */
    EXIT_TUNNEL: new Tile(2795, 3717, 0),
    /** The Rellekka cave's tunnel out, landing at 2730,3713. */
    RELLEKKA_CAVE: new Tile(2771, 10161, 0),
    /** The plateau's tunnel back down into the cave (2772,10231), entered from the crevasse landing beside it. */
    PISTE_TOP: new Tile(2779, 3868, 0),
    PISTE_TOP_STAND: new Tile(2778, 3869, 0),
    /** The cave's tunnel back out to Trollheim (2822,3744). */
    CAVE_TUNNEL: new Tile(2802, 10185, 0),
    /** Where the one-in-250 crash on the first slope drops the waxed sled; the account lands at 2799,3794 with nothing worn. */
    SLED_CRASH_DROP: new Tile(2799, 3795, 0),
    /** A tile above the first slope out of every ice wolf's reach, the last resort when no way out lands. */
    PLATEAU_PARK: new Tile(2779, 3836, 0),
    /** `trollromance_arrg_combat` puts the account here, in the troll arena. */
    ARRG_FIGHT: new Tile(2914, 3611, 0),
    /** Swamp tar ground spawns south of Lumbridge. */
    SWAMP_TAR: new Tile(3173, 3178, 0),
    /** Arhein's store in Catherby: Cake tin, Bucket and Rope. */
    ARHEIN: new Tile(2803, 3430, 0)
} as const;

/** Trollheim's cave, from the cave mouth to the crevasse, and the Rellekka cave below the plateau. */
export function inTrollCave(t: WorldTile | null | undefined): boolean {
    return !!t && t.x >= 2740 && t.x <= 2840 && t.z >= 10120 && t.z <= 10250;
}

/** Trollweiss Mountain: the plateau from the crevasse landing down past both slopes. */
export function inPlateau(t: WorldTile | null | undefined): boolean {
    return !!t && t.level === 0 && t.x >= 2760 && t.x <= 2810 && t.z >= 3700 && t.z <= 3880;
}

/** The cave or the plateau, where no baked walk goes and the way out is the quest's own. */
export function onTheWay(t: WorldTile | null | undefined): boolean {
    return inTrollCave(t) || inPlateau(t);
}

// Why: a wolf wanders 6 and chases to 8 tiles from its spawn and hunts 5 round itself, so 13 from a spawn is its reach.
// Why: an account stranded with no food once died to an Ice wolf 8 tiles from the spawn at 2801,3848, each failed walk out a step further into them.

const ICE_WOLF_SPAWNS: readonly Tile[] = [
    new Tile(2761, 3863, 0), new Tile(2764, 3858, 0), new Tile(2769, 3854, 0), new Tile(2769, 3861, 0),
    new Tile(2790, 3852, 0), new Tile(2793, 3847, 0), new Tile(2801, 3848, 0)
];
const ICE_WOLF_REACH = 13;

/** True where no ice wolf reaches: off the plateau, or further than a wolf's reach from every spawn. */
export function wolfSafe(t: WorldTile): boolean {
    return !inPlateau(t) || ICE_WOLF_SPAWNS.every(w => Math.max(Math.abs(w.x - t.x), Math.abs(w.z - t.z)) > ICE_WOLF_REACH);
}

// Why: Ug's first menu also offers to laugh at him, which ends the talk without starting the quest.
export const UG_START: NpcStop = {
    npc: 'Ug',
    anchor: TR_TILE.UG,
    leash: 10,
    prefer: ['Awww, you poor troll.', "Don't worry now, I'll see what I can do."]
};

/** The flower and the reward talks offer no choice. */
export const UG_TALK: NpcStop = { npc: 'Ug', anchor: TR_TILE.UG, leash: 10, prefer: [] };

export const AGA_TALK: NpcStop = {
    npc: 'Aga',
    anchor: TR_TILE.AGA,
    leash: 10,
    prefer: ["So... how's your... um... love life?", "I've got to go."]
};

// Why: "Do you know where I can find Trollweiss?" is only offered from stage 6 to 29, and the sled question that follows is what sets 15.
export const TENZING_TALK: NpcStop = {
    npc: 'Tenzing',
    anchor: TR_TILE.TENZING,
    leash: 6,
    prefer: ['Do you know where I can find Trollweiss?', 'What would I need to make such a sled?']
};

// Why: one list serves every visit: "I need a sled!!" then "Yes." at 15, the remake at 22 ("I've lost my sled.") or 25 and over ("Can you make me another sled?").
// Why: after he makes the sled he loops a 3-option menu; "What else do I need?" then "See you!" is the way out.
export const DUNSTAN_TALK: NpcStop = {
    npc: 'Dunstan',
    anchor: TR_TILE.DUNSTAN,
    leash: 8,
    prefer: ['I need a sled!!', "I've lost my sled.", 'Can you make me another sled?', 'Yes.', 'What else do I need?', 'See you!']
};

export const ARRG_CHALLENGE = ['I am here to kill you!'];
