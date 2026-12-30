// docs/reference/quest-provisioning.md
import { itemName } from '../../../../data/itemName.js';
import type { QuestStatus } from '../../../ui/questlog/Quests.js';
import type { QuestItem } from '../types.js';
import { waitStep } from './questSteps.js';
import { UNBANKABLE_IDS } from './room.js';
import { cachedBankId, heldId } from './snapshotItems.js';
import type { QuestSnapshot, QuestStep } from './types.js';

export function planItemFromBank(
    snap: QuestSnapshot,
    item: { name: string; id: number },
    qty = 1
): 'scanBank' | { name: string; id: number; qty: number } | null {
    const shortfall = qty - heldId(snap, item.id);
    if (shortfall <= 0) return null;
    if (!snap.bankKnown) return 'scanBank';

    const available = cachedBankId(snap, item.id);
    return available > 0 ? { name: item.name, id: item.id, qty: Math.min(shortfall, available) } : null;
}

interface ProvisionPlan {
    withdraw: { name: string; qty: number; id?: number }[];
    gather: { name: string; need: number }[];
    blocked: string[];
    satisfied: boolean;
}

export function planProvisioning(
    items: QuestItem[],
    inv: Map<string, number>,
    bank: Map<string, number>,
    worn: ReadonlyMap<string, number> = new Map(),
    ids: Pick<QuestSnapshot, 'invIds' | 'wornIds' | 'bankIds'> = {}
): ProvisionPlan {
    const plan: ProvisionPlan = { withdraw: [], gather: [], blocked: [], satisfied: true };
    for (const item of items) {
        const key = item.name.toLowerCase();
        const have = item.id === undefined
            ? (inv.get(key) ?? 0) + (worn.get(key) ?? 0)
            : (ids.invIds?.get(item.id) ?? 0) + (ids.wornIds?.has(item.id) ? 1 : 0);
        if (have >= item.qty) {
            continue;
        }
        plan.satisfied = false;
        let short = item.qty - have;
        const banked = item.id === undefined ? bank.get(key) ?? 0 : ids.bankIds?.get(item.id) ?? 0;
        if (banked > 0) {
            const take = Math.min(short, banked);
            plan.withdraw.push({ name: item.name, qty: take, id: item.id });
            short -= take;
        }
        if (short > 0) {
            if (item.kind === 'mustHave') {
                plan.blocked.push(`${item.name} x${item.qty}`);
            } else {
                plan.gather.push({ name: item.name, need: short });
            }
        }
    }
    return plan;
}

/** Spending money a quest keeps in the pack unless its module names another figure. */
export const COIN_FLOAT = 1000;

/** Purse below which a counter trip is worth making, well under anything a quest asks for. */
const BUY_TOPUP_DIVISOR = 4;

/**
 * Why: topping up to the item's own estimate left 20 gp after a loaf and the next boat fare emptied it, so Merlin's Crystal ran dry and walked back for another 20.
 * Why: the trip refills a float, and only once the purse is a quarter of it, so nothing returns to the bank between 2 cheap buys.
 */
export function buyPurseTopUp(held: number, estGp: number): { need: boolean; draw: number } {
    const target = Math.max(estGp, COIN_FLOAT);
    return held >= Math.ceil(target / BUY_TOPUP_DIVISOR)
        ? { need: false, draw: 0 }
        : { need: true, draw: target - held };
}

/**
 * Why: a purse over a quarter of the float but under the price is refused at the counter every time, and `buyPurseTopUp` never sends it to the bank.
 * Why: the estimate covers the counter's whole list, so the trip is made only once the counter has refused.
 */
export function refusedPurseDraw(held: number, estGp: number): number {
    return held < estGp ? Math.max(estGp, COIN_FLOAT) - held : 0;
}

/**
 * Why: the bot starts carrying anything and the quest before this one leaves anything behind, so every quest provisions from empty.
 * Why: the journal is the only gate, since a quest underway may carry the only copy of something (Shield of Arrav's chest and Straven both re-check the bank, so a swept store key and shield half never come back).
 */
export function shouldFreshenPack(
    journal: QuestStatus,
    usedSlots: number,
    alreadyFresh: boolean
): boolean {
    if (usedSlots === 0 || alreadyFresh) {
        return false;
    }
    return journal === 'notStarted';
}

/**
 * Why: the provisioning block re-runs every tick while a quest is still gathering, so topping a float up sent the bot back to the bank each time it ate a lobster or drank a dose.
 * Why: `drawn` closes the float for the quest once the pack has held it, and an empty bank leaves it open so a restock is still honoured.
 */
export function floatDrawPlan(
    held: number,
    banked: number,
    target: number,
    alreadyDrawn: boolean
): { qty: number; drawn: boolean } {
    if (alreadyDrawn || held >= target) {
        return { qty: 0, drawn: true };
    }
    return { qty: Math.max(0, Math.min(target - held, banked)), drawn: false };
}

export function depositPlan(inv: Map<string, number>, keep: readonly string[]): string[] {
    return [...inv.keys()].filter(name => !keep.some(k => name.includes(k)));
}

export function spilloverStep(snap: QuestSnapshot, keep: readonly string[]): Extract<QuestStep, { kind: 'deposit' }> | null {
    const spare = new Set(depositPlan(snap.inv, keep));
    for (const id of UNBANKABLE_IDS) {
        const count = heldId(snap, id);
        if (!count) continue;
        const name = itemName(id).toLowerCase();
        if (snap.inv.get(name) === count) spare.delete(name);
    }
    return spare.size ? { kind: 'deposit', keep: [...keep], keepIds: [...UNBANKABLE_IDS] } : null;
}

export function gpShort(snap: { inv: Map<string, number>; bankCoins: number }, estGp: number): number {
    const have = (snap.inv.get('coins') ?? 0) + snap.bankCoins;
    return Math.max(0, estGp - have);
}

export function buyOrWait(snap: Pick<QuestSnapshot, 'inv' | 'bankCoins'>, step: Extract<QuestStep, { kind: 'buy' }>) {
    if (gpShort(snap, step.estGp) > 0) {
        return waitStep(`need ~${step.estGp} gp for ${step.item}`);
    }
    return step;
}

export function floatWithdraw(
    inv: ReadonlyMap<string, number>,
    bank: ReadonlyMap<string, number>,
    name: string,
    target: number
): { name: string; qty: number } | null {
    const key = name.toLowerCase();
    const pack = inv.get(key) ?? 0;
    const banked = bank.get(key) ?? 0;
    const want = Math.min(target - pack, banked);
    return want > 0 ? { name, qty: want } : null;
}

export function coinFloatWithdraw(
    inv: Map<string, number>,
    bank: Map<string, number>,
    float: number
): { name: string; qty: number } | null {
    return floatWithdraw(inv, bank, 'Coins', float);
}

/**
 * Why: the provisioning block re-runs every tick while a quest is still gathering, so topping the purse after a 10gp gate sent Cook's Assistant back to Al Kharid.
 * Why: `drawn` closes the float once the pack has held it, the same latch food already uses, and a target of 0 never withdraws.
 */
export function coinFloatPlan(
    held: number,
    banked: number,
    target: number,
    alreadyDrawn: boolean
): { qty: number; drawn: boolean } {
    if (target <= 0) {
        return { qty: 0, drawn: true };
    }
    return floatDrawPlan(held, banked, target, alreadyDrawn);
}

/** The kit label of the engine's one-time food redraw. */
export const FOOD_REDRAW_KIT = 'food again';

/**
 * Why: the food float stays closed while the quest eats, so a quest that ate its float on a walk met its next fight with none.
 * Why: a module that asks (`foodAgain`) reopens it once per run, and a redraw the bank cannot cover leaves the one chance unspent.
 */
export function foodRedrawPlan(
    held: number,
    banked: number,
    target: number,
    state: { drawn: boolean; redrawn: boolean; wanted: boolean }
): { qty: number } {
    if (!state.drawn || state.redrawn || !state.wanted) {
        return { qty: 0 };
    }
    return { qty: Math.max(0, Math.min(target - held, banked)) };
}
