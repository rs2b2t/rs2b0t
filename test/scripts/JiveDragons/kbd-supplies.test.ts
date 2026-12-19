import { afterEach, expect, spyOn, test } from 'bun:test';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { dragonArmourTrip } from '#/bot/runtime/WorldSwitch.js';
import * as shop from '#/bot/scripts/JiveDragons/redArmourShop.js';
import { resumeKbdShopping } from '#/bot/scripts/JiveDragons/kbdSupplies.js';
import { food, restoreSafety, safetyScenario, shield } from './safety.fixture.js';

afterEach(restoreSafety);

test('the KBD bank run packs partial antidote and antifire flasks before food without shopping', async () => {
    const { state, bot, task } = await safetyScenario('kbd', { kbd_combatStyle: 'mage' });
    state.bank.push(food('Superantipoison(2)', 183), food('Antifire potion(1)', 2458));
    state.worn.push(shield());
    const visit = spyOn(dragonArmourTrip, 'visit');
    await task('BankRun').execute();
    expect(bot.bankTrips).toBe(1);
    expect(bot.parked).toBe(false);
    expect(Inventory.count('Superantipoison(2)')).toBe(1);
    expect(Inventory.count('Antifire potion(1)')).toBe(1);
    expect(await task('EnterLair').validate()).toBe(true);
    expect(visit).not.toHaveBeenCalled();
});

test('an empty antidote bank on W3 requests a trip before entering and buys on W1', async () => {
    const { state, task, bot } = await safetyScenario('kbd', { kbd_combatStyle: 'mage' });
    state.worn.push(shield());
    const world = spyOn(dragonArmourTrip, 'world').mockReturnValue(3);
    const visit = spyOn(dragonArmourTrip, 'visit').mockReturnValue(true);
    const order = spyOn(shop, 'shopKbdAntipoison').mockResolvedValue({ status: 'failed', reason: 'No stock' });
    const back = spyOn(dragonArmourTrip, 'returnHome').mockReturnValue(true);
    await task('BankRun').execute();
    expect(visit).toHaveBeenCalledTimes(1);
    expect(order).not.toHaveBeenCalled();
    expect(await task('EnterLair').validate()).toBe(false);
    world.mockReturnValue(1);
    spyOn(dragonArmourTrip, 'status').mockReturnValue('shopping');
    await resumeKbdShopping(bot);
    expect(order).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledWith(false, 'No stock');
});

test('an unreadable KBD bank does not start an order', async () => {
    const { task } = await safetyScenario('kbd');
    spyOn(Bank, 'backpackReady').mockResolvedValue(false);
    const visit = spyOn(dragonArmourTrip, 'visit');
    await task('BankRun').execute();
    expect(visit).not.toHaveBeenCalled();
});

test('melee joins an armour and potion restock into one W1 round trip', async () => {
    const { state, task, bot } = await safetyScenario('kbd', { kbd_combatStyle: 'melee', weapon: 'Rune scimitar' });
    state.worn.push(shield(), { ...food('Rune scimitar', 1333), slot: 3 });
    const world = spyOn(dragonArmourTrip, 'world').mockReturnValue(2);
    const visit = spyOn(dragonArmourTrip, 'visit').mockReturnValue(true);
    const armour = spyOn(shop, 'shopRedArmour').mockResolvedValue({ status: 'ready' });
    const potions = spyOn(shop, 'shopKbdAntipoison').mockResolvedValue({ status: 'ready' });
    const back = spyOn(dragonArmourTrip, 'returnHome').mockReturnValue(true);
    await task('BankRun').execute();
    expect(visit).toHaveBeenCalledTimes(1);
    expect(await task('EnterLair').validate()).toBe(false);
    expect(armour).not.toHaveBeenCalled();
    world.mockReturnValue(1);
    spyOn(dragonArmourTrip, 'status').mockReturnValue('shopping');
    await resumeKbdShopping(bot);
    expect(armour.mock.calls[0]?.[0]).toHaveLength(3);
    expect(potions).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledWith(true, undefined);
});
