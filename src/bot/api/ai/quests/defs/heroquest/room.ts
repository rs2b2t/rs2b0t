import { ITEMS_BY_ID } from '../../../../../data/itemIndex.js';
import { foodForms } from '../../../../combat/food.js';
import { retainGearAndFood } from '../../engine/retainLoadout.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { PRAYER_POTION_IDS } from '../../prayer.js';
import { HERO_ID } from './areas.js';
import { foodName } from './state.js';

const KEPT_FOOD = 10;
const KEPT: ReadonlyMap<number, number> = new Map([
    ...Object.values(HERO_ID).map(id => [id, Infinity] as const),
    ...PRAYER_POTION_IDS.map(id => [id, 2] as const)
]);

// Why: the chest moves the journal on and Gerrant and the trade say no, or the server drops the item on the floor, whatever the pack's room, so the slots are made at a bank before the leg sets out.

/** Banks down to `slots` free ones, keeping the quest's items and a little food; null with the room there, or nothing left to bank. */
export function roomStep(snap: QuestSnapshot, slots: number, what: string): QuestStep | null {
    if ((snap.freeSlots ?? 28) >= slots) {
        return null;
    }
    const held = snap.invIds ?? new Map<number, number>();
    const inventory = [...held].map(([id, count]) => ({ id, count, name: ITEMS_BY_ID.get(id)?.name ?? null }));
    const foods = new Set(foodForms(foodName()).map(name => name.toLowerCase()));
    const plan = retainGearAndFood(snap, inventory, held, { caps: KEPT, foods, foodLimit: KEPT_FOOD, reserve: slots });
    if (plan.keepIds.length === inventory.length && plan.caps.length === 0) {
        return null;
    }
    return { kind: 'deposit', keep: [], exactKeep: true, ...plan, reason: `${slots} free for ${what}` };
}
