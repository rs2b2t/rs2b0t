/* eslint-disable @typescript-eslint/no-explicit-any -- API singletons are monkey-patched
   to test quest step routing without a live client. */
import { afterEach, expect, test } from 'bun:test';

import Tile from '#/bot/geometry/Tile.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';

const originals = {
    bankingOpen: Banking.open,
    bankWithdrawX: Bank.withdrawX,
    bankWithdrawXById: Bank.withdrawXById,
    inventoryCount: Inventory.count,
    inventoryFree: Inventory.free,
    walkResilient: Traversal.walkResilient
};

afterEach(() => {
    (Banking as any).open = originals.bankingOpen;
    (Bank as any).withdrawX = originals.bankWithdrawX;
    (Bank as any).withdrawXById = originals.bankWithdrawXById;
    (Inventory as any).count = originals.inventoryCount;
    (Inventory as any).free = originals.inventoryFree;
    (Traversal as any).walkResilient = originals.walkResilient;
});

// Why: the buy step walks to the counter once the coin question is settled, and these tests only care about the coin question.
function noWalk(): void {
    (Inventory as any).free = () => 10;
    (Traversal as any).walkResilient = async () => false;
}

function bankOpens(): void {
    // openBankLeg uses Banking.open (Shantay chest + booths), not Bank.openNearest.
    (Banking as any).open = async () => true;
}

test('withdraw steps route exact item specs through the ID-aware helper', async () => {
    bankOpens();
    const calls: Array<{ type: 'name' | 'id'; value: string | number; qty: number }> = [];
    (Bank as any).withdrawX = async (name: string, qty: number) => {
        calls.push({ type: 'name', value: name, qty });
        return true;
    };
    (Bank as any).withdrawXById = async (id: number, qty: number) => {
        calls.push({ type: 'id', value: id, qty });
        return true;
    };

    const ok = await executeStep({
        kind: 'withdraw',
        bank: new Tile(2616, 3332, 0),
        leaveOpen: true,
        items: [
            { name: 'A key', id: 298, qty: 1 },
            { name: 'Rope', qty: 2 }
        ]
    }, [], () => {});

    expect(ok).toBe(true);
    expect(calls).toEqual([
        { type: 'id', value: 298, qty: 1 },
        { type: 'name', value: 'Rope', qty: 2 }
    ]);
});

// Why: `Bank.withdrawX` takes its count ON TOP of the pack, so asking for `estGp` over a float draws the estimate twice, 50k plus the guild's 60k estimate walked 110k into the jungle.
// Why: and `estGp` estimates the counter's full list, so requiring all of it before every purchase sent the run back to the bank after each one.
test('a buy step with a purse above the floor makes no bank trip at all', async () => {
    bankOpens();
    noWalk();
    const calls: Array<{ name: string; qty: number }> = [];
    (Bank as any).withdrawX = async (name: string, qty: number) => {
        calls.push({ name, qty });
        return true;
    };
    (Inventory as any).count = (name: string) => (name === 'Coins' ? 50_000 : 0);

    await executeStep({
        kind: 'buy',
        item: 'Unpowered orb',
        qty: 1,
        shop: { npc: 'Magic store', anchor: new Tile(2591, 3089, 0) },
        estGp: 60_000,
        bank: new Tile(2616, 3332, 0)
    }, [], () => {});

    expect(calls).toEqual([]);
});

test('a buy step below the floor draws the shortfall, never the estimate twice', async () => {
    bankOpens();
    noWalk();
    const calls: Array<{ name: string; qty: number }> = [];
    (Bank as any).withdrawX = async (name: string, qty: number) => {
        calls.push({ name, qty });
        return true;
    };
    (Inventory as any).count = (name: string) => (name === 'Coins' ? 1_000 : 0);

    await executeStep({
        kind: 'buy',
        item: 'Unpowered orb',
        qty: 1,
        shop: { npc: 'Magic store', anchor: new Tile(2591, 3089, 0) },
        estGp: 60_000,
        bank: new Tile(2616, 3332, 0)
    }, [], () => {});

    expect(calls).toEqual([{ name: 'Coins', qty: 59_000 }]);
});
