import { SPELL_DB } from '../../../../../data/spelldb.js';

// Why: the junior and the mother are both summoned by talking to Jossik, and the junior's death spawns the mother at once (`horror_dagannoth.rs2` queue_defeat_dagjr -> spawn_dagmother), so the bar has to cover both before the first talk.

/** Prayer potions by doses, most first. */
export const PRAYER_DOSES: readonly { id: number; doses: number; name: string }[] = [
    { id: 2434, doses: 4, name: 'Prayer potion(4)' },
    { id: 139, doses: 3, name: 'Prayer potion(3)' },
    { id: 141, doses: 2, name: 'Prayer potion(2)' },
    { id: 143, doses: 1, name: 'Prayer potion(1)' }
];

/** The most doses the fight kit carries: three potions' worth. A fight that asks more is not one the kit fills. */
export const MAX_FIGHT_DOSES = 12;

/** Points one dose restores: consume_effects.dbrow prayer_potion_effect is `stat_heal prayer 7 and 25%`. */
export function prayerDosePoints(level: number): number {
    return 7 + Math.floor(level / 4);
}

/** Every prayer potion dose in a stack of item counts, (4) to (1). */
export function countDoses(ids: ReadonlyMap<number, number> | undefined): number {
    return PRAYER_DOSES.reduce((n, p) => n + (ids?.get(p.id) ?? 0) * p.doses, 0);
}

/** Doses beside a bar of `points` for bar + doses x dose to reach need; 0 when the bar alone holds it. */
export function dosesFor(need: number, points: number, level: number): number {
    const per = prayerDosePoints(level);
    const short = need - Math.max(points, 0);
    return short <= 0 ? 0 : Math.ceil(short / per);
}

// Why: part-drunk potions go first so the bank's loose doses are spent before a full potion is opened; (4)s cover the rest.

/** The bank's potions for `short` doses, part-drunk first, and how many doses the bank could not cover. */
export function doseDraw(
    short: number,
    bank: ReadonlyMap<number, number>
): { lines: { name: string; qty: number; id: number }[]; missing: number } {
    const order = [...PRAYER_DOSES.slice(1), PRAYER_DOSES[0]];
    const lines: { name: string; qty: number; id: number }[] = [];
    let left = short;
    for (const p of order) {
        if (left <= 0) {
            break;
        }
        const take = Math.min(bank.get(p.id) ?? 0, Math.ceil(left / p.doses));
        if (take > 0) {
            lines.push({ name: p.name, qty: take, id: p.id });
            left -= take * p.doses;
        }
    }
    return { lines, missing: Math.max(left, 0) };
}

/** Protect from Melee's and Protect from Missiles' levels. */
export const MELEE_PRAYER_LEVEL = 43;
export const MISSILES_PRAYER_LEVEL = 40;

/** Both protections drain one point per 5 ticks at prayer bonus 0 (`prayer.rs2` [timer,prayer_drain]). */
const DRAIN_TICKS = 5;
/** Kill time and drain are priced 1.5x: a run of misses is another colour or two. */
export const MARGIN = 1.5;
/** One cast as the cast loop takes them: the 5-tick spell and the loop's own latency. */
const CAST_TICKS = 6;
/** Spawn walk-in before either can be cast at. */
const SPAWN_TICKS = 4;
const HITPOINTS = 120;
/** Points left over for the walk out once the mother is down. */
const LEAVE_POINTS = 3;
/** Magic defence rolls: the mother's (1 + 9) x (50 + 64), the junior's (1 + 9) x 64. */
const MOTHER_DEF_ROLL = 1140;
const JUNIOR_DEF_ROLL = 640;

export interface SpellTier {
    suffix: string;
    /** The level of its Fire spell, so one tier answers every element. */
    wind: number;
    fire: number;
    /** The hardest hits of its Wind, Water, Earth and Fire spells. */
    max: readonly number[];
}

/** The tiers the cavern fights cast, best first; the junior only ever gets Wind. */
export const TIERS = [
    { suffix: 'blast', wind: SPELL_DB['Wind Blast'].level, fire: SPELL_DB['Fire Blast'].level, max: [13, 14, 15, 16] },
    { suffix: 'bolt', wind: SPELL_DB['Wind Bolt'].level, fire: SPELL_DB['Fire Bolt'].level, max: [9, 10, 11, 12] },
    { suffix: 'strike', wind: SPELL_DB['Wind Strike'].level, fire: SPELL_DB['Fire Strike'].level, max: [2, 4, 6, 8] }
];

export function fightTier(magic: number, junior: boolean) {
    return TIERS.find(t => magic >= (junior ? t.wind : t.fire));
}

/** The content's hit roll: randominc(attack) > randominc(defence). */
function rollChance(att: number, def: number): number {
    return att > def ? 1 - (def + 2) / (2 * (att + 1)) : att / (2 * (def + 1));
}

/** Expected casts of a tier's Wind spell to kill the junior. */
export function juniorCasts(magic: number, tier: SpellTier): number {
    return HITPOINTS / (rollChance((magic + 8) * 64, JUNIOR_DEF_ROLL) * tier.max[0]! / 2);
}

/** Expected ticks to kill the junior (`juniorFirst`) or the mother at a Magic level, or null when nothing castable hurts her. */
export function killTicks(magic: number, juniorFirst: boolean): number | null {
    const tier = fightTier(magic, juniorFirst);
    if (!tier) {
        return null;
    }
    const chance = rollChance((magic + 8) * 64, juniorFirst ? JUNIOR_DEF_ROLL : MOTHER_DEF_ROLL);
    // Why: the mother takes spells in 4 of her 6 colours, the junior in all of its one.
    const hit = juniorFirst ? tier.max[0] : tier.max.reduce((a, b) => a + b, 0) / tier.max.length;
    // Why: `pvm_magic_damage` deals the full maximum on the mother's own element, and an even roll from 0 on the junior.
    const perTick = chance * (juniorFirst ? hit / 2 : hit * 4 / 6) / CAST_TICKS;
    return SPAWN_TICKS + Math.ceil(HITPOINTS / perTick);
}

/**
 * Prayer points the fights still ahead take: the mother under Protect from Missiles, and at stage 4 the junior before her under Protect from Melee.
 * 0 for a fight the account cannot pray through; a melee weapon only shortens it.
 */
export function fightPrayerNeed(magic: number, prayerLevel: number, juniorFirst: boolean): number {
    const points = (ticks: number | null): number => ticks === null ? 0 : Math.ceil(ticks * MARGIN / DRAIN_TICKS);
    let need = prayerLevel >= MISSILES_PRAYER_LEVEL ? points(killTicks(magic, false)) + LEAVE_POINTS : 0;
    if (juniorFirst && prayerLevel >= MELEE_PRAYER_LEVEL) {
        need += points(killTicks(magic, true));
    }
    return need;
}

/** Drink a dose while it fits the bar whole, and always below 4 points. */
export function shouldDrink(points: number, level: number): boolean {
    return level > 0 && (points < 4 || points + prayerDosePoints(level) <= level);
}

/** Hitpoints within this of max are full enough to start a fight on. */
export const TOP_UP_SLACK = 5;

export function shouldTopUpEat(hp: number, maxHp: number): boolean {
    return maxHp > 0 && maxHp - hp > TOP_UP_SLACK;
}
