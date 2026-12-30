import { ScriptRunner } from '#/bot/runtime/ScriptRunner.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { itemName } from '#/bot/data/itemName.js';
import itemNames from '#/bot/data/itemNames.json';
import { resetLiveCatalog } from '#/bot/api/market/catalog.js';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'fflate';
import { expect, spyOn, test } from 'bun:test';
import { actions, reader, SCENE_SIZE, type InvItemSnapshot, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { regicide } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { watchtower } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import { questPreparationRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Input } from '#/bot/input/Input.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Shop } from '#/bot/api/shop/Shop.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { gameSupplyPort, provision, stockCounts, SupplyStockError, type SupplyPort } from '#/bot/scripts/AccountLeveler/supplies.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import Tile from '#/bot/geometry/Tile.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { CollisionFlag } from '#/client/dash3d/CollisionFlag.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { Scheduler } from '#/bot/runtime/Scheduler.js';
import { ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';
import { Supervisor } from '#/bot/runtime/Supervisor.js';
import type { ActivityPlan } from '#/bot/scripts/AccountLeveler/types.js';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import * as market from '#/bot/scripts/AccountLeveler/market.js';
import { emptyMemory, enabledSkills, resolveActivity } from '#/bot/scripts/AccountLeveler/planner.js';
import { methodFor, producer } from '#/bot/scripts/AccountLeveler/methods.js';
import { THREE_TICK_WOODCUT } from '#/bot/scripts/GatheringBot/TickManipLogic.js';
import { meleeEquipment } from '#/bot/scripts/AccountLeveler/equipment.js';
import { supplyOffer, supplyOffers } from '#/bot/scripts/AccountLeveler/offers.js';
import { planPreparation } from '#/bot/scripts/AIOQuester/preparation.js';

function fixture(coins = 10000) {
    const bank: Record<string, number> = { Coins: coins, Shrimps: 30 };
    const pack: Record<string, number> = {};
    const worn: Record<string, number> = { 'Bronze sword': 1 };
    let purchases = 0;
    let spent = 0;
    let price = 112;
    const port: SupplyPort = {
        bank: async () => true,
        deposit: async () => { for (const [name,count] of Object.entries(pack)) { bank[name]=(bank[name]??0)+count; delete pack[name]; } },
        stock: () => ({ ...Object.fromEntries(Object.entries(bank).map(([k,v]) => [k.toLowerCase(),v])), ...{} }),
        held: name => pack[name] ?? 0,
        worn: name => worn[name] ?? 0,
        equipment: () => Object.keys(worn),
        unequip: async name => { pack[name] = (pack[name]??0)+(worn[name]??0); delete worn[name]; return true; },
        withdraw: async (name,count) => { const n=Math.min(bank[name]??0,count); bank[name]=(bank[name]??0)-n; pack[name]=(pack[name]??0)+n; return n===count; },
        closeBank: async () => true,
        walk: async () => true,
        shop: async () => true,
        shopStock: () => 3,
        buy: async (name,count) => { const n=Math.min(count,Math.floor((pack.Coins??0)/price)); pack.Coins-=n*price; spent+=n*price; pack[name]=(pack[name]??0)+n; purchases++; return n; },
        closeShop: async () => {},
        equip: async name => { worn[name]=(worn[name]??0)+(pack[name]??0); delete pack[name]; return true; },
        log: () => {}
    };
    return { port, bank, pack, worn, purchases: () => purchases, spent: () => spent, setPrice: (p:number) => { price=p; } };
}
const plan: ActivityPlan = { id:'combat', label:'combat', objective:'attack', script:'AutoFighter', settings:{}, combat:true, food:'Shrimps', needs:[{item:'Iron scimitar',count:1,carry:1,equip:true},{item:'Shrimps',count:24,carry:12}] };

test('provisioning replaces equipped gear, buys a weapon, banks change and carries unnoted food', async () => {
    const f=fixture();
    await provision(plan,f.port);
    expect(f.worn).toEqual({'Iron scimitar':1});
    expect(f.pack).toEqual({Shrimps:12});
    expect(f.bank['Bronze sword']).toBe(1);
    expect(f.bank.Coins).toBe(10000-f.spent());
    expect(f.purchases()).toBe(1);
});

test('banked weapons prevent unnecessary purchases', async () => {
    const f=fixture(); f.bank['Iron scimitar']=1;
    await provision(plan,f.port);
    expect(f.purchases()).toBe(0);
    expect(f.worn['Iron scimitar']).toBe(1);
});

test('Watchtower provisions the Giant bat hunt with two unbankable bloated toads', async () => {
    const { port, bank, pack, worn } = fixture(5440546);
    delete worn['Bronze sword'];
    Object.assign(bank, { Shark: 812, 'Guam leaf': 3, 'Gold bar': 2, 'Rune scimitar': 1,
        'Rune platebody': 1, 'Rune platelegs': 1, 'Adamant full helm': 1 });
    const stock = port.stock();
    const request = questPreparationRequest(watchtower, null, 'notStarted', new Map(Object.entries(stock)))!;
    const decision = planPreparation({ levels: Object.fromEntries(enabledSkills.map(skill => [skill, 40])),
        stock, bankReady: true, quests: { 'Dragon Slayer': true }, target: 99, wilderness: false, now: 1 }, request, emptyMemory(), () => 0);
    expect(decision).toMatchObject({ kind: 'activity', plan: { id: 'quest-bat-bones' } });
    if (decision.kind !== 'activity') return;
    await provisionWithToads(decision.plan, port);
    expect(pack.Shark).toBe(12);
    expect(worn['Rune scimitar']).toBe(1);
});

test('Regicide can leave the bank for the Ardougne spade with two unbankable bloated toads', async () => {
    const { port, bank, worn } = fixture(34605545);
    delete worn['Bronze sword'];
    Object.assign(bank, { Shark: 1091, Coal: 82 });
    const stock = port.stock();
    const request = questPreparationRequest(regicide, null, 'notStarted', new Map(Object.entries(stock)))!;
    const decision = planPreparation({ levels: { agility: 56, crafting: 10, prayer: 43 }, stock, bankReady: true,
        quests: { 'Underground Pass': true }, target: 99, wilderness: false, now: 1 }, request, emptyMemory());
    expect(decision).toMatchObject({ kind: 'activity', plan: { id: 'quest-spade', output: { item: 'Spade', count: 1 } } });
    if (decision.kind !== 'activity') return;
    const depart = spyOn(port, 'closeBank');
    await provisionWithToads(decision.plan, port);
    expect(depart.mock.calls.at(-1)?.[0]).toMatchObject({ x: 2574, z: 3331, level: 0 });
});

async function provisionWithToads(activity: ActivityPlan, port: SupplyPort) {
    port.deposit = gameSupplyPort(port.log).deposit;
    const toads = [0, 1].map(slot => ({ id: 2875, name: 'Bloated toad', count: 1, slot, comId: 5064, ops: ['Deposit-1'] }));
    const patches = [
        spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSideItems').mockReturnValue(toads),
        spyOn(reader, 'bankSnapshotGeneration').mockReturnValue(1),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(Input, 'invButton').mockReturnValue(true)
    ];
    try {
        await provision(activity, port);
        expect(Input.invButton).not.toHaveBeenCalled();
    } finally { for (const patch of patches) patch.mockRestore(); }
}

test('supply deposits leave a genie lamp alone and bank coins behind it', async () => {
    const port = gameSupplyPort(() => {});
    const lamp = { id: 2528, name: itemName(2528), count: 1, slot: 0, comId: 5064, ops: ['Deposit-All'] };
    const items = [lamp];
    let generation = 1;
    const patches = [
        spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSideItems').mockReturnValue(items),
        spyOn(reader, 'bankSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(Input, 'invButton').mockImplementation(id => {
            if (id === 2528) GameMessages.record('A magical force prevents you from banking this item!');
            if (id === 995) {
                items.pop();
                generation++;
            }
            return true;
        })
    ];
    try {
        await port.deposit({ retryClosedBank: true });
        expect(Input.invButton).not.toHaveBeenCalled();
        items.push({ ...lamp, id: 995, name: 'Coins', count: 248, slot: 1 });
        await port.deposit({ retryClosedBank: true });
        expect(Input.invButton).toHaveBeenCalledTimes(1);
        expect(items).toEqual([lamp]);
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test('a bloated toad does not hide an unconfirmed deposit of bankable items', async () => {
    const port = gameSupplyPort(() => {});
    const items = [
        { id: 2875, name: 'Bloated toad', count: 1, slot: 0, comId: 5064, ops: ['Deposit-1'] },
        { id: 952, name: 'Spade', count: 1, slot: 1, comId: 5064, ops: ['Deposit-1'] }
    ];
    const patches = [
        spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSideItems').mockReturnValue(items),
        spyOn(reader, 'bankSnapshotGeneration').mockReturnValue(1),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSnapshotReady').mockReturnValue(true),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(Input, 'invButton').mockImplementation(id => {
            if (id === 952) items.pop();
            return true;
        })
    ];
    try {
        await expect(port.deposit()).rejects.toThrow('Bank inventory did not refresh after deposit');
        expect(items.map(item => item.id)).toEqual([2875]);
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test.each(['late', 'missing'])('Dragon Slayer checks a %s cooked lobster deposit after burnt lobsters update the bank', async outcome => {
    const { port, bank, pack, worn } = fixture(119702);
    delete worn['Bronze sword'];
    Object.assign(bank, { Lobster: 20, 'Burnt lobster': 219, 'Raw lobster': 425, 'Mithril scimitar': 1,
        'Mithril platebody': 1, 'Adamant platelegs': 1, 'Adamant full helm': 1 });
    const snapshot = { levels: Object.fromEntries(enabledSkills.map(skill => [skill, 50])), stock: port.stock(),
        bankReady: true, quests: {}, questPoints: 32, target: 70, wilderness: true, preferOwnedMelee: true, now: 1 };
    const memory = emptyMemory();
    const quest = methodFor(snapshot, 'prayer', memory, () => 0)!;
    expect(quest.label).toBe('quest dragon at Varrock East');
    expect(resolveActivity(snapshot, quest, memory, () => 0)).toMatchObject({ plan: { script: 'CookBot', output: { item: 'Lobster', count: 24 } } });
    Object.assign(pack, { 'Burnt lobster': 1, Lobster: 4 });
    snapshot.stock.lobster += pack.Lobster;
    expect(resolveActivity(snapshot, quest, memory, () => 0)).toMatchObject({ plan: { id: 'quest-dragon' } });
    port.deposit = gameSupplyPort(port.log).deposit;
    let generation = 1;
    const items = () => [381, 379, 379, 379, 379].map((id, slot) => ({
        id, slot, name: itemName(id), count: 1, comId: 5064, ops: ['Deposit-All']
    })).filter(item => pack[item.name]);
    const patches = [
        spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSideItems').mockImplementation(items),
        spyOn(reader, 'bankItems').mockImplementation(() => [381, 379].map((id, slot) => ({
            id, slot, name: itemName(id), count: bank[itemName(id)], comId: 5382, ops: []
        }))),
        spyOn(Input, 'invButton').mockImplementation(id => {
            delete pack[itemName(id)];
            if (id === 381) {
                bank['Burnt lobster']++;
                generation++;
            }
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
            if (condition()) return true;
            if (outcome === 'late' && !items().length && bank.Lobster === 20) {
                bank.Lobster += 4;
                generation++;
            }
            return condition();
        })
    ];
    try {
        if (outcome === 'missing') {
            await expect(provision(quest, port)).rejects.toMatchObject({ available: 20, need: { item: 'Lobster', count: 24 } });
            expect(pack).toEqual({});
            return;
        }
        await provision(quest, port);
        expect(pack.Lobster).toBe(12);
        expect(bank.Lobster).toBe(12);
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test.each([14, 13])('Guam potion prep checks the bank update after depositing %i clean leaves', async count => {
    const { port, worn } = fixture();
    delete worn['Bronze sword'];
    const game = gameSupplyPort(port.log);
    port.deposit = game.deposit;
    port.stock = game.stock;
    const bank: InvItemSnapshot[] = [
        { id: 227, name: 'Vial of water', count: 14, slot: 0, comId: 5382, ops: [] },
        { id: 221, name: 'Eye of newt', count: 14, slot: 1, comId: 5382, ops: [] }
    ];
    let pack = Array.from({ length: count }, (_, slot) => ({
        id: 249, name: 'Guam leaf', count: 1, slot, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All']
    }));
    let generation = 1;
    const patches = [
        spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSideItems').mockImplementation(() => pack),
        spyOn(reader, 'bankItems').mockImplementation(() => bank),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            if (id === 249 && slot === 0 && com === 5064 && op === 4) pack = [];
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
            if (condition()) return true;
            if (!pack.length && generation === 1) {
                bank.push({ id: 249, name: 'Guam leaf', count, slot: 2, comId: 5382, ops: [] });
                generation++;
            }
            return condition();
        })
    ];
    try {
        const brew = methodFor({ levels: { herblore: 12 }, stock: stockCounts([...bank, ...pack]), bankReady: true,
            quests: { 'Druidic Ritual': true }, target: 70, wilderness: false, now: 1 }, 'herblore', emptyMemory(), () => 0)!;
        expect(brew.id).toBe('make-guam-leaf-potions');
        if (count === 14) await provision(brew, port);
        else await expect(provision(brew, port)).rejects.toMatchObject({ available: 13, need: { item: 'Guam leaf', count: 14 } });
        expect(port.stock()['guam leaf']).toBe(count);
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test.each([true, false])('the watchdog credits a stationary Rimmington loadout only when complete (packed=%p)', async packed => {
    const bot = new AccountLeveler();
    bot.bindLog(() => {});
    const { port, bank, pack, worn } = fixture(200000);
    delete worn['Bronze sword'];
    bank['Rune pickaxe'] = 1;
    const snapshot = { levels: { mining: 61 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1 };
    const mine = methodFor(snapshot, 'mining', emptyMemory(), () => 0.99)!;
    expect(mine.id).toBe('mine-iron-rimmington-mine');
    const withdraw = port.withdraw;
    port.withdraw = async (name, count) => (packed || name !== 'Coins') && withdraw(name, count);
    Object.assign(bot['supplies'], port);
    let now = 1_000_000;
    const previous = Scheduler.active;
    const patches = [
        spyOn(performance, 'now').mockImplementation(() => now),
        spyOn(Date, 'now').mockImplementation(() => now),
        spyOn(reader, 'worldTile').mockReturnValue({ x: 3011, z: 3355, level: 0 }),
        spyOn(RandomEvents, 'detect').mockReturnValue(null),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'Miner', description: '', create: () => bot }),
        spyOn(bot['activity'], 'start').mockResolvedValue()
    ];
    try {
        const ctx = new ScriptContext();
        Scheduler.active = ctx;
        Supervisor.resetProgress();
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        now += 18 * 60_000;
        const prep = bot['startPlannedActivity'](mine, snapshot);
        if (packed) {
            await prep;
            expect(pack).toEqual({ 'Rune pickaxe': 1, Shrimps: 4, Coins: 200 });
            expect(bot['phase']).toBe('train');
            now += 182;
            expect(Supervisor.intercept(ctx, bot)).toBeNull();
            now += 10 * 60_000;
        } else {
            await expect(prep).rejects.toThrow('Could not withdraw 200 usable Coins');
        }
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    } finally {
        bot.onStop();
        Scheduler.active = previous;
        for (const patch of patches) patch.mockRestore();
        Supervisor.resetProgress();
    }
});

test('Fishing Guild packs the remaining Shrimps after eating one on the trip to Gerrant', async () => {
    const { port, bank, pack, worn, setPrice } = fixture();
    delete worn['Bronze sword'];
    bank.Shrimps = 12;
    setPrice(20);
    const trip = producer({
        levels: { attack: 20, strength: 20, defence: 20, hitpoints: 25, fishing: 68 },
        stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'defence', { item: 'Raw lobster', count: 28 }, emptyMemory(), () => 0.99)!;
    expect(trip.id).toBe('fish-lobster-fishing-guild');
    port.walk = async () => {
        expect(pack.Shrimps).toBe(3);
        pack.Shrimps--;
        return true;
    };
    await provision(trip, port);
    expect(pack).toEqual({ 'Lobster pot': 1, Shrimps: 11, Coins: 200 });
    expect(trip.needs).toContainEqual(expect.objectContaining({ item: 'Shrimps', count: 11, carry: 11 }));
});

test.each([0, 3, 4])('Rimmington iron prep for smithing sees %i Shrimps after deposit', async available => {
    const { port, bank, pack, worn } = fixture(200000);
    delete worn['Bronze sword'];
    Object.assign(bank, { Hammer: 1, 'Rune pickaxe': 1, 'Iron bar': 14, Shrimps: 4 });
    const snapshot = () => ({ levels: { mining: 61, smithing: 40 }, stock: port.stock(), bankReady: true,
        quests: {}, target: 70, wilderness: false, now: 1 });
    const memory = emptyMemory();
    const smith = methodFor(snapshot(), 'smithing', memory, () => 0)!;
    expect(smith.settings.product).toBe('Platebody');
    bank['Iron bar'] = 1;
    const decision = resolveActivity(snapshot(), smith, memory, () => 0.99);
    expect(decision.kind).toBe('activity');
    if (decision.kind !== 'activity') return;
    const mine = decision.plan;
    expect(mine.id).toBe('mine-iron-rimmington-mine');
    expect(mine.needs).toContainEqual({ item: 'Shrimps', count: 4, carry: 4 });
    bank.Shrimps = available;
    expect(resolveActivity(snapshot(), mine, memory, () => 0)).toMatchObject({ kind: 'activity', plan: { id: mine.id } });
    await provision(mine, port);
    expect(pack).toEqual({ 'Rune pickaxe': 1, Coins: 200, ...(available === 4 ? { Shrimps: 4 } : {}) });
    expect(mine.food).toBe(available === 4 ? 'Shrimps' : undefined);
    expect(mine.needs.some(need => need.item === 'Shrimps')).toBe(available === 4);
});

test.each([
    { ore: 'Iron', location: 'Fight Arena Mine', combat: { attack: 20, strength: 20, defence: 20, hitpoints: 25 } },
    { ore: 'Mithril', location: 'Al Kharid Mine', combat: { attack: 1, strength: 1, defence: 1, hitpoints: 10 } }
])('$location still requires food for travel or combat', async ({ ore, location, combat }) => {
    const { port, bank } = fixture();
    Object.assign(bank, { 'Rune pickaxe': 1, Shrimps: 4 });
    const mine = producer({
        levels: { mining: 61, ...combat },
        stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'smithing', { item: ore + ' ore', count: 28 }, emptyMemory(), () => 0)!;
    expect(mine.settings.location).toBe(location);
    bank.Shrimps = 3;
    await expect(provision(mine, port)).rejects.toThrow('Need 4 Shrimps in bank before ' + mine.label);
});

test('Al Kharid gold prep keeps the bank open until departure when nothing is worn', async () => {
    const { port, bank, pack, worn } = fixture();
    delete worn['Bronze sword'];
    bank['Gold ore'] = 28;
    const order = producer({
        levels: { smithing: 40 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'crafting', { item: 'Gold bar', count: 28 }, emptyMemory(), () => 0)!;
    expect(order.label).toBe('smelt gold at Al Kharid');
    let departed = false;
    port.closeBank = async destination => {
        departed = destination === order.travel && pack.Coins === 200;
        return departed;
    };
    await provision(order, port);
    expect(departed).toBe(true);
    expect(bank['Gold ore']).toBe(28);
});

test.each(['recovered', 'still stalled', 'close failed', 'event', 'dialog'])('Al Kharid gold prep handles a stalled rune pickaxe deposit at an open bank (%s)', async outcome => {
    const { port, bank, pack, worn } = fixture();
    delete worn['Bronze sword'];
    bank['Gold ore'] = 28;
    const order = producer({
        levels: { smithing: 40 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'crafting', { item: 'Gold bar', count: 28 }, emptyMemory(), () => 0)!;
    expect(order.id).toBe('smelt-gold');
    const pick = { id: 1275, name: 'Rune pickaxe', count: 1, slot: 0, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] };
    pack[pick.name] = 1;
    port.deposit = gameSupplyPort(port.log).deposit;
    let open = false;
    let sessions = 0;
    let generation = 0;
    let clicks = 0;
    port.bank = async () => {
        if (!open) { sessions++; generation++; }
        open = true;
        return true;
    };
    const patches = [
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideItems').mockImplementation(() => open && pack[pick.name] ? [pick] : []),
        spyOn(reader, 'countDialogOpen').mockImplementation(() => clicks > 0 && outcome === 'dialog'),
        spyOn(EventSignal, 'pending').mockImplementation(() => clicks > 0 && outcome === 'event'),
        spyOn(Bank, 'close').mockImplementation(async () => {
            open = outcome === 'close failed';
            return !open;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            expect([id, slot, com, op]).toEqual([1275, 0, 5064, 4]);
            clicks++;
            if (sessions === 2 && outcome === 'recovered') {
                delete pack[pick.name];
                bank[pick.name] = 1;
                generation++;
            }
            return true;
        })
    ];
    try {
        if (outcome === 'recovered') {
            await provision(order, port);
            expect(bank[pick.name]).toBe(1);
            expect(pack).toEqual({ Shrimps: 12, Coins: 200 });
        } else {
            await expect(provision(order, port)).rejects.toThrow('Inventory did not empty at the bank');
            expect(pack).toEqual({ 'Rune pickaxe': 1 });
        }
        expect(Bank.close).toHaveBeenCalledTimes(outcome === 'event' || outcome === 'dialog' ? 0 : 1);
        expect(sessions).toBe(outcome === 'recovered' || outcome === 'still stalled' ? 2 : 1);
        expect(clicks).toBe(sessions);
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test.each(['late', 'missing'])('cut ruby waits for a %s full bank snapshot after a partial update on reopen', async outcome => {
    const { port, bank, pack, worn } = fixture();
    delete worn['Bronze sword'];
    bank.Chisel = 1;
    pack['Uncut ruby'] = 1;
    const cut = methodFor({ levels: { crafting: 40 }, stock: { ...port.stock(), 'uncut ruby': 1 }, bankReady: true,
        quests: {}, target: 70, wilderness: false, now: 1 }, 'crafting', emptyMemory(), () => 0)!;
    expect(cut.id).toBe('cut-ruby');
    const ruby = { id: 1619, name: 'Uncut ruby', count: 1, slot: 0, comId: 5064, ops: ['Deposit-1'] };
    let open = true;
    let generation = 1;
    let ready = true;
    port.deposit = gameSupplyPort(port.log).deposit;
    port.bank = async () => {
        if (!open) {
            open = true;
            ready = false;
            generation++;
        }
        return Bank.waitReady();
    };
    const patches = [
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockReturnValue({ main: 5292, side: 5063, chat: -1 }),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => ready),
        spyOn(reader, 'bankItems').mockReturnValue([{ id: 1755, name: 'Chisel', count: 1, slot: 0, comId: 5382, ops: [] }]),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideItems').mockImplementation(() => pack[ruby.name] ? [ruby] : []),
        spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; }),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Input, 'invButton').mockImplementation(() => {
            if (generation === 1) return true;
            delete pack[ruby.name];
            generation++;
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
            if (condition()) return true;
            if (!pack[ruby.name] && outcome === 'late') {
                bank[ruby.name] = 1;
                ready = true;
                generation++;
            }
            return condition();
        })
    ];
    try {
        if (outcome === 'late') {
            await provision(cut, port);
            expect(pack).toEqual({ Chisel: 1 });
        } else {
            await expect(provision(cut, port)).rejects.toThrow('Bank inventory did not refresh after deposit');
            expect(pack).toEqual({});
        }
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test('cut ruby finishes a mixed deposit when each acknowledgement takes four ticks', async () => {
    const { port, bank, pack, worn } = fixture();
    delete worn['Bronze sword'];
    bank.Chisel = 1;
    const items = [
        { id: 1275, name: 'Rune pickaxe' },
        { id: 1619, name: 'Uncut ruby' },
        { id: 464, name: 'Strange fruit' }
    ].map((item, slot) => ({ ...item, slot, count: 1, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] }));
    for (const item of items) pack[item.name] = 1;
    const cut = methodFor({ levels: { crafting: 40 }, stock: { ...port.stock(), ...stockCounts(items) }, bankReady: true,
        quests: {}, target: 70, wilderness: false, now: 1 }, 'crafting', emptyMemory(), () => 0)!;
    expect(cut.id).toBe('cut-ruby');
    port.deposit = gameSupplyPort(port.log).deposit;
    let generation = 1;
    let remaining = 0;
    const patches = [
        spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'modals').mockReturnValue({ main: 5292, side: 5063, chat: -1 }),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSideItems').mockImplementation(() => items.slice()),
        spyOn(Bank, 'close').mockResolvedValue(true),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            expect([id, slot, com, op]).toEqual([items[0].id, items[0].slot, 5064, 4]);
            expect(remaining).toBe(0);
            remaining = 2400;
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async (condition, timeout = 6000) => {
            if (condition()) return true;
            if (!remaining) return false;
            remaining = Math.max(0, remaining - timeout);
            if (!remaining) {
                const { name } = items.shift()!;
                delete pack[name];
                bank[name] = 1;
                generation++;
            }
            return condition();
        })
    ];
    try {
        await provision(cut, port);
        expect(Bank.close).not.toHaveBeenCalled();
        expect(bank).toMatchObject({ 'Rune pickaxe': 1, 'Uncut ruby': 1, 'Strange fruit': 1 });
        expect(pack).toEqual({ Chisel: 1 });
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test.each(['late', 'missing'])('Shantay deposit recovery only reopens after a confirmed close (%s acknowledgement)', async outcome => {
    const port = gameSupplyPort(() => {});
    const session = Symbol();
    const pack = [1833, 385, 385, 385, 385].map((id, slot) => ({
        id, slot, name: id === 1833 ? 'Desert shirt' : 'Shark', count: 1, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All']
    }));
    let open = true;
    let elapsed = 0;
    let generation = 1;
    let reopens = 0;
    const acknowledged = () => outcome === 'late' && elapsed >= 4200;
    port.bank = async () => {
        expect(acknowledged()).toBe(true);
        reopens++;
        generation++;
        open = true;
        return true;
    };
    const patches = [
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideItems').mockImplementation(() => open ? pack.slice() : []),
        spyOn(reader, 'inventory').mockImplementation(() => pack.slice()),
        spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation: Number(acknowledged()) })),
        spyOn(actions, 'closeModal').mockImplementation(() => { open = false; return true; }),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async (check, ms = 6000) => {
            if (!open && !check()) elapsed += ms;
            return check();
        }),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            expect([id, slot, com, op]).toEqual([pack[0].id, pack[0].slot, 5064, 4]);
            if (!reopens) return true;
            while (pack[0]?.id === id) pack.shift();
            generation++;
            return true;
        })
    ];
    try {
        const deposit = port.deposit({ retryClosedBank: true });
        if (outcome === 'late') {
            await deposit;
            expect(pack).toBeEmpty();
        } else {
            await expect(deposit).rejects.toThrow('Inventory did not empty at the bank');
            expect(pack).toHaveLength(5);
        }
        expect(reopens).toBe(outcome === 'late' ? 1 : 0);
        expect(actions.closeModal).toHaveBeenCalledTimes(1);
    } finally {
        patches.forEach(patch => patch.mockRestore());
        await Bank.close();
    }
});

test.each(['late', 'missing'])('Al Kharid steel prep keeps the Seers deposit close pending across retries (%s acknowledgement)', async outcome => {
    const supplies = fixture();
    const { port, bank, pack, worn } = supplies;
    delete worn['Bronze sword'];
    worn['Rune axe'] = 1;
    Object.assign(pack, { Knife: 1, Logs: 1 });
    Object.assign(bank, { 'Iron ore': 9, Coal: 18 });
    const order = producer({
        levels: { smithing: 60 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'smithing', { item: 'Steel bar', count: 25 }, emptyMemory(), () => 0)!;
    expect(order.label).toBe('smelt steel at Al Kharid');
    await pendingDepositClose(supplies, order, [946, 1511, 1359], { x: 2722, z: 3493, level: 0 }, outcome === 'late');
    if (outcome === 'late') {
        expect(bank).toMatchObject({ Knife: 1, Logs: 1, 'Rune axe': 1 });
        expect(pack).toEqual({ Shrimps: 12, Coins: 200 });
    }
});

test('ruby amulet prep banks the ring mould after a late bank close at Al Kharid', async () => {
    const supplies = fixture();
    const { port, bank, pack, worn } = supplies;
    delete worn['Bronze sword'];
    pack['Ring mould'] = 1;
    Object.assign(bank, { 'Gold bar': 13, Ruby: 13, 'Amulet mould': 1 });
    const order = methodFor({
        levels: { crafting: 50 }, stock: { ...port.stock(), 'ring mould': 1 }, bankReady: true,
        quests: {}, target: 70, wilderness: false, now: 1
    }, 'crafting', emptyMemory(), () => 0)!;
    expect(order.id).toBe('craft-ruby-amulet');
    await pendingDepositClose(supplies, order, [1592], { x: 3269, z: 3166, level: 0 }, true);
    expect(bank['Ring mould']).toBe(1);
    expect(pack).toEqual({ 'Amulet mould': 1, Coins: 200 });
});

async function pendingDepositClose(supplies: ReturnType<typeof fixture>, order: ActivityPlan, ids: number[], tile: WorldTile, acknowledge: boolean) {
    const { port, bank, pack, worn } = supplies;
    const initialPack = { ...pack };
    const initialWorn = { ...worn };
    const bot = new AccountLeveler();
    bot['displayPlan'] = order;
    port.bank = bot['supplies'].bank;
    port.deposit = bot['supplies'].deposit;
    const session = Symbol();
    let open = true;
    let acknowledged = false;
    let generation = 1;
    port.closeBank = async () => { open = false; return true; };
    bot['selectAndStart'] = () => provision(order, port, event => bot['report'](event));
    const items = () => ids.map(id => ({ id, name: itemName(id) }))
        .filter(item => pack[item.name]).map((item, slot) => ({ ...item, slot, count: 1, comId: 5064, ops: ['Deposit-1'] }));
    const stop = spyOn(ScriptRunner, 'fail').mockImplementation(() => {});
    const patches = [
        stop, spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue(tile),
        spyOn(Banking, 'open').mockImplementation(async () => { open = true; return true; }),
        spyOn(Bank, 'setNoteMode').mockResolvedValue(),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideItems').mockImplementation(() => open ? items() : []),
        spyOn(reader, 'inventory').mockImplementation(items),
        spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation: Number(acknowledged) })),
        spyOn(actions, 'closeModal').mockImplementation(() => { open = false; return true; }),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check()),
        spyOn(Input, 'invButton').mockImplementation((id, slot) => {
            if (!acknowledged) return true;
            const item = items()[slot];
            expect(id).toBe(item.id);
            bank[item.name] = pack[item.name];
            delete pack[item.name];
            generation++;
            return true;
        })
    ];
    try {
        await bot.loop();
        expect(bot['detail']).toBe('Waiting for bank close acknowledgement');
        expect(Input.invButton).toHaveBeenCalledWith(ids[0], 0, 5064, 1);
        expect(bot['lastFailure']).toBeUndefined();
        bot['waitingUntil'] = 0;
        await bot.loop();
        expect(Banking.open).toHaveBeenCalledTimes(1);
        expect(bot['lastFailure']).toBeUndefined();
        expect(pack).toEqual(initialPack);
        expect(worn).toEqual(initialWorn);
        expect(stop).not.toHaveBeenCalled();
        acknowledged = acknowledge;
        bot['waitingUntil'] = 0;
        await bot.loop();
        expect(actions.closeModal).toHaveBeenCalledTimes(1);
        if (acknowledged) {
            expect(stop).not.toHaveBeenCalled();
        } else {
            expect(stop).toHaveBeenCalledTimes(1);
            expect(Banking.open).toHaveBeenCalledTimes(1);
            expect(pack).toEqual(initialPack);
        }
    } finally {
        bot.onStop();
        patches.forEach(patch => patch.mockRestore());
        await Bank.close();
    }
}

test.each(['recovered', 'still stalled'])('cut sapphire loses the deposit view before a stalled pickaxe deposit at Ardougne (%s)', async outcome => {
    const { port, bank, pack, worn } = fixture();
    delete worn['Bronze sword'];
    Object.assign(bank, { Chisel: 1, 'Uncut sapphire': 1 });
    const cut = methodFor({ levels: { crafting: 20 }, stock: port.stock(), bankReady: true,
        quests: {}, target: 70, wilderness: false, now: 1 }, 'crafting', emptyMemory(), () => 0)!;
    expect(cut.id).toBe('cut-sapphire');
    const pick = { id: 1275, name: 'Rune pickaxe', count: 1, slot: 0, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] };
    pack[pick.name] = 1;
    const messages: string[] = [];
    const game = gameSupplyPort(message => messages.push(message));
    port.bank = game.bank;
    port.deposit = game.deposit;
    let open = true;
    let ready = true;
    let generation = 1;
    let reopens = 0;
    const items = () => pack[pick.name] ? [pick] : [];
    const patches = [
        spyOn(reader, 'worldTile').mockReturnValue({ x: 2655, z: 3283, level: 0 }),
        spyOn(reader, 'locs').mockReturnValue([{
            id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile: { x: 2656, z: 3283, level: 0 }, distance: 1
        }]),
        spyOn(Loc.prototype, 'interact').mockImplementation(() => {
            reopens++;
            expect(reopens).toBeLessThanOrEqual(2);
            generation++;
            open = true;
            ready = true;
            return true;
        }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open && ready),
        spyOn(reader, 'bankSideItems').mockImplementation(() => open && ready ? items() : []),
        spyOn(reader, 'inventory').mockImplementation(items),
        spyOn(Bank, 'setNoteMode').mockResolvedValue(),
        spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; }),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
            if (condition()) return true;
            if (!ready) open = false;
            return condition();
        }),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            expect([id, slot, com, op]).toEqual([1275, 0, 5064, 4]);
            if (!reopens) ready = false;
            if (reopens === 2 && outcome === 'recovered') {
                delete pack[pick.name];
                bank[pick.name] = 1;
                generation++;
            }
            return true;
        })
    ];
    try {
        if (outcome === 'recovered') {
            await provision(cut, port);
            expect(bank[pick.name]).toBe(1);
            expect(pack).toEqual({ Chisel: 1 });
        } else {
            await expect(provision(cut, port)).rejects.toThrow('Inventory did not empty at the bank');
            expect(pack).toEqual({ 'Rune pickaxe': 1 });
        }
        expect(messages[0]).toContain('deposit view not ready');
        expect(reopens).toBe(2);
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test.each(['recovered', 'still closing'])('clean guam retries after losing the Draynor deposit view twice (%s)', async outcome => {
    const { port, bank, pack, worn } = fixture();
    delete worn['Bronze sword'];
    bank['#199'] = 13;
    pack['#199'] = 1;
    const clean = producer({
        levels: { herblore: 3 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'herblore', { item: 'Guam leaf', count: 14 }, emptyMemory(), () => 0)!;
    expect(clean.id).toBe('clean-guam');
    const bot = new AccountLeveler();
    bot['displayPlan'] = clean;
    bot['selectAndStart'] = () => provision(clean, port, event => bot['report'](event));
    port.deposit = bot['supplies'].deposit;
    let open = false;
    let ready = false;
    let generation = 0;
    let attempts = 0;
    port.bank = async () => { open = ready = true; generation++; return true; };
    const herb = { id: 199, name: 'Herb', count: 1, slot: 0, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] };
    const stop = spyOn(ScriptRunner, 'fail').mockImplementation(() => {});
    const patches = [
        stop, spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 3092, z: 3246, level: 0 }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => open ? generation : -1),
        spyOn(reader, 'bankItems').mockImplementation(() => [{ ...herb, comId: 5382, count: bank['#199'] }]),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => ready),
        spyOn(reader, 'bankSideItems').mockImplementation(() => ready && pack['#199'] ? [herb] : []),
        spyOn(reader, 'inventorySnapshotReady').mockImplementation(() => !open),
        spyOn(reader, 'inventory').mockImplementation(() => pack['#199'] ? [{ ...herb, comId: 3214 }] : []),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => {
            if (!check() && !ready) open = false;
            return check();
        }),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            expect([id, slot, com, op]).toEqual([199, 0, 5064, 4]);
            if (++attempts <= 2 || outcome === 'still closing') ready = false;
            else {
                delete pack['#199'];
                bank['#199']++;
                generation++;
            }
            return true;
        })
    ];
    try {
        await bot.loop();
        expect(attempts).toBe(2);
        expect(bot.failureEvidence()).toMatchObject({ inventory: [[199, 1]], detail: expect.stringContaining('deposit view not ready') });
        expect(bot['lastFailure']).toBeUndefined();
        expect(stop).not.toHaveBeenCalled();
        bot['waitingUntil'] = 0;
        await bot.loop();
        expect(stop).not.toHaveBeenCalled();
        if (outcome === 'recovered') {
            expect(bot['lastFailure']).toBeUndefined();
            expect(bank['#199']).toBe(14);
            expect(pack).toEqual({});
        } else {
            bot['waitingUntil'] = 0;
            await bot.loop();
            expect(stop).toHaveBeenCalledTimes(1);
            expect(attempts).toBe(6);
            expect(pack).toEqual({ '#199': 1 });
        }
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each(['recovered', 'stalled'])('Draynor shrimp prep retries only the ranged gear left after banking the bow (%s)', async outcome => {
    const { port, bank, pack, worn } = fixture();
    delete worn['Bronze sword'];
    Object.assign(worn, { 'Magic shortbow': 1, 'Dragon vambraces': 1, 'Bronze arrow': 9 });
    bank['Small fishing net'] = 1;
    const fishing = producer({
        levels: { fishing: 1 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'ranged', { item: 'Raw shrimps', count: 28 }, emptyMemory(), () => 0)!;
    expect(fishing.id).toBe('fish-shrimps');
    const bot = new AccountLeveler();
    bot['displayPlan'] = fishing;
    port.deposit = bot['supplies'].deposit;
    bot['selectAndStart'] = () => provision(fishing, port);
    const gear = [
        { id: 861, name: 'Magic shortbow' }, { id: 1065, name: 'Dragon vambraces' }, { id: 882, name: 'Bronze arrow' }
    ].map((item, slot) => ({ ...item, slot, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] }));
    let generation = 1;
    let attempts = 0;
    const stop = spyOn(ScriptRunner, 'fail').mockImplementation(() => {});
    const patches = [
        stop, spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 2721, z: 3493, level: 0 }),
        spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'modals').mockReturnValue({ main: 5292, side: 5063, chat: -1 }),
        spyOn(reader, 'bankSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSideItems').mockImplementation(() => gear.filter(i => pack[i.name]).map(i => ({ ...i, count: pack[i.name] }))),
        spyOn(Bank, 'close').mockResolvedValue(true),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            expect([id, com, op]).toEqual([gear[slot].id, 5064, 4]);
            if (id === 1065 && (++attempts <= 2 || outcome === 'stalled')) return true;
            const name = gear[slot].name;
            bank[name] = (bank[name] ?? 0) + pack[name];
            delete pack[name];
            generation++;
            return true;
        })
    ];
    try {
        await bot.loop();
        expect(pack).toEqual({ 'Dragon vambraces': 1, 'Bronze arrow': 9 });
        expect(bot['lastFailure']).toBeUndefined();
        expect(stop).not.toHaveBeenCalled();
        for (let i = 0; i < (outcome === 'recovered' ? 1 : 2); i++) {
            bot['waitingUntil'] = 0;
            await bot.loop();
        }
        if (outcome === 'recovered') {
            expect(stop).not.toHaveBeenCalled();
            expect(bank).toMatchObject({ 'Magic shortbow': 1, 'Dragon vambraces': 1, 'Bronze arrow': 9 });
            expect(pack['Small fishing net']).toBe(1);
        } else {
            expect(stop).toHaveBeenCalledTimes(1);
            expect(stop.mock.calls[0][0]).toContain('Still holding Dragon vambraces, Bronze arrow');
        }
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('Draynor shrimp prep closes a reopened bank after rune shopping timed out', async () => {
    const { port, bank, pack, worn } = fixture(50000);
    delete worn['Bronze sword'];
    bank['Small fishing net'] = 1;
    const session = Symbol();
    let generation = 0;
    let open = true;
    port.bank = async () => { open = true; return true; };
    port.closeBank = gameSupplyPort(port.log).closeBank;
    const spies = [
        spyOn(Game, 'tile').mockReturnValue({ x: 3252, z: 3420, level: 0 }),
        spyOn(Bank, 'count').mockReturnValue(0),
        spyOn(Bank, 'isOpen').mockImplementation(() => open),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation })),
        spyOn(actions, 'closeModal').mockImplementation(() => {
            open = false;
            if (generation) generation++;
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition())
    ];
    try {
        const restock = { id: 'rune-reserves', label: 'Restock rune reserves', objective: 'supplies', script: '', settings: {}, needs: [{ item: 'Air rune', count: 858 }] };
        await expect(provision(restock, port, undefined, { bestEffort: true })).rejects.toThrow('Bank did not close before shopping');
        generation++;
        const fishing = producer({
            levels: { fishing: 1 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
        }, 'herblore', { item: 'Raw shrimps', count: 28 }, emptyMemory(), () => 0)!;
        await provision(fishing, port);
        expect(pack).toEqual({ 'Small fishing net': 1, Shrimps: 12, Coins: 200 });
        expect(open).toBe(false);
    } finally {
        spies.forEach(spy => spy.mockRestore());
    }
});

test('North Brimhaven gold keeps the required Rune pickaxe equipped through a slow bank close', async () => {
    const { port, pack, purchases } = fixture();
    const mine = producer({
        levels: { mining: 61 }, stock: { ...port.stock(), 'rune pickaxe': 1 }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'crafting', { item: 'Gold ore', count: 27 }, emptyMemory(), () => 0)!;
    expect(mine.id).toBe('mine-gold-north-brimhaven-mine');
    const messages: string[] = [];
    const { equipment, worn, unequip, closeBank } = gameSupplyPort(message => messages.push(message));
    Object.assign(port, { equipment, worn, unequip, closeBank });
    const session = Symbol();
    let open = true;
    let elapsed = 0;
    const spies = [
        spyOn(Game, 'tile').mockReturnValue({ x: 2721, z: 3493, level: 0 }),
        spyOn(Skills, 'effective').mockReturnValue(1),
        spyOn(reader, 'equipment').mockReturnValue([{ id: 1275, name: 'Rune pickaxe', count: 1, slot: 3, comId: 1688, ops: ['Remove'] }]),
        spyOn(Input, 'invButton').mockReturnValue(true),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation: Number(elapsed >= 7000) })),
        spyOn(actions, 'closeModal').mockImplementation(() => { open = false; return true; }),
        spyOn(Execution, 'delayUntil').mockImplementation(async (condition, ms = 6000) => {
            if (!condition()) elapsed += ms;
            return condition();
        }),
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async condition => condition())
    ];
    try {
        await provision(mine, port);
        expect(messages).toContain('Waiting for bank close acknowledgement');
        expect(Bank.closePending()).toBe(false);
        expect(Input.invButton).not.toHaveBeenCalled();
        expect(purchases()).toBe(0);
        expect(pack).toEqual({ Shrimps: 4, Coins: 200 });
        expect(mine.needs).toContainEqual({ item: 'Rune pickaxe', count: 1, carry: 1 });
    } finally {
        spies.forEach(spy => spy.mockRestore());
    }
});

test('North Brimhaven gold banks a lower tier pickaxe and packs the selected upgrade', async () => {
    const { port, bank, pack, worn } = fixture();
    delete worn['Bronze sword'];
    worn['Adamant pickaxe'] = 1;
    bank['Rune pickaxe'] = 1;
    const mine = producer({
        levels: { mining: 61 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'crafting', { item: 'Gold ore', count: 27 }, emptyMemory(), () => 0)!;
    await provision(mine, port);
    expect(worn).toEqual({});
    expect(bank['Adamant pickaxe']).toBe(1);
    expect(pack).toEqual({ 'Rune pickaxe': 1, Shrimps: 4, Coins: 200 });
});

test('a failed bank close blocks removal of worn equipment', async () => {
    const { port, worn } = fixture();
    port.closeBank = async () => false;
    await expect(provision(plan, port)).rejects.toThrow('Could not close bank to remove equipment');
    expect(worn['Bronze sword']).toBe(1);
});

test.each(['miss', 'late', 'blocked'])('removing Dragon vambraces during a loadout change (%s)', async outcome => {
    const f = fixture();
    const gloves = 'Dragon vambraces';
    f.worn[gloves] = 1;
    const remove = f.port.unequip;
    let attempts = 0;
    f.port.unequip = async name => {
        if (name !== gloves) return remove(name);
        attempts++;
        if (outcome === 'blocked' || outcome === 'miss' && attempts === 1) return false;
        await remove(name);
        return outcome !== 'late';
    };
    if (outcome === 'blocked') {
        await expect(provision(plan, f.port)).rejects.toThrow('Could not remove Dragon vambraces');
        expect(f.worn[gloves]).toBe(1);
        expect(f.purchases()).toBe(0);
    } else {
        await provision(plan, f.port);
        expect(f.bank[gloves]).toBe(1);
        expect(f.worn).toEqual({ 'Iron scimitar': 1 });
    }
    expect(attempts).toBe(outcome === 'late' ? 1 : 2);
});

test('a purchase with no inventory delta is rejected even when shop reports success', async () => {
    const f=fixture(); f.port.buy=async()=>1;
    await expect(provision(plan,f.port)).rejects.toThrow('Iron scimitar');
});

test('missing shop stock fails without buying or carrying bank wealth', async () => {
    const f=fixture(); f.port.shopStock=()=>0;
    await expect(provision(plan,f.port)).rejects.toThrow('stock');
    expect(f.purchases()).toBe(0);
    expect(f.pack.Coins??0).toBeLessThan(1000);
});

test('noted food and herbs of another id do not satisfy a usable manifest', () => {
    const counts=stockCounts([
        {name:'Shrimps',id:316,count:50,noted:true},
        {name:'Shrimps',id:315,count:3,noted:false},
        {name:'Herb',id:199,count:2,noted:false},
        {name:'Herb',id:201,count:10,noted:false}
    ]);
    expect(counts.shrimps).toBe(3);
    expect(counts['#199']).toBe(2);
});

test('an unavailable bank snapshot cannot be treated as no weapon or no coins', async () => {
    const f=fixture(); f.port.bank=async()=>false;
    await expect(provision(plan,f.port)).rejects.toThrow('bank');
    expect(f.purchases()).toBe(0);
});

function steelPlatebodies(bars: number) {
    const f = fixture();
    Object.assign(f.bank, { Hammer: 1, 'Steel bar': 25 });
    const snapshot = { levels: { smithing: 60 }, stock: f.port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1 };
    const order = methodFor(snapshot, 'smithing', emptyMemory(), () => 0)!;
    expect(resolveActivity(snapshot, order, emptyMemory(), () => 0)).toMatchObject({ kind: 'activity', plan: { script: 'SmithingBot' } });
    f.bank['Steel bar'] = bars;
    return { ...f, order };
}

test.each([[5, 5], [24, 20], [25, 25]])('steel platebodies use complete batches with %i bars left at provisioning', async (bars, count) => {
    const { order, port, pack, bank } = steelPlatebodies(bars);
    await provision(order, port);
    expect(order.needs).toContainEqual({ item: 'Steel bar', count, minimum: 5 });
    expect(pack.Hammer).toBe(1);
    expect(bank['Steel bar']).toBe(bars);
});

test('steel platebodies still require enough bars for one platebody', async () => {
    const { order, port } = steelPlatebodies(4);
    await expect(provision(order, port)).rejects.toThrow('Need 5 Steel bar in bank');
});

test.skipIf(!existsSync('out/collision.lcnav.gz')).each([
    { activity: 'maple', outcome: 'blocked', x: 2725, z: 3488, tool: null },
    { activity: 'maple', outcome: 'reachable', x: 2725, z: 3488, tool: null },
    { activity: 'maple', outcome: 'count prompt', x: 2725, z: 3488, tool: null },
    { activity: 'yew', outcome: 'blocked', x: 2725, z: 3488, tool: 1359 },
    { activity: 'firemaking', outcome: 'blocked', x: 2725, z: 3488, tool: 1359 },
    { activity: 'rune restock', outcome: 'blocked', x: 2725, z: 3487, tool: 1359, marketId: 561 },
    { activity: 'maple', outcome: 'outside market', x: 2725, z: 3485, tool: null },
    { activity: 'hard leather', outcome: 'blocked', x: 2725, z: 3488, tool: 1275 },
    { activity: 'hard leather', outcome: 'blocked', x: 2726, z: 3488, tool: null },
    { activity: 'hard leather', outcome: 'blocked', x: 2726, z: 3487, tool: null, marketId: 1743 },
    { activity: 'hard leather', outcome: 'blocked', x: 2726, z: 3486, tool: 1275, marketId: 1743 }
])('$activity supplies only reroute to Catherby for blocked Seers counters ($outcome at $x,$z)', async ({ activity, outcome, x, z, tool, marketId }) => {
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const start = new Tile(x, z);
    const center = SCENE_SIZE / 2;
    const blockedFrom = outcome === 'reachable' ? 3494 : start.z + 2;
    const seers = [2721, 2722, 2724, 2727, 2728, 2729].map(x => new Tile(x, 3494));
    const catherby = new Tile(2809, 3442);
    const bot = new AccountLeveler();
    if (activity === 'hard leather') {
        bot['displayPlan'] = {
            id: 'seers-market-1743', label: 'Buy Hard leather from Seers Market', objective: 'crafting',
            script: 'SeersMarket', settings: { reserve: 200 }, needs: [], output: { item: 'Hard leather', id: 1743, count: 1000 }
        };
    } else if (activity === 'firemaking' || activity === 'rune restock') {
        bot['displayPlan'] = {
            id: 'burn-yew-logs-varrock-west', label: 'burn yew logs at Varrock West', objective: 'firemaking',
            script: 'Firemaker', settings: { location: 'Varrock West', logType: 'Yew logs' },
            needs: [{ item: 'Tinderbox', count: 1, carry: 1 }, { item: 'Yew logs', count: 28 }]
        };
    } else {
        const location = activity === 'yew' ? 'Seers Yews (cemetery)' : 'Seers Maples';
        const id = activity === 'yew' ? 'gather-yew-logs-seers-yews-cemetery' : 'gather-maple-logs-seers-maples';
        bot['displayPlan'] = { id, label: `gather ${activity} logs at ${location}`,
            objective: 'fletching', script: 'Woodcutter', settings: { location }, needs: [] };
    }
    bot['startBankClue'] = async () => true;
    const logs: string[] = [];
    bot['setDetail'] = message => logs.push(message);
    let here = start;
    let open = false;
    const tick = BotHost.tickCount;
    const previous = WalkExecutor.lastOutcome;
    const missing = WalkExecutor.lastMissingGateItems;
    const patches: { mockRestore(): void }[] = [
        spyOn(reader, 'inventory').mockReturnValue(activity === 'yew' ? Array.from({ length: 28 }, (_, slot) => ({
            id: slot === 1 ? 946 : 1515, name: slot === 1 ? 'Knife' : 'Yew logs', slot, count: 1, comId: 3214, ops: []
        })) : []),
        spyOn(reader, 'equipment').mockReturnValue(tool !== null ? [
            { id: tool, name: itemName(tool), count: 1, slot: 3, comId: 1688, ops: ['Remove'] }
        ] : []),
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(reader, 'locs').mockImplementation(() => [...seers, catherby].filter(t => t.distanceTo(here) < center).map(tile => ({
            id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile, distance: tile.distanceTo(here)
        }))),
        spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - here.x + center, lz: z - here.z + center })),
        spyOn(reader, 'collisionFlags').mockImplementation((x, z) => {
            if (x < 0 || z < 0 || x >= SCENE_SIZE || z >= SCENE_SIZE) return null;
            return here.z + z - center >= blockedFrom ? CollisionFlag.WALK_SCENERY : 0;
        }),
        spyOn(reader, 'countDialogOpen').mockImplementation(() => outcome === 'count prompt' && BotHost.tickCount > tick),
        spyOn(Navigator, 'findPath').mockImplementation(async (from, to, opts) => finder.findPath(from, to, {
            ...opts, avoidDoors: new Set(opts?.avoidDoors?.map(t => `${t.x}|${t.z}`))
        })),
        spyOn(Input, 'walk').mockImplementation((x, z) => {
            if (outcome === 'reachable' && z > center) return false;
            here = here.translate(x - center, z - center);
            return true;
        }),
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
            open = this.tile().equals(catherby) && this.distance() <= 2;
            return open;
        }),
        spyOn(Execution, 'delayTicks').mockImplementation(async n => { BotHost.tickCount += n; }),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => { await Promise.resolve(); return check(); }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(Bank, 'setNoteMode').mockResolvedValue()
    ];
    try {
        if (outcome !== 'blocked') {
            await expect(bot['selectAndStart']()).rejects.toThrow('Nearest bank could not be opened');
            expect(here).toEqual(start);
            return;
        }
        if (marketId !== undefined) {
            const plan = bot['displayPlan']!;
            const trade = spyOn(market, 'buyMarketItem').mockResolvedValue('retry');
            patches.push(trade, spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open));
            open = true;
            bot['supplies'].closeBank = async () => { open = false; return true; };
            bot['startPlannedActivity'] = async () => {};
            await bot['enactDecision']({ kind: 'activity', plan, queue: [plan] }, {
                levels: {}, stock: { coins: 1000000, tinderbox: 1, 'yew logs': 28 }, bankReady: true,
                quests: {}, target: 70, wilderness: false, now: 1, marketItem: need => need.item === 'Nature rune' ? 561 : undefined
            });
            expect(trade).toHaveBeenCalledWith(expect.objectContaining({ id: marketId, quantity: 1000 }));
        } else {
            await bot['selectAndStart']();
        }
        expect(logs).toContain('giving up after 5 repaths');
        expect(here.distanceTo(catherby)).toBeLessThanOrEqual(2);
        expect(Bank.ready()).toBe(true);
    } finally {
        bot.onStop();
        BotHost.tickCount = tick;
        WalkExecutor.lastOutcome = previous;
        WalkExecutor.lastMissingGateItems = missing;
        for (const patch of patches) patch.mockRestore();
    }
});

test.skipIf(!existsSync('out/collision.lcnav.gz'))('red dragon prep banks at Draynor when the Al Kharid gate route stalls in Lumbridge', async () => {
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const state = emptyWorldStateData();
    state.quests['Prince Ali Rescue'] = 'complete';
    state.items = { 'Dragon longsword': 1, 'Rune platebody': 1, 'Rune platelegs': 1 };
    const bot = new AccountLeveler();
    bot['displayPlan'] = { ...plan, id: 'prayer-red-dragons', objective: 'prayer', script: 'JiveDragons', wilderness: true, bankTeleport: 'Varrock' };
    bot['startBankClue'] = async () => true;
    let here = new Tile(3234, 3219);
    const draynor = new Tile(3093, 3243);
    const booth = new Tile(3091, 3243);
    let open = false;
    const previous = WalkExecutor.lastOutcome;
    const missing = WalkExecutor.lastMissingGateItems;
    WalkExecutor.lastMissingGateItems = [];
    const patches = [
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(reader, 'locs').mockImplementation(() => here.equals(draynor) ? [{
            id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile: booth, distance: booth.distanceTo(here)
        }] : []),
        spyOn(Navigator, 'findPath').mockImplementation(async (from, to, opts) => finder.findPath(from, to, {
            state, useTeleportCatalog: false, maxExpansions: opts?.maxExpansions
        })),
        spyOn(Traversal, 'walkTo').mockImplementation(async dest => {
            const path = finder.findPath(here, dest, { state, useTeleportCatalog: false });
            if (!path.ok || path.hops.some(hop => hop.locId === 2882)) {
                WalkExecutor.lastOutcome = 'failed';
                return false;
            }
            here = Tile.from(dest);
            WalkExecutor.lastOutcome = 'arrived';
            return true;
        }),
        spyOn(DirectNavigator, 'walkTo').mockResolvedValue(false),
        spyOn(WalkExecutor, 'tryNearbyDoor').mockResolvedValue(false),
        spyOn(WalkExecutor, 'probeDest').mockResolvedValue({ ok: true, terminal: new Tile(3269, 3167), cost: 102 }),
        spyOn(Execution, 'delayTicks').mockResolvedValue(),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check()),
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
            open = this.tile().equals(booth);
            return open;
        }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(Bank, 'setNoteMode').mockResolvedValue()
    ];
    try {
        await bot['selectAndStart']();
        expect(WalkExecutor.probeDest).toHaveBeenCalledWith(new Tile(3269, 3167), expect.any(Number));
        expect(here).toEqual(draynor);
        expect(Bank.ready()).toBe(true);
    } finally {
        bot.onStop();
        WalkExecutor.lastOutcome = previous;
        WalkExecutor.lastMissingGateItems = missing;
        for (const patch of patches) patch.mockRestore();
    }
});

test.each(['interrupted', 'count prompt', 'outside Lumbridge', 'both unreachable'])('Lumbridge bank recovery stops after failed travel (%s)', async outcome => {
    const here = outcome === 'outside Lumbridge' ? new Tile(3280, 3200) : new Tile(3234, 3219);
    const alKharid = new Tile(3269, 3167);
    const walks: Tile[] = [];
    const previous = WalkExecutor.lastOutcome;
    const patches = [
        spyOn(reader, 'worldTile').mockReturnValue(here),
        spyOn(reader, 'locs').mockReturnValue([]),
        spyOn(reader, 'countDialogOpen').mockImplementation(() => outcome === 'count prompt' && walks.length > 0),
        spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) => alKharid.equals(to)
            ? { ok: true, cost: 102, expanded: 1, waypoints: [], hops: [] }
            : { ok: false, reason: 'unreachable', expanded: 1 }),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            walks.push(Tile.from(dest));
            WalkExecutor.lastOutcome = outcome === 'interrupted' ? 'interrupted' : 'unreachable';
            return false;
        })
    ];
    try {
        expect(await gameSupplyPort(() => {}).bank()).toBe(false);
        expect(walks).toEqual(outcome === 'both unreachable' ? [alKharid, new Tile(3093, 3243)] : [alKharid]);
    } finally {
        WalkExecutor.lastOutcome = previous;
        for (const patch of patches) patch.mockRestore();
    }
});

const draynorArrival = { start: new Tile(3106, 3241), arrival: new Tile(3097, 3241), stale: new Tile(3107, 3229) };

test.each([
    { site: 'Varrock West', start: new Tile(3195, 3440), arrival: new Tile(3185, 3440), stale: new Tile(3226, 3460), replacement: new Tile(3186, 3438), retry: true },
    { site: 'Draynor', ...draynorArrival, replacement: new Tile(3091, 3245), retry: true },
    { site: 'outside Draynor bank', ...draynorArrival, replacement: new Tile(3103, 3241), retry: false }
])('preparation retries only local booths after the first disappears ($site)', async ({ start, arrival, stale, replacement, retry }) => {
    const bot = new AccountLeveler();
    const clicks: Tile[] = [];
    let here = start;
    let tile = stale;
    let open = false;
    const patches = [
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(Traversal, 'walkResilient').mockImplementation(async stand => {
            expect(arrival.distanceTo(stand)).toBeLessThanOrEqual(4);
            here = arrival;
            return true;
        }),
        spyOn(Traversal, 'walkTo').mockResolvedValue(false),
        spyOn(reader, 'locs').mockImplementation(() => here === start ? [] : [{
            id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile, distance: tile.distanceTo(here)
        }]),
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
            clicks.push(this.tile());
            open = this.tile().equals(replacement);
            tile = replacement;
            return open;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check()),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(Bank, 'setNoteMode').mockResolvedValue()
    ];
    bot['startBankClue'] = async () => true;
    try {
        if (retry) await bot['selectAndStart']();
        else await expect(bot['selectAndStart']()).rejects.toThrow('Nearest bank could not be opened');
        expect(Bank.ready()).toBe(retry);
        expect(clicks).toEqual(retry ? [stale, replacement] : [stale]);
        expect(Traversal.walkTo).not.toHaveBeenCalled();
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each(['inventory', 'equipment'])('Ardougne steel prep recovers when Varrock West closes during the %s deposit', async stage => {
    const { port, bank, pack, worn } = fixture();
    Object.assign(bank, { 'Iron ore': 9, Coal: 18 });
    const order = producer({
        levels: { attack: 20, strength: 20, defence: 20, hitpoints: 25, smithing: 60 },
        stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'smithing', { item: 'Steel bar', count: 25 }, emptyMemory(), () => 0)!;
    expect(order.label).toBe('smelt steel at Ardougne');
    if (stage === 'inventory') {
        delete worn['Bronze sword'];
        pack['Bronze sword'] = 1;
    }
    const game = gameSupplyPort(port.log);
    port.bank = game.bank;
    port.deposit = game.deposit;
    let open = false;
    port.closeBank = async () => { open = false; return true; };
    const sword = { id: 1277, name: 'Bronze sword', count: 1, slot: 0, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] };
    const items = () => pack[sword.name] ? [sword] : [];
    let attempts = 0;
    const walk = spyOn(Traversal, 'walkTo').mockResolvedValue(false);
    const patches = [
        walk,
        spyOn(reader, 'worldTile').mockReturnValue({ x: 3185, z: 3436, level: 0 }),
        spyOn(reader, 'locs').mockReturnValue([{
            id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile: { x: 3186, z: 3438, level: 0 }, distance: 2
        }]),
        spyOn(Loc.prototype, 'interact').mockReturnValueOnce(false).mockImplementation(() => { open = true; return true; }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideItems').mockImplementation(() => open ? items() : []),
        spyOn(reader, 'inventory').mockImplementation(items),
        spyOn(Bank, 'setNoteMode').mockResolvedValue(),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            expect([id, slot, com, op]).toEqual([1277, 0, 5064, 4]);
            if (++attempts === 1) open = false;
            else { bank[sword.name] = 1; delete pack[sword.name]; }
            return true;
        })
    ];
    try {
        await provision(order, port);
        expect(walk.mock.calls[0][1]?.timeoutMs).toBe(15000);
        expect(attempts).toBe(2);
        expect(bank[sword.name]).toBe(1);
        expect(pack).toEqual({ Shrimps: 12, Coins: 200 });
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test.each(['ready', 'event', 'dialog', 'missing'])('Rimmington loadout handles a bank closure after the travel coins (%s)', async outcome => {
    const { port, bank, pack, worn } = fixture();
    delete worn['Bronze sword'];
    const sword = { name: 'Mithril scimitar', id: 1329, slot: 0, comId: 5382, count: 1, ops: ['Withdraw-1'] };
    bank[sword.name] = 1;
    const order: ActivityPlan = {
        ...plan, id: 'rimmington-hobgoblins', label: 'Hobgoblin at rimmington hobgoblins', objective: 'herblore',
        needs: [{ item: 'Shrimps', count: 24, carry: 12 }, { item: 'Coins', count: 200, carry: 200 },
            { item: sword.name, count: 1, carry: 1, equip: true }]
    };
    let open = false;
    let opens = 0;
    port.bank = async () => {
        if (++opens === 2 && outcome === 'missing') delete bank[sword.name];
        open = true;
        return true;
    };
    const withdraw = port.withdraw;
    const game = gameSupplyPort(port.log);
    port.withdraw = async (name, count) => {
        if (name === sword.name) return game.withdraw.call(port, name, count);
        const taken = await withdraw(name, count);
        if (name === 'Coins') open = false;
        return taken;
    };
    const patches = [
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankItems').mockImplementation(() => open && bank[sword.name] ? [sword] : []),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideItems').mockImplementation(() => pack[sword.name] ? [{ ...sword, comId: 5064 }] : []),
        spyOn(reader, 'countDialogOpen').mockImplementation(() => !open && outcome === 'dialog'),
        spyOn(EventSignal, 'pending').mockImplementation(() => !open && outcome === 'event'),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check()),
        spyOn(Input, 'invButton').mockImplementation(id => {
            if (!open || id !== sword.id) return false;
            bank[sword.name]--;
            pack[sword.name] = 1;
            return true;
        })
    ];
    try {
        if (outcome === 'ready') {
            await provision(order, port);
            expect(worn).toEqual({ 'Mithril scimitar': 1 });
            expect(bank[sword.name]).toBe(0);
        } else {
            await expect(provision(order, port)).rejects.toThrow('Could not withdraw 1 usable Mithril scimitar');
            expect(Input.invButton).not.toHaveBeenCalled();
        }
        expect(opens).toBe(outcome === 'event' || outcome === 'dialog' ? 1 : 2);
        expect(pack).toEqual({ Shrimps: 12, Coins: 200 });
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test.each([
    { item: 'Amulet mould', count: 1, outcome: 'miss', clicks: 2 },
    { item: 'Coins', count: 200, outcome: 'miss', clicks: 2 },
    { item: 'Coins', count: 200, outcome: 'late', clicks: 1 },
    { item: 'Coins', count: 200, outcome: 'stale', clicks: 1 },
    { item: 'Coins', count: 200, outcome: 'event', clicks: 1 },
    { item: 'Coins', count: 200, outcome: 'dialog', clicks: 1 },
    { item: 'Amulet mould', count: 1, outcome: 'unloaded', clicks: 1 },
    { item: 'Amulet mould', count: 1, outcome: 'blocked', clicks: 2 }
])('loadout reconciles $count $item after a failed withdrawal ($outcome)', async ({ item, count, outcome, clicks }) => {
    const port = gameSupplyPort(() => {});
    const coin = item === 'Coins';
    const row = { name: item, id: coin ? 995 : 1595, slot: 0, comId: 5382, count: count * 2, ops: ['Withdraw-1', 'Withdraw-X'] };
    const pack: InvItemSnapshot[] = [];
    const deliver = () => {
        row.count -= count;
        pack.push({ ...row, count, comId: 5064 });
    };
    const order: ActivityPlan = {
        id: coin ? 'smith-steel-platebodies' : 'craft-emerald-amulet',
        label: coin ? 'smith steel platebodies at Varrock West' : 'craft emerald amulet',
        objective: coin ? 'smithing' : 'crafting', script: coin ? 'SmithingBot' : 'JiveCrafting',
        settings: {}, needs: [{ item, count, carry: count }]
    };
    let opens = 0;
    let attempts = 0;
    let dialog = false;
    port.deposit = async () => {};
    port.closeBank = async () => true;
    port.bank = async () => {
        if (++opens === 2) {
            if (outcome === 'late') deliver();
            if (outcome === 'stale') row.count -= count;
        }
        return true;
    };
    const patches = [
        spyOn(Bank, 'close').mockResolvedValue(true), spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'modals').mockReturnValue({ main: 5292, side: 5063, chat: -1 }),
        spyOn(reader, 'bankItems').mockReturnValue([row]), spyOn(reader, 'bankSideItems').mockReturnValue(pack),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => outcome !== 'unloaded' || opens > 1),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check()),
        spyOn(reader, 'countDialogOpen').mockImplementation(() => dialog),
        spyOn(EventSignal, 'pending').mockImplementation(() => attempts > 0 && outcome === 'event'),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            expect([id, slot, com, op]).toEqual([row.id, 0, 5382, coin ? 2 : 1]);
            attempts++;
            if (coin) dialog = outcome !== 'miss' || attempts > 1;
            else if (opens === 2 && outcome !== 'blocked') deliver();
            return true;
        }),
        spyOn(actions, 'answerCountDialog').mockImplementation(amount => {
            expect(amount).toBe(count);
            dialog = outcome === 'dialog';
            if (opens === 2) deliver();
            return !dialog;
        })
    ];
    try {
        if (outcome === 'miss' || outcome === 'late' || outcome === 'unloaded') {
            await provision(order, port);
            expect(port.held(item)).toBe(count);
            expect(row.count).toBe(count);
        } else {
            await expect(provision(order, port)).rejects.toThrow(`Could not withdraw ${count} usable ${item}`);
        }
        expect(attempts).toBe(clicks);
        expect(opens).toBe(outcome === 'event' || outcome === 'dialog' ? 1 : 2);
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test.each(['late', 'missing'])('North Brimhaven waits for a pending bank close after an unconfirmed Shark withdrawal (%s)', async outcome => {
    const bot = new AccountLeveler();
    const { port, bank, pack, worn } = fixture(100_000);
    delete worn['Bronze sword'];
    worn['Rune pickaxe'] = 1;
    bank.Shark = 346;
    const snapshot = { levels: { mining: 61, crafting: 56 }, stock: { ...port.stock(), 'rune pickaxe': 1 },
        bankReady: true, quests: {}, target: 70, wilderness: false, now: 1 };
    const order = producer(snapshot, 'crafting', { item: 'Gold ore', count: 27 }, emptyMemory(), () => 0)!;
    expect(order.id).toBe('mine-gold-north-brimhaven-mine');
    bot['session'].memory.cooldowns['rune-reserves'] = 60_000;
    bot['retry'] = order;
    bot['snapshot'] = () => snapshot;
    bot['shoppingChecked'] = true;
    Object.assign(bot['supplies'], port, { withdraw: bot['supplies'].withdraw });
    const session = Symbol();
    let open = false;
    let generation = 0;
    let elapsed = 0;
    const visit = spyOn(bot['supplies'], 'bank').mockImplementation(async () => open = true);
    const stop = spyOn(ScriptRunner, 'fail').mockImplementation(() => {});
    const patches = [
        visit, stop, spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(reader, 'worldTile').mockReturnValue({ x: 2721, z: 3493, level: 0 }),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'Miner', description: '', create: () => bot }),
        spyOn(bot['activity'], 'start').mockResolvedValue(),
        spyOn(reader, 'bankItems').mockReturnValue([]), spyOn(reader, 'bankSideItems').mockReturnValue([]),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation })),
        spyOn(actions, 'closeModal').mockImplementation(() => { open = false; return true; }),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async (check, ms = 6000) => {
            if (!open && !check()) elapsed += ms;
            return check();
        }),
        spyOn(Bank, 'count').mockImplementation(name => bank[name] ?? 0),
        spyOn(Bank, 'withdrawX').mockImplementation(async (name, count) => generation > 0 && port.withdraw(String(name), count))
    ];
    try {
        await bot.loop();
        expect(Bank.withdrawX).toHaveBeenCalledWith('Shark', 4);
        expect(elapsed).toBe(10000);
        expect(bot['detail']).toBe('Waiting for bank close acknowledgement');
        expect(bot['lastFailure']).toBeUndefined();
        visit.mockClear();
        bot['waitingUntil'] = 0;
        await bot.loop();
        expect(visit).not.toHaveBeenCalled();
        expect(Bank.withdrawX).toHaveBeenCalledTimes(1);
        expect(bot['retry']?.id).toBe(order.id);
        expect(stop).not.toHaveBeenCalled();
        if (outcome === 'late') generation++;
        bot['waitingUntil'] = 0;
        await bot.loop();
        expect(actions.closeModal).toHaveBeenCalledTimes(1);
        expect(bot['lastFailure']).toBeUndefined();
        if (outcome === 'late') {
            expect(pack).toEqual({ Shark: 4, Coins: 200 });
            expect(bank.Shark).toBe(342);
            expect(bot['session'].plan?.id).toBe(order.id);
            expect(bot['phase']).toBe('train');
            expect(stop).not.toHaveBeenCalled();
        } else {
            expect(stop).toHaveBeenCalledWith('Bank close was not acknowledged while withdrawing 4 Shark');
            expect(visit).not.toHaveBeenCalled();
            expect(pack).toEqual({});
        }
    } finally {
        bot.onStop();
        generation++;
        if (Bank.closePending()) await Bank.close();
        patches.forEach(patch => patch.mockRestore());
    }
});

test.each(['late', 'missing'])('Edgeville Shark withdrawal waits for the bank close acknowledgement before retrying (%s)', async outcome => {
    const port = gameSupplyPort(() => {});
    const shark = { id: 385, name: 'Shark', count: 16_293, slot: 0, comId: 5382, ops: ['Withdraw-1', 'Withdraw-5', 'Withdraw-10', 'Withdraw-All', 'Withdraw-X'] };
    const order = methodFor({
        levels: { agility: 40 }, stock: { shark: 16_293 }, bankReady: true, quests: {}, target: 70, wilderness: true, now: 1
    }, 'agility', emptyMemory(), () => 0)!;
    expect(order.id).toBe('edgeville-monkey-bars');
    const session = Symbol();
    const pack: InvItemSnapshot[] = [];
    let open = false;
    let opens = 0;
    let elapsed = 0;
    let dialog = false;
    const acknowledged = () => outcome === 'late' && elapsed >= 4200;
    port.bank = async () => {
        if (opens) expect(acknowledged()).toBe(true);
        opens++;
        open = true;
        return true;
    };
    port.deposit = async () => {};
    port.closeBank = async () => true;
    const patches = [
        spyOn(reader, 'worldTile').mockReturnValue({ x: 3094, z: 3489, level: 0 }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankItems').mockImplementation(() => open ? [shark] : []),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideItems').mockReturnValue(pack),
        spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation: Number(acknowledged()) })),
        spyOn(actions, 'closeModal').mockImplementation(() => { open = false; return true; }),
        spyOn(reader, 'countDialogOpen').mockImplementation(() => dialog),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async (check, ms = 6000) => {
            if (!open && !check()) elapsed += ms;
            return check();
        }),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            expect([id, slot, com, op]).toEqual([385, 0, 5382, 5]);
            dialog = opens === 2;
            return true;
        }),
        spyOn(actions, 'answerCountDialog').mockImplementation(count => {
            dialog = false;
            shark.count -= count;
            for (let slot = 0; slot < count; slot++) pack.push({ ...shark, slot, count: 1, comId: 5064 });
            return true;
        })
    ];
    try {
        if (outcome === 'late') {
            await provision(order, port);
            expect(port.held('Shark')).toBe(12);
            expect(shark.count).toBe(16_281);
        } else {
            await expect(provision(order, port)).rejects.toThrow('Could not withdraw 12 usable Shark');
            expect(opens).toBe(1);
            expect(pack).toBeEmpty();
        }
        expect(actions.closeModal).toHaveBeenCalledTimes(1);
        expect(Input.invButton).toHaveBeenCalledTimes(outcome === 'late' ? 2 : 1);
    } finally {
        patches.forEach(patch => patch.mockRestore());
        await Bank.close();
    }
});

test('Edgeville monkey bars skip the fare at the south bank booth but require it when travelling', async () => {
    const { port, bank, pack, worn } = fixture(5_235_596);
    delete worn['Bronze sword'];
    bank.Shark = 16_293;
    const order = methodFor({
        levels: { agility: 40 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: true, now: 1
    }, 'agility', emptyMemory(), () => 0)!;
    expect(order.id).toBe('edgeville-monkey-bars');
    const game = gameSupplyPort(port.log);
    port.atDestination = game.atDestination;
    const withdraw = port.withdraw;
    port.withdraw = (name, count) => name === 'Coins' ? game.withdraw.call(port, name, count) : withdraw(name, count);
    const tile = spyOn(reader, 'worldTile').mockReturnValue({ x: 3094, z: 3489, level: 0 });
    const coins = spyOn(Bank, 'withdrawX').mockResolvedValue(false);
    const patches = [
        tile, coins, spyOn(Bank, 'isOpen').mockReturnValue(true), spyOn(Bank, 'count').mockReturnValue(bank.Coins),
        spyOn(Bank, 'close').mockResolvedValue(true), spyOn(Bank, 'backpackReady').mockResolvedValue(true),
        spyOn(reader, 'countDialogOpen').mockReturnValue(false), spyOn(EventSignal, 'pending').mockReturnValue(false)
    ];
    try {
        await provision(order, port);
        expect(pack).toEqual({ Shark: 12 });
        expect(bank.Shark).toBe(16_281);
        expect(coins).not.toHaveBeenCalled();

        for (const away of [{ x: 3185, z: 3440, level: 0 }, { x: 3094, z: 3489, level: 1 }, null]) {
            tile.mockReturnValue(away);
            await expect(provision(order, port)).rejects.toThrow('Could not withdraw 200 usable Coins');
        }
        expect(coins).toHaveBeenCalledTimes(6);
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test('Mining Guild coal skips the fare at Falador East but still requires it when travelling', async () => {
    const { port, bank, pack, worn } = fixture();
    delete worn['Bronze sword'];
    Object.assign(bank, { 'Rune pickaxe': 1, Shark: 4 });
    const order = producer({
        levels: { mining: 60 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'economy', { item: 'Coal', count: 1000 }, emptyMemory(), () => 0)!;
    expect(order).toMatchObject({ id: 'mine-coal', settings: { location: 'Mining Guild', withdrawCoins: 0 } });
    port.atDestination = gameSupplyPort(port.log).atDestination;
    const withdraw = port.withdraw;
    const attempts = spyOn(port, 'withdraw').mockImplementation(async (name, count) => name !== 'Coins' && withdraw(name, count));
    const tile = spyOn(reader, 'worldTile').mockReturnValue({ x: 3011, z: 3355, level: 0 });
    try {
        await provision(order, port);
        expect(attempts).not.toHaveBeenCalledWith('Coins', 200);
        expect(pack).toEqual({ 'Rune pickaxe': 1, Shark: 4 });

        tile.mockReturnValue({ x: 3185, z: 3440, level: 0 });
        await expect(provision(order, port)).rejects.toThrow('Could not withdraw 200 usable Coins');
        expect(attempts).toHaveBeenCalledWith('Coins', 200);
    } finally {
        tile.mockRestore();
        attempts.mockRestore();
    }
});

test('air runes skip the fare at Falador East but still require it when travelling', async () => {
    const { port, bank, pack, worn } = fixture(4_016_280);
    delete worn['Bronze sword'];
    Object.assign(bank, { 'Air talisman': 1, 'Rune essence': 27, Shark: 12 });
    const order = methodFor({
        levels: { runecraft: 9 }, stock: port.stock(), bankReady: true, quests: { 'Rune Mysteries Quest': true },
        target: 40, wilderness: false, now: 1
    }, 'runecraft', emptyMemory(), () => 0)!;
    expect(order.id).toBe('craft-air-runes');
    port.atDestination = gameSupplyPort(port.log).atDestination;
    const withdraw = port.withdraw;
    const attempts: string[] = [];
    port.withdraw = async (name, count) => {
        attempts.push(name);
        return name !== 'Coins' && withdraw(name, count);
    };
    const tile = spyOn(reader, 'worldTile').mockReturnValue({ x: 3011, z: 3355, level: 0 });
    try {
        await provision(order, port);
        expect(attempts).not.toContain('Coins');
        expect(pack).toEqual({ 'Air talisman': 1, Shark: 12 });

        tile.mockReturnValue({ x: 3185, z: 3440, level: 0 });
        await expect(provision(order, port)).rejects.toThrow('Could not withdraw 200 usable Coins');
    } finally { tile.mockRestore(); }
});

test('pick and spin flax skips the fare at Seers bank but requires it when travelling', async () => {
    const f = fixture();
    delete f.worn['Bronze sword'];
    const order = methodFor({
        levels: { crafting: 10 }, stock: f.port.stock(), bankReady: true, quests: {}, target: 40, wilderness: false, now: 1
    }, 'crafting', emptyMemory(), () => 0)!;
    expect(order.id).toBe('pick-and-spin-flax');
    f.port.atDestination = gameSupplyPort(f.port.log).atDestination;
    const withdraw = spyOn(f.port, 'withdraw').mockResolvedValue(false);
    const tile = spyOn(reader, 'worldTile').mockReturnValue({ x: 2724, z: 3493, level: 0 });
    try {
        await provision(order, f.port);
        expect(withdraw).not.toHaveBeenCalled();
        expect(f.pack).toEqual({});

        for (const away of [{ x: 3185, z: 3440, level: 0 }, { x: 2724, z: 3493, level: 1 }, null]) {
            tile.mockReturnValue(away);
            await expect(provision(order, f.port)).rejects.toThrow('Could not withdraw 200 usable Coins');
        }
        expect(withdraw).toHaveBeenCalledWith('Coins', 200);
    } finally {
        tile.mockRestore();
        withdraw.mockRestore();
    }
});

function seersYews() {
    const f = fixture();
    Object.assign(f.bank, { 'Rune axe': 1, Knife: 1, Logs: 1 });
    const order = producer({
        levels: { attack: 20, strength: 20, defence: 20, hitpoints: 25, woodcutting: 60, fletching: 1 },
        stock: f.port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'firemaking', { item: 'Yew logs', count: 1000 }, emptyMemory(), () => 0.75)!;
    return { ...f, order };
}

test.each(['rejected', 'acknowledged', 'out of stock'])('Seers yews leave the carrier to Woodcutter when no usable log lands (%s)', async outcome => {
    const { order, port, pack, bank } = seersYews();
    expect(order.label).toBe('gather yew logs at Seers Yews (cemetery)');
    expect(order.needs).toContainEqual({ item: 'Logs', count: 1, carry: 1 });
    const withdraw = port.withdraw;
    if (outcome === 'out of stock') delete bank.Logs;
    else port.withdraw = (name, count) => name === 'Logs' ? Promise.resolve(outcome === 'acknowledged') : withdraw(name, count);
    await provision(order, port);
    expect(pack).toEqual({ 'Rune axe': 1, Knife: 1, Shrimps: 12, Coins: 200 });
    expect(order.needs.some(need => need.item === 'Logs')).toBe(false);
    expect(order.settings.tickManip).toBe(THREE_TICK_WOODCUT);
    expect(order.output).toEqual({ item: 'Yew logs', count: 1000 });
});

test('Seers yews still pack the carrier when available', async () => {
    const { order, port, pack } = seersYews();
    await provision(order, port);
    expect(pack.Logs).toBe(1);
});

test.each(['Rune axe', 'Knife'])('Seers yews still require the %s', async tool => {
    const { order, port } = seersYews();
    const withdraw = port.withdraw;
    port.withdraw = (name, count) => name === tool ? Promise.resolve(false) : withdraw(name, count);
    await expect(provision(order, port)).rejects.toThrow(`Could not withdraw 1 usable ${tool}`);
});

test('cut emerald banks a purchased chisel when the distant Al Kharid booth leaves the scene on the way back', async () => {
    const f = fixture();
    f.bank['Uncut emerald'] = 1;
    f.setPrice(1);
    const cut = methodFor({
        levels: { crafting: 27 }, stock: f.port.stock(), bankReady: true, quests: {}, target: 40, wilderness: false, now: 1
    }, 'crafting', emptyMemory(), () => 0)!;
    expect(cut.label).toBe('cut emerald');
    const stand = { x: 3269, z: 3167, level: 0 };
    const midway = { x: 3268, z: 3205, level: 0 };
    let here = stand;
    let open = true;
    f.port.walk = async tile => { here = tile; open = false; return true; };
    f.port.bank = gameSupplyPort(f.port.log).bank;
    const patches = [
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(reader, 'locs').mockImplementation(() => here === midway ? [] : [{
            id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'],
            tile: { x: 3268, z: 3167, level: 0 }, distance: Math.max(1, here.z - stand.z)
        }]),
        spyOn(Loc.prototype, 'interact').mockImplementation(() => { open = here === stand; return open; }),
        spyOn(Bank, 'isOpen').mockImplementation(() => open),
        spyOn(Bank, 'snapshotReady').mockImplementation(() => open),
        spyOn(Bank, 'setNoteMode').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(Traversal, 'walkTo').mockImplementation(async tile => {
            if (here !== midway) {
                here = midway;
                return false;
            }
            expect(tile).toMatchObject(stand);
            here = stand;
            return true;
        })
    ];
    try {
        await provision(cut, f.port);
        expect(f.pack.Chisel).toBe(1);
        expect(f.bank['Uncut emerald']).toBe(1);
    } finally {
        for (const patch of patches) patch.mockRestore();
    }
});

const bowPlan: ActivityPlan = { id: 'range', label: 'ranged combat', objective: 'ranged', script: 'AutoFighter', settings: {},
    needs: [{ item: 'Shortbow', id: 841, count: 1, carry: 1, equip: true }] };

function bowFixture(strung: number) {
    const f = fixture();
    f.bank['#50'] = 20;
    f.bank['#841'] = strung;
    const key = (name: string, items: Record<string, number>) => name === 'Shortbow' ? (items['#50'] ? '#50' : '#841') : name;
    f.port.stock = () => ({ ...Object.fromEntries(Object.entries(f.bank).map(([k, v]) => [k.toLowerCase(), v])), shortbow: f.bank['#50'] + f.bank['#841'] });
    f.port.held = name => f.pack[key(name, f.pack)] ?? 0;
    f.port.worn = name => f.worn[key(name, f.worn)] ?? 0;
    const withdraw = f.port.withdraw;
    f.port.withdraw = (name, count) => withdraw(key(name, f.bank), count);
    const buy = f.port.buy;
    f.port.buy = (name, count) => buy(name === 'Shortbow' ? '#841' : name, count);
    f.port.equip = async name => {
        const id = key(name, f.pack);
        if (id !== '#841' || !f.pack[id]) return false;
        f.worn[id] = f.pack[id];
        delete f.pack[id];
        return true;
    };
    return f;
}

test.each([0, 1])('equips a strung bow when the bank also holds unstrung bows (strung=%i)', async strung => {
    const f = bowFixture(strung);
    await provision(bowPlan, f.port);
    expect(f.worn['#841']).toBe(1);
    expect(f.bank['#50']).toBe(20);
    expect(f.purchases()).toBe(strung ? 0 : 1);
});

test('rejects a same-name purchase that supplies the wrong bow id', async () => {
    const f = bowFixture(0);
    f.port.buy = async () => { f.pack['#50'] = 1; return 1; };
    await expect(provision(bowPlan, f.port)).rejects.toThrow('Purchase of Shortbow');
});

test('rejects a same-name withdrawal that supplies the wrong bow id', async () => {
    const f = bowFixture(1);
    f.port.withdraw = async () => { f.pack['#50'] = 1; return true; };
    await expect(provision(bowPlan, f.port)).rejects.toThrow('Could not withdraw');
});

test('verifies the equipped bow id even when equip reports success', async () => {
    const f = bowFixture(1);
    f.port.equip = async () => { f.worn['#50'] = 1; return true; };
    await expect(provision(bowPlan, f.port)).rejects.toThrow('Failed to equip');
});

test.each(['miss', 'blocked', 'interrupted'])('Ranging Guild handles an unconfirmed Dragonhide chaps equip (%s)', async outcome => {
    const f = fixture();
    Object.assign(f.bank, { '#861': 1, '#1135': 1, '#1099': 1, '#1065': 1 });
    const guild = methodFor({
        levels: { ranged: 50, defence: 40 }, stock: f.port.stock(), bankReady: true,
        quests: { 'Dragon Slayer': true }, target: 60, wilderness: false, now: 0
    }, 'ranged', emptyMemory(), () => 0)!;
    expect(guild.id).toBe('ranging-guild');
    const items = (stock: Record<string, number>) => guild.needs.flatMap(({ item, id }, slot) =>
        id && stock[`#${id}`] ? [{ id, name: item, count: 1, slot, comId: 3214, ops: [id === 861 ? 'Wield' : 'Wear'] }] : []);
    const actions: number[] = [];
    const patches = [
        spyOn(reader, 'inventory').mockImplementation(() => items(f.pack)),
        spyOn(reader, 'equipment').mockImplementation(() => items(f.worn)),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(EventSignal, 'pending').mockImplementation(() => outcome === 'interrupted' && actions.includes(1099)),
        spyOn(Input, 'heldOp').mockImplementation(id => {
            const first = !actions.includes(id);
            actions.push(id);
            if (id === 1099 && (first || outcome === 'blocked')) return true;
            delete f.pack[`#${id}`];
            f.worn[`#${id}`] = 1;
            return true;
        })
    ];
    try {
        f.port.equip = gameSupplyPort(f.port.log).equip;
        if (outcome !== 'miss') {
            await expect(provision(guild, f.port)).rejects.toThrow('Failed to equip Dragonhide chaps');
            expect(f.worn).toEqual({ '#861': 1, '#1135': 1 });
            expect(f.pack).toEqual({ Coins: 10000, '#1099': 1, '#1065': 1 });
            expect(actions).toEqual(outcome === 'blocked' ? [861, 1135, 1099, 1099] : [861, 1135, 1099]);
        } else {
            await provision(guild, f.port);
            expect(f.worn).toEqual({ '#861': 1, '#1135': 1, '#1099': 1, '#1065': 1 });
            expect(f.pack).toEqual({ Coins: 10000 });
            expect(actions).toEqual([861, 1135, 1099, 1099, 1065]);
        }
    } finally {
        for (const patch of patches) patch.mockRestore();
    }
});

test('game adapter equips the strung bow even when an unstrung bow precedes it', async () => {
    const item = (id: number, slot: number, ops: string[]): InvItemSnapshot => ({ id, slot, ops, name: 'Shortbow', count: 1, comId: 3214 });
    const pack = [item(50, 0, ['Use']), item(841, 1, ['Wield'])];
    let worn: InvItemSnapshot[] = [];
    const patches = [
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(reader, 'equipment').mockImplementation(() => worn),
        spyOn(InvItem.prototype, 'interact').mockImplementation(async function(this: InvItem) {
            worn = [item(this.id, 3, ['Remove'])];
            return true;
        })
    ];
    try {
        expect(await gameSupplyPort(() => {}).equip('#841')).toBe(true);
        expect(worn.map(item => item.id)).toEqual([841]);
    } finally {
        for (const patch of patches) patch.mockRestore();
    }
});

test('shops for both armor pieces on one visit and marks the vendor done after banking both', async () => {
    const f = fixture();
    const visits: string[] = [];
    const progress: string[] = [];
    f.port.shop = async keeper => { visits.push(keeper); return true; };
    const armor: ActivityPlan = { ...plan, needs: [{ item: 'Iron chainbody', count: 1 }, { item: 'Iron platebody', count: 1 }] };
    await provision(armor, f.port, update => {
        progress.push(`${update.id}:${update.state}`);
        if (update.id === 'shop:Horvik' && update.state === 'done') {
            expect(f.bank['Iron chainbody']).toBe(1);
            expect(f.bank['Iron platebody']).toBe(1);
        }
    });
    expect(visits).toEqual(['Horvik']);
    expect(progress).toContain('shop:Horvik:done');
    expect(f.bank.Coins).toBe(10000 - f.spent());
});

test('shopping withdraws fare money in addition to the full item budget', async () => {
    const f = fixture();
    f.setPrice(1);
    let departing = 0;
    f.port.walk = async () => { departing = f.pack.Coins; f.pack.Coins -= 60; return true; };
    await provision({ ...plan, needs: [{ item: 'Hammer', count: 1 }] }, f.port);
    expect(departing).toBe(207);
    expect(f.bank.Hammer).toBe(1);
    expect(f.bank.Coins).toBe(9939);
});

test('shopping refuses to use the last travel coins for an item', async () => {
    const f = fixture(700);
    await expect(provision(plan, f.port)).rejects.toThrow('Coins');
    expect(f.purchases()).toBe(0);
    expect(f.bank.Coins).toBe(700);
});

test('batches unstackable supplies without filling more than 28 inventory slots', async () => {
    const f = fixture();
    let visits = 0;
    let largestPack = 0;
    f.setPrice(2);
    f.port.shopStock = () => 500;
    f.port.shop = async () => { visits++; return true; };
    const buy = f.port.buy;
    f.port.buy = async (name, count) => {
        const bought = await buy(name, count);
        const used = Object.entries(f.pack).reduce((slots, [item, quantity]) => slots + (item === 'Coins' ? Number(quantity > 0) : quantity), 0);
        largestPack = Math.max(largestPack, used);
        if (used > 28) throw new Error('Inventory full');
        return bought;
    };
    await provision({ ...plan, food: undefined, needs: [{ item: 'Vial of water', count: 54 }] }, f.port);
    expect(f.bank['Vial of water']).toBe(54);
    expect(visits).toBe(2);
    expect(largestPack).toBe(28);
});

test('progress identifies travel and purchase counts before the external action starts', async () => {
    const f = fixture();
    let message = '';
    let destination: unknown;
    f.port.walk = async tile => { expect(message).toContain('Zeke'); expect(destination).toEqual(tile); return true; };
    const buy = f.port.buy;
    f.port.buy = async (name, count) => { expect(message).toContain('1 Iron scimitar'); return buy(name, count); };
    await provision(plan, f.port, update => { message = update.message; destination = update.destination; });
});

test('multiple unstackable needs share a vendor inventory limit including travel food', async () => {
    const f = fixture();
    let visits = 0;
    let largestPack = 0;
    f.setPrice(2);
    f.port.shopStock = () => 500;
    f.port.shop = async () => { visits++; return true; };
    const buy = f.port.buy;
    f.port.buy = async (name, count) => {
        const bought = await buy(name, count);
        const used = Object.entries(f.pack).reduce((slots, [item, quantity]) => slots + (item === 'Coins' ? Number(quantity > 0) : quantity), 0);
        largestPack = Math.max(largestPack, used);
        if (used > 28) throw new Error('Inventory full');
        return bought;
    };
    await provision({ ...plan, needs: [{ item: 'Vial of water', count: 27 }, { item: 'Rope', count: 2 }] }, f.port);
    expect(f.bank['Vial of water']).toBe(27);
    expect(f.bank.Rope).toBe(2);
    expect(visits).toBe(2);
    expect(largestPack).toBe(28);
    expect(f.bank.Shrimps).toBe(30);
});

test('partial purchases are banked and deficits retried before a vendor completes', async () => {
    const f = fixture();
    f.setPrice(2);
    let visits = 0;
    let done = 0;
    f.port.shop = async () => { visits++; return true; };
    const buy = f.port.buy;
    f.port.buy = (name, count) => buy(name, Math.min(count, 1));
    await provision({ ...plan, needs: [{ item: 'Small fishing net', count: 2 }, { item: 'Fly fishing rod', count: 2 }] }, f.port, event => {
        if (event.id === 'shop:Gerrant' && event.state === 'done') {
            done++;
            expect(f.bank['Small fishing net']).toBe(2);
            expect(f.bank['Fly fishing rod']).toBe(2);
        }
    });
    expect(visits).toBe(2);
    expect(done).toBe(1);
});


test.each(['late', 'missing'])('Varrock smithing waits for the Ardougne close after a partial teleport withdrawal (%s acknowledgement)', async outcome => {
    const bot = new AccountLeveler();
    const { port, bank, pack, worn } = fixture(200);
    delete worn['Bronze sword'];
    Object.assign(bank, { Hammer: 1, Shark: 24, 'Steel bar': 25, 'Fire rune': 1, 'Air rune': 3, 'Law rune': 1 });
    const snapshot = { levels: { smithing: 60 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1 };
    const order = methodFor(snapshot, 'smithing', emptyMemory(), () => 0)!;
    expect(order.label).toBe('smith steel platebodies at Varrock West');
    const tile = { x: 2615, z: 3332, level: 0 };
    const session = Symbol();
    let generation = 0;
    let open = false;
    let elapsed = 0;
    const items = () => [2347, ...Array<number>(12).fill(385), 995, 554, 556].map((id, slot) => ({
        id, slot, name: itemName(id), count: id === 385 ? 1 : pack[itemName(id)], comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All']
    })).filter(item => pack[item.name]);
    Object.assign(bot['supplies'], port, { closeBank: bot['supplies'].closeBank });
    bot['retry'] = order;
    bot['snapshot'] = () => snapshot;
    bot['shoppingChecked'] = true;
    const visit = spyOn(bot['supplies'], 'bank').mockImplementation(async () => open = true);
    const stop = spyOn(ScriptRunner, 'fail').mockImplementation(() => {});
    const patches = [
        stop, spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(reader, 'worldTile').mockReturnValue(tile), spyOn(Skills, 'effective').mockReturnValue(25),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: order.script, description: '', create: () => bot }),
        spyOn(bot['activity'], 'start').mockResolvedValue(),
        visit, spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(Date, 'now').mockImplementation(() => 100000 + elapsed),
        spyOn(bot['supplies'], 'walk').mockResolvedValue(true),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideItems').mockImplementation(items), spyOn(reader, 'inventory').mockImplementation(items),
        spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation })),
        spyOn(actions, 'closeModal').mockImplementation(() => { open = false; if (generation) generation++; return true; }),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async (check, ms = 6000) => {
            if (!open && !check()) elapsed += ms;
            return check();
        }),
        spyOn(Navigator, 'findPath').mockImplementation(async () => ({ ok: true, expanded: 1, cost: 10, hops: [],
            waypoints: generation ? [] : [{ ...tile, transport: { kind: 'teleport', teleportId: 'varrock', locName: '', locX: 0, locZ: 0,
                action: 'Cast', toTile: { x: 3213, z: 3424 }, toLevel: 0 } }] })),
        spyOn(Bank, 'count').mockImplementation(name => bank[name] ?? 0),
        spyOn(Bank, 'withdrawX').mockImplementation(async (name, count) => name !== 'Law rune' && port.withdraw(String(name), count)),
        spyOn(Input, 'invButton').mockReturnValue(true)
    ];
    try {
        await bot.loop();
        expect(pack).toEqual({ Hammer: 1, Shark: 12, Coins: 200, 'Fire rune': 1, 'Air rune': 3 });
        expect(Input.invButton).toHaveBeenCalledWith(554, 14, 5064, 4);
        expect(elapsed).toBe(10000);
        expect(bot['detail']).toBe('Waiting for bank close acknowledgement');
        expect(bot['lastFailure']).toBeUndefined();
        visit.mockClear();
        elapsed += 6000;
        await bot.loop();
        expect(visit).not.toHaveBeenCalled();
        expect(bot['retry']?.id).toBe(order.id);
        expect(actions.closeModal).toHaveBeenCalledTimes(1);
        expect(bot['supplies'].walk).not.toHaveBeenCalled();
        expect(stop).not.toHaveBeenCalled();
        if (outcome === 'late') generation++;
        elapsed += 6000;
        await bot.loop();
        if (outcome === 'late') {
            expect(pack).toEqual({ Hammer: 1, Shark: 12, Coins: 200 });
            expect(bot['supplies'].walk).toHaveBeenCalledWith(order.travel, expect.any(Function));
            expect(bot['phase']).toBe('train');
            expect(stop).not.toHaveBeenCalled();
        } else {
            expect(stop).toHaveBeenCalledTimes(1);
            expect(visit).not.toHaveBeenCalled();
            expect(actions.closeModal).toHaveBeenCalledTimes(1);
            expect(bot['supplies'].walk).not.toHaveBeenCalled();
        }
    } finally {
        bot.onStop();
        generation++;
        if (Bank.closePending()) await Bank.close();
        patches.forEach(patch => patch.mockRestore());
    }
});

test.each(['once', 'repeatedly', 'event'])('Draynor cooking handles a bank closure while returning unused Lumbridge runes (%s)', async mode => {
    const { port, bank, pack, worn } = fixture();
    delete worn['Bronze sword'];
    Object.assign(bank, { Lobster: 12, 'Earth rune': 1, 'Air rune': 3, 'Law rune': 1 });
    const cook: ActivityPlan = {
        id: 'cook-lobster', label: 'cook lobster at Draynor', script: 'CookBot', objective: 'herblore', settings: {},
        travel: { x: 3093, z: 3243, level: 0 }, needs: [{ item: 'Lobster', count: 12, carry: 12 }, { item: 'Coins', count: 200, carry: 200 }]
    };
    const tile = { x: 2721, z: 3493, level: 0 };
    const ids: Record<string, number> = { Lobster: 379, Coins: 995, 'Earth rune': 557, 'Air rune': 556, 'Law rune': 563 };
    const items = () => Object.entries(pack).flatMap(([name, count]) =>
        name === 'Lobster' ? Array.from({ length: count }, () => ({ name, count: 1 })) : [{ name, count }]
    ).map(({ name, count }, slot) => ({ name, count, slot, id: ids[name], comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] }));
    let open = true;
    let ready = true;
    let interrupted = false;
    let reopens = 0;
    const deposits: number[] = [];
    port.closeBank = gameSupplyPort(port.log, () => { interrupted = true; }).closeBank;
    const patches = [
        spyOn(reader, 'worldTile').mockReturnValue(tile),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open && ready),
        spyOn(reader, 'bankSideItems').mockImplementation(() => open && ready ? items() : []),
        spyOn(reader, 'inventory').mockImplementation(items),
        spyOn(Skills, 'effective').mockReturnValue(31),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => {
            if (open) ready = true;
            return check();
        }),
        spyOn(EventSignal, 'pending').mockImplementation(() => mode === 'event' && deposits.length > 0),
        spyOn(Bank, 'count').mockImplementation(name => bank[name] ?? 0),
        spyOn(Bank, 'withdrawX').mockImplementation((name, count) => port.withdraw(String(name), count)),
        spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; }),
        spyOn(Navigator, 'findPath').mockImplementation(async () => ({ ok: true, expanded: 1, cost: 10, hops: [],
            waypoints: [{ ...tile, transport: { kind: 'teleport', teleportId: 'lumbridge', locName: '', locX: 0, locZ: 0,
                action: 'Cast', toTile: { x: 3221, z: 3218 }, toLevel: 0 } }] })),
        spyOn(Game, 'teleport').mockResolvedValue(true),
        spyOn(Banking, 'open').mockImplementation(async () => {
            reopens++;
            ready = reopens === 1;
            return open = true;
        }),
        spyOn(Input, 'invButton').mockImplementation((id, slot, _com, op) => {
            expect([open, items()[slot].id, op]).toEqual([true, id, 4]);
            deposits.push(id);
            const name = items()[slot].name;
            bank[name] += pack[name];
            delete pack[name];
            if (deposits.length === 1) expect(pack).toEqual({ Lobster: 12, Coins: 200, 'Air rune': 3, 'Law rune': 1 });
            if (deposits.length === 1 || mode === 'repeatedly') open = false;
            return true;
        })
    ];
    try {
        const result = provision(cook, port);
        if (mode === 'once') {
            await result;
            expect(pack).toEqual({ Lobster: 12, Coins: 200 });
            expect(deposits).toEqual([557, 556, 563]);
            expect(open).toBe(false);
        } else {
            await expect(result).rejects.toThrow('Bank did not close after provisioning');
        }
        expect(Game.teleport).toHaveBeenCalledWith('Lumbridge');
        expect(interrupted).toBe(mode === 'event');
        expect(reopens).toBe(mode === 'event' ? 1 : 2);
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test('Druidic Ritual banks travel food and coins after Peksa sells out and the bank closes mid-deposit', async () => {
    const { port, bank, pack, worn, purchases } = fixture(20000);
    delete worn['Bronze sword'];
    Object.assign(bank, { 'Mithril scimitar': 1, 'Mithril platebody': 1, 'Mithril platelegs': 1 });
    const quest = methodFor({
        levels: { attack: 20, strength: 20, defence: 20, hitpoints: 25, herblore: 1 },
        stock: port.stock(), bankReady: true, quests: {}, target: 40, wilderness: false, now: 1
    }, 'herblore', emptyMemory(), () => 0)!;
    expect(quest.id).toBe('quest-druid');
    let open = false;
    let interrupted = false;
    port.bank = async () => { open = true; return true; };
    port.closeBank = async () => { open = false; return true; };
    port.deposit = gameSupplyPort(port.log).deposit;
    port.shopStock = () => 0;
    const items = () => Object.entries(pack).flatMap(([name, count]) =>
        name === 'Coins' ? [{ name, id: 995, count, slot: 3 }] :
            Array.from({ length: count }, (_, slot) => ({ name, id: 315, count: 1, slot }))
    ).map(item => ({ ...item, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] }));
    const patches = [
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideItems').mockImplementation(() => open ? items() : []),
        spyOn(reader, 'inventory').mockImplementation(items),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            if (!interrupted) {
                expect(pack).toEqual({ Shrimps: 3, Coins: 8780 });
                interrupted = true;
                open = false;
                return true;
            }
            const name = id === 995 ? 'Coins' : 'Shrimps';
            expect([open, slot, com, op]).toEqual([true, id === 995 ? 3 : 0, 5064, 4]);
            bank[name] += pack[name];
            delete pack[name];
            return true;
        })
    ];
    try {
        const shopCooldowns: Record<string, number> = {};
        await expect(provision(quest, port, undefined, { shopCooldowns })).rejects.toMatchObject({
            name: 'SupplyStockError', items: ['mithril full helm']
        });
        expect(shopCooldowns['shop-stock:Peksa:Mithril full helm']).toBeGreaterThan(Date.now());
        expect(purchases()).toBe(0);
        expect(pack).toEqual({});
        expect(bank).toMatchObject({ Shrimps: 30, Coins: 20000 });
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test('sold out gear banks earlier purchases and reports a temporary stock shortage', async () => {
    const f = fixture();
    f.port.shopStock = name => name === 'Iron platelegs' ? 0 : 3;
    const armor: ActivityPlan = { ...plan, needs: [{ item: 'Iron chainbody', count: 1 }, { item: 'Iron platelegs', count: 1 }] };
    await expect(provision(armor, f.port)).rejects.toMatchObject({ name: 'SupplyStockError', items: ['iron platelegs'] });
    expect(f.purchases()).toBe(1);
    expect(f.bank['Iron chainbody']).toBe(1);
    expect(f.pack).toEqual({});
});

test('a purchase with no usable inventory delta reports a temporary stock shortage', async () => {
    const f = fixture();
    f.port.buy = async () => 1;
    await expect(provision(plan, f.port)).rejects.toMatchObject({ name: 'SupplyStockError', items: ['iron scimitar'] });
});

test('stock disappearing during purchase banks earlier items before a temporary retry', async () => {
    const f = fixture();
    let stock = 1;
    let attempts = 0;
    const buy = f.port.buy;
    f.port.shopStock = () => stock;
    f.port.buy = async (name, count) => {
        attempts++;
        if (name === 'Iron platelegs') {
            stock = 0;
            return 0;
        }
        return buy(name, count);
    };
    const armor: ActivityPlan = { ...plan, needs: [{ item: 'Iron chainbody', count: 1 }, { item: 'Iron platelegs', count: 1 }] };
    await expect(provision(armor, f.port)).rejects.toMatchObject({ name: 'SupplyStockError', items: ['iron platelegs'] });
    expect(attempts).toBe(2);
    expect(f.port.shopStock('Iron platelegs')).toBe(0);
    expect(f.bank['Iron chainbody']).toBe(1);
    expect(f.pack).toEqual({});
});

test.each(['walk', 'shop'] as const)('an unavailable vendor during %s reports every item at that stop', async operation => {
    const f = fixture();
    f.port[operation] = async () => false;
    const armor: ActivityPlan = { ...plan, needs: [{ item: 'Iron chainbody', count: 1 }, { item: 'Iron platebody', count: 1 }] };
    await expect(provision(armor, f.port)).rejects.toMatchObject({ name: 'SupplyUnavailableError', items: ['iron chainbody', 'iron platebody'] });
    expect(f.purchases()).toBe(0);
});

test('a planned melee kit buys and equips legs and a helmet from their actual vendors', async () => {
    const f = fixture(100000);
    const shelves: Record<string, string[]> = {
        Zeke: ['Mithril scimitar'], Horvik: ['Mithril platebody'], 'Louie legs': ['Mithril platelegs'], Peksa: ['Mithril full helm']
    };
    let keeper = '';
    const visits: string[] = [];
    f.port.shop = async name => { keeper = name; visits.push(name); return name in shelves; };
    f.port.shopStock = item => shelves[keeper]?.includes(item) ? 1 : 0;
    const needs = meleeEquipment({ levels: { attack: 20, defence: 20 }, stock: { coins: 100000 }, bankReady: true, quests: {}, target: 40, wilderness: false, now: 0 });
    await provision({ ...plan, needs }, f.port);
    expect(visits).toEqual(['Zeke', 'Horvik', 'Louie legs', 'Peksa']);
    expect(f.worn).toEqual({ 'Mithril scimitar': 1, 'Mithril platebody': 1, 'Mithril platelegs': 1, 'Mithril full helm': 1 });
    expect(f.bank.Coins).toBeGreaterThanOrEqual(200);
});

test.skipIf(!existsSync('out/collision.lcnav.gz')).each(['Mithril platelegs', 'Mithril full helm', 'Rune platebody', 'Rune platelegs'])('the shopping route reaches %s', item => {
    const offer = supplyOffer(item)!;
    expect(offer).not.toBeNull();
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const route = finder.findPath({ x: 3185, z: 3436, level: 0 }, offer.tile, {
        state: {
            ...emptyWorldStateData(), ...(item.startsWith('Rune') ? { quests: { 'Dragon Slayer': 'complete' as const }, questPoints: 34 } : {}),
            items: { Coins: 200 }, skills: { agility: 1 }, canSlashWeb: false
        }, useTeleportCatalog: false
    });
    expect(route.ok).toBe(true);
    if (route.ok) expect(route.waypoints.at(-1)).toMatchObject(offer.tile);
});

test.each(['bank', 'coins'] as const)('%s failure does not blacklist purchasable equipment', async failure => {
    const f = fixture(failure === 'coins' ? 1 : 10000);
    if (failure === 'bank') f.port.bank = async () => false;
    await expect(provision(plan, f.port)).rejects.toMatchObject({ name: 'Error' });
});

test.skipIf(!existsSync('out/collision.lcnav.gz'))('the navigation graph reaches Nurmof through the surface trapdoor', () => {
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const route = finder.findPath({ x: 3019, z: 3449, level: 0 }, { x: 2997, z: 9844, level: 0 }, {
        state: { ...emptyWorldStateData(), skills: { agility: 1 }, canSlashWeb: false }, useTeleportCatalog: false
    });
    expect(route.ok).toBe(true);
    if (!route.ok) return;
    expect(route.hops.find(hop => hop.locId === 1568)).toMatchObject({
        kind: 'dungeon', action: 'Climb-down', to: { x: 3019, z: 9849, level: 0 }
    });
    expect(route.waypoints.at(-1)).toMatchObject({ x: 2997, z: 9844, level: 0 });
});

const supplyWalks = [
    {
        keeper: 'Louie legs', item: 'Adamant platelegs', coins: 38600, from: { x: 3135, z: 3263 }, to: { x: 3316, z: 3175 },
        id: 'rimmington-hobgoblins', label: 'Hobgoblin at rimmington hobgoblins'
    },
    {
        keeper: 'Peksa', item: 'Adamant full helm', coins: 21320, from: { x: 3108, z: 3420 }, to: { x: 3076, z: 3429 },
        id: 'ardougne-moss-giants', label: 'Moss giant at ardougne moss giants'
    },
    {
        keeper: 'Peksa', item: 'Adamant full helm', coins: 21320, from: { x: 3074, z: 3272 }, to: { x: 3076, z: 3429 },
        id: 'yanille-giants', label: 'Giant at yanille giants'
    },
    {
        keeper: 'Peksa', item: 'Adamant med helm', coins: 11720, from: { x: 3086, z: 3457 }, to: { x: 3076, z: 3429 },
        id: 'ardougne-moss-giants', label: 'Moss giant at ardougne moss giants', soldOut: 'Adamant full helm'
    }
].flatMap(stop => ['interrupted', 'unreachable'].map(outcome => ({ ...stop, outcome })));

test.each(supplyWalks)('$keeper supply walk for $id returns $outcome ($item)', async ({ keeper, item, coins, id, label, from, to, outcome, soldOut }) => {
    const bot = new AccountLeveler();
    const f = fixture(200000);
    delete f.worn['Bronze sword'];
    Object.assign(bot['supplies'], f.port, { walk: bot['supplies'].walk });
    bot['shoppingChecked'] = true;
    bot['session'].memory.cooldowns['rune-reserves'] = Date.now() + 60000;
    if (soldOut) bot['session'].memory.cooldowns[`shop-stock:${keeper}:${soldOut}`] = Date.now() + 60000;
    bot['snapshot'] = () => ({ levels: { herblore: 30 }, quests: {}, stock: f.port.stock(), target: 70, bankReady: true, wilderness: false, now: Date.now() });
    bot['retry'] = {
        ...plan, id, label, objective: 'herblore',
        needs: [{ item, count: 1, carry: 1, equip: true }]
    };
    const previous = WalkExecutor.lastOutcome;
    let tile = { ...from, level: 0 };
    const walk = spyOn(WalkExecutor, 'walkTo').mockImplementation(async destination => {
        tile = destination;
        WalkExecutor.lastOutcome = 'arrived';
        return true;
    }).mockImplementationOnce(async () => {
        WalkExecutor.lastOutcome = 'interrupted';
        return false;
    });
    const start = spyOn(bot['activity'], 'start').mockResolvedValue();
    const patches = [
        walk, start, spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(reader, 'worldTile').mockImplementation(() => tile),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'AutoFighter', description: '', create: () => bot })
    ];
    if (outcome === 'unreachable') patches.push(spyOn(Traversal, 'walkResilient').mockImplementation(async () => {
        WalkExecutor.lastOutcome = 'unreachable';
        return false;
    }));
    try {
        await bot.loop();
        expect(f.purchases()).toBe(0);
        expect(start).not.toHaveBeenCalled();
        if (outcome === 'unreachable') {
            expect(bot['lastFailure']?.reason).toBe(`Cannot reach ${keeper}`);
            expect(bot['unavailableItems'].has(item.toLowerCase())).toBe(true);
            return;
        }
        expect(bot['lastFailure']).toBeUndefined();
        expect(bot['unavailableItems'].has(item.toLowerCase())).toBe(false);
        expect(bot['retry']?.id).toBe(id);
        expect(walk.mock.calls[0][0]).toMatchObject({ ...to, level: 0 });
        expect(f.pack).toEqual({ Shrimps: 3, Coins: coins });
        await bot.loop();
        expect(f.purchases()).toBe(1);
        expect(f.worn[item]).toBe(1);
        if (soldOut) expect(bot['session'].memory.cooldowns[`shop-stock:${keeper}:${soldOut}`]).toBeGreaterThan(Date.now());
        expect(start).toHaveBeenCalledTimes(1);
    } finally {
        bot.onStop();
        WalkExecutor.lastOutcome = previous;
        for (const patch of patches) patch.mockRestore();
    }
});

test('stock-up yields to an active maze during the Falador East walk and banks the Nurmof purchase once', async () => {
    const bot = new AccountLeveler();
    const f = fixture(600000);
    delete f.worn['Bronze sword'];
    f.setPrice(32000);
    const levels = Object.fromEntries(enabledSkills.map(skill => [skill, skill === 'mining' ? 41 : 50]));
    bot['snapshot'] = () => ({ levels, quests: {}, stock: f.port.stock(), target: 50, bankReady: true, wilderness: false, now: Date.now() });
    bot['enactDecision'] = async () => {};
    const falador = { x: 3013, z: 3355, level: 0 };
    let tile = falador;
    let open = true;
    Object.assign(bot['supplies'], f.port, {
        bank: bot['supplies'].bank,
        closeBank: async () => { open = false; return true; },
        walk: async (destination: typeof tile) => { tile = destination; return true; }
    });
    const handling = RandomEvents.handling;
    const previous = WalkExecutor.lastOutcome;
    const walk = spyOn(Traversal, 'walkTo').mockImplementation(async () => {
        tile = { x: 2897, z: 4597, level: 0 };
        RandomEvents.handling = RandomEvents.detect()?.kind === 'maze';
        WalkExecutor.lastOutcome = 'unreachable';
        return false;
    });
    const patches = [
        walk, spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(reader, 'worldTile').mockImplementation(() => tile), spyOn(reader, 'locs').mockReturnValue([]),
        spyOn(Bank, 'isOpen').mockImplementation(() => open), spyOn(Bank, 'waitReady').mockResolvedValue(true),
        spyOn(Bank, 'openNearestAccess').mockImplementation(async () => { open = true; return true; }),
        spyOn(Bank, 'setNoteMode').mockResolvedValue(),
        spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) => to.x === falador.x && to.z === falador.z
            ? { ok: true, cost: 205, expanded: 2939, waypoints: [], hops: [] }
            : { ok: false, reason: 'unreachable', expanded: 1 }),
        spyOn(DirectNavigator, 'walkTo').mockResolvedValue(false),
        spyOn(WalkExecutor, 'tryNearbyDoor').mockResolvedValue(false),
        spyOn(WalkExecutor, 'probeDest').mockResolvedValue({ ok: false, terminal: null }),
        spyOn(Execution, 'delayTicks').mockResolvedValue()
    ];
    try {
        await bot.loop();
        expect(walk.mock.calls[0]?.[0]).toMatchObject(falador);
        expect(RandomEvents.handling).toBe(true);
        expect(f.pack).toEqual({ Coins: 160200, 'Rune pickaxe': 1 });
        expect(bot['lastFailure']?.reason).toBeUndefined();
        expect(walk).toHaveBeenCalledTimes(1);
        expect(DirectNavigator.walkTo).not.toHaveBeenCalled();
        RandomEvents.handling = false;
        tile = { x: 2997, z: 9844, level: 0 };
        walk.mockImplementation(async destination => {
            tile = destination;
            WalkExecutor.lastOutcome = 'arrived';
            return true;
        });
        await bot.loop();
        expect(tile).toMatchObject(falador);
        expect(bot['resetCount']).toBe(0);
        expect(f.pack).toEqual({});
        expect(f.bank['Rune pickaxe']).toBe(1);
        expect(f.bank.Coins).toBe(568000);
        expect(f.purchases()).toBe(1);
    } finally {
        bot.onStop();
        RandomEvents.handling = handling;
        WalkExecutor.lastOutcome = previous;
        for (const patch of patches) patch.mockRestore();
    }
});

test.each(['interrupted', 'failed'] as const)('stock-up banks Hickton purchases once when the Catherby counter walk returns %s', async outcome => {
    const bot = new AccountLeveler();
    const f = fixture(150000);
    delete f.worn['Bronze sword'];
    Object.assign(f.bank, { 'Bronze arrow': 368, '#841': 1 });
    f.setPrice(1);
    let open = true;
    let interrupted = false;
    let clicks = 0;
    const previous = WalkExecutor.lastOutcome;
    const { bank, deposit } = bot['supplies'];
    Object.assign(bot['supplies'], f.port, {
        bank, deposit,
        closeBank: async () => { open = false; return true; },
        shopStock: () => 18
    });
    bot['session'].memory.cooldowns['shop-stock:Lowe:Bronze arrow'] = Date.now() + 60000;
    const levels = Object.fromEntries(enabledSkills.map(skill => [skill, skill === 'ranged' ? 1 : 40]));
    bot['snapshot'] = () => ({ levels, quests: {}, stock: f.port.stock(), target: 40, bankReady: true, wilderness: false, now: Date.now() });
    bot['enactDecision'] = async () => {};
    const items = () => Object.entries(f.pack).map(([name, count], slot) => ({
        name, count, slot, id: name === 'Coins' ? 995 : 882, comId: 5064, ops: ['Deposit-All']
    }));
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(reader, 'worldTile').mockReturnValue({ x: 2809, z: 3441, level: 0 }),
        spyOn(reader, 'locs').mockReturnValue([{
            id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile: { x: 2811, z: 3442, level: 0 }, distance: 2
        }]),
        spyOn(Reachability, 'canReach').mockImplementation(tile => tile.z === 3441),
        spyOn(Loc.prototype, 'interact').mockImplementation(() => { open = ++clicks > 1; return true; }),
        spyOn(Traversal, 'walkTo').mockImplementation(async () => {
            interrupted = outcome === 'interrupted';
            WalkExecutor.lastOutcome = outcome;
            return false;
        }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideItems').mockImplementation(() => open ? items() : []),
        spyOn(reader, 'inventory').mockImplementation(items),
        spyOn(Bank, 'setNoteMode').mockResolvedValue(),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(Input, 'invButton').mockImplementation((_id, slot) => {
            if (interrupted) { open = false; return false; }
            const { name, count } = items()[slot];
            f.bank[name] += count;
            delete f.pack[name];
            return true;
        })
    ];
    try {
        await bot.loop();
        expect(bot['lastFailure']?.reason).toBeUndefined();
        if (outcome === 'interrupted') {
            expect(clicks).toBe(1);
            expect(f.pack['Bronze arrow']).toBe(18);
            interrupted = false;
            await bot.loop();
            expect(bot['lastFailure']?.reason).toBeUndefined();
        }
        expect(bot['resetCount']).toBe(0);
        expect(f.pack).toEqual({});
        expect(f.bank['Bronze arrow']).toBe(386);
        expect(f.bank.Coins).toBe(149982);
        expect(f.purchases()).toBe(1);
    } finally {
        bot.onStop();
        WalkExecutor.lastOutcome = previous;
        for (const patch of patches) patch.mockRestore();
    }
});

test('best effort takes the available arrows once per supplier instead of chasing the target', async () => {
    const f = fixture();
    f.bank['Bronze arrow'] = 79;
    f.setPrice(1);
    const visits: string[] = [];
    const messages: string[] = [];
    f.port.shopStock = () => 8;
    f.port.shop = async keeper => { visits.push(keeper); return true; };
    await provision({ ...plan, needs: [{ item: 'Bronze arrow', count: 1000 }] }, f.port, event => messages.push(event.message), { bestEffort: true });
    expect(visits).toEqual(['Lowe', 'Hickton']);
    expect(f.bank['Bronze arrow']).toBe(95);
    expect(messages.some(message => message.includes('905') && message.includes('Bronze arrow'))).toBe(true);
});

test('best effort skips sold out supplies and continues buying other items and vendors', async () => {
    const f = fixture();
    f.setPrice(1);
    f.port.shopStock = name => name === 'Bronze arrow' ? 0 : 3;
    await provision({ ...plan, needs: [
        { item: 'Bronze arrow', count: 1000 }, { item: 'Shortbow', count: 1 }, { item: 'Hammer', count: 1 }
    ] }, f.port, undefined, { bestEffort: true });
    expect(f.bank['Bronze arrow'] ?? 0).toBe(0);
    expect(f.bank.Shortbow).toBe(1);
    expect(f.bank.Hammer).toBe(1);
});

test('best effort does not revisit a vendor after a partially fulfilled purchase', async () => {
    const f = fixture();
    f.setPrice(1);
    f.port.shopStock = () => 1000;
    const buy = f.port.buy;
    f.port.buy = (name, count) => buy(name, Math.min(count, 8));
    await provision({ ...plan, needs: [{ item: 'Bronze arrow', count: 1000 }] }, f.port, undefined, { bestEffort: true });
    expect(f.purchases()).toBe(2);
    expect(f.bank['Bronze arrow']).toBe(16);
});

test('best effort permits capacity-limited batches without exceeding initially available stock', async () => {
    const f = fixture();
    f.setPrice(1);
    let keeper = '';
    f.port.shop = async name => { keeper = name; return true; };
    f.port.shopStock = () => keeper === 'Aemad' ? 27 : 0;
    await provision({ ...plan, needs: [{ item: 'Vial of water', count: 54 }] }, f.port, undefined, { bestEffort: true });
    expect(f.bank['Vial of water']).toBe(27);
    expect(f.purchases()).toBe(2);
});

test.each(['walk', 'shop'] as const)('best effort recovers from a failed %s and continues to another supplier', async operation => {
    const f = fixture();
    f.setPrice(1);
    let calls = 0;
    f.port[operation] = async () => ++calls > 1;
    await provision({ ...plan, needs: [{ item: 'Shortbow', count: 1 }, { item: 'Hammer', count: 1 }] }, f.port, undefined, { bestEffort: true });
    expect(f.bank.Shortbow ?? 0).toBe(0);
    expect(f.bank.Hammer).toBe(1);
});

test('purchase progress retains bank counts while the shop has replaced the bank modal', async () => {
    const f = fixture();
    f.bank['Iron scimitar'] = 1;
    let open = true;
    const stock = f.port.stock;
    f.port.stock = () => open ? stock() : {};
    f.port.bank = async () => { open = true; return true; };
    f.port.closeBank = async () => { open = false; return true; };
    const messages: string[] = [];
    await provision({ ...plan, needs: [{ item: 'Iron scimitar', count: 2 }] }, f.port, event => messages.push(event.message));
    expect(messages.find(message => message.startsWith('Buying'))).toContain('(1/2 banked)');
});

test('mandatory ammunition uses a partial purchase and rebases the carried training batch', async () => {
    const f = fixture();
    f.bank['Bronze arrow'] = 79;
    f.setPrice(1);
    f.port.shopStock = () => 8;
    const activity: ActivityPlan = { ...plan, settings: { ammoWithdraw: 300 }, needs: [
        { item: 'Bronze arrow', count: 1000, carry: 300, equip: true, minimum: 1 }
    ] };
    await provision(activity, f.port);
    expect(f.purchases()).toBe(2);
    expect(f.worn['Bronze arrow']).toBe(95);
    expect(activity.needs[0]).toMatchObject({ count: 95, carry: 95 });
    expect(activity.settings.ammoWithdraw).toBe(95);
});

test('mandatory ammunition uses banked arrows when the shop has none', async () => {
    const f = fixture();
    f.bank['Bronze arrow'] = 79;
    f.port.shopStock = () => 0;
    const activity: ActivityPlan = { ...plan, settings: {}, needs: [
        { item: 'Bronze arrow', count: 300, carry: 300, equip: true, minimum: 1 }
    ] };
    await provision(activity, f.port);
    expect(f.worn['Bronze arrow']).toBe(79);
    expect(f.purchases()).toBe(0);
});

test('mandatory out of stock ammunition reports a retryable shortage after trying both suppliers', async () => {
    const f = fixture();
    let visits = 0;
    f.port.shop = async () => { visits++; return true; };
    f.port.shopStock = () => 0;
    await expect(provision({ ...plan, needs: [
        { item: 'Bronze arrow', count: 300, carry: 300, equip: true, minimum: 1 }
    ] }, f.port)).rejects.toMatchObject({ name: 'SupplyStockError', items: ['bronze arrow'] });
    expect(visits).toBe(2);
});

test('rune shortfalls rebase both runes and autocast restocking to the same complete cast batch', async () => {
    const f = fixture(1000000);
    f.bank['Chaos rune'] = 79;
    f.bank['Fire rune'] = 160;
    f.setPrice(1);
    f.port.shopStock = () => 8;
    const activity: ActivityPlan = { ...plan, settings: { combatStyle: 'mage', runesWithdraw: 150 }, needs: [
        { item: 'Chaos rune', count: 200, carry: 150, minimum: 1 },
        { item: 'Fire rune', count: 800, carry: 600, minimum: 4 }
    ] };
    await provision(activity, f.port);
    expect(f.purchases()).toBe(4);
    expect(f.pack).toEqual({ 'Chaos rune': 44, 'Fire rune': 176 });
    expect(activity.needs.map(need => [need.count, need.carry])).toEqual([[44, 44], [176, 176]]);
    expect(activity.settings.runesWithdraw).toBe(44);
});

test('an incomplete elemental rune set never launches autocasting', async () => {
    const f = fixture(1000000);
    f.bank['Chaos rune'] = 200;
    f.bank['Fire rune'] = 3;
    f.port.shopStock = () => 0;
    const activity: ActivityPlan = { ...plan, settings: { combatStyle: 'mage' }, needs: [
        { item: 'Chaos rune', count: 200, carry: 150, minimum: 1 },
        { item: 'Fire rune', count: 800, carry: 600, minimum: 4 }
    ] };
    await expect(provision(activity, f.port)).rejects.toMatchObject({ name: 'SupplyStockError', items: ['fire rune'] });
    expect(f.pack).toEqual({});
});

test('partial feathers update the child fishing restock amount', async () => {
    const f = fixture();
    f.setPrice(1);
    f.port.shopStock = () => 8;
    const activity: ActivityPlan = { ...plan, script: 'Fisher', settings: { baitQty: 200 }, needs: [
        { item: 'Feather', count: 200, carry: 200, minimum: 1 }
    ] };
    await provision(activity, f.port);
    expect(f.pack.Feather).toBe(8);
    expect(activity.settings.baitQty).toBe(8);
});

test('progress uses one logging channel when an action reporter is supplied', async () => {
    const f = fixture();
    let logs = 0;
    let updates = 0;
    f.port.log = () => { logs++; };
    await provision(plan, f.port, () => { updates++; });
    expect(updates).toBeGreaterThan(0);
    expect(logs).toBe(0);
});


test('a sold out mandatory tool reports a temporary stock shortage', async () => {
    const f = fixture();
    f.port.shopStock = () => 0;
    const result = provision({ ...plan, needs: [{ item: 'Small fishing net', count: 1, carry: 1 }] }, f.port);
    await expect(result).rejects.toBeInstanceOf(SupplyStockError);
    await expect(result).rejects.toMatchObject({ name: 'SupplyStockError', items: ['small fishing net'] });
    expect(f.purchases()).toBe(0);
    expect(f.pack).toEqual({});
});

test('partial thread updates the child crafting restock amount', async () => {
    const f = fixture();
    f.setPrice(1);
    f.port.shopStock = () => 8;
    const activity: ActivityPlan = { ...plan, script: 'LeatherCrafter', settings: { threadPerTrip: 100 }, needs: [{ item: 'Thread', count: 100, carry: 100, minimum: 1 }] };
    await provision(activity, f.port);
    expect(f.pack.Thread).toBe(8);
    expect(activity.settings.threadPerTrip).toBe(8);
});

function vialFixture(shelves: Record<string, number>) {
    const f = fixture();
    f.setPrice(2);
    let keeper = '';
    const visits: string[] = [];
    f.port.shop = async name => { keeper = name; visits.push(name); return true; };
    f.port.shopStock = () => shelves[keeper] ?? 0;
    const buy = f.port.buy;
    f.port.buy = async (name, count) => {
        const bought = await buy(name, Math.min(count, shelves[keeper] ?? 0));
        shelves[keeper] -= bought;
        return bought;
    };
    f.port.fillVials = async count => {
        const filled = Math.min(count, f.pack.Vial ?? 0);
        f.pack.Vial = (f.pack.Vial ?? 0) - filled;
        f.pack['Vial of water'] = (f.pack['Vial of water'] ?? 0) + filled;
        return filled === count;
    };
    return { ...f, visits };
}

test.each([
    ['Mind rune', 'Aubury', 'Betty'],
    ['Bronze arrow', 'Lowe', 'Hickton']
])('%s uses the alternate supplier for partial, empty, and failed primary purchases', async (item, primary, alternate) => {
    for (const primaryStock of [0, 6, 20]) {
        const f = vialFixture({ [primary]: primaryStock, [alternate]: 100 });
        await provision({ ...plan, needs: [{ item, count: 20, carry: 20, minimum: 1 }] }, f.port);
        expect(f.visits).toEqual(primaryStock < 20 ? [primary, alternate] : [primary]);
        expect(f.pack[item]).toBe(20);
        expect(f.bank[item]).toBe(0);
        expect(f.spent()).toBe(40);
    }
    const f = vialFixture({ [primary]: 100, [alternate]: 100 });
    const buy = f.port.buy;
    f.port.buy = (name, count) => f.visits.at(-1) === primary ? Promise.resolve(count) : buy(name, count);
    await provision({ ...plan, needs: [{ item, count: 20, carry: 20, minimum: 1 }] }, f.port);
    expect(f.visits).toEqual([primary, alternate]);
    expect(f.pack[item]).toBe(20);
    expect(f.spent()).toBe(40);
});

test.each([
    ['Mind rune', 'Aubury', 'Betty'],
    ['Bronze arrow', 'Lowe', 'Hickton']
])('%s falls back when its primary shop cannot be opened', async (item, primary, alternate) => {
    const f = vialFixture({ [alternate]: 100 });
    const shop = f.port.shop;
    f.port.shop = keeper => keeper === primary ? Promise.resolve(false) : shop(keeper);
    await provision({ ...plan, needs: [{ item, count: 20, carry: 20, minimum: 1 }] }, f.port);
    expect(f.visits).toEqual([alternate]);
    expect(f.pack[item]).toBe(20);
});
const vialPlan = (count = 27): ActivityPlan => ({ ...plan, food: undefined, needs: [{ item: 'Vial of water', count }] });

test.each([14, 0])('the watchdog credits a round trip to Jiminua only for banked Guam supplies (%i vials)', async count => {
    const bot = new AccountLeveler();
    bot.bindLog(() => {});
    const { port, bank, pack, worn } = vialFixture({ Jiminua: count });
    delete worn['Bronze sword'];
    Object.assign(bank, { 'Guam leaf': 14, 'Eye of newt': 14 });
    const snapshot = { levels: { herblore: 8 }, stock: port.stock(), bankReady: true,
        quests: { 'Druidic Ritual': true }, target: 70, wilderness: false, now: 1 };
    const brew = methodFor(snapshot, 'herblore', emptyMemory(), () => 0)!;
    expect(brew.id).toBe('make-guam-leaf-potions');
    let now = 1_000_000;
    const booth = { x: 2655, z: 3283, level: 0 };
    let tile = booth;
    port.walk = async destination => { tile = destination; now += 390_000; return true; };
    port.bank = async () => { tile = booth; return true; };
    Object.assign(bot['supplies'], port);
    const previous = Scheduler.active;
    const patches = [
        spyOn(performance, 'now').mockImplementation(() => now),
        spyOn(Date, 'now').mockImplementation(() => now),
        spyOn(reader, 'worldTile').mockImplementation(() => tile),
        spyOn(RandomEvents, 'detect').mockReturnValue(null),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'PotionMaker', description: '', create: () => bot }),
        spyOn(bot['activity'], 'start').mockResolvedValue()
    ];
    try {
        const ctx = new ScriptContext();
        Scheduler.active = ctx;
        Supervisor.resetProgress();
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        const prep = bot['startPlannedActivity'](brew, snapshot);
        if (count) {
            await prep;
            expect(bank['Vial of water']).toBe(14);
            expect(pack).toEqual({});
            expect(bot['phase']).toBe('train');
            now += 145;
            expect(Supervisor.intercept(ctx, bot)).toBeNull();
            now += 10 * 60_000;
        } else {
            await expect(prep).rejects.toBeInstanceOf(SupplyStockError);
        }
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    } finally {
        bot.onStop();
        Scheduler.active = previous;
        for (const patch of patches) patch.mockRestore();
        Supervisor.resetProgress();
    }
});

test.each(['Aemad', 'Sigmund The Merchant'])('Guam shopping resumes at Jiminua after buying two vials from %s and returning to Seers', async keeper => {
    const bot = new AccountLeveler();
    bot.bindLog(() => {});
    const { port, bank, pack, worn, visits } = vialFixture({ [keeper]: 2, Jiminua: 12 });
    delete worn['Bronze sword'];
    Object.assign(bank, { 'Guam leaf': 14, 'Eye of newt': 14 });
    const booth = { x: 2722, z: 3493, level: 0 };
    let tile = booth;
    let now = 1_000_000;
    port.bank = async () => { tile = booth; return true; };
    port.closeBank = async destination => {
        if (destination?.z === 3122) RandomEvents.handling = true;
        return true;
    };
    Object.assign(bot['supplies'], port, { walk: bot['supplies'].walk });
    bot['shoppingChecked'] = true;
    bot['session'].memory.cooldowns['rune-reserves'] = now + 30 * 60_000;
    bot['snapshot'] = () => ({ levels: { herblore: 8 }, stock: port.stock(), bankReady: true,
        quests: { 'Druidic Ritual': true }, target: 70, wilderness: false, now });
    bot['retry'] = methodFor(bot['snapshot'](), 'herblore', emptyMemory(), () => 0);
    const previous = Scheduler.active;
    const outcome = WalkExecutor.lastOutcome;
    const handling = RandomEvents.handling;
    const patches = [
        spyOn(performance, 'now').mockImplementation(() => now),
        spyOn(Date, 'now').mockImplementation(() => now),
        spyOn(reader, 'worldTile').mockImplementation(() => tile),
        spyOn(RandomEvents, 'detect').mockReturnValue(null),
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'PotionMaker', description: '', create: () => bot }),
        spyOn(bot['activity'], 'start').mockResolvedValue(),
        spyOn(WalkExecutor, 'walkTo').mockImplementation(async destination => {
            now += visits.length === 0 ? 60_000 : 510_000;
            tile = destination;
            WalkExecutor.lastOutcome = 'arrived';
            return true;
        })
    ];
    try {
        const ctx = new ScriptContext();
        Scheduler.active = ctx;
        Supervisor.resetProgress();
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        await bot.loop();
        expect(bot['retry']?.id).toBe('make-guam-leaf-potions');
        expect(bot.activeTaskName).toBe('Resuming bank travel after the runtime event');
        expect(tile).toEqual(booth);
        expect(bank['Vial of water']).toBe(2);
        expect(pack).toEqual({ Coins: 356 });
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('random event');
        now += 2000;
        RandomEvents.handling = false;
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        const progress = ctx.lastReportedProgressAt;
        now += 60_000;
        await bot.loop();
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('random event');
        expect(ctx.lastReportedProgressAt).toBe(progress);
        RandomEvents.handling = false;
        bot['supplies'].closeBank = async () => true;
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        await bot.loop();
        expect(visits).toEqual(['Aemad', 'Jatix', 'Sigmund The Merchant', 'Jiminua']);
        expect(bank['Vial of water']).toBe(14);
        expect(bot['phase']).toBe('train');
    } finally {
        bot.onStop();
        RandomEvents.handling = handling;
        WalkExecutor.lastOutcome = outcome;
        Scheduler.active = previous;
        for (const patch of patches) patch.mockRestore();
        Supervisor.resetProgress();
    }
});

test.each(['late', 'reopened', 'missing', 'side still open', 'new session', 'interrupted'])('Guam shopping waits for the Jatix bank close after Aemad fails (%s)', async mode => {
    const { port, bank, pack, worn, visits } = vialFixture({ Jatix: 800 });
    delete worn['Bronze sword'];
    bank['Guam leaf'] = 14;
    bank['Eye of newt'] = 1;
    const brew = methodFor({ levels: { herblore: 12 }, stock: port.stock(), bankReady: true,
        quests: { 'Druidic Ritual': true }, target: 70, wilderness: false, now: 1 }, 'herblore', emptyMemory(), () => 0)!;
    expect(brew.id).toBe('make-guam-leaf-potions');
    let session = Symbol();
    let generation = 0;
    let open = false;
    let elapsed = 0;
    let closes = 0;
    const shop = port.shop;
    port.shop = async keeper => (await shop(keeper)) && keeper !== 'Aemad';
    port.bank = async () => { open = true; return true; };
    port.closeBank = gameSupplyPort(port.log).closeBank;
    port.walk = async () => {
        expect(open).toBe(false);
        expect(generation).toBe(closes);
        return true;
    };
    const spies = [
        spyOn(Game, 'tile').mockReturnValue({ x: 2615, z: 3332, level: 0 }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({
            main: open ? 5292 : -1, side: open || (mode === 'side still open' && closes === 2) ? 5063 : -1, chat: -1
        })),
        spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation })),
        spyOn(EventSignal, 'pending').mockImplementation(() => mode === 'interrupted' && closes === 2),
        spyOn(actions, 'closeModal').mockImplementation(() => {
            open = false;
            if (++closes !== 2) generation++;
            else expect(pack).toEqual({ Coins: 602 });
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async (condition, ms = 6000) => {
            if (condition()) return true;
            elapsed += ms;
            if (mode === 'side still open' || (mode === 'late' && elapsed >= 3600)) generation++;
            if (mode === 'new session') session = Symbol();
            if (mode === 'reopened' || mode === 'new session' || mode === 'interrupted') {
                generation++;
                open = true;
            }
            return condition();
        })
    ];
    try {
        const result = provision(brew, port);
        if (mode === 'late' || mode === 'reopened') {
            await result;
            expect(visits).toEqual(['Aemad', 'Jatix']);
            expect(bank).toMatchObject({ 'Vial of water': 14, 'Eye of newt': 14 });
            expect(closes).toBe(mode === 'late' ? 3 : 4);
        } else {
            await expect(result).rejects.toThrow('Bank did not close before shopping');
            expect(visits).toEqual(['Aemad']);
            expect(closes).toBe(2);
        }
    } finally {
        spies.forEach(spy => spy.mockRestore());
        await Bank.close();
    }
});

test('a sold out Aemad falls back to Jatix and fills his empty vials', async () => {
    const f = vialFixture({ Jatix: 800 });
    await provision(vialPlan(), f.port);
    expect(f.visits).toEqual(['Aemad', 'Jatix']);
    expect(f.bank['Vial of water']).toBe(27);
    expect(f.bank.Vial ?? 0).toBe(0);
});

test.each([0, 1220, 1600])('Guam prep banks six vials from Aemad with a %i ms backpack delay', async delay => {
    const { port, bank, pack, worn, visits, setPrice } = vialFixture({ Aemad: 6, Jatix: 8 });
    delete worn['Bronze sword'];
    setPrice(12);
    Object.assign(bank, { 'Guam leaf': 14, 'Eye of newt': 14 });
    const brew = methodFor({ levels: { herblore: 12 }, stock: port.stock(), bankReady: true,
        quests: { 'Druidic Ritual': true }, target: 70, wilderness: false, now: 1 }, 'herblore', emptyMemory(), () => 0)!;
    expect(brew.id).toBe('make-guam-leaf-potions');
    let elapsed = 0;
    let generation = 1;
    const deposit = port.deposit;
    const game = gameSupplyPort(port.log);
    port.deposit = async options => {
        if (visits.length !== 1) return deposit(options);
        expect(pack).toEqual({ Coins: 305, 'Vial of water': 6 });
        await game.deposit(options);
        expect(pack).toEqual({});
        expect(bank['Vial of water']).toBe(6);
    };
    const patches = [
        spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'modals').mockReturnValue({ main: 5292, side: 5063, chat: -1 }),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => elapsed >= delay),
        spyOn(reader, 'bankSideItems').mockImplementation(() => elapsed < delay ? [] : Object.entries(pack).flatMap(([name, count]) =>
            name === 'Coins' ? [{ name, count, id: 995, slot: 0 }] :
                Array.from({ length: count }, (_, i) => ({ name, count: 1, id: 227, slot: i + 1 }))
        ).map(item => ({ ...item, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] }))),
        spyOn(Execution, 'delayUntil').mockImplementation(async (condition, timeout = 6000) => {
            const deadline = elapsed + timeout;
            do {
                elapsed += 20;
                if (condition()) return true;
            } while (elapsed < deadline);
            return false;
        }),
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            const name = id === 995 ? 'Coins' : 'Vial of water';
            expect([slot, com, op]).toEqual([id === 995 ? 0 : 1, 5064, 4]);
            bank[name] = (bank[name] ?? 0) + pack[name];
            delete pack[name];
            generation++;
            return true;
        })
    ];
    try {
        await provision(brew, port);
        expect(visits).toEqual(['Aemad', 'Jatix']);
        expect(bank['Vial of water']).toBe(14);
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test('an open bank without a backpack cannot confirm an empty inventory', async () => {
    const port = gameSupplyPort(() => {});
    const patches = [
        spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(false),
        spyOn(reader, 'bankSideItems').mockReturnValue([]),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(Input, 'invButton').mockReturnValue(false)
    ];
    try {
        await expect(port.deposit({ retryClosedBank: true })).rejects.toThrow('Bank backpack did not load before deposit');
        expect(Input.invButton).not.toHaveBeenCalled();
    } finally { for (const patch of patches) patch.mockRestore(); }
});

test('partial water stock buys only the remaining deficit from the next source', async () => {
    const f = vialFixture({ Aemad: 5, Jatix: 800 });
    await provision(vialPlan(), f.port);
    expect(f.visits).toEqual(['Aemad', 'Jatix']);
    expect(f.bank['Vial of water']).toBe(27);
    expect(f.spent()).toBe(54);
});

test('banked empty vials are filled before shopping, preserving required empty vials', async () => {
    const f = vialFixture({});
    f.bank.Vial = 56;
    await provision({ ...vialPlan(54), needs: [...vialPlan(54).needs, { item: 'Vial', count: 2 }] }, f.port);
    expect(f.visits).toEqual([]);
    expect(f.bank.Vial).toBe(2);
    expect(f.bank['Vial of water']).toBe(54);
    expect(f.spent()).toBe(0);
});

test('failed filling banks empty vials and tries another water supplier', async () => {
    const f = vialFixture({ Jatix: 800, 'Sigmund The Merchant': 10, Jiminua: 50 });
    f.port.fillVials = async () => false;
    await provision(vialPlan(), f.port);
    expect(f.visits).toEqual(['Aemad', 'Jatix', 'Sigmund The Merchant', 'Jiminua']);
    expect(f.bank.Vial).toBe(27);
    expect(f.bank['Vial of water']).toBe(27);
});

test.each([false, true])('exhausted vial sources are bounded and preserve partial purchases (optional=%s)', async bestEffort => {
    const f = vialFixture({ Aemad: 2 });
    const result = provision(vialPlan(), f.port, undefined, { bestEffort });
    if (bestEffort) await result;
    else await expect(result).rejects.toMatchObject({ name: 'SupplyStockError', items: ['vial of water'] });
    expect(f.visits).toEqual(['Aemad', 'Jatix', 'Sigmund The Merchant', 'Jiminua']);
    expect(f.bank['Vial of water']).toBe(2);
    expect(f.bank.Coins).toBe(9996);
});

test('empty vial needs use alternate empty-vial shops without filling', async () => {
    const f = vialFixture({ 'Sigmund The Merchant': 10 });
    await provision({ ...vialPlan(), needs: [{ item: 'Vial', count: 5 }] }, f.port);
    expect(f.visits).toEqual(['Jatix', 'Sigmund The Merchant']);
    expect(f.bank.Vial).toBe(5);
    expect(f.bank['Vial of water'] ?? 0).toBe(0);
});


test.skipIf(!existsSync('out/collision.lcnav.gz')).each(supplyOffers('Vial of water'))('vial source $keeper is reachable without quest unlocks', offer => {
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const route = finder.findPath({ x: 3185, z: 3436, level: 0 }, offer.tile, {
        state: { ...emptyWorldStateData(), members: true, items: { Coins: 200 }, skills: { agility: 1 }, canSlashWeb: false }, useTeleportCatalog: false
    });
    expect(route.ok).toBe(true);
    if (route.ok) expect(route.waypoints.at(-1)).toMatchObject(offer.tile);
});

test.each(['walk', 'shop'] as const)('a failed vial supplier %s proceeds to the next source', async operation => {
    const f = vialFixture({ Jatix: 800 });
    let calls = 0;
    if (operation === 'walk') f.port.walk = async () => ++calls > 1;
    else {
        const shop = f.port.shop;
        f.port.shop = async keeper => ++calls === 1 ? false : shop(keeper);
    }
    await provision(vialPlan(), f.port);
    expect(f.bank['Vial of water']).toBe(27);
});

test('a lying purchase result does not satisfy vial demand', async () => {
    const f = vialFixture({ Aemad: 500, Jatix: 800 });
    const buy = f.port.buy;
    f.port.buy = (name, count) => name === 'Vial of water' ? Promise.resolve(count) : buy(name, count);
    await provision(vialPlan(), f.port);
    expect(f.bank['Vial of water']).toBe(27);
    expect(f.visits).toEqual(['Aemad', 'Jatix']);
});

test('partial filling counts only water vials before trying the next supplier', async () => {
    const f = vialFixture({ Jatix: 800, 'Sigmund The Merchant': 10, Jiminua: 50 });
    const fill = f.port.fillVials!;
    f.port.fillVials = async () => { await fill(3); return false; };
    await provision(vialPlan(), f.port);
    expect(f.bank['Vial of water']).toBe(27);
    expect(f.bank.Vial).toBe(24);
    expect(f.spent()).toBe(102);
});

test('banked vial filling reserves pack space for travel money and food', async () => {
    const f = vialFixture({});
    f.bank.Vial = 54;
    const fill = f.port.fillVials!;
    const batches: number[] = [];
    f.port.fillVials = async count => {
        batches.push(count);
        expect(f.pack.Coins).toBe(200);
        expect(f.pack.Shrimps).toBe(3);
        expect(count + 4).toBeLessThanOrEqual(28);
        return fill(count);
    };
    await provision({ ...vialPlan(54), food: 'Shrimps' }, f.port);
    expect(batches).toEqual([24, 24, 6]);
    expect(f.bank['Vial of water']).toBe(54);
    expect(f.bank.Shrimps).toBe(30);
    expect(f.bank.Coins).toBe(10000);
});

test('purchasing both empty and water vials never fills the reserved empty supplies', async () => {
    const f = vialFixture({ Jatix: 800 });
    await provision({ ...vialPlan(14), needs: [...vialPlan(14).needs, { item: 'Vial', count: 14 }] }, f.port);
    expect(f.bank['Vial of water']).toBe(14);
    expect(f.bank.Vial).toBe(14);
    expect(f.spent()).toBe(56);
});


test('trades Oziach after Dragon Slayer and answers his platebody offer', async () => {
    let page = 0;
    const option = 'Can I buy a rune plate mail body now please?';
    const quest = spyOn(Quests, 'status').mockReturnValue('inProgress');
    const trade = spyOn(Reach, 'entityOp').mockImplementation(async opts => {
        expect(opts.op).toBe('Trade');
        page = 1;
        return opts.expect() ? 'done' : 'retry';
    });
    const patches = [quest, trade, spyOn(Shop, 'isOpen').mockImplementation(() => page === 3),
        spyOn(ChatDialog, 'isOpen').mockImplementation(() => page === 1 || page === 2),
        spyOn(ChatDialog, 'canContinue').mockImplementation(() => page === 1),
        spyOn(ChatDialog, 'continue').mockImplementation(async () => { page++; return true; }),
        spyOn(ChatDialog, 'options').mockImplementation(() => page === 2 ? [option, 'Thank you.'] : []),
        spyOn(ChatDialog, 'chooseOption').mockImplementation(async selected => { expect(selected).toBe(option); page++; return true; }),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined)];
    try {
        const port = gameSupplyPort(() => {});
        expect(await port.shop('Scavvo')).toBe(false);
        expect(await port.shop('Oziach')).toBe(false);
        expect(trade).not.toHaveBeenCalled();
        quest.mockReturnValue('complete');
        expect(await port.shop('Oziach')).toBe(true);
        expect(trade).toHaveBeenCalledTimes(1);
    } finally {
        for (const patch of patches.reverse()) patch.mockRestore();
    }
});

test('a platelegs plan reuses the worn rune skirt even with platelegs in the bank', async () => {
    const f = fixture();
    f.worn['Rune plateskirt'] = 1;
    f.bank['Rune platelegs'] = 1;
    await provision({ ...plan, needs: [{ item: 'Rune platelegs', count: 1, carry: 1, equip: true }] }, f.port);
    expect(f.worn).toEqual({ 'Rune plateskirt': 1 });
    expect(f.bank['Rune platelegs']).toBe(1);
    expect(f.purchases()).toBe(0);
});

test('buys a post-Dragon Slayer kit at both shops and reuses it on the next run', async () => {
    const coins = 190000;
    const f = fixture(coins);
    f.worn['Rune full helm'] = 1;
    const needs = meleeEquipment({ levels: { attack: 40, defence: 40 }, quests: { 'Dragon Slayer': true },
        stock: { coins, 'rune full helm': 1 }, target: 60, bankReady: true, wilderness: false, now: 0 });
    const shelves: Record<string, Record<string, number>> = {
        Scavvo: { 'Rune longsword': 32000, 'Rune platelegs': 64000 }, Oziach: { 'Rune platebody': 84500 }
    };
    const visits: string[] = [];
    let keeper = '';
    f.port.shop = async name => { keeper = name; visits.push(name); return name in shelves; };
    f.port.shopStock = item => shelves[keeper]?.[item] ? (keeper === 'Oziach' ? 2 : 1) : 0;
    const buy = f.port.buy;
    f.port.buy = (name, count) => { f.setPrice(shelves[keeper][name]); return buy(name, count); };
    await provision({ ...plan, needs }, f.port);
    await provision({ ...plan, needs }, f.port);
    expect(visits).toEqual(['Scavvo', 'Oziach']);
    expect(f.purchases()).toBe(3);
    expect(f.bank.Coins).toBe(9500);
    expect(f.worn).toEqual({ 'Rune longsword': 1, 'Rune platebody': 1, 'Rune platelegs': 1, 'Rune full helm': 1 });
});


test('completing Dragon Slayer after startup triggers a rune shopping trip at the next bank', async () => {
    const bot = new AccountLeveler();
    const f = fixture(250000);
    const quests = { 'Dragon Slayer': false };
    const levels = Object.fromEntries(enabledSkills.map(skill => [skill, 40]));
    Object.assign(bot['supplies'], f.port);
    bot['snapshot'] = () => ({ levels, quests, stock: f.port.stock(), target: 40, bankReady: true, wilderness: false, now: 0 });
    bot['shoppingChecked'] = true;
    await bot['selectAndStart']();
    expect(f.purchases()).toBe(0);
    quests['Dragon Slayer'] = true;
    await bot['selectAndStart']();
    expect(f.purchases()).toBe(3);
    expect(f.bank).toMatchObject({ 'Rune longsword': 1, 'Rune platelegs': 1, 'Rune platebody': 1 });
    await bot['selectAndStart']();
    expect(f.purchases()).toBe(3);
});

test('a sold-out shelf is skipped across shopping runs until its original deadline', async () => {
    const f = fixture();
    const shop = spyOn(f.port, 'shop');
    const walk = spyOn(f.port, 'walk');
    const now = spyOn(Date, 'now').mockReturnValue(100_000);
    const random = spyOn(Math, 'random').mockReturnValue(0.5);
    const shopCooldowns = {};
    const options = { shopCooldowns, bestEffort: true };
    try {
        f.port.shopStock = () => 0;
        await provision(plan, f.port, undefined, options);
        expect(shop).toHaveBeenCalledTimes(1);
        expect(Object.values(shopCooldowns)).toEqual([100_000 + 25 * 60_000]);
        now.mockReturnValue(100_000 + 25 * 60_000 - 1);
        f.port.shopStock = () => 5;
        await expect(provision(plan, f.port, undefined, { shopCooldowns })).rejects.toBeInstanceOf(SupplyStockError);
        expect(walk).toHaveBeenCalledTimes(1);
        expect(f.purchases()).toBe(0);
        random.mockReturnValue(0.9);
        now.mockReturnValue(100_000 + 25 * 60_000);
        await provision(plan, f.port, undefined, { shopCooldowns });
        expect(shop).toHaveBeenCalledTimes(2);
        expect(f.worn['Iron scimitar']).toBe(1);
    } finally { now.mockRestore(); random.mockRestore(); }
});

test('buying the last arrows skips that shelf on the next trip but permits other goods and suppliers', async () => {
    const f = fixture();
    f.setPrice(1);
    const options = { bestEffort: true, shopCooldowns: {} };
    const buys: string[] = [];
    let keeper = '';
    f.port.shop = async name => { keeper = name; return true; };
    f.port.shopStock = name => name === 'Bronze arrow' && keeper === 'Lowe' ? 1 : 5;
    const buy = f.port.buy;
    f.port.buy = (name, count) => { buys.push(keeper + '/' + name); return buy(name, count); };
    const needs = [{ item: 'Bronze arrow', count: 1 }];
    await provision({ ...plan, needs }, f.port, undefined, options);
    await provision({ ...plan, needs: [{ item: 'Bronze arrow', count: 3 }, { item: 'Shortbow', count: 1 }] }, f.port, undefined, options);
    expect(buys).toEqual(['Lowe/Bronze arrow', 'Lowe/Shortbow', 'Hickton/Bronze arrow']);
    expect(f.bank['Bronze arrow']).toBe(3);
});

test('a missing shop inventory update does not start a restock timer', async () => {
    const f = fixture();
    f.port.shopStock = gameSupplyPort(() => {}).shopStock;
    const cooldowns = {};
    const wait = spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());
    try {
        await expect(provision(plan, f.port, undefined, { shopCooldowns: cooldowns })).rejects.toBeInstanceOf(SupplyStockError);
        expect(cooldowns).toEqual({});
    } finally { wait.mockRestore(); }
});

test('the account reloads shelf deadlines and can plan around the first supplier to restock', async () => {
    const bot = new AccountLeveler();
    let saved = '';
    bot['storage'] = () => ({ getItem: () => saved, setItem: (_key, value) => { saved = value; } });
    bot['key'] = () => 'restock-test';
    const clock = spyOn(Date, 'now').mockReturnValue(100_000);
    const random = spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValue(1);
    try {
        const f = vialFixture({});
        await provision({ ...plan, needs: [{ item: 'Bronze arrow', count: 10 }] }, f.port, undefined, {
            bestEffort: true, shopCooldowns: bot['session'].memory.cooldowns
        });
        bot['save']();
        bot['load']();
        expect(Object.values(bot['session'].memory.cooldowns).sort((a, b) => a - b)).toEqual([1_300_000, 1_900_000]);
        expect(bot['snapshot']().unavailableItems).toContain('bronze arrow');
        clock.mockReturnValue(1_300_000);
        bot['load']();
        expect(Object.values(bot['session'].memory.cooldowns)).toEqual([1_900_000]);
        expect(bot['snapshot']().unavailableItems).not.toContain('bronze arrow');
    } finally { random.mockRestore(); clock.mockRestore(); }
});

test.each(['Rune platelegs', 'Rune plateskirt'])('funds the last %s at Scavvo and keeps the travel reserve', async item => {
    const f = fixture(65480);
    f.port.shopStock = () => 1;
    f.setPrice(65280);
    await provision({ ...plan, needs: [{ item, count: 1, carry: 1, equip: true }] }, f.port);
    expect(f.worn[item]).toBe(1);
    expect(f.bank.Coins).toBe(200);
});

test.each(['full', 'refused', 'stalled', 'recovered'])('Ardougne pauses repeated deposits of the same pack (%s)', async outcome => {
    const bot = new AccountLeveler();
    const items = [
        { id: 1275, name: 'Rune pickaxe' },
        { id: 1619, name: 'Uncut ruby' },
        { id: 464, name: 'Strange fruit' }
    ].map((item, slot) => ({ ...item, slot, count: 1, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] }));
    const bank = Array.from({ length: outcome === 'full' ? 288 : 100 }, (_, slot) => ({
        id: slot === 0 ? 1619 : 10000 + slot, name: 'Bank item', count: 1, slot, comId: 5382, ops: []
    }));
    let clicks = 0;
    let generation = 1;
    const stop = spyOn(ScriptRunner, 'fail').mockImplementation(() => {});
    const patches = [
        stop, spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 2655, z: 3283, level: 0 }),
        spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'modals').mockReturnValue({ main: 5292, side: 5063, chat: -1 }),
        spyOn(reader, 'bankSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankItems').mockReturnValue(bank),
        spyOn(reader, 'bankSideItems').mockImplementation(() => items.slice()),
        spyOn(Bank, 'close').mockResolvedValue(true),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(bot['supplies'], 'bank').mockResolvedValue(true),
        spyOn(Input, 'invButton').mockImplementation(() => {
            clicks++;
            if (outcome === 'refused') GameMessages.record("You don't have enough space in your bank account.");
            if (outcome === 'recovered' && clicks > 4) {
                items.shift();
                generation++;
            }
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition())
    ];
    try {
        bot['selectAndStart'] = () => bot['supplies'].deposit({ retryClosedBank: true });
        for (let i = 0; i < 3 && !stop.mock.calls.length; i++) {
            bot['waitingUntil'] = 0;
            await bot.loop();
        }
        if (outcome === 'recovered') {
            expect(items).toHaveLength(0);
            expect(stop).not.toHaveBeenCalled();
        } else {
            expect(stop).toHaveBeenCalledTimes(1);
            expect(stop.mock.calls[0][0]).toContain(outcome === 'full' ? '2 more bank slots' : outcome === 'refused' ? 'space in your bank' : 'Rune pickaxe');
            expect(clicks).toBe(outcome === 'full' ? 0 : outcome === 'refused' ? 1 : 6);
            expect(bot.failureEvidence()).toMatchObject({ bankItemTypes: bank.length, inventory: [[1275, 1], [1619, 1], [464, 1]] });
        }
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

function fullHerbBank(rows: number[][], pack: number[], level: number, worn: boolean, occupied = 288, partialWithdrawals = false) {
    const bot = new AccountLeveler();
    const tile = { x: 2655, z: 3283, level: 0 };
    let open = true;
    let generation = 1;
    const stock = new Map(rows.map(([id, n]) => [id, n]));
    while (stock.size < occupied) stock.set(10000 + stock.size, 1);
    const equipment = worn ? [{ id: 1275, name: 'Rune pickaxe', count: 1, slot: 3, comId: 1688, ops: ['Remove'] }] : [];
    const stacks = new Map<number, number>();
    const notes = new Map<number, number>();
    const names = new Map([[995, 'Coins'], [329, 'Salmon'], [882, 'Bronze arrow'], [1437, 'Rune essence']]);
    for (const id of [145, 147, 149, 157, 159, 161, 229, 315, 333, 373, 379, 440, 453, 1275, 1833, 1835, 1837, 2347, 2353]) names.set(id, itemName(id));
    const carried = () => pack.map((id, slot) => ({
        id, slot, noted: notes.has(id), name: names.get(id) ?? '#' + id, count: stacks.get(id) ?? 1, comId: open ? 5064 : 3214, ops: open ? ['Deposit-All'] : [id === 333 ? 'Eat' : 'Identify']
    }));
    const bank = () => [...stock].map(([id, count], slot) => ({ id, count, slot, name: names.get(id) ?? '#' + id, comId: 5382, ops: [] }));
    const withdrawn: number[] = [];
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue(tile), spyOn(Skills, 'effective').mockReturnValue(level),
        spyOn(Skills, 'level').mockReturnValue(level),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankSideItems').mockImplementation(() => open ? carried() : []),
        spyOn(reader, 'inventory').mockImplementation(carried),
        spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true),
        spyOn(reader, 'bankItems').mockImplementation(bank),
        spyOn(reader, 'equipment').mockReturnValue(equipment),
        spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; }),
        spyOn(bot['supplies'], 'bank').mockImplementation(async () => { open = true; return true; }),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Bank, 'withdrawXById').mockImplementation(async (id, count) => {
            const available = stock.get(id)!;
            if (partialWithdrawals) {
                expect(count).toBeGreaterThan(0);
                expect(count).toBeLessThanOrEqual(available);
            } else expect(count).toBe(id === 147 || id === 159 ? 1 : available);
            expect(pack.length + count).toBeLessThanOrEqual(28);
            withdrawn.push(id);
            if (count === available) stock.delete(id);
            else stock.set(id, available - count);
            pack.push(...Array(count).fill(id));
            generation++;
            return true;
        }),
        spyOn(Input, 'heldOp').mockImplementation((id, slot) => {
            expect(open).toBe(false);
            expect([199, 201, 203, 205, 207, 209, 211, 213, 1533]).toContain(id);
            pack[slot] = id === 1533 ? 1534 : id + 50;
            return true;
        }),
        spyOn(Input, 'invButton').mockImplementation((id, slot, comId) => {
            if (comId === 1688) {
                expect(open).toBe(false);
                const index = equipment.findIndex(item => item.id === id && item.slot === slot);
                expect(index).toBeGreaterThanOrEqual(0);
                const [item] = equipment.splice(index, 1);
                pack.push(id);
                if (item.count > 1) stacks.set(id, item.count);
                return true;
            }
            expect(open).toBe(true);
            const bankId = notes.get(id) ?? id;
            if (!stock.has(bankId) && stock.size === 288) {
                GameMessages.record("You don't have enough space in your bank account.");
                return true;
            }
            stock.set(bankId, (stock.get(bankId) ?? 0) + (stacks.get(id) ?? pack.filter(i => i === id).length));
            stacks.delete(id);
            for (let i = pack.length - 1; i >= 0; i--) if (pack[i] === id) pack.splice(i, 1);
            generation++;
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition())
    ];
    bot['snapshot'] = () => { throw new Error('planning'); };
    return { bot, stock, stacks, notes, equipment, withdrawn, restore() { bot.onStop(); for (const patch of patches) patch.mockRestore(); } };
}

function seersSurplus(rows: number[][], inventory: number[][], occupied: number, level = 70) {
    const pack = inventory.map(([id]) => id);
    const { bot, stock, stacks, notes, equipment, withdrawn, restore } = fullHerbBank(rows, pack, level, true, occupied, true);
    for (const [id, count] of inventory) {
        stacks.set(id, count);
        const base = itemNames[id];
        if (typeof base === 'number') notes.set(id, base);
    }
    for (const [slot, id] of [[1, 1052], [2, 1710], [7, 3105], [9, 2572]]) {
        equipment.push({ id, slot, name: itemName(id), count: 1, comId: 1688, ops: ['Remove'] });
    }
    resetLiveCatalog();
    const catalog = spyOn(reader, 'objCatalog').mockReturnValue(pack.map(id => ({
        id, name: itemName(id), cost: 1, stackable: true, members: false, equippable: false,
        certlink: notes.get(id) ?? -1, certtemplate: notes.has(id) ? 799 : -1
    })));
    const levels = Object.fromEntries(enabledSkills.map(skill => [skill, level]));
    bot['snapshot'] = () => ({ levels, stock: bot['supplies'].stock(), bankReady: true, quests: {}, target: level,
        mode: 'Train skills', supplySeers: true, seersWorld: true, wilderness: false, now: 1 });
    bot['supplies'].closeBank = () => Bank.close();
    bot['travelAndTrain'] = async () => {};
    return { bot, stock, pack, equipment, withdrawn, restore() { catalog.mockRestore(); resetLiveCatalog(); restore(); } };
}

test('Seers surplus prep banks matching notes to make room for herb cleaning and worn gear', async () => {
    const rows = [[995, 139367374], [1052, 5], [1275, 5], [3105, 2], [2572, 10], [213, 2], [263, 9859], [211, 4], [261, 19612],
        [209, 7], [259, 14968], [1601, 12], [1603, 178], [1605, 1572], [1607, 761], [1617, 197], [1619, 779], [1621, 1188],
        [1623, 2417], [2361, 4475], [453, 26567], [451, 152], [2359, 4], [440, 13804], [1975, 462], [1777, 8072], [1515, 3085],
        [1513, 9624], [314, 1212041], [1775, 14111], [1739, 30176]];
    const inventory = [[1616, 151], [1602, 4239], [1604, 952], [1606, 1663], [1608, 1909], [1618, 747], [1620, 2606], [1622, 3457],
        [1624, 9828], [2362, 12901], [454, 177103], [452, 1968], [445, 96003], [2360, 34712], [441, 46961], [1976, 1282],
        [2354, 19947], [2352, 9969], [1778, 664801], [1516, 40349], [1514, 52515], [2358, 30604], [314, 1641287],
        [1776, 40991], [1782, 76014], [1740, 87658]];
    const { bot, stock, pack, equipment, withdrawn, restore } = seersSurplus(rows, inventory, 284);
    try {
        await bot['selectAndStart']();
        expect(bot['session'].plan?.id).toBe('sell-seers-surplus');
        expect(withdrawn).toEqual([213, 211, 209]);
        expect([stock.get(263), stock.get(261), stock.get(259)]).toEqual([9861, 19616, 14975]);
        expect([stock.get(453), stock.get(1615), stock.get(1710), stock.size]).toEqual([203670, 151, 1, 288]);
        expect(pack).toEqual([]);
        expect(equipment).toEqual([]);
    } finally { restore(); }
});

function combineBoostPotions(pack: number[], confirmed: boolean) {
    return spyOn(Input, 'useItemOnItem').mockImplementation((one, from, com, two, to) => {
        expect(com).toBe(3214);
        expect([pack[from], pack[to]]).toEqual([one, two]);
        expect([[149, 147], [161, 159]]).toContainEqual([one, two]);
        pack[from] = one === 149 ? 145 : 157;
        if (confirmed) pack[to] = 229;
        return true;
    });
}

test.each(['ready', 'low level', 'oversized', 'reserved', 'unconfirmed'])('Seers surplus with seven new stacks and a worn glory (%s)', async scenario => {
    const rows = [[995, 139367374], [1052, 5], [1275, 5], [3105, 2], [2572, 10], [1704, 9], [1712, 53], [453, 203670],
        [383, 2397], [377, 546], [385, 37603], [379, 39997], [892, 1188], [890, 6773], [560, 30478], [558, 46091],
        [562, 87464], [561, 22176], [556, 77957], [557, 62088], [555, 85976], [554, 335868], [1436, 93873], [888, 18380],
        [886, 69756], [884, 95843], [882, 101455], [53, 268593], [2970, 8189], [199, scenario === 'oversized' ? 31 : 30], [201, 21], [203, 11],
        [207, 11], [209, 7], [211, 4], [249, 55774], [251, 52583], [253, 38609], [257, 22939], [259, 14968], [261, 19612],
        [145, 4157], [147, 17], [149, 7], [157, 3295], [159, 19], [161, 8], [229, 12668]];
    const inventory = [[242, 10332], [244, 3912], [384, 150000], [378, 50000], [386, 50000], [380, 90000], [52, 157235],
        [892, 55760], [890, 10811], [560, 187284], [558, 222316], [562, 123821], [561, 165383], [556, 164627],
        [557, 308628], [555, 464704], [554, 230527], [1437, 955948], [888, 22095], [886, 106288], [884, 98101],
        [882, 101930], [44, 18130], [43, 32797], [53, 15252], [39, 61812], [41, 10086], [2971, 23791]];
    const { bot, stock, pack, equipment, withdrawn, restore } = seersSurplus(rows, inventory, 288, scenario === 'low level' ? 47 : 70);
    if (scenario === 'reserved') bot['pendingPlans'] = [{ ...plan, needs: [{ item: 'Super strength(1)', count: 1 }] }];
    const combine = combineBoostPotions(pack, scenario !== 'unconfirmed');
    try {
        const prep = bot['selectAndStart']();
        if (scenario === 'unconfirmed') {
            await expect(prep).rejects.toThrow('Could not confirm');
            expect(combine).toHaveBeenCalledTimes(1);
            return;
        }
        if (scenario !== 'ready') {
            await expect(prep).rejects.toThrow('Free 7 more bank slots to deposit the inventory');
            expect(withdrawn).toEqual([]);
            expect(pack).toEqual(inventory.map(([id]) => id));
            return;
        }
        await prep;
        expect(bot['session'].plan?.id).toBe('sell-seers-surplus');
        expect([stock.size, stock.get(1710), stock.get(1436), stock.get(2970)]).toEqual([288, 1, 1049821, 31980]);
        expect([241, 243, 52, 44, 43, 39, 41].map(id => stock.get(id))).toEqual([10332, 3912, 157235, 18130, 32797, 61812, 10086]);
        expect([249, 251, 253, 257, 259, 261].map(id => stock.get(id))).toEqual([55804, 52604, 38620, 22950, 14975, 19616]);
        expect([145, 147, 149, 157, 159, 161, 229].map(id => stock.get(id) ?? 0)).toEqual([4164, 10, 0, 3303, 11, 0, 12683]);
        expect(pack).toEqual([]);
        expect(equipment).toEqual([]);
    } finally { combine.mockRestore(); restore(); }
});

function desertClothes(port: SupplyPort, pack: number[], equipment: InvItemSnapshot[], unconfirmed = false) {
    const outfit = [1833, 1835, 1837];
    const clothes = outfit.map((id, i) => ({ id, name: itemName(id), slot: [4, 7, 10][i], count: 1, comId: 1688, ops: ['Remove'] }));
    if (!pack.length) equipment.push(...clothes);
    port.closeBank = () => Bank.close();
    port.equip = async name => {
        const piece = clothes.find(item => item.name === name)!;
        expect(Bank.isOpen()).toBe(false);
        expect(pack).toContain(piece.id);
        if (unconfirmed) return true;
        pack.splice(pack.indexOf(piece.id), 1);
        equipment.push(piece);
        return true;
    };
}

function shantayWithdrawals(stock: Map<number, number>, stacks: Map<number, number>, pack: number[]) {
    return spyOn(Bank, 'withdrawX').mockImplementation(async (name, count) => {
        const id = [1275, 315, 373, 379, 995, 2347].find(id => itemName(id) === name)!;
        const left = stock.get(id)! - count;
        expect(left).toBeGreaterThanOrEqual(0);
        if (left) stock.set(id, left);
        else stock.delete(id);
        if (id === 995) stacks.set(id, count);
        pack.push(...Array(id === 995 ? 1 : count).fill(id));
        return true;
    });
}

test.each(['worn', 'in pack', 'room'])('agility only takes the Wilderness route after banking desert clothes (%s)', async scenario => {
    const outfit = [1833, 1835, 1837];
    const pack = scenario === 'in pack' ? [...outfit] : [];
    const rows = [[995, 866377], [373, 20], [379, 41], [215, 450], [2485, 337], [217, 349]];
    const room = scenario === 'room';
    const { bot, stock, stacks, equipment, restore } = fullHerbBank(rows, pack, 70, false, room ? 285 : 287);
    const port = bot['supplies'];
    desertClothes(port, pack, equipment);
    const withdraw = shantayWithdrawals(stock, stacks, pack);
    const registry = spyOn(ScriptRegistry, 'get').mockImplementation(name => ({ name, description: '', create: () => bot }));
    const trips: string[] = [];
    bot['travelAndTrain'] = async (_, meta) => { trips.push(meta.name); };
    try {
        const snapshot = { levels: { agility: 40 }, stock: port.stock(), bankReady: true, quests: {}, target: 70,
            mode: 'Train skills', wilderness: true, now: 1 };
        const order = methodFor(snapshot, 'agility', emptyMemory(), () => 0)!;
        expect(order).toMatchObject({ id: 'edgeville-monkey-bars', wilderness: true });
        await bot['startPlannedActivity'](order, snapshot);
        const script = room ? 'EdgevilleMonkeyBars' : 'BrimhavenAgility';
        expect(trips).toEqual([script]);
        expect(bot['session'].plan).toMatchObject({ script, objective: 'agility' });
        expect(!!bot['session'].plan?.wilderness).toBe(room);
        expect(equipment.map(item => item.id)).toEqual(room ? [] : outfit);
        expect(outfit.filter(id => stock.has(id))).toEqual(room ? outfit : []);
        expect(pack).toEqual([...Array(12).fill(379), 995]);
        expect(stacks.get(995)).toBe(room ? 200 : 260);
    } finally { registry.mockRestore(); withdraw.mockRestore(); restore(); }
});

test.each(['worn', 'in pack'])('Al Kharid steel prep keeps desert clothes equipped with one bank slot free (%s)', async scenario => {
    const outfit = [1833, 1835, 1837];
    const pack = scenario === 'worn' ? [] : [...outfit];
    const rows = [[995, 866377], [373, 20], [440, 4151], [453, 543], [2353, 12], [215, 450], [2485, 337], [217, 349]];
    const { bot, stock, equipment, stacks, restore } = fullHerbBank(rows, pack, 70, false, 287);
    const port = bot['supplies'];
    desertClothes(port, pack, equipment);
    const withdraw = shantayWithdrawals(stock, stacks, pack);
    try {
        const order = producer({
            levels: { smithing: 60 }, stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
        }, 'smithing', { item: 'Steel bar', count: 25 }, emptyMemory(), () => 0)!;
        expect(order).toMatchObject({ id: 'smelt-steel', label: 'smelt steel at Al Kharid' });
        await provision(order, port, undefined, { allowHerbCleaning: true });
        expect(equipment.map(item => item.id)).toEqual(outfit);
        expect(pack).toEqual([...Array(12).fill(373), 995]);
        expect(stacks.get(995)).toBe(200);
        expect([stock.size, stock.get(440), stock.get(453), stock.get(2353)]).toEqual([287, 4151, 543, 12]);
    } finally { withdraw.mockRestore(); restore(); }
});

test('Shantay steel bar restock keeps desert clothes on through smithing prep', async () => {
    const pack = [1275, 1833, 1835, 1837];
    const rows = [[995, 866377], [2347, 2], [2353, 12], [215, 450], [2485, 337], [217, 349]];
    const { bot, stock, equipment, stacks, restore } = fullHerbBank(rows, pack, 70, false, 286);
    const port = bot['supplies'];
    desertClothes(port, pack, equipment);
    const trade = spyOn(market, 'buyMarketItem').mockImplementation(async ({ id, quantity }) => {
        expect([id, quantity]).toEqual([2353, 1000]);
        expect(pack).toEqual([]);
        expect(stock.get(1275)).toBe(1);
        stacks.set(id, quantity);
        pack.push(id);
        return 'bought';
    });
    const withdraw = shantayWithdrawals(stock, stacks, pack);
    try {
        const snapshot = { levels: { smithing: 60 }, stock: port.stock(), bankReady: true, quests: {}, target: 70,
            mode: 'Train skills', wilderness: false, now: 1, marketItem: () => 2353 };
        const order = methodFor(snapshot, 'smithing', emptyMemory(), () => 0)!;
        const decision = resolveActivity(snapshot, order, emptyMemory(), () => 0);
        expect(decision).toMatchObject({ kind: 'activity', plan: { id: 'seers-market-2353' } });
        await bot['enactDecision'](decision, snapshot);
        expect(trade).toHaveBeenCalledTimes(1);
        expect([stock.size, stock.get(2353)]).toEqual([287, 1012]);
        await provision(order, port);
        expect(pack).toEqual([2347, 995]);
        expect(stacks.get(995)).toBe(200);
        expect(equipment.map(item => item.id)).toEqual([1833, 1835, 1837]);
    } finally { withdraw.mockRestore(); trade.mockRestore(); restore(); }
});

test.each(['worn', 'in pack', 'room', 'wilderness', 'camp', 'unconfirmed', 'full'])('Shantay mining with desert clothes (%s)', async scenario => {
    const outfit = [1833, 1835, 1837];
    const pack = ['in pack', 'unconfirmed', 'full'].includes(scenario) ? [1275, ...outfit] : [];
    const rows = [[995, 866377], [373, 20], [453, 543], [215, 450], [2485, 337], [217, 349]];
    const occupied = scenario === 'room' ? 284 : scenario === 'full' ? 288 : 286;
    const { bot, stock, equipment, stacks, restore } = fullHerbBank(rows, pack, 70, !pack.length, occupied);
    const port = bot['supplies'];
    desertClothes(port, pack, equipment, scenario === 'unconfirmed');
    const withdraw = shantayWithdrawals(stock, stacks, pack);
    try {
        const prep = provision({
            id: 'mine-coal-edgeville-dungeon-mine', objective: 'smithing', script: 'Miner', label: 'mine coal at Edgeville Dungeon Mine',
            settings: { location: scenario === 'camp' ? 'Desert Mining Camp' : 'Edgeville Dungeon Mine', rocks: ['Coal'], bank: true },
            wilderness: scenario === 'wilderness',
            needs: [{ item: 'Rune pickaxe', count: 1, carry: 1 }, { item: 'Swordfish', count: 4, carry: 4 }, { item: 'Coins', count: 200, carry: 200 }]
        }, port, undefined, { allowHerbCleaning: true });
        if (scenario === 'unconfirmed' || scenario === 'full') {
            await expect(prep).rejects.toThrow(scenario === 'full' ? 'Free 4 more bank slots' : 'Could not wear Desert shirt');
            expect(pack).toEqual([1275, ...outfit]);
            expect(withdraw).not.toHaveBeenCalled();
            return;
        }
        if (scenario === 'wilderness' || scenario === 'camp') {
            await expect(prep).rejects.toThrow('Free 2 more bank slots to deposit the inventory');
            expect(withdraw).not.toHaveBeenCalled();
            return;
        }
        await prep;
        expect(pack).toEqual([1275, 373, 373, 373, 373, 995]);
        expect(stacks.get(995)).toBe(200);
        expect(equipment.map(item => item.id)).toEqual(scenario === 'room' ? [] : outfit);
        expect(outfit.filter(id => stock.has(id))).toEqual(scenario === 'room' ? outfit : []);
        expect([stock.get(995), stock.get(373), stock.has(1275)]).toEqual([866177, 16, false]);
    } finally { withdraw.mockRestore(); restore(); }
});

test.each([
    { level: 20, allowHerbCleaning: true, recover: true },
    { level: 19, allowHerbCleaning: true, recover: false },
    { level: 20, allowHerbCleaning: false, recover: false }
])('Yanille soldiers rechecks bank room after removing ranged gear %j', async ({ level, allowHerbCleaning, recover }) => {
    const pack = [205];
    const rows = [[882, 34], [201, 17], [251, 259], [255, 640]];
    const { bot, stock, equipment, stacks, withdrawn, restore } = fullHerbBank(rows, pack, level, false, 285);
    const gear = [
        { id: 861, name: 'Magic shortbow', slot: 3 }, { id: 1135, name: 'Dragonhide body', slot: 4 },
        { id: 1099, name: 'Dragonhide chaps', slot: 7 }, { id: 1065, name: 'Dragon vambraces', slot: 9 },
        { id: 882, name: 'Bronze arrow', slot: 13 }
    ];
    equipment.push(...gear.map(item => ({ ...item, count: item.id === 882 ? 203 : 1, comId: 1688, ops: ['Remove'] })));
    const port = bot['supplies'];
    port.closeBank = () => Bank.close();
    try {
        await expect(bot['selectAndStart']()).rejects.toThrow('planning');
        expect(withdrawn).toEqual([]);
        const needs = gear.map(({ id, name }) => ({ item: name, id, count: id === 882 ? 237 : 1 }));
        const prep = provision({ ...plan, id: 'yanille-soldiers', objective: 'ranged', needs }, port, undefined, { allowHerbCleaning });
        if (!recover) {
            await expect(prep).rejects.toThrow('Free 2 more bank slots to deposit the inventory');
            expect([stock.size, stock.get(882), stacks.get(882)]).toEqual([286, 34, 203]);
            expect(pack).toEqual(gear.map(item => item.id));
            expect(withdrawn).toEqual([]);
            return;
        }
        await prep;
        expect(withdrawn).toEqual([205, 201]);
        expect([stock.size, stock.get(255), stock.get(251)]).toEqual([288, 641, 276]);
        expect(gear.map(item => stock.get(item.id))).toEqual([1, 1, 1, 1, 237]);
        expect(pack).toEqual([]);
    } finally { restore(); }
});

function loweShop(port: SupplyPort, stock: Map<number, number>, stacks: Map<number, number>, pack: number[], available: number) {
    const withdraw = spyOn(Bank, 'withdrawX').mockImplementation(async (name, count) => {
        const id = name === 'Coins' ? 995 : name === 'Salmon' ? 329 : 882;
        const left = stock.get(id)! - count;
        if (left) stock.set(id, left);
        else stock.delete(id);
        if (id !== 329) stacks.set(id, count);
        pack.push(...Array(id === 329 ? count : 1).fill(id));
        return true;
    });
    port.closeBank = () => Bank.close();
    port.walk = async () => true;
    port.shop = async keeper => keeper === 'Lowe';
    port.shopStock = () => available;
    port.buy = async (_, count) => {
        stacks.set(995, stacks.get(995)! - count * 6);
        stacks.set(882, count);
        pack.push(882);
        return count;
    };
    port.closeShop = async () => {};
    return withdraw;
}

test.each([
    { mode: 'Train skills', level: 3, supplierOnly: false, recover: true },
    { mode: 'Train skills', level: 2, supplierOnly: false, recover: false },
    { mode: 'Train skills', level: 3, supplierOnly: true, recover: false },
    { mode: 'Hard clue farming', level: 3, supplierOnly: false, recover: false }
])('Lowe partial arrow purchase at a full bank %j', async ({ mode, level, supplierOnly, recover }) => {
    const rows = [[995, 911531], [329, 710], [199, 15], [249, 28], [201, 17], [251, 259]];
    const pack: number[] = [];
    const { bot, stock, stacks, withdrawn, restore } = fullHerbBank(rows, pack, level, false);
    const port = bot['supplies'];
    const registry = spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'AutoFighter', description: '', create: () => bot });
    bot['travelAndTrain'] = async () => {};
    bot['session'].memory.cooldowns['shop-stock:Hickton:Bronze arrow'] = Date.now() + 60000;
    const withdraw = loweShop(port, stock, stacks, pack, 286);
    const ranged = { ...plan, id: 'varrock-palace-upper-guards', objective: 'ranged', food: 'Salmon', settings: {},
        needs: [{ item: 'Bronze arrow', count: 300, minimum: 1 }] };
    try {
        const prep = bot['startPlannedActivity'](ranged, { mode, supplierOnly, levels: { herblore: level }, stock: port.stock(),
            bankReady: true, quests: {}, target: 70, wilderness: false, now: 1 });
        if (!recover) {
            await expect(prep).rejects.toThrow('Free 1 more bank slot to deposit the inventory');
            expect(withdrawn).toEqual([]);
            expect(pack).toEqual([329, 329, 329, 995, 882]);
            expect([stacks.get(995), stacks.get(882)]).toEqual([284, 286]);
            return;
        }
        await prep;
        expect(withdrawn).toEqual([199]);
        expect([stock.has(199), stock.get(249), stock.get(201)]).toEqual([false, 43, 17]);
        expect([stock.get(995), stock.get(329), stock.get(882), stock.size]).toEqual([909815, 710, 286, 288]);
        expect(pack).toEqual([]);
        expect(ranged.settings).toMatchObject({ ammoWithdraw: 286 });
    } finally { withdraw.mockRestore(); registry.mockRestore(); restore(); }
});

test.each(['full', 'free slot', 'mergeable herbs', 'oversized herbs', 'banked arrows'])('Falador guards only buy ammunition that can be banked (%s)', async scenario => {
    const rows = [[995, 889953], [329, 708], [249, 44], [1534, 5], [215, 449], [2485, 337], [217, 349]];
    if (scenario === 'mergeable herbs') rows.push([199, 27]);
    if (scenario === 'oversized herbs') rows.push([199, 28]);
    if (scenario === 'banked arrows') rows.push([882, 10]);
    const pack: number[] = [];
    const { bot, stock, stacks, withdrawn, restore } = fullHerbBank(rows, pack, 70, false, scenario === 'free slot' ? 287 : 288);
    const port = bot['supplies'];
    const withdraw = loweShop(port, stock, stacks, pack, 68);
    let equipped = 0;
    port.equip = async () => { equipped = stacks.get(882)!; pack.splice(pack.indexOf(882), 1); return true; };
    port.worn = () => equipped;
    const ranged = { ...plan, id: 'falador-north-guards', objective: 'ranged', food: 'Salmon', settings: { combatStyle: 'range' },
        needs: [{ item: 'Bronze arrow', count: 300, carry: 300, equip: true, minimum: 1 }] };
    const shopCooldowns = { 'shop-stock:Hickton:Bronze arrow': Date.now() + 60000 };
    try {
        const prep = () => provision(ranged, port, undefined, { allowHerbCleaning: true, shopCooldowns });
        if (scenario === 'full' || scenario === 'oversized herbs') {
            bot['selectAndStart'] = prep;
            await bot.loop();
            expect(bot['temporarilyUnavailable'].get('bronze arrow')).toBeGreaterThan(Date.now());
            expect(bot['actions'].current).toContain('No bank slot for Bronze arrow');
            expect(bot['actions'].current).not.toContain('shop restocks');
            expect(withdraw).not.toHaveBeenCalled();
            expect([stock.get(995), stock.get(329), stock.size]).toEqual([889953, 708, 288]);
        } else {
            await prep();
            expect(equipped).toBe(scenario === 'banked arrows' ? 78 : 68);
            expect(ranged.settings).toMatchObject({ ammoWithdraw: equipped });
            expect([stock.get(995), stock.get(329)]).toEqual([889545, 708]);
        }
        expect(withdrawn).toEqual(scenario === 'mergeable herbs' ? [199] : []);
        expect(pack).toEqual([]);
    } finally { withdraw.mockRestore(); restore(); }
});

test.each([
    { level: 54, worn: true }, { level: 54, worn: false }, { level: 3, worn: false }, { level: 1, worn: false }
])('a 288-slot bank makes room for the pickaxe and ruby by identifying herbs %j', async ({ level, worn }) => {
    const rows = [[464, 78], [199, 15], [249, 28], [211, 6], [261, 686], [213, 2], [263, 551], [205, 1]];
    const pack = worn ? [1619, 464] : [1275, 1619, 464];
    const { bot, stock, withdrawn, restore } = fullHerbBank(rows, pack, level, worn);
    try {
        await expect(bot['selectAndStart']()).rejects.toThrow('planning');
        if (level === 54) {
            expect(withdrawn).toEqual([213, 211]);
            expect([stock.get(263), stock.get(261), stock.get(464)]).toEqual([553, 692, 79]);
            expect([stock.get(1275), stock.get(1619), stock.size]).toEqual(worn ? [undefined, 1, 287] : [1, 1, 288]);
            expect(pack).toEqual([]);
        } else {
            expect(withdrawn).toEqual([]);
            expect(pack).toEqual([1275, 1619, 464]);
        }
    } finally { restore(); }
});

test.each(['ready', 'no replacement', 'two trout', 'already banked', 'unconfirmed'])('Brimhaven Trout restock with one slot for the uncut ruby (%s)', async scenario => {
    const rows = [[995, 853047], [563, 3117], [555, 4217], [464, 93], [2996, 261], [145, 869], [147, 3], [157, 97], [159, 1],
        [229, 4], [215, 450], [2485, 337], [217, 349], [329, 3], [379, 5]];
    if (scenario !== 'no replacement') rows.push([373, 20], [315, 400]);
    const pack = [995, 563, 555, 333, 1619, 464, 2996];
    if (scenario === 'two trout') pack.push(333);
    if (scenario === 'already banked') rows.push([333, 1]);
    const { bot, stock, stacks, equipment, restore } = fullHerbBank(rows, pack, 70, false, scenario === 'already banked' ? 288 : 287);
    const port = bot['supplies'];
    desertClothes(port, [], equipment);
    const withdraw = shantayWithdrawals(stock, stacks, pack);
    for (const [id, count] of [[995, 260], [563, 2], [555, 2], [2996, 8]]) stacks.set(id, count);
    const eat = spyOn(Input, 'heldOp').mockImplementation((id, slot) => {
        expect(Bank.isOpen()).toBe(false);
        expect([id, pack[slot]]).toEqual([333, 333]);
        if (scenario !== 'unconfirmed') pack.splice(slot, 1);
        return true;
    });
    const trade = spyOn(market, 'buyMarketItem').mockResolvedValue('bought');
    try {
        const snapshot = { levels: { agility: 40 }, stock: { ...port.stock(), trout: (stock.get(333) ?? 0) + port.held('Trout') },
            bankReady: true, quests: {}, target: 70, mode: 'Train skills', wilderness: false, now: 1, marketItem: () => 333 };
        const retry = methodFor({ ...snapshot, stock: { trout: 24 } }, 'agility', emptyMemory(), () => 0)!;
        const decision = resolveActivity(snapshot, retry, emptyMemory(), () => 0);
        expect(decision).toMatchObject({ plan: { id: 'seers-market-333', output: { count: 1000 } } });
        const restock = bot['enactDecision'](decision, snapshot);
        if (scenario === 'ready') {
            await restock;
            expect([stock.size, stock.get(1619), stock.has(333), stock.get(2996), stock.get(464)]).toEqual([288, 1, false, 269, 94]);
            expect([stock.get(995), stock.get(563), stock.get(555)]).toEqual([853307, 3119, 4219]);
            expect(pack).toEqual([]);
            expect(bot['session'].memory.cooldowns[market.MARKET_PREFIX + 333]).toBeGreaterThan(Date.now());
            const fresh = { ...snapshot, stock: port.stock() };
            const course = methodFor(fresh, 'agility', emptyMemory(), () => 0)!;
            expect(resolveActivity(fresh, course, emptyMemory(), () => 0)).toMatchObject({ plan: { script: 'BrimhavenAgility', food: 'Shrimps' } });
            await provision(course, port);
            expect(pack).toEqual([...Array(12).fill(315), 995]);
            expect(stacks.get(995)).toBe(260);
        } else {
            await expect(restock).rejects.toThrow('Free 1 more bank slot');
            expect(pack).toContain(333);
            expect(stock.size).toBe(scenario === 'already banked' ? 288 : 287);
        }
        expect(eat).toHaveBeenCalledTimes(['ready', 'unconfirmed'].includes(scenario) ? 1 : 0);
        expect(equipment.map(item => item.id)).toEqual([1833, 1835, 1837]);
        expect(trade).not.toHaveBeenCalled();
    } finally { trade.mockRestore(); eat.mockRestore(); withdraw.mockRestore(); restore(); }
});

test.each(['both pairs', 'reserved', 'singletons', 'no vial stack', 'hard clues', 'unconfirmed'])('Seers Market makes room for bronze arrows and a red body with partial potions: %s', async scenario => {
    const attackTwos = scenario === 'singletons' ? 1 : 4;
    const rows = [[995, 887953], [329, 705], [145, 868], [147, attackTwos], [149, 1], [157, 96], [159, 2], [161, 1],
        [1534, 5], [215, 449], [2485, 337], [217, 349]];
    if (scenario !== 'no vial stack') rows.push([229, 2]);
    const pack = [329, 329, 329, 995, 882];
    const { bot, stock, stacks, withdrawn, restore } = fullHerbBank(rows, pack, 70, false);
    stacks.set(995, 1592);
    stacks.set(882, 68);
    const combine = combineBoostPotions(pack, scenario !== 'unconfirmed');
    const trade = spyOn(market, 'buyMarketItem').mockImplementation(async ({ id }) => {
        expect(pack).toEqual([]);
        expect(stock.size).toBe(287);
        pack.push(id);
        return 'bought';
    });
    bot['supplies'].closeBank = () => Bank.close();
    const queue = scenario === 'reserved' ? [{ ...plan, needs: [{ item: 'Super strength(1)', count: 1 }] }] : [];
    try {
        const purchase = bot['buyMarketSupply']({
            levels: { herblore: 70 }, stock: { coins: 889545 }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1,
            mode: scenario === 'hard clues' ? 'Hard clue farming' : 'Train skills'
        }, { item: 'Red dragonhide body', id: 2501, count: 1 }, 10000, queue);
        if (scenario === 'no vial stack' || scenario === 'hard clues' || scenario === 'unconfirmed') {
            await expect(purchase).rejects.toThrow(scenario === 'unconfirmed' ? 'Could not confirm' : 'Free 1 more bank slot');
            expect(combine).toHaveBeenCalledTimes(scenario === 'unconfirmed' ? 1 : 0);
            if (scenario !== 'unconfirmed') expect(withdrawn).toEqual([]);
            expect(trade).not.toHaveBeenCalled();
            return;
        }
        const bought = scenario !== 'reserved';
        const both = scenario === 'both pairs';
        expect(await purchase).toBe(bought);
        expect(trade).toHaveBeenCalledTimes(bought ? 1 : 0);
        expect([stock.get(995), stock.get(329), stock.get(882), stock.size]).toEqual([889545, 708, 68, 288]);
        expect([stock.get(145), stock.get(147) ?? 0, stock.has(149)]).toEqual([869, attackTwos - 1, false]);
        expect([stock.get(157), stock.get(159), stock.has(161)]).toEqual(both ? [97, 1, false] : [96, 2, true]);
        expect([stock.get(229), stock.has(2501)]).toEqual([both ? 4 : 3, bought]);
        expect(pack).toEqual([]);
    } finally { trade.mockRestore(); combine.mockRestore(); restore(); }
});

test.each(['new body', 'rune restock', 'unfinished quest', 'low level', 'hard clues', 'supplier'])('Seers Market at a full bank with bronze arrows and Rogues purse: %s', async scenario => {
    const rows = [[995, 902549], [373, 25], [561, 2], [1533, 1], [1534, 4], [215, 449], [2485, 337], [217, 349]];
    const restock = scenario === 'rune restock';
    const need = restock ? { item: 'Nature rune', id: 561, count: 1000 } : { item: 'Red dragonhide body', id: 2501, count: 1 };
    const pack = [373, 373, 373, 995, 882];
    const level = scenario === 'low level' ? 2 : 3;
    const { bot, stock, stacks, withdrawn, restore } = fullHerbBank(rows, pack, level, false);
    stacks.set(995, 986);
    stacks.set(882, 169);
    const complete = scenario !== 'unfinished quest';
    const quest = spyOn(Quests, 'status').mockReturnValue(complete ? 'complete' : 'inProgress');
    const trade = spyOn(market, 'buyMarketItem').mockImplementation(async ({ id, quantity }) => {
        expect(pack).toEqual([]);
        stacks.set(id, quantity);
        pack.push(id);
        return 'bought';
    });
    bot['supplies'].closeBank = () => Bank.close();
    try {
        const purchase = bot['buyMarketSupply']({
            levels: { herblore: level }, stock: { coins: 903535 }, bankReady: true, quests: { 'Jungle Potion': complete }, target: 70, wilderness: false, now: 1,
            mode: scenario === 'hard clues' ? 'Hard clue farming' : 'Train skills', supplierOnly: scenario === 'supplier'
        }, need, 10000);
        if (!restock && scenario !== 'new body') {
            await expect(purchase).rejects.toThrow('Free 1 more bank slot to deposit the inventory');
            expect(withdrawn).toEqual([]);
            expect(pack).toEqual([373, 373, 373, 995, 882]);
            expect(trade).not.toHaveBeenCalled();
            return;
        }
        expect(await purchase).toBe(restock);
        expect(withdrawn).toEqual([1533]);
        expect([stock.has(1533), stock.get(1534), stock.get(373), stock.get(995), stock.get(882)]).toEqual([false, 5, 28, 903535, 169]);
        expect(stock.size).toBe(288);
        expect(pack).toEqual([]);
        if (restock) expect(stock.get(561)).toBe(1002);
        else {
            expect(trade).not.toHaveBeenCalled();
            expect(bot['session'].memory.cooldowns[market.MARKET_PREFIX + 2501]).toBeGreaterThan(Date.now());
        }
    } finally { trade.mockRestore(); quest.mockRestore(); restore(); }
});

test.each([25, 20, 11])('Seers Market makes room for emeralds and a purchase when the herbs fit after banking ore at Herblore %i', async level => {
    const rows = [[995, 923761], [440, 4844], [199, 15], [249, 28], [201, 17], [251, 259],
        [203, 13], [253, 208], [205, 8], [255, 631], [207, 8], [257, 6]];
    const pack = [440, 440, 440, 440, 440, 1621, 440, 440, 440, 440, 440, 440, 440, 440, 440, 1621, 1621];
    const { bot, stock, withdrawn, restore } = fullHerbBank(rows, pack, level, true);
    const trade = spyOn(market, 'buyMarketItem').mockImplementation(async ({ id }) => {
        expect(pack).toEqual([]);
        expect(stock.size).toBe(287);
        pack.push(id);
        return 'bought';
    });
    try {
        await expect(bot['selectAndStart']()).rejects.toThrow('planning');
        bot['supplies'].closeBank = () => Bank.close();
        const purchase = bot['buyMarketSupply']({
            levels: { herblore: level }, stock: { coins: 923761 }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
        }, { item: 'Blue dragonhide body', id: 2499, count: 1 }, 10000);
        if (level === 11) {
            await expect(purchase).rejects.toThrow('Free 1 more bank slot to deposit the inventory');
            expect(trade).not.toHaveBeenCalled();
            expect(withdrawn).toEqual([]);
            expect(stock.get(440)).toBe(4844);
            return;
        }
        expect(await purchase).toBe(true);
        expect(withdrawn).toEqual(level === 25 ? [205, 207] : [205, 203]);
        expect([stock.get(253), stock.get(255), stock.get(257)]).toEqual(level === 25 ? [208, 639, 14] : [221, 639, 6]);
        expect([stock.get(440), stock.get(1621), stock.get(2499), stock.size]).toEqual([4858, 3, 1, 288]);
        expect(pack).toEqual([]);
    } finally { trade.mockRestore(); restore(); }
});

test.each([25, 11])('Nature rune restock rechecks room for three emeralds after reopening a full bank at Herblore %i', async level => {
    const rows = [[995, 923761], [561, 132], [440, 4858], [199, 15], [249, 28], [201, 17], [251, 259],
        [203, 13], [253, 208], [205, 8], [255, 631], [207, 8], [257, 6]];
    const pack = [1621, 1621, 1621];
    const { bot, stock, withdrawn, restore } = fullHerbBank(rows, pack, level, true);
    const trade = spyOn(market, 'buyMarketItem').mockImplementation(async () => {
        expect(stock.get(1621)).toBe(3);
        expect(pack).toEqual([]);
        pack.push(561);
        return 'bought';
    });
    try {
        await Bank.close();
        bot['supplies'].closeBank = () => Bank.close();
        const purchase = bot['buyMarketSupply']({
            levels: { herblore: level }, stock: { coins: 923761 }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1, mode: 'Train skills'
        }, { item: 'Nature rune', id: 561, count: 1000 }, 10000);
        if (level === 11) {
            await expect(purchase).rejects.toThrow('Free 1 more bank slot to deposit the inventory');
            expect(Input.invButton).not.toHaveBeenCalled();
            expect(trade).not.toHaveBeenCalled();
            expect(pack).toEqual([1621, 1621, 1621]);
            return;
        }
        expect(await purchase).toBe(true);
        expect(withdrawn).toEqual([205, 207]);
        expect([stock.get(255), stock.get(257), stock.get(561), stock.size]).toEqual([639, 14, 133, 287]);
        expect(pack).toEqual([]);
    } finally { trade.mockRestore(); restore(); }
});

test.each([undefined, { x: 2729, z: 3485, level: 0 }])('bank close waits for a slow acknowledgement before departure to %j', async to => {
    let open = true;
    let elapsed = 0;
    const session = Symbol();
    const close = spyOn(actions, 'closeModal').mockImplementation(() => { open = false; return true; });
    const spies = [close,
        spyOn(Game, 'tile').mockReturnValue(null),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation: Number(elapsed >= 7000) })),
        spyOn(Execution, 'delayUntil').mockImplementation(async (condition, ms = 6000) => {
            if (!condition()) elapsed += ms;
            return condition();
        })
    ];
    try {
        expect(await gameSupplyPort(() => {}).closeBank(to)).toBe(true);
        expect(close).toHaveBeenCalledTimes(1);
    } finally {
        spies.forEach(spy => spy.mockRestore());
        await Bank.close();
    }
});

test('Peksa trade tries the door when a direct interaction fails', async () => {
    const direct = spyOn(Shop, 'open').mockResolvedValue(false);
    const trade = spyOn(Reach, 'entityOp').mockResolvedValue('done');
    const event = spyOn(EventSignal, 'pending').mockReturnValue(true);
    try {
        const port = gameSupplyPort(() => {});
        expect(await port.shop('Peksa')).toBe(false);
        expect(trade).not.toHaveBeenCalled();
        event.mockReturnValue(false);
        expect(await port.shop('Peksa')).toBe(true);
        expect(trade.mock.calls[0]?.[0]).toMatchObject({ op: 'Trade', what: 'Peksa', openWhenUnreachable: true });
    } finally {
        [event, trade, direct].forEach(spy => spy.mockRestore());
    }
});
