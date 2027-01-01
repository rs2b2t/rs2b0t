import { Inventory } from '../../../../inventory/Inventory.js';
import { foodHealAmount } from '../../../../combat/food.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { FOOD_FLOAT, QUEST_FOOD_ITEMS, rationLoadout } from '../../food.js';

export function bestFood() {
    const pack = Inventory.items();
    for (const food of BOSS_FOOD) {
        const item = pack.find(entry => entry.id === food.id && !entry.noted);
        if (item) return item;
    }
    return null;
}

export const isBossFood = (name: string): boolean => foodHealAmount(name) >= 12;
export const BOSS_FOOD = QUEST_FOOD_ITEMS.filter(item => isBossFood(item.name));

/** Pieces that are enough to go on with once inside, where making up the rest costs the way out and back. */
const GO_ON_WITH = FOOD_FLOAT / 2;

export function fightFood(snap: QuestSnapshot, inside: boolean, target = FOOD_FLOAT): QuestStep | null {
    const held = (item: { name: string; id: number }) => snap.invIds?.get(item.id) ?? snap.inv.get(item.name.toLowerCase()) ?? 0;
    const wanted = rationLoadout(target, item => isBossFood(item.name)
        ? held(item) + (inside ? 0 : snap.bankIds?.get(item.id) ?? 0) : 0);
    if (!inside) {
        const caps = QUEST_FOOD_ITEMS.map(item => ({ id: item.id, qty: wanted.find(w => w.item.id === item.id)?.qty ?? 0 }))
            .filter(cap => (snap.invIds?.get(cap.id) ?? 0) > cap.qty);
        if (caps.length) return { kind: 'deposit', keep: [], keepIds: [...snap.invIds?.keys() ?? []], caps };
    }
    for (const { item, qty } of wanted) {
        if (qty > held(item)) return { kind: 'withdraw', items: [{ ...item, qty: qty - held(item) }] };
    }
    if (wanted.reduce((total, w) => total + w.qty, 0) >= (inside ? Math.min(GO_ON_WITH, target) : target)) return null;
    return { kind: 'wait', reason: 'restock food for the Dagannoth Mother', prepareFood: { item: 'Lobster', count: target } };
}
