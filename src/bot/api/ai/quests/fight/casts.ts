// docs/reference/quest-fight-model.md
import { buildExperienceThresholds } from '#/shared/experience.js';
import { NPC_COMBAT_DB } from '../../../../data/npccombatdb.js';
import { foePerAttack, rollHit, type Fighter, type Foe } from './melee.js';
import { CAST_TICKS, SPELL_MAX_HIT, type FightPhase } from './model.js';

/** A foe shot from cover, by its npc id. */
export interface CastFoe {
    npc: number;
    /** Hitpoints to take off when the fight is won before they run out. */
    hitpoints?: number;
    /** Ticks in which it heals a point; `HEAL_TICKS` when absent. */
    healTicks?: number;
    /** Ticks from one cast that reaches it to the next; the spell's own when absent. */
    castTicks?: number;
    /** Ticks before the foe leaves on its own. */
    lasts?: number;
}

/** Ticks in which the content heals an npc a point, unless its config says otherwise. */
export const HEAL_TICKS = 100;
/** What the weakest Strike gives for the cast; each point of damage gives two more. */
const CAST_XP = 5.5;
/** Standard deviations over the mean, which all but one chain in forty stay under. */
const SPREAD = 2;
/** Casts spent drawing a foe out, or at one that steps out of sight. */
const SPARE_CASTS = 10;
const LEVEL_XP = buildExperienceThresholds();

const withMargin = (mean: number, variance: number): number => Math.ceil(mean + SPREAD * Math.sqrt(variance)) + SPARE_CASTS;

/** The chance a spell lands: (Magic + 9) * 64 rolled against the foe's magic level and bonus. */
const spellLands = (level: number, { magic, magicDefence = 0 }: Pick<Foe, 'magic' | 'magicDefence'>): number =>
    rollHit((level + 9) * 64, (magic + 9) * (magicDefence + 64));

/** A spell thrown at the foe for as long as the fight lasts. */
export const castPhase = (magic: number, spell: string, foe: Foe): FightPhase =>
    ({ name: spell, perAction: spellLands(magic, foe) * (SPELL_MAX_HIT[spell] ?? 0) / 2, actionTicks: CAST_TICKS, actions: 0 });

// Why: a cast that lands rolls 0 to its maximum, so the casts a kill takes spread widely at a low level, and the level itself rises on the way.
/** Casts of a spell that bring a chain of foes down with a margin; null when one heals faster than it is hurt or leaves first. */
export function castsToKill(magic: number, spell: string, foes: readonly CastFoe[]): number | null {
    const max = SPELL_MAX_HIT[spell] ?? 0;
    let level = magic;
    let xp = LEVEL_XP[magic - 2] ?? 0;
    let mean = 0;
    let variance = 0;
    for (const { npc, hitpoints, healTicks = HEAL_TICKS, castTicks = CAST_TICKS, lasts = Infinity } of foes) {
        const row = NPC_COMBAT_DB[npc];
        if (!row) return null;
        const before = { mean, variance };
        for (let left = hitpoints ?? row.hitpoints; left > 0;) {
            const lands = spellLands(level, row);
            const hurt = lands * max / 2;
            const gain = hurt - castTicks / healTicks;
            if (gain <= 0) return null;
            const share = Math.min(1, left / gain);
            mean += share;
            variance += share * (lands * max * (2 * max + 1) / 6 - hurt * hurt) / gain ** 2;
            left -= gain;
            xp += CAST_XP + 2 * hurt;
            while (xp >= (LEVEL_XP[level - 1] ?? Infinity)) level++;
        }
        if (withMargin(mean - before.mean, variance - before.variance) * castTicks > lasts) return null;
    }
    return withMargin(mean, variance);
}

/** Hitpoints a foe within its reach takes off, on average, while these casts are thrown at it. */
export const lossWhileCasting = (foe: Foe, me: Fighter, casts: number): number => foePerAttack(foe, me) * casts * CAST_TICKS / foe.attackTicks;
