import { castsAvailable, runesPerCast } from '../../../../combat/CombatStyleLogic.js';
import { HD_ID } from './areas.js';
import { juniorCasts, MARGIN, TIERS, type SpellTier } from './prayer.js';

export type Element = 'Wind' | 'Water' | 'Earth' | 'Fire';

const ELEMENTS: readonly Element[] = ['Wind', 'Water', 'Earth', 'Fire'];

/** The spell runes by the names the spell table uses. */
export const RUNE_ID: Readonly<Record<string, number>> = {
    'Air rune': HD_ID.AIR_RUNE,
    'Water rune': HD_ID.WATER_RUNE,
    'Earth rune': HD_ID.EARTH_RUNE,
    'Fire rune': HD_ID.FIRE_RUNE,
    'Mind rune': HD_ID.MIND_RUNE,
    'Chaos rune': HD_ID.CHAOS_RUNE,
    'Death rune': HD_ID.DEATH_RUNE
};

/** What the choice of a spell goes by. */
export interface Caster {
    magic: number;
    /** Names of the worn items; a staff pays for its own runes. */
    worn: string[];
    held: (rune: string) => number;
}

/** Casts that fit one of the mother's 30-tick colours, at one every 5 ticks. */
const COLOUR_CASTS = 6;

const castable = (magic: number): SpellTier[] => TIERS.filter(tier => magic >= tier.level);

/** True when a spell this Magic level casts takes the rune. */
export const castsWith = (magic: number, id: number): boolean => castable(magic).some(tier => ELEMENTS.some(element =>
    (runesPerCast(`${element} ${tier.suffix}`, []) ?? []).some(({ rune }) => RUNE_ID[rune] === id)));

function add(runes: Map<string, number>, spell: string, worn: string[], casts: number): void {
    for (const { rune, count } of runesPerCast(spell, worn) ?? []) {
        runes.set(rune, (runes.get(rune) ?? 0) + count * casts);
    }
}

// Why: the mother comes the moment the junior dies, so he may only cost what is left over a round of her four spell colours, 24 casts.

/** The runes kept back for the mother, at the best tier the pack holds that round of; null when it holds none. */
export function motherReserve(caster: Caster): Map<string, number> | null {
    for (const tier of castable(caster.magic)) {
        const round = new Map<string, number>();
        for (const element of ELEMENTS) add(round, `${element} ${tier.suffix}`, caster.worn, COLOUR_CASTS);
        if ([...round].every(([rune, count]) => caster.held(rune) >= count)) return round;
    }
    return null;
}

/** The strongest Wind spell for the junior that leaves the mother her runes, or null. */
export function juniorSpell(caster: Caster): string | null {
    const kept = motherReserve(caster);
    if (!kept) return null;
    const spare = (rune: string): number => caster.held(rune) - (kept.get(rune) ?? 0);
    return castable(caster.magic).map(tier => `Wind ${tier.suffix}`)
        .find(spell => castsAvailable(spell, caster.worn, spare) > 0) ?? null;
}

/** The strongest spell of this element the pack pays for, or null. */
export function motherSpell(caster: Caster, element: Element): string | null {
    return castable(caster.magic).map(tier => `${element} ${tier.suffix}`)
        .find(spell => castsAvailable(spell, caster.worn, caster.held) > 0) ?? null;
}

/** True while the pack pays for a spell in any of the mother's colours. */
export const canHurtMother = (caster: Caster): boolean => ELEMENTS.some(element => motherSpell(caster, element) !== null);

/** True when the pack holds the mother's runes and, with `juniorFirst`, enough over them to kill the junior. */
export function runesReady(caster: Caster, juniorFirst: boolean): boolean {
    const used = motherReserve(caster);
    if (!used || !juniorFirst) return used !== null;
    let kills = 0;
    for (const tier of castable(caster.magic)) {
        const spell = `Wind ${tier.suffix}`;
        const casts = castsAvailable(spell, caster.worn, rune => caster.held(rune) - (used.get(rune) ?? 0));
        kills += casts / juniorCasts(caster.magic, tier);
        add(used, spell, caster.worn, casts);
    }
    return kills >= MARGIN;
}
