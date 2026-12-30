import type { WorldTile } from '../../../../../adapter/ClientAdapter.js';
import Tile from '../../../../../geometry/Tile.js';
import { FOOD_OPTIONS, foodForms, foodHealAmount } from '../../../../combat/food.js';
import { QUEST_FOOD_ITEMS } from '../../food.js';
import { MM_TILE, inAtoll, inJail, inTempleBasement, inTrapDungeon, inTrapdoorBox, inVillage, inWarehouseCave } from './areas.js';

// Why: under Prayer 37 no protection covers the archers, the gorilla guards or the demon's waves, so a human pays for every blow with food, never walks the bridge while it can teleport, and fights the demon from behind a corner.

/** Protect from Magic's level: an account under it takes the way without prayer. */
export const PRAYED_LEVEL = 37;
/** One of the demon's waves hits up to 31, and one is taken on the way out of its sight. */
export const PRAYERLESS_HITPOINTS = 32;
/** Varrock Teleport, the way home out of the temple, the village and the arena. */
export const PRAYERLESS_MAGIC = 25;

/** Hitpoints of healing a human's trip leaves the bank with, and the demon's. */
export const TRIP_HEAL = 220;
export const DEMON_HEAL = 110;
/** Healing that must be left on the beach for the ravine and the village, and for the trap dungeon. */
export const VILLAGE_HEAL = 150;
export const DUNGEON_HEAL = 180;
/** Healing for the walk through Karamja's jungle, and the most food taken for it. */
export const JUNGLE_HEAL = 48;
export const JUNGLE_FOOD = 8;

export function withoutPrayer(prayerLevel: number | undefined): boolean {
    return (prayerLevel ?? 99) < PRAYED_LEVEL;
}

const BITES = new Map(FOOD_OPTIONS.flatMap(food => foodForms(food).map((form, i, forms) => [form, forms.length - i] as const)));

// Why: the eater bites from 22 hitpoints down on a bar of 32, so a shark there heals no more than a lobster and is not counted for more.

/** What one slot of a food heals at a maximum of `maxHp`, all its bites together. */
export function slotHeal(name: string, maxHp: number): number {
    return (BITES.get(name.toLowerCase()) ?? 1) * Math.min(foodHealAmount(name), Math.floor(maxHp * 0.4));
}

/** What the food these counts hold heals. */
export function healing(count: (id: number) => number, maxHp: number): number {
    return QUEST_FOOD_ITEMS.reduce((sum, { id, name }) => sum + count(id) * slotHeal(name, maxHp), 0);
}

/** The food for `room` slots out of what `count` holds, the best first: ids with their numbers. */
export function bestFood(count: (id: number) => number, room: number, maxHp: number): Map<number, number> {
    const picked = new Map<number, number>();
    for (const { id } of [...QUEST_FOOD_ITEMS].sort((a, b) => slotHeal(b.name, maxHp) - slotHeal(a.name, maxHp))) {
        const qty = Math.min(room, count(id));
        if (qty <= 0) continue;
        picked.set(id, qty);
        room -= qty;
    }
    return picked;
}

function atSkeletons(t: WorldTile): boolean {
    return inTrapDungeon(t) && t.x >= 2697 && t.x <= 2746 && t.z <= 9141;
}

/** Hitpoints and healing together under which a human turns back where it stands: less near the end of the trap dungeon, more in the jail. */
export function turnBackAt(t: WorldTile): number {
    if (inJail(t)) return 100;
    if (inWarehouseCave(t)) return 20;
    const lateDungeon = inTrapDungeon(t) && ((t.x >= 2697 && t.z > 9141) || (t.x >= 2747 && t.z >= 9137));
    return lateDungeon ? Math.min(40, 10 + Math.floor(Math.max(MM_TILE.zooknock.x - t.x, 0) / 3)) : 40;
}

const VILLAGE_LINES = [10, 14, 18, 24] as const;

/** The hitpoints at which it eats whatever spills; `archers` is how many of the village's see the tile. */
export function eatLine(t: WorldTile, maxHp: number, monkey: boolean, archers: number): number {
    if (monkey) return Math.floor(maxHp / 3);
    let line = 14;
    if (inTrapdoorBox(t) || inTempleBasement(t)) line = 22;
    else if (atSkeletons(t)) line = 18;
    else if (inVillage(t)) line = VILLAGE_LINES[Math.min(archers, 3)]!;
    else if (inAtoll(t) && t.z > 2737) line = 18;
    return Math.min(line, Math.floor(maxHp * 3 / 4));
}

/** Ticks between two bites the server takes. */
export const BITE_TICKS = 3;

/** The food to bite now, or null: the one that heals most without a spill, else the least of them at or under `line`. */
export function biteNow<T extends { heal: number }>(foods: readonly T[], hp: number, maxHp: number, line: number): T | null {
    const byHeal = [...foods].sort((a, b) => a.heal - b.heal);
    const whole = byHeal.filter(food => food.heal <= maxHp - hp);
    if (whole.length) return whole[whole.length - 1]!;
    return hp <= line && hp < maxHp ? byHeal[0] ?? null : null;
}

// Why: twelve archers stand round the ravine and one landed arrow in twenty knocks a human out into the jail, a wait that is outlasted without a prayer only where one or two of them see the account.

/** The ravine's tiles from cover into the archers' sight: none of them sees the first, one the second, two the third. */
export const RAVINE_WAY: readonly Tile[] = [new Tile(2726, 2735, 0), new Tile(2726, 2737, 0), new Tile(2726, 2738, 0)];
const RAVINE_IDLE_MS = 40_000;

/** The tile of `RAVINE_WAY` to stand on next: back to cover when hurt, one further when no arrow comes. */
export function ravineStep(at: number, hereMs: number, arrowMs: number, hp: number, maxHp: number): number {
    if (at === 0) return 4 * hp >= 3 * maxHp ? 1 : 0;
    if (3 * hp < maxHp) return 0;
    if (at === RAVINE_WAY.length - 1 || hereMs < RAVINE_IDLE_MS || arrowMs < RAVINE_IDLE_MS) return at;
    return at + 1;
}

/** The hitpoints and healing the ravine's wait is given up under: what the jail behind it calls for, or less when no teleport is paid for. */
export function ravineLeast(teleport: boolean): number {
    return teleport ? 100 : 60;
}

// Why: two of the temple trapdoor's guards reach its stand and strike every fourth tick, a climb takes four, and three zombies strike twice below before the account may move, so it goes on nearly full hitpoints in a tick with no blow due.

const GUARD_ROUND = 4;

export interface PocketSight {
    tick: number;
    hp: number;
    maxHp: number;
    /** A blow landed since the last tick. */
    struck: boolean;
    /** The trapdoor stands open. */
    open: boolean;
    food: boolean;
}

export interface PocketAct {
    bite: boolean;
    click: 'Open' | 'Climb-down' | null;
}

/** The hitpoints the trapdoor is climbed down with: the last three of the bar cost more blows than they are worth. */
export function pocketLeave(maxHp: number): number {
    return Math.min(maxHp - 3, 56);
}

/** The healing the pocket is entered with: a test account ate 84 there and still went down hurt. */
export const POCKET_HEALING = 96;

/** True once the food is gone and the hitpoints are too few for the zombies below: a teleport takes one round of blows, the climb three. */
export function pocketLost(hp: number, maxHp: number, healing: number): boolean {
    return healing === 0 && hp < pocketLeave(maxHp);
}

/** The stand by the temple's trapdoor, decided tick by tick. */
export class Pocket {
    private free = 0;
    private slow = 0;
    private readonly blows: number[] = [];

    next({ tick, hp, maxHp, struck, open, food }: PocketSight): PocketAct {
        if (struck) this.blows.push(tick);
        if (tick < this.free) return { bite: false, click: null };
        const bite = food && tick >= this.slow && maxHp - hp >= 4;
        if (bite) this.slow = tick + BITE_TICKS;
        if (!open) {
            this.free = tick + 2;
            return { bite, click: 'Open' };
        }
        const due = this.blows.some(blow => tick + 1 - blow < 4 * GUARD_ROUND && (tick + 1 - blow) % GUARD_ROUND === 0);
        if (food && (hp < pocketLeave(maxHp) || due)) return { bite, click: null };
        this.free = tick + 6;
        return { bite, click: 'Climb-down' };
    }
}
