import { FOOD_OPTIONS, foodForms, foodHealAmount } from '../../combat/food.js';
import type Tile from '../../../geometry/Tile.js';
import type { QuestSnapshot, QuestStep } from './engine/types.js';
import { ITEM_DB } from '../../../data/itemdb.js';

const rationForms = new Set(FOOD_OPTIONS.flatMap(foodForms).map(name => name.replaceAll(' ', '')));
export const QUEST_FOOD_ITEMS = ITEM_DB.filter(item => item.consumable === 'eat' && rationForms.has(item.name.toLowerCase().replaceAll(' ', '')))
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => foodHealAmount(b.name) - foodHealAmount(a.name));
export const QUEST_RATIONS = QUEST_FOOD_ITEMS.map(item => item.name);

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

// Why: a food is eaten once its whole heal fits, so a low account fed on sharks waits until the next hit can kill it.

/** The rations in the order to draw them: the largest that is eaten before a hit of `hit` could kill, then ever larger ones. */
function rationsAgainst(snap: QuestSnapshot, hit: number): FoodItem[] {
    const room = hit > 0 ? (snap.hitpoints ?? 99) - hit : Infinity;
    const large = QUEST_FOOD_ITEMS.filter(item => foodHealAmount(item.name) > room);
    return [...QUEST_FOOD_ITEMS.filter(item => !large.includes(item)), ...large.reverse()];
}

/** Top the pack up to `target` foods from the bank; `hit` is the hardest hit of what the food is for. */
export function drawQuestRations(snap: QuestSnapshot, target: number, bank: Tile, hit = 0): QuestStep | null {
    const missing = target - carriedRations(snap);
    if (missing <= 0) return null;
    if (!snap.bankKnown) return { kind: 'scanBank', bank };
    for (const item of rationsAgainst(snap, hit)) {
        const qty = Math.min(missing, snap.bankIds?.get(item.id) ?? 0);
        if (qty > 0) return { kind: 'withdraw', items: [{ ...item, qty }], bank };
    }
    return null;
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
