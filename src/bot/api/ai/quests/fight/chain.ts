// docs/reference/quest-fight-model.md
import type { Fighter, Foe } from './melee.js';
import { castPlan, judgeFight, meleePhase, simulateFight, type FightPhase, type FightSimResult, type PrayerSupply, type SpellChooser } from './model.js';

/** Runes for the casts; what one foe spends is gone for the next. */
export interface CastSupply {
    /** Rune counts keyed by lowercase name. */
    runes: ReadonlyMap<string, number>;
    wielded: readonly string[];
    choose: SpellChooser;
    maxCasts?: number;
}

export interface FightChainInput {
    foes: readonly Foe[];
    /** The account's levels and bonuses, per foe when armour meets each damage type differently. */
    fighter: Fighter | ((foe: Foe) => Fighter);
    hp: number;
    maxHp: number;
    bites: readonly number[];
    /** The first foe's hitpoints left when the fight has begun. */
    firstFoeHp?: number;
    casts?: CastSupply;
    /** Swing once the runes run out; the default is to swing only when nothing is cast. */
    meleeAfterCasts?: boolean;
    eatLine?: (foe: Foe) => number;
    extra?: number;
    protectExtra?: boolean;
    prayer?: PrayerSupply;
}

export interface FightOdds {
    ok: boolean;
    /** False when max HP or the levels the offence needs are unread. */
    judged: boolean;
    why: string;
    sims: FightSimResult[];
}

const DEFAULT_MAX_CASTS = 400;

/** Prices foes fought one after the other with one pack, topping up between them by the host's rule. */
export function fightChain(input: FightChainInput): FightOdds {
    const odds: FightOdds = { ok: true, judged: false, why: '', sims: [] };
    const fighterFor = (foe: Foe): Fighter => (typeof input.fighter === 'function' ? input.fighter(foe) : input.fighter);
    const first = input.foes[0];
    if (input.maxHp <= 0 || !first) return odds;
    const probe = fighterFor(first);
    if (input.casts ? probe.magic <= 0 : probe.attack <= 0 || probe.strength <= 0) return odds;
    odds.judged = true;
    let hp = input.hp > 0 ? input.hp : input.maxHp;
    let bites = [...input.bites];
    const packBites = bites.length;
    const runes = new Map(input.casts?.runes ?? []);
    let prayer = input.prayer;
    for (const [i, foe] of input.foes.entries()) {
        const fits = (): number => bites.findIndex(heal => hp + heal <= input.maxHp);
        for (let b = fits(); b >= 0; b = fits()) hp += bites.splice(b, 1)[0]!;
        const fighter = fighterFor(foe);
        const phases: FightPhase[] = input.casts ? castPlan(runes, input.casts.wielded, Math.max(fighter.magic, 1), input.casts.choose, input.casts.maxCasts ?? DEFAULT_MAX_CASTS) : [];
        const swing = !input.casts || input.meleeAfterCasts ? meleePhase(fighter, foe) : null;
        if (swing) phases.push(swing);
        const res = simulateFight({
            foe,
            fighter,
            hp,
            maxHp: input.maxHp,
            foeHp: i === 0 ? input.firstFoeHp : undefined,
            phases,
            bites,
            eatLine: input.eatLine?.(foe),
            extra: input.extra,
            protectExtra: input.protectExtra,
            prayer
        });
        odds.sims.push(res);
        const verdict = judgeFight(res, foe, bites.length);
        if (!verdict.ok) {
            const where = input.foes.length > 1 ? `foe ${i + 1} of ${input.foes.length} (${bites.length} of the pack's ${packBites} bites left after the earlier ones): ` : '';
            return { ...odds, ok: false, why: where + verdict.why };
        }
        for (const [pi, n] of res.done.entries()) {
            for (const [rune, per] of phases[pi]!.runes ?? []) runes.set(rune, Math.max((runes.get(rune) ?? 0) - per * n, 0));
        }
        bites = res.bitesLeft;
        hp = Math.round(res.endHp);
        prayer = res.prayerLeft;
    }
    return odds;
}
