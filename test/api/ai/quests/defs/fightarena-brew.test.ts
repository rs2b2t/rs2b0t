import { afterEach, expect, test } from 'bun:test';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, type InvItem } from '#/bot/api/inventory/Inventory.js';
import { FA_OBJ } from '#/bot/api/ai/quests/defs/fightarena/areas.js';
import { roomForBrew } from '#/bot/api/ai/quests/defs/fightarena/legs.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const PACK_SLOTS = 28;
const LOBSTER = 379;
const RUNE_CHAINBODY = 1113;

let restore: (() => void)[] = [];
afterEach(() => {
    for (const undo of restore.reverse()) undo();
    restore = [];
});

/** A pack of these ids, one a slot; the meals eaten from it are returned. */
function pack(ids: number[]): number[] {
    const eaten: number[] = [];
    const item = (id: number): InvItem => ({
        id,
        name: id === LOBSTER ? 'Lobster' : 'other',
        count: 1,
        actions: () => (id === LOBSTER ? ['Eat', 'Drop'] : ['Drop']),
        interact: async (op: string) => {
            expect(op).toBe('Eat');
            eaten.push(id);
            ids.splice(ids.indexOf(id), 1);
            return true;
        }
    }) as unknown as InvItem;
    restore.push(
        stubProps(Inventory, {
            free: () => PACK_SLOTS - ids.length,
            countById: (id: number) => ids.filter(held => held === id).length,
            items: () => ids.map(item)
        }),
        stubProps(Execution, { delayUntil: async (condition: () => boolean) => condition() })
    );
    return eaten;
}

const full = (...first: number[]): number[] => [...first, ...Array<number>(PACK_SLOTS - first.length).fill(RUNE_CHAINBODY)];

test('a full pack eats one meal before the brew is paid for', async () => {
    const eaten = pack(full(LOBSTER, LOBSTER));
    expect(await roomForBrew(() => {})).toBe(true);
    expect(eaten).toEqual([LOBSTER]);
    expect(Inventory.free()).toBe(1);
});

test('a full pack with nothing to eat does not order', async () => {
    pack(full());
    const said: string[] = [];
    expect(await roomForBrew(m => said.push(m))).toBe(false);
    expect(said.join()).toContain('the pack is full');
});

test('a free slot, or the brew already held, costs no food', async () => {
    const spare = pack(full(LOBSTER).slice(0, -1));
    expect(await roomForBrew(() => {})).toBe(true);
    expect(spare).toEqual([]);
    const brew = pack(full(LOBSTER, FA_OBJ.BREW));
    expect(await roomForBrew(() => {})).toBe(true);
    expect(brew).toEqual([]);
});
