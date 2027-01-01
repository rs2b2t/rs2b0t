// docs/reference/quest-fight-model.md
import { runesPerCast } from '../../../combat/CombatStyleLogic.js';
import { MIN_EAT_HP, foodForms, foodHealAmount } from '../../../combat/food.js';
import { FLICK_FLOOR, PRAYER_FLOOR, PROTECT_LEVEL } from '../prayer.js';
import { DEFAULT_ATTACK_TICKS, foeAttackParts, foePeakHit, meleeExchange, type Fighter, type Foe } from './melee.js';

/** Why: rolls, and the bonuses a caller leaves out, only make the fight cheaper than priced; a quarter matches the logged fights. */
export const FIGHT_INCOMING_SCALE = 1.25;
/** Ten minutes: a fight not won by then is called lost. */
export const FIGHT_MAX_TICKS = 1000;
/** `consume.rs2` adds 3 ticks to the action delay for each bite. */
export const BITE_TICKS = 3;
const EAT_GAP_TICKS = 2;
export const CAST_TICKS = 5;
/** Why: a cast misses and rolls 0 to its max, so 2.6 casts' maximums make one cast's expected damage. */
const CAST_DAMAGE_DIVISOR = 2.6;
/** One prayer point per 5 ticks under a 12-drain prayer with no prayer bonus (`prayer.rs2`). */
export const PRAYER_DRAIN_TICKS = 5;
/** Why: a flicked prayer is up through its drain tick only while the foe's beat is unknown, so it is priced at a quarter of a held one. */
const FLICK_DRAIN_TICKS = 4 * PRAYER_DRAIN_TICKS;
export const FOE_EAT_MAX_HITS = 2;

/** `magic_combat_spells.dbrow` maxhit, by spell name. */
export const SPELL_MAX_HIT: Readonly<Record<string, number>> = {
    'Wind Strike': 2, 'Water Strike': 4, 'Earth Strike': 6, 'Fire Strike': 8,
    'Wind Bolt': 9, 'Water Bolt': 10, 'Earth Bolt': 11, 'Fire Bolt': 12,
    'Wind Blast': 13, 'Water Blast': 14, 'Earth Blast': 15, 'Fire Blast': 16,
    'Wind Wave': 17, 'Water Wave': 18, 'Earth Wave': 19, 'Fire Wave': 20
};

/** One stretch of the account's offence; `actions` 0 means no limit. */
export interface FightPhase {
    name: string;
    perAction: number;
    actionTicks: number;
    actions: number;
    /** Runes one action spends, by lowercase name. */
    runes?: ReadonlyMap<string, number>;
}

/** Protect from Melee, held while points last, with doses drunk at the upkeep's floor; nothing under the prayer's level. */
export interface PrayerSupply {
    points: number;
    level: number;
    doses: number;
    /** Flicked on the foe's beat instead of held. */
    flicked?: boolean;
}

export interface FightSimInput {
    foe: Foe;
    fighter: Fighter;
    hp: number;
    maxHp: number;
    /** The foe's hitpoints left; all of them when absent. */
    foeHp?: number;
    phases: readonly FightPhase[];
    /** The heal of each bite, in the order the pack offers them. */
    bites: readonly number[];
    /** Eat at or under this even when the bite overheals, on top of the host's rule. */
    eatLine?: number;
    scale?: number;
    maxTicks?: number;
    /** Hitpoints a tick other attackers take, before the scale. */
    extra?: number;
    /** The other attackers hit in melee, so the prayer stops them too. */
    protectExtra?: boolean;
    prayer?: PrayerSupply;
}

export type FightEnd = 'dies' | 'runs out of time' | 'has nothing left to attack with';

export interface FightSimResult {
    won: boolean;
    ticks: number;
    minHp: number;
    endHp: number;
    bitesUsed: number;
    bitesLeft: number[];
    /** Actions each phase performed. */
    done: number[];
    prayerLeft?: PrayerSupply;
    how?: FightEnd;
}

/** The host's sustain pick: the first bite that heals without overheal, else any bite at the emergency floor or the eat line. */
export function pickBite(bites: readonly number[], hp: number, maxHp: number, eatLine = 0): number {
    if (bites.length === 0) return -1;
    const fits = bites.findIndex(heal => hp + heal <= maxHp);
    if (fits >= 0) return fits;
    return hp <= MIN_EAT_HP || hp <= eatLine ? 0 : -1;
}

/** Plays a fight tick by tick on expected values, eating and drinking by the host's rules. */
export function simulateFight(input: FightSimInput): FightSimResult {
    const scale = input.scale && input.scale > 0 ? input.scale : FIGHT_INCOMING_SCALE;
    const maxTicks = input.maxTicks && input.maxTicks > 0 ? input.maxTicks : FIGHT_MAX_TICKS;
    const foeTicks = input.foe.attackTicks > 0 ? input.foe.attackTicks : DEFAULT_ATTACK_TICKS;
    const parts = foeAttackParts(input.foe, input.fighter);
    const extra = (input.extra ?? 0) * scale;
    const maxHp = input.maxHp > 0 ? input.maxHp : input.hp;
    const bites = [...input.bites];
    const prayer = input.prayer ? { ...input.prayer } : undefined;
    const protects = prayer !== undefined && prayer.level >= PROTECT_LEVEL.melee;
    const drainTicks = prayer?.flicked ? FLICK_DRAIN_TICKS : PRAYER_DRAIN_TICKS;
    const doseAt = prayer?.flicked ? FLICK_FLOOR : PRAYER_FLOOR;
    let foeHp = input.foeHp && input.foeHp > 0 ? input.foeHp : input.foe.hitpoints;
    let hp = input.hp;
    let phase = 0;
    let nextAct = 1;
    let eatReady = 0;
    let prayedTicks = 0;
    const res: FightSimResult = { won: false, ticks: 0, minHp: hp, endHp: hp, bitesUsed: 0, bitesLeft: bites, done: input.phases.map(() => 0), prayerLeft: prayer };
    for (let t = 1; t <= maxTicks; t++) {
        res.ticks = t;
        const bite = t >= eatReady ? pickBite(bites, hp, maxHp, input.eatLine) : -1;
        if (bite >= 0) {
            hp = Math.min(hp + bites.splice(bite, 1)[0]!, maxHp);
            res.bitesUsed++;
            eatReady = t + EAT_GAP_TICKS;
            nextAct = Math.max(nextAct, t) + BITE_TICKS;
        } else {
            if (protects && prayer.points <= doseAt && prayer.doses > 0) {
                prayer.points = Math.min(prayer.points + prayerDosePoints(prayer.level), prayer.level);
                prayer.doses--;
            }
            if (t >= nextAct && phase < input.phases.length) {
                const p = input.phases[phase]!;
                foeHp -= p.perAction;
                res.done[phase]!++;
                nextAct = t + Math.max(p.actionTicks, 1);
                if (p.actions > 0 && res.done[phase]! >= p.actions) phase++;
            }
        }
        if (foeHp <= 0) {
            res.won = true;
            res.endHp = hp;
            return res;
        }
        const praying = protects && prayer.points > 0;
        if (praying && ++prayedTicks % drainTicks === 0) prayer.points--;
        if (t % foeTicks === 0) hp -= (praying ? parts.zap : parts.melee + parts.zap) * scale;
        if (!(praying && input.protectExtra)) hp -= extra;
        if (t % foeTicks === 0 || extra > 0) {
            res.minHp = Math.min(res.minHp, hp);
            if (hp <= 0) {
                res.endHp = hp;
                res.how = 'dies';
                return res;
            }
        }
    }
    res.endHp = hp;
    res.how = phase >= input.phases.length ? 'has nothing left to attack with' : 'runs out of time';
    return res;
}

/** `prayer_potion_effect`: 7 points and a quarter of the Prayer level. */
export function prayerDosePoints(level: number): number {
    return 7 + Math.floor(level / 4);
}

/** A tenth of the bites, at least one, kept for the walk out. */
export function spareBites(total: number): number {
    return Math.max(1, Math.floor(total / 10));
}

/** A fight is safe when it is won, never under one peak hit, and leaves the spare bites. */
export function judgeFight(res: FightSimResult, foe: Foe, bites: number): { ok: boolean; why: string } {
    const peak = foePeakHit(foe);
    const lowest = res.minHp.toFixed(0);
    if (!res.won) {
        return { ok: false, why: `the model has the account lose to ${foe.name}: it ${res.how} after ${res.ticks} ticks having eaten ${res.bitesUsed} of ${bites} bites (lowest ${lowest} hitpoints)` };
    }
    if (res.minHp < peak) {
        return { ok: false, why: `the model has the account at ${lowest} hitpoints at the worst of the fight with ${foe.name}, under its hardest hit (${peak})` };
    }
    if (bites === 0) {
        return { ok: false, why: `the pack holds no food: the model has the account beat ${foe.name} without eating (lowest ${lowest} hitpoints) but no bite is left for the walk out` };
    }
    if (bites - res.bitesUsed < spareBites(bites)) {
        return { ok: false, why: `the model uses ${res.bitesUsed} of the ${bites} bites against ${foe.name} and keeps none for the walk out` };
    }
    return { ok: true, why: '' };
}

/** Eat at twice the foe's peak hit, never under `base` and never over three quarters of max HP. */
export function foeEatLine(base: number, peakHit: number, maxHp: number): number {
    if (base <= 0) return base;
    const line = Math.max(base, FOE_EAT_MAX_HITS * peakHit);
    return maxHp > 0 ? Math.min(line, Math.max(base, Math.floor(maxHp * 3 / 4))) : line;
}

/** Start a fight with four peak hits and four fifths of max HP, whichever is more, capped at max HP. */
export function fightStartHp(maxHp: number, peakHit: number): number {
    if (maxHp <= 0) return 0;
    return Math.min(maxHp, Math.max(Math.floor(maxHp * 8 / 10), 4 * peakHit));
}

/** Bites left in one held item: a cake is three, a 2/3 cake two. */
export function bitesIn(name: string): number {
    const key = name.toLowerCase();
    for (const parent of ['cake', 'chocolate cake', 'plain pizza', 'meat pizza', 'anchovy pizza', 'pineapple pizza', 'redberry pie', 'meat pie', 'apple pie']) {
        const forms = foodForms(parent);
        const at = forms.indexOf(key);
        if (at >= 0) return forms.length - at;
    }
    return 1;
}

/** Each bite's heal, food by food in the policy's order, from inventory counts keyed by lowercase name. */
export function foodBites(inv: ReadonlyMap<string, number>, foods: readonly string[]): number[] {
    const out: number[] = [];
    const seen = new Set<string>();
    for (const food of foods) {
        for (const form of foodForms(food)) {
            if (seen.has(form)) continue;
            seen.add(form);
            const n = (inv.get(form) ?? 0) * bitesIn(form);
            for (let i = 0; i < n; i++) out.push(foodHealAmount(form));
        }
    }
    return out;
}

export function foodPoolHeal(inv: ReadonlyMap<string, number>, foods: readonly string[]): number {
    return foodBites(inv, foods).reduce((sum, heal) => sum + heal, 0);
}

/** Picks the spell to cast from the Magic level, a rune count and the wielded items, as `strikeSpell` does. */
export type SpellChooser = (magic: number, count: (rune: string) => number, wielded: string[]) => string | null;

/** The casts a rune stock pays for, asking the chooser before each cast; the stock is not changed. */
export function castPlan(stock: ReadonlyMap<string, number>, wielded: readonly string[], magic: number, choose: SpellChooser, maxCasts: number): FightPhase[] {
    const left = new Map(stock);
    const plan: FightPhase[] = [];
    for (let c = 0; c < maxCasts; c++) {
        const spell = choose(magic, rune => left.get(rune.toLowerCase()) ?? 0, [...wielded]);
        const costs = spell ? runesPerCast(spell, [...wielded]) : null;
        if (!spell || !costs || SPELL_MAX_HIT[spell] === undefined) break;
        const runes = new Map(costs.map(({ rune, count }) => [rune.toLowerCase(), count]));
        for (const [rune, count] of runes) left.set(rune, (left.get(rune) ?? 0) - count);
        const last = plan.at(-1);
        if (last?.name === spell) {
            last.actions++;
            continue;
        }
        plan.push({ name: spell, perAction: SPELL_MAX_HIT[spell]! / CAST_DAMAGE_DIVISOR, actionTicks: CAST_TICKS, actions: 1, runes });
    }
    return plan;
}

/** The account's swing as an unlimited phase; null when it cannot hurt the foe. */
export function meleePhase(p: Fighter, foe: Foe): FightPhase | null {
    if (p.attack <= 0 || p.strength <= 0) return null;
    const x = meleeExchange(p, foe);
    if (x.ourPerSwing <= 0) return null;
    return { name: 'melee', perAction: x.ourPerSwing, actionTicks: Math.max(p.attackTicks ?? DEFAULT_ATTACK_TICKS, p.shoots ? 1 : DEFAULT_ATTACK_TICKS), actions: 0 };
}

export function spellsOf(plan: readonly FightPhase[]): string {
    const names = plan.filter(p => p.name !== 'melee').map(p => `${p.actions} ${p.name}`);
    return names.length > 0 ? names.join(', then ') : 'no spell';
}

/** Whether the swing alone finishes a foe from where the fight stands, with the judge's margins. */
export function meleeOdds(foe: Foe, p: Fighter, hp: number, maxHp: number, foeHp: number, bites: readonly number[], eatLine?: number): { ok: boolean; why: string } {
    const swing = meleePhase(p, foe);
    if (!swing) return { ok: false, why: `no swing to finish ${foe.name} with (Attack ${p.attack}, Strength ${p.strength})` };
    const res = simulateFight({ foe, fighter: p, hp, maxHp, foeHp, phases: [swing], bites, eatLine });
    const verdict = judgeFight(res, foe, bites.length);
    if (verdict.ok) return verdict;
    return { ok: false, why: `meleeing ${foe.name} from ${hp} hitpoints at Attack ${p.attack}, Strength ${p.strength}, Defence ${p.defence}: ${verdict.why}` };
}
