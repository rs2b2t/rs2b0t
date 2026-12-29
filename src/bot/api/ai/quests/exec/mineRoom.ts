import { Execution } from '../../../execution/Execution.js';
import { Inventory } from '../../../inventory/Inventory.js';

/** Bites one slot may take, as a cake goes in three. */
const BITES_FOR_SLOT = 3;

/** What is left of a begun cake, pie or pizza: a second one begun frees nothing. */
const BEGUN = /^(\d\/\d|half|slice)/i;

/** The dish that a pie, a stew or a curry leaves in its slot. */
const EMPTY_DISH = /^(pie dish|bowl)$/i;

// Why: a rock clicked with a full pack gives nothing but a message, so the step came back to the same rock for ever.

/** Eat one food for the slot an ore needs; false, saying why, when the pack stays full. */
export async function roomForOre(item: string, log: (m: string) => void): Promise<boolean> {
    const dishes = () => Inventory.items().filter(i => EMPTY_DISH.test(i.name ?? ''));
    for (let bite = 0; bite < BITES_FOR_SLOT && Inventory.isFull(); bite++) {
        const foods = Inventory.items().filter(i => i.actions().includes('Eat'));
        const food = foods.find(i => BEGUN.test(i.name ?? '')) ?? foods[0];
        if (!food) {
            break;
        }
        const before = dishes().length;
        log(`the pack is full: eating a ${food.name} for the ${item}'s slot`);
        if (!(await food.interact('Eat'))) {
            break;
        }
        await Execution.delayUntil(() => !Inventory.isFull() || dishes().length > before, 3000);
        if (dishes().length > before) {
            await dishes()[0]?.interact('Drop');
            await Execution.delayUntil(() => !Inventory.isFull(), 3000);
        }
    }
    if (Inventory.isFull()) {
        log(`the pack is full, with no slot for the ${item}`);
        return false;
    }
    return true;
}