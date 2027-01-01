import { PROTECT_LEVEL } from '../../prayer.js';

/** Points left over for the walk out once the mother is down. */
const LEAVE_POINTS = 3;
/** A held protection drains one point per 5 ticks at prayer bonus 0 (`prayer.rs2` [timer,prayer_drain]). */
const DRAIN_TICKS = 5;
/** The share of that a fight still pays, for the presses a slow tick brings too late. */
const LATE_SHARE = 0.1;
/** Kill time is priced 1.5x: a run of misses is another colour or two. */
const MARGIN = 1.5;
/** One cast as the cast loop takes them: the 5-tick spell and the loop's own latency. */
const CAST_TICKS = 6;
/** Spawn walk-in before she can be cast at. */
const SPAWN_TICKS = 4;
const HITPOINTS = 120;
/** The mother's magic defence roll, (1 + 9) x (50 + 64). */
const MOTHER_DEF_ROLL = 1140;

// Why: `fight.ts` casts one tier for every element, so these are its tiers' maxima (Wind, Water, Earth, Fire).
const TIER_MAX: readonly { level: number; max: readonly number[] }[] = [
    { level: 59, max: [13, 14, 15, 16] },
    { level: 35, max: [9, 10, 11, 12] },
    { level: 13, max: [2, 4, 6, 8] }
];

/** The content's hit roll: randominc(attack) > randominc(defence). */
function rollChance(att: number, def: number): number {
    return att > def ? 1 - (def + 2) / (2 * (att + 1)) : att / (2 * (def + 1));
}

/** Expected ticks to kill the mother at a Magic level, or null when nothing castable hurts her. */
export function killTicks(magic: number): number | null {
    const tier = TIER_MAX.find(t => magic >= t.level);
    if (!tier) {
        return null;
    }
    const chance = rollChance((magic + 8) * 64, MOTHER_DEF_ROLL);
    const hit = tier.max.reduce((a, b) => a + b, 0) / tier.max.length;
    // Why: she takes spells in 4 of her 6 colours.
    const perTick = chance * hit / 2 / CAST_TICKS * (4 / 6);
    return SPAWN_TICKS + Math.ceil(HITPOINTS / perTick);
}

/** The level Protect from Missiles takes, without which the mother's volleys land. */
export const MISSILES_PRAYER_LEVEL = PROTECT_LEVEL.missiles;

/** Prayer points to have before the mother is called: the junior never reaches the stand, and her Missiles is pressed afresh before it is charged. */
export const fightPrayerNeed = (magic: number): number =>
    Math.ceil((killTicks(magic) ?? 0) * MARGIN / DRAIN_TICKS * LATE_SHARE) + LEAVE_POINTS;

/** Hitpoints within this of max are full enough to start a fight on. */
export const TOP_UP_SLACK = 5;

export function shouldTopUpEat(hp: number, maxHp: number): boolean {
    return maxHp > 0 && maxHp - hp > TOP_UP_SLACK;
}
