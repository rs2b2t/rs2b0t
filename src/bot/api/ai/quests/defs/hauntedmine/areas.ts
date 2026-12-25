import type { WorldTile } from '../../../../../adapter/ClientAdapter.js';
import Tile from '../../../../../geometry/Tile.js';
import type { NpcStop } from '../../exec/primitives.js';

// Haunted Mine, checked against content quests/quest_hauntedmine: zealot, hauntedmine_locs, _lift, _points, _fungus, _darkstairs,
// _boss_ghost, _crystals and _journal (.rs2), its configs and the maps m53_50, m53_150, m42_69..m43_71.

export const HM_QUEST = 'Haunted Mine';

/** `%hauntedmine` (hauntedmine.constant); the journal reads 8 as 7. */
export const HM_STAGE = {
    NOT_STARTED: 0,
    STARTED: 1,
    TUNNEL: 3,
    LIFT_FOUND: 4,
    LIFT_USED: 5,
    DARK_STAIRS: 6,
    LIGHT_STAIRS: 7,
    BOSS_FOUND: 8,
    BOSS_DEFEATED: 9,
    REWARD_DOOR: 10,
    COMPLETE: 11
} as const;

export const HM_LEVEL = {
    AGILITY: 15,
    CRAFTING: 35,
    /** Protect from Missiles: the pickaxe's 15 becomes 10. */
    PROTECT: 40
} as const;

export const HM_ID = {
    ZEALOT_KEY: 4078,
    MINE_KEY: 4077,
    FUNGUS: 4075,
    SHARD: 4082,
    SALVE: 4081,
    CHISEL: 1755,
    BALL_OF_WOOL: 1759,
    AIR_RUNE: 556,
    WATER_RUNE: 555,
    EARTH_RUNE: 557,
    FIRE_RUNE: 554,
    MIND_RUNE: 558,
    CHAOS_RUNE: 562,
    DEATH_RUNE: 560,
    LAW_RUNE: 563,
    COINS: 995
} as const;

export const HM_NPC = {
    ZEALOT: 1528,
    TREUS: 1540,
    /** Between two corners: no ops. */
    TREUS_FADED: 1541,
    /** "Innocent looking key": Take is op 1. */
    BOSS_KEY: 1543,
    TRACK_CART: 1545,
    LANE_CART: 1548
} as const;

/** The third level's four patrolling carts, all blockwalk. */
export const HM_THIRD_LEVEL_CARTS: readonly number[] = [HM_NPC.TRACK_CART, 1546, 1547, HM_NPC.LANE_CART];

/** The room's machinery npcs that block a cast's sight (blockwalk all): the boss carts and the cranes. */
export const HM_ROOM_BLOCKERS: readonly number[] = [1542, 1544];

export const HM_LOC = {
    RIDGE_CART: 4918,
    TUNNEL: 4913,
    BACK1: 4914,
    BACK2: 4915,
    TUNNEL_IN: 4920,
    BACK1_IN: 4921,
    BACK2_IN: 4922,
    HALL_EXIT: 4923,
    VALVE: 4924,
    LARGE_CRYSTALS: 4928,
    FUNGUS: 4932,
    FUNGUS2: 4933,
    LIFT_BACK: 4940,
    LIFT_FLOODED: 4942,
    POINTS: 4949,
    BOSS_DOOR: 4962,
    REWARD_DOOR: 4963,
    LADDER_TOP: 4965,
    LADDER: 4966,
    LADDER_TOP_E: 4967,
    LADDER_W: 4968,
    LADDER_TOP_SW: 4969,
    LADDER_NE: 4970,
    DARK_TOP: 4971,
    DARK_BOTTOM: 4972,
    LIGHT_BOTTOM: 4973,
    PUZZLE_CART: 4974,
    CHISEL_CRATE: 4975
} as const;

export const HM_TILE = {
    ZEALOT: new Tile(3444, 3258, 0),
    ZEALOT_STAND: new Tile(3444, 3257, 0),
    VARROCK_BANK: new Tile(3253, 3420, 0),
    VALVE: new Tile(2808, 4496, 0),
    /** The last corner on the way from the valve to the lift before the square that sets the mischievous ghost off. */
    LIFT_DASH: new Tile(2806, 4516, 0),
    FUNGUS_CAVE: new Tile(2785, 4491, 0),
    POINTS: new Tile(2769, 4522, 0),
    CART_START: new Tile(2778, 4506, 0),
    CART_END: new Tile(2774, 4537, 0),
    CHISEL_CRATE: new Tile(2803, 4491, 0),
    /** The one open side of the key's crate (2788,4455). */
    KEY_STAND: new Tile(2788, 4454, 0),
    DOOR_STAND: new Tile(2798, 4453, 0),
    LARGE_CRYSTALS: new Tile(2788, 4428, 0)
} as const;

/** Every menu of the Zealot's talk: an allegiance that leads to his quest, the quest, the question that sets the pocket's bit, the way in, goodbye. */
export const ZEALOT: NpcStop = {
    npc: 'Zealot',
    anchor: HM_TILE.ZEALOT_STAND,
    leash: 8,
    // Why: the history is ten pages and runs a camera; the default lull ends the drive between them.
    gapMs: 4000,
    prefer: [
        'I follow the path of Saradomin.', 'I come seeking challenges and quests.', 'What quest is that then?',
        'Is there any other way into the mines?', 'Where is the second entrance to the mines?', 'I must be going now.',
        'Can you explain the history of these mines again?'
    ]
};

export function cheb(a: WorldTile, b: WorldTile): number {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
}

const at = (x: number, z: number): Tile => new Tile(x, z, 0);

// --- Where the account is ---------------------------------------------------------------------------------------------------------

/** Map squares (x>>6, z>>6) under the ridge. */
const MINE_SQUARES = new Set(['53,150', '43,71', '42,70', '43,70', '42,69', '42,71', '43,69']);

export function inMine(t: WorldTile): boolean {
    return t.level === 0 && MINE_SQUARES.has(`${t.x >> 6},${t.z >> 6}`);
}

/** m43_69: Treus Dayth's room, the halls either side of it and the crystals. */
export function onBossLevel(t: WorldTile): boolean {
    return t.level === 0 && t.x >> 6 === 43 && t.z >> 6 === 69;
}

/** m42_70, both halves of the third level. */
export function onThirdLevel(t: WorldTile): boolean {
    return t.level === 0 && t.x >> 6 === 42 && t.z >> 6 === 70;
}

type Span = readonly [z: number, x0: number, x1: number];

// Why: both pockets are walled in on the ridge's surface; their rows are the collision reach sets, so the walker never plans a route out.
const BEYOND_CART: readonly Span[] = [[3232, 3441, 3443], [3233, 3441, 3443], [3234, 3442, 3442], [3235, 3441, 3443], [3236, 3443, 3444]];
const BACK_YARD: readonly Span[] = [
    [3221, 3426, 3428], [3222, 3426, 3428], [3223, 3426, 3427], [3224, 3425, 3426], [3225, 3425, 3428], [3226, 3425, 3427], [3227, 3424, 3427],
    [3228, 3424, 3427], [3229, 3424, 3427], [3230, 3424, 3427], [3231, 3425, 3427], [3232, 3426, 3427], [3233, 3426, 3429], [3234, 3426, 3432],
    [3235, 3427, 3433], [3236, 3427, 3434], [3237, 3427, 3433], [3238, 3426, 3433], [3239, 3426, 3432], [3240, 3426, 3431], [3241, 3426, 3430],
    [3242, 3425, 3429], [3243, 3424, 3429], [3244, 3424, 3429], [3245, 3424, 3429], [3246, 3425, 3429], [3247, 3426, 3429], [3248, 3426, 3428],
    [3249, 3426, 3428], [3250, 3426, 3432], [3251, 3425, 3432], [3252, 3425, 3434], [3253, 3425, 3433], [3254, 3425, 3433], [3255, 3425, 3432],
    [3256, 3424, 3432], [3257, 3424, 3432], [3258, 3424, 3432], [3259, 3424, 3431], [3260, 3424, 3430], [3261, 3424, 3428], [3262, 3425, 3425]
];

function inSpans(spans: readonly Span[], t: WorldTile): boolean {
    return t.level === 0 && spans.some(([z, x0, x1]) => t.z === z && t.x >= x0 && t.x <= x1);
}

export type HmPlace = 'outside' | 'beyond' | 'yard' | 'mine';

export function placeOf(t: WorldTile): HmPlace {
    if (inMine(t)) return 'mine';
    if (inSpans(BEYOND_CART, t)) return 'beyond';
    if (inSpans(BACK_YARD, t)) return 'yard';
    return 'outside';
}

/** A tile no ordinary walk leaves: the mine and the ridge's two pockets. */
export function inHauntedPocket(t: WorldTile | null | undefined): boolean {
    return !!t && placeOf(t) !== 'outside';
}

// --- The pockets and their joins --------------------------------------------------------------------------------------------------

export type PocketName =
    | 'outside' | 'beyond' | 'yard' | 'upperA' | 'upperB' | 'mid1A' | 'mid1B' | 'hall' | 'mid2A' | 'mid2B'
    | 'lowW1' | 'lowEnd' | 'lowFungus' | 'lowLift' | 'flooded' | 'dark1' | 'dark2' | 'bossWest' | 'bossEast' | 'bossRoom' | 'crystals';

/** Each pocket's landmark: a tile of it no other pocket's ground reaches. */
export const POCKETS: readonly { name: PocketName; mark: Tile }[] = [
    { name: 'beyond', mark: at(3441, 3232) }, { name: 'yard', mark: at(3428, 3225) },
    { name: 'upperA', mark: at(3436, 9637) }, { name: 'upperB', mark: at(3409, 9623) },
    { name: 'mid1A', mark: at(2773, 4578) }, { name: 'mid1B', mark: at(2782, 4570) }, { name: 'hall', mark: at(2792, 4592) },
    { name: 'mid2A', mark: at(2733, 4534) }, { name: 'mid2B', mark: at(2734, 4502) },
    { name: 'lowW1', mark: at(2761, 4497) }, { name: 'lowEnd', mark: at(2774, 4539) }, { name: 'lowFungus', mark: at(2789, 4487) },
    { name: 'lowLift', mark: at(2807, 4493) }, { name: 'flooded', mark: at(2725, 4452) },
    { name: 'dark1', mark: at(2712, 4593) }, { name: 'dark2', mark: at(2730, 4563) },
    { name: 'bossWest', mark: at(2758, 4454) }, { name: 'bossEast', mark: at(2811, 4454) }, { name: 'bossRoom', mark: at(2788, 4450) },
    { name: 'crystals', mark: at(2772, 4449) }
];

/** One join: the loc by id and tile, its op and the tile it is worked from. */
export interface HmEdge {
    from: PocketName;
    to: PocketName;
    loc: number;
    at: Tile;
    op: string;
    /** Absent: the server's own approach. */
    stand?: Tile;
    /** An object the join wants in the pack. */
    needs?: number;
    /** Worked from where the account stands, without the stand walk. */
    direct?: boolean;
}

export const EDGES: readonly HmEdge[] = [
    { from: 'outside', to: 'beyond', loc: HM_LOC.RIDGE_CART, at: at(3445, 3236), op: 'Climb over', stand: at(3446, 3236) },
    { from: 'beyond', to: 'outside', loc: HM_LOC.RIDGE_CART, at: at(3445, 3236), op: 'Climb over', stand: at(3444, 3236) },
    { from: 'beyond', to: 'upperA', loc: HM_LOC.TUNNEL, at: at(3440, 3232), op: 'Crawl down', stand: at(3441, 3232) },
    { from: 'upperA', to: 'beyond', loc: HM_LOC.TUNNEL_IN, at: at(3437, 9637), op: 'Crawl through', stand: at(3436, 9637) },
    { from: 'upperA', to: 'yard', loc: HM_LOC.BACK1_IN, at: at(3404, 9631), op: 'Crawl through', stand: at(3405, 9631) },
    { from: 'yard', to: 'upperA', loc: HM_LOC.BACK1, at: at(3430, 3233), op: 'Crawl down', stand: at(3429, 3233) },
    { from: 'yard', to: 'upperB', loc: HM_LOC.BACK2, at: at(3429, 3225), op: 'Crawl down', stand: at(3428, 3225) },
    { from: 'upperB', to: 'yard', loc: HM_LOC.BACK2_IN, at: at(3408, 9623), op: 'Crawl through', stand: at(3409, 9623) },
    { from: 'upperA', to: 'mid1A', loc: HM_LOC.LADDER_TOP, at: at(3413, 9633), op: 'Climb-down', stand: at(3413, 9634) },
    { from: 'mid1A', to: 'upperA', loc: HM_LOC.LADDER, at: at(2773, 4577), op: 'Climb-up', stand: at(2773, 4578) },
    { from: 'upperB', to: 'mid1B', loc: HM_LOC.LADDER_TOP, at: at(3422, 9625), op: 'Climb-down', stand: at(3422, 9624) },
    { from: 'mid1B', to: 'upperB', loc: HM_LOC.LADDER, at: at(2782, 4569), op: 'Climb-up', stand: at(2782, 4570) },
    { from: 'mid1A', to: 'mid2A', loc: HM_LOC.LADDER_TOP_SW, at: at(2797, 4599), op: 'Climb-down', stand: at(2797, 4598) },
    { from: 'mid2A', to: 'mid1A', loc: HM_LOC.LADDER_NE, at: at(2733, 4535), op: 'Climb-up', stand: at(2733, 4534) },
    { from: 'mid1B', to: 'mid2B', loc: HM_LOC.LADDER_TOP_SW, at: at(2798, 4567), op: 'Climb-down', stand: at(2798, 4568) },
    { from: 'mid2B', to: 'mid1B', loc: HM_LOC.LADDER_NE, at: at(2734, 4503), op: 'Climb-up', stand: at(2734, 4502) },
    { from: 'mid2A', to: 'lowEnd', loc: HM_LOC.LADDER_TOP_E, at: at(2710, 4540), op: 'Climb-down', stand: at(2710, 4539) },
    { from: 'mid2A', to: 'lowLift', loc: HM_LOC.LADDER_TOP_E, at: at(2732, 4529), op: 'Climb-down', stand: at(2732, 4528) },
    { from: 'mid2B', to: 'lowFungus', loc: HM_LOC.LADDER_TOP_E, at: at(2725, 4486), op: 'Climb-down', stand: at(2725, 4487) },
    { from: 'lowEnd', to: 'mid2A', loc: HM_LOC.LADDER_W, at: at(2774, 4540), op: 'Climb-up', stand: at(2774, 4539) },
    { from: 'lowLift', to: 'mid2A', loc: HM_LOC.LADDER_W, at: at(2796, 4529), op: 'Climb-up', stand: at(2796, 4528) },
    { from: 'lowFungus', to: 'mid2B', loc: HM_LOC.LADDER_W, at: at(2789, 4486), op: 'Climb-up', stand: at(2789, 4487) },
    { from: 'lowW1', to: 'mid2A', loc: HM_LOC.LADDER_W, at: at(2760, 4497), op: 'Climb-up', stand: at(2761, 4497) },
    { from: 'hall', to: 'outside', loc: HM_LOC.HALL_EXIT, at: at(2790, 4589), op: 'Walk-up' },
    { from: 'lowLift', to: 'flooded', loc: HM_LOC.LIFT_BACK, at: at(2808, 4493), op: 'Go down in', stand: at(2807, 4493) },
    // Why: `aploc1` works the flooded lift from up to four tiles off, so it is worked from where the account stands.
    { from: 'flooded', to: 'lowLift', loc: HM_LOC.LIFT_FLOODED, at: at(2726, 4456), op: 'Go up in', stand: at(2725, 4452), direct: true },
    { from: 'flooded', to: 'bossEast', loc: HM_LOC.DARK_TOP, at: at(2746, 4436), op: 'Walk-down', stand: at(2750, 4436) },
    { from: 'flooded', to: 'bossWest', loc: HM_LOC.DARK_TOP, at: at(2692, 4436), op: 'Walk-down', stand: at(2691, 4438) },
    { from: 'dark1', to: 'flooded', loc: HM_LOC.DARK_BOTTOM, at: at(2709, 4591), op: 'Walk-up' },
    { from: 'dark2', to: 'flooded', loc: HM_LOC.DARK_BOTTOM, at: at(2731, 4561), op: 'Walk-up' },
    { from: 'bossEast', to: 'flooded', loc: HM_LOC.LIGHT_BOTTOM, at: at(2812, 4452), op: 'Walk-up', stand: at(2811, 4454) },
    { from: 'bossWest', to: 'flooded', loc: HM_LOC.LIGHT_BOTTOM, at: at(2755, 4452), op: 'Walk-up', stand: at(2758, 4454) },
    { from: 'bossEast', to: 'bossRoom', loc: HM_LOC.BOSS_DOOR, at: at(2799, 4453), op: 'Open', stand: at(2799, 4453) },
    { from: 'bossRoom', to: 'bossEast', loc: HM_LOC.BOSS_DOOR, at: at(2799, 4453), op: 'Open', stand: at(2798, 4453) },
    // Why: the double door opens only with the Crystal-mine key in the pack, every time ("This door appears to be locked.").
    { from: 'bossWest', to: 'crystals', loc: HM_LOC.REWARD_DOOR, at: at(2773, 4450), op: 'Open', stand: at(2773, 4450), needs: HM_ID.MINE_KEY },
    { from: 'crystals', to: 'bossWest', loc: HM_LOC.REWARD_DOOR, at: at(2773, 4450), op: 'Open', stand: at(2773, 4449) }
];

/** The shortest run of joins from one pocket to another that `allow` lets through; [] when none or already there. */
export function route(from: PocketName, to: PocketName, allow: (e: HmEdge) => boolean = () => true): HmEdge[] {
    if (from === to) return [];
    const seen = new Set<PocketName>([from]);
    const queue: { at: PocketName; path: HmEdge[] }[] = [{ at: from, path: [] }];
    for (let head = 0; head < queue.length; head++) {
        const node = queue[head];
        for (const e of EDGES) {
            if (e.from !== node.at || seen.has(e.to) || !allow(e)) continue;
            const path = [...node.path, e];
            if (e.to === to) return path;
            seen.add(e.to);
            queue.push({ at: e.to, path });
        }
    }
    return [];
}

// --- The points puzzle ------------------------------------------------------------------------------------------------------------

/** Lever n toggles bit n of `%hauntedmine_bits`; the settings draw each set as a model on `hauntedmine_controls:com_(209+n-1)`. */
export interface HmLever {
    letter: string;
    bit: number;
    loc: number;
    at: Tile;
    comId: number;
    /** The settings draw this set mirrored: its models are one more. */
    mirror?: boolean;
    /** The cart's way to its end wants the bit set. */
    wantSet?: boolean;
    /** START's script reads the bit on that way. */
    matters?: boolean;
}

const COM = (n: number): number => 11486 + n;

// Why: hauntedmine_points.rs2 sends the cart to its end (animate_success) only with B and A set and C, D and J clear; E, I and K are read only on ways that sink it.
export const LEVERS: readonly HmLever[] = [
    { letter: 'B', bit: 1, loc: 4950, at: at(2785, 4517), comId: COM(209), wantSet: true, matters: true },
    { letter: 'A', bit: 2, loc: 4951, at: at(2784, 4517), comId: COM(210), wantSet: true, matters: true },
    { letter: 'C', bit: 3, loc: 4952, at: at(2786, 4517), comId: COM(211), mirror: true, matters: true },
    { letter: 'D', bit: 4, loc: 4953, at: at(2786, 4515), comId: COM(212), matters: true },
    { letter: 'E', bit: 5, loc: 4954, at: at(2785, 4515), comId: COM(213) },
    { letter: 'I', bit: 6, loc: 4955, at: at(2768, 4533), comId: COM(214), mirror: true },
    { letter: 'J', bit: 7, loc: 4956, at: at(2769, 4533), comId: COM(215), mirror: true, matters: true },
    { letter: 'K', bit: 8, loc: 4957, at: at(2770, 4533), comId: COM(216) }
];

export const CONTROLS = {
    ROOT: 11485,
    START: COM(222),
    /** The layer the cart at its end shows; START hides every ending first. */
    SUCCESS: COM(260)
} as const;

/** `^hauntedmine_track_points_offset`: a clear bit's model; a set one is two less, and a mirrored set draws one more. */
const POINTS_MODEL = 4914;

/** The lever's bit from the model its points show; null for a model the settings never draw. */
export function leverBit(lever: HmLever, model: number | null): boolean | null {
    const clear = POINTS_MODEL + (lever.mirror ? 1 : 0);
    if (model === clear) return false;
    if (model === clear - 2) return true;
    return null;
}

/** The levers whose bit stands wrong for the cart's way to its end. */
export function leversToPull(bits: ReadonlyMap<number, boolean>): HmLever[] {
    return LEVERS.filter(l => l.matters && (bits.get(l.bit) ?? false) !== (l.wantSet ?? false));
}

// --- The third level's carts ------------------------------------------------------------------------------------------------------

export type CartHeading = 'still' | 'north' | 'south';

export function headingOf(last: WorldTile | null, now: WorldTile | null): CartHeading {
    if (!last || !now || now.z === last.z) return 'still';
    return now.z > last.z ? 'north' : 'south';
}

// Why: the lift ladder's lane (cart 1548 on x 2739, z 4528..4531) is the only walk between the lift side's ladder and the ladder up; walked like open ground the cart shoves an account the length of it, a hit every other tick.
export const LANE = {
    X: 2739,
    SOUTH_Z: 4528,
    NORTH_Z: 4531,
    /** Beside the lane's south end, a tile the cart never looks at. */
    SOUTH_WAIT: at(2738, 4527),
    /** Past the lane's north end. */
    NORTH_WAIT: at(2740, 4532),
    /** Beside the south end, and never looked at: the north crossing's first leg ends here. */
    SAFE_MID: at(2738, 4529)
} as const;

export function onLane(t: WorldTile): boolean {
    return t.level === 0 && t.x === LANE.X && t.z >= LANE.SOUTH_Z && t.z <= LANE.NORTH_Z;
}

/** A tile the lane's cart shoves from: the lane and 2738,4528, which it looks at while it waits at the south end. */
export function laneHit(t: WorldTile): boolean {
    return onLane(t) || (t.level === 0 && t.x === LANE.X - 1 && t.z === LANE.SOUTH_Z);
}

/** The lift ladder's landing and the ground between it and the lane, which only the lane joins to the rest of the level. */
export function onLaneSouth(t: WorldTile): boolean {
    return t.level === 0 && t.x >= 2730 && t.x <= LANE.X && t.z >= 4524 && t.z <= 4530 && !onLane(t);
}

export function nearLane(t: WorldTile): boolean {
    return t.level === 0 && (onLaneSouth(t) || onLane(t) || (t.x >= 2737 && t.x <= 2742 && t.z >= 4532 && t.z <= 4534));
}

/** Which side of the lane a tile counts as: its south side, or the lane tiles the cart shoves south from. */
export function laneSouthOf(t: WorldTile): boolean {
    return onLaneSouth(t) || (laneHit(t) && t.z <= LANE.SOUTH_Z + 1);
}

export function crossesLane(from: WorldTile, to: WorldTile): boolean {
    return onThirdLevel(from) && onThirdLevel(to) && laneSouthOf(from) !== laneSouthOf(to);
}

// Why: both crossings slip past the cart only while it waits four ticks at the south end, so the run starts on the tick it is seen coming onto 4530 or 4529; unseen is no go.
export function laneGo(seen: boolean, cartZ: number, heading: CartHeading): boolean {
    return seen && heading === 'south' && (cartZ === LANE.SOUTH_Z + 2 || cartZ === LANE.SOUTH_Z + 1);
}

// Why: the fungus track (cart 1545 on x 2727, z 4491..4509) is a corridor a tile wide with alcoves; walked into head-on the cart shoves an account back the whole length.
export const TRACK = {
    NORTH_WAIT: at(2728, 4510),
    SOUTH_WAIT: at(2728, 4489),
    /** The alcove a southward crossing waits in. */
    SOUTH_ALCOVE: at(2728, 4503),
    /** The alcove a northward crossing waits in. */
    NORTH_ALCOVE: at(2726, 4502)
} as const;

export function onTrackSouth(t: WorldTile): boolean {
    return t.level === 0 && t.x >= 2720 && t.x <= 2730 && t.z >= 4484 && t.z <= 4490;
}

export function crossesTrack(from: WorldTile, to: WorldTile): boolean {
    return onThirdLevel(from) && onThirdLevel(to) && onTrackSouth(from) !== onTrackSouth(to);
}

// Why: the account runs two tiles a tick and the cart one, waiting three at each end; each leg starts only when the cart cannot meet it head-on.
/** A crossing's leg may start: `south` is the crossing's way, `second` the leg out of the alcove. A cart not in sight is no reason to wait. */
export function trackGo(south: boolean, second: boolean, seen: boolean, cartZ: number, heading: CartHeading): boolean {
    if (!seen) return true;
    if (south && !second) {
        return heading === 'south' || (heading === 'north' && cartZ <= 4496) || (heading === 'still' && cartZ <= 4491);
    }
    if (south) return cartZ >= 4506 || (cartZ >= 4504 && heading === 'north');
    if (!second) return heading === 'north' && cartZ >= 4497;
    return cartZ <= 4499 || (cartZ <= 4501 && heading === 'south');
}

// --- Treus Dayth's room -----------------------------------------------------------------------------------------------------------

/** `hauntedmine_in_bossfight`: the machinery does nothing to an account outside it, and the door is just past its east edge. */
export function inFightZone(t: WorldTile): boolean {
    return t.level === 0 && t.x >= 2775 && t.x <= 2798 && t.z >= 4439 && t.z <= 4470;
}

/** Rows the room's carts run, {x0, z0, x1, z1}: standing in one turns the pickaxe's blow into the cart's, and a shove. */
export const CART_LANES: readonly (readonly [number, number, number, number])[] = [
    [2782, 4456, 2784, 4456], [2783, 4446, 2783, 4453], [2785, 4447, 2785, 4452], [2791, 4447, 2791, 4452], [2793, 4446, 2793, 4453],
    [2791, 4456, 2794, 4456], [2781, 4462, 2795, 4462]
];

/** The south-west tiles of the four loading cranes (size 3, blockwalk), which the collision flags do not hold. */
export const CRANES: readonly Tile[] = [at(2787, 4451), at(2787, 4446), at(2782, 4458), at(2793, 4458)];

export function inCartLane(x: number, z: number): boolean {
    return CART_LANES.some(([x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
}

export function underCrane(x: number, z: number): boolean {
    return CRANES.some(c => x >= c.x && x <= c.x + 2 && z >= c.z && z <= c.z + 2);
}

/** A tile of each of his six float corners (hauntedmine_boss_move's ends). */
export const CORNER_MARKS: readonly Tile[] = [at(2794, 4452), at(2796, 4460), at(2788, 4463), at(2780, 4460), at(2780, 4454), at(2787, 4444)];

/** The engine casts from within ten; one less leaves a tile for his size. */
export const CAST_RANGE = 9;

/** Standard teleports out of the room by spell, lowest first; a spell teleport is one button the boss timer's if_close cannot shut. */
export interface HmExit {
    name: string;
    level: number;
    runes: readonly { id: number; count: number }[];
}

export const EXITS: readonly HmExit[] = [
    { name: 'Varrock Teleport', level: 25, runes: [{ id: HM_ID.FIRE_RUNE, count: 1 }, { id: HM_ID.AIR_RUNE, count: 3 }, { id: HM_ID.LAW_RUNE, count: 1 }] },
    { name: 'Lumbridge Teleport', level: 31, runes: [{ id: HM_ID.EARTH_RUNE, count: 1 }, { id: HM_ID.AIR_RUNE, count: 3 }, { id: HM_ID.LAW_RUNE, count: 1 }] },
    { name: 'Falador Teleport', level: 37, runes: [{ id: HM_ID.WATER_RUNE, count: 1 }, { id: HM_ID.AIR_RUNE, count: 3 }, { id: HM_ID.LAW_RUNE, count: 1 }] }
];

export const RUNE_NAMES: ReadonlyMap<number, string> = new Map([
    [HM_ID.AIR_RUNE, 'Air rune'], [HM_ID.WATER_RUNE, 'Water rune'], [HM_ID.EARTH_RUNE, 'Earth rune'], [HM_ID.FIRE_RUNE, 'Fire rune'],
    [HM_ID.MIND_RUNE, 'Mind rune'], [HM_ID.CHAOS_RUNE, 'Chaos rune'], [HM_ID.DEATH_RUNE, 'Death rune'], [HM_ID.LAW_RUNE, 'Law rune']
]);
