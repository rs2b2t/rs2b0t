import Tile from '../../../../../geometry/Tile.js';
import type { WorldTile } from '../../../../../adapter/ClientAdapter.js';
import type { DangerZoneRect } from '../../../../../event/webwalk/data/dangerZones.js';
import type { NpcStop } from '../../exec/primitives.js';

export const MM_QUEST = 'Monkey Madness';

// Why: `%mm_main` runs 0..10 and the journal is the only window onto it, so the module keeps its own stages, 100 apart, with a chapter's sub-progress as flags.

/** The module's stages, read off the journal (mm_journal.rs2). */
export const MM_STAGE = {
    NOT_STARTED: 0,
    SHIPYARD: 100,
    REPORT_NARNODE: 200,
    ORDERS: 300,
    DAERO_BRIEF: 400,
    HANGAR_INTRO: 500,
    REINIT: 600,
    FLY: 700,
    CRASH_ISLAND: 800,
    GARKOR: 900,
    ZOOKNOCK: 1000,
    ITEMS: 1100,
    DISGUISE: 1400,
    AWOWOGEI: 1500,
    ZOO: 1600,
    GARKOR_PLAN: 1700,
    DEMON: 1800,
    REPORT: 1900,
    REWARD: 2000,
    TRAINING: 2100,
    COMPLETE: 2200
} as const;

/** Journal sub-progress: Lumdo's beach on Crash Island, and Zooknock's struck lists in chapter 2. */
export const MM_FLAG = {
    LUMDO_MET: 'lumdoMet',
    LUMDO_REFUSED: 'lumdoRefused',
    GOLD: 'gold',
    MOULD: 'mould',
    DENTURES: 'dentures',
    AMULET_DONE: 'amuletDone',
    TALISMAN: 'talisman',
    REMAINS: 'remains'
} as const;

/** `quest_mm.obj` ids, and the common items the quest uses. */
export const MM_OBJ = {
    SEAL: 4004,
    ORDERS: 4005,
    DENTURES: 4006,
    ENCHANTED_BAR: 4007,
    MOULD: 4020,
    AMULET: 4021,
    AMULET_UNSTRUNG: 4022,
    TALISMAN: 4023,
    /** The Karamjan greegree, the one Zooknock makes from the talisman and the bones. */
    GREEGREE: 4031,
    BACKPACK_MONKEY: 4033,
    SIGIL: 4035,
    MONKEY_BONES: 3183,
    /** `reinitialisation_01`; piece n (1..24) is this plus 2(n-1). */
    PIECE_FIRST: 3904,
    GOLD_BAR: 2357,
    BALL_OF_WOOL: 1759,
    BANANA: 1963,
    ANTIPOISON: 2446,
    VIAL: 229,
    LAW_RUNE: 563,
    AIR_RUNE: 556,
    FIRE_RUNE: 554
} as const;

/** Every greegree (`mm_greegree` category): only the Karamjan one is the quest's disguise. */
export const MM_GREEGREES: readonly number[] = [4024, 4025, 4026, 4027, 4028, 4029, 4030, 4031];

export const MM_NPC = {
    DAERO: 1407,
    WAYDAR: 1408,
    GARKOR: 1411,
    LUMDO: 1419,
    WAYMOTTIN: 1424,
    ZOOKNOCK: 1425,
    CARANOCK: 1427,
    KRUK: 1441,
    /** `mm_elder_guard_2`, the one of the pair who talks. */
    ELDER_GUARD: 1462,
    MONKEY_CHILD: 1452,
    MONKEY_AUNT: 1454,
    ZOO_MONKEY: 1463,
    MONKEY_MINDER: 1469,
    JUNGLE_DEMON: 1472,
    JAIL_TREFAJI: 1431,
    JAIL_ABERAB: 1432,
    KARAMJA_MONKEY: 132
} as const;

export const MM_LOC = {
    CRATE_OVER_HOLE: 4714,
    DENTURE_CRATE: 4715,
    BANANA_CRATE: 4722,
    MOULD_CRATE: 4724,
    ROPE_EAST: 4728,
    ROPE_WEST: 4889,
    ROPE_TEMPLE: 4881,
    LADDER_DOWN: 4780,
    LADDER_UP: 4781,
    JAIL_DOOR: 4799,
    THRONE: 4771,
    CONTROL_PANEL: 4871,
    BUNKER_FLOOR: 4869,
    BUNKER_CORNER: 4870,
    FIREWALL: 4765,
    FIREWALL_DIAGONAL: 4766,
    BAMBOO_GATES: [4787, 4788] as readonly number[],
    TEMPLE_TRAPDOOR: 4879,
    TEMPLE_TRAPDOOR_OPEN: 4880,
    /** The arena's 4 trapdoors, shut then open (`loc_4735..4742`). */
    ARENA_TRAPDOORS: [[4735, 4739], [4736, 4740], [4737, 4741], [4738, 4742]] as readonly (readonly [number, number])[],
    CRACK: 4734,
    SHIPYARD_GATE: 2438,
    BRIDGE_LADDER: 4743,
    JUMP_SQUARE: 4745,
    /** The bearing banana trees of the monkey child's grove; 4754 is the picked-bare form. */
    BANANA_TREES: [4749, 4750, 4751, 4752, 4753] as readonly number[],
    LADDER_WEST_WATCHTOWER: 4775,
    LADDER_TOP_EAST_WATCHTOWER: 4776,
    LADDER_EAST_WATCHTOWER: 4774,
    LADDER_TOP_WEST_WATCHTOWER: 4777
} as const;

/** The reinitialisation panel's sliding puzzle (mm_puzzle.rs2): its interface, and its Move op. */
export const MM_PUZZLE = { COM: 11130, OP: 5 } as const;

export const MM_TILE = {
    narnode: new Tile(2466, 3497, 0),
    /** Daero at the Grand Tree's bar, on its first floor. */
    daeroBar: new Tile(2484, 3486, 1),
    daeroOldHangar: new Tile(2392, 9890, 0),
    controlPanel: new Tile(2394, 9883, 0),
    bunkerOld: new Tile(2398, 9871, 0),
    daeroNewHangar: new Tile(2648, 4514, 0),
    waydarNewHangar: new Tile(2648, 4519, 0),
    bunkerNew: new Tile(2654, 4495, 0),
    crashWaydar: new Tile(2897, 2727, 0),
    crashLumdo: new Tile(2891, 2724, 0),
    atollLumdo: new Tile(2803, 2707, 0),
    garkor: new Tile(2805, 2762, 0),
    dentureCrate: new Tile(2767, 2769, 0),
    /** East of the denture crate, outside the sleeping guard's zone. */
    dentureEastStand: new Tile(2768, 2769, 0),
    /** Open ground north of the warehouse, where the village walk to the warehouse ends. */
    dentureApproach: new Tile(2766, 2774, 0),
    holeCrate: new Tile(2769, 2765, 0),
    holeStand: new Tile(2769, 2764, 0),
    warehouseDoorstep: new Tile(2767, 2773, 0),
    warehouseInside: new Tile(2768, 2772, 0),
    mouldCrate: new Tile(2782, 9172, 0),
    bananaCrates: new Tile(2790, 9169, 0),
    ropeWest: new Tile(2764, 9165, 0),
    ropeEast: new Tile(2798, 9169, 0),
    ladderDown: new Tile(2763, 2703, 0),
    ladderUp: new Tile(2763, 9103, 0),
    zooknock: new Tile(2804, 9145, 0),
    templeTrapdoor: new Tile(2807, 2785, 0),
    templeTrapStand: new Tile(2806, 2785, 0),
    /** Outside the trapdoor guards' hunt, where the approach starts. */
    templeTrapStage: new Tile(2800, 2782, 0),
    templeRope: new Tile(2808, 9201, 0),
    jailDoor: new Tile(2771, 2795, 0),
    jailOut: new Tile(2771, 2797, 0),
    jailYardExit: new Tile(2765, 2796, 0),
    elderGuard: new Tile(2801, 2757, 0),
    /** The hall's tile against the talking guard's footprint, where he sets a monkey down. */
    hallDoorStand: new Tile(2802, 2759, 0),
    kruk: new Tile(2726, 2765, 0),
    throne: new Tile(2802, 2765, 0),
    child: new Tile(2743, 2795, 0),
    /** Out of the Aunt's and the posted archers' reach, by the grove. */
    childWait: new Tile(2746, 2800, 0),
    zooMinder: new Tile(2602, 3274, 0),
    /** Aemad's Adventuring Supplies, East Ardougne: balls of wool at 2 gp. */
    aemad: new Tile(2613, 3294, 0),
    zooCage: new Tile(2604, 3281, 0),
    arenaBelow: new Tile(2696, 9210, 0),
    crackStand: new Tile(2715, 9184, 0),
    bonzara: new Tile(2415, 9910, 0),
    karamjaMonkeys: new Tile(2920, 3022, 0),
    /** Three monkeys by the glider's landing, with no tribesman's spear within 20 tiles. */
    gliderMonkeys: new Tile(2951, 2970, 0),
    shipyardGateOut: new Tile(2944, 3041, 0),
    shipyardGate: new Tile(2945, 3041, 0),
    caranock: new Tile(2956, 3025, 0),
    ravineGateSouth: new Tile(2720, 2764, 0),
    ravineGateNorth: new Tile(2720, 2768, 0),
    ravineKnockout: new Tile(2721, 2758, 0),
    bridgeFoot: new Tile(2803, 2736, 0),
    bridgeWalk: new Tile(2803, 2729, 2),
    bridgeEnd: new Tile(2803, 2727, 2),
    westLadder: new Tile(2713, 2766, 0),
    eastLadderTop: new Tile(2729, 2766, 2),
    eastTowerStand: new Tile(2728, 2766, 2)
} as const;

type At = WorldTile | null | undefined;

function box(t: At, x0: number, x1: number, z0: number, z1: number): boolean {
    return t !== null && t !== undefined && t.x >= x0 && t.x <= x1 && t.z >= z0 && t.z <= z1;
}

/** The unpowered hangar under the Grand Tree, reached by Daero's blindfold. */
export function inHangarOld(t: At): boolean {
    return box(t, 2368, 2431, 9856, 9919) && t!.level === 0 && !inCrackCave(t);
}

// Why: it lies in the old hangar's map square with no floor between them, so the hangar's device is never reached from here.

/** The closed cave behind the arena's crack (mm_demon.rs2 `loc_4734`), left by a teleport or through Bonzara. */
export function inCrackCave(t: At): boolean {
    return box(t, 2410, 2421, 9904, 9916) && t!.level === 0;
}

/** The powered hangar the reinitialisation cutscene ends in. */
export function inHangarNew(t: At): boolean {
    return box(t, 2560, 2687, 4480, 4543) && t!.level === 0;
}

export function inHangar(t: At): boolean {
    return inHangarOld(t) || inHangarNew(t);
}

export function inCrashIsland(t: At): boolean {
    return box(t, 2880, 2943, 2688, 2751);
}

/** Ape Atoll on every level, the surface's watchtowers and bridge included. */
export function inAtoll(t: At): boolean {
    return box(t, 2688, 2815, 2688, 2815);
}

/** Under Ape Atoll: the trap dungeon, the warehouse cave, the temple basement and the arena. */
export function inAtollUnder(t: At): boolean {
    return box(t, 2688, 2815, 9088, 9215);
}

export function onAtoll(t: At): boolean {
    return inAtoll(t) || inAtollUnder(t);
}

export function inTrapDungeon(t: At): boolean {
    return inAtollUnder(t) && t!.z < 9152;
}

/** The Jungle Demon's arena, which the sigil teleports to. */
export function inArena(t: At): boolean {
    return box(t, 2688, 2751, 9152, 9215) && t!.level === 1;
}

/** The arena's level-0 caves, left by the crack. */
export function inArenaBelow(t: At): boolean {
    return box(t, 2688, 2751, 9152, 9215) && t!.level === 0;
}

export function inWarehouseCave(t: At): boolean {
    return box(t, 2752, 2815, 9152, 9179) && t!.level === 0;
}

export function inTempleBasement(t: At): boolean {
    return box(t, 2752, 2815, 9180, 9215);
}

/** The warehouse's sleeping guard wakes the named guards for any human here (`mm_sleeping_monkey_guard`). */
export const SLEEPING_GUARD_ZONE: DangerZoneRect = { minX: 2762, maxX: 2767, minZ: 2767, maxZ: 2772, level: 0 };

export function inSleepingGuardZone(t: At): boolean {
    return box(t, 2762, 2767, 2767, 2772) && t!.level === 0;
}

/** The eastern warehouse's floor outside the sleeping guard's zone. */
export function inWarehouseEast(t: At): boolean {
    return box(t, 2759, 2770, 2764, 2772) && t!.level === 0 && (t!.x >= 2768 || t!.z <= 2766) && !inSleepingGuardZone(t);
}

/** The 2 Elder Guards' footprints (size 2, south-west tiles 2798,2760 and 2801,2757); the collision pack does not see them. */
export const ELDER_GUARD_ZONES: readonly DangerZoneRect[] = [
    { minX: 2798, maxX: 2799, minZ: 2760, maxZ: 2761, level: 0 },
    { minX: 2801, maxX: 2802, minZ: 2757, maxZ: 2758, level: 0 }
];

/** Awowogei's hall, which no walk enters or leaves: rows of `{z, x0, x1}`. */
const THRONE_HALL: readonly (readonly [number, number, number])[] = [
    [2766, 2800, 2805], [2765, 2796, 2798], [2765, 2800, 2805], [2764, 2796, 2798], [2764, 2800, 2805],
    [2763, 2796, 2804], [2762, 2798, 2804], [2761, 2800, 2804], [2760, 2800, 2804], [2759, 2800, 2804]
];

export function inThroneHall(t: At): boolean {
    return t !== null && t !== undefined && t.level === 0 && THRONE_HALL.some(([z, x0, x1]) => t.z === z && t.x >= x0 && t.x <= x1);
}

export function inJail(t: At): boolean {
    return box(t, 2766, 2776, 2793, 2802) && t!.level === 0;
}

export interface JailCell {
    name: string;
    contains(t: WorldTile): boolean;
    /** Only the knock-out cell's door takes a pick (`mm_jail_door_unpickable` on the rest). */
    pickable: boolean;
}

export const JAIL_CELLS: readonly JailCell[] = [
    { name: 'the knock-out cell', contains: t => box(t, 2770, 2776, 2793, 2795), pickable: true },
    { name: 'the first side cell', contains: t => box(t, 2774, 2776, 2796, 2797), pickable: false },
    { name: 'the second side cell', contains: t => box(t, 2774, 2776, 2798, 2799), pickable: false },
    { name: 'the third side cell', contains: t => box(t, 2774, 2776, 2800, 2802), pickable: false }
];

export function jailCellAt(t: At): JailCell | null {
    if (!t || t.level !== 0) return null;
    return JAIL_CELLS.find(cell => cell.contains(t)) ?? null;
}

/** The minder's 4 cage zones in Ardougne zoo. */
export function inZooCage(t: At): boolean {
    return t !== null && t !== undefined && t.level === 0
        && (box(t, 2598, 2600, 3274, 3277) || box(t, 2598, 2600, 3276, 3278) || box(t, 2600, 2604, 3276, 3282) || box(t, 2605, 2606, 3276, 3281));
}

// Why: the ravine's bamboo gate and the one-way bridge split the atoll; no walk crosses between Lumdo's beach and the village.

/** The atoll's south, Lumdo's beach side of the divide. */
export function inAtollSouth(t: At): boolean {
    return inAtoll(t) && (t!.z <= 2730 || (t!.x <= 2735 && t!.z <= 2765));
}

/** The atoll's ground floor north of the divide: the village. */
export function inVillage(t: At): boolean {
    return inAtoll(t) && t!.level === 0 && !inAtollSouth(t);
}

/** Kruk's fenced trail east of the bamboo gate, which only the watchtowers' walkway reaches. */
export function inKrukPocket(t: At): boolean {
    return box(t, 2726, 2765, 2723, 2769) && t!.level === 0;
}

export function inGarden(t: At): boolean {
    return box(t, 2740, 2746, 2792, 2798) && t!.level === 0;
}

/** The temple's ground round the trapdoor, where its gorilla guards hunt. */
export function inTrapdoorBox(t: At): boolean {
    return box(t, 2794, 2812, 2774, 2796) && t!.level === 0;
}

/** Inside the shipyard's gate (quest_grandtree.rs2 `_shipyard_gate`), the gate's own tile included. */
export function inShipyard(t: At): boolean {
    return t !== null && t !== undefined && t.level === 0 && t.x <= 3010 && t.z >= 3010 && t.z <= 3070
        && (t.x >= 2946 || (t.x === 2945 && t.z >= 3034 && t.z <= 3046));
}

export function inKaramja(t: At): boolean {
    return t !== null && t !== undefined && t.level === 0 && t.x >= 2850 && t.x <= 3010 && t.z >= 2880 && t.z <= 3200;
}

/** Everywhere the quest takes the account that no walk leaves. */
export function inAway(t: At): boolean {
    return inHangar(t) || inCrackCave(t) || inCrashIsland(t) || onAtoll(t);
}

// Why: every pick is a substring of the menu's own text (mm_*.rs2), and a menu none matches is left rather than guessed at.

export const NARNODE: NpcStop = { npc: 'King Narnode Shareen', anchor: MM_TILE.narnode, leash: 6, prefer: ["I'll be back later."] };
export const NARNODE_START: NpcStop = { ...NARNODE, prefer: ['Yes'] };
// Why: the menu loops, so "I'll be back later." ends it; the lost-seal line is offered only while no seal is held, worn or banked.
export const NARNODE_SEAL: NpcStop = { ...NARNODE, prefer: ["I've lost my copy of the Royal Seal...", "I'll be back later."] };
export const CARANOCK: NpcStop = { npc: 'G.L.O. Caranock', anchor: MM_TILE.caranock, leash: 8, prefer: [] };
export const DAERO_BAR: NpcStop = { npc: 'Daero', anchor: MM_TILE.daeroBar, leash: 8, prefer: ['Yes'] };
export const DAERO_OLD: NpcStop = { npc: 'Daero', anchor: MM_TILE.daeroOldHangar, leash: 10, prefer: [] };
export const DAERO_NEW: NpcStop = { npc: 'Daero', anchor: MM_TILE.daeroNewHangar, leash: 10, prefer: [] };
export const WAYDAR_HANGAR: NpcStop = { npc: 'Waydar', anchor: MM_TILE.waydarNewHangar, leash: 10, prefer: ['Yes'] };
// Why: before Lumdo refuses, Waydar's menu holds only "Can you take me back to your kingdom?" of use, which flies the account home, so that menu is left unanswered.
export const WAYDAR_CRASH: NpcStop = { npc: 'Waydar', anchor: MM_TILE.crashWaydar, leash: 10, prefer: ['I cannot convince Lumdo to take us to the island...'] };
export const WAYDAR_HOME: NpcStop = { ...WAYDAR_CRASH, prefer: ['I need to return to your kingdom.', 'Can you take me back to your kingdom?'] };
export const LUMDO_CRASH: NpcStop = { npc: 'Lumdo', anchor: MM_TILE.crashLumdo, leash: 10, prefer: ['Can you take me back to Ape Atoll?'] };
export const LUMDO_ATOLL: NpcStop = { npc: 'Lumdo', anchor: MM_TILE.atollLumdo, leash: 10, prefer: [] };
/** Waydar, Lumdo, Waydar, Lumdo: from any `%mm_waydar`/`%mm_lumdo` one round reaches the atoll (mm_waydar.rs2, mm_lumdo.rs2). */
export const CRASH_ROUND: readonly NpcStop[] = [WAYDAR_CRASH, LUMDO_CRASH, WAYDAR_CRASH, LUMDO_CRASH];
export const GARKOR: NpcStop = { npc: 'Garkor', anchor: MM_TILE.garkor, leash: 8, prefer: ['What should I do now?'] };
export const ZOOKNOCK: NpcStop = { npc: 'Zooknock', anchor: MM_TILE.zooknock, leash: 8, prefer: ['What do we need for the monkey amulet?', "I'll be back later."] };
// Why: `zooknock_amuletlost` resets every part he holds, so it is only ever asked once the pack, the body and the bank hold none of the amulet's work.
// Why: told once, he collects for it and offers his list of parts in the line's place; the list ends the talk, and the parts go over all the same.
export const ZOOKNOCK_LOST: NpcStop = {
    ...ZOOKNOCK, prefer: ["I've lost the monkey amulet...", 'Yes', 'What do we need for the monkey amulet?', "I'll be back later."]
};
export const ZOOKNOCK_ANOTHER: NpcStop = {
    ...ZOOKNOCK, prefer: ['Can you make another monkey talisman?', 'Yes', 'What do we need for the monkey talisman?', "I'll be back later."]
};
export const WAYMOTTIN: NpcStop = { npc: 'Waymottin', anchor: MM_TILE.zooknock, leash: 8, prefer: [] };
export const CHILD_BORROW = 'Wow - can I borrow it?';
export const CHILD_HOW = 'How are you today?';
export const CHILD_LOST = "I've lost that toy you gave me...";
const CHILD_LINES = ["Well I'll be a monkey's uncle!", 'How many bananas did Aunty want?', CHILD_BORROW, 'Ok, I promise!'];
export const CHILD: NpcStop = { npc: 'Monkey Child', anchor: MM_TILE.child, leash: 8, prefer: [...CHILD_LINES, CHILD_HOW] };
export const CHILD_TOY_LOST: NpcStop = { ...CHILD, prefer: [...CHILD_LINES, CHILD_LOST] };
export const ELDER_GUARD: NpcStop = { npc: 'Elder Guard', anchor: MM_TILE.elderGuard, leash: 6, prefer: [] };
export const KRUK: NpcStop = { npc: 'Kruk', anchor: MM_TILE.kruk, leash: 8, prefer: [] };
export const MINDER: NpcStop = { npc: 'Monkey Minder', anchor: MM_TILE.zooMinder, leash: 8, prefer: [] };
export const ZOO_MONKEY: NpcStop = { npc: 'Monkey', anchor: MM_TILE.zooCage, leash: 6, prefer: [] };
/** Out of the crack's cave to Ape Atoll, north of the divide (mm_demon.rs2 `mm_bonzara`). */
export const BONZARA: NpcStop = { npc: 'Bonzara', anchor: MM_TILE.bonzara, leash: 6, prefer: ['Yes'] };

/** Daero's briefing topics, each opened once before "Leave..." is offered (mm_daero.rs2 `daero_p4_menu`). */
export const DAERO_TOPICS = ['Talk about the journey...', 'Talk about the 10th squad...', 'Talk about Caranock...'];
export const DAERO_LEAVE = ['Leave...', 'Who is it?'];
export const DAERO_BACK = 'Return to previous menu';

/** Piece obj id to its solved slot: piece n in slot n-1, the gap last (mm_puzzle.rs2 `init_reinit_puzzle`). */
export const REINIT_PIECE_SLOT: Record<number, number> = Object.fromEntries(
    Array.from({ length: 24 }, (_, i) => [MM_OBJ.PIECE_FIRST + 2 * i, i])
);
