import Tile from '../../../../../geometry/Tile.js';
import type { NpcStop } from '../../exec/primitives.js';

export const MY_QUEST = 'In Search of the Myreque';

/** `%routequest`, from quest_routequest.constant and quest.constant's `^routequest_complete`. */
export const MY_STAGE = {
    NOT_STARTED: 0,
    STARTED: 5,
    SPOKE_BOATMAN: 10,
    BOATMAN_AGREED: 15,
    BOAT_REPAIRED: 20,
    ENTERED_HOLLOW: 25,
    FOUND_GUARD: 52,
    ANSWERED: 55,
    UNDERGROUND: 60,
    MET_VELIAF: 65,
    CUTSCENE: 70,
    AMBUSH: 80,
    SAVED: 85,
    TOLD_EXIT: 90,
    FOUND_WALL: 95,
    FOUND_EXIT: 97,
    SPOKE_STRANGER: 100,
    COMPLETE: 105
} as const;

/** The stalagmite's own gate (`route_stalagmite_cave_entrace`). */
export const MY_AGILITY = 25;
/** Cyreg's least pouch charges (`cyreg_take_to_myreque`). */
export const POUCH_MIN = 5;
// Why: each ghast that hunts the account in Mort Myre spends a charge (`druid_pouch_activate`), so the pouch leaves for Mort'ton with headroom over Cyreg's five.
export const POUCH_WANT = 11;
// Why: Cyreg takes three planks, but since the December 2026 content update he checks the pack for six ("I need three and you need three").
export const PLANKS = 6;
export const BOAT_FARE = 10;
/** Coins drawn when the pack is short of the fare. */
export const FARE_DRAW = 40;

export const MY_ID = {
    STEEL_LONGSWORD: 1295,
    STEEL_SWORD: 1281,
    STEEL_DAGGER: 1207,
    STEEL_MACE: 1424,
    STEEL_WARHAMMER: 1339,
    PLANK: 960,
    COINS: 995
} as const;

export const MY_NPC_ID = {
    CYREG: 1567,
    CURPILE: 1568,
    VELIAF: 1569,
    SANI: 1570,
    HAROLD: 1571,
    RADIGAD: 1572,
    POLMAFI: 1573,
    IVAN: 1574,
    HELLHOUND: 1575,
    /** `canafis_stranger`, the face Vanstrom wears for 50 ticks after another account talks to him past the ambush. */
    STRANGER: 1576,
    VANSTROM: 1577
} as const;

export const MY_LOC_ID = {
    /** `route_rowboat`, both boats. */
    BOAT: 5051,
    /** `freedomfighterentrancel`/`r`, Curpile's doors. */
    DOORS_L: 5060,
    DOORS_R: 5061,
    /** `freedomfighterundergroundentrancel`/`r`, the caves' doors out to the swamp. */
    CAVE_EXIT_L: 5056,
    CAVE_EXIT_R: 5057,
    STALAGMITE: 5050,
    /** `route_cavewalltunnel`, the hideout's tunnel on every level. */
    TUNNEL: 5046,
    /** `thrttavernbasementfalsewall`. */
    WALL: 5052,
    /** `thrttavernbasementladder`. */
    LADDER: 5054
} as const;

export const MY_LOC = {
    BOAT: 'Swamp Boaty',
    DOORS: 'Wooden doors',
    STALAGMITE: 'Stalagmite',
    TUNNEL: 'Cave entrance',
    WALL: 'Wall',
    LADDER: 'Ladder'
} as const;

/** `routequest_has_weapons`: the pack alone, so a wielded copy is a missing one. */
export const MY_WEAPONS: readonly { id: number; name: string; qty: number }[] = [
    { id: MY_ID.STEEL_LONGSWORD, name: 'Steel longsword', qty: 1 },
    { id: MY_ID.STEEL_SWORD, name: 'Steel sword', qty: 2 },
    { id: MY_ID.STEEL_DAGGER, name: 'Steel dagger', qty: 1 },
    { id: MY_ID.STEEL_MACE, name: 'Steel mace', qty: 1 },
    { id: MY_ID.STEEL_WARHAMMER, name: 'Steel warhammer', qty: 1 }
];

export const MY_TILE = {
    /** Vanstrom's seat in the Canifis inn. */
    VANSTROM: new Tile(3503, 3477, 0),
    CYREG: new Tile(3522, 3284, 0),
    BOAT: new Tile(3523, 3284, 0),
    HOLLOWS_BOAT: new Tile(3498, 3377, 0),
    /** `travel_to_hollow`'s landing, beside the Hollows' boat. */
    HOLLOWS_LANDING: new Tile(3498, 3380, 0),
    CURPILE: new Tile(3508, 3440, 0),
    DOORS: new Tile(3509, 3447, 0),
    /** Where Curpile's doors drop the account, beside the caves' own doors out. */
    CAVE_LANDING: new Tile(3500, 9811, 0),
    STALAGMITE: new Tile(3492, 9824, 0),
    /** The cave tile the stalagmite is squeezed from, and where the tunnel lands. */
    STALAGMITE_STAND: new Tile(3491, 9824, 0),
    /** The caves' own doors out to the swamp. */
    CAVE_EXIT: new Tile(3500, 9812, 0),
    /** North of the hideout's tunnel, where the stalagmite lands; the level is the room's copy. */
    ROOM_LANDING: new Tile(3505, 9832, 0),
    /** The hideout's tunnel, the same loc on every copy of the room. */
    TUNNEL: new Tile(3505, 9831, 0),
    WALL: new Tile(3480, 9837, 0),
    WALL_STAND: new Tile(3480, 9836, 0),
    LADDER: new Tile(3477, 9846, 0),
    /** Where the cutscene's end summons the hound. */
    HOUND: new Tile(3506, 9834, 0)
} as const;

/** Varrock's sword shop: the longsword, the swords and the dagger. */
export const SWORD_SHOP = { npc: 'Shop keeper', anchor: new Tile(3203, 3395, 0) };
export const FLYNN = { npc: 'Flynn', anchor: new Tile(2951, 3386, 0) };
/** Skulgrimen's Trade refuses an account without The Fremennik Trials. */
export const SKULGRIMEN = { npc: 'Skulgrimen', anchor: new Tile(2663, 3694, 0) };
export const FREMENNIK_TRIALS = 'The Fremennik Trials';

// Why: the content's own lines; each menu has its own one, so the order only matters where two of them share a menu.
export const VANSTROM_START: NpcStop = {
    npc: 'Vanstrom Klause',
    anchor: MY_TILE.VANSTROM,
    leash: 6,
    prefer: ['Perhaps I could help you out here.', "Yes, I'll do it!", 'Why do they need help? Are they in trouble?']
};

// Why: each of Cyreg's four pages repeats some lines of the last, so the later page's persuasion comes first and every page takes its own.
export const CYREG: NpcStop = {
    npc: 'Cyreg Paddlehorn',
    anchor: MY_TILE.CYREG,
    leash: 6,
    prefer: [
        "What kind of a man are you to say that you don't care?",
        "If you don't tell me, their deaths are on your head!",
        'Resourceful enough to get their own steel weapons?',
        "Well, I guess they'll just die without weapons.",
        'Give wooden planks to Cyreg.'
    ]
};

// Why: Curpile asks three of six questions at random, and no wrong option of any question is a right answer listed ahead of that question's own.
export const CURPILE: NpcStop = {
    npc: 'Curpile Fyod',
    anchor: MY_TILE.CURPILE,
    leash: 6,
    prefer: [
        "I've come to help the Myreque, I've brought weapons.",
        'Ivan Strom',
        'Veliaf Hurtz',
        'Polmafi Ferdygris',
        'Cyreg Paddlehorn',
        'Drakan',
        'Sani Piliu'
    ]
};

/** Veliaf before the ambush, on the hideout's level 3 copy. */
export const VELIAF: NpcStop = {
    npc: 'Veliaf Hurtz',
    anchor: new Tile(3506, 9838, 3),
    leash: 8,
    prefer: ['Ok, thanks.']
};

/** Veliaf after the ambush, on the level 0 copy. */
export const VELIAF_AFTER: NpcStop = { ...VELIAF, anchor: new Tile(3506, 9838, 0), prefer: [] };

export const EXIT_PICK = 'How do I get out of here?';
export const LEAVE_PICK = 'Ok, thanks.';
export const BOAT_PICK = "Yes, I'll pay ten gold.";

const member = (npc: string, x: number, z: number): NpcStop => ({ npc, anchor: new Tile(x, z, 3), leash: 8, prefer: [LEAVE_PICK] });

// Why: each one's introduction is a bit of a perm varp the client never sees, so all five are talked to every time; a second talk is harmless.
/** The five Veliaf asks to be introduced to, in a walk round the level 3 room. */
export const MEMBERS: readonly NpcStop[] = [
    member('Harold Evans', 3504, 9837),
    member('Sani Piliu', 3508, 9837),
    member('Radigad Ponfit', 3509, 9831),
    member('Polmafi Ferdygris', 3514, 9838),
    member('Ivan Strom', 3513, 9843)
];

interface Pos {
    x: number;
    z: number;
    level: number;
}

interface Rect {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
}

const inRect = (t: Pos, r: Rect): boolean => t.x >= r.minX && t.x <= r.maxX && t.z >= r.minZ && t.z <= r.maxZ;

// Why: the boxes are the collision pack's reach sets from each place's landing, so a tile in one is walkable only to that place.
const HOLLOWS: Rect = { minX: 3480, maxX: 3519, minZ: 3373, maxZ: 3428 };
const ROOM: Rect = { minX: 3500, maxX: 3516, minZ: 9827, maxZ: 9848 };
const CAVE: Rect = { minX: 3476, maxX: 3505, minZ: 9803, maxZ: 9836 };
const BASEMENT: Rect = { minX: 3469, maxX: 3489, minZ: 9837, maxZ: 9848 };

// Why: the swamp's mainland reaches into the Hollows' box along its west side, so the island starts at this x in each row z 3373..3428.
const HOLLOWS_WEST: readonly number[] = [
    3485, 3485, 3486, 3486, 3486, 3486, 3485, 3492, 3493, 3495,
    3495, 3495, 3481, 3481, 3480, 3481, 3482, 3482, 3482, 3482,
    3483, 3486, 3487, 3488, 3493, 3493, 3493, 3493, 3493, 3494,
    3484, 3482, 3482, 3482, 3482, 3482, 3481, 3482, 3484, 3488,
    3489, 3490, 3490, 3491, 3491, 3492, 3493, 3494, 3495, 3494,
    3495, 3497, 3498, 3499, 3497, 3497
];

export type MyPlace = 'surface' | 'hollows' | 'cave' | 'room' | 'basement';

/** Where the account stands, as the decision tells places apart. */
export function placeOf(t: Pos | null | undefined): MyPlace {
    if (!t) return 'surface';
    // Why: the hideout is one room copied on levels 0 to 3: level 3 before the ambush, level 0 after it.
    if (inRect(t, ROOM) && t.level <= 3) return 'room';
    if (t.level !== 0) return 'surface';
    if (inRect(t, CAVE)) return 'cave';
    if (inRect(t, BASEMENT)) return 'basement';
    if (inRect(t, HOLLOWS) && t.x >= HOLLOWS_WEST[t.z - HOLLOWS.minZ]!) return 'hollows';
    return 'surface';
}

/** A place no walk leaves: the Hollows, the caves, the hideout and the inn's basement. */
export function inMyrequePocket(t: Pos | null | undefined): boolean {
    return placeOf(t) !== 'surface';
}
