import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { plannedPotions } from '#/bot/api/combat/boostPotions.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { resetLiveCatalog } from '#/bot/api/market/catalog.js';
import { dragonArmourTrip } from '#/bot/runtime/WorldSwitch.js';
import * as market from '#/bot/scripts/AccountLeveler/market.js';
import { hasBankedSuperantipoison, redHuntSupplies, pickOwnedArmour, shopKbdAntipoison, shopRedArmour, shopHuntSupply } from '#/bot/scripts/JiveDragons/redArmourShop.js';

afterEach(() => { mock.restore(); resetLiveCatalog(); });

const helm = [{ id: 1163, name: 'Rune full helm' }, { id: 1161, name: 'Adamant full helm' }];
const legs = [{ id: 1079, name: 'Rune platelegs' }, { id: 1073, name: 'Adamant platelegs' }];
const body = [{ id: 1127, name: 'Rune platebody' }, { id: 1123, name: 'Adamant platebody' }];
const potions = [{ id: 2448, name: 'Superantipoison(4)' }, { id: 181, name: 'Superantipoison(3)' },
    { id: 183, name: 'Superantipoison(2)' }, { id: 185, name: 'Superantipoison(1)' }];
const boosts = [{ id: 145, name: 'Super attack(3)' }, { id: 2436, name: 'Super attack(4)' }, { id: 147, name: 'Super attack(2)' },
    { id: 157, name: 'Super strength(3)' }, { id: 2440, name: 'Super strength(4)' }, { id: 161, name: 'Super strength(1)' }];
const pieces = [...helm, ...legs, ...body, ...potions, ...boosts, { id: 385, name: 'Shark' }, { id: 1231, name: 'Dragon dagger(p)' }];
const names = new Map(pieces.flatMap(({ id, name }) => [[id, name], [id + 1, name]] as const));
names.set(995, 'Coins');
const rows = (items: Map<number, number>): InvItemSnapshot[] => [...items].filter(([, count]) => count > 0)
    .map(([id, count], slot) => ({ id, name: names.get(id)!, count, slot, comId: 1, ops: [] }));

function bank() {
    const state = { open: false, ready: true, world: 1 as 1 | 2, bank: new Map([[995, 90000]]), pack: new Map([[995, 10000]]), worn: new Map<number, number>() };
    spyOn(dragonArmourTrip, 'world').mockImplementation(() => state.world);
    spyOn(reader, 'objCatalog').mockReturnValue(pieces.flatMap(({ id, name }) => [
        { id, name, cost: 40000, stackable: false, members: false, equippable: true, certlink: -1, certtemplate: -1 },
        { id: id + 1, name, cost: 40000, stackable: true, members: false, equippable: false, certlink: id, certtemplate: 799 }
    ]));
    spyOn(reader, 'equipment').mockImplementation(() => rows(state.worn));
    spyOn(reader, 'inventory').mockImplementation(() => rows(state.pack));
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'bankComId').mockImplementation(() => state.open ? 1 : -1);
    spyOn(reader, 'bankItems').mockImplementation(() => state.open ? rows(state.bank) : []);
    spyOn(reader, 'bankSideItems').mockImplementation(() => state.open ? rows(state.pack) : []);
    spyOn(Bank, 'openNearest').mockImplementation(async () => { state.open = true; return true; });
    spyOn(Bank, 'waitReady').mockImplementation(async () => state.open && state.ready);
    spyOn(Bank, 'backpackReady').mockImplementation(async () => state.open && state.ready);
    spyOn(Bank, 'close').mockImplementation(async () => { state.open = false; return true; });
    spyOn(Bank, 'depositXById').mockImplementation(async (id, count) => {
        if (!state.open || (state.pack.get(id) ?? 0) < count) return false;
        state.pack.set(id, state.pack.get(id)! - count);
        const base = pieces.find(piece => id === piece.id + 1)?.id ?? id;
        state.bank.set(base, (state.bank.get(base) ?? 0) + count);
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    return state;
}

test('worn addy, a packed note and banked addy cover three slots without a purchase', async () => {
    const state = bank();
    state.worn.set(1161, 1);
    state.pack.set(1074, 1);
    state.bank.set(1123, 1);
    const buy = spyOn(market, 'buyMarketItem').mockResolvedValue('unavailable');
    expect(await shopRedArmour([helm, legs, body])).toEqual({ status: 'ready' });
    expect(state.bank.get(1073)).toBe(1);
    expect(buy).not.toHaveBeenCalled();
    expect(state.open).toBe(false);
});

test('sold out rune falls back to one addy, banks the notes and keeps the starting reserve across both purchases', async () => {
    const state = bank();
    const buy = spyOn(market, 'buyMarketItem').mockImplementation(async order => {
        expect(state.open).toBe(false);
        expect(state.pack.get(995) ?? 0).toBe(0);
        expect(order.world).toBe(1);
        expect(order.reserve).toBe(10000);
        expect(order.maxUnitPrice).toBeLessThanOrEqual(state.bank.get(995)! - 10000);
        if (order.id === 1163) return 'unavailable';
        state.pack.set(order.id + 1, order.quantity);
        state.bank.set(995, state.bank.get(995)! - 20000);
        return 'bought';
    });
    expect(await shopRedArmour([helm, legs])).toEqual({ status: 'ready' });
    expect(buy.mock.calls.map(([o]) => [o.id, o.quantity])).toEqual([[1163, 1], [1161, 1], [1079, 1]]);
    expect(state.bank.get(1161)).toBe(1);
    expect(state.bank.get(1079)).toBe(1);
    expect(state.bank.get(995)).toBe(60000);
    expect(state.open).toBe(false);
});

test.each(['wrong world', 'unloaded bank', 'below reserve'])('aborts before trading on %s', async why => {
    const state = bank();
    if (why === 'wrong world') state.world = 2;
    if (why === 'unloaded bank') state.ready = false;
    if (why === 'below reserve') { state.bank.set(995, 150); state.pack.clear(); }
    const buy = spyOn(market, 'buyMarketItem').mockResolvedValue('bought');
    expect((await shopRedArmour([helm])).status).toBe('failed');
    expect(buy).not.toHaveBeenCalled();
});

test.each(['retry', 'bought'] as const)('requires the receipt and stops ambiguous trades (%s) before another purchase', async reply => {
    const state = bank();
    const buy = spyOn(market, 'buyMarketItem').mockResolvedValue(reply);
    expect((await shopRedArmour([helm])).status).toBe('failed');
    expect(buy).toHaveBeenCalledTimes(1);
    expect(state.open).toBe(false);
});

test('uses decorated armour already owned and skips decorated and bulk-lot orders when shopping', async () => {
    const state = bank();
    const decorated = { id: 2619, name: 'Rune full helm (g)', plain: false };
    const group = [decorated, ...helm];
    state.bank.set(decorated.id, 1);
    const buy = spyOn(market, 'buyMarketItem').mockResolvedValue('unavailable');
    expect(await shopRedArmour([group])).toEqual({ status: 'ready' });
    expect(buy).not.toHaveBeenCalled();
    state.bank.delete(decorated.id);
    const records = reader.objCatalog();
    spyOn(reader, 'objCatalog').mockReturnValue([...records, ...[decorated, { id: 2, name: 'Cannonball' }].map(piece => ({
        ...piece, cost: 1, stackable: false, members: false, equippable: true, certlink: -1, certtemplate: -1
    }))]);
    resetLiveCatalog();
    expect((await shopRedArmour([[decorated, { id: 2, name: 'Cannonball' }, ...helm]])).status).toBe('failed');
    expect(buy.mock.calls.map(([o]) => o.id)).toEqual([1163, 1161]);
});

test('redeems an owned rune note ahead of worn addy on the original world', async () => {
    const state = bank();
    state.world = 2;
    state.open = true;
    state.worn.set(1161, 1);
    state.pack.set(1164, 1);
    expect(await pickOwnedArmour(helm)).toBe(helm[0]);
    expect(state.pack.get(1164)).toBe(0);
    expect(state.bank.get(1163)).toBe(1);
    expect(state.open).toBe(true);
});

test('makes room to redeem a banked note when every pack slot is occupied', async () => {
    const state = bank();
    state.open = true;
    state.bank.set(1164, 1);
    for (let i = 0; i < 27; i++) state.pack.set(8000 + i, 1);
    spyOn(Bank, 'withdrawXById').mockImplementation(async (id, count) => {
        if (rows(state.pack).length >= 28 || id !== 1164 || count !== 1) return false;
        state.bank.set(id, 0);
        state.pack.set(id, count);
        return true;
    });
    expect(await pickOwnedArmour(helm)).toBe(helm[0]);
    expect(state.bank.get(1163)).toBe(1);
    expect(state.open).toBe(true);
});

test('a failed redemption of an owned note never becomes a market shortage', async () => {
    const state = bank();
    state.pack.set(1164, 1);
    state.worn.set(1161, 1);
    const buy = spyOn(market, 'buyMarketItem').mockResolvedValue('unavailable');
    spyOn(Bank, 'depositXById').mockResolvedValue(false);
    expect((await shopRedArmour([helm])).status).toBe('failed');
    expect(buy).not.toHaveBeenCalled();
});

test('banks a whole stack of packed notes to leave room for the wearable piece', async () => {
    const state = bank();
    state.open = true;
    state.pack.set(1164, 5);
    for (let i = 0; i < 26; i++) state.pack.set(8000 + i, 1);
    expect(await pickOwnedArmour(helm)).toBe(helm[0]);
    expect(state.bank.get(1163)).toBe(5);
    expect(rows(state.pack)).toHaveLength(27);
});

test.each([2448, 181, 183, 185])('an owned Superantipoison flask of dose id %s skips shopping', async id => {
    const state = bank();
    state.open = true;
    state.pack.set(id, 1);
    expect(await hasBankedSuperantipoison()).toBe(true);
    state.pack.delete(id);
    state.bank.set(id, 1);
    const buy = spyOn(market, 'buyMarketItem').mockResolvedValue('unavailable');
    expect(await shopKbdAntipoison()).toEqual({ status: 'ready' });
    expect(buy).not.toHaveBeenCalled();
});

test.each(['bank', 'pack'] as const)('redeems %s notes on the original world', async where => {
    const state = bank();
    state.open = true;
    state.world = 2;
    state[where].set(184, 30);
    spyOn(Bank, 'withdrawXById').mockImplementation(async (id, count) => {
        if (id !== 184 || count > state.bank.get(id)!) return false;
        state.bank.set(id, state.bank.get(id)! - count);
        state.pack.set(id, count);
        return true;
    });
    expect(await hasBankedSuperantipoison()).toBe(true);
    expect(state.bank.get(183)).toBe(30);
    expect(state.pack.get(184)).toBe(0);
});

test.each(['preferred', 'fallback'] as const)('KBD buys 100 flasks once (%s), redeems the trade notes and closes the bank', async path => {
    const state = bank();
    const buy = spyOn(market, 'buyMarketItem').mockImplementation(async order => {
        expect(state.open).toBe(false);
        expect(state.pack.get(995)).toBe(0);
        expect(order).toMatchObject({ world: 1, quantity: 100, exactQuantity: true, reserve: 10000, maxUnitPrice: 900 });
        if (path === 'fallback' && order.id === 2448) return 'unavailable';
        state.pack.set(order.id + 1, order.quantity);
        return 'bought';
    });
    expect(await shopKbdAntipoison()).toEqual({ status: 'ready' });
    expect(buy.mock.calls.map(([order]) => order.id)).toEqual(path === 'fallback' ? [2448, 181] : [2448]);
    expect(state.bank.get(path === 'fallback' ? 181 : 2448)).toBe(100);
    expect(state.open).toBe(false);
});

test.each(['retry', 'bought', 'unavailable'] as const)('KBD stops without a receipt after %s', async reply => {
    const state = bank();
    const buy = spyOn(market, 'buyMarketItem').mockResolvedValue(reply);
    expect((await shopKbdAntipoison()).status).toBe('failed');
    expect(buy.mock.calls.map(([order]) => order.id)).toEqual(reply === 'unavailable' ? [2448, 181] : [2448]);
    expect(state.open).toBe(false);
});

test('an unredeemable owned Superantipoison note prevents a purchase', async () => {
    const state = bank();
    state.pack.set(186, 1);
    spyOn(Bank, 'depositXById').mockResolvedValue(false);
    const buy = spyOn(market, 'buyMarketItem').mockResolvedValue('unavailable');
    expect((await shopKbdAntipoison()).status).toBe('failed');
    expect(buy).not.toHaveBeenCalled();
});

test('red melee uses partial doses and buys only the missing boost, trying another dose when sold out', async () => {
    const state = bank();
    state.open = true;
    state.bank.set(147, 1);
    const [attack, strength] = redHuntSupplies(plannedPotions([]), 0, '');
    expect(await attack.stocked()).toBe(true);
    expect(await strength.stocked()).toBe(false);
    const buy = spyOn(market, 'buyMarketItem').mockImplementation(async order => {
        expect(order).toMatchObject({ world: 1, quantity: 50, exactQuantity: true, reserve: 10000 });
        if (order.id === 157) return 'unavailable';
        state.pack.set(order.id + 1, order.quantity);
        return 'bought';
    });
    expect(await shopHuntSupply(strength)).toEqual({ status: 'ready' });
    expect(buy.mock.calls.map(([order]) => order.id)).toEqual([157, 2440]);
    expect(state.bank.get(2440)).toBe(50);
    state.open = true;
    expect(await strength.stocked()).toBe(true);
});

test('buys 1,000 cooked sharks below one trip of food and one missing poisoned dagger', async () => {
    const state = bank();
    state.bank.set(385, 19);
    const buy = spyOn(market, 'buyMarketItem').mockImplementation(async order => {
        expect(order).toMatchObject({ world: 1, exactQuantity: true, reserve: 10000 });
        state.pack.set(order.id + 1, order.quantity);
        return 'bought';
    });
    const supplies = redHuntSupplies([], 20, 'Dragon dagger(p)');
    for (const item of supplies) expect(await shopHuntSupply(item)).toEqual({ status: 'ready' });
    for (const item of supplies) expect(await shopHuntSupply(item)).toEqual({ status: 'ready' });
    expect(buy.mock.calls.map(([order]) => [order.id, order.quantity])).toEqual([[1231, 1], [385, 1000]]);
    expect(state.bank.get(385)).toBe(1019);
    expect(state.bank.get(1231)).toBe(1);
});

test.each(['bank', 'pack', 'worn'] as const)('skips an owned dagger in %s and counts carried and banked sharks together', async where => {
    const state = bank();
    state[where].set(1231, 1);
    state.bank.set(385, 19);
    state.pack.set(385, 1);
    const buy = spyOn(market, 'buyMarketItem');
    for (const item of redHuntSupplies([], 20, 'Dragon dagger(p)')) {
        expect(await shopHuntSupply(item)).toEqual({ status: 'ready' });
    }
    expect(buy).not.toHaveBeenCalled();
});

test('redeems shark notes from both containers before placing a bulk order', async () => {
    const state = bank();
    state.pack.set(385, 3);
    state.pack.set(386, 4);
    state.bank.set(386, 13);
    spyOn(Bank, 'withdrawXById').mockImplementation(async (id, count) => {
        expect([id, count]).toEqual([386, 13]);
        state.bank.delete(id);
        state.pack.set(id, count);
        return true;
    });
    const buy = spyOn(market, 'buyMarketItem');
    const [sharks] = redHuntSupplies([], 20, '');
    expect(await shopHuntSupply(sharks)).toEqual({ status: 'ready' });
    expect(state.bank.get(385)).toBe(17);
    expect(buy).not.toHaveBeenCalled();
});
