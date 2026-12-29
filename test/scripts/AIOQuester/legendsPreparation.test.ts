import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { legends } from '#/bot/api/ai/quests/defs/legends/index.js';
import { questPreparationRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { resetLiveCatalog } from '#/bot/api/market/catalog.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { itemName } from '#/bot/data/itemName.js';
import { dragonArmourTrip } from '#/bot/runtime/WorldSwitch.js';
import * as market from '#/bot/scripts/AccountLeveler/market.js';
import { emptyMemory } from '#/bot/scripts/AccountLeveler/planner.js';
import * as supplies from '#/bot/scripts/AccountLeveler/supplies.js';
import { planPreparation } from '#/bot/scripts/AIOQuester/preparation.js';
import { QuestPreparation } from '#/bot/scripts/AIOQuester/preparationRuntime.js';
import * as shop from '#/bot/scripts/JiveDragons/redArmourShop.js';

afterEach(() => { mock.restore(); resetLiveCatalog(); });

function fixture() {
    const bank = new Map([[995, 1778017], [1357, 1], [1355, 9], [1353, 1], [1351, 1], [385, 925], [564, 48], [946, 1]]);
    const rows = () => [...bank].map(([id, count], slot) => ({ id, name: itemName(id), count, slot, comId: 5382, ops: [] }));
    const stock = new Map(Object.entries(supplies.stockCounts(rows())));
    const request = questPreparationRequest(legends, null, 'notStarted', stock, bank, { stage: 0, flags: new Set() })!;
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(Game, 'tile').mockReturnValue({ x: 2721, z: 3493, level: 0 });
    spyOn(Skills, 'level').mockReturnValue(70);
    spyOn(Quests, 'all').mockReturnValue([]);
    spyOn(Inventory, 'items').mockReturnValue([]);
    spyOn(Inventory, 'free').mockReturnValue(28);
    spyOn(Inventory, 'countById').mockReturnValue(0);
    spyOn(Equipment, 'items').mockReturnValue([]);
    spyOn(reader, 'objCatalog').mockReturnValue([
        { id: 1359, name: 'Rune axe', cost: 12800, stackable: false, members: false, equippable: true, certlink: -1, certtemplate: -1 }
    ]);
    spyOn(Banking, 'open').mockResolvedValue(true);
    spyOn(Bank, 'openNearest').mockResolvedValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Bank, 'close').mockResolvedValue(true);
    spyOn(Bank, 'countById').mockImplementation(id => bank.get(id) ?? 0);
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'setNoteMode').mockResolvedValue();
    spyOn(Bank, 'ready').mockReturnValue(true);
    spyOn(Bank, 'items').mockImplementation(rows);
    spyOn(supplies, 'provision').mockResolvedValue();
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    const world = spyOn(dragonArmourTrip, 'world').mockReturnValue(1);
    const order = spyOn(market, 'buyMarketItem').mockResolvedValue('unavailable');
    const runtime = new QuestPreparation(() => {});
    return { bank, request, world, order, runtime };
}

test('Family Crest orders only missing rubies and preserves the quest coins', async () => {
    const { bank, order, runtime, world } = fixture();
    const request = { items: [{ item: 'Ruby', count: 2 }, { item: 'Coins', id: 995, count: 50000 }] };
    bank.set(995, 156504);
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(Bank, 'depositInventory').mockResolvedValue();
    spyOn(Inventory, 'used').mockReturnValue(0);
    order.mockImplementation(async ({ id, quantity }) => {
        bank.set(id, (bank.get(id) ?? 0) + quantity);
        return 'bought';
    });
    try {
        world.mockReturnValue(3);
        await expect(runtime.tick(request)).rejects.toThrow('Ruby');
        expect(order).not.toHaveBeenCalled();
        world.mockReturnValue(1);
        for (const owned of [0, 1]) {
            bank.set(1603, owned);
            expect(await runtime.tick(request)).toBe('working');
            expect(order).toHaveBeenLastCalledWith(expect.objectContaining({
                id: 1603, world: 1, quantity: 2 - owned, exactQuantity: true, maxUnitPrice: 12000, reserve: 50000
            }));
            expect(await runtime.tick(request)).toBe('ready');
        }
        expect(order).toHaveBeenCalledTimes(2);
    } finally {
        runtime.stop();
    }
});

test('Family Crest stops when Seers has no rubies', async () => {
    const { order, runtime } = fixture();
    const request = { items: [{ item: 'Ruby', count: 2 }] };
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(Bank, 'depositInventory').mockResolvedValue();
    spyOn(Inventory, 'used').mockReturnValue(0);
    try {
        expect(await runtime.tick(request)).toBe('working');
        expect(await runtime.tick(request)).toBe('working');
        await expect(runtime.tick(request)).rejects.toThrow('Seers Market Ruby order: unavailable');
        expect(order).toHaveBeenCalledTimes(3);
    } finally {
        runtime.stop();
    }
});

test('Legends stage 0 sources exactly one Rune axe on World 1 before preparing the lockpick', async () => {
    const { bank, request, order, runtime } = fixture();
    order.mockImplementation(async ({ id, quantity }) => {
        bank.set(id, quantity);
        return 'bought';
    });
    try {
        expect(await runtime.tick(request)).toBe('working');
        expect(bank.get(1359)).toBe(1);
        expect(order).toHaveBeenCalledWith(expect.objectContaining({ world: 1, id: 1359, quantity: 1, exactQuantity: true, reserve: 0 }));
        expect(order.mock.calls[0][0].maxUnitPrice).toBeUndefined();
        expect(planPreparation(runtime['environment'].snapshot(), request, emptyMemory())).toMatchObject({ plan: { id: 'quest-lockpick' } });
        expect(await runtime.tick({ items: [{ item: 'Rune axe', count: 1 }] })).toBe('ready');
        expect(order).toHaveBeenCalledTimes(1);
    } finally {
        runtime.stop();
    }
});

test('Legends requests a Rune axe quote even below the shopping reserve', async () => {
    const { bank, request, order, runtime } = fixture();
    bank.set(995, 150);
    try {
        expect(await runtime.tick(request)).toBe('working');
        expect(order).toHaveBeenCalledWith(expect.objectContaining({ id: 1359, reserve: 0 }));
    } finally {
        runtime.stop();
    }
});

test('Legends keeps a missing Rune axe blocked off World 1 and when sold out', async () => {
    const { world, request, order, runtime } = fixture();
    try {
        world.mockReturnValue(2);
        await expect(runtime.tick(request)).rejects.toThrow('Rune axe');
        expect(order).not.toHaveBeenCalled();
        world.mockReturnValue(1);
        expect(await runtime.tick(request)).toBe('working');
        expect(await runtime.tick(request)).toBe('working');
        await expect(runtime.tick(request)).rejects.toMatchObject({ category: 'market unavailable', message: expect.stringContaining('Seers Market could not supply Rune axe') });
        expect(order).toHaveBeenCalledTimes(3);
    } finally {
        runtime.stop();
    }
});

test('Legends bounds retries when the shop reports success but the Rune axe is missing', async () => {
    const { request, runtime } = fixture();
    spyOn(shop, 'shopHuntSupply').mockResolvedValue({ status: 'ready' });
    try {
        await runtime.tick(request);
        await runtime.tick(request);
        await expect(runtime.tick(request)).rejects.toThrow('Supplies still missing: 1 Rune axe');
    } finally {
        runtime.stop();
    }
});

test('Legends rechecks stock after Seers is temporarily unavailable', async () => {
    const { bank, request, order, runtime } = fixture();
    try {
        expect(await runtime.tick(request)).toBe('working');
        bank.set(1359, 1);
        expect(await runtime.tick({ items: [{ item: 'Rune axe', count: 1 }] })).toBe('ready');
        expect(order).toHaveBeenCalledTimes(1);
    } finally {
        runtime.stop();
    }
});

test('an ambiguous Rune axe receipt stops preparation before a second order', async () => {
    const { request, order, runtime } = fixture();
    order.mockResolvedValue('retry');
    try {
        await expect(runtime.tick(request)).rejects.toMatchObject({ category: 'market verification', message: expect.stringContaining('Could not verify') });
        expect(order).toHaveBeenCalledTimes(1);
    } finally {
        runtime.stop();
    }
});

test.each(['bank', 'stock'])('Legends buys one axe after a transient Seers %s failure', async failure => {
    const { bank, request, order, runtime } = fixture();
    if (failure === 'bank') spyOn(Bank, 'backpackReady').mockResolvedValueOnce(false);
    else order.mockResolvedValueOnce('unavailable');
    order.mockImplementation(async ({ id, quantity }) => {
        bank.set(id, quantity);
        return 'bought';
    });
    try {
        expect(await runtime.tick(request)).toBe('working');
        expect(bank.has(1359)).toBe(false);
        expect(await runtime.tick(request)).toBe('working');
        expect(bank.get(1359)).toBe(1);
        expect(order).toHaveBeenCalledTimes(failure === 'bank' ? 1 : 2);
    } finally {
        runtime.stop();
    }
});
