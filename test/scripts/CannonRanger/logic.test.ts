import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { STALE_CANNON_CHAT } from '#/bot/scripts/CannonRanger/data.js';
import { FIRE_RECHECK_MS, STALL_RESCUE_MS, ammoCount, bestAvailable, cannonOrigin, lostCannonOption, shouldPressFire, shouldRebuildStalledCannon, wieldAmmo } from '#/bot/scripts/CannonRanger/logic.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

test('the cannon origin is one tile south-west of its centre', () => {
    expect(cannonOrigin(new Tile(2518, 3374, 0))).toEqual(new Tile(2517, 3373, 0));
});

test('bestAvailable picks the highest-ranked item present anywhere', () => {
    spyOn(Equipment, 'contains').mockReturnValue(false);
    spyOn(Inventory, 'count').mockImplementation((name: string) => name === 'Yew shortbow' ? 1 : 0);
    spyOn(Bank, 'count').mockImplementation((name: string) => name === 'Magic shortbow' ? 1 : 0);
    expect(bestAvailable(['Magic shortbow', 'Yew shortbow'])).toBe('Magic shortbow');
    spyOn(Bank, 'count').mockReturnValue(0);
    expect(bestAvailable(['Magic shortbow', 'Yew shortbow'])).toBe('Yew shortbow');
});

test('ammoCount includes the equipped stack, so an over-target quiver still asks for a bank trip', () => {
    spyOn(Equipment, 'items').mockReturnValue([
        new InvItem({ id: 892, name: 'Rune arrow', count: 12_000, slot: 0, comId: 1, ops: ['Remove'] })
    ]);
    spyOn(Inventory, 'count').mockReturnValue(0);
    expect(ammoCount('Rune arrow')).toBe(12_000);
    spyOn(Inventory, 'count').mockImplementation((name: string) => name === 'Rune arrow' ? 500 : 0);
    expect(ammoCount('Rune arrow')).toBe(12_500);
});


test('wieldAmmo wields a pack stack even when the quiver already holds some', async () => {
    spyOn(Inventory, 'count').mockReturnValue(500);
    const interact = mock(() => true);
    spyOn(Inventory, 'first').mockReturnValue({ actions: () => ['Wield'], interact } as never);
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    expect(await wieldAmmo('Rune arrow')).toBe(true);
    expect(interact).toHaveBeenCalledTimes(1);
});

test('wieldAmmo does nothing with an empty pack', async () => {
    spyOn(Inventory, 'count').mockReturnValue(0);
    const first = spyOn(Inventory, 'first');
    expect(await wieldAmmo('Rune arrow')).toBe(true);
    expect(first).not.toHaveBeenCalled();
});

test('the fire heartbeat re-sends Fire only once the recheck elapses and no shot has landed', () => {
    const now = 1_000_000;
    expect(shouldPressFire(now - FIRE_RECHECK_MS, now - FIRE_RECHECK_MS, now)).toBe(true);
    expect(shouldPressFire(now - FIRE_RECHECK_MS, now - 1_000, now)).toBe(false);
    expect(shouldPressFire(now - 1_000, now - FIRE_RECHECK_MS, now)).toBe(false);
});

test('a stalled cannon is rebuilt only beside a live target and after the rescue window', () => {
    const now = 1_000_000;
    expect(shouldRebuildStalledCannon(now - STALL_RESCUE_MS, true, now)).toBe(true);
    expect(shouldRebuildStalledCannon(now - STALL_RESCUE_MS, false, now)).toBe(false);
    expect(shouldRebuildStalledCannon(now - 5_000, true, now)).toBe(false);
    expect(shouldRebuildStalledCannon(0, true, now)).toBe(false);
});

test('the stale-cannon chat is recognised, the base-placed line is not', () => {
    expect(STALE_CANNON_CHAT.test('You cannot construct more than one Cannon at a time.')).toBe(true);
    expect(STALE_CANNON_CHAT.test('You place the cannon base on the ground.')).toBe(false);
});

test('the lost-cannon option is picked out of Nulodion\'s post-quest menu', () => {
    const menu = [
        'I was hoping you might sell me a cannon?',
        'Well, take care of yourself then.',
        'I want to know more about the cannon.',
        "I've lost my cannon."
    ];
    expect(lostCannonOption(menu)).toBe("I've lost my cannon.");
    expect(lostCannonOption(['Yes please.', 'No thanks.'])).toBeNull();
});
