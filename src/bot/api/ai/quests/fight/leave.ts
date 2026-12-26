// docs/reference/quest-fight-step.md
import type { ProtectionKind } from '../engine/types.js';
import { DEFAULT_ATTACK_TICKS, foeAttackParts, type Fighter, type Foe } from './melee.js';
import { FIGHT_INCOMING_SCALE } from './model.js';

/** A fight is left when it costs this many times its price a minute. */
const LEAVE_OVER_PRICE = 2;
/** Why: a cheap price doubled is still a cheap rate, so the margin is at least this many hitpoints a minute. */
const LEAVE_OVER_FLOOR = 15;
/** The rate that leaves a fight with no price. */
export const LEAVE_UNPRICED = 45;
/** Why: past two hitpoints a second the bites cannot keep up, so this rate leaves whatever the pack holds. */
export const LEAVE_HARD_RATE = 120;
/** Under this much food a rate over the price leaves the fight. */
const LEAVE_FOOD_FLOOR = 3;
/** Why: at the hard rate this much food lasts out the half minute or so a foe's last quarter takes. */
const LAST_QUARTER_FOOD = 5;

const TICKS_A_MINUTE = 100;

/** Whether a loss rate in hitpoints a minute is over the price by the margin; a price of 0 is no price. */
export function overPrice(rate: number, priced: number): boolean {
    if (priced <= 0) return rate > LEAVE_UNPRICED;
    return rate > Math.max(LEAVE_OVER_PRICE * priced, priced + LEAVE_OVER_FLOOR);
}

/** Why: a foe left near its end heals and is fought again from full, so the hard rate alone does not leave its last quarter while the food lasts it out. */
export function lastQuarter(foeHealth: number, foeTotal: number, food: number): boolean {
    return foeTotal > 0 && foeHealth * 4 <= foeTotal && food >= LAST_QUARTER_FOOD;
}

/** Why: an opening burst runs over the price while the account is still healthy, so over the price leaves only when it threatens the account. */
export function leaveOnRate(rate: number, priced: number, hp: number, maxHp: number, food: number, nearlyDone = false): boolean {
    if (rate <= 0 || !overPrice(rate, priced)) return false;
    return threatened(nearlyDone ? Math.min(rate, LEAVE_HARD_RATE) : rate, hp, maxHp, food);
}

/** A rate the bites cannot keep up with, hitpoints under half, or the food nearly gone. */
export function threatened(rate: number, hp: number, maxHp: number, food: number): boolean {
    if (rate > LEAVE_HARD_RATE || maxHp <= 0) return true;
    return hp * 2 < maxHp || food < LEAVE_FOOD_FLOOR;
}

/** Hitpoints a minute the foe is expected to take, with the held protection stopping the attacks it covers. */
export function pricedLossPerMinute(foe: Foe, fighter: Fighter, prayer?: ProtectionKind): number {
    const parts = foeAttackParts(foe, fighter);
    const lands = foe.zap?.lands;
    const melee = prayer === 'melee' ? 0 : parts.melee;
    const zap = (prayer === 'magic' && (lands ?? 'magic') === 'magic') || (prayer === 'missiles' && lands === 'ranged') ? 0 : parts.zap;
    const ticks = foe.attackTicks > 0 ? foe.attackTicks : DEFAULT_ATTACK_TICKS;
    return (melee + zap) * FIGHT_INCOMING_SCALE * TICKS_A_MINUTE / ticks;
}
