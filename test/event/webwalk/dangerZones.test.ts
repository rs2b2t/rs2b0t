import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { WorldTile } from '#/bot/adapter/ClientAdapter.js';
import {
    KNOWN_DANGER_ZONES,
    knownDangerZone,
    knownDangerZoneIds,
    resolveDangerZones,
    tileInDangerZones
} from '#/bot/event/webwalk/data/dangerZones.js';
import { expandWaypoints } from '#/bot/event/webwalk/geometry/pathExpand.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import { twoLevelCollisionPack } from '../../fixtures/two-level-collision-pack.js';

describe('known danger zones catalog', () => {
    test('includes white-wolf-mountain with a usable rect', () => {
        expect(knownDangerZoneIds()).toContain('white-wolf-mountain');
        const wwm = knownDangerZone('white-wolf-mountain');
        expect(wwm?.label).toMatch(/White Wolf/i);
        expect(wwm?.rects.length).toBeGreaterThan(0);
        const r = wwm!.rects[0]!;
        expect(r.maxX).toBeGreaterThan(r.minX);
        expect(r.maxZ).toBeGreaterThan(r.minZ);
    });

    test('includes an automatic, combat-gated Draynor jail transit zone', () => {
        const jail = knownDangerZone('draynor-jail-guards');
        expect(jail?.automatic).toBe(true);
        expect(jail?.avoidAtOrBelowCombat).toBe(50);
        expect(jail?.allowWhenEndpointInside).toBe(true);
        expect(jail?.rects.length).toBe(4);
        expect(tileInDangerZones(3120, 3238, 0, jail?.rects)).toBe(true);
        expect(tileInDangerZones(3121, 3249, 0, jail?.rects)).toBe(true);
    });

    test('KNOWN_DANGER_ZONES ids are unique', () => {
        const ids = KNOWN_DANGER_ZONES.map(z => z.id);
        expect(new Set(ids).size).toBe(ids.length);
    });
});

describe('tileInDangerZones', () => {
    const rect = { minX: 10, maxX: 20, minZ: 100, maxZ: 110 };

    test('inclusive bounds on all levels when level omitted', () => {
        expect(tileInDangerZones(10, 100, 0, [rect])).toBe(true);
        expect(tileInDangerZones(20, 110, 2, [rect])).toBe(true);
        expect(tileInDangerZones(9, 100, 0, [rect])).toBe(false);
        expect(tileInDangerZones(15, 111, 0, [rect])).toBe(false);
    });

    test('level-restricted rect only hits that level', () => {
        const ground = { ...rect, level: 0 };
        expect(tileInDangerZones(15, 105, 0, [ground])).toBe(true);
        expect(tileInDangerZones(15, 105, 1, [ground])).toBe(false);
    });

    test('empty / undefined zones never match', () => {
        expect(tileInDangerZones(15, 105, 0, undefined)).toBe(false);
        expect(tileInDangerZones(15, 105, 0, [])).toBe(false);
    });
});

describe('resolveDangerZones', () => {
    test('expands known ids and keeps ad-hoc rects', () => {
        const custom = { minX: 1, maxX: 2, minZ: 3, maxZ: 4, level: 0 };
        const rects = resolveDangerZones(['white-wolf-mountain', custom, 'not-a-real-zone']);
        expect(rects.some(r => r.minX === custom.minX && r.maxZ === custom.maxZ)).toBe(true);
        expect(rects.length).toBeGreaterThanOrEqual(1 + 1); // wwm rect(s) + custom
    });

    test('unknown ids alone yield empty list', () => {
        expect(resolveDangerZones(['nope'])).toEqual([]);
        expect(resolveDangerZones(undefined)).toEqual([]);
    });

    test('automatically applies Draynor jail avoidance through combat 50', () => {
        const context = {
            includeAutomatic: true,
            start: { x: 3080, z: 3240, level: 0 },
            destination: { x: 3150, z: 3240, level: 0 }
        };
        expect(resolveDangerZones(undefined, { ...context, combatLevel: 50 }).length).toBe(4);
        expect(resolveDangerZones(undefined, { ...context, combatLevel: 51 })).toEqual([]);
    });

    test('allows routes that start or finish inside the Draynor jail zone', () => {
        const outside = { x: 3080, z: 3240, level: 0 };
        const inside = { x: 3120, z: 3238, level: 0 };
        expect(
            resolveDangerZones(undefined, {
                includeAutomatic: true,
                combatLevel: 20,
                start: outside,
                destination: inside
            })
        ).toEqual([]);
        expect(
            resolveDangerZones(undefined, {
                includeAutomatic: true,
                combatLevel: 20,
                start: inside,
                destination: outside
            })
        ).toEqual([]);
    });

    test('endpoint exemption is scoped to known zones and leaves ad-hoc rects strict', () => {
        const custom = { minX: 10, maxX: 20, minZ: 100, maxZ: 110, level: 0 };
        expect(
            resolveDangerZones([custom], {
                includeAutomatic: false,
                combatLevel: 20,
                destination: { x: 15, z: 105, level: 0 }
            })
        ).toEqual([custom]);
    });
});

describe('white wolf sample tiles', () => {
    test('summit corridor is covered; Taverley/Catherby banks are not', () => {
        const zones = resolveDangerZones(['white-wolf-mountain']);
        // Mid-pass (typical wolf path)
        expect(tileInDangerZones(2850, 3495, 0, zones)).toBe(true);
        // Catherby bank
        expect(tileInDangerZones(2809, 3441, 0, zones)).toBe(false);
        // Taverley centre
        expect(tileInDangerZones(2895, 3435, 0, zones)).toBe(false);
    });
});

describe('white-wolf-pass', () => {
    const taverley = { x: 2895, z: 3435, level: 0 };
    const catherby = { x: 2809, z: 3441, level: 0 };
    const context = { includeAutomatic: true, combatLevel: 25, coins: 60, start: taverley, destination: catherby };
    // Why: the Draynor jail zone is automatic as well, so the list itself is never empty at these levels.
    const shut = (over: Partial<typeof context>) => tileInDangerZones(2850, 3495, 0, resolveDangerZones(undefined, { ...context, ...over }));

    test('keeps a low level off the pass when it can pay both ships', () => {
        expect(shut({})).toBe(true);
    });

    test('is off above combat 40, without the fares, and while the coins are unknown', () => {
        expect(shut({ combatLevel: 41 })).toBe(false);
        expect(shut({ coins: 59 })).toBe(false);
        expect(shut({ coins: undefined })).toBe(false);
    });

    test('a walk to a dwarf at either end of the tunnel stays off it, one to the glider goes up', () => {
        for (const destination of [{ x: 2820, z: 3486, level: 0 }, { x: 2876, z: 3482, level: 0 }]) {
            const zones = resolveDangerZones(undefined, { ...context, destination });
            expect(tileInDangerZones(2850, 3495, 0, zones)).toBe(true);
            expect(tileInDangerZones(destination.x, destination.z, 0, zones)).toBe(false);
        }
        expect(shut({ destination: { x: 2847, z: 3499, level: 0 } })).toBe(false);
    });
});

const PACK = 'out/collision.lcnav.gz';

describe.skipIf(!existsSync(PACK))('white-wolf-pass on the baked map', () => {
    const finder = existsSync(PACK) ? new PathFinder(gunzipSync(readFileSync(PACK))) : null;
    if (finder) loadDefaultNavEdges(finder);
    const ends = {
        doric: { x: 2951, z: 3451, level: 0 },
        taverley: { x: 2895, z: 3435, level: 0 },
        dwarfEast: { x: 2876, z: 3482, level: 0 },
        dwarfWest: { x: 2820, z: 3486, level: 0 },
        catherby: { x: 2809, z: 3441, level: 0 },
        seers: { x: 2725, z: 3491, level: 0 }
    };
    const plan = (from: WorldTile, to: WorldTile, coins: number) => {
        const zones = resolveDangerZones(undefined, { includeAutomatic: true, combatLevel: 20, coins, start: from, destination: to });
        return finder!.findPath(from, to, {
            state: { ...emptyWorldStateData(), members: true, items: { Coins: coins } },
            avoidZones: zones,
            useTeleportCatalog: false
        });
    };
    const onPass = (tiles: readonly WorldTile[]) => tiles.filter(tile => tileInDangerZones(tile.x, tile.z, tile.level, knownDangerZone('white-wolf-pass')!.rects)).length;

    test('with the fares there is a way round in both directions, and without them the pass is still taken', () => {
        const pairs = [
            [ends.doric, ends.dwarfWest], [ends.dwarfWest, ends.doric],
            [ends.taverley, ends.catherby], [ends.seers, ends.taverley],
            [ends.catherby, ends.dwarfEast], [ends.dwarfEast, ends.catherby]
        ] as const;
        for (const [from, to] of pairs) {
            const round = plan(from, to, 60);
            const over = plan(from, to, 59);
            expect(round.ok && over.ok).toBe(true);
            if (!round.ok || !over.ok) continue;
            expect(onPass(expandWaypoints(round.waypoints))).toBe(0);
            expect(onPass(expandWaypoints(over.waypoints))).toBeGreaterThan(0);
            expect(round.cost).toBeGreaterThan(over.cost);
        }
    });

    test('the dwarf west of the mountain is reached from Catherby as before', () => {
        const paid = plan(ends.catherby, ends.dwarfWest, 60);
        const unpaid = plan(ends.catherby, ends.dwarfWest, 0);
        expect(paid.ok && unpaid.ok && paid.cost === unpaid.cost).toBe(true);
    });
});

describe('PathFinder avoidZones', () => {
    test('routes around a band of forbidden tiles', () => {
        const finder = new PathFinder(twoLevelCollisionPack([[0, 0]]));
        const from = { x: 5, z: 10, level: 0 };
        const to = { x: 25, z: 10, level: 0 };
        // Vertical strip at x=15, only z 5..15, room to detour north/south.
        const wall = [{ minX: 15, maxX: 15, minZ: 5, maxZ: 15, level: 0 }];
        const free = finder.findPath(from, to);
        expect(free.ok).toBe(true);
        const blocked = finder.findPath(from, to, { avoidZones: wall });
        expect(blocked.ok).toBe(true);
        if (blocked.ok) {
            for (const wp of blocked.waypoints) {
                expect(wp.x === 15 && wp.z >= 5 && wp.z <= 15 && wp.level === 0).toBe(false);
            }
        }
    });

    test('escapes a zone when the start is more than one tile inside', () => {
        const finder = new PathFinder(twoLevelCollisionPack([[0, 0]]));
        const from = { x: 10, z: 10, level: 0 };
        const to = { x: 25, z: 10, level: 0 };
        const zone = [{ minX: 5, maxX: 15, minZ: 5, maxZ: 15, level: 0 }];
        const out = finder.findPath(from, to, { avoidZones: zone });
        expect(out.ok).toBe(true);
        if (out.ok) {
            const firstOutside = out.waypoints.findIndex(p => !tileInDangerZones(p.x, p.z, p.level, zone));
            expect(firstOutside).toBeGreaterThan(0);
            expect(out.waypoints.slice(firstOutside).every(p => !tileInDangerZones(p.x, p.z, p.level, zone))).toBe(
                true
            );
        }
    });

    test('cannot enter a danger zone from outside', () => {
        const finder = new PathFinder(twoLevelCollisionPack([[0, 0]]));
        const from = { x: 5, z: 10, level: 0 };
        const to = { x: 25, z: 10, level: 0 };
        const zone = [{ minX: 20, maxX: 30, minZ: 5, maxZ: 15, level: 0 }];
        const out = finder.findPath(from, to, { avoidZones: zone });
        expect(out.ok).toBe(false);
    });
});
