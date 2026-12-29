import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader, type ChatLine } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { ARRANGE_SWAP_COM, BANK_INSERT_VARP } from '#/bot/api/bank/bankSort.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';
import { ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { ScriptRunner } from '#/bot/runtime/ScriptRunner.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { resetLiveCatalog } from '#/bot/api/market/catalog.js';
import { Trade, type TradeItem } from '#/bot/api/trade/Trade.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import CollisionMap from '#/client/dash3d/CollisionMap.js';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import { marketOrderQuantity } from '#/bot/scripts/AccountLeveler/marketLots.js';
import { gatheringTool, rangedArmour, rangedBow } from '#/bot/scripts/AccountLeveler/equipment.js';
import { rangingGuildPlan } from '#/bot/scripts/AccountLeveler/rangingGuild.js';
import { emptyMemory, resolveActivity } from '#/bot/scripts/AccountLeveler/planner.js';
import type { ActivityPlan, LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';
import { buyMarketItem, marketItemId, MARKET_COOLDOWN, MARKET_PREFIX, SEERS_MARKET_STAND } from '#/bot/scripts/AccountLeveler/market.js';

afterEach(() => { mock.restore(); resetLiveCatalog(); });

function scenario() {
    const state = { stage: 'none', coins: 30000, purse: 0, bankOpen: false, axes: 0, chats: [] as ChatLine[], price: 18000,
        partner: 'seers market', seller: 'seers market', response: '1 x Rune axe = 18,000gp (18,000ea). Trade me.',
        theirs: [{ id: 1360, name: 'Rune axe', count: 1 }] as TradeItem[], mine: [] as TradeItem[],
        confirmTheirs: null as TradeItem[] | null, confirmMine: null as TradeItem[] | null,
        players: [{ name: 'Seers market', distance: 1 }], open: true, complete: true, accepts: 0, offers: [] as number[], walks: 0, messages: 0, delays: 0 };
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'myName').mockReturnValue('Buyer');
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'tile').mockReturnValue(new Tile(2725, 3491, 0));
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Inventory, 'free').mockReturnValue(4);
    spyOn(Inventory, 'countById').mockImplementation(id => id === 995 ? state.purse : id === 1360 ? state.axes : 0);
    spyOn(Bank, 'openNearest').mockImplementation(async () => { state.bankOpen = true; return true; });
    spyOn(Bank, 'isOpen').mockImplementation(() => state.bankOpen);
    spyOn(Bank, 'count').mockImplementation(() => state.coins - state.purse);
    spyOn(Bank, 'withdrawX').mockImplementation(async (_name, count) => {
        if (!state.bankOpen || count > state.coins - state.purse) return false;
        state.purse += count;
        return true;
    });
    spyOn(Bank, 'depositXById').mockImplementation(async (_id, count) => { state.purse -= count; return true; });
    spyOn(Bank, 'close').mockImplementation(async () => { state.bankOpen = false; return true; });
    spyOn(reader, 'players').mockImplementation(() => state.players.map(({ name, distance }, index) => ({
        index: index + 5, name, tile: { x: 2725 + distance, z: 3491, level: 0 }, distance, inCombat: false, combatLevel: 3, faceEntity: -1
    })));
    spyOn(reader, 'objCatalog').mockReturnValue([
        { id: 1359, name: 'Rune axe', cost: 12800, stackable: false, members: false, equippable: true, certlink: -1, certtemplate: -1 },
        { id: 1360, name: 'Rune axe', cost: 12800, stackable: true, members: false, equippable: false, certlink: 1359, certtemplate: 799 }
    ]);
    spyOn(reader, 'chat').mockImplementation(() => state.chats);
    spyOn(actions, 'sayPublic').mockImplementation(() => {
        state.messages++;
        if (state.response) state.chats.unshift({ type: 2, username: state.seller, text: state.response });
        return true;
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async () => { state.walks++; return true; });
    spyOn(Execution, 'delay').mockImplementation(async () => { state.delays++; });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(Trade, 'active').mockImplementation(() => state.stage !== 'none');
    spyOn(Trade, 'onOfferScreen').mockImplementation(() => state.stage === 'offer');
    spyOn(Trade, 'onConfirmScreen').mockImplementation(() => state.stage === 'confirm');
    spyOn(Trade, 'partner').mockImplementation(() => state.partner);
    spyOn(Trade, 'myOffer').mockImplementation(() => state.mine);
    spyOn(Trade, 'theirOffer').mockImplementation(() => state.theirs);
    spyOn(reader, 'tradeConfirmReady').mockReturnValue(true);
    spyOn(reader, 'tradeConfirmOffers').mockImplementation(() => ({ mine: state.confirmMine ?? state.mine, theirs: state.confirmTheirs ?? state.theirs }) as ReturnType<typeof reader.tradeConfirmOffers>);
    spyOn(Trade, 'request').mockImplementation(async () => { if (state.open) state.stage = 'offer'; return true; });
    spyOn(Trade, 'offer').mockImplementation(async (_item, count) => {
        state.offers.push(count);
        state.mine = [{ id: 995, name: 'Coins', count }];
        return true;
    });
    spyOn(Trade, 'accept').mockImplementation(async () => {
        state.accepts++;
        if (state.stage === 'offer') state.stage = 'confirm';
        else if (state.complete) { state.stage = 'none'; state.coins -= state.price; state.purse -= state.price; state.axes++; }
        return true;
    });
    spyOn(Trade, 'decline').mockImplementation(async () => { state.stage = 'none'; });
    return { state, buy: { id: 1359, quantity: 1, world: 1 } };
}

test('buys one authenticated noted axe at the quoted price and checks the receipt', async () => {
    const { state, buy } = scenario();
    expect(await buyMarketItem(buy)).toBe('bought');
    expect(state.offers).toEqual([18000]);
    expect(state.accepts).toBe(2);
    expect(state.axes).toBe(1);
    expect(state.coins).toBe(12000);
    expect(state.messages).toBe(1);
});

test.each(['absent', 'sold out', 'silent', 'busy', 'world', 'insufficient coins', 'reserve', 'foreign quote', 'stale quote'])('optional market miss continues without spending: %s', async reason => {
    const { state, buy } = scenario();
    if (reason === 'absent') state.players = [];
    if (reason === 'sold out') state.response = 'I have no Rune axe right now.';
    if (reason === 'silent') state.response = '';
    if (reason === 'busy') state.open = false;
    if (reason === 'world') buy.world = 2;
    if (reason === 'insufficient coins') state.coins = 17000;
    if (reason === 'reserve') state.coins = 18100;
    if (reason === 'foreign quote') state.seller = 'another seller';
    if (reason === 'stale quote') {
        state.chats.push({ type: 2, username: state.seller, text: state.response });
        state.response = '';
    }
    expect(await buyMarketItem(buy)).toBe(['absent', 'sold out', 'insufficient coins', 'reserve'].includes(reason) ? 'unavailable' : 'retry');
    expect(state.offers).toEqual([]);
    expect(state.accepts).toBe(0);
    expect(state.delays).toBeLessThanOrEqual(480);
    expect(state.walks).toBeLessThanOrEqual(1);
    if (reason === 'world') expect(state.messages).toBe(0);
});

test.each(['partner', 'wrong item', 'extra item', 'extra quantity', 'confirm item', 'confirm coins', 'empty confirm'])('rejects a changed or incorrect trade: %s', async change => {
    const { state, buy } = scenario();
    if (change === 'partner') state.partner = 'another seller';
    if (change === 'wrong item') state.theirs = [{ id: 1351, name: 'Rune axe', count: 1 }];
    if (change === 'extra item') state.theirs.push({ id: 1351, name: 'Bronze axe', count: 1 });
    if (change === 'extra quantity') state.theirs[0].count = 2;
    if (change === 'confirm item') state.confirmTheirs = [{ id: 1351, name: 'Rune axe', count: 1 }];
    if (change === 'confirm coins') state.confirmMine = [{ id: 995, name: 'Coins', count: 20000 }];
    if (change === 'empty confirm') state.confirmTheirs = [];
    expect(await buyMarketItem(buy)).toBe('retry');
    expect(state.accepts).toBeLessThan(2);
    expect(state.coins).toBe(30000);
    expect(state.purse).toBe(0);
    expect(state.stage).toBe('none');
});

test('a seller that never confirms times out and the trade closes', async () => {
    const { state, buy } = scenario();
    state.complete = false;
    expect(await buyMarketItem(buy)).toBe('retry');
    expect(state.delays).toBeLessThanOrEqual(100);
    expect(state.stage).toBe('none');
    expect(state.messages).toBe(1);
});

test('the buyer reaches Seers empty-handed and withdraws the quoted price only after arrival', async () => {
    const { state, buy } = scenario();
    spyOn(Traversal, 'walkResilient').mockImplementation(async () => {
        expect(state.purse).toBe(0);
        expect(Bank.withdrawX).not.toHaveBeenCalled();
        return true;
    });
    state.coins = 45150903;
    expect(await buyMarketItem(buy)).toBe('bought');
    expect(spyOn(Bank, 'withdrawX').mock.calls).toEqual([['Coins', 18000]]);
    expect(state.coins).toBe(45150903 - 18000);
    expect(state.purse).toBe(0);
});

test('a closed trade without an item receipt is not reported as a purchase', async () => {
    const { state, buy } = scenario();
    spyOn(Trade, 'accept').mockImplementation(async () => { state.stage = 'none'; return true; });
    expect(await buyMarketItem(buy)).toBe('retry');
    expect(state.axes).toBe(0);
    expect(state.coins).toBe(30000);
});

test('an event during the trade returns the coins without accepting', async () => {
    const { state, buy } = scenario();
    spyOn(EventSignal, 'pending').mockImplementation(() => state.mine.length > 0);
    expect(await buyMarketItem(buy)).toBe('retry');
    expect(state.accepts).toBe(0);
    expect(state.stage).toBe('none');
});


test('a new quote identical to an older chat line is still eligible', async () => {
    const { state, buy } = scenario();
    state.chats.push({ type: 2, username: state.seller, text: state.response });
    expect(await buyMarketItem(buy)).toBe('bought');
});

function gearMarket() {
    const { state } = scenario();
    const bow = { id: 861, name: 'Magic shortbow', cost: 1536, stackable: false, members: true, equippable: true, certlink: -1, certtemplate: -1 };
    spyOn(reader, 'objCatalog').mockReturnValue([bow, { ...bow, id: 72, equippable: false },
        { ...bow, id: 2499, name: 'Dragonhide body' }, { ...bow, id: 2501, name: 'Dragonhide body' },
        { ...bow, id: 2487, name: 'Dragon vambraces' }, { ...bow, id: 2493, name: 'Dragonhide chaps' }]);
    const cooldowns: Record<string, number> = {};
    const snapshot: LevelerSnapshot = { levels: { ranged: 50, defence: 40 }, stock: { coins: 80000, '#72': 1, '#853': 1 },
        bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000,
        marketItem: need => marketItemId(need, cooldowns, snapshot.now) };
    return { state, snapshot, cooldowns };
}

test('Seers can supply the strung bow and each wearable dragonhide slot independently', () => {
    const { snapshot, cooldowns } = gearMarket();
    expect(rangedBow(snapshot).id).toBe(861);
    expect(rangedArmour(snapshot).map(need => need.id)).toEqual([2499, 2493, 2487]);
    const guild = rangingGuildPlan(snapshot, emptyMemory())!;
    expect(guild.needs.filter(need => need.equip).map(need => need.id)).toEqual([861, 2499, 2493, 2487]);
    expect(resolveActivity(snapshot, guild, emptyMemory(), () => 0)).toMatchObject({ plan: { script: 'SeersMarket', output: { id: 861 } } });
    snapshot.levels.defence = 39;
    expect(rangedArmour(snapshot).map(need => need.id)).toEqual([2493, 2487]);
    cooldowns[MARKET_PREFIX + 861] = snapshot.now + MARKET_COOLDOWN;
    expect(rangedBow(snapshot).id).toBe(853);
    expect(rangedArmour(snapshot).map(need => need.id)).toEqual([2493, 2487]);
    snapshot.now += MARKET_COOLDOWN;
    expect(rangedBow(snapshot).id).toBe(861);
});

test('market asks for the exact colour and refuses a same-named substitute', async () => {
    const { state } = gearMarket();
    state.response = '1 x Blue dragonhide body = 18,000gp (18,000ea). Trade me.';
    state.theirs = [{ id: 2501, name: 'Dragonhide body', count: 1 }];
    expect(await buyMarketItem({ id: 2499, quantity: 1, world: 1 })).toBe('retry');
    expect(actions.sayPublic).toHaveBeenCalledWith('buying 1 Blue dragonhide body');
    expect(state.accepts).toBe(0);
});

test('a partial quote buys only the offered quantity at the quoted total', async () => {
    const { state, buy } = scenario();
    state.response = '2 x Rune axe = 18,000gp (9,000ea). Trade me.';
    state.theirs[0].count = 2;
    spyOn(Inventory, 'countById').mockImplementation(id => id === 995 ? state.purse : id === 1360 ? 2 * state.axes : 0);
    expect(await buyMarketItem({ ...buy, id: 1359, quantity: 3 })).toBe('bought');
    expect(state.offers).toEqual([18000]);
});

test('NPC stock takes priority, and a missing market supply is banked before the queued activity', () => {
    const { snapshot } = gearMarket();
    const plan: ActivityPlan = { id: 'train', script: 'AutoFighter', label: 'Train', objective: 'ranged', settings: {},
        needs: [{ item: 'Bronze arrow', count: 10 }, { item: 'Magic shortbow', id: 861, count: 2 }] };
    snapshot.marketItem = need => need.item === 'Bronze arrow' ? 882 : 861;
    snapshot.stock['#861'] = 1;
    const decision = resolveActivity(snapshot, plan, emptyMemory(), () => 0);
    expect(decision).toMatchObject({ kind: 'activity', plan: { script: 'SeersMarket', output: { id: 861, count: 1 } } });
    if (decision.kind === 'activity') expect(decision.queue[1]).toBe(plan);
    snapshot.stock['#861']++;
    expect(resolveActivity(snapshot, plan, emptyMemory(), () => 0)).toMatchObject({ kind: 'activity', plan: { script: 'AutoFighter' } });
    snapshot.unavailableItems = ['bronze arrow'];
    expect(resolveActivity(snapshot, plan, emptyMemory(), () => 0)).toMatchObject({ plan: { script: 'SeersMarket', output: { id: 882, count: 1000 } } });
});

test('market shopping leaves the queued activity funds available even above the old cap', async () => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    const snapshot: LevelerSnapshot = { levels: {}, stock: { coins: 510000 }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 };
    state.coins = 510000;
    state.price = 500000;
    state.response = '1 x Rune axe = 500,000gp (500,000ea). Trade me.';
    spyOn(bot['supplies'], 'bank').mockResolvedValue(true);
    const departure = spyOn(bot['supplies'], 'closeBank').mockResolvedValue(true);
    spyOn(bot['supplies'], 'deposit').mockResolvedValue();
    const withdraw = spyOn(bot['supplies'], 'withdraw').mockImplementation(async (_name, count) => { state.coins = count; return true; });
    const next: ActivityPlan = { id: 'craft-laws', label: 'Craft law runes', objective: 'runecrafting', script: 'JiveRC', settings: {}, needs: [{ item: 'Air rune', count: 5 }] };
    expect(await bot['buyMarketSupply'](snapshot, { item: 'Rune axe', id: 1359, count: 1 }, 10000, [next])).toBe(true);
    expect(departure).toHaveBeenCalledWith(SEERS_MARKET_STAND, next.needs);
    expect(withdraw).not.toHaveBeenCalled();
    expect(spyOn(Bank, 'withdrawX').mock.calls).toEqual([['Coins', 500000]]);
    expect(state.offers).toEqual([500000]);
});

test.each(['maze', 'pending', 'interrupted', 'failed'])('Seers essence order after a missed Camelot cast: %s', async outcome => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    const plan = { id: 'seers-market-1436', label: 'Buy Rune essence from Seers Market', objective: 'runecraft',
        script: 'SeersMarket', settings: { reserve: 200 }, needs: [], output: { item: 'Rune essence', id: 1436, count: 1000 } };
    bot['selectAndStart'] = () => bot['enactDecision']({ kind: 'activity', plan, queue: [plan] }, {
        levels: {}, stock: { coins: state.coins }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000
    });
    const held: Record<string, number> = {};
    let tile = new Tile(3185, 3440, 0);
    const previous = WalkExecutor.lastOutcome;
    const handling = RandomEvents.handling;
    const tick = BotHost.tickCount;
    const maze = outcome === 'maze' || outcome === 'pending';
    state.bankOpen = true;
    spyOn(bot['supplies'], 'deposit').mockResolvedValue();
    spyOn(Game, 'myName').mockReturnValue(null);
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(reader, 'worldTile').mockImplementation(() => tile);
    spyOn(reader, 'locs').mockReturnValue([]);
    spyOn(Skills, 'effective').mockReturnValue(45);
    spyOn(Inventory, 'count').mockImplementation(name => held[name] ?? 0);
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, count) => { held[name] = count; return true; });
    spyOn(Navigator, 'findPath').mockImplementation(async () => state.bankOpen
        ? { ok: true, cost: 10, expanded: 1, hops: [], waypoints: [{ ...tile, transport: { kind: 'teleport', teleportId: 'camelot',
            action: 'Cast', locName: '', locX: 0, locZ: 0, toTile: { x: 2757, z: 3478 }, toLevel: 0 } }] }
        : { ok: false, reason: 'unreachable', expanded: 1 });
    spyOn(Game, 'teleport').mockImplementation(async () => {
        if (maze) {
            tile = new Tile(2896, 4597, 0);
            BotHost.tickCount++;
            expect(RandomEvents.detect()?.kind).toBe('maze');
            RandomEvents.handling = outcome === 'maze';
        }
        return true;
    });
    if (maze) spyOn(EventSignal, 'pending').mockRestore();
    const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async () => {
        WalkExecutor.lastOutcome = outcome === 'interrupted' ? 'interrupted' : 'unreachable';
        return false;
    });
    try {
        await bot.loop();
        expect(held).toEqual({ 'Air rune': 5, 'Law rune': 1 });
        expect(state.messages).toBe(0);
        if (outcome === 'failed') {
            expect(bot['lastFailure']?.reason).toBe('Could not close the bank before travelling to Seers Market');
            return;
        }
        expect(bot['lastFailure']).toBeUndefined();
        expect(bot['resetCount']).toBe(0);
        expect(bot.activeTaskName).toBe('Resuming bank travel after the runtime event');
        if (maze) expect(EventSignal.pending()).toBe(outcome === 'pending');
        expect(walk).toHaveBeenCalledTimes(outcome === 'interrupted' ? 1 : 0);
    } finally {
        BotHost.tickCount = tick;
        RandomEvents.handling = handling;
        WalkExecutor.lastOutcome = previous;
    }
});

test.each(['retry', 'late', 'stalled'])('Steel bar order after a partial Camelot withdrawal and unconfirmed Air rune return: %s', async outcome => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    const here = new Tile(3252, 3420, 0);
    const steel = { id: 2353, name: 'Steel bar', cost: 100, stackable: false, members: false, equippable: false, certlink: -1, certtemplate: -1 };
    const air = { id: 556, name: 'Air rune', count: 9908, slot: 0, comId: 5382, ops: ['Withdraw-1', 'Withdraw-5'] };
    const law = { ...air, id: 563, name: 'Law rune', count: 11935, slot: 1 };
    let held = 0;
    let returns = 0;
    let reopens = 0;
    state.bankOpen = true;
    state.response = 'I have no Steel bar right now.';
    spyOn(Game, 'tile').mockImplementation(() => state.walks ? SEERS_MARKET_STAND : here);
    spyOn(reader, 'worldTile').mockReturnValue(here);
    spyOn(reader, 'objCatalog').mockReturnValue([steel, { ...steel, id: 2354, stackable: true, certlink: 2353, certtemplate: 799 }]);
    spyOn(Skills, 'effective').mockReturnValue(45);
    spyOn(Navigator, 'findPath').mockResolvedValue({ ok: true, cost: 10, expanded: 1, hops: [], waypoints: [{ ...here,
        transport: { kind: 'teleport', teleportId: 'camelot', action: 'Cast', locName: '', locX: 0, locZ: 0, toTile: { x: 2757, z: 3478 }, toLevel: 0 } }] });
    spyOn(Bank, 'count').mockRestore();
    spyOn(Bank, 'withdrawX').mockRestore();
    spyOn(Bank, 'depositXById').mockRestore();
    spyOn(Inventory, 'countById').mockRestore();
    spyOn(reader, 'bankComId').mockImplementation(() => state.bankOpen ? 5382 : -1);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: state.bankOpen ? 5292 : -1, side: state.bankOpen ? 5063 : -1, chat: -1 }));
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => state.bankOpen);
    spyOn(reader, 'bankItems').mockImplementation(() => [{ ...air, count: air.count - held }, law]);
    spyOn(reader, 'bankSideItems').mockImplementation(() => held ? [{ ...air, comId: 5064, count: held, ops: ['Deposit-1', null, null, 'Deposit-All'] }] : []);
    const click = spyOn(Input, 'invButton').mockImplementation((id, _slot, com, op) => {
        if (com === 5382 && id === 556 && op === 2) held = 5;
        if (com === 5064 && id === 556 && op === 4) {
            returns++;
            if (reopens && outcome === 'retry') held = 0;
        }
        return true;
    });
    spyOn(Banking, 'open').mockImplementation(async () => {
        expect(state.bankOpen).toBe(false);
        expect(held).toBe(5);
        reopens++;
        if (outcome === 'late') held = 0;
        return state.bankOpen = true;
    });
    spyOn(bot['supplies'], 'bank').mockResolvedValue(true);
    spyOn(bot['supplies'], 'deposit').mockResolvedValue();
    const order = bot['buyMarketSupply']({ levels: {}, stock: { coins: 1209772 }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 },
        { item: 'Steel bar', id: 2353, count: 1000 }, 0);
    if (outcome === 'stalled') {
        await expect(order).rejects.toThrow('Could not close the bank before travelling to Seers Market');
        expect(held).toBe(5);
        expect(state.walks).toBe(0);
        expect(state.messages).toBe(0);
    } else {
        expect(await order).toBe(false);
        expect(held).toBe(0);
        expect(actions.sayPublic).toHaveBeenCalledWith('buying 1000 Steel bar');
    }
    expect(click.mock.calls.slice(0, 3)).toEqual([[556, 0, 5382, 2], [563, 1, 5382, 1], [556, 0, 5064, 4]]);
    expect(reopens).toBe(1);
    expect(returns).toBe(outcome === 'late' ? 1 : 2);
});

test('a bank closure during sorting still lets the buyer deposit the mould before leaving for Hard leather', async () => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    const leather = { id: 1743, name: 'Hard leather', cost: 3, stackable: false, members: false, equippable: false, certlink: -1, certtemplate: -1 };
    const pack = [{ id: 1597, name: 'Necklace mould', count: 1, slot: 0, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] }];
    state.bankOpen = true;
    state.response = 'I have no Hard leather right now.';
    bot['shoppingChecked'] = true;
    bot['retry'] = { id: 'craft', script: 'LeatherCrafter', objective: 'crafting', label: 'Craft', settings: {}, needs: [{ item: leather.name, count: 100 }] };
    bot['snapshot'] = () => ({ levels: { crafting: 30 }, stock: { coins: state.coins }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000,
        marketItem: need => marketItemId(need, {}, 1000) });
    spyOn(reader, 'objCatalog').mockReturnValue([leather, { ...leather, id: 1744, stackable: true, certlink: 1743, certtemplate: 799 }]);
    spyOn(Game, 'tile').mockImplementation(() => state.walks ? SEERS_MARKET_STAND : new Tile(3269, 3166, 0));
    spyOn(reader, 'bankComId').mockImplementation(() => state.bankOpen ? 5382 : -1);
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => state.bankOpen);
    spyOn(reader, 'bankItems').mockReturnValue([
        { id: 385, name: 'Shark', slot: 0, count: 1, comId: 5382, ops: [] },
        { id: 995, name: 'Coins', slot: 1, count: state.coins, comId: 5382, ops: [] }
    ]);
    spyOn(reader, 'varp').mockImplementation(id => id === BANK_INSERT_VARP ? 1 : 0);
    spyOn(actions, 'ifButton').mockImplementation(id => {
        expect(id).toBe(ARRANGE_SWAP_COM);
        state.bankOpen = false;
        return true;
    });
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: state.bankOpen ? 5292 : -1, side: state.bankOpen ? 5063 : -1, chat: -1 }));
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => state.bankOpen);
    spyOn(reader, 'bankSideItems').mockImplementation(() => state.bankOpen ? pack : []);
    spyOn(Banking, 'open').mockImplementation(async () => { state.bankOpen = true; return true; });
    spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
        expect([id, slot, com, op]).toEqual([1597, 0, 5064, 4]);
        pack.pop();
        return true;
    });
    spyOn(bot['supplies'], 'closeBank').mockImplementation(async () => {
        expect(pack).toEqual([]);
        return Bank.close();
    });
    await bot['selectAndStart']();
    expect(actions.ifButton).toHaveBeenCalledTimes(1);
    expect(actions.sayPublic).toHaveBeenCalledWith('buying 1000 Hard leather');
});

test.each(['Guam leaf', 'Law rune'])('an interrupted walk for %s yields before banking or marking a market miss', async item => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    const herb = { id: 249, name: 'Guam leaf', cost: 3, stackable: false, members: true, equippable: false, certlink: -1, certtemplate: -1 };
    const plan: ActivityPlan = item === herb.name
        ? { id: 'seers-market-249', label: 'Buy Guam leaf from Seers Market', objective: 'herblore',
            script: 'SeersMarket', settings: { reserve: 200 }, needs: [], output: { item, id: herb.id, count: 1000 } }
        : { id: 'quest', label: 'Quest', objective: 'attack', script: 'AIOQuester', settings: {}, needs: [] };
    bot['selectAndStart'] = () => bot['enactDecision']({ kind: 'activity', plan, queue: [plan] }, {
        levels: {}, stock: { coins: 1_000_000 }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000,
        marketItem: need => need.item === 'Law rune' ? 563 : undefined
    });
    state.bankOpen = true;
    spyOn(reader, 'objCatalog').mockReturnValue([herb, { ...herb, id: 250, stackable: true, certlink: herb.id, certtemplate: 799 },
        { ...herb, id: 563, name: 'Law rune', stackable: true }]);
    spyOn(Game, 'myName').mockReturnValue(null);
    spyOn(Game, 'tile').mockReturnValue(new Tile(2643, 3309));
    spyOn(reader, 'worldTile').mockReturnValue(new Tile(2643, 3309));
    spyOn(bot['supplies'], 'deposit').mockResolvedValue();
    spyOn(bot['supplies'], 'closeBank').mockImplementation(() => Bank.close());
    const open = spyOn(Banking, 'open').mockResolvedValue(false);
    spyOn(Traversal, 'walkResilient').mockRestore();
    const previous = WalkExecutor.lastOutcome;
    const walk = spyOn(WalkExecutor, 'walkTo').mockImplementation(async () => {
        WalkExecutor.lastOutcome = 'interrupted';
        return false;
    });
    try {
        await bot.loop();
        expect(walk.mock.calls[0][0]).toEqual(SEERS_MARKET_STAND);
        expect(bot['lastFailure']).toBeUndefined();
        expect(open).not.toHaveBeenCalled();
        expect(state.messages).toBe(0);
        expect(bot['session'].memory.cooldowns[MARKET_PREFIX + (item === herb.name ? herb.id : 563)]).toBeUndefined();
        expect(bot.activeTaskName).toBe('Resuming bank travel after the runtime event');
    } finally {
        WalkExecutor.lastOutcome = previous;
    }
});

test('a timed-out Lobster trip banks at Ardougne East when the distant booth is replaced', async () => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    const here = new Tile(2655, 3283);
    const local = new Tile(2656, 3283);
    let booth = new Tile(2640, 3283);
    spyOn(Date, 'now').mockReturnValue(1000);
    spyOn(Game, 'myName').mockReturnValue(null);
    const lobster = { id: 379, name: 'Lobster', cost: 150, stackable: false, members: false, equippable: false, certlink: -1, certtemplate: -1 };
    spyOn(reader, 'objCatalog').mockReturnValue([lobster, { ...lobster, id: 380, stackable: true, certlink: 379, certtemplate: 799 }]);
    spyOn(Game, 'tile').mockReturnValue(here);
    spyOn(reader, 'worldTile').mockReturnValue(here);
    const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async target => here.equals(target));
    spyOn(Bank, 'openNearest').mockRestore();
    spyOn(reader, 'locs').mockImplementation(() => [{
        id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile: booth, distance: booth.distanceTo(here)
    }]);
    spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
        state.bankOpen = this.tile().equals(local);
        booth = local;
        return state.bankOpen;
    });
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => state.bankOpen);
    spyOn(Bank, 'setNoteMode').mockResolvedValue();
    state.bankOpen = true;
    spyOn(bot['supplies'], 'closeBank').mockImplementation(() => Bank.close());
    spyOn(bot['supplies'], 'deposit').mockImplementation(async () => { expect(Bank.ready()).toBe(true); });
    const snapshot: LevelerSnapshot = { levels: {}, stock: { coins: state.coins }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 };
    expect(await bot['buyMarketSupply'](snapshot, { item: 'Lobster', id: 379, count: 1000 }, 200)).toBe(false);
    expect(walk.mock.calls[0][0]).toEqual(SEERS_MARKET_STAND);
    expect(Bank.ready()).toBe(true);
    expect(state.messages).toBe(0);
    expect(bot['session'].memory.cooldowns[MARKET_PREFIX + 379]).toBe(61000);
});

const vanishedBoothTrips = [
    { name: 'Steel bar', id: 2353, start: new Tile(2755, 3481), stale: new Tile(2751, 3505) },
    { name: 'Coal', id: 453, start: new Tile(2760, 3470), stale: new Tile(2759, 3467) }
].flatMap(trip => [true, false].map(arrived => ({ ...trip, arrived })));

test.each(vanishedBoothTrips)('a failed $name trip reroutes when the booth vanishes on the first click (arrived=$arrived)', async ({ name, id, start, stale, arrived }) => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    const item = { id, name, cost: 100, stackable: false, members: true, equippable: false, certlink: -1, certtemplate: -1 };
    const seers = new Tile(2723, 3494);
    const map = new CollisionMap();
    let here = start;
    let booth = stale;
    state.bankOpen = true;
    spyOn(reader, 'objCatalog').mockReturnValue([item, { ...item, id: id + 1, stackable: true, certlink: id, certtemplate: 799 }]);
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(reader, 'worldTile').mockImplementation(() => here);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 2704, lz: z - 3432 }));
    spyOn(reader, 'collisionFlags').mockImplementation((x, z) => map.flags[CollisionMap.index(x, z)]);
    spyOn(reader, 'locs').mockImplementation(() => [{
        id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile: booth, distance: booth.distanceTo(here)
    }]);
    const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async target => {
        if (booth === stale || !arrived || !SEERS_MARKET_STAND.equals(target)) return false;
        here = SEERS_MARKET_STAND;
        return true;
    });
    spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) => SEERS_MARKET_STAND.equals(to)
        ? { ok: true, cost: 39, waypoints: [], expanded: 1, hops: [] }
        : { ok: false, reason: 'unreachable', expanded: 1 });
    spyOn(Bank, 'openNearest').mockRestore();
    const clicks: Tile[] = [];
    spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
        clicks.push(this.tile());
        state.bankOpen = this.tile().equals(seers) && this.distance() <= 4;
        booth = seers;
        return state.bankOpen;
    });
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => state.bankOpen);
    spyOn(Bank, 'setNoteMode').mockResolvedValue();
    spyOn(bot['supplies'], 'closeBank').mockImplementation(() => Bank.close());
    spyOn(bot['supplies'], 'deposit').mockImplementation(async () => { expect(Bank.ready()).toBe(true); });
    const snapshot: LevelerSnapshot = { levels: {}, stock: { coins: state.coins }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 };
    const purchase = bot['buyMarketSupply'](snapshot, { item: name, id, count: 1000 }, 200);
    if (arrived) expect(await purchase).toBe(false);
    else await expect(purchase).rejects.toThrow('Could not bank after checking Seers Market');
    expect(walk.mock.calls.map(([target]) => target)).toEqual([SEERS_MARKET_STAND, SEERS_MARKET_STAND]);
    expect(clicks).toEqual(arrived ? [stale, seers] : [stale]);
    expect(state.messages).toBe(0);
    expect(Bank.ready()).toBe(arrived);
});

test.each(['late', 'missing'])('Seers Gold ore waits for the original bank close across retries (%s acknowledgement)', async outcome => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    const ore = { id: 444, name: 'Gold ore', cost: 150, stackable: false, members: false, equippable: false, certlink: -1, certtemplate: -1 };
    bot['shoppingChecked'] = true;
    bot['retry'] = { id: 'smelt-gold', label: 'Smelt gold', script: 'SmithingBot', objective: 'crafting', settings: {}, needs: [{ item: 'Gold ore', count: 28 }] };
    bot['snapshot'] = () => ({ levels: { crafting: 40 }, stock: { coins: state.coins }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000,
        marketItem: need => marketItemId(need, {}, 1000) });
    state.response = 'I have no Gold ore right now.';
    const session = Symbol();
    let generation = 0;
    let elapsed = 0;
    spyOn(Date, 'now').mockImplementation(() => 100000 + elapsed);
    const stop = spyOn(ScriptRunner, 'fail').mockImplementation(() => {});
    spyOn(Game, 'tile').mockReturnValue(new Tile(2722, 3493, 0));
    spyOn(Game, 'myName').mockReturnValue(null);
    spyOn(reader, 'objCatalog').mockReturnValue([ore, { ...ore, id: 445, stackable: true, certlink: 444, certtemplate: 799 }]);
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => state.bankOpen);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: state.bankOpen ? 5292 : -1, side: state.bankOpen ? 5063 : -1, chat: -1 }));
    spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation }));
    spyOn(Bank, 'close').mockRestore();
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'setNoteMode').mockResolvedValue();
    const open = spyOn(Banking, 'open').mockImplementation(async () => { state.bankOpen = true; return true; });
    spyOn(actions, 'closeModal').mockImplementation(() => {
        state.bankOpen = false;
        if (generation) generation++;
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async (check, ms = 6000) => {
        if (!state.bankOpen && !check()) elapsed += ms;
        return check();
    });
    try {
        await bot.loop();
        expect(bot['detail']).toBe('Waiting for bank close acknowledgement');
        expect(elapsed).toBe(10000);
        elapsed += 6000;
        await bot.loop();
        expect(open).toHaveBeenCalledTimes(1);
        expect(actions.closeModal).toHaveBeenCalledTimes(1);
        expect(state.walks).toBe(0);
        expect(state.messages).toBe(0);
        expect(bot['lastFailure']).toBeUndefined();
        expect(stop).not.toHaveBeenCalled();
        if (outcome === 'late') generation++;
        elapsed += 6000;
        await bot.loop();
        if (outcome === 'late') {
            expect(actions.sayPublic).toHaveBeenCalledWith('buying 1000 Gold ore');
            expect(state.messages).toBe(1);
            expect(stop).not.toHaveBeenCalled();
        } else {
            expect(stop).toHaveBeenCalledTimes(1);
            expect(stop).toHaveBeenCalledWith('Bank close was not acknowledged before travelling to Seers Market');
            expect(open).toHaveBeenCalledTimes(1);
            expect(state.messages).toBe(0);
        }
    } finally {
        generation++;
        if (Bank.closePending()) await Bank.close();
    }
});

function goldBarOrder() {
    const { state } = scenario();
    const bot = new AccountLeveler();
    state.bankOpen = true;
    const here = new Tile(2722, 3493);
    const base = new Tile(2680, 3440);
    const map = new CollisionMap();
    const booths = [new Tile(2721, 3494), new Tile(2722, 3494)];
    const bar = { id: 2357, name: 'Gold bar', cost: 300, stackable: false, members: false, equippable: false, certlink: -1, certtemplate: -1 };
    spyOn(reader, 'objCatalog').mockReturnValue([bar, { ...bar, id: 2358, stackable: true, certlink: 2357, certtemplate: 799 }]);
    spyOn(Bank, 'openNearest').mockRestore();
    spyOn(Game, 'tile').mockReturnValue(here);
    spyOn(reader, 'worldTile').mockReturnValue(here);
    spyOn(reader, 'locs').mockReturnValue(booths.map(tile => ({
        id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile, distance: tile.distanceTo(here)
    })));
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - base.x, lz: z - base.z }));
    spyOn(reader, 'collisionFlags').mockImplementation((x, z) => map.flags[CollisionMap.index(x, z)]);
    const click = spyOn(Input, 'interactLoc').mockImplementation((x, z) => {
        state.bankOpen = map.testLoc(here.x - base.x, here.z - base.z, x, z, 1, 1, 0);
        return true;
    });
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => state.bankOpen);
    spyOn(Bank, 'setNoteMode').mockResolvedValue();
    spyOn(bot['supplies'], 'closeBank').mockImplementation(() => Bank.close());
    spyOn(bot['supplies'], 'deposit').mockImplementation(async () => { expect(Bank.ready()).toBe(true); });
    const snapshot: LevelerSnapshot = { levels: {}, stock: { coins: state.coins }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 };
    return { bot, state, snapshot, bar, click };
}

test('reopens Seers bank when the Gold bar order is unavailable', async () => {
    const { bot, state, snapshot, bar, click } = goldBarOrder();
    state.response = 'I have no Gold bar right now.';
    expect(await bot['buyMarketSupply'](snapshot, { item: bar.name, id: bar.id, count: 1000 }, 200)).toBe(false);
    expect(Bank.ready()).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    expect(actions.sayPublic).toHaveBeenCalledWith('buying 1000 Gold bar');
});

test('after an interrupted Gold bar order the next supply check reopens a bank that closes while loading', async () => {
    const { bot, state, snapshot, bar, click } = goldBarOrder();
    const plan: ActivityPlan = { id: 'seers-market-2357', label: 'Buy Gold bar from Seers Market', objective: 'crafting',
        script: 'SeersMarket', settings: { reserve: 200 }, needs: [], output: { item: bar.name, id: bar.id, count: 1000 } };
    state.response = '1,000 x Gold bar = 20,000gp (20ea). Give me a moment.';
    let pending = false;
    spyOn(EventSignal, 'pending').mockImplementation(() => pending);
    spyOn(Execution, 'delay').mockImplementation(async () => { pending = true; });
    await bot['enactDecision']({ kind: 'activity', plan, queue: [plan] }, snapshot);
    expect(Bank.ready()).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    const retryAt = bot['session'].memory.cooldowns[MARKET_PREFIX + bar.id];
    expect(retryAt).toBeGreaterThan(Date.now());

    pending = false;
    spyOn(reader, 'bankItems').mockReturnValue([]);
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => state.bankOpen && click.mock.calls.length > 1);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => {
        if (!check()) state.bankOpen = false;
        return check();
    });
    bot['startBankClue'] = async () => true;
    await bot.loop();
    expect(bot['lastFailure']).toBeUndefined();
    expect(Bank.ready()).toBe(true);
    expect(click).toHaveBeenCalledTimes(2);
    expect(state.messages).toBe(1);
    expect(bot['session'].memory.cooldowns[MARKET_PREFIX + bar.id]).toBe(retryAt);
});

test.each(['event', 'count prompt', 'pending close', 'still open'])('a stalled Seers bank load skips reopening during %s', async outcome => {
    const { bot, state, click } = goldBarOrder();
    spyOn(reader, 'bankItems').mockReturnValue([]);
    spyOn(reader, 'bankSnapshotReady').mockReturnValue(false);
    spyOn(EventSignal, 'pending').mockImplementation(options => outcome === 'event' && !!options?.includeHandling);
    spyOn(reader, 'countDialogOpen').mockReturnValue(outcome === 'count prompt');
    spyOn(Bank, 'closePending').mockReturnValue(outcome === 'pending close');
    spyOn(Execution, 'delayUntil').mockImplementation(async check => {
        state.bankOpen = outcome === 'still open';
        return check();
    });
    expect(await bot['supplies'].bank()).toBe(false);
    expect(click).not.toHaveBeenCalled();
    expect(Bank.setNoteMode).not.toHaveBeenCalled();
});

test.each(['recovered', 'closed again', 'event pending', 'backpack unavailable'])('Seers bank closes while depositing purchased steel notes: %s', async outcome => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    const bar = { id: 2353, name: 'Steel bar', cost: 100, stackable: false, members: true, equippable: false, certlink: -1, certtemplate: -1 };
    const notes = { id: 2354, name: bar.name, count: 1000, noted: true, slot: 0, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] };
    state.bankOpen = true;
    state.price = 20000;
    state.response = '1,000 x Steel bar = 20,000gp (20ea). Trade me.';
    state.theirs = [notes];
    const pack = () => state.axes ? [notes] : [];
    spyOn(reader, 'objCatalog').mockReturnValue([bar, { ...bar, id: notes.id, stackable: true, certlink: bar.id, certtemplate: 799 }]);
    spyOn(Inventory, 'countById').mockRestore();
    spyOn(reader, 'inventory').mockImplementation(() => state.purse ? [{ id: 995, name: 'Coins', count: state.purse, slot: 0, comId: 3214, ops: [] }] : pack());
    let attempts = 0;
    spyOn(EventSignal, 'pending').mockImplementation(() => attempts > 0 && outcome === 'event pending');
    spyOn(reader, 'bankComId').mockImplementation(() => state.bankOpen ? 5382 : -1);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: 5292, side: state.bankOpen ? 5063 : -1, chat: -1 }));
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => state.bankOpen && !(attempts && outcome === 'backpack unavailable'));
    spyOn(reader, 'bankSideItems').mockImplementation(() => reader.bankSideSnapshotReady() ? pack() : []);
    spyOn(bot['supplies'], 'closeBank').mockImplementation(() => Bank.close());
    const open = spyOn(Banking, 'open').mockImplementation(async () => { state.bankOpen = true; return true; });
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'setNoteMode').mockResolvedValue();
    spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
        expect([id, slot, com, op]).toEqual([2354, 0, 5064, 4]);
        if (++attempts === 1 || outcome === 'closed again') state.bankOpen = false;
        else state.axes = 0;
        return true;
    });
    const snapshot: LevelerSnapshot = { levels: {}, stock: { coins: state.coins }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 };
    const purchase = bot['buyMarketSupply'](snapshot, { item: bar.name, id: bar.id, count: 1000 }, 200);
    if (outcome === 'recovered') expect(await purchase).toBe(true);
    else await expect(purchase).rejects.toThrow('Inventory did not empty at the bank');
    expect(pack()).toEqual(outcome === 'recovered' ? [] : [notes]);
    expect(open).toHaveBeenCalledTimes(outcome === 'event pending' ? 1 : 2);
    expect(attempts).toBe(outcome === 'recovered' || outcome === 'closed again' ? 2 : 1);
    expect(state.offers).toEqual([20000]);
});

test('reopens Seers bank to return coins after an interrupted Rune axe order', async () => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    state.coins = 300000;
    state.bankOpen = true;
    state.open = false;
    state.response = '1 x Rune axe = 135,000gp (135,000ea). Trade me.';
    state.players.push({ name: 'First', distance: 2 });
    spyOn(Game, 'tile').mockReturnValue(new Tile(2723, 3493, 0));
    spyOn(Date, 'now').mockReturnValue(1000);
    let pending = false;
    spyOn(EventSignal, 'pending').mockImplementation(() => pending);
    spyOn(Execution, 'delay').mockImplementation(async () => {
        if (++state.delays === 1) state.chats.unshift({ type: 2, username: state.seller, text: 'Buyer, serving First first. One moment.' });
        else pending = true;
    });
    spyOn(bot['supplies'], 'closeBank').mockImplementation(() => Bank.close());
    spyOn(Banking, 'open').mockImplementation(async () => {
        pending = false;
        state.bankOpen = true;
        return true;
    });
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'setNoteMode').mockResolvedValue();
    spyOn(Inventory, 'countById').mockRestore();
    spyOn(reader, 'inventory').mockImplementation(() => state.purse ? [{ id: 995, name: 'Coins', count: state.purse, slot: 0, comId: 3214, ops: [] }] : []);
    spyOn(reader, 'bankComId').mockImplementation(() => state.bankOpen ? 5382 : -1);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: state.bankOpen ? 5292 : -1, side: state.bankOpen ? 5063 : -1, chat: -1 }));
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => state.bankOpen);
    spyOn(reader, 'bankSideItems').mockImplementation(() => state.bankOpen && state.purse
        ? [{ id: 995, name: 'Coins', count: state.purse, slot: 0, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] }] : []);
    let attempts = 0;
    spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
        expect([id, slot, com, op, state.purse]).toEqual([995, 0, 5064, 4, 135000]);
        if (++attempts === 1) state.bankOpen = false;
        else state.purse = 0;
        return true;
    });
    const snapshot: LevelerSnapshot = { levels: {}, stock: { coins: state.coins }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 };
    expect(await bot['buyMarketSupply'](snapshot, { item: 'Rune axe', id: 1359, count: 1 }, 200)).toBe(false);
    expect(attempts).toBe(2);
    expect(state.purse).toBe(0);
    expect(state.offers).toEqual([]);
    expect(bot['session'].memory.cooldowns[MARKET_PREFIX + 1359]).toBe(61000);
});

test.each(['sold out', 'busy'])('a market %s deadline survives a leveler restart', async reason => {
    const { state, snapshot } = gearMarket();
    state.response = reason === 'sold out' ? 'I have no Magic shortbow right now.' : '1 x Magic shortbow = 5,000gp (5,000ea). Give me a moment.';
    const now = spyOn(Date, 'now').mockReturnValue(snapshot.now);
    const bot = new AccountLeveler();
    bot['shoppingChecked'] = true;
    bot['retry'] = { id: 'range', script: 'AutoFighter', objective: 'ranged', label: 'Train', settings: {}, needs: [rangedBow(snapshot)] };
    bot['snapshot'] = () => snapshot;
    spyOn(bot['supplies'], 'bank').mockResolvedValue(true);
    spyOn(bot['supplies'], 'deposit').mockResolvedValue();
    spyOn(bot['supplies'], 'withdraw').mockResolvedValue(true);
    spyOn(bot['supplies'], 'closeBank').mockResolvedValue(true);
    spyOn(Game, 'myName').mockReturnValue('Shopper');
    const store = new Map<string, string>();
    bot['storage'] = () => ({ getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); } });
    snapshot.levels = { ...snapshot.levels, attack: 70, strength: 70, defence: 70, hitpoints: 70, magic: 70, prayer: 70 };
    await bot['selectAndStart']();
    const restarted = new AccountLeveler();
    restarted['storage'] = bot['storage'];
    restarted['load']();
    const until = snapshot.now + (reason === 'sold out' ? 60 : 1) * 60000;
    expect(restarted['session'].memory.cooldowns[MARKET_PREFIX + 861]).toBe(until);
    expect(marketItemId(rangedBow(snapshot), restarted['session'].memory.cooldowns, until - 1)).toBeUndefined();
    expect(marketItemId(rangedBow(snapshot), restarted['session'].memory.cooldowns, until)).toBe(861);
    now.mockReturnValue(until);
    restarted['load']();
    expect(restarted['session'].memory.cooldowns[MARKET_PREFIX + 861]).toBeUndefined();
});

test.each(['bought', 'sold out', 'legacy cap', 'legacy zero', 'other world', 'already owned'])('startup axe shopping from Lumbridge: %s', async outcome => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    let now = 1000;
    spyOn(Date, 'now').mockImplementation(() => now);
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
    const world = outcome === 'other world' ? 2 : 1;
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { host: 'localhost', search: '?world=' + world } });
    let bankedAxe = outcome === 'already owned';
    spyOn(Game, 'tile').mockImplementation(() => state.walks ? new Tile(2725, 3491, 0) : new Tile(3208, 3220, 0));
    spyOn(Game, 'myName').mockReturnValue(null);
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'woodcutting' ? 15 : 70);
    spyOn(Bank, 'ready').mockReturnValue(true);
    spyOn(Bank, 'items').mockImplementation(() => [
        { id: 995, name: 'Coins', count: 300000, slot: 0, comId: 5382, ops: [] },
        ...(bankedAxe ? [{ id: 1359, name: 'Rune axe', count: 1, slot: 1, comId: 5382, ops: [] }] : [])
    ]);
    spyOn(Inventory, 'items').mockReturnValue([]);
    spyOn(Equipment, 'items').mockReturnValue([]);
    const withdraw = spyOn(bot['supplies'], 'withdraw').mockImplementation(async (_item, count) => { state.coins = count; return true; });
    spyOn(bot['supplies'], 'closeBank').mockResolvedValue(true);
    spyOn(bot['supplies'], 'deposit').mockImplementation(async () => { if (state.axes) bankedAxe = true; });
    state.coins = 300000;
    state.price = 275000;
    state.response = '1 x Rune axe = 275,000gp (275,000ea). Trade me.';
    if (outcome === 'bought') bot.settings = new SettingsBag({ marketAxes: false, marketAxeBudget: 50000 });
    if (outcome === 'legacy cap') bot.settings = new SettingsBag({ marketBudget: 50000 });
    if (outcome === 'legacy zero') bot.settings = new SettingsBag({ marketBudget: 0 });
    const checked = ['bought', 'sold out', 'legacy cap', 'legacy zero'].includes(outcome);
    const visits = checked ? 2 : 1;
    let banks = 0;
    spyOn(bot['supplies'], 'bank').mockImplementation(async () => {
        if (++banks > visits) throw new Error('next provisioning visit');
        return true;
    });
    spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'Woodcutter', description: '', create: () => bot });
    if (outcome === 'sold out') state.response = 'I have no Rune axe right now.';
    try {
        await expect(bot['selectAndStart']()).rejects.toThrow('next provisioning visit');
        expect(state.messages).toBe(checked ? 1 : 0);
        expect(withdraw).not.toHaveBeenCalled();
        if (checked && outcome !== 'sold out') expect(spyOn(Bank, 'withdrawX').mock.calls).toEqual([['Coins', 275000]]);
        else expect(Bank.withdrawX).not.toHaveBeenCalled();
        expect(bankedAxe).toBe(['bought', 'already owned', 'legacy cap', 'legacy zero'].includes(outcome));
        const plan = bot['displayPlan']!;
        expect(plan.needs.map(need => need.item)).toContain(bankedAxe ? 'Rune axe' : 'Steel axe');
        expect(plan.id === 'stock-up').toBe(!bankedAxe);
        if (outcome === 'sold out') {
            const woodcutting = { id: 'wood', script: 'Woodcutter', label: 'Woodcutting', objective: 'woodcutting', settings: {} };
            const next = () => {
                const s = bot['snapshot']();
                return resolveActivity(s, { ...woodcutting, needs: [gatheringTool(s, 'axe')] }, bot['session'].memory, () => 0);
            };
            now += MARKET_COOLDOWN - 1;
            expect(next()).toMatchObject({ plan: { script: 'Woodcutter', needs: [{ item: 'Steel axe' }] } });
            now++;
            expect(next()).toMatchObject({ plan: { script: 'SeersMarket', output: { id: 1359, count: 1 } } });
        }
    } finally {
        if (previous) Object.defineProperty(globalThis, 'location', previous);
        else Reflect.deleteProperty(globalThis, 'location');
    }
});

test('a bank fetch waits for the invitation naming this buyer and item', async () => {
    const { state, buy } = scenario();
    state.response = state.response.replace('Trade me.', 'Give me a moment.');
    const cues = new Map([
        [3, 'Got your Rune axe. Trade me, Another Buyer.'],
        [4, 'Got your Magic shortbow. Trade me, Buyer.'],
        [55, 'Got your Rune axe. Trade me, Buyer.']
    ]);
    spyOn(Execution, 'delay').mockImplementation(async () => {
        const cue = cues.get(++state.delays);
        if (cue) state.chats.unshift({ type: 2, username: state.seller, text: cue });
        if (state.delays <= 55) expect(Trade.request).not.toHaveBeenCalled();
    });
    expect(await buyMarketItem(buy)).toBe('bought');
    expect(Trade.request).toHaveBeenCalledTimes(1);
    expect(state.messages).toBe(1);
});

test.each(['finishes', 'leaves'])('a queued buyer waits until the first customer %s', async outcome => {
    const { state, buy } = scenario();
    state.open = false;
    state.players.push({ name: 'First', distance: 8 });
    spyOn(Execution, 'delay').mockImplementation(async () => {
        state.delays++;
        if (state.delays === 3) state.chats.unshift({ type: 2, username: state.seller, text: 'Buyer, serving First first. One moment.' });
        if (state.delays > 3 && state.delays <= 70) expect(Trade.request).toHaveBeenCalledTimes(1);
        if (state.delays === 70) {
            state.open = true;
            if (outcome === 'finishes') state.chats.unshift({ type: 2, username: state.seller, text: 'Thanks First. Pleasure doing business.' });
            else state.players.pop();
        }
    });
    expect(await buyMarketItem(buy)).toBe('bought');
    expect(state.delays).toBeLessThan(80);
    expect(Trade.request).toHaveBeenCalledTimes(2);
    expect(state.messages).toBe(1);
});

test('the maker leaving before the trade opens promptly returns the withdrawn coins', async () => {
    const { state, buy } = scenario();
    state.open = false;
    spyOn(Execution, 'delay').mockImplementation(async () => {
        if (++state.delays === 4) {
            expect(state.purse).toBe(18000);
            state.players = [];
        }
    });
    expect(await buyMarketItem(buy)).toBe('retry');
    expect(state.delays).toBeLessThan(10);
    expect(state.purse).toBe(0);
    expect(state.offers).toEqual([]);
    expect(Trade.request).toHaveBeenCalledTimes(1);
});

test('a suppressed quote is asked for again after the maker repeat interval', async () => {
    const { state, buy } = scenario();
    spyOn(actions, 'sayPublic').mockImplementation(() => {
        if (++state.messages === 2) {
            expect(state.delays * 500).toBeGreaterThan(15000);
            state.chats.unshift({ type: 2, username: state.seller, text: state.response });
        }
        return true;
    });
    expect(await buyMarketItem(buy)).toBe('bought');
    expect(state.messages).toBe(2);
});

test('a named partial fetch pays only for the reduced quantity at the quoted unit price', async () => {
    const { state, buy } = scenario();
    state.response = '3 x Rune axe = 18,000gp (6,000ea). Give me a moment.';
    state.price = 6000;
    spyOn(Execution, 'delay').mockImplementation(async () => {
        if (++state.delays === 5) state.chats.unshift({ type: 2, username: state.seller, text: 'I could only get 1 x Rune axe. Trade me, Buyer.' });
    });
    expect(await buyMarketItem({ ...buy, quantity: 3 })).toBe('bought');
    expect(state.offers).toEqual([6000]);
    expect(spyOn(Bank, 'withdrawX').mock.calls).toEqual([['Coins', 6000]]);
});

test.each([
    { item: 'Lobster', id: 379, count: 1000 }, { item: 'Shark', id: 385, count: 1000 },
    { item: 'Raw shark', id: 383, count: 1000 }, { item: 'Raw lobster', id: 377, count: 1000 },
    { item: 'Raw trout', id: 335, count: 1000 }, { item: 'Raw beef', id: 2132, count: 1000 }, { item: 'Manta ray', id: 391, count: 1000 }, { item: 'Law rune', id: 563, count: 1000 },
    { item: 'Rune essence', id: 1436, count: 1000 }, { item: 'Iron ore', id: 440, count: 1000 },
    { item: 'Coal', id: 453, count: 1000 }, { item: 'Steel bar', id: 2353, count: 1000 }, { item: 'Yew logs', id: 1515, count: 1000 },
    { item: 'Green dragon leather', id: 1745, count: 1000 }, { item: 'Dragon bones', id: 536, count: 1000 },
    { item: 'Kwuarm', id: 213, count: 1000 }, { item: '#199', id: 199, count: 1000 },
    { item: 'Prayer potion(4)', id: 2434, count: 1000 }, { item: 'Ruby', id: 1603, count: 1000 }
])('Seers order size for $item leaves the activity loadout intact', ({ item, id, count }) => {
    const { snapshot } = gearMarket();
    snapshot.marketItem = () => id;
    snapshot.stock[item.toLowerCase()] = 23;
    const plan: ActivityPlan = { id: 'train', label: 'Training', objective: 'defence', script: 'AutoFighter',
        settings: {}, needs: [{ item, count: 24, carry: 12 }] };
    const result = resolveActivity(snapshot, plan, emptyMemory(), () => 0);
    expect(result).toMatchObject({ plan: { script: 'SeersMarket', output: { id, count } }, queue: [{}, { needs: [{ item, count: 24, carry: 12 }] }] });
    plan.needs[0].count = 1523;
    expect(resolveActivity(snapshot, plan, emptyMemory(), () => 0)).toMatchObject({ plan: { output: { id, count: 2000 } } });
    plan.needs[0].count = 24;
    snapshot.stock[item.toLowerCase()]++;
    expect(resolveActivity(snapshot, plan, emptyMemory(), () => 0)).toMatchObject({ plan: { script: 'AutoFighter' } });
});

test.each([{ unit: 1300, outcome: 'bought' as const }, { unit: 1301, outcome: 'unavailable' as const }])('a 1000-lobster order at $unit gp each uses the coins available after travel', async ({ unit, outcome }) => {
    const { state } = scenario();
    const lobster = { id: 379, name: 'Lobster', cost: 70, stackable: false, members: false, equippable: false, certlink: -1, certtemplate: -1 };
    spyOn(reader, 'objCatalog').mockReturnValue([lobster, { ...lobster, id: 380, stackable: true, certlink: 379, certtemplate: 799 }]);
    state.coins = 1300200;
    state.price = unit * 1000;
    state.response = `1,000 x Lobster = ${state.price.toLocaleString('en-US')}gp (${unit}ea). Trade me.`;
    state.theirs = [{ id: 380, name: 'Lobster', count: 1000 }];
    spyOn(Inventory, 'countById').mockImplementation(id => id === 995 ? state.purse : id === 380 ? state.axes * 1000 : 0);
    expect(await buyMarketItem({ id: 379, quantity: 1000, world: 1 })).toBe(outcome);
    expect(actions.sayPublic).toHaveBeenCalledWith('buying 1000 Lobster');
    expect(state.offers).toEqual(outcome === 'bought' ? [1300000] : []);
});

test.each(['initial quote', 'bank fetch'])('a food fill below 1,000 in the %s leaves the coins alone', async phase => {
    const { state } = scenario();
    const fish = { id: 377, name: 'Raw lobster', cost: 70, stackable: false, members: false, equippable: false, certlink: -1, certtemplate: -1 };
    spyOn(reader, 'objCatalog').mockReturnValue([fish, { ...fish, id: 378, stackable: true, certlink: 377, certtemplate: 799 }]);
    state.response = phase === 'initial quote' ? '600 x Raw lobster = 600gp (1ea). Trade me.' : '1,000 x Raw lobster = 1,000gp (1ea). Give me a moment.';
    state.theirs = [{ id: 378, name: 'Raw lobster', count: 600 }];
    spyOn(Execution, 'delay').mockImplementation(async () => {
        if (++state.delays === 3 && phase === 'bank fetch') state.chats.unshift({ type: 2, username: state.seller, text: 'I could only get 600 x Raw lobster. Trade me, Buyer.' });
    });
    expect(await buyMarketItem({ id: 377, quantity: 1000, world: 1 })).toBe('unavailable');
    expect(state.offers).toEqual([]);
});

test.each(['initial quote', 'bank fetch', 'limited GP'])('an uneven Rune essence fill or budget (%s) gets a new quote for one complete lot', async phase => {
    const { state } = scenario();
    const essence = { id: 1436, name: 'Rune essence', cost: 1, stackable: false, members: false, equippable: false, certlink: -1, certtemplate: -1 };
    spyOn(reader, 'objCatalog').mockReturnValue([essence, { ...essence, id: 1437, stackable: true, certlink: 1436, certtemplate: 799 }]);
    spyOn(actions, 'sayPublic').mockImplementation(message => {
        const reply = message === 'buying 1000 Rune essence' ? '1,000 x Rune essence = 5,000gp (5ea). Trade me.'
            : phase === 'limited GP' ? '2,000 x Rune essence = 10,000gp (5ea). Trade me.'
                : phase === 'initial quote' ? '1,500 x Rune essence = 7,500gp (5ea). Trade me.' : '2,000 x Rune essence = 10,000gp (5ea). Give me a moment.';
        state.chats.unshift({ type: 2, username: state.seller, text: reply });
        return true;
    });
    spyOn(Execution, 'delay').mockImplementation(async () => {
        if (++state.delays === 3 && phase === 'bank fetch') state.chats.unshift({ type: 2, username: state.seller, text: 'I could only get 1,500 x Rune essence. Trade me, Buyer.' });
    });
    if (phase === 'limited GP') state.coins = 7700;
    state.price = 5000;
    state.theirs = [{ id: 1437, name: 'Rune essence', count: 1000 }];
    spyOn(Inventory, 'countById').mockImplementation(id => id === 995 ? state.purse : id === 1437 ? state.axes * 1000 : 0);
    expect(await buyMarketItem({ id: 1436, quantity: 1001, world: 1 })).toBe('bought');
    expect(spyOn(actions, 'sayPublic').mock.calls.map(([message]) => message)).toEqual(['buying 2000 Rune essence', 'buying 1000 Rune essence']);
    expect(state.offers).toEqual([5000]);
});

test('Seers keeps exact resource lots and buys individual access items and equipment', () => {
    expect(marketOrderQuantity('Cowhide', 26)).toBe(1000);
    for (const count of [1000, 2000]) expect(marketOrderQuantity('Rune essence', count)).toBe(count);
    for (const item of ['Nature talisman', 'Rune pickaxe', 'Amulet of glory(4)', 'Dragonhide body', 'Diamond', 'Uncut diamond']) {
        expect(marketOrderQuantity(item, 1)).toBe(1);
    }
});

test.each([17999, 18000])('a no-reserve Rune axe order checks the actual quote against %i coins', async coins => {
    const { buy, state } = scenario();
    state.coins = coins;
    const log = mock(() => {});
    const result = await buyMarketItem({ ...buy, reserve: 0, exactQuantity: true, log });
    if (coins === 18000) {
        expect(result).toBe('bought');
        expect(state.offers).toEqual([18000]);
    } else {
        expect(result).toBe('unavailable');
        expect(log).toHaveBeenCalledWith('Seers Market quoted 18000 GP, only 17999 GP available');
        expect(Bank.withdrawX).not.toHaveBeenCalled();
        expect(state.offers).toEqual([]);
    }
});

test.each(['single', 'quote', 'fetch', 'budget', 'complete'])('an old bow plan only trades full lots after a %s check', async phase => {
    const { state } = scenario();
    const bot = new AccountLeveler();
    const bow = { id: 855, name: 'Yew longbow', cost: 1280, stackable: false, members: true, equippable: true, certlink: -1, certtemplate: -1 };
    spyOn(reader, 'objCatalog').mockReturnValue([bow, { ...bow, id: 856, stackable: true, certlink: 855, certtemplate: 799 }]);
    spyOn(bot['supplies'], 'bank').mockResolvedValue(true);
    spyOn(bot['supplies'], 'closeBank').mockResolvedValue(true);
    spyOn(bot['supplies'], 'deposit').mockResolvedValue();
    state.response = phase === 'quote' || phase === 'single' ? '3 x Yew longbow = 3,000gp (1,000ea). Trade me.'
        : `1,000 x Yew longbow = 1,000,000gp (1,000ea). ${phase === 'fetch' ? 'Give me a moment.' : 'Trade me.'}`;
    spyOn(Execution, 'delay').mockImplementation(async () => {
        if (++state.delays === 3 && phase === 'fetch') state.chats.unshift({ type: 2, username: state.seller, text: 'I could only get 999 x Yew longbow. Trade me, Buyer.' });
    });
    state.coins = phase === 'budget' ? 1_000_299 : 1_000_300;
    state.price = 1_000_000;
    state.theirs = [{ id: 856, name: bow.name, count: 1000 }];
    spyOn(Inventory, 'countById').mockImplementation(id => id === 995 ? state.purse : id === 856 ? state.axes * 1000 : 0);
    const plan = { id: 'seers-market-855', label: 'Buy Yew longbow', objective: 'magic', script: 'SeersMarket',
        settings: { reserve: 300, maxUnitPrice: 413 }, needs: [], output: { item: bow.name, id: bow.id, count: phase === 'single' ? 1 : 3 } };
    await bot['enactDecision']({ kind: 'activity', plan, queue: [plan] }, {
        levels: { magic: 55 }, stock: { coins: state.coins }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000
    });
    expect(spyOn(actions, 'sayPublic').mock.calls.map(([message]) => message)).toEqual(['buying 1000 Yew longbow']);
    expect(state.offers).toEqual(phase === 'complete' ? [1_000_000] : []);
    if (phase === 'complete') expect(state.coins).toBe(300);
    else expect(Bank.withdrawX).not.toHaveBeenCalled();
});

test('exact orders cannot shrink to fit the available GP', async () => {
    const { buy, state } = scenario();
    state.response = '2 x Rune axe = 36,000gp (18,000ea). Trade me.';
    expect(await buyMarketItem({ ...buy, quantity: 2, exactQuantity: true })).toBe('unavailable');
    expect(state.messages).toBe(1);
    expect(Bank.withdrawX).not.toHaveBeenCalled();
});

test('a caller outside AccountLeveler can still limit an exact order', async () => {
    const { buy, state } = scenario();
    expect(await buyMarketItem({ ...buy, exactQuantity: true, maxUnitPrice: 17999 })).toBe('unavailable');
    expect(Bank.withdrawX).not.toHaveBeenCalled();
    expect(state.offers).toEqual([]);
    expect(await buyMarketItem({ ...buy, exactQuantity: true, maxUnitPrice: 18000 })).toBe('bought');
});

test.each([
    { quantity: 100, exactQuantity: true, asked: 100, result: 'bought' },
    { quantity: 99, exactQuantity: true, asked: 100, result: 'unavailable' },
    { quantity: 99, exactQuantity: false, asked: 1000, result: 'unavailable' }
] as const)('Superantipoison order asks for $asked and handles a $quantity fill', async ({ quantity, exactQuantity, asked, result }) => {
    const { state } = scenario();
    const potion = { id: 2448, name: 'Superantipoison(4)', cost: 360, stackable: false, members: true, equippable: false, certlink: -1, certtemplate: -1 };
    spyOn(reader, 'objCatalog').mockReturnValue([potion, { ...potion, id: 2449, stackable: true, certlink: 2448, certtemplate: 799 }]);
    state.price = quantity * 100;
    state.response = `${quantity} x Superantipoison(4) = ${state.price}gp (100ea). Trade me.`;
    state.theirs = [{ id: 2449, name: potion.name, count: quantity }];
    spyOn(Inventory, 'countById').mockImplementation(id => id === 995 ? state.purse : id === 2449 ? state.axes * quantity : 0);
    expect(await buyMarketItem({ id: 2448, quantity: 100, exactQuantity, world: 1 })).toBe(result);
    expect(actions.sayPublic).toHaveBeenCalledWith(`buying ${asked} Superantipoison(4)`);
    expect(state.offers).toEqual(result === 'bought' ? [10000] : []);
});

test('a short magic log order requests a full lot and refuses a partial fill', async () => {
    const { state } = scenario();
    spyOn(reader, 'objCatalog').mockReturnValue([
        { id: 1513, name: 'Magic logs', cost: 1000, stackable: false, members: true, equippable: false, certlink: -1, certtemplate: -1 },
        { id: 1514, name: 'Magic logs', cost: 1000, stackable: true, members: true, equippable: false, certlink: 1513, certtemplate: 799 }
    ]);
    state.response = '7 x Magic logs = 21,000gp (3,000ea). Trade me.';
    state.price = 21000;
    state.theirs = [{ id: 1514, name: 'Magic logs', count: 7 }];
    spyOn(Inventory, 'countById').mockImplementation(id => id === 995 ? state.purse : id === 1514 ? state.axes * 7 : 0);
    expect(await buyMarketItem({ id: 1513, world: 1, quantity: 40 })).toBe('unavailable');
    expect(actions.sayPublic).toHaveBeenCalledWith('buying 1000 Magic logs');
    expect(state.offers).toEqual([]);
});

test.each([1, 50, 100])('child scripts cannot submit exact %i-dose supplies under AccountLeveler', async quantity => {
    const { state } = scenario();
    const previous = ScriptRunner.meta;
    const previousContext = ScriptRunner.ctx;
    ScriptRunner.ctx = new ScriptContext();
    ScriptRunner.meta = { name: 'AccountLeveler', description: '', create: () => new AccountLeveler() };
    try {
        const potion = { id: 2448, name: 'Superantipoison(4)', cost: 360, stackable: false, members: true, equippable: false, certlink: -1, certtemplate: -1 };
        spyOn(reader, 'objCatalog').mockReturnValue([potion, { ...potion, id: 2449, stackable: true, certlink: 2448, certtemplate: 799 }]);
        state.response = `${quantity} x Superantipoison(4) = ${quantity * 100}gp (100ea). Trade me.`;
        expect(await buyMarketItem({ id: 2448, quantity, exactQuantity: true, world: 1 })).toBe('unavailable');
        expect(actions.sayPublic).toHaveBeenCalledWith('buying 1000 Superantipoison(4)');
        expect(state.offers).toEqual([]);
        ScriptRunner.ctx.state = 'stopped';
        await buyMarketItem({ id: 2448, quantity, exactQuantity: true, world: 1 });
        expect(actions.sayPublic).toHaveBeenLastCalledWith(`buying ${quantity} Superantipoison(4)`);
    } finally {
        ScriptRunner.ctx = previousContext;
        ScriptRunner.meta = previous;
    }
});
