import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { BANK_SLOTS } from '#/bot/api/ai/quests/engine/room.js';
import { Shop } from '#/bot/api/shop/Shop.js';
import Tile from '#/bot/geometry/Tile.js';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { resetLiveCatalog } from '#/bot/api/market/catalog.js';
import Alcher from '#/bot/scripts/Alcher/Alcher.js';
import { customAlchItem, selectedAlchItems } from '#/bot/api/magic/alchemy.js';
import GeneralStoreJunkSeller from '#/bot/scripts/GeneralStoreJunkSeller/GeneralStoreJunkSeller.js';
import { builtins } from '#/bot/scripts/builtins.js';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import { cashDecision, cashSaleItem, emptyMemory, enabledSkills } from '#/bot/scripts/AccountLeveler/planner.js';
import { dragonArmourTrip as trip } from '#/bot/runtime/WorldSwitch.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';
import { Game } from '#/bot/api/game/Game.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { RecoveryHints } from '#/bot/runtime/RecoveryHints.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';

afterEach(() => { mock.restore(); RecoveryHints.clear(); resetLiveCatalog(); });

function setup(level: number) {
    const bot = new AccountLeveler();
    const s: LevelerSnapshot & { bankStock: Record<string, number> } = { levels: Object.fromEntries(enabledSkills.map(skill => [skill, 30])), stock: { coins: 99999, knife: 1, 'mithril axe': 1 }, bankStock: { coins: 99999 },
        bankReady: true, quests: {}, supplierOnly: true, seersWorld: false, target: 30, wilderness: false, now: 1000 };
    s.levels.thieving = level;
    bot['snapshot'] = () => s;
    bot.bindLog(() => {});
    let saved = '{}';
    bot['storage'] = () => ({ getItem: () => saved, setItem: (_, value) => { saved = value; } });
    spyOn(Game, 'myName').mockReturnValue('test');
    spyOn(Game, 'tile').mockReturnValue(null);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Bank, 'isOpen').mockReturnValue(true);
    spyOn(Bank, 'close').mockResolvedValue(true);
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(BotHost, 'addFrameListener').mockReturnValue(() => {});
    spyOn(Date, 'now').mockImplementation(() => s.now);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(ScriptRegistry, 'get').mockImplementation(name => ({ name, description: '', create: () => bot }));
    const port = bot['supplies'];
    spyOn(port, 'bank').mockResolvedValue(true);
    spyOn(port, 'deposit').mockResolvedValue();
    spyOn(port, 'equipment').mockReturnValue([]);
    spyOn(port, 'closeBank').mockResolvedValue(true);
    spyOn(port, 'walk').mockResolvedValue(true);
    const start = spyOn(bot['activity'], 'start').mockResolvedValue();
    return { bot, s, start, saved: () => JSON.parse(saved), seed: (value: object) => { saved = JSON.stringify(value); } };
}

function junkBank(ids: number[], slots = ids.length) {
    const { bot, s } = setup(55);
    const port = bot['supplies'];
    const pack: InvItemSnapshot[] = [];
    const rows = Array.from({ length: slots }, (_, slot) => {
        const id = ids[slot] ?? 10000 + slot;
        const name = [62, 851].includes(id) ? 'Maple longbow' : [1673, 1692].includes(id) ? 'Gold amulet' : 'Item ' + id;
        s.stock['#' + id] = s.bankStock['#' + id] = 12;
        return { id, name, count: 12, slot, ops: [], comId: 5382 };
    });
    spyOn(Game, 'tile').mockReturnValue(new Tile(3184, 3436));
    spyOn(reader, 'objCatalog').mockReturnValue(rows.flatMap(({ id, name }) => {
        const base = { id, name, cost: 100, members: false, equippable: false, stackable: false, certlink: -1, certtemplate: -1 };
        return [base, { ...base, id: id + 1, stackable: true, certlink: id, certtemplate: 799 }];
    }));
    spyOn(reader, 'bankComId').mockReturnValue(5382);
    spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true);
    spyOn(reader, 'bankSideItems').mockReturnValue(pack);
    spyOn(Bank, 'ready').mockReturnValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Bank, 'items').mockReturnValue(rows);
    const withdraw = spyOn(Bank, 'withdrawXById').mockImplementation(async (id, count, note) => {
        pack.push({ ...rows.find(row => row.id === id)!, id: note!, count, noted: true });
        return true;
    });
    spyOn(port, 'shop').mockResolvedValue(true);
    spyOn(port, 'closeShop').mockResolvedValue();
    const sell = spyOn(Shop, 'sell').mockImplementation(async (name, n, pick) => {
        const item = pack.find(i => i.name === name && pick?.(i));
        if (!item) return 0;
        const qty = Math.min(n, item.count);
        item.count -= qty;
        return qty;
    });
    const normal = bot['enactDecision'] = mock(async () => {});
    return { bot, s, port, withdraw, sell, normal, pack };
}

function standaloneSeller(ids: number[]) {
    const meta = builtins.find(script => script.name === 'GeneralStoreJunkSeller');
    if (!meta) throw new Error('GeneralStoreJunkSeller missing from the built-in catalog');
    expect(meta.category).toBe('Utility');
    const seller = meta.create();
    if (!(seller instanceof GeneralStoreJunkSeller)) throw new Error('Unexpected seller');
    const { port, withdraw, sell, pack } = junkBank(ids);
    Object.assign(seller, { supplies: port });
    const finished = mock((_reason: string) => {});
    seller.bindFinish(finished);
    seller.bindLog(() => {});
    const deposited: number[] = [];
    spyOn(Bank, 'depositAllMatching').mockImplementation(async match => {
        for (const row of pack) {
            if (!row.count || !match(row.name ?? '', row.id)) continue;
            deposited.push(row.id);
            row.count = 0;
        }
    });
    const run = async () => {
        await seller.onStart?.();
        for (let i = 0; i < 5 && !finished.mock.calls.length; i++) await seller.loop();
    };
    return { run, port, withdraw, sell, pack, deposited, finished };
}

test('standalone seller banks the proceeds and stops without a GP or bank capacity trigger', async () => {
    const { run, port, withdraw, sell, pack, deposited, finished } = standaloneSeller([62, 1635, 851, 66, 70, 1637, 1704]);
    spyOn(port, 'closeShop').mockImplementation(async () => {
        pack.push({ id: 995, name: 'Coins', count: 240, slot: 0, comId: 5064, ops: [] });
        spyOn(Bank, 'items').mockReturnValue([]);
    });
    await run();
    expect(withdraw.mock.calls.map(([id]) => id).sort((a, b) => a - b)).toEqual([62, 1635]);
    expect(sell).toHaveBeenCalledTimes(2);
    expect(port.walk).toHaveBeenCalledWith(expect.objectContaining({ x: 3218 }));
    expect(port.bank).toHaveBeenCalledTimes(2);
    expect(deposited).toEqual([995]);
    expect(finished).toHaveBeenCalledTimes(1);
});

test('standalone seller returns refused notes to the bank without repeating the sale', async () => {
    const { run, port, sell, deposited, finished } = standaloneSeller([62]);
    sell.mockResolvedValue(0);
    await run();
    expect(port.closeShop).toHaveBeenCalledTimes(1);
    expect(port.bank).toHaveBeenCalledTimes(2);
    expect(sell).toHaveBeenCalledTimes(1);
    expect(deposited).toEqual([63]);
    expect(finished).toHaveBeenCalledWith(expect.stringContaining('incomplete'));
});

test('standalone seller retries the return bank after a shop interruption without reselling', async () => {
    const { run, port, sell, deposited, finished } = standaloneSeller([62]);
    sell.mockRejectedValueOnce(new Error('Shop closed'));
    spyOn(port, 'bank').mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValue(true);
    await run();
    expect(port.bank).toHaveBeenCalledTimes(3);
    expect(port.closeShop).toHaveBeenCalledTimes(1);
    expect(sell).toHaveBeenCalledTimes(1);
    expect(deposited).toEqual([63]);
    expect(finished).toHaveBeenCalledWith(expect.stringContaining('incomplete'));
});

test('standalone seller stops at the bank when only protected items are present', async () => {
    const { run, port, withdraw, finished } = standaloneSeller([851, 66, 70, 1637, 1704]);
    await run();
    expect(withdraw).not.toHaveBeenCalled();
    expect(port.walk).not.toHaveBeenCalled();
    expect(port.deposit).not.toHaveBeenCalled();
    expect(finished).toHaveBeenCalledWith(expect.stringContaining('No eligible'));
});

test('a GP refill sells only exact notes of plain gold jewellery and unstrung bows below yew', async () => {
    const junk = [48, 50, 54, 56, 58, 60, 62, 64, 1635, 1654, 1673, 1692];
    const { bot, port, withdraw, sell, normal, pack } = junkBank([...junk, 851, 66, 68, 70, 72, 1637, 1694, 1704, 2357]);
    await bot['selectAndStart']();
    expect(withdraw.mock.calls.map(([id]) => id).sort((a, b) => a - b)).toEqual(junk);
    for (const id of junk) expect(withdraw).toHaveBeenCalledWith(id, 12, id + 1);
    expect(port.walk).toHaveBeenCalledWith(expect.objectContaining({ x: 3218 }));
    expect(sell).toHaveBeenCalledTimes(junk.length);
    expect(pack.every(i => i.count === 0)).toBe(true);
    expect(port.closeShop).toHaveBeenCalled();
    expect(normal).not.toHaveBeenCalled();
});

test.each([8, 9])('a funded account with %i free bank slots keeps queued supplies and its objective', async free => {
    const { bot, s, withdraw, sell } = junkBank([62, 1635], BANK_SLOTS - free);
    s.stock.coins = s.bankStock.coins = 200000;
    bot['session'].memory.objective = 'crafting';
    bot['pendingPlans'] = [{ id: 'keep-ring', objective: 'crafting', script: 'Test', settings: {}, label: 'Test', needs: [{ item: 'Gold ring', id: 1635, count: 1 }] }];
    await bot['selectAndStart']();
    expect(sell).toHaveBeenCalledTimes(free === 8 ? 1 : 0);
    expect(withdraw).not.toHaveBeenCalledWith(1635, 12, 1636);
    expect(bot['session'].memory.objective).toBe('crafting');
    if (free === 8) expect(bot['pendingPlans']).toHaveLength(1);
});

test('cash alchemy takes priority and a refused junk sale backs off and returns the notes to the bank', async () => {
    const { bot, s, port, sell, normal } = junkBank([62]);
    s.levels.magic = 55;
    Object.assign(s.stock, { 'staff of fire': 1, 'nature rune': 10, 'rune dagger': 1 });
    s.bankStock['rune dagger'] = 1;
    await bot['selectAndStart']();
    expect(normal).toHaveBeenCalledWith(expect.objectContaining({ plan: expect.objectContaining({ script: 'Alcher' }) }), s);
    expect(sell).not.toHaveBeenCalled();
    s.stock['nature rune'] = 0;
    sell.mockResolvedValue(0);
    await bot['selectAndStart']();
    expect(sell).toHaveBeenCalledTimes(1);
    expect(port.closeShop).toHaveBeenCalled();
    mock.clearAllMocks();
    bot['load']();
    await bot['selectAndStart']();
    expect(port.deposit).toHaveBeenCalled();
    expect(sell).not.toHaveBeenCalled();
    expect(normal).toHaveBeenCalled();
});

test('an unconfirmed note withdrawal never leaves for the shop', async () => {
    const { bot, withdraw, port, sell } = junkBank([62, 1635]);
    withdraw.mockResolvedValue(false);
    await bot['selectAndStart']();
    expect(withdraw).toHaveBeenCalled();
    expect(port.walk).not.toHaveBeenCalled();
    expect(sell).not.toHaveBeenCalled();
});

test('a full bank can free a junk slot before depositing a new item', async () => {
    const { bot, pack, sell, port } = junkBank([62], BANK_SLOTS);
    pack.push({ id: 1513, name: 'Magic logs', count: 1, slot: 0, comId: 5064, ops: [] });
    await bot['selectAndStart']();
    expect(port.deposit).not.toHaveBeenCalled();
    expect(sell).toHaveBeenCalledTimes(1);
    expect(pack[0].count).toBe(1);
});

function alchBank(items: Record<string, number>) {
    const state = setup(55);
    const { s } = state;
    spyOn(reader, 'objCatalog').mockReturnValue([{ id: 556, name: 'Air rune', cost: 4, stackable: true, members: false, equippable: false, certlink: -1, certtemplate: -1 }]);
    s.levels.magic = 55;
    Object.assign(s.bankStock, { 'nature rune': 50, 'staff of fire': 1, 'air rune': 2500, '#556': 2500 });
    for (const [key, count] of Object.entries(items)) {
        const item = customAlchItem(key)!;
        s.bankStock['#' + item.id] = count;
        const name = item.name.toLowerCase();
        s.bankStock[name] = (s.bankStock[name] ?? 0) + count;
    }
    Object.assign(s.stock, s.bankStock);
    return state;
}

test.each([
    'steel_platebody', 'black_platebody', 'mithril_platebody', 'adamant_platebody',
    'yew_longbow', 'magic_longbow', 'dragonhide_body', 'blue_dragonhide_body', 'red_dragonhide_body',
    'battlestaff', 'earth_battlestaff', 'air_battlestaff', 'fire_battlestaff', 'water_battlestaff',
    'rune_dagger', 'rune_2h_sword', 'rune_med_helm', 'rune_sq_shield'
])('cash recovery targets only the banked %s', key => {
    const { s } = alchBank({ [key]: 2, black_dragonhide_body: 20, rune_platebody: 20 });
    const decision = cashDecision(s, emptyMemory());
    if (decision.kind !== 'activity') throw new Error('Expected an alch plan');
    const { plan } = decision;
    expect(plan).toMatchObject({ script: 'Alcher', objective: 'economy', settings: { alchs: 2, spell: 'High', useFireRunes: false } });
    expect(selectedAlchItems(plan.settings.items as string[], String(plan.settings.customItem))).toEqual([customAlchItem(key)!]);
});

test('cash recovery skips protected gear, cheap items, unstrung bows and carried items', () => {
    const { s } = alchBank({ black_dragonhide_body: 12, black_dragonhide_chaps: 5, rune_scimitar: 5, rune_platebody: 2,
        rune_platelegs: 3, rune_full_helm: 3, rune_kiteshield: 2, rune_axe: 3, rune_pickaxe: 8, rune_platebody_gold: 1,
        lava_battlestaff: 2, iron_platebody: 20 });
    Object.assign(s.stock, { 'rune dagger': 1, '#1213': 1 });
    Object.assign(s.bankStock, { '#70': 30, 'magic longbow': 30 });
    s.seersWorld = true;
    expect(cashDecision(s, emptyMemory())).toMatchObject({ plan: { script: 'MarketSeller' } });
});

test('alchs richest first before a market trip, skipping individual failed items and stopping at the GP goal', async () => {
    const { s, bot } = alchBank({ rune_2h_sword: 40, yew_longbow: 300 });
    const visit = spyOn(trip, 'visit').mockReturnValue(true);
    const start = bot['startPlannedActivity'] = mock(async () => {});
    await bot['selectAndStart']();
    expect(visit).not.toHaveBeenCalled();
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ settings: expect.objectContaining({ items: ['rune_2h_sword'], alchs: 24 }) }), s);
    const memory = bot['session'].memory;
    const decision = cashDecision(s, memory);
    if (decision.kind !== 'activity') throw new Error('Expected an alch plan');
    memory.cooldowns[decision.plan.id] = s.now + 60000;
    expect(cashDecision(s, memory)).toMatchObject({ plan: { settings: { items: ['yew_longbow'], alchs: 50 } } });
    s.stock.coins = 1000000;
    expect(bot['reached'](decision.plan, s)).toBe(true);
});

test('uses complete casts only, preserving the last fire battlestaff and ending the batch before a second withdrawal', () => {
    const { bot, s } = alchBank({ fire_battlestaff: 3, steel_platebody: 10 });
    s.stock['staff of fire'] = s.bankStock['staff of fire'] = 0;
    const decision = cashDecision(s, emptyMemory());
    if (decision.kind !== 'activity') throw new Error('Expected an alch plan');
    expect(decision.plan).toMatchObject({ script: 'Alcher', settings: { items: ['fire_battlestaff'], alchs: 2 } });
    const child = bot['activity'].child = new Alcher();
    expect(bot['reached'](decision.plan, s)).toBe(false);
    child.countAlch(customAlchItem('fire_battlestaff')!, 2);
    expect(bot['reached'](decision.plan, s)).toBe(true);
    s.stock['fire battlestaff'] = s.stock['#1393'] = s.bankStock['fire battlestaff'] = s.bankStock['#1393'] = 1;
    expect(cashDecision(s, emptyMemory())).toMatchObject({ plan: { settings: { items: ['steel_platebody'] } } });
    s.levels.attack = 1;
    s.stock['fire rune'] = 14;
    expect(cashDecision(s, emptyMemory())).toMatchObject({ plan: { settings: { useFireRunes: true, alchs: 2 } } });
    s.seersWorld = true;
    for (const [magic, fires, natures] of [[54, 5, 1], [55, 4, 1], [55, 5, 0]]) {
        s.levels.magic = magic;
        s.stock['fire rune'] = fires;
        s.stock['nature rune'] = natures;
        expect(cashDecision(s, emptyMemory())).toMatchObject({ plan: { script: 'MarketSeller' } });
    }
});

test.each([
    { skill: 'mining', level: 70, item: 'Adamantite ore', script: 'Miner' },
    { skill: 'woodcutting', level: 75, item: 'Magic logs', script: 'Woodcutter' }
])('collects the highest accessible resource at $skill $level', ({ skill, level, item, script }) => {
    const { s } = setup(99);
    Object.assign(s.stock, { shark: 12, harpoon: 1, 'rune axe': 1, 'rune pickaxe': 1 });
    s.levels.fishing = 99;
    const memory = emptyMemory();
    for (const item of ["Red spiders' eggs", 'Snape grass']) memory.cooldowns['sell-seers-surplus:' + item.toLowerCase()] = s.now + 60000;
    s.levels[skill] = level;
    expect(cashDecision(s, memory)).toMatchObject({ kind: 'activity', plan: { script, output: { item, count: 1000 } } });
});

test('sells only banked resource lots on W1 and backs off a failed sale', async () => {
    const { s, bot } = setup(55);
    Object.assign(s.bankStock, { 'rune platebody': 1200, 'raw shark': 12000, 'raw lobster': 5000, 'ranarr weed': 999 });
    s.stock['ranarr weed'] = 1000;
    const memory = bot['session'].memory;
    expect(cashSaleItem(s, memory)).toBeUndefined();
    s.bankStock['ranarr weed'] = 2500;
    const visit = spyOn(trip, 'visit').mockReturnValue(true);
    const start = bot['startPlannedActivity'] = mock(async () => {});
    await bot['selectAndStart']();
    expect(visit).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    s.seersWorld = true;
    spyOn(trip, 'status').mockReturnValue('shopping');
    await bot['selectAndStart']();
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ script: 'MarketSeller', settings: { supplierOnly: true, item: 'Ranarr weed', quantity: 1000 } }), s);
    memory.cooldowns['sell-seers-surplus:ranarr weed'] = s.now + 60000;
    const home = spyOn(trip, 'returnHome').mockReturnValue(true);
    await bot['selectAndStart']();
    expect(home).toHaveBeenCalledWith(true);
});

test('chooses accessible secondaries over fishing or mining during cash recovery', () => {
    const { s } = setup(55);
    s.levels.mining = s.levels.fishing = 99;
    Object.assign(s.stock, { harpoon: 1, 'rune pickaxe': 1, shark: 12 });
    expect(cashDecision(s, emptyMemory(), () => 0)).toMatchObject({ plan: { script: 'HerbloreSecondaries',
        settings: { secondary: 'Snape grass' } } });
});

test('uses equipped herb hunters and collects their rune drops', () => {
    const { s } = setup(55);
    Object.assign(s.stock, { lobster: 70, 'rune scimitar': 1, 'iron scimitar': 1, 'iron chainbody': 1, 'iron platelegs': 1 });
    s.levels.attack = s.levels.defence = s.levels.strength = s.levels.hitpoints = 70;
    s.bankStock['#199'] = 990;
    expect(cashDecision(s, emptyMemory(), () => 0)).toMatchObject({ plan: { script: 'AutoFighter',
        output: { item: 'Herb', id: 199, count: 1000 }, settings: { loot: expect.arrayContaining(['Herb', 'Nature rune']) } } });
});

test('hunts arrow drops to finish a banked lot without fletching supplies', () => {
    const { s } = setup(55);
    Object.assign(s.stock, { lobster: 70, 'rune scimitar': 1, 'iron chainbody': 1, 'iron platelegs': 1 });
    s.levels.attack = s.levels.defence = s.levels.strength = s.levels.hitpoints = 50;
    s.bankStock['steel arrow'] = 1950;
    expect(cashDecision(s, emptyMemory(), () => 0)).toMatchObject({ plan: { script: 'AutoFighter',
        output: { item: 'Steel arrow', count: 2001 }, settings: { target: 'Guard', loot: expect.arrayContaining(['Steel arrow']) } } });
});

test.each([
    { item: 'Air rune', script: 'RuneCrafter', materials: { 'air talisman': 1, 'rune essence': 500 } },
    { item: 'Rune arrow', script: 'BankFletcher', materials: { 'rune arrowtips': 1001, 'headless arrow': 1001 } }
])('builds and sells a $item lot above the reserve', ({ item, script, materials }) => {
    const { s } = setup(55);
    s.quests['Rune Mysteries Quest'] = true;
    s.levels.fletching = 75;
    const key = item.toLowerCase();
    Object.assign(s.stock, materials);
    s.stock[key] = s.bankStock[key] = 1000;
    expect(cashDecision(s, emptyMemory())).toMatchObject({ plan: { script, output: { item, count: 2001 } } });
    s.bankStock[key] = 2000;
    expect(cashSaleItem(s, emptyMemory())).toBeUndefined();
    s.seersWorld = true;
    s.bankStock[key]++;
    expect(cashDecision(s, emptyMemory())).toMatchObject({ plan: { script: 'MarketSeller', settings: { item, quantity: 1000 } } });
});

test('a broke account without equipment can collect feathers', () => {
    const { s } = setup(1);
    s.stock = s.bankStock = { coins: 0 };
    expect(cashDecision(s, emptyMemory())).toMatchObject({ kind: 'activity', plan: { output: { item: 'Feather' } } });
});

test.each([100000, 2343357])('a funded account skips cash thieving at %i even after a watchdog restart', async balance => {
    const { bot, s, start } = setup(55);
    s.bankStock.coins = s.stock.coins = balance;
    RecoveryHints.pendingRecovery = true;
    const normalPlan = mock(async () => {});
    bot['enactDecision'] = normalPlan;
    try {
        await bot.onStart();
        await bot.loop();
        s.now += 11 * 60000;
        await bot.loop();
        expect(normalPlan).toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
    } finally { bot.onStop(); bot.disposeSubscriptions(); }
});

test('low bank starts a refill immediately and the saved refill continues above 100k after reconnect', async () => {
    const first = setup(55);
    first.seed({ objective: 'smithing' });
    first.s.stock.coins = 200000;
    first.bot['load']();
    const firstPlan = first.bot['startPlannedActivity'] = mock(async () => {});
    await first.bot['selectAndStart']();
    expect(firstPlan).toHaveBeenCalledWith(expect.objectContaining({ objective: 'economy' }), first.s);
    expect(first.saved().cashRecovery.resume).toBe('smithing');
    mock.restore();
    const { bot, s, seed, saved } = setup(55);
    seed({ objective: 'thieving', thievingRecovery: first.saved().cashRecovery });
    bot['load']();
    s.bankStock.coins = s.stock.coins = 500000;
    const start = bot['startPlannedActivity'] = mock(async () => {});
    await bot['selectAndStart']();
    expect(start).toHaveBeenCalledTimes(1);
    s.stock.coins = 1000000;
    await bot['selectAndStart']();
    expect(start).toHaveBeenCalledTimes(1);
    expect(bot['cashRecovery']?.resume).toBe('smithing');
    s.bankStock.coins = 1000000;
    bot['enactDecision'] = mock(async () => {});
    await bot['selectAndStart']();
    expect(saved().cashRecovery).toBeUndefined();
    expect(saved().objective).toBe('smithing');
});

test('legacy knight earnings are discarded and the original objective resumes on a funded bank', async () => {
    const { bot, s, seed, start, saved } = setup(55);
    seed({ objective: 'thieving', thievingRecovery: { coins: 137750, resume: 'smithing' } });
    s.bankStock.coins = s.stock.coins = 2343357;
    bot['enactDecision'] = mock(async () => {});
    try {
        await bot.onStart();
        await bot.loop();
        expect(saved().cashRecovery).toBeFalsy();
        expect(saved().objective).toBe('smithing');
        expect(start).not.toHaveBeenCalled();
    } finally { bot.onStop(); bot.disposeSubscriptions(); }
});

test('an activity that observes a low bank returns to refill and preserves its objective', async () => {
    const { bot, s, saved } = setup(55);
    spyOn(Bank, 'ready').mockReturnValue(true);
    s.stock.coins = 250000;
    const plan = { id: 'test-logs', script: 'Woodcutter', label: 'Chop logs', objective: 'woodcutting', settings: {}, needs: [] };
    bot['session'].start(plan, s.now);
    bot['phase'] = 'train';
    await bot.loop();
    expect(saved().cashRecovery?.resume).toBe('woodcutting');
    expect(String(bot['phase'])).toBe('bank');
});

test('regular thieving finishes at the skill target on a funded account', () => {
    const { bot, s } = setup(29);
    s.stock.coins = s.bankStock.coins = 100000;
    const plan = { id: 'thieve', script: 'ArdyThiever', label: 'Pickpocket Warrior woman', objective: 'thieving', settings: {}, needs: [] };
    expect(bot['reached'](plan, s)).toBe(false);
    s.levels.thieving = s.target;
    expect(bot['reached'](plan, s)).toBe(true);
});
