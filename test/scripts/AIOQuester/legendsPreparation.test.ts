import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { legends } from '#/bot/api/ai/quests/defs/legends/index.js';
import { questPreparationRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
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
    spyOn(Game, 'tile').mockReturnValue({ x: 2655, z: 3283, level: 0 });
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

test('Legends stage 0 sources exactly one Rune axe on World 1 before preparing the lockpick', async () => {
    const { bank, request, order, runtime } = fixture();
    order.mockImplementation(async ({ id, quantity }) => {
        bank.set(id, quantity);
        return 'bought';
    });
    try {
        expect(await runtime.tick(request)).toBe('working');
        expect(bank.get(1359)).toBe(1);
        expect(order).toHaveBeenCalledWith(expect.objectContaining({ world: 1, exactQuantity: true, reserve: 177801 }));
        expect(planPreparation(runtime['environment'].snapshot(), request, emptyMemory())).toMatchObject({ plan: { id: 'quest-lockpick' } });
        expect(await runtime.tick({ items: [{ item: 'Rune axe', count: 1 }] })).toBe('ready');
        expect(order).toHaveBeenCalledTimes(1);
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
        await expect(runtime.tick(request)).rejects.toThrow('no affordable stock');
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
