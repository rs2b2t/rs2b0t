import { foodHealAmount } from '../../../../combat/food.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { FOOD_FLOAT, QUEST_FOOD_ITEMS, rationLoadout } from '../../food.js';

const LOBSTER_HEAL = 12;
/** What the basalt rocks on the way may take. */
const ROAD_HEAL = 24;
/** The pack's room for food beside the lamp's parts, the wall's offerings, 7 rune stacks, the coins and the casket. */
export const FOOD_SLOTS = 13;

export const isBossFood = (name: string): boolean => foodHealAmount(name) >= 12;
export const BOSS_FOOD = QUEST_FOOD_ITEMS.filter(item => isBossFood(item.name));

/** Boss food for `heal` hitpoints, the best first, as far as {@link FOOD_SLOTS} go. */
function healLoadout(heal: number, count: (item: { name: string; id: number }) => number) {
    let left = heal;
    let slots = FOOD_SLOTS;
    const caps: { item: { name: string; id: number }; qty: number }[] = [];
    for (const item of BOSS_FOOD) {
        const qty = Math.min(Math.ceil(left / foodHealAmount(item.name)), count(item), slots);
        if (qty > 0) caps.push({ item, qty });
        left -= qty * foodHealAmount(item.name);
        slots -= qty;
        if (left <= 0 || slots <= 0) break;
    }
    return caps;
}

// Why: the fight without the prayer is priced in hitpoints, and an account that runs out of food leaves the cavern alive. So a pack too small for all of it goes with what fits, less the 2 pieces the way there may take, and an account already inside goes on with half.

/** The food for the mother without Protect from Missiles, or null when the pack heals enough. */
export function healFood(snap: QuestSnapshot, inside: boolean, heal: number): QuestStep | null {
    const held = (item: { id: number }) => snap.invIds?.get(item.id) ?? 0;
    const carried = BOSS_FOOD.reduce((sum, item) => sum + held(item) * foodHealAmount(item.name), 0);
    if (carried >= (inside ? heal / 2 : Math.min(heal, (FOOD_SLOTS - 2) * LOBSTER_HEAL))) return null;
    const caps = healLoadout(heal + ROAD_HEAL, item => held(item) + (inside ? 0 : snap.bankIds?.get(item.id) ?? 0));
    if (!inside) {
        const surplus = QUEST_FOOD_ITEMS.map(item => ({ id: item.id, qty: caps.find(cap => cap.item.id === item.id)?.qty ?? 0 }))
            .filter(cap => held(cap) > cap.qty);
        const planned = caps.reduce((sum, cap) => sum + cap.qty * foodHealAmount(cap.item.name), 0);
        if (surplus.length && planned > carried) return { kind: 'deposit', keep: [], keepIds: [...snap.invIds?.keys() ?? []], caps: surplus };
        const items = caps.filter(cap => cap.qty > held(cap.item)).map(cap => ({ ...cap.item, qty: cap.qty - held(cap.item) }));
        if (items.length) return { kind: 'withdraw', items };
    }
    return {
        kind: 'wait', reason: 'restock food for the Dagannoth Mother without Protect from Missiles',
        prepareFood: { item: 'Lobster', count: Math.min(Math.ceil((heal + ROAD_HEAL) / LOBSTER_HEAL), FOOD_SLOTS) }
    };
}

export function bestFood() {
    const pack = Inventory.items();
    for (const food of BOSS_FOOD) {
        const item = pack.find(entry => entry.id === food.id && !entry.noted);
        if (item) return item;
    }
    return null;
}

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
    if (wanted.reduce((total, w) => total + w.qty, 0) >= target) return null;
    return { kind: 'wait', reason: 'restock food for the Dagannoth Mother', prepareFood: { item: 'Lobster', count: target } };
}
