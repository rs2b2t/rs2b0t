// docs/reference/quest-fight-model.md
import type Tile from '../../../../geometry/Tile.js';
import { ITEMS_BY_ID, ITEMS_BY_NAME } from '../../../../data/itemIndex.js';
import { foodHealAmount } from '../../../combat/food.js';
import type { QuestSnapshot, QuestStep } from '../engine/types.js';
import { restorePrayer } from '../exec/altar.js';
import { QuestFood } from '../food.js';
import { PROTECT_LEVEL } from '../prayer.js';
import { strikeSpell } from '../strike.js';
import { castPhase } from './casts.js';
import { fightEatLine } from './decide.js';
import { archerVs, fighterVs, foePeakHit, ourHitChance, spoilsSpells, wornBonuses, type Fighter, type Foe } from './melee.js';
import { foodBites, judgeFight, meleePhase, simulateFight, type PrayerSupply } from './model.js';

interface Verdict {
    ok: boolean;
    why: string;
}

/** A fight as its quest plans it before going. */
export interface PlannedFight {
    foe: Foe;
    /** The ranged strength of the arrows it is shot with; it is fought in melee when absent. */
    arrows?: number;
    /** The strongest Strike the account casts is thrown at it within its reach, with no metal worn. */
    strikes?: boolean;
    /** Added to the account's hardest hit, as garlic does against Count Draynor. */
    extraHit?: number;
    /** Ticks before the foe leaves on its own. */
    lasts?: number;
    /** Ticks in which it heals a point, for one that heals faster than the judge's margins cover. */
    healTicks?: number;
    /** The fight flicks Protect from Melee when the account has the level. */
    flick?: boolean;
}

interface FightAccount {
    fighter: Fighter;
    maxHp: number;
    prayer?: PrayerSupply;
}

/** Food the host can be asked for when a full pack of the configured one does not win. */
const STRONGER_FOODS = ['Lobster', 'Swordfish', 'Shark'];
const PACK = 28;
/** Points under which a flicked fight is planned as one without prayer: it spends one every five ticks that go into a walk or a bite. */
const FLICK_POINTS = 10;

/** The account in a snapshot as this foe meets it; null while a level is unread. */
export function fightAccount(snap: QuestSnapshot, foe: Foe, worn: Iterable<number> = snap.wornIds ?? [], arrows?: number): FightAccount | null {
    const { attack, strength, ranged, defence, magic = 1, hitpoints } = snap;
    if (!attack || !strength || !defence || !hitpoints) return null;
    const { prayer: points = 0, prayerLevel } = snap;
    const prayer = prayerLevel && points >= FLICK_POINTS ? { points, level: prayerLevel, doses: 0, flicked: true } : undefined;
    const bonuses = wornBonuses(worn);
    const fighter = arrows === undefined
        ? fighterVs({ attack, strength, defence, magic }, bonuses, foe)
        : archerVs({ ranged: ranged ?? 1, defence, magic }, bonuses, arrows, foe);
    return { fighter, maxHp: hitpoints, prayer };
}

/** The snapshot with these pieces on in place of what they push off, for a fight judged before its kit is out of the bank. */
export function wearing(snap: QuestSnapshot, names: readonly string[]): QuestSnapshot {
    const slots = new Map<string, number>([...snap.wornIds ?? []].map(id => [ITEMS_BY_ID.get(id)?.slot ?? `${id}`, id]));
    for (const name of names) {
        const piece = ITEMS_BY_NAME.get(name.toLowerCase())?.find(item => item.slot);
        if (piece?.slot) slots.set(piece.slot, piece.id);
    }
    return { ...snap, wornIds: new Set(slots.values()) };
}

/** A planned fight and the account as its foe meets it. */
interface Bout {
    plan: PlannedFight;
    me: FightAccount;
}

/** Plays one fight from these hitpoints; `hp` and `left` are what the next one starts on. */
function play({ plan, me }: Bout, bites: readonly number[], hp: number): Verdict & { hp: number; left: readonly number[] } {
    const { magic } = me.fighter;
    const swing = plan.strikes ? castPhase(magic, strikeSpell(magic) ?? '', plan.foe) : meleePhase(me.fighter, plan.foe);
    if (!swing) return { ok: false, why: `no swing of the account hurts ${plan.foe.name}`, hp, left: bites };
    if (plan.extraHit) swing.perAction += ourHitChance(me.fighter, plan.foe) * plan.extraHit / 2;
    if (plan.healTicks) swing.perAction -= swing.actionTicks / plan.healTicks;
    if (swing.perAction <= 0) return { ok: false, why: `${plan.foe.name} heals faster than the account hurts it`, hp, left: bites };
    const result = simulateFight({
        foe: plan.foe, fighter: me.fighter, hp, maxHp: me.maxHp, phases: [swing], bites,
        eatLine: fightEatLine(me.maxHp, foePeakHit(plan.foe)), maxTicks: plan.lasts, prayer: plan.flick ? me.prayer : undefined
    });
    const unaided = bites.length === 0 && result.won && result.minHp * 2 >= me.maxHp;
    const verdict = unaided ? { ok: true, why: '' } : judgeFight(result, plan.foe, bites.length);
    return { ...verdict, hp: result.endHp, left: result.bitesLeft };
}

// Why: the judge wants a spare bite of a pack that is eaten from, and one or two of them must not send home an account that wins on none.
/** Whether the account wins the fights one after the other on one pack, by the judge's margins; with no bites it must keep half its hitpoints. */
function planBouts(bouts: readonly Bout[], bites: readonly number[]): Verdict {
    const verdict = playRow(bouts, bites);
    return verdict.ok || bites.length === 0 || !playRow(bouts, []).ok ? verdict : { ok: true, why: '' };
}

function playRow(bouts: readonly Bout[], bites: readonly number[]): Verdict {
    let hp = bouts[0]?.me.maxHp ?? 0;
    let left = bites;
    for (const bout of bouts) {
        const end = play(bout, left, hp);
        if (!end.ok) return { ok: false, why: end.why };
        ({ hp, left } = end);
    }
    return { ok: true, why: '' };
}

/** The planned fights with the account as each foe meets it in these pieces; empty while a level is unread. */
function boutsOf(snap: QuestSnapshot, plans: readonly PlannedFight[], kit: readonly number[] = [...snap.wornIds ?? []]): Bout[] {
    return plans.flatMap(plan => {
        const me = fightAccount(snap, plan.foe, plan.strikes ? kit.filter(id => !spoilsSpells(id)) : kit, plan.arrows);
        return me ? [{ plan, me }] : [];
    });
}

export function planFight(plan: PlannedFight, me: FightAccount, bites: readonly number[]): Verdict {
    return planBouts([{ plan, me }], bites);
}

/** The fewest bites of a food that win the fight; null when `most` of them do not. */
export function leastBites(plan: PlannedFight, me: FightAccount, heal: number, most: number): number | null {
    return fewest([{ plan, me }], heal, most);
}

/** The same for a row of fights met on one pack; 0 while a level is unread. */
export function leastFood(snap: QuestSnapshot, plans: readonly PlannedFight[], heal: number, most: number): number | null {
    return fewest(boutsOf(snap, plans), heal, most);
}

/** Whether the pack as it stands wins a row of fights; true while a level is unread. */
export function packWins(snap: QuestSnapshot, plans: readonly PlannedFight[], foods: readonly string[]): boolean {
    return planBouts(boutsOf(snap, plans), foodBites(snap.inv, foods)).ok;
}

/** Whether the account wins a row of fights without a bite of food; true while a level is unread. */
export const winsUnfed = (snap: QuestSnapshot, plans: readonly PlannedFight[]): boolean => packWins({ ...snap, inv: new Map() }, plans, []);

function fewest(bouts: readonly Bout[], heal: number, most: number): number | null {
    for (let bites = 0; bites <= most; bites++) {
        if (planBouts(bouts, Array<number>(bites).fill(heal)).ok) return bites;
    }
    return null;
}

/** Banked food for the fights, the one that heals most without overheal first and the cheaper on a tie; null when the bank cannot win them. */
function drawRations(snap: QuestSnapshot, bouts: readonly Bout[], foods: readonly string[], held: readonly number[], room: number): { name: string; qty: number }[] | null {
    const least = Math.min(...bouts.map(({ plan, me }) => me.maxHp - fightEatLine(me.maxHp, foePeakHit(plan.foe))));
    const useful = (name: string): number => Math.min(foodHealAmount(name), least);
    const shelf = [...foods].sort((a, b) => useful(b) - useful(a) || foodHealAmount(a) - foodHealAmount(b));
    const bites = [...held];
    const items: { name: string; qty: number }[] = [];
    for (const name of shelf) {
        const each = foodBites(new Map([[name.toLowerCase(), 1]]), [name]);
        const stock = Math.min(room, snap.bank?.get(name.toLowerCase()) ?? 0);
        for (let qty = 1; qty <= stock; qty++) {
            bites.push(...each);
            if (planBouts(bouts, bites).ok) return [...items, { name, qty }];
        }
        if (stock > 0) items.push({ name, qty: stock });
        room -= stock;
    }
    return null;
}

/** The step that fills a bar too low to flick on; null when it is not, or the account has no Protect from Melee. */
export function altarStep(snap: QuestSnapshot): QuestStep | null {
    const dry = (snap.prayerLevel ?? 0) >= PROTECT_LEVEL.melee && (snap.prayer ?? 0) < FLICK_POINTS;
    return dry ? { kind: 'custom', name: 'restore prayer at an altar', run: restorePrayer } : null;
}

/** The step that packs the food a planned fight takes, or a row of them met on one pack: a bank draw, an altar for one that is flicked, an order for the host, or a wait that names why no food wins. Null when the pack wins or a level is unread. */
export function rationStep(snap: QuestSnapshot, plans: PlannedFight | readonly PlannedFight[], foods: readonly string[], bank?: Tile, worn?: Iterable<number>): QuestStep | null {
    const bouts = boutsOf(snap, [plans].flat(), [...worn ?? snap.wornIds ?? []]);
    const held = foodBites(snap.inv, foods);
    const verdict = planBouts(bouts, held);
    if (verdict.ok) return null;
    const flicks = bouts.some(({ plan }) => plan.flick);
    const altar = flicks ? altarStep(snap) : null;
    if (altar) return altar;
    if (!snap.bankKnown) return { kind: 'scanBank', bank };
    const room = snap.freeSlots ?? PACK;
    const items = drawRations(snap, bouts, foods, held, room);
    if (items) return { kind: 'withdraw', items, bank };
    for (const item of [QuestFood.name ?? 'Trout', ...STRONGER_FOODS]) {
        const count = fewest(bouts, foodHealAmount(item), room + held.length);
        if (count !== null) return { kind: 'wait', reason: `restock ${count} ${item} to fight ${[...new Set(bouts.map(({ plan }) => plan.foe.name))].join(', ')}`, prepareFood: { item, count } };
    }
    const unprotected = flicks && (snap.prayerLevel ?? 0) < PROTECT_LEVEL.melee;
    return { kind: 'wait', reason: unprotected ? `${verdict.why}; Protect from Melee, Prayer ${PROTECT_LEVEL.melee}, spares most of the food` : verdict.why };
}

/** The same for fights with a way back to the bank between them: it leaves the last ones for another trip where one pack does not win them all. */
export function rowRations(snap: QuestSnapshot, plans: readonly PlannedFight[], foods: readonly string[], bank?: Tile): QuestStep | null {
    let order: QuestStep | null = null;
    for (let fights = plans.length; ; fights--) {
        const step = rationStep(snap, plans.slice(0, fights), foods, bank);
        if (step?.kind !== 'wait') return step;
        if (step.prepareFood) order ??= step;
        if (fights <= 1) return order ?? step;
    }
}
