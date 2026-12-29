import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot, type ObjRecord } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { PriceBooks } from '#/bot/api/market/bookStore.js';
import { resetLiveCatalog } from '#/bot/api/market/catalog.js';
import { resolvePrices } from '#/bot/api/market/prices.js';
import { Trade } from '#/bot/api/trade/Trade.js';
import Tile from '#/bot/geometry/Tile.js';
import ParamsModal from '#/bot/panel/ParamsModal.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { SettingsBag, SettingsStore } from '#/bot/runtime/Settings.js';
import { StallGuard } from '#/bot/runtime/StallGuard.js';
import { Supervisor } from '#/bot/runtime/Supervisor.js';
import MarketMaker, { MARKET_MAKER_SETTINGS } from '#/bot/scripts/MarketMaker/MarketMaker.js';

afterEach(() => {
    mock.restore();
    resetLiveCatalog();
    SettingsStore.clear('MarketMaker', 'blacklist');
    SettingsStore.clear('MarketMaker', 'discoverPrices');
});

async function fixture(settings: Record<string, unknown> = {}, stock: [number, number][] = []) {
    resetLiveCatalog();
    const records: ObjRecord[] = [
        { id: 995, name: 'Coins', cost: 1, stackable: true, members: false, equippable: false, certlink: -1, certtemplate: -1 },
        { id: 989, name: 'Crystal key', cost: 100, stackable: false, members: true, equippable: false, certlink: -1, certtemplate: -1 },
        { id: 440, name: 'Iron ore', cost: 20, stackable: false, members: false, equippable: false, certlink: -1, certtemplate: -1 }
    ];
    for (const [id, name] of [[1163, 'Rune full helm'], [1127, 'Rune platebody'], [1079, 'Rune platelegs']] as const) {
        records.push({ id, name, cost: 100, stackable: false, members: false, equippable: true, certlink: -1, certtemplate: -1 });
        records.push({ id: id + 1, name, cost: 100, stackable: true, members: false, equippable: false, certlink: id, certtemplate: 799 });
    }
    const state = {
        pack: new Map([[995, 200_000]]),
        bank: new Map([[989, 24], [995, 200_000], ...stock]),
        bankOpen: false,
        noteMode: false,
        players: ['Alice', 'Bob']
    };
    const snapshots = (items: Map<number, number>, bank = false): InvItemSnapshot[] => {
        const out: InvItemSnapshot[] = [];
        for (const [id, count] of items) {
            const record = records.find(item => item.id === id)!;
            const stacked = bank || record.stackable;
            for (let i = 0; i < (stacked ? Number(count > 0) : count); i++) {
                out.push({ id, name: record.name, count: stacked ? count : 1, slot: out.length, ops: [], comId: bank ? 5382 : 3214 });
            }
        }
        return out;
    };
    spyOn(reader, 'objCatalog').mockReturnValue(records);
    spyOn(reader, 'inventory').mockImplementation(() => snapshots(state.pack));
    spyOn(reader, 'bankSideItems').mockImplementation(() => snapshots(state.pack));
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'bankItems').mockImplementation(() => state.bankOpen ? snapshots(state.bank, true) : []);
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => state.bankOpen);
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => state.bankOpen);
    spyOn(reader, 'bankComId').mockImplementation(() => state.bankOpen ? 5382 : -1);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: state.bankOpen ? 5292 : -1, side: state.bankOpen ? 5063 : -1, chat: -1 }));
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue(new Tile(2725, 3491, 0));
    spyOn(reader, 'players').mockImplementation(() => state.players.map((name, index) => ({
        name, index, tile: new Tile(2725, 3491), distance: 0, faceEntity: -1, inCombat: false, combatLevel: 3
    })));
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Trade, 'active').mockReturnValue(false);
    spyOn(Trade, 'request').mockResolvedValue(true);
    spyOn(PriceBooks, 'byName').mockReturnValue({
        name: 'Keys', margin: 0, maxTradeValue: 1_000_000,
        rows: [989, 1163, 1127, 1079].map(id => ({ id, mid: 100, cap: 100, buying: true, selling: true }))
    });
    spyOn(Banking, 'open').mockImplementation(async () => {
        state.bankOpen = true;
        return true;
    });
    spyOn(Bank, 'close').mockImplementation(async () => {
        state.bankOpen = false;
        return true;
    });
    spyOn(Bank, 'setNoteMode').mockImplementation(async enabled => { state.noteMode = enabled; });
    spyOn(Bank, 'withdrawXById').mockImplementation(async (id, qty) => {
        const held = state.bank.get(id) ?? 0;
        const target = state.noteMode ? records.find(item => item.certlink === id)?.id ?? id : id;
        const space = records.find(item => item.id === target)!.stackable ? qty : Inventory.free();
        const take = Math.min(qty, held, space);
        state.pack.set(target, (state.pack.get(target) ?? 0) + take);
        state.bank.set(id, held - take);
        return take === qty;
    });
    spyOn(Bank, 'depositXById').mockImplementation(async (id, count) => {
        const held = state.pack.get(id) ?? 0;
        if (held < count) return false;
        state.bank.set(id, (state.bank.get(id) ?? 0) + count);
        state.pack.set(id, held - count);
        return true;
    });
    spyOn(Bank, 'depositAllMatching').mockImplementation(async predicate => {
        for (const [id, count] of state.pack) {
            if (!predicate(records.find(item => item.id === id)!.name, id)) continue;
            state.bank.set(id, (state.bank.get(id) ?? 0) + count);
            state.pack.delete(id);
        }
    });
    const bot = new MarketMaker();
    bot.settings = new SettingsBag(settings);
    spyOn(bot, 'log').mockImplementation(() => {});
    spyOn(bot, 'sortBankNow').mockImplementation(async () => { bot['sortOwed'] = false; });
    await bot.onStart();
    await Bank.close();
    bot['sortOwed'] = false;
    const order = () => bot.counter().remember({ customer: 'Alice', itemId: 989, maxQty: 24, askedAtMs: Date.now() });
    const tick = () => bot.loop();
    return { bot, state, order, tick };
}

test('skips absent buyers and trade requests before fetching stock or opening a window', async () => {
    const { bot, state, order, tick } = await fixture();
    order();
    state.players = ['BOB'];
    bot.requests().add('Carol');
    bot.requests().add('Bob');

    await tick();
    expect(bot.counter().current()?.customer).toBe('Bob');
    expect(bot.counter().intentCount()).toBe(0);
    expect(bot.requests().size).toBe(0);
    expect(state.bank.get(989)).toBe(24);
});

test('releases an invitation on the tick the customer disappears', async () => {
    const { bot, state, tick } = await fixture();
    bot.requests().add('Alice');
    bot.requests().add('Bob');
    await tick();
    expect(bot.counter().current()?.customer).toBe('Alice');
    state.players = ['Bob'];
    await tick();
    expect(bot.counter().current()?.customer).toBe('Bob');
    expect(bot.counter().onCooldown('Alice', Date.now())).toBe(false);
});

test('a failed trade request leaves the desk available to the next customer', async () => {
    const { bot, tick } = await fixture();
    spyOn(Trade, 'request').mockResolvedValueOnce(false);
    bot.requests().add('Alice');
    bot.requests().add('Bob');
    await tick();
    await tick();
    expect(bot.counter().current()?.customer).toBe('Bob');
});

test('holds a queued order while the stand scene is loading', async () => {
    const { bot, state, order, tick } = await fixture();
    order();
    state.players = [];
    spyOn(Game, 'sceneReady').mockReturnValue(false);
    await tick();
    expect(bot.counter().intentCount()).toBe(1);
    state.players = ['Alice'];
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    await tick();
    expect(state.pack.get(989)).toBe(24);
});

test('keeps the open sale through a screen transition when the customer disappears', async () => {
    const { bot, state, order, tick } = await fixture();
    order();
    const window = bot.counter().open('Alice', Date.now());
    window.sawOpen = true;
    state.players = [];
    await tick();
    expect(bot.counter().current()).toBe(window);
    expect(bot.counter().intentCount()).toBe(1);
});

test('a chat order fetches and offers ten complete rune sets as notes', async () => {
    const { bot, state, tick } = await fixture({}, [[1163, 10], [1127, 10], [1079, 10]]);
    bot.handleCommand('Alice', 'Buying 10 rune sets');
    expect(bot.counter().intentFor('Alice', Date.now(), 90_000)?.maxQty).toBe(10);
    bot.requests().add('Alice');
    await tick();
    expect(state.pack.get(1164)).toBe(10);
    expect(state.pack.get(1128)).toBe(10);
    expect(state.pack.get(1080)).toBe(10);
    expect(bot.saleReady()).toBe(true);
    await tick();
    expect(bot.counter().current()?.customer).toBe('Alice');

    spyOn(Trade, 'active').mockReturnValue(true);
    const offered = new Map<number, number>();
    spyOn(Trade, 'myOffer').mockImplementation(() => [...offered].map(([id, count]) => ({ id, count, name: null })));
    spyOn(Trade, 'theirOffer').mockReturnValue([]);
    spyOn(Trade, 'removeAll').mockResolvedValue(true);
    spyOn(Trade, 'offer').mockImplementation(async (name, count, pick) => {
        const item = Inventory.items().find(item => item.name === name && (!pick || pick(item)));
        if (!item) return false;
        offered.set(item.id, count);
        state.pack.set(item.id, (state.pack.get(item.id) ?? 0) - count);
        return true;
    });
    const appraisal = bot.appraiseNow('Alice');
    expect([...appraisal.owe]).toEqual([[1163, 10], [1127, 10], [1079, 10]]);
    expect(appraisal.total).toBe(3030);
    expect(await bot.putUp(appraisal.owe)).toBe(true);
    expect([...offered]).toEqual([[1164, 10], [1128, 10], [1080, 10]]);
    spyOn(Trade, 'theirOffer').mockReturnValue([{ id: 989, name: 'Crystal key', count: 1 }]);
    expect(bot.appraiseNow('Alice').owe).toEqual(appraisal.owe);
});

test('a set quote is limited by the least stocked piece', async () => {
    const { bot } = await fixture({}, [[1163, 10], [1127, 4], [1079, 8]]);
    bot.handleCommand('Alice', 'buying 10 rune sets');
    expect(bot.counter().intentFor('Alice', Date.now(), 90_000)?.maxQty).toBe(4);
});

test('buying all quotes only the complete sets that fit the trade value cap', async () => {
    const { bot } = await fixture({}, [[1163, 4000], [1127, 4000], [1079, 4000]]);
    bot.handleCommand('Alice', 'buying all rune sets');
    expect(bot.counter().intentFor('Alice', Date.now(), 90_000)?.maxQty).toBe(3300);
});

test('waits for each set component instead of treating earlier components as its offer', async () => {
    const { bot, tick } = await fixture({}, [[1163, 10], [1127, 10], [1079, 10]]);
    bot.handleCommand('Alice', 'buying 10 rune sets');
    await tick();
    const offered: { id: number; count: number; name: string }[] = [];
    const attempted: string[] = [];
    spyOn(Trade, 'myOffer').mockImplementation(() => offered);
    spyOn(Trade, 'removeAll').mockResolvedValue(true);
    spyOn(Trade, 'offer').mockImplementation(async (name, count) => {
        attempted.push(name);
        if (name === 'Rune full helm') offered.push({ id: 1164, count, name });
        return true;
    });
    expect(await bot.putUp(new Map([[1163, 10], [1127, 10], [1079, 10]]))).toBe(false);
    expect(attempted).toEqual(['Rune full helm', 'Rune platebody']);
});

test('a restock that runs short reduces every piece to complete sets', async () => {
    const { bot, state, tick } = await fixture({}, [[1163, 10], [1127, 10], [1079, 10]]);
    bot.handleCommand('Alice', 'buying 10 rune sets');
    state.bank.set(1127, 3);
    await tick();
    expect(bot.counter().intentFor('Alice', Date.now(), 90_000)?.maxQty).toBe(3);
    expect(bot.saleReady()).toBe(true);
    spyOn(Trade, 'theirOffer').mockReturnValue([]);
    expect([...bot.appraiseNow('Alice').owe]).toEqual([[1163, 3], [1127, 3], [1079, 3]]);
});

test('fetches 24 nonnoteable keys and opens the prepared sale instead of banking them again', async () => {
    const { bot, state, order, tick } = await fixture();
    order();
    bot.requests().add('Alice');

    await tick();
    expect(Inventory.free()).toBe(3);
    expect(state.pack.get(989)).toBe(24);
    expect(state.pack.get(995)).toBe(200_000);
    await tick();

    expect(bot.counter().current()?.customer).toBe('Alice');
    expect(state.pack.get(989)).toBe(24);
    expect(state.bank.get(989)).toBe(0);
});

test('keeps a prepared sale in the pack until its buyer requests a trade', async () => {
    const { bot, state, order, tick } = await fixture();
    order();

    await tick();
    await tick();
    expect(state.pack.get(989)).toBe(24);
    expect(state.bank.get(989)).toBe(0);

    bot.requests().add('Alice');
    await tick();
    expect(bot.counter().current()?.customer).toBe('Alice');
});

test.each(['cash', 'reset'] as const)('settles %s before serving a prepared sale, then fetches and opens it', async reason => {
    const { bot, state, order, tick } = await fixture();
    order();
    await tick();
    if (reason === 'cash') {
        state.pack.set(995, 250_000);
    } else {
        await bot['resetState']();
        order();
    }
    bot.requests().add('Alice');

    await tick();
    expect(bot.counter().current()).toBeNull();
    expect(state.pack.get(989) ?? 0).toBe(0);
    expect(state.bank.get(989)).toBe(24);
    expect(state.pack.get(995)).toBe(200_000);
    expect(bot.settleForced()).toBe(false);

    await tick();
    await tick();
    expect(bot.counter().current()?.customer).toBe('Alice');
});

test('banks a crowded pack before opening an incoming purchase', async () => {
    const { bot, state, tick } = await fixture();
    state.pack.set(989, 24);
    state.bank.set(989, 0);
    bot.requests().add('Bob');

    await tick();
    expect(bot.counter().current()).toBeNull();
    expect(state.pack.get(989) ?? 0).toBe(0);
    expect(state.bank.get(989)).toBe(24);
    await tick();
    expect(bot.counter().current()?.customer).toBe('Bob');
});

function failTrade(bot: MarketMaker, customer: string): void {
    bot.counter().open(customer, Date.now() - 100_000).sawOpen = true;
    bot.dropExpired();
}

test('blacklists the fifth opened failure and refuses later requests after cooldown', async () => {
    const { bot, tick } = await fixture({ blacklist: ['Eve'], cooldownSeconds: 0 });
    for (let i = 0; i < 4; i++) {
        failTrade(bot, i % 2 === 0 ? 'Alice' : ' alice ');
        expect(bot.blocked('Alice')).toBe(false);
    }
    failTrade(bot, 'ALICE');
    expect(bot.blocked('Alice')).toBe(true);
    expect(bot.blocked('Eve')).toBe(true);
    expect(SettingsStore.resolve('MarketMaker', MARKET_MAKER_SETTINGS).blacklist).toEqual(['eve', 'alice']);

    bot.requests().add('Alice');
    await tick();
    expect(bot.counter().current()).toBeNull();
    expect(bot.requests().has('Alice')).toBe(false);
});

test('a completed trade resets only that player\'s consecutive failures', async () => {
    const { bot } = await fixture();
    for (let i = 0; i < 4; i++) {
        failTrade(bot, 'Alice');
        failTrade(bot, 'Bob');
    }
    bot.completed({ give: new Map([[989, 1]]), get: new Map([[995, 100]]) }, ' ALICE ');
    failTrade(bot, 'Bob');
    expect(bot.blocked('Bob')).toBe(true);
    for (let i = 0; i < 4; i++) {
        failTrade(bot, 'Alice');
        expect(bot.blocked('Alice')).toBe(false);
    }
    failTrade(bot, 'Alice');
    expect(bot.blocked('Alice')).toBe(true);
});

test('requests that never opened do not count toward blacklisting', async () => {
    const { bot } = await fixture();
    for (let i = 0; i < 5; i++) {
        bot.counter().open('Alice', Date.now() - 100_000);
        bot.dropExpired();
    }
    for (let i = 0; i < 4; i++) failTrade(bot, 'Alice');
    expect(bot.blocked('Alice')).toBe(false);
    failTrade(bot, 'Alice');
    expect(bot.blocked('Alice')).toBe(true);
});

test('a trade arriving after its invitation expires does not wedge the Seers shop', async () => {
    const { bot, tick } = await fixture({ advertiseSeconds: 0 });
    bot.counter().open('Alice', Date.now() - 11_000);
    await tick();
    expect(bot.counter().current()).toBeNull();

    let active = true;
    spyOn(Trade, 'active').mockImplementation(() => active);
    spyOn(Trade, 'decline').mockImplementation(async () => { active = false; });
    spyOn(reader, 'modals').mockImplementation(() => ({ main: active ? 3323 : -1, side: active ? 3321 : -1, chat: -1 }));
    spyOn(reader, 'worldTile').mockReturnValue({ x: 2725, z: 3491, level: 0 });
    spyOn(RandomEvents, 'detect').mockReturnValue(null);
    const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
    const clock = spyOn(performance, 'now').mockReturnValue(1_000_000);
    const ctx = new ScriptContext();
    Supervisor.resetProgress();
    try {
        for (let minute = 0; minute <= 55; minute++) {
            clock.mockReturnValue(1_000_000 + minute * 60_000);
            const recovery = Supervisor.intercept(ctx, bot);
            if (recovery) {
                await recovery.run();
                break;
            }
            await tick();
        }
        expect(restart.mock.calls).toEqual([]);
        bot.requests().add('Bob');
        await tick();
        expect(bot.counter().current()?.customer).toBe('Bob');
    } finally {
        clock.mockRestore();
        Supervisor.resetProgress();
    }
});

test('counts each closed trade once after the screen transition grace period', async () => {
    const { bot } = await fixture();
    let now = Date.now();
    spyOn(Date, 'now').mockImplementation(() => now);
    for (let i = 0; i < 5; i++) {
        bot.counter().open('Alice', now).sawOpen = true;
        bot.dropExpired();
        now += 2_999;
        bot.dropExpired();
        expect(bot.blocked('Alice')).toBe(false);
        now++;
        bot.dropExpired();
        bot.dropExpired();
        expect(bot.blocked('Alice')).toBe(i === 4);
    }
});

test('releasing an opened trade leaves the failure streak unchanged', async () => {
    const { bot } = await fixture();
    for (let i = 0; i < 4; i++) failTrade(bot, 'Alice');
    bot.counter().open('Alice', Date.now()).sawOpen = true;
    bot.release('Alice', 'the shop could not offer its items');
    expect(bot.blocked('Alice')).toBe(false);
    failTrade(bot, 'Alice');
    expect(bot.blocked('Alice')).toBe(true);
});

test.each(['cancelled', 'completed', 'late'])('reconciles a %s confirmation', async outcome => {
    const completed = outcome !== 'cancelled';
    const { bot, state, tick } = await fixture();
    for (let i = 0; i < 4; i++) failTrade(bot, 'Alice');
    state.players = [];
    const window = bot.counter().open('Alice', Date.now());
    window.accepted = { give: new Map([[989, 1]]), get: new Map([[995, 100]]) };
    let active = true;
    spyOn(Trade, 'active').mockImplementation(() => active);
    spyOn(Trade, 'partner').mockReturnValue('Alice');
    spyOn(Trade, 'onConfirmScreen').mockReturnValue(true);
    spyOn(reader, 'tradeConfirmReady').mockReturnValue(true);
    spyOn(reader, 'tradeConfirmOffers').mockReturnValue({
        mine: [{ id: 989, name: 'Crystal key', count: 1, slot: 0, ops: [], comId: 3542 }],
        theirs: [{ id: 995, name: 'Coins', count: 100, slot: 0, ops: [], comId: 3532 }]
    });
    spyOn(Trade, 'accept').mockImplementation(async () => {
        if (outcome === 'late') return true;
        active = false;
        if (completed) state.pack.set(995, 200_100);
        else state.pack.set(989, 1);
        return true;
    });
    await tick();
    if (outcome === 'late') {
        active = false;
        state.pack.set(995, 200_100);
        await tick();
    }
    expect(bot.counter().current()).toBeNull();
    expect(bot.blocked('Alice')).toBe(!completed);
    if (completed) {
        failTrade(bot, 'Alice');
        expect(bot.blocked('Alice')).toBe(false);
    }
});

test('a customer who leaves the confirmation screen open still times out', async () => {
    const { bot, tick } = await fixture();
    for (let i = 0; i < 4; i++) failTrade(bot, 'Alice');
    bot.counter().open('Alice', Date.now() - 100_000).sawOpen = true;
    let active = true;
    spyOn(Trade, 'active').mockImplementation(() => active);
    spyOn(Trade, 'partner').mockReturnValue('Alice');
    spyOn(Trade, 'onConfirmScreen').mockReturnValue(true);
    spyOn(reader, 'tradeConfirmReady').mockReturnValue(false);
    spyOn(Trade, 'decline').mockImplementation(async () => {
        active = false;
    });
    bot.counter().current()!.accepted = { give: new Map([[989, 1]]), get: new Map([[995, 100]]) };
    await tick();
    expect(active).toBe(false);
    expect(bot.counter().current()).toBeNull();
    expect(bot.blocked('Alice')).toBe(true);
});

test.each([200000, 160000])('keeps the carried %s coins when depositing purchased goods', async purse => {
    const { state, tick } = await fixture();
    state.pack.set(995, purse);
    state.pack.set(989, 24);
    await tick();
    expect(state.pack.get(995)).toBe(200000);
    expect(state.pack.has(989)).toBe(false);
    if (purse === 200000) expect(Bank.withdrawXById).not.toHaveBeenCalled();
    else expect(Bank.withdrawXById).toHaveBeenCalledWith(995, 40000);
});

test.each([200000, 0])('deposits only the sale surplus for a float of %s', async coinFloat => {
    const { state, tick, bot } = await fixture({ coinFloat });
    state.pack.set(995, 350000);
    await tick();
    expect(Bank.depositXById).toHaveBeenCalledWith(995, 350000 - coinFloat);
    expect(Bank.withdrawXById).not.toHaveBeenCalled();
    expect(state.pack.get(995)).toBe(coinFloat);
    expect(bot.stocked(995)).toBe(550000);
});

test('a partially deposited purchase stays owed when the pack has room again', async () => {
    const { state, tick, bot } = await fixture();
    state.pack.set(989, 24);
    spyOn(Bank, 'depositAllMatching').mockImplementation(async () => {
        state.pack.set(989, 1);
        state.bank.set(989, 47);
    });
    await tick();
    expect(bot.stocked(989)).toBe(48);
    expect(bot.settleForced()).toBe(true);
    expect(bot.bankReady(Date.now())).toBe(false);
    expect(state.bankOpen).toBe(false);
});

test('turning off Dynamic pricing in script parameters uses saved quotes even with a learned baseline', async () => {
    const key = 'rs2b0t:market-signals-v1';
    const modal = new ParamsModal(() => false, () => {});
    try {
        SettingsStore.save('MarketMaker', 'discoverPrices', 'true');
        modal.open('MarketMaker', MARKET_MAKER_SETTINGS);
        const label = Array.from(document.querySelectorAll('.rs2b0t-param-label')).find(el => el.textContent === 'Dynamic pricing');
        const toggle = label?.parentElement?.querySelector<HTMLInputElement>('input[type="checkbox"]');
        expect(toggle?.checked).toBe(true);
        toggle!.click();
        modal.close();
        expect(SettingsStore.saved('MarketMaker', 'discoverPrices')).toBe('false');

        localStorage.setItem(key, JSON.stringify({ at: Date.now(), prices: [[989, 120, 80, 10]],
            baseline: { book: 'Keys', rows: [{ item: 989, savedBuy: 100, savedSell: 101, buy: 98, sell: 110, through: 42 }] } }));
        const { bot, tick } = await fixture(SettingsStore.resolve('MarketMaker', MARKET_MAKER_SETTINGS));
        await tick();
        const book = bot.activeBook();
        expect(resolvePrices(book, book.rows[0])).toMatchObject({ buy: 100, sell: 101 });
    } finally {
        modal.dispose();
        localStorage.removeItem(key);
    }
});

test('discovered prices update between windows and invalidate only affected queued sales', async () => {
    const key = 'rs2b0t:market-signals-v1';
    let now = Date.now();
    spyOn(Date, 'now').mockImplementation(() => now);
    const update = (percent: number) => localStorage.setItem(key, JSON.stringify({ at: now, prices: [[989, 120, 80, percent]] }));
    try {
        update(10);
        const { bot, order } = await fixture({ discoverPrices: true });
        expect(bot.activeBook().rows[0]).toMatchObject({ buy: 78, sell: 111 });
        spyOn(Trade, 'theirOffer').mockReturnValue([{ id: 989, name: 'Crystal key', count: 2 }]);
        expect(bot.appraiseNow('Bob').total).toBe(156);
        order();
        bot.counter().remember({ itemId: 1163, maxQty: 1, customer: 'Bob', askedAtMs: now });
        bot.requests().add('Alice');
        bot.counter().open('Carol', now);
        now += 6000;
        update(20);
        bot['refreshPrices']();
        expect(bot.activeBook().rows[0].sell).toBe(111);
        bot.counter().close();
        bot['refreshPrices']();
        expect(bot.activeBook().rows[0].sell).toBe(121);
        expect(bot.counter().intentFor('Alice', now, 90000)).toBeNull();
        expect(bot.requests().has('Alice')).toBe(false);
        expect(bot.counter().intentFor('Bob', now, 90000)).not.toBeNull();

        now += 600000;
        bot['refreshPrices']();
        expect(bot.activeBook().rows[0].sell).toBe(121);
        now += 6000;
        localStorage.setItem(key, JSON.stringify({ at: now, prices: [] }));
        bot['refreshPrices']();
        expect(bot.activeBook().rows[0].sell).toBeUndefined();
    } finally {
        localStorage.removeItem(key);
    }
});

test('settled items change the pack once and leave the bank snapshot untouched', async () => {
    const { bot, state } = await fixture();
    state.pack.set(989, 2);
    bot.completed({ give: new Map([[995, 200]]), get: new Map([[989, 2]]) }, 'Alice');
    expect(bot.stocked(989)).toBe(26);
    state.pack.delete(989);
    bot.completed({ give: new Map([[989, 2]]), get: new Map([[995, 202]]) }, 'Bob');
    expect(bot.stocked(989)).toBe(24);
});

test('inventory pricing waits for the initial bank snapshot and reacts to changes between updates', async () => {
    const key = 'rs2b0t:market-signals-v1';
    let now = Date.now();
    spyOn(Date, 'now').mockImplementation(() => now);
    const update = () => localStorage.setItem(key, JSON.stringify({ at: now, prices: [], activity: [
        { item: 989, bought: 0, sold: 10, cost: 0, realized: 101, buyers: 2, sellers: 0 }
    ] }));
    try {
        update();
        const { bot, state } = await fixture({ discoverPrices: true });
        expect(bot.stocked(989)).toBe(24);
        expect(bot.activeBook().rows[0].sell).toBeUndefined();
        state.bank.delete(989);
        await bot.refreshLedger();
        await Bank.close();
        now += 60_000;
        update();
        bot['refreshPrices']();
        expect(bot.activeBook().rows[0].sell).toBe(131);
    } finally {
        localStorage.removeItem(key);
    }
});

test('a stale feed on restart restores learned prices without applying temporary adjustments', async () => {
    const key = 'rs2b0t:market-signals-v1';
    localStorage.setItem(key, JSON.stringify({ at: Date.now() - 600_000, prices: [[989, 150, 30, 30]],
        baseline: { book: 'Keys', rows: [{ item: 989, savedBuy: 100, savedSell: 101, buy: 98, sell: 110, through: 42 }] } }));
    try {
        const { bot } = await fixture({ discoverPrices: true });
        expect(bot.activeBook().rows[0]).toMatchObject({ buy: 98, sell: 110 });
    } finally {
        localStorage.removeItem(key);
    }
});


test('Dynamic pricing defaults off, leaving saved book prices fixed', async () => {
    expect(MARKET_MAKER_SETTINGS.discoverPrices?.default).toBe(false);
    const key = 'rs2b0t:market-signals-v1';
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), prices: [[989, 120, 80, 10]],
        baseline: { book: 'Keys', rows: [{ item: 989, savedBuy: 100, savedSell: 101, buy: 98, sell: 110, through: 42 }] } }));
    try {
        const { bot } = await fixture();
        expect(resolvePrices(bot.activeBook(), bot.activeBook().rows[0]!)).toEqual({ buy: 100, sell: 101 });
    } finally {
        localStorage.removeItem(key);
    }
});

test('advertising marks one-sided rows with x and omits ineligible sides', async () => {
    const { bot, state } = await fixture({}, [[989, 100], [1163, 0]]);
    bot['book'] = {
        name: 'Keys', margin: 0, maxTradeValue: 1_000_000,
        rows: [
            { id: 989, mid: 100, cap: 100, buying: true, selling: true },
            { id: 1163, mid: 100, cap: 100, buying: true, selling: true }
        ]
    };
    const said: string[] = [];
    spyOn(bot, 'say').mockImplementation(text => said.push(text));
    bot['advertCycle'] = 0;
    bot['advertiseCursor'] = 0;
    bot.advertiseNow();
    expect(said).toEqual(['Trading: Crystal key x-101, Rune full helm 100-x']);

    state.bank.set(989, 50);
    await bot.refreshLedger();
    said.length = 0;
    bot['advertCycle'] = 0;
    bot.advertiseNow();
    expect(said).toEqual(['Trading: Crystal key 100-101, Rune full helm 100-x']);
});

test('price check replies with quote, stock and stock cap', async () => {
    const { bot } = await fixture({}, [[440, 5_000]]);
    bot['book'] = {
        name: 'Ores', margin: 20, maxTradeValue: 1_000_000,
        rows: [{ id: 440, mid: 20, cap: 15_000, buying: true, selling: true }]
    };
    const said: string[] = [];
    spyOn(bot, 'say').mockImplementation(text => said.push(text));
    bot.handleCommand('Alice', 'pc iron ore');
    expect(said).toEqual(['Iron ore 18-22 stock: 5,000 stock cap: 15,000']);
});

test('clearing buys at the other marketmaker sell price and sells at their buy price', async () => {
    const { bot } = await fixture({}, [[989, 0]]);
    bot['book'] = {
        name: 'Keys', margin: 0, maxTradeValue: 1_000_000,
        rows: [{ id: 989, mid: 100, buy: 100, sell: 120, cap: 100, buying: true, selling: true }]
    };
    spyOn(Trade, 'active').mockReturnValue(true);
    spyOn(Trade, 'partner').mockReturnValue('Alice');
    spyOn(Trade, 'onConfirmScreen').mockReturnValue(false);
    spyOn(Trade, 'accept').mockResolvedValue(true);
    spyOn(Trade, 'myOffer').mockReturnValue([{ id: 995, name: 'Coins', count: 180 }]);
    spyOn(Trade, 'theirOffer').mockReturnValue([{ id: 989, name: 'Crystal key', count: 2 }]);
    bot.startClearing({ seller: 'Alice', side: 'buy', itemId: 989, qty: 2, price: 90 });
    bot['clearing']!.stage = 'window';
    for (let i = 0; i < 4; i++) await bot.runClearing();
    expect(bot.clearingOrder()?.accepted).toEqual({
        give: new Map([[995, 180]]),
        get: new Map([[989, 2]])
    });

    // Sell side: their advertised bid (400) beats our ask (120), so we take their price.
    bot['clearing'] = null;
    bot['book'] = {
        name: 'Keys', margin: 0, maxTradeValue: 1_000_000,
        rows: [{ id: 989, mid: 200, buy: 100, sell: 120, cap: 100, buying: true, selling: true }]
    };
    spyOn(Trade, 'myOffer').mockReturnValue([{ id: 989, name: 'Crystal key', count: 10 }]);
    spyOn(Trade, 'theirOffer').mockReturnValue([{ id: 995, name: 'Coins', count: 4_000 }]);
    bot.startClearing({ seller: 'Alice', side: 'sell', itemId: 989, qty: 10, price: 400 });
    bot['clearing']!.stage = 'window';
    for (let i = 0; i < 4; i++) await bot.runClearing();
    expect(bot.clearingOrder()?.accepted).toEqual({
        give: new Map([[989, 10]]),
        get: new Map([[995, 4_000]])
    });
});

test('failed automated clearing blocks only that seller and item pair', async () => {
    const { bot } = await fixture({}, [[989, 0], [1163, 0]]);
    bot['book'] = {
        name: 'Keys', margin: 0, maxTradeValue: 1_000_000,
        rows: [
            { id: 989, mid: 100, buy: 100, sell: 120, cap: 100, buying: true, selling: true },
            { id: 1163, mid: 100, buy: 100, sell: 120, cap: 100, buying: true, selling: true }
        ]
    };
    bot['noteCompetitorAd']('Alice', 'Trading: Crystal key 80-90, Rune full helm 80-90', Date.now());
    bot['noteCompetitorAd']('Bob', 'Trading: Crystal key 80-90', Date.now());
    bot.startClearing({ seller: 'Alice', side: 'buy', itemId: 989, qty: 10, price: 90 });
    await bot.abortClearing('trade window never opened');
    expect(bot.blocked('Alice')).toBe(false);
    expect(bot.clearPairsBlocked().has('alice|989')).toBe(true);
    const next = bot.nextClear();
    expect(next).not.toBeNull();
    expect(next?.seller).toBe('Alice');
    expect(next?.itemId).toBe(1163);
    bot['competitorQuotes'].delete('alice');
    const bob = bot.nextClear();
    expect(bob?.seller).toBe('Bob');
    expect(bob?.itemId).toBe(989);
});

test('net worth values pack and bank cash plus stock at mid', async () => {
    const { bot, state } = await fixture({}, [[989, 24]]);
    // pack 200,000 coins + bank 200,000 coins + 24 keys at book mid 100.
    expect(bot.currentWorth()).toBe(402_400);
    state.pack.set(1163, 2);
    expect(bot.currentWorth()).toBe(402_600);
});


test('clearing waits out the offer-to-confirm gap after accepting', async () => {
    const { bot } = await fixture();
    bot.startClearing({ seller: 'Alice', side: 'buy', itemId: 989, qty: 2, price: 90 });
    const order = bot.clearingOrder()!;
    order.stage = 'window';
    order.accepted = { give: new Map([[995, 180]]), get: new Map([[989, 2]]) };
    spyOn(Trade, 'active').mockReturnValue(false);
    await bot.runClearing();
    expect(bot.clearingOrder()).toBe(order);
    expect(order.expectedReceipt).toBeUndefined();
    expect(bot.clearPairsBlocked().size).toBe(0);
});
