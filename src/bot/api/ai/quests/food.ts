import { FOOD_OPTIONS, foodForms, foodHealAmount } from '../../combat/food.js';
import type Tile from '../../../geometry/Tile.js';
import type { QuestSnapshot, QuestStep } from './engine/types.js';
import { ITEM_DB } from '../../../data/itemdb.js';

const rationForms = new Set(FOOD_OPTIONS.flatMap(foodForms).map(name => name.replaceAll(' ', '')));
export const QUEST_FOOD_ITEMS = ITEM_DB.filter(item => item.consumable === 'eat' && rationForms.has(item.name.toLowerCase().replaceAll(' ', '')))
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => foodHealAmount(b.name) - foodHealAmount(a.name));
export const QUEST_RATIONS = QUEST_FOOD_ITEMS.map(item => item.name);

// Why: on a walk the host eats the one food picked for the quest, cake and what `sustain` lists, while a fight is packed with the strongest food the bank has.
/** What a quest that packs food by the fight lists in `sustain`; Lobster leads, as the food made when the bank has none. */
export const PACKED_FOODS: readonly string[] = ['Lobster', ...QUEST_RATIONS.filter(name => name !== 'Lobster')];

type FoodItem = { id: number; name: string };

export function rationLoadout(target: number, count: (item: FoodItem) => number) {
    let remaining = target;
    const caps: { item: FoodItem; qty: number }[] = [];
    for (const item of QUEST_FOOD_ITEMS) {
        const qty = Math.min(remaining, count(item));
        if (qty > 0) caps.push({ item, qty });
        remaining -= qty;
        if (!remaining) break;
    }
    return caps;
}

export function carriedRations(snap: QuestSnapshot): number {
    return QUEST_FOOD_ITEMS.reduce((total, item) => total + (snap.invIds?.get(item.id) ?? 0), 0);
}

export function drawQuestRations(snap: QuestSnapshot, target: number, bank?: Tile): QuestStep | null {
    const missing = target - carriedRations(snap);
    if (missing <= 0) return null;
    if (!snap.bankKnown) return { kind: 'scanBank', bank };
    for (const item of QUEST_FOOD_ITEMS) {
        const qty = Math.min(missing, snap.bankIds?.get(item.id) ?? 0);
        if (qty > 0) return { kind: 'withdraw', items: [{ ...item, qty }], bank };
    }
    return null;
}

/** Hitpoints under which the foes along a road can kill an account that only walks past them. */
const SMALL_BAR = 35;
/** Bites one way past them takes from such an account. */
const ONE_WAY = 3;

/** The food an account with a small bar takes past the foes along a road; null for a larger bar, for a pack that holds enough, and when the bank has none. */
export function roadRations(snap: QuestSnapshot, bank?: Tile, smallBar = SMALL_BAR): QuestStep | null {
    const small = (snap.hitpoints ?? smallBar) < smallBar;
    return small && carriedRations(snap) < ONE_WAY ? drawQuestRations(snap, FOOD_FLOAT, bank) : null;
}

export const QuestFood = { name: 'Trout' as string | null };

export function questFoodNames(fallbacks: readonly string[], configured = QuestFood.name): string[] {
    const names = new Map<string, string>();
    for (const name of [configured?.trim(), ...fallbacks]) {
        if (name) names.set(name.toLowerCase(), name);
    }
    return [...names.values()].sort((a, b) => foodHealAmount(b) - foodHealAmount(a));
}

/** Why: 8 unless a quest proves it needs more; the old 12-to-20 packs spent most of the inventory on food that was never eaten. */
export const FOOD_FLOAT = 8;
