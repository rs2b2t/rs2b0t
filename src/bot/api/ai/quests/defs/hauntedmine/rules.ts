// Treus Dayth's fight as pure rules: his price, the teleport out, the casts the pack spends and when to leave.
import { SPELL_DB, STAFF_RUNES } from '../../../../../data/spelldb.js';
import { castsAvailable, runesPerCast } from '../../../../combat/CombatStyleLogic.js';
import { CAST_TICKS, castPlan, foeEatLine, judgeFight, simulateFight, type FightPhase, type FightSimResult } from '../../fight/model.js';
import { foePeakHit, type Fighter, type Foe } from '../../fight/melee.js';
import { EXITS, RUNE_NAMES, type HmExit } from './areas.js';

// Why: he never swings himself; the room's machinery strikes every five ticks for up to 15 and lands a third of its blows whatever the defence (hauntedmine_boss_ghost.rs2).
export const TREUS: Foe = {
    name: 'Treus Dayth', attack: 70, strength: 70, defence: 100, magic: 1, ranged: 1, hitpoints: 100, attackTicks: 5,
    attackBonus: 0, strengthBonus: 0, defenceBonus: 5, damageType: 'crush', zap: { max: 15, share: 1, lands: 1 / 3 }
};

/** Under Protect from Missiles the pickaxe's 15 becomes 10, and the carts and cranes hit for 10 anyway. */
export const TREUS_PRAYED: Foe = { ...TREUS, zap: { max: 10, share: 1, lands: 1 / 3 } };

export const HM_FIGHT = {
    /** Casts fired, or sent unfired, with nothing landed: the stand or the spell is wrong. */
    NO_HIT_CASTS: 4,
    /** Fired casts in a row that took nothing off his bar, once something has. */
    STALL_CASTS: 6,
    /** Under this share of his bar left, a stall is the finish: his last hitpoints sit out a float. */
    FINISH_SHARE: 0.15,
    SPEND_CASTS: 5,
    SPEND_BITES: 4,
    SPEND_SPARE: 5,
    /** Bites kept for the walk out. */
    MIN_LEAVE_BITES: 2,
    /** The walk from the room's far side to the door and up the light stairs. */
    WALK_OUT_TICKS: 30,
    IDLE_GIVE_UP_MS: 25_000,
    /** Teleports tried before the walk out. */
    EXIT_CASTS: 2,
    /** He despawns 1000 ticks after he is called; the cutscene takes some. */
    MAX_TICKS: 900,
    /** Each action's share of his floats: half the blows send him about 14 ticks to another corner and the walk to see him is about 6 more. */
    GHOST_MOVE_TICKS: 10,
    /** The machinery's blow as priced: every float resets its timer, one blow in four more than its own five ticks. */
    BLOW_TICKS: 4,
    /** The same under Protect from Missiles, and the ticks a point of it is priced at: 63 fights elsewhere took a blow every 5.5 ticks and 5 points at most. */
    PRAYED_BLOW_TICKS: 5,
    PRAYED_POINT_TICKS: 25,
    /** Casts the kit carries runes for. */
    KIT_CASTS: 45
} as const;

export function peakOf(prayed: boolean): number {
    return foePeakHit(prayed ? TREUS_PRAYED : TREUS);
}

/** Three blows: the walk out starts here. */
export function leaveLine(peak: number): number {
    return 3 * peak;
}

/** Hitpoints a walk of `ticks` takes: a blow every five ticks, half of them landing, and one burst over. */
export function walkOutNeed(ticks: number, peak: number): number {
    return Math.floor((Math.floor(ticks / 5) + 2 + 1) / 2) * peak + peak;
}

/** Eat at the foe's line, ten over the leave line, never at full. */
export function fightEatLine(peak: number, maxHp: number): number {
    return Math.min(Math.max(foeEatLine(20, peak, maxHp), leaveLine(peak) + 10), maxHp - 1);
}

// --- Runes ------------------------------------------------------------------------------------------------------------------------

/** Rune names a wielded staff supplies, lowercase. */
function staffRunes(wielded: readonly string[]): Set<string> {
    const out = new Set<string>();
    for (const item of wielded) {
        const runes = Object.entries(STAFF_RUNES).find(([staff]) => staff.toLowerCase() === item.toLowerCase())?.[1] ?? [];
        for (const rune of runes) out.add(rune.toLowerCase());
    }
    return out;
}

/** The runes one cast of an exit spends past the staff. */
export function exitCost(exit: HmExit, wielded: readonly string[]): { id: number; count: number }[] {
    const staff = staffRunes(wielded);
    return exit.runes.filter(r => !staff.has((RUNE_NAMES.get(r.id) ?? '').toLowerCase()));
}

/** The teleport out the pack pays, fewest runes past the staff first, then the lowest; null for none. */
export function exitFor(pack: ReadonlyMap<number, number>, wielded: readonly string[], magic: number): HmExit | null {
    const payable = EXITS.filter(e => e.level <= magic && exitCost(e, wielded).every(r => (pack.get(r.id) ?? 0) >= r.count));
    const size = (e: HmExit): number => exitCost(e, wielded).reduce((n, r) => n + r.count, 0);
    return [...payable].sort((a, b) => size(a) - size(b) || a.level - b.level)[0] ?? null;
}

/** The pack's runes by lowercase name, one exit's cost held back: those are never cast at him. */
export function fightStock(pack: ReadonlyMap<number, number>, exit: HmExit | null, wielded: readonly string[]): Map<string, number> {
    const held = new Map<number, number>(pack);
    for (const r of exit ? exitCost(exit, wielded) : []) held.set(r.id, Math.max((held.get(r.id) ?? 0) - r.count, 0));
    const out = new Map<string, number>();
    for (const [id, name] of RUNE_NAMES) out.set(name.toLowerCase(), held.get(id) ?? 0);
    return out;
}

/** The strikes, bolts and blasts the kit casts, by max hit. */
const MAX_HIT: Readonly<Record<string, number>> = {
    'Wind Strike': 2, 'Water Strike': 4, 'Earth Strike': 6, 'Fire Strike': 8, 'Wind Bolt': 9, 'Water Bolt': 10, 'Earth Bolt': 11,
    'Fire Bolt': 12, 'Wind Blast': 13, 'Water Blast': 14, 'Earth Blast': 15, 'Fire Blast': 16
};
const COMBAT_SPELLS = Object.keys(MAX_HIT).filter(name => SPELL_DB[name] !== undefined);

/** The hardest-hitting spell up to Fire Blast the stock pays a cast of. */
export function chooseSpell(magic: number, count: (rune: string) => number, wielded: string[]): string | null {
    let best: string | null = null;
    for (const name of COMBAT_SPELLS) {
        if (SPELL_DB[name]!.level > magic || castsAvailable(name, wielded, count) < 1) continue;
        if (!best || (MAX_HIT[name] ?? 0) > (MAX_HIT[best] ?? 0)) best = name;
    }
    return best;
}

/** The best spell the kit carries runes for at a Magic level, and its runes for `casts` casts by id. */
export function kitSpell(magic: number, wielded: string[], casts: number): { spell: string; runes: { id: number; qty: number }[] } | null {
    const spell = chooseSpell(magic, () => Number.POSITIVE_INFINITY, wielded);
    if (!spell) return null;
    const ids = new Map([...RUNE_NAMES].map(([id, name]) => [name.toLowerCase(), id]));
    const runes = (runesPerCast(spell, wielded) ?? []).flatMap(r => {
        const id = ids.get(r.rune.toLowerCase());
        return id === undefined ? [] : [{ id, qty: r.count * casts }];
    });
    return { spell, runes };
}

// --- When to leave -----------------------------------------------------------------------------------------------------------------

export interface HmTally {
    /** Casts sent, fired (Magic xp came), fired without hurting him, sent without firing in a row. */
    sent: number;
    fired: number;
    duds: number;
    unfired: number;
    /** Hitpoints taken off him, from the Hitpoints xp. */
    dealt: number;
    eaten: number;
}

export function newTally(): HmTally {
    return { sent: 0, fired: 0, duds: 0, unfired: 0, dealt: 0, eaten: 0 };
}

/** One cast's reading: Magic xp says it fired, Hitpoints xp what it took off him (4 hitpoints xp for 3 damage, rounded as the engine does). */
export function tallyCast(t: HmTally, magicXp: number, hitpointsXp: number): void {
    t.sent++;
    if (magicXp <= 0) {
        t.unfired++;
        return;
    }
    t.fired++;
    t.unfired = 0;
    const hurt = hitpointsXp > 0 ? Math.floor((hitpointsXp * 3 + 2) / 4) : 0;
    if (hurt > 0) {
        t.dealt += hurt;
        t.duds = 0;
    } else {
        t.duds++;
    }
}

export function barLeft(t: HmTally): number {
    return Math.max(TREUS.hitpoints - t.dealt, 0) / TREUS.hitpoints;
}

export interface HmLeaveInput {
    tally: HmTally;
    hp: number;
    /** Each bite's heal. */
    bites: readonly number[];
    peak: number;
    idleMs: number;
}

/** Why the fight is left now, or null to fight on. */
export function leaveReason(r: HmLeaveInput): string | null {
    const t = r.tally;
    const landed = t.dealt > 0;
    const left = barLeft(t);
    const line = leaveLine(r.peak);
    if (r.hp > 0 && r.hp <= line) return `${r.hp} hitpoints, at the leave line ${line}`;
    if (!landed && Math.max(t.fired, t.sent - t.fired) >= HM_FIGHT.NO_HIT_CASTS) {
        return `${t.sent} cast(s) sent, ${t.fired} fired, nothing landed`;
    }
    if (r.idleMs >= HM_FIGHT.IDLE_GIVE_UP_MS) return `no cast for ${Math.round(r.idleMs / 1000)}s`;
    if (landed && left > HM_FIGHT.FINISH_SHARE && t.duds >= HM_FIGHT.STALL_CASTS) return `${t.duds} fired casts in a row took nothing off his bar`;
    if (landed && left > HM_FIGHT.FINISH_SHARE && t.unfired >= HM_FIGHT.STALL_CASTS) return `${t.unfired} casts in a row did not fire`;
    if (r.bites.length <= HM_FIGHT.MIN_LEAVE_BITES) return `${r.bites.length} bite(s) left`;
    const food = r.bites.reduce((n, b) => n + b, 0);
    const need = walkOutNeed(HM_FIGHT.WALK_OUT_TICKS, r.peak);
    if (r.hp + food < need + r.peak) return `${r.hp} hitpoints and ${food} in food are under the walk out's ${need + r.peak}`;
    const spare = r.bites.length - HM_FIGHT.MIN_LEAVE_BITES;
    if (landed && t.eaten >= 2 && left < 0.9 && (t.fired >= HM_FIGHT.SPEND_CASTS || t.eaten >= HM_FIGHT.SPEND_BITES || spare < HM_FIGHT.SPEND_SPARE)) {
        const more = t.eaten * left / (1 - left);
        if (more > spare) return `at ${t.eaten} bites for ${t.dealt} damage the rest of his bar wants ${more.toFixed(1)} bites, over the ${spare} spare`;
    }
    return null;
}

/** His last hitpoints sit out a float: casts that miss then are not a stall. */
export function finishHold(t: HmTally, sinceCastMs: number): boolean {
    return barLeft(t) <= HM_FIGHT.FINISH_SHARE && t.duds >= 2 && sinceCastMs < 9000;
}

// --- The price ----------------------------------------------------------------------------------------------------------------------

export interface HmPriceInput {
    fighter: Fighter;
    hp: number;
    maxHp: number;
    bites: readonly number[];
    /** The fight's runes by lowercase name (the exit's held back). */
    stock: ReadonlyMap<string, number>;
    wielded: readonly string[];
    /** Null for an account that cannot pray Protect from Missiles. */
    prayer: { points: number; level: number; doses: number } | null;
}

export interface HmPrice {
    ok: boolean;
    why: string;
    pray: boolean;
}

function sim(input: HmPriceInput, foe: Foe, blowTicks: number): { res: FightSimResult; phases: FightPhase[] } {
    const peak = foePeakHit(foe);
    const bites = [...input.bites];
    let hp = input.hp > 0 ? input.hp : input.maxHp;
    const start = Math.min(input.maxHp, Math.max(Math.floor(input.maxHp * 8 / 10), 4 * peak));
    while (hp < start && bites.length > 0) hp = Math.min(hp + bites.shift()!, input.maxHp);
    // Why: no swing after the casts; Defence 100 and corners a swing may not reach make a pack whose casts run out a lost fight.
    const phases = castPlan(input.stock, input.wielded, Math.max(input.fighter.magic, 1), chooseSpell, 400)
        .map(p => ({ ...p, actionTicks: CAST_TICKS + HM_FIGHT.GHOST_MOVE_TICKS }));
    const res = simulateFight({
        foe: { ...foe, attackTicks: blowTicks }, fighter: input.fighter, hp, maxHp: input.maxHp, phases, bites,
        eatLine: fightEatLine(peak, input.maxHp), maxTicks: HM_FIGHT.MAX_TICKS
    });
    return { res, phases };
}

/** The kit's margins over the model: the leave line kept, the walk out's food left, half again the casts and bites the model spends. */
function judgeKit(input: HmPriceInput, foe: Foe, res: FightSimResult, phases: readonly FightPhase[]): string | null {
    const verdict = judgeFight(res, foe, input.bites.length);
    if (!verdict.ok) return verdict.why;
    const peak = foePeakHit(foe);
    if (res.minHp <= leaveLine(peak)) return `the model's lowest ${res.minHp.toFixed(0)} hitpoints reach the leave line ${leaveLine(peak)}`;
    const leftFood = res.bitesLeft.reduce((n, b) => n + b, 0);
    if (res.endHp + leftFood < walkOutNeed(HM_FIGHT.WALK_OUT_TICKS, peak) + peak || res.bitesLeft.length < HM_FIGHT.MIN_LEAVE_BITES) {
        return `the model ends on ${res.endHp.toFixed(0)} hitpoints and ${res.bitesLeft.length} bites, short of the walk out`;
    }
    const used = res.done.reduce((n, d) => n + d, 0);
    const casts = phases.reduce((n, p) => n + p.actions, 0);
    if (casts < Math.ceil(1.5 * used)) return `the runes pay ${casts} casts, under half again the ${used} the model fires`;
    if (input.bites.length < Math.ceil(1.5 * res.bitesUsed) + HM_FIGHT.MIN_LEAVE_BITES) {
        return `${input.bites.length} bites, under half again the ${res.bitesUsed} the model eats and the walk out's ${HM_FIGHT.MIN_LEAVE_BITES}`;
    }
    if (input.bites.reduce((n, b) => n + b, 0) < 200) return 'the food heals under 200';
    return null;
}

/** Treus Dayth priced on the pack: unprayed first, then under Protect from Missiles while the bar and the doses last the fight. */
export function priceTreus(input: HmPriceInput): HmPrice {
    if (input.maxHp <= 0 || input.fighter.magic <= 0) return { ok: true, why: 'levels unread', pray: false };
    const plain = sim(input, TREUS, HM_FIGHT.BLOW_TICKS);
    if (plain.phases.length === 0) return { ok: false, why: 'the pack pays no combat cast at him', pray: false };
    const why = judgeKit(input, TREUS, plain.res, plain.phases);
    if (!why) return { ok: true, why: '', pray: false };
    if (!input.prayer) return { ok: false, why, pray: false };
    const prayed = sim(input, TREUS_PRAYED, HM_FIGHT.PRAYED_BLOW_TICKS);
    const pwhy = judgeKit(input, TREUS_PRAYED, prayed.res, prayed.phases);
    const p = input.prayer;
    const points = Math.min(p.points, p.level) + p.doses * (7 + Math.floor(p.level / 4));
    const need = Math.floor(prayed.res.ticks / HM_FIGHT.PRAYED_POINT_TICKS) + 4;
    if (!pwhy && points >= need) return { ok: true, why: '', pray: true };
    return {
        ok: false,
        pray: false,
        why: pwhy ? `${why}; under Protect from Missiles too: ${pwhy}`
            : `${why}; under Protect from Missiles it wins in ${prayed.res.ticks} ticks but the bar and ${p.doses} doses hold ${points} of the ${need} points it drains`
    };
}
