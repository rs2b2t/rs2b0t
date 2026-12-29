import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { resetLiveCatalog } from '#/bot/api/market/catalog.js';
import { Trade } from '#/bot/api/trade/Trade.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import * as supplies from '#/bot/scripts/AccountLeveler/economySupplies.js';
import { SEERS_MARKET_STAND } from '#/bot/scripts/AccountLeveler/market.js';
import { cashDecision, cashSaleItem, emptyMemory, enabledSkills, planNext } from '#/bot/scripts/AccountLeveler/planner.js';
import { MarketSeller } from '#/bot/scripts/AccountLeveler/marketSeller.js';

const initialLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
afterEach(() => {
    mock.restore();
    resetLiveCatalog();
    if (initialLocation) Object.defineProperty(globalThis, 'location', initialLocation);
    else Reflect.deleteProperty(globalThis, 'location');
});

function catalog() {
    const row = (id: number, name: string, stackable = false, certlink = -1) => ({
        id, name, cost: 100, stackable, members: false, equippable: false, certlink, certtemplate: certlink < 0 ? -1 : 799
    });
    spyOn(reader, 'objCatalog').mockReturnValue([
        row(1749, 'Dragonhide'), row(1750, 'Dragonhide', true, 1749),
        row(1751, 'Dragonhide'), row(1752, 'Dragonhide', true, 1751),
        row(1753, 'Dragonhide'), row(1754, 'Dragonhide', true, 1753),
        row(199, 'Herb'), row(200, 'Herb', true, 199), row(207, 'Herb'), row(208, 'Herb', true, 207),
        row(383, 'Raw shark'), row(384, 'Raw shark', true, 383),
        row(536, 'Dragon bones'), row(537, 'Dragon bones', true, 536),
        row(453, 'Coal'), row(454, 'Coal', true, 453),
        row(556, 'Air rune', true), row(886, 'Steel arrow', true), row(995, 'Coins', true), row(1526, 'Snake weed'), row(526, 'Bones')
    ]);
}

function sellerScene() {
    catalog();
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { host: 'localhost', search: '?world=1' } });
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue(SEERS_MARKET_STAND);
    const pack: InvItemSnapshot[] = [];
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => Boolean(await check()));
    return pack;
}

async function seller(item?: string, limit?: number) {
    sellerScene();
    const bot = new MarketSeller(true, item, limit);
    bot.bindLog(() => {});
    await bot.onStart();
    return bot;
}

test('dedicated sales reserve runes and finished arrows per type', () => {
    for (const item of ['Dragonhide', 'Blue dragonhide', 'Dragon bones', 'Big bones', 'Ranarr weed', 'Herb', 'Vial',
        'Vial of water', 'Super attack(3)', 'Coal', 'Diamond', 'Iron ore', 'Maple logs', 'Rune essence', 'Headless arrow', 'Rune platebody',
        'Rune scimitar']) expect(supplies.economyReserve(item, true)).toBe(0);
    for (const item of ['Law rune', 'Chaos rune', 'Steel arrow', 'Rune arrow']) expect(supplies.economyReserve(item, true)).toBe(1000);
    for (const item of ['Coins', 'Clue scroll', 'Snake weed', 'Rune arrow(p)']) expect(supplies.economyReserve(item, true)).toBeUndefined();
});

test('a sale requires 1000 banked units of the same tradeable item in a stackable or noted form', () => {
    catalog();
    const bank = { dragonhide: 1200, '#1751': 600, '#1753': 600, 'air rune': 3000, '#556': 3000,
        coins: 5000, '#995': 5000, bones: 3000, '#526': 3000, 'snake weed': 1000, '#1526': 1000 };
    expect(supplies.supplierSaleItems(bank)).toEqual(['air rune']);
    bank['#1751'] = 1000;
    bank.dragonhide = 1600;
    expect(supplies.supplierSaleItems(bank).sort()).toEqual(['#1751', 'air rune']);
});

test('cash sales ignore raw fish and keep unidentified herbs separate by item ID', async () => {
    const bot = await seller('#207', 1000);
    const bank = { '#383': 6000, 'raw shark': 6000, herb: 1500, '#199': 600, '#207': 900 };
    const s = { bankReady: true, stock: bank, bankStock: bank, seersWorld: true, levels: {}, quests: {}, target: 70, wilderness: false, now: 1000 };
    expect(cashSaleItem(s, emptyMemory())).toBeUndefined();
    bank['#207'] += 100;
    bank.herb += 100;
    expect(cashDecision(s, emptyMemory())).toMatchObject({ plan: { script: 'MarketSeller', settings: { item: '#207', quantity: 1000 } } });
    expect(bot.dumpable([{ id: 383, count: 6000 }, { id: 199, count: 600 }, { id: 207, count: 1000 }], true)).toMatchObject([{ id: 207, count: 1000 }]);
});

test.each(['#1749', '#1753'])('sells hide %s and dragon bones independently in whole thousands', hide => {
    catalog();
    const bank = { [hide]: 2012, dragonhide: 2012, '#536': 1004, 'dragon bones': 1004 };
    expect(supplies.supplierSaleItems(bank).sort()).toEqual([hide, 'dragon bones']);
    expect(supplies.saleQuantity('Dragonhide', bank[hide], true)).toBe(2000);
    expect(supplies.saleQuantity('Dragon bones', bank['#536'], true)).toBe(1000);
});

test.each([{ id: 556, name: 'air rune' }, { id: 886, name: 'steel arrow' }])('reserves the banked stack before planning and withdrawing %o', async ({ id, name }) => {
    const bot = await seller(name);
    for (const [count, offer] of [[1000, 0], [1999, 0], [2000, 0], [2001, 1000], [2999, 1000], [3000, 2000], [6350, 5000]]) {
        const expected = offer ? [name] : [];
        expect(supplies.supplierSaleItems({ [name]: count })).toEqual(expected);
        expect(supplies.supplierSaleItems({ [name]: count, ['#' + id]: count })).toEqual(expected);
        expect(bot.dumpable([{ id, count }], true).map(row => row.count)).toEqual(offer ? [offer] : []);
    }
});

test.each([
    { banked: 6350, quantity: 5000 },
    { banked: 11000, quantity: 10000 },
    { banked: 133587, quantity: 10000 }
])('cash recovery offers $quantity air runes in one trade with $banked banked', async ({ banked, quantity }) => {
    catalog();
    const bank = { 'air rune': banked, '#556': banked };
    const s = { bankReady: true, stock: bank, bankStock: bank, seersWorld: true, levels: {}, quests: {}, target: 70, wilderness: false, now: 1000 };
    const decision = cashDecision(s, emptyMemory());
    if (decision.kind !== 'activity') throw new Error('Expected a market sale');
    const { settings } = decision.plan;
    expect(settings).toEqual({ supplierOnly: true, item: 'Air rune', quantity });
    const bot = await seller(String(settings.item), Number(settings.quantity));
    expect(bot.dumpable([{ id: 556, count: banked }], true)).toMatchObject([{ count: quantity }]);
    expect(bot.saleGoods(bot.dumpable([{ id: 556, count: quantity }]))).toEqual(new Map([[556, quantity]]));
});

test.each([
    { sale: 'cash', name: 'Air rune', bankId: 556, banked: 11000, id: 556, count: 10000 },
    { sale: 'surplus', name: 'Coal', bankId: 453, banked: 1100, id: 454, count: 1000 }
] as const)('the seller banks the $sale lot before the leveler stalls when an adjacent maker never opens trade', async ({ sale, name, bankId, banked, id, count }) => {
    const surplus = sale === 'surplus';
    const pack = sellerScene();
    let now = 1_000_000;
    spyOn(Date, 'now').mockImplementation(() => now);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'tile').mockReturnValue(SEERS_MARKET_STAND.translate(-1, 0));
    spyOn(reader, 'players').mockReturnValue([{ index: 1, name: 'Seers Market', tile: SEERS_MARKET_STAND, distance: 1, inCombat: false, combatLevel: 3, faceEntity: -1 }]);
    spyOn(reader, 'chat').mockReturnValue([]);
    spyOn(reader, 'tradeOfferOpen').mockReturnValue(false);
    spyOn(reader, 'tradeConfirmOpen').mockReturnValue(false);
    const request = spyOn(Trade, 'request').mockResolvedValue(true);
    spyOn(Execution, 'delayUntil').mockImplementation(async (check, timeout) => {
        if (check()) return true;
        now += timeout ?? 0;
        return false;
    });
    spyOn(Execution, 'delay').mockImplementation(async ms => { now += ms; });

    const leveler = new AccountLeveler();
    leveler.bindLog(() => {});
    const stock = { [name.toLowerCase()]: banked, ['#' + bankId]: banked };
    const levels = Object.fromEntries(enabledSkills.map(skill => [skill, 70]));
    const snapshot = { stock, bankStock: stock, bankReady: true, seersWorld: true, supplySeers: surplus, levels, quests: {}, target: 70, wilderness: false, now };
    const decision = surplus ? planNext(snapshot, emptyMemory()) : cashDecision(snapshot, emptyMemory());
    if (decision.kind !== 'activity') throw new Error('Expected a market sale');
    const { plan } = decision;
    if (surplus) expect(plan.id).toBe('sell-seers-surplus');
    leveler['snapshot'] = () => snapshot;
    leveler['phase'] = 'train';
    leveler['session'].start(plan, now);
    const child = surplus ? new MarketSeller() : new MarketSeller(true, name, count);
    await leveler['activity'].start({ name: plan.script, description: plan.label, create: () => child }, plan.settings);
    expect(child.dumpable([{ id: bankId, count: banked }], true)).toMatchObject([{ count }]);
    pack.push({ id, count, name, slot: 0, comId: 3214, ops: [] });
    spyOn(child, 'openBank').mockResolvedValue(true);
    spyOn(Bank, 'depositAllMatching').mockImplementation(async match => {
        if (match(name, id)) pack.length = 0;
    });
    spyOn(Bank, 'close').mockResolvedValue(true);
    leveler['observe']();
    const tick = BotHost.tickCount;
    try {
        for (let i = 0; i < 8 && leveler['phase'] === 'train'; i++) {
            BotHost.tickCount++;
            await leveler.loop();
        }
        expect(request.mock.calls.length).toBeGreaterThan(1);
        expect(leveler['lastFailure']).toBeUndefined();
        expect(now - snapshot.now).toBeLessThan(180000);
        expect(pack).toHaveLength(0);
        expect(leveler['session'].memory.cooldowns[plan.id]).toBeGreaterThan(now);
        expect(leveler).toHaveProperty('phase', 'bank');
    } finally {
        BotHost.tickCount = tick;
        leveler['activity'].stop();
    }
});

test('a capped sale withdraws only the planned lot', async () => {
    const bot = await seller('#1751', 1000);
    expect(bot.dumpable([{ id: 1751, count: 3250 }], true)).toMatchObject([{ count: 1000 }]);
    expect(bot.dumpable([{ id: 1752, count: 3000 }])).toEqual([]);
    expect(bot.dumpable([{ id: 1752, count: 1000 }])).toMatchObject([{ count: 1000 }]);
});

test('all whole thousands of the selected bank row enter the same trade', async () => {
    const bot = await seller('#1751');
    const rows = [{ id: 1751, count: 3250 }, { id: 1753, count: 1200 }, { id: 556, count: 5000 }];
    expect(bot.dumpable(rows, true).map(row => [row.id, row.count])).toEqual([[1751, 3000]]);
    expect(bot.dumpable([{ id: 1754, count: 3000 }])).toEqual([]);
    expect(bot.dumpable([{ id: 1752, count: 999 }])).toEqual([]);
    expect(bot.dumpable([{ id: 1752, count: 2000 }])).toEqual([]);
    expect(bot.dumpable([{ id: 1752, count: 3000 }])).toMatchObject([{ id: 1751, count: 3000 }]);
});

test.each(['paid', 'paid notes', 'short', 'wrong', 'extra', 'replaced before bid'])('supplier checks the confirmed lot and finishes a single paid sale: %s', async outcome => {
    const noted = outcome === 'paid notes';
    const paid = outcome.startsWith('paid');
    const bot = await seller(noted ? '#1751' : 'air rune');
    const finish = mock(() => {});
    bot.bindFinish(finish);
    const names: Record<number, string> = { 556: 'Air rune', 995: 'Coins', 1752: 'Dragonhide' };
    const item = (id: number, count: number): InvItemSnapshot => ({ id, count, slot: 0, comId: 3322, ops: [], name: names[id] });
    const lot = item(noted ? 1752 : 556, 3000);
    const bid = [item(995, 500)];
    let screen = 'offer';
    bot.dumpable([{ id: noted ? 1751 : 556, count: noted ? 3999 : 4999 }], true);
    spyOn(reader, 'tradePartner').mockReturnValue('Seers Market');
    spyOn(reader, 'tradeOfferOpen').mockImplementation(() => screen === 'offer');
    spyOn(reader, 'tradeConfirmOpen').mockImplementation(() => screen === 'confirm');
    spyOn(reader, 'tradeSidePack').mockReturnValue([]);
    let offerReads = 0;
    const replacement = item(1752, 3000);
    spyOn(reader, 'tradeMyOffer').mockImplementation(() => outcome === 'replaced before bid' && ++offerReads > 3 ? [replacement] : [lot]);
    spyOn(reader, 'tradeTheirOffer').mockReturnValue(bid);
    spyOn(reader, 'ifText').mockReturnValue('Other player has accepted.');
    spyOn(reader, 'tradeConfirmReady').mockReturnValue(true);
    const mine = outcome === 'short' ? [item(556, 2000)] : ['wrong', 'replaced before bid'].includes(outcome) ? [replacement] : outcome === 'extra' ? [lot, item(1752, 1)] : [lot];
    spyOn(reader, 'tradeConfirmOffers').mockReturnValue({ mine, theirs: bid });
    spyOn(Inventory, 'countById').mockImplementation(() => screen === 'paid' ? 500 : 0);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Trade, 'decline').mockImplementation(async () => { screen = 'declined'; });
    spyOn(Trade, 'accept').mockImplementation(async () => { screen = screen === 'offer' ? 'confirm' : 'paid'; return true; });
    await bot['tasks'].find(task => task.constructor.name === 'Sell')!.execute();
    expect(screen).toBe(paid ? 'paid' : 'declined');
    expect(bot.gp).toBe(paid ? 500 : 0);
    expect(finish).toHaveBeenCalledTimes(paid ? 1 : 0);
});
