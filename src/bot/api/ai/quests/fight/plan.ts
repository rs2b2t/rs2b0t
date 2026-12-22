// docs/reference/quest-fight-model.md
import type Tile from '../../../../geometry/Tile.js';
import { ITEMS_BY_ID, ITEMS_BY_NAME } from '../../../../data/itemIndex.js';
import { foodHealAmount } from '../../../combat/food.js';
import type { QuestSnapshot, QuestStep } from '../engine/types.js';
import { QuestFood } from '../food.js';
import { fightEatLine } from './decide.js';
import { fighterVs, foePeakHit, ourHitChance, wornBonuses, type Fighter, type Foe } from './melee.js';
import { foodBites, judgeFight, meleePhase, simulateFight, type PrayerSupply } from './model.js';

/** A melee fight as its quest plans it before going. */
export interface PlannedFight {
    foe: Foe;
    /** Added to the account's hardest hit, as garlic does against Count Draynor. */
    extraHit?: number;
    /** Ticks before the foe leaves on its own. */
    lasts?: number;
    /** The fight flicks Protect from Melee when the account has the level. */
    flick?: boolean;
}

export interface FightAccount {
    fighter: Fighter;
    maxHp: number;
    prayer?: PrayerSupply;
}

/** Food the host can be asked for when a full pack of the configured one does not win. */
const STRONGER_FOODS = ['Lobster', 'Swordfish', 'Shark'];
const PACK = 28;

/** The account in a snapshot as this foe meets it; null while a level is unread. */
export function fightAccount(snap: QuestSnapshot, foe: Foe, worn: Iterable<number> = snap.wornIds ?? []): FightAccount | null {
    const { attack, strength, defence, magic, hitpoints } = snap;
    if (!attack || !strength || !defence || !hitpoints) return null;
    const prayer = snap.prayerLevel ? { points: snap.prayer ?? 0, level: snap.prayerLevel, doses: 0, flicked: true } : undefined;
    return { fighter: fighterVs({ attack, strength, defence, magic: magic ?? 1 }, wornBonuses(worn), foe), maxHp: hitpoints, prayer };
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

/** Whether the account wins with these bites, by the judge's margins; with none it must keep half its hitpoints. */
export function planFight(plan: PlannedFight, me: FightAccount, bites: readonly number[]): { ok: boolean; why: string } {
    const swing = meleePhase(me.fighter, plan.foe);
    if (!swing) return { ok: false, why: `no swing of the account hurts ${plan.foe.name}` };
    if (plan.extraHit) swing.perAction += ourHitChance(me.fighter, plan.foe) * plan.extraHit / 2;
    const result = simulateFight({
        foe: plan.foe, fighter: me.fighter, hp: me.maxHp, maxHp: me.maxHp, phases: [swing], bites,
        eatLine: fightEatLine(me.maxHp, foePeakHit(plan.foe)), maxTicks: plan.lasts, prayer: plan.flick ? me.prayer : undefined
    });
    if (bites.length === 0 && result.won && result.minHp * 2 >= me.maxHp) return { ok: true, why: '' };
    return judgeFight(result, plan.foe, bites.length);
}

/** The fewest bites of a food that win the fight; null when `most` of them do not. */
export function leastBites(plan: PlannedFight, me: FightAccount, heal: number, most: number): number | null {
    for (let bites = 0; bites <= most; bites++) {
        if (planFight(plan, me, Array<number>(bites).fill(heal)).ok) return bites;
    }
    return null;
}

/** Banked food for the fight, the one that heals most without overheal first and the cheaper on a tie; null when the bank cannot win it. */
function drawRations(snap: QuestSnapshot, plan: PlannedFight, me: FightAccount, foods: readonly string[], held: readonly number[], room: number): { name: string; qty: number }[] | null {
    const useful = (name: string): number => Math.min(foodHealAmount(name), me.maxHp - fightEatLine(me.maxHp, foePeakHit(plan.foe)));
    const shelf = [...foods].sort((a, b) => useful(b) - useful(a) || foodHealAmount(a) - foodHealAmount(b));
    const bites = [...held];
    const items: { name: string; qty: number }[] = [];
    for (const name of shelf) {
        const each = foodBites(new Map([[name.toLowerCase(), 1]]), [name]);
        const stock = Math.min(room, snap.bank?.get(name.toLowerCase()) ?? 0);
        for (let qty = 1; qty <= stock; qty++) {
            bites.push(...each);
            if (planFight(plan, me, bites).ok) return [...items, { name, qty }];
        }
        if (stock > 0) items.push({ name, qty: stock });
        room -= stock;
    }
    return null;
}

/** The step that packs the food a planned fight takes: a bank draw, an order for the host, or a wait that names why no food wins. Null when the pack wins it or a level is unread. */
export function rationStep(snap: QuestSnapshot, plan: PlannedFight, foods: readonly string[], bank?: Tile, worn?: Iterable<number>): QuestStep | null {
    const me = fightAccount(snap, plan.foe, worn);
    if (!me) return null;
    const held = foodBites(snap.inv, foods);
    const verdict = planFight(plan, me, held);
    if (verdict.ok) return null;
    if (!snap.bankKnown) return { kind: 'scanBank', bank };
    const room = snap.freeSlots ?? PACK;
    const items = drawRations(snap, plan, me, foods, held, room);
    if (items) return { kind: 'withdraw', items, bank };
    for (const item of [QuestFood.name ?? 'Trout', ...STRONGER_FOODS]) {
        const count = leastBites(plan, me, foodHealAmount(item), room + held.length);
        if (count !== null) return { kind: 'wait', reason: `restock ${count} ${item} to fight ${plan.foe.name}`, prepareFood: { item, count } };
    }
    return { kind: 'wait', reason: verdict.why };
}
