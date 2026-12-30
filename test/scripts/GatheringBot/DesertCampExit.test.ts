import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { allDoorRows, allTransportRows } from '#/bot/event/webwalk/loadTransportGraph.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { Input } from '#/bot/input/Input.js';
import { gameSupplyPort } from '#/bot/scripts/AccountLeveler/supplies.js';
import { DesertMiningCampRoute } from '#/bot/scripts/GatheringBot/DesertMiningCampRoute.js';
import { collisionPack } from '../../lib/syntheticCollisionPack.js';

const outside = { x: 3273, z: 3029, level: 0 };
const inside = { x: 3275, z: 3029, level: 0 };
const finder = new PathFinder(collisionPack(
    [inside, { x: 3275, z: 3028 }, { x: 3274, z: 3029 }, { x: 3274, z: 3028 }],
    [outside, { x: 3273, z: 3028 }, ...Array.from({ length: 85 }, (_, i) => ({ x: Math.min(3274 + i, 3304), z: 3030 + i }))],
    Array.from({ length: 5 }, (_, i) => ({ x: 3304 + i, z: Math.min(3118 + i, 3120) }))
));
finder.addEdges(allDoorRows().filter(door => door.locId === 2673 || door.locId === 2674), allTransportRows().filter(row => row.locId === 4031));

afterEach(() => {
    mock.restore();
    WalkExecutor.resetSession();
    WalkExecutor.lastOutcome = null;
    WalkExecutor.lastMissingGateItems = [];
});

function campExit(gatesVisibleAt = 10_000, start = inside) {
    let now = 0;
    let here = start;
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
    spyOn(reader, 'locs').mockImplementation(() => here.z >= 3100 ? [
        { id: 4031, tile: { x: 3302, z: 3116, level: 0 }, name: 'Shantay pass', typecode: 0, ops: ['Go-through'], distance: 2 }
    ] : now < gatesVisibleAt ? [] : [
        { id: 2673, tile: outside, name: 'Gate', typecode: 0, ops: ['Open'], distance: 2 },
        { id: 2674, tile: { ...outside, z: 3028 }, name: 'Gate', typecode: 0, ops: ['Open'], distance: 2 }
    ]);
    spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc, action) {
        expect(action).toBe(this.id === 4031 ? 'Go-through' : 'Open');
        here = this.id === 4031 ? { x: 3304, z: 3118, level: 0 } : this.tile();
        return true;
    });
    return { route, stop, pending, time: () => now, move: (x: number, z: number) => { here = { x, z, level: 0 }; } };
}

test('AccountLeveler reaches Shantay bank after the camp exit gate cooldown', async () => {
    const { move, time } = campExit(60_000, { x: 3275, z: 3028, level: 0 });
    spyOn(reader, 'toLocal').mockImplementation((lx, lz) => ({ lx, lz }));
    spyOn(Reachability, 'routeProbe').mockReturnValue(() => true);
    spyOn(Input, 'walk').mockImplementation((x, z) => { move(x, z); return true; });
    const open = spyOn(Bank, 'openNearestAccess').mockResolvedValue(true);
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'setNoteMode').mockResolvedValue(undefined);
    const logs: string[] = [];
    const banked = await gameSupplyPort(message => logs.push(message)).bank();
    expect(logs.some(line => line.includes('refused 3 crossings'))).toBe(true);
    expect(banked).toBe(true);
    expect(time()).toBeGreaterThanOrEqual(60_000);
    expect(open.mock.calls[0][0].name).toBe('Shantay chest');
});

test('a permanent block at Shantay prevents a retry even when the camp gates are cooling down', async () => {
    const { route, pending, time } = campExit(Infinity);
    pending.mockImplementation(() => time() >= 30_000);
    expect(await route.runStep('exit')).toBe(false);
    pending.mockReturnValue(false);
    const bank = { x: 3308, z: 3120, level: 0 };
    expect((await WalkExecutor.probeDest(bank, 1000)).doorRetryAt).toBeGreaterThan(time());
    WalkExecutor.blacklistDoor(3302, 3116);
    expect(await WalkExecutor.probeDest(bank, 1000)).toEqual({ ok: false, terminal: null });
});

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
