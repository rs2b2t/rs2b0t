import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { slotForGift } from '#/bot/api/ai/quests/exec/giftSlot.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';

const LOBSTER = 379;
const TROUT = 333;
const CAKE = 1891;
const TWO_THIRDS_CAKE = 1893;
const SLICE_OF_CAKE = 1895;
const CURRY = 2011;
const LOGS = 1511;
/** What one bite leaves in the slot, for the foods that take more than one. */
const LEAVES = new Map([[CAKE, TWO_THIRDS_CAKE], [TWO_THIRDS_CAKE, SLICE_OF_CAKE]]);

afterEach(() => mock.restore());

/** A pack that eats like the server's: the slot empties, or keeps what is left of the food. */
function packOf(ids: number[]): { slots: (number | null)[]; eaten: number[] } {
    const slots: (number | null)[] = [...ids];
    const eaten: number[] = [];
    const items = (): InvItem[] => slots.flatMap((id, slot) => (id === null ? [] : [new InvItem({ id, slot, name: String(id), ops: ['Eat'], count: 1, comId: 3214 })]));
    spyOn(Inventory, 'items').mockImplementation(items);
    spyOn(Inventory, 'isFull').mockImplementation(() => items().length >= 28);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async condition => condition());
    spyOn(InvItem.prototype, 'interact').mockImplementation(async function (this: InvItem, op) {
        expect(op).toBe('Eat');
        eaten.push(this.id);
        slots[this.slot] = LEAVES.get(this.id) ?? null;
        return true;
    });
    return { slots, eaten };
}

const full = (...ids: number[]): number[] => [...ids, ...Array.from({ length: 28 - ids.length }, () => LOGS)];

describe('slotForGift', () => {
    test('a pack with room is left alone', async () => {
        const pack = packOf(full(LOBSTER).slice(0, 27));
        expect(await slotForGift('the boots', () => {})).toBe(true);
        expect(pack.eaten).toEqual([]);
    });

    test('a full pack pays with the worst food', async () => {
        const pack = packOf(full(LOBSTER, TROUT));
        expect(await slotForGift('the boots', () => {})).toBe(true);
        expect(pack.eaten).toEqual([TROUT]);
    });

    test('a cake is eaten to its last slice, which is what empties the slot', async () => {
        const pack = packOf(full(CAKE));
        expect(await slotForGift('the boots', () => {})).toBe(true);
        expect(pack.eaten).toEqual([CAKE, TWO_THIRDS_CAKE, SLICE_OF_CAKE]);
    });

    test('a curry leaves its bowl in the slot, so it is not eaten', async () => {
        const pack = packOf(full(CURRY));
        const said: string[] = [];
        expect(await slotForGift('the boots', line => said.push(line))).toBe(false);
        expect(pack.eaten).toEqual([]);
        expect(said).toEqual(['no free slot for the boots, and no food to eat for one']);
    });
});