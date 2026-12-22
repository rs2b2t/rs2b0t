// docs/QUESTS.md
import { foodHealAmount } from '../../../../combat/food.js';
import { QuestFood, needRations } from '../../food.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { ANTIPOISON_DOSES, ANTIPOISON_GP, ANTIPOISON_SHOP, SC_ITEM } from './areas.js';

/** Hitpoints of food the pack must hold before the Taverley leg, 5 sharks' worth. */
export const TAVERLEY_FOOD_HP = 100;

/** The foods the leg eats and draws, the configured quest food aside. */
export const TAVERLEY_FOODS: readonly string[] = ['Lobster', 'Swordfish', 'Tuna', 'Shark', 'Bass'];

/** Surface tiles sit below this z; the dungeons are mapped 6400 further north. */
const UNDERGROUND_Z = 6400;

/** Hitpoints the named foods in these counts heal between them. */
export function foodHealHeld(counts: ReadonlyMap<string, number> | undefined, foods: readonly string[]): number {
    let total = 0;
    for (const food of new Set(foods.map(name => name.toLowerCase()))) {
        total += (counts?.get(food) ?? 0) * foodHealAmount(food);
    }
    return total;
}

function heldDose(snap: QuestSnapshot): boolean {
    return ANTIPOISON_DOSES.some(dose => (snap.inv.get(dose.toLowerCase()) ?? 0) > 0);
}

/** The banked food that heals most per bite, and how many of it close the gap to the floor. */
function foodDraw(snap: QuestSnapshot, foods: readonly string[], short: number): { name: string; qty: number } | null {
    const banked = foods.filter(name => (snap.bank?.get(name.toLowerCase()) ?? 0) > 0)
        .sort((a, b) => foodHealAmount(b) - foodHealAmount(a));
    const best = banked[0];
    if (best === undefined) {
        return null;
    }
    const qty = Math.min(Math.ceil(short / foodHealAmount(best)), snap.bank?.get(best.toLowerCase()) ?? 0);
    return { name: best, qty };
}

// Why: the leg crosses the Black Demons' hall, 8 `poisonspider` (poison severity 27) and the blue dragon corridor with no teleport out; an account that went in with a lobster and no cure died of the poison on the way home.
// Why: checked above ground only, where the bank is a walk; a run restarted underground carries on as before.

/**
 * What the pack still needs before the Taverley leg: the food floor from the bank, then an antipoison dose from the bank, else from the Karamja store.
 * Null once both are held, or below ground. With no food anywhere it asks for some rather than run the leg hungry.
 */
export function taverleySupplies(snap: QuestSnapshot, foods: readonly string[]): QuestStep | null {
    if ((snap.tile?.z ?? 0) >= UNDERGROUND_Z) {
        return null;
    }
    const short = TAVERLEY_FOOD_HP - foodHealHeld(snap.inv, foods);
    const cured = heldDose(snap);
    if (short <= 0 && cured) {
        return null;
    }
    if (snap.bankKnown !== true) {
        return { kind: 'scanBank' };
    }
    if (short > 0) {
        const draw = foodDraw(snap, foods, short);
        if (draw === null) {
            return needRations(Math.ceil(TAVERLEY_FOOD_HP / foodHealAmount(QuestFood.name ?? 'Trout')),
                `no food in the bank for the Taverley leg: ${TAVERLEY_FOOD_HP} hitpoints of it are needed past the poison spiders`);
        }
        return { kind: 'withdraw', items: [draw] };
    }
    const banked = ANTIPOISON_DOSES.find(dose => (snap.bank?.get(dose.toLowerCase()) ?? 0) > 0);
    if (banked !== undefined) {
        return { kind: 'withdraw', items: [{ name: banked, qty: 1 }] };
    }
    return { kind: 'buy', item: SC_ITEM.ANTIPOISON, qty: 1, shop: ANTIPOISON_SHOP, estGp: ANTIPOISON_GP };
}
