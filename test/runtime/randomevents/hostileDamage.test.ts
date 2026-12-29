import { afterEach, beforeEach, expect, test } from 'bun:test';

import { reader, type NpcSnapshot, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { foodHealAmount, shouldEatFood } from '#/bot/api/combat/food.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { chebyshev } from '#/bot/event/webwalk/geometry/followMath.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { Input } from '#/bot/input/Input.js';
import { readCollisionPack } from '../../../tools/lib/readCollisionPack.js';
import { fullMapFinder, hasCollisionPack } from '../../lib/navCollision.js';
import { stubProps } from '../../lib/stubSingletons.js';

const restores: (() => void)[] = [];
let damaged: boolean;
let npcs: NpcSnapshot[];
let walks: WorldTile[];

function npc(id = 431, name = 'Watchman'): NpcSnapshot {
    return {
        id, name, index: 7, anim: -1, level: 14, size: 1, inCombat: false,
        tile: { x: 3201, z: 3200, level: 0 }, distance: 1,
        ops: [null, 'Attack', null, null, null], health: 20, totalHealth: 20,
        faceEntity: 32771
    };
}

beforeEach(() => {
    damaged = false;
    npcs = [npc()];
    walks = [];
    restores.push(stubProps(reader, {
        worldTile: () => ({ x: 3200, z: 3200, level: 0 }),
        npcs: () => npcs,
        locs: () => [],
        selfSlot: () => 3,
        selfFaceEntity: () => -1,
        inCombat: () => true,
        takingDamage: () => damaged
    }));
    restores.push(stubProps(Execution, {
        delayUntil: async condition => condition(),
        delayTicks: async () => {}
    }));
    restores.push(stubProps(Reachability, { canReach: () => true }));
    restores.push(stubProps(Traversal, {
        walkTo: async destination => {
            walks.push(destination);
            npcs = [];
            return true;
        }
    }));
});
afterEach(() => {
    while (restores.length) restores.pop()!();
});

test.each([-1, 32771, 32777])('a Watchman with faceEntity %i waits for damage then evades', async faceEntity => {
    npcs[0].faceEntity = faceEntity;
    expect(RandomEvents.detect()).toBeNull();
    expect(await RandomEvents.handle(() => {})).toBe(false);
    expect(walks).toEqual([]);

    damaged = true;
    expect(RandomEvents.detect()).toEqual({ kind: 'evade', name: 'watchman' });
    expect(await RandomEvents.handle(() => {})).toBe(true);
    expect(walks).toHaveLength(2);
    expect(walks[0]).not.toEqual({ x: 3200, z: 3200, level: 0 });
    expect(walks[1]).toEqual({ x: 3200, z: 3200, level: 0 });
    expect(RandomEvents.detect()).toBeNull();
});

function hostileHits(hp: number) {
    let now = 0;
    let food = 12;
    const advance = (ms: number) => {
        const hits = Math.floor((now + ms) / 2400) - Math.floor(now / 2400);
        hp = Math.max(0, hp - hits * 4);
        now += ms;
        if (!hp) npcs = [];
    };
    restores.push(stubProps(performance, { now: () => now }));
    restores.push(stubProps(Sustain, { hook: async () => {
        if (!hp || !shouldEatFood('Trout', { hp, maxHp: 30, foodCount: food })) return;
        hp += foodHealAmount('Trout');
        food--;
    } }));
    restores.push(stubProps(Execution, {
        delayTicks: async count => advance(count * 600),
        delayUntil: async (condition, ms = 6000) => { advance(ms); return condition(); }
    }));
    return () => hp;
}

test.skipIf(!hasCollisionPack).each([
    { name: 'Shade', id: 427, town: 'Port Sarim', x: 3011, z: 3236, door: 1530 },
    { name: 'Zombie', id: 421, town: 'Yanille', x: 2566, z: 3084, door: 1533 }
])('escapes a $name through the closed $town camp door and returns', async ({ name, id, x, z, door }) => {
    const camp = { x, z, level: 0 };
    const spawn = { ...camp, x: x + 1 };
    const pursuitRange = 6;
    const local = new PathFinder(readCollisionPack('out/collision.lcnav.gz'));
    const graph = fullMapFinder();
    const hp = hostileHits(26);
    damaged = true;
    npcs = [{ ...npc(id, name), tile: spawn }];
    restores.push(stubProps(Traversal, { walkTo: async destination => {
        walks.push(destination);
        if (chebyshev(destination, spawn) > pursuitRange) npcs = [];
        return true;
    } }));
    restores.push(stubProps(reader, { worldTile: () => camp }));
    restores.push(stubProps(Reachability, {
        walkable: t => local.walkable(t.x, t.z, t.level),
        canReach: t => local.walkable(t.x, t.z, t.level) && local.findPath(camp, t).ok
    }));
    restores.push(stubProps(Navigator, {
        findPath: async (from, to, opts) => graph.findPath(from, to, {
            useTeleportCatalog: opts?.useTeleportCatalog, policy: opts?.policy, maxExpansions: opts?.maxExpansions
        })
    }));

    const logs: string[] = [];
    for (let attempt = 0; attempt < 3 && npcs.length; attempt++) {
        await RandomEvents.handle(message => logs.push(message));
    }
    expect(hp(), logs.join('\n')).toBeGreaterThan(0);
    expect(walks, logs.join('\n')).toHaveLength(2);
    expect(chebyshev(walks[0], camp)).toBeGreaterThanOrEqual(8);
    const route = graph.findPath(camp, walks[0]);
    expect(route.ok && route.hops).toMatchObject([{ kind: 'door', locId: door }]);
    expect(walks[1]).toEqual(camp);
});

test.each([12, 33])('prefers a short door escape over a four-tile move but avoids detours (cost %i)', async cost => {
    damaged = true;
    npcs = [npc(421, 'Zombie')];
    const local = { x: 3196, z: 3200, level: 0 };
    const exit = { x: 3188, z: 3200, level: 0 };
    restores.push(stubProps(Reachability, {
        canReach: t => chebyshev(t, local) === 0,
        walkable: t => chebyshev(t, exit) === 0 || chebyshev(t, local) === 0
    }));
    restores.push(stubProps(Navigator, { findPath: async (from, to) => ({
        ok: true, expanded: 1, waypoints: [], cost, hops: [{ kind: 'door', from, to, cost: 4 }]
    }) }));

    expect(await RandomEvents.handle(() => {})).toBe(true);
    expect(walks[0]).toEqual(cost === 12 ? exit : local);
});

test.each(['blocked', 'stair', 'detour', 'failed walk'])('keeps eating under Shade damage without a short door escape (%s)', async route => {
    npcs = [npc(427, 'Shade')];
    const hp = hostileHits(8);
    restores.push(stubProps(reader, { takingDamage: () => performance.now() < 6000 }));
    restores.push(stubProps(Reachability, { canReach: () => false, walkable: () => route !== 'blocked' }));
    restores.push(stubProps(Navigator, { findPath: async (from, to) => ({
        ok: true, expanded: 1, waypoints: [], cost: route === 'detour' ? 100 : 12,
        hops: [{ kind: route === 'stair' ? 'stair' : 'door', from, to, cost: 4 }]
    }) }));
    restores.push(stubProps(Traversal, { walkTo: async destination => {
        walks.push(destination);
        return false;
    } }));

    expect(await RandomEvents.handle(() => {})).toBe(false);
    expect(performance.now()).toBe(6000);
    expect(hp()).toBeGreaterThan(0);
    expect(walks).toHaveLength(route === 'failed walk' ? 1 : 0);
});

test.each([true, false])('a Rock Golem catches up at Coal Trucks during the despawn wait, damage=%j', async hits => {
    const camp = { x: 2582, z: 3481, level: 0 };
    const golem = { ...npc(416, 'Rock Golem'), tile: { ...camp, x: camp.x + 1 } };
    const map = hasCollisionPack ? new PathFinder(readCollisionPack('out/collision.lcnav.gz')) : null;
    let here = camp;
    let ticks = 0;
    let hp = 30;
    npcs = [golem];
    damaged = true;
    restores.push(stubProps(reader, { worldTile: () => here }));
    restores.push(stubProps(performance, { now: () => ticks * 600 }));
    restores.push(stubProps(Reachability, {
        canReach: t => !map || map.walkable(t.x, t.z, t.level) && map.findPath(here, t).ok
    }));
    restores.push(stubProps(Traversal, { walkTo: async destination => {
        walks.push(destination);
        here = destination;
        damaged = false;
        golem.distance = chebyshev(here, golem.tile);
        return true;
    } }));
    restores.push(stubProps(Execution, { delayUntil: async (condition, ms = 6000) => {
        for (let elapsed = 0; elapsed < ms && !condition(); elapsed += 600) {
            if (++ticks === 4) {
                golem.tile = { ...here, x: here.x + 1 };
                golem.distance = 1;
            }
            if (hits && golem.distance === 1 && ticks % 4 === 0) {
                damaged = true;
                hp -= 4;
            }
            if (hp <= 0 || ticks === 40) npcs = [];
        }
        return condition();
    } }));

    expect(await RandomEvents.handle(() => {})).toBe(true);
    expect(hp).toBeGreaterThan(0);
    expect(walks).toHaveLength(hits ? 3 : 2);
    if (hits) expect(chebyshev(walks[1], golem.tile)).toBeGreaterThan(8);
    expect(walks.at(-1)).toEqual(camp);
});

test.each(['timeout', 'pursuit'])('a second escape stays within the initial wait and avoids returning under attack (%s)', async outcome => {
    const camp = { x: 3200, z: 3200, level: 0 };
    let here = camp;
    let now = 0;
    damaged = true;
    restores.push(stubProps(reader, { worldTile: () => here }));
    restores.push(stubProps(performance, { now: () => now }));
    restores.push(stubProps(Traversal, { walkTo: async (destination, options) => {
        walks.push(destination);
        here = destination;
        if (walks.length === 2) {
            expect(options?.timeoutMs).toBe(3000);
            now += 1200;
        }
        npcs[0].distance = chebyshev(here, npcs[0].tile);
        return true;
    } }));
    restores.push(stubProps(Execution, { delayUntil: async (condition, ms = 6000) => {
        now += ms;
        if (now === 42_000 || outcome === 'pursuit' && walks.length === 2) {
            npcs = [{ ...npc(), tile: { ...here, x: here.x + 1 } }];
        }
        return condition();
    } }));

    expect(await RandomEvents.handle(() => {})).toBe(outcome === 'timeout');
    expect(now).toBeLessThanOrEqual(45_000);
    if (outcome === 'timeout') expect(here).toEqual(camp);
    else expect(here).not.toEqual(camp);
});

function lingeringShade() {
    npcs = [npc(425, 'Shade')];
    damaged = true;
    restores.push(stubProps(Traversal, { walkTo: async destination => {
        walks.push(destination);
        if (walks.length === 2) damaged = false;
        return true;
    } }));
}

test('keeps eating when a Shade continues attacking during the despawn wait', async () => {
    lingeringShade();
    let hp = 21;
    let food = 12;
    let ticks = 0;
    restores.push(stubProps(Sustain, { hook: async () => {
        if (!shouldEatFood('Trout', { hp, maxHp: 25, foodCount: food })) return;
        food--;
        hp += foodHealAmount('Trout');
    } }));
    restores.push(stubProps(Execution, { delayUntil: async (condition, ms = 6000) => {
        for (let elapsed = 0; elapsed < ms && !condition(); elapsed += 600) {
            if (++ticks % 4 === 0) hp = Math.max(0, hp - 4);
            if (!hp || ticks === 24) npcs = [];
        }
        return condition();
    } }));

    expect(await RandomEvents.handle(() => {})).toBe(true);
    expect(hp).toBeGreaterThan(0);
    expect(food).toBeLessThan(12);
    expect(ticks).toBe(24);
    expect(walks).toHaveLength(2);
});

test('time spent eating counts toward the 45 second evade timeout', async () => {
    lingeringShade();
    let now = 0;
    restores.push(stubProps(performance, { now: () => now }));
    restores.push(stubProps(Sustain, { hook: async () => { now += 400; } }));
    restores.push(stubProps(Execution, { delayUntil: async (condition, ms = 6000) => {
        now += ms;
        return condition();
    } }));

    expect(await RandomEvents.handle(() => {})).toBe(true);
    expect(now).toBe(45_000);
    expect(walks).toHaveLength(2);
});

test('a hostile plant follows the same damage gate', () => {
    npcs = [npc(408, 'Strange plant')];
    expect(RandomEvents.detect()).toBeNull();
    damaged = true;
    expect(RandomEvents.detect()).toEqual({ kind: 'evade', name: 'strange plant' });
});

test.each(['lingers', 'despawns'])('Seers Maples resumes out of danger when the angry plant %s', async outcome => {
    const camp = { x: 2721, z: 3500, level: 0 };
    const plant = { ...npc(408, 'Strange plant'), tile: { ...camp, x: 2722 } };
    let here = camp;
    let now = 0;
    npcs = [plant];
    damaged = true;
    restores.push(stubProps(reader, { worldTile: () => here }));
    restores.push(stubProps(performance, { now: () => now }));
    restores.push(stubProps(Traversal, { walkTo: async destination => {
        walks.push(destination);
        here = destination;
        plant.distance = chebyshev(here, plant.tile);
        damaged = npcs.includes(plant) && plant.distance <= 1;
        return true;
    } }));
    restores.push(stubProps(Execution, { delayUntil: async (condition, ms = 6000) => {
        now += ms;
        if (outcome === 'despawns' && now >= 6000) npcs = [];
        return condition();
    } }));

    expect(await RandomEvents.handle(() => {})).toBe(true);
    expect(damaged).toBe(false);
    expect(RandomEvents.detect()).toBeNull();
    expect(chebyshev(walks[0], plant.tile)).toBeGreaterThan(8);
    if (outcome === 'lingers') {
        expect(now).toBe(45_000);
        expect(walks).toHaveLength(1);
    } else expect(here).toEqual(camp);
});

test('a pickable plant still offers its fruit before any damage', () => {
    npcs = [{ ...npc(407, 'Strange plant'), ops: ['Pick'], faceEntity: -1 }];
    expect(RandomEvents.detect()).toEqual({ kind: 'pick', name: 'strange plant' });
});

test('keeps eating through failed picks before the strange plant turns hostile', async () => {
    const woman = { ...npc(4, 'Woman'), index: 8, inCombat: true };
    npcs = [woman, { ...npc(407, 'Strange plant'), ops: ['Pick'], faceEntity: -1 }];
    const hostileTick = 95;
    let ticks = 0;
    let hp = 14;
    let food = 12;
    restores.push(stubProps(performance, { now: () => ticks * 600 }));
    restores.push(stubProps(Inventory, { count: () => 0 }));
    restores.push(stubProps(Input, { interactNpc: () => true }));
    restores.push(stubProps(Sustain, { hook: async () => {
        if (!shouldEatFood('Trout', { hp, maxHp: 20, foodCount: food })) return;
        hp += foodHealAmount('Trout');
        food--;
    } }));
    restores.push(stubProps(Execution, { delayUntil: async (condition, ms = 6000) => {
        for (let elapsed = 0; elapsed < ms && !condition(); elapsed += 600) {
            ticks++;
            if (ticks % 8 === 0) hp--;
            if (ticks === hostileTick) npcs = [npc(408, 'Strange plant')];
        }
        return condition();
    } }));

    expect(await RandomEvents.handle(() => {})).toBe(true);
    expect(ticks).toBe(hostileTick);
    expect(walks).toEqual([]);
    hp -= 3;
    damaged = true;
    expect(hp).toBeGreaterThan(0);
    expect(food).toBeLessThan(12);
    expect(await RandomEvents.handle(() => {})).toBe(true);
    expect(walks).toHaveLength(2);
});

test('a plant turning hostile during picking does not flee before damage', async () => {
    npcs = [{ ...npc(407, 'Strange plant'), ops: ['Pick'] }];
    restores.push(stubProps(Inventory, {
        count: () => {
            npcs = [npc(408, 'Strange plant')];
            return 0;
        }
    }));
    expect(await RandomEvents.handle(() => {})).toBe(true);
    expect(walks).toEqual([]);
    expect(RandomEvents.detect()).toBeNull();
});

test('does not lose damage while waiting for a plant to yield fruit', async () => {
    npcs = [{ ...npc(407, 'Strange plant'), ops: ['Pick'] }];
    restores.push(stubProps(Inventory, { count: () => 0 }));
    restores.push(stubProps(Input, { interactNpc: () => true }));
    restores.push(stubProps(Execution, {
        delayUntil: async condition => {
            if (npcs.some(n => n.id === 407)) {
                npcs = [npc(408, 'Strange plant')];
                damaged = true;
                if (!condition()) damaged = false;
            }
            return condition();
        },
        delayTicks: async () => { damaged = false; }
    }));

    expect(await RandomEvents.handle(() => {})).toBe(true);
    expect(walks).toHaveLength(2);
});
