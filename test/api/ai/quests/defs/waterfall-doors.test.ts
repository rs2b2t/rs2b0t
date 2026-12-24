import { afterEach, beforeEach, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { crossKeyedDoor } from '#/bot/api/ai/quests/defs/waterfall.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const STAND = new Tile(2568, 9892, 0);
const BAXTORIAN_KEY = 298;
const KEYED_DOOR = 2002;

let restore: (() => void)[];
let uses: number;
let dropped: number;
let waited: number;

beforeEach(() => {
    uses = dropped = waited = 0;
    restore = [
        stubProps(reader, {
            worldTile: () => STAND,
            serverTile: () => STAND,
            locs: () => [{ typecode: 0, id: KEYED_DOOR, name: 'Door', tile: new Tile(2568, 9893, 0), distance: 1, ops: ['Open'] }]
        }),
        stubProps(Inventory, {
            items: () => [new InvItem({ id: BAXTORIAN_KEY, name: 'A key', count: 1, slot: 0, comId: 3214, ops: [] })]
        }),
        stubProps(InvItem.prototype, { useOn: async () => { uses++; return true; } }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(Execution, { delayUntil: async (condition, timeoutMs) => {
            if (condition()) return true;
            waited += timeoutMs ?? 0;
            return false;
        } }),
        stubProps(Traversal, { walkResilient: async () => true })
    ];
});
afterEach(() => { for (const undo of restore.reverse()) undo(); });

const cross = (): Promise<boolean> => crossKeyedDoor(STAND, () => uses > dropped, () => {});

test('one use of the key is enough when the server takes it', async () => {
    expect(await cross()).toBe(true);
    expect([uses, waited]).toEqual([1, 0]);
});

test('a use the server dropped is sent again after four seconds, not after twelve', async () => {
    dropped = 1;
    expect(await cross()).toBe(true);
    expect([uses, waited]).toEqual([2, 4000]);
});

test('a door that stays shut gives up after three uses', async () => {
    dropped = 99;
    expect(await cross()).toBe(false);
    expect([uses, waited]).toEqual([3, 12_000]);
});

test('a random event stops the uses', async () => {
    dropped = 99;
    restore.push(stubProps(EventSignal, { pending: () => uses > 0 }));
    expect(await cross()).toBe(false);
    expect(uses).toBe(1);
});
