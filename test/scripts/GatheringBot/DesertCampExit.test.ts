import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { allDoorRows } from '#/bot/event/webwalk/loadTransportGraph.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { DesertMiningCampRoute } from '#/bot/scripts/GatheringBot/DesertMiningCampRoute.js';
import { collisionPack } from '../../lib/syntheticCollisionPack.js';

const outside = { x: 3273, z: 3029, level: 0 };
const inside = { x: 3275, z: 3029, level: 0 };
const finder = new PathFinder(collisionPack(
    [inside, { x: 3274, z: 3029 }, { x: 3274, z: 3028 }],
    [outside, { x: 3273, z: 3028 }]
));
finder.addEdges(allDoorRows().filter(door => door.locId === 2673 || door.locId === 2674), []);

afterEach(() => {
    mock.restore();
    WalkExecutor.resetSession();
    WalkExecutor.lastOutcome = null;
    WalkExecutor.lastMissingGateItems = [];
});

function campExit(gatesVisibleAt = 10_000) {
    let now = 0;
    let here = inside;
    const stop = mock(() => {});
    const route = new DesertMiningCampRoute({ log() {}, setStatus() {}, stop, foodCount: () => 4 }, 'campSurface');
    spyOn(Date, 'now').mockImplementation(() => now);
    spyOn(reader, 'worldTile').mockImplementation(() => here);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockReturnValue([
        { slot: 0, id: 1839, name: 'Metal key', count: 1, ops: [], comId: 0 },
        ...Array.from({ length: 27 }, (_, i) => ({ slot: i + 1, id: 440, name: 'Iron ore', count: 1, ops: [], comId: 0 }))
    ]);
    spyOn(reader, 'equipment').mockReturnValue([
        { slot: 3, id: 1275, name: 'Rune pickaxe', count: 1, ops: [], comId: 0 },
        { slot: 4, id: 1833, name: 'Desert shirt', count: 1, ops: [], comId: 0 },
        { slot: 7, id: 1835, name: 'Desert robe', count: 1, ops: [], comId: 0 },
        { slot: 10, id: 1837, name: 'Desert boots', count: 1, ops: [], comId: 0 }
    ]);
    spyOn(Quests, 'status').mockReturnValue('complete');
    spyOn(Skills, 'level').mockReturnValue(1);
    const pending = spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => { await Promise.resolve(); return check(); });
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { now += 600 * ticks; });
    spyOn(DirectNavigator, 'walkTo').mockImplementation(async () => { now += 6000; return false; });
    spyOn(Reachability, 'canReach').mockReturnValue(true);
    spyOn(Reachability, 'canStep').mockReturnValue(false);
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to, options) => finder.findPath(from, to, {
        ...options, avoidDoors: new Set(options?.avoidDoors?.map(tile => `${tile.x}|${tile.z}`))
    }));
    spyOn(reader, 'locs').mockImplementation(() => now < gatesVisibleAt ? [] : [
        { id: 2673, tile: outside, name: 'Gate', typecode: 0, ops: ['Open'], distance: 2 },
        { id: 2674, tile: { ...outside, z: 3028 }, name: 'Gate', typecode: 0, ops: ['Open'], distance: 2 }
    ]);
    spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc, action) {
        expect(action).toBe('Open');
        here = this.tile();
        return true;
    });
    return { route, stop, pending, time: () => now };
}

test('surface miner retries the exit once the two gate leaves recover from refused crossings', async () => {
    const { route, stop, time } = campExit();
    const exited = await route.runStep('exit');
    expect(stop).not.toHaveBeenCalled();
    expect(time()).toBeGreaterThanOrEqual(60_000);
    expect(exited).toBe(true);
    expect(route.area()).toBe('desert');
});

test('permanently locked gate leaves still stop the miner without waiting for a cooldown', async () => {
    const { route, stop, time } = campExit();
    WalkExecutor.blacklistDoor(3273, 3028);
    WalkExecutor.blacklistDoor(3273, 3029);
    expect(await route.runStep('exit')).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(time()).toBeLessThan(60_000);
});

test('a random event during the gate cooldown yields the bank trip without stopping', async () => {
    const { route, stop, pending, time } = campExit();
    pending.mockImplementation(() => time() >= 40_000);
    expect(await route.runStep('exit')).toBe(false);
    expect(stop).not.toHaveBeenCalled();
    expect(route.area()).toBe('campSurface');
    expect(time()).toBeLessThan(60_000);
});

test('a gate that stays unavailable stops the trip after one cooldown', async () => {
    const { route, stop, time } = campExit(Infinity);
    expect(await route.runStep('exit')).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(time()).toBeGreaterThanOrEqual(60_000);
    expect(time()).toBeLessThan(120_000);
});
