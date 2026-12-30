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

/** Slots extra food leaves free, for what the quest picks up on the way. */
const SPARE_SLOTS = 3;

/** The food a quest sets out with: its own count, and as much of the extra as there is room for once `toDraw` other items are in the pack. */
export function foodTarget(base: number, held: number, freeSlots: number, toDraw = 0): number {
    return base + Math.max(0, Math.min(QuestFood.extra, freeSlots + held - base - toDraw - SPARE_SLOTS));
}

export function drawQuestRations(snap: QuestSnapshot, target: number, bank: Tile): QuestStep | null {
    const carried = carriedRations(snap);
    const missing = foodTarget(target, carried, snap.freeSlots ?? 0) - carried;
    if (missing <= 0) return null;
    if (!snap.bankKnown) return { kind: 'scanBank', bank };
    for (const item of QUEST_FOOD_ITEMS) {
        const qty = Math.min(missing, snap.bankIds?.get(item.id) ?? 0);
        if (qty > 0) return { kind: 'withdraw', items: [{ ...item, qty }], bank };
    }
    return null;
}

export const QuestFood = {
    name: 'Trout' as string | null,
    /** Rations on top of a quest's own count, set by the engine after two deaths at one stage; the bank gives them if it has them. */
    extra: 0
};

/** Asks for `count` of the configured food, pack and bank together, when the bank has nothing a fight could be eaten through. */
export function needRations(count: number, reason: string): Extract<QuestStep, { kind: 'wait' }> {
    return { kind: 'wait', reason, prepareFood: { item: QuestFood.name?.trim() || 'Trout', count } };
}

export function questFoodNames(fallbacks: readonly string[], configured = QuestFood.name): string[] {
    const names = new Map<string, string>();
    for (const name of [configured?.trim(), ...fallbacks]) {
        if (name) names.set(name.toLowerCase(), name);
    }
    return [...names.values()].sort((a, b) => foodHealAmount(b) - foodHealAmount(a));
}

/** Why: 8 unless a quest proves it needs more; the old 12-to-20 packs spent most of the inventory on food that was never eaten. */
export const FOOD_FLOAT = 8;
