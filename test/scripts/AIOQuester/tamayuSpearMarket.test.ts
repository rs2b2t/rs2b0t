import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { dragonArmourTrip as trip } from '#/bot/runtime/WorldSwitch.js';
import { TamayuSpearMarket } from '#/bot/scripts/AIOQuester/TamayuSpearMarket.js';
import * as shop from '#/bot/scripts/JiveDragons/redArmourShop.js';
import { TB_SPEARS } from '#/bot/api/ai/quests/defs/tbwt/areas.js';

afterEach(() => mock.restore());

test('buys one accepted spear starting with iron, and withdraws it unnoted', async () => {
    spyOn(trip, 'world').mockReturnValue(1);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Bank, 'close').mockResolvedValue(true);
    const mode = spyOn(Bank, 'setNoteMode').mockResolvedValue();
    const withdraw = spyOn(Bank, 'withdrawXById').mockResolvedValue(true);
    spyOn(shop, 'pickOwnedArmour').mockResolvedValue(TB_SPEARS[0]);
    const order = spyOn(shop, 'shopHuntSupply').mockImplementation(async supply => {
        expect(supply.quantity).toBe(1);
        expect(supply.choices.map(s => s.id)).toEqual(TB_SPEARS.map(s => s.id));
        expect(await supply.stocked()).toBe(true);
        return { status: 'ready' };
    });
    const market = new TamayuSpearMarket(() => {});
    expect(await market.offer()!.run(() => {})).toBe(true);
    expect(mode).toHaveBeenCalledWith(false);
    expect(withdraw).toHaveBeenCalledWith(1239, 1);
    expect(order).toHaveBeenCalledTimes(1);
});

test('a sold-out trip returns to the original world and releases the Jogre fallback', async () => {
    spyOn(trip, 'world').mockReturnValue(3);
    const visit = spyOn(trip, 'visit').mockReturnValue(true);
    const market = new TamayuSpearMarket(() => {});
    await market.offer()!.run(() => {});
    expect(visit).toHaveBeenCalledTimes(1);
    const phase = spyOn(trip, 'status').mockReturnValue('shopping');
    spyOn(Bank, 'close').mockResolvedValue(true);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(shop, 'shopHuntSupply').mockResolvedValue({ status: 'failed', reason: 'Sold out' });
    const home = spyOn(trip, 'returnHome').mockReturnValue(true);
    await new TamayuSpearMarket(() => {}).execute();
    expect(home.mock.calls[0][0]).toBe(false);
    phase.mockReturnValue('failed');
    const returned = new TamayuSpearMarket(() => {});
    await returned.execute();
    expect(returned.offer()).toBeNull();
});
