import { Execution } from '../../../../execution/Execution.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { QUEST_FOOD_ITEMS } from '../../food.js';

/** Food ids, the one that heals least first. */
const SPARE_FOOD: readonly number[] = QUEST_FOOD_ITEMS.map(food => food.id).reverse();
/** A cake is 3 bites before its slot is empty. */
const BITES = 3;

// Why: there is no bank past the cave mouth and dropping a quest tool ends the run, so the slot comes out of the food the pack is filled with.

/** Make sure there is a free slot for a quest piece, eating the food that heals least for it when there is none. */
export async function slotForPiece(what: string, log: (m: string) => void): Promise<boolean> {
    for (let bite = 0; bite < BITES && Inventory.free() === 0; bite++) {
        const held = Inventory.items();
        const id = SPARE_FOOD.find(spare => held.some(item => item.id === spare));
        const food = held.find(item => item.id === id);
        if (!food) {
            log(`a full pack and no food to eat: no slot for ${what}`);
            return false;
        }
        log(`a full pack: eating the ${food.name ?? 'food'} so that ${what} fits`);
        if (!(await food.interact('Eat'))) {
            return false;
        }
        await Execution.delayUntil(() => Inventory.items().every(item => item.slot !== food.slot || item.id !== food.id), 3_000);
    }
    return Inventory.free() > 0;
}
