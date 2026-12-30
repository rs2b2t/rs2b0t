import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { DesertMiningCampRoute } from '#/bot/scripts/GatheringBot/DesertMiningCampRoute.js';

afterEach(() => mock.restore());

function scenario(opensAt: number, interrupted = false, menuDelay = 0, menuAt = opensAt) {
    const tile = { x: 3304, z: 3124, level: 0 };
    const stop = mock(() => {});
    const route = new DesertMiningCampRoute({ log() {}, setStatus() {}, stop, foodCount: () => 0 }, 'campSurface');
    let talks = 0, passes = 0;
    let greeting = menuDelay > 0;
    let gap = 0;
    const option = 'I want to buy a shantay pass for 5 gold coins.';
    spyOn(Game, 'tile').mockReturnValue(tile);
    spyOn(reader, 'npcs').mockImplementation(() => [{
        index: talks + 1, id: 836, name: 'Shantay', tile, distance: 1, ops: ['Talk-to'],
        level: 0, size: 1, inCombat: false, faceEntity: -1, health: 0, totalHealth: 0, anim: -1
    }]);
    spyOn(Npc.prototype, 'interact').mockImplementation(function (this: Npc) {
        if (this.index !== ++talks) return false;
        gap = 0;
        return true;
    });
    spyOn(EventSignal, 'pending').mockImplementation(() => interrupted && talks > 0);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { gap = Math.max(0, gap - ticks); });
    spyOn(Inventory, 'free').mockReturnValue(2);
    spyOn(Inventory, 'count').mockImplementation(name => name === 'Coins' ? 5 - 5 * passes : passes);
    spyOn(Inventory, 'contains').mockImplementation(name => name === 'Shantay pass' && passes > 0);
    spyOn(reader, 'modals').mockImplementation(() => ({
        main: -1, side: -1, chat: talks >= opensAt && gap === 0 && !passes ? 1 : -1
    }));
    spyOn(reader, 'chatContinueComId').mockImplementation(() => greeting && ChatDialog.isOpen() ? 3 : -1);
    spyOn(actions, 'continueDialog').mockImplementation(() => {
        greeting = false;
        gap = menuDelay;
        return true;
    });
    spyOn(reader, 'chatOptions').mockImplementation(() => talks >= menuAt && ChatDialog.isOpen() && !greeting && !passes ? [{ comId: 2, text: option }] : []);
    const select = spyOn(actions, 'ifButton').mockImplementation(comId => {
        if (comId !== 2) return false;
        passes++;
        return true;
    });
    const closeWithoutPass = () => {
        gap = Infinity;
        return true;
    };
    return { route, stop, counts: () => [talks, passes], select, closeWithoutPass };
}

function wearDesertOutfit() {
    spyOn(reader, 'equipment').mockReturnValue([
        { slot: 3, id: 1275, name: 'Rune pickaxe', count: 1, ops: [], comId: 0 },
        { slot: 4, id: 1833, name: 'Desert shirt', count: 1, ops: [], comId: 0 },
        { slot: 7, id: 1835, name: 'Desert robe', count: 1, ops: [], comId: 0 },
        { slot: 10, id: 1837, name: 'Desert boots', count: 1, ops: [], comId: 0 }
    ]);
}

test('a missed first Talk-to at Shantay retries against the current NPC and buys one pass', async () => {
    const { route, stop, counts } = scenario(2);
    expect(await route['buyPass']()).toBe(true);
    expect(counts()).toEqual([2, 1]);
    expect(stop).not.toHaveBeenCalled();
});

test('Shantay retries when the first chat opens without Continue or options', async () => {
    const { route, stop, counts } = scenario(1, false, 0, 2);
    const bought = await route['buyPass']();
    expect(stop.mock.calls).toEqual([]);
    expect(bought).toBe(true);
    expect(counts()).toEqual([2, 1]);
});

test('Shantay retries when the open chat stalls after the greeting and buys exactly one pass', async () => {
    const { route, stop, counts } = scenario(1, false, 1, 2);
    const bought = await route['buyPass']();
    expect(stop.mock.calls).toEqual([]);
    expect(bought).toBe(true);
    expect(counts()).toEqual([2, 1]);
});

test('a missed Talk-to and a stalled greeting share the three attempts', async () => {
    const { route, stop, counts } = scenario(2, false, 1, Infinity);
    expect(await route['buyPass']()).toBe(false);
    expect(counts()).toEqual([3, 0]);
    expect(stop).toHaveBeenCalledTimes(1);
});

test('Shantay does not restart the conversation while the submitted purchase is still open', async () => {
    const { route, stop, counts } = scenario(1);
    const choose = spyOn(ChatDialog, 'chooseOption').mockImplementation(async () => {
        spyOn(ChatDialog, 'options').mockReturnValue([]);
        return true;
    });
    expect(await route['buyPass']()).toBe(false);
    expect(choose).toHaveBeenCalledTimes(1);
    expect(counts()).toEqual([1, 0]);
    expect(stop).toHaveBeenCalledTimes(1);
});

test('surface provisioning retries a closed pass menu when all five coins remain', async () => {
    const { route, stop, counts, select, closeWithoutPass } = scenario(1);
    spyOn(Game, 'tile').mockReturnValue({ x: 3304, z: 3122, level: 0 });
    wearDesertOutfit();
    select.mockImplementationOnce(closeWithoutPass);
    const ready = await route['finishShantayProvisioning']();
    expect(stop.mock.calls).toEqual([]);
    expect(ready).toBe(true);
    expect(counts()).toEqual([2, 1]);
    expect(Inventory.count('Coins')).toBe(0);
});

test.each(['closed', 'stuck', 'wrong price', 'event'])('Shantay confirmation times out after the pass arrives (%s)', async outcome => {
    const { route, stop, counts } = scenario(1);
    spyOn(Game, 'tile').mockReturnValue({ x: 3305, z: 3123, level: 0 });
    wearDesertOutfit();
    let pressed = false;
    let nextTick = false;
    const hasPass = () => Inventory.contains('Shantay pass');
    spyOn(reader, 'modals').mockImplementation(() => {
        const [talks, passes] = counts();
        const closed = nextTick && outcome !== 'stuck';
        const chat = passes ? 4 : 1;
        return { main: -1, side: -1, chat: talks && !closed ? chat : -1 };
    });
    spyOn(reader, 'chatContinueComId').mockImplementation(() => hasPass() && !pressed ? 5 : -1);
    spyOn(actions, 'continueDialog').mockImplementation(() => {
        pressed = true;
        return true;
    });
    spyOn(EventSignal, 'pending').mockImplementation(() => nextTick && outcome === 'event');
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => {
        if (check()) return true;
        nextTick = pressed;
        return check();
    });
    if (outcome === 'wrong price') spyOn(Inventory, 'count').mockImplementation(name => name === 'Coins' ? (hasPass() ? 1 : 5) : 0);

    const ready = await route['finishShantayProvisioning']();
    if (outcome === 'closed' || outcome === 'event') expect(stop.mock.calls).toEqual([]);
    else expect(stop).toHaveBeenCalledTimes(1);
    expect(ready).toBe(outcome === 'closed');
    expect(counts()).toEqual([1, 1]);
});

test('a missed Talk-to and closed purchases share the three attempts', async () => {
    const { route, stop, counts, select, closeWithoutPass } = scenario(2);
    select.mockImplementation(closeWithoutPass);
    expect(await route['buyPass']()).toBe(false);
    expect(counts()).toEqual([3, 0]);
    expect(select).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalledTimes(1);
});

test('a delayed pass after the menu closes does not trigger a second purchase', async () => {
    const { route, stop, counts, select, closeWithoutPass } = scenario(1);
    select.mockImplementationOnce(closeWithoutPass);
    let ticks = 0;
    spyOn(Execution, 'delayTicks').mockImplementation(async n => { ticks += n; });
    spyOn(Inventory, 'contains').mockImplementation(name => name === 'Shantay pass' && ticks >= 6);
    spyOn(Inventory, 'count').mockImplementation(name => name === 'Coins' && ticks < 6 ? 5 : 0);
    expect(await route['buyPass']()).toBe(true);
    expect(counts()[0]).toBe(1);
    expect(select).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
});

test('Shantay does not retry a closed purchase once the coins have been taken', async () => {
    const { route, stop, counts, select, closeWithoutPass } = scenario(1);
    select.mockImplementationOnce(() => {
        spyOn(Inventory, 'count').mockReturnValue(0);
        return closeWithoutPass();
    });
    expect(await route['buyPass']()).toBe(false);
    expect(counts()).toEqual([1, 0]);
    expect(select).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
});

test('Shantay can go quiet between the greeting and the five-coin pass option', async () => {
    const { route, stop, counts } = scenario(1, false, 2);
    const bought = await route['buyPass']();
    expect(stop.mock.calls).toEqual([]);
    expect(bought).toBe(true);
    expect(counts()).toEqual([1, 1]);
});

test('surface provisioning retries when Shantay closes the greeting before showing the pass menu', async () => {
    const { route, stop, counts } = scenario(1, false, Infinity, 2);
    spyOn(Game, 'tile').mockReturnValue({ x: 3303, z: 3121, level: 0 });
    wearDesertOutfit();
    const ready = await route['finishShantayProvisioning']();
    expect(stop.mock.calls).toEqual([]);
    expect(ready).toBe(true);
    expect(counts()).toEqual([2, 1]);
});

test('a greeting without a purchase menu never counts as a pass', async () => {
    const { route, stop, counts } = scenario(1, false, Infinity, Infinity);
    expect(await route['buyPass']()).toBe(false);
    expect(counts()).toEqual([3, 0]);
    expect(stop).toHaveBeenCalledTimes(1);
});

test('an event during Talk-to leaves the pass purchase resumable', async () => {
    const { route, stop, counts } = scenario(2, true);
    expect(await route['buyPass']()).toBe(false);
    expect(counts()).toEqual([1, 0]);
    expect(stop).not.toHaveBeenCalled();
});

test('a silent Shantay eventually stops the route', async () => {
    const { route, stop, counts } = scenario(Infinity);
    expect(await route['buyPass']()).toBe(false);
    expect(counts()[0]).toBeGreaterThan(1);
    expect(stop).toHaveBeenCalledTimes(1);
});
