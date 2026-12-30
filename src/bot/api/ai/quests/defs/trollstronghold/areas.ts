import Tile from '../../../../../geometry/Tile.js';
import type { QuestSnapshot } from '../../engine/types.js';
import type { NpcStop } from '../../exec/primitives.js';
import { FOOD_FLOAT } from '../../food.js';
import { TROLL_STAGE } from './journal.js';

/** Display names from the content obj configs. */
export const ITEM = {
    CLIMBING_BOOTS: 'Climbing boots',
    PRISON_KEY: 'Prison key',
    CELL_KEY_1: 'Cell key 1',
    CELL_KEY_2: 'Cell key 2',
    COINS: 'Coins'
} as const;

export const BOOT_COST = 12;
/** Enough for the boots several times over, and nothing worth a second bank trip. */
export const COIN_FLOAT = 500;
export const FOOD_TARGET = FOOD_FLOAT;
/** Below this the loadout is spent and the module walks back down for more. */
export const FOOD_FLOOR = 4;

/** Best dose first. */
export const PRAYER_POTIONS = [
    'Prayer potion(4)',
    'Prayer potion(3)',
    'Prayer potion(2)',
    'Prayer potion(1)'
] as const;

export const PRAYER_POTION_TARGET = 2;

export const PRAYER_SIP_AT = 0.5;

export const COMBAT_FOODS = [
    'Shark',
    'Swordfish',
    'Lobster',
    'Tuna',
    'Salmon',
    'Trout',
    'Cooked meat',
    'Bread'
] as const;

/** Falador West. Burthorpe has no bank on this content. */
export const FALADOR_WEST_BANK = new Tile(2946, 3369, 0);

export const TILE = {
    DENULTH: new Tile(2896, 3528, 0),
    DUNSTAN: new Tile(2919, 3574, 0),
    TENZING: new Tile(2820, 3556, 0),
    /** troll_champion map spawn; he is re-added at (2912,3613) when missing. */
    DAD: new Tile(2911, 3612, 0),
    /** Arena Entrance stand, west side of the door pair. */
    ARENA_GATE: new Tile(2896, 3618, 0),
    /** troll_general map spawn on the stronghold top floor. */
    GENERAL: new Tile(2831, 10086, 2),
    /** Stronghold arrival from the surface door. */
    STRONGHOLD_TOP: new Tile(2837, 10090, 2),
    OUTSIDE_STRONGHOLD: new Tile(2840, 3690, 0),
    /** West of the Prison Door, on the locked side's approach. */
    PRISON_DOOR: new Tile(2847, 10107, 1),
    /** Prison-floor landing from the lower staircase. */
    PRISON_LANDING: new Tile(2852, 10105, 0),
    /** Stand outside Godric's cell door (2832,10078). */
    GODRIC_CELL: new Tile(2833, 10078, 0),
    /** Stand outside Mad Eadgar's cell door (2832,10082). */
    EADGAR_CELL: new Tile(2833, 10082, 0)
} as const;

// Why: everything past the stile is committed ground, and re-provisioning from up there means climbing back down the secret way.

/** Where you are, in the terms `decide()` cares about: whether a bank trip is still cheap. */
export type TrollZone = 'stronghold' | 'trollPass' | 'mountain' | 'arena' | 'secretWay' | 'mainland' | 'unknown';

export function trollZone(tile: QuestSnapshot['tile']): TrollZone {
    if (!tile) {
        return 'unknown';
    }
    const { x, z, level } = tile;
    // Stronghold interior: mapsquare 44,157 across all 3 levels.
    if (x >= 2816 && x <= 2879 && z >= 10048 && z <= 10111) {
        return 'stronghold';
    }
    // The troll pass cave between the arena and the northern mountain.
    if (x >= 2880 && x <= 2943 && z >= 9984 && z <= 10047) {
        return 'trollPass';
    }
    if (level !== 0) {
        return 'unknown';
    }
    if (x >= 2879 && x <= 2925 && z >= 3596 && z <= 3648) {
        return 'arena';
    }
    if (x >= 2828 && x <= 2920 && z >= 3649 && z <= 3711) {
        return 'mountain';
    }
    // Everything above the stile on the secret way, plus the north-west pocket the prison's back door opens onto.
    if (x >= 2812 && x <= 2882 && z >= 3563 && z <= 3648) {
        return 'secretWay';
    }
    return 'mainland';
}

/** True once you're past the stile: no more cheap bank trips. */
export function committed(zone: TrollZone): boolean {
    return zone !== 'mainland' && zone !== 'unknown';
}

/** Either side of the Arena Exit pair (locs 3785/3786 at 2916-2917,3629); the wall is on the south edge of z 3629. */
export const ARENA_EXIT = {
    SOUTH: new Tile(2916, 3628, 0),
    NORTH: new Tile(2916, 3629, 0)
} as const;

/** True on the mountain side of the Arena Exit: the mountain, the pass cave, the Stronghold, and the arena's ground north of its wall. */
export function pastArenaExit(tile: QuestSnapshot['tile']): boolean {
    const zone = trollZone(tile);
    if (zone === 'mountain' || zone === 'trollPass' || zone === 'stronghold') {
        return true;
    }
    return zone === 'arena' && tile!.x >= 2897 && tile!.z >= ARENA_EXIT.NORTH.z;
}

/** The cells' side of the Prison Door: the Stronghold's ground floor, and level 1 east of the door by the stairs down. */
export function prisonSide(tile: QuestSnapshot['tile']): boolean {
    if (!tile || trollZone(tile) !== 'stronghold') {
        return false;
    }
    return tile.level === 0 || (tile.level === 1 && tile.x >= 2848 && tile.z >= 10101);
}

// Why: content opens the Arena Exit only from stage 20 (Dad defeated) and the walk state knows quest status, not stage, so walks gate it on the quest complete.
// Why: between stage 20 and completion the quest crosses it itself.

/** Which way the quest must cross the Arena Exit itself to get from `from` to the far side, or null when the walker can plan it. */
export function arenaExitCrossing(stage: number, from: QuestSnapshot['tile'], toPastExit: boolean): 'north' | 'south' | null {
    if (stage < TROLL_STAGE.DEFEATED_DAD || stage >= TROLL_STAGE.COMPLETE || !from) {
        return null;
    }
    const past = pastArenaExit(from);
    if (toPastExit && !past) {
        return 'north';
    }
    // Why: the prison's back exit opens from inside at any stage, so the cells' side walks out without the arena.
    if (!toPastExit && past && !prisonSide(from)) {
        return 'south';
    }
    return null;
}

/** True when the quest must unlock the Prison Door itself: from stage 30 the key is spent and only the quest complete opens it to walks. */
export function opensPrisonDoorItself(stage: number): boolean {
    return stage >= TROLL_STAGE.ENTERED_PRISON && stage < TROLL_STAGE.COMPLETE;
}

/** Food the walk from the mainland over the Thrower Trolls' ground needs before it starts; past the first rocks {@link FOOD_FLOOR} is enough. */
export const WALK_FOOD = 8;
/** Prayer points one walk under the throwers takes with Protect from Missiles up. */
export const WALK_PRAYER = 18;
export const MISSILES_LEVEL = 40;

/** Points one prayer potion dose restores. */
export function dosePoints(prayerLevel: number): number {
    return 7 + Math.floor(prayerLevel / 4);
}

/** Doses held in the pack across every prayer potion strength. */
export function dosesIn(inv: ReadonlyMap<string, number>): number {
    let doses = 0;
    for (const [name, count] of inv) {
        const match = /^prayer potion\((\d)\)$/i.exec(name);
        if (match) {
            doses += Number(match[1]) * count;
        }
    }
    return doses;
}

// Why: from the mainland the walk goes there and back, so two walks of Protect from Missiles; past the first rocks only the one ahead.

/** Doses still missing for the walk's Protect from Missiles, given the bar; 0 below the prayer's level, where it cannot go up. */
export function walkDosesShort(prayerLevel: number, points: number, doses: number, pastRocks: boolean): number {
    if (prayerLevel < MISSILES_LEVEL) {
        return 0;
    }
    const want = pastRocks ? WALK_PRAYER : 2 * WALK_PRAYER;
    const short = want - Math.min(Math.max(points, 0), prayerLevel) - doses * dosePoints(prayerLevel);
    return short > 0 ? Math.ceil(short / dosePoints(prayerLevel)) : 0;
}

/** What a full pack gives up for the prison key's slot: the least-healing food, else an empty vial; null when nothing can go. */
export function keySlotFree(inv: ReadonlyMap<string, number>, freeSlots: number): { op: 'none' } | { op: 'Eat' | 'Drop'; item: string } | null {
    if (freeSlots > 0) {
        return { op: 'none' };
    }
    for (const food of [...COMBAT_FOODS].reverse()) {
        if ((inv.get(food.toLowerCase()) ?? 0) > 0) {
            return { op: 'Eat', item: food };
        }
    }
    return (inv.get('vial') ?? 0) > 0 ? { op: 'Drop', item: 'Vial' } : null;
}

export const DENULTH_START: NpcStop = {
    npc: 'Denulth',
    anchor: TILE.DENULTH,
    leash: 8,
    prefer: [
        'How goes your fight with the trolls?',
        'Is there anything I can do to help?',
        "I'll get Godric back!"
    ]
};

export const DUNSTAN_FINISH: NpcStop = {
    npc: 'Dunstan',
    anchor: TILE.DUNSTAN,
    leash: 8,
    prefer: ['Nothing, thanks.']
};

// Why: Tenzing's post-quest shop is a dialogue that loops: after every purchase he asks "Was there anything else?" and re-offers the same 5 options.
// Why: a plain preference list matches "Can I buy some Climbing boots?" again and buys until the pack is full, so the exit keys off his line.
export const TENZING_BOOTS: NpcStop = {
    npc: 'Tenzing',
    anchor: TILE.TENZING,
    leash: 6,
    prefer: ['Can I buy some Climbing boots?', 'OK, sounds good.', 'Nothing, thanks!']
};

export const TENZING_DONE_RULES = [
    { whenLine: 'was there anything else', choose: 'Nothing, thanks!' }
] as const;
