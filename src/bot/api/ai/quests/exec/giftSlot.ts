import { Execution } from '../../../execution/Execution.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { QUEST_FOOD_ITEMS } from '../food.js';

// Why: a curry and a stew leave their bowl in the slot, and a pie its dish.
const WORST_FIRST = QUEST_FOOD_ITEMS.filter(item => !/(curry|stew|\bpie)$/i.test(item.name)).reverse();
/** A cake or a pizza keeps its slot until its last piece. */
const BITES = 3;

// Why: a script's `inv_add` never asks for room: into a full pack the item falls to the ground, and the step that asked for it reads as a failure and asks again.

/** A free slot before a script hands `what` over, bought with the worst food held when the pack is full. */
export async function slotForGift(what: string, log: (m: string) => void): Promise<boolean> {
    for (let bite = 0; bite < BITES && Inventory.isFull(); bite++) {
        const pack = Inventory.items();
        const food = WORST_FIRST.map(ration => pack.find(item => item.id === ration.id)).find(item => item !== undefined);
        if (!food) {
            log(`no free slot for ${what}, and no food to eat for one`);
            return false;
        }
        log(`eating a ${(food.name ?? 'ration').toLowerCase()} for the slot ${what} needs`);
        if (!(await food.interact('Eat'))) {
            return false;
        }
        await Execution.delayUntilTicks(() => Inventory.items().every(item => item.slot !== food.slot || item.id !== food.id), 4);
    }
    return !Inventory.isFull();
}