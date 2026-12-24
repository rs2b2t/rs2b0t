import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'fflate';
import {
    KNOWN_DANGER_ZONES,
    knownDangerZone,
    knownDangerZoneIds,
    resolveDangerZones,
    tileInDangerZones,
    type DangerZoneRect
} from '#/bot/event/webwalk/data/dangerZones.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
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
    const from = (id: string, zones: DangerZoneRect[]) => zones.filter(zone => knownDangerZone(id)!.rects.includes(zone));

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
        expect(from('draynor-jail-guards', resolveDangerZones(undefined, { ...context, combatLevel: 50 })).length).toBe(4);
        expect(from('draynor-jail-guards', resolveDangerZones(undefined, { ...context, combatLevel: 51 }))).toEqual([]);
    });

    test('allows routes that start or finish inside the Draynor jail zone', () => {
        const outside = { x: 3080, z: 3240, level: 0 };
        const inside = { x: 3120, z: 3238, level: 0 };
        expect(
            from('draynor-jail-guards', resolveDangerZones(undefined, {
                includeAutomatic: true,
                combatLevel: 20,
                start: outside,
                destination: inside
            }))
        ).toEqual([]);
        expect(
            from('draynor-jail-guards', resolveDangerZones(undefined, {
                includeAutomatic: true,
                combatLevel: 20,
                start: inside,
                destination: outside
            }))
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

describe('the stone circle south of Varrock', () => {
    const circle = knownDangerZone('varrock-stone-circle')?.rects ?? [];
    const varrockWest = { x: 3185, z: 3440, level: 0 };
    const berries = { x: 3272, z: 3369, level: 0 };
    const through = (combatLevel: number, start: typeof berries, destination: typeof berries) =>
        resolveDangerZones(undefined, { includeAutomatic: true, combatLevel, start, destination }).some(zone => circle.includes(zone));

    test('covers every tile its dark wizards hunt on', () => {
        // Map 50_52: where they stand, and how far each one sees from the end of its walk.
        const young = [[3223, 3367], [3223, 3372], [3224, 3370], [3225, 3365], [3228, 3373], [3230, 3363], [3230, 3374], [3232, 3367], [3232, 3372]];
        const bearded = [[3225, 3374], [3230, 3365]];
        for (const [spots, reach] of [[young, 6], [bearded, 8]] as const) {
            for (const [x, z] of spots) {
                for (const [dx, dz] of [[-reach, -reach], [reach, -reach], [-reach, reach], [reach, reach]]) {
                    expect(tileInDangerZones(x + dx, z + dz, 0, circle)).toBe(true);
                }
            }
        }
    });

    test('is walked round through combat 40 and crossed as before from 41 on', () => {
        expect(through(3, varrockWest, berries)).toBe(true);
        expect(through(40, varrockWest, berries)).toBe(true);
        expect(through(41, varrockWest, berries)).toBe(false);
    });

    test('is still entered by whoever has business in it', () => {
        const delrith = { x: 3229, z: 3369, level: 0 };
        expect(through(20, varrockWest, delrith)).toBe(false);
        expect(through(20, delrith, varrockWest)).toBe(false);
    });

    describe.skipIf(!existsSync('out/collision.lcnav.gz'))('on the real map', () => {
        const finder = existsSync('out/collision.lcnav.gz') ? new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz'))) : null;
        if (finder) loadDefaultNavEdges(finder);
        const cost = (start: typeof berries, destination: typeof berries, combatLevel: number): number => {
            const path = finder!.findPath(start, destination, {
                state: emptyWorldStateData(), useTeleportCatalog: false,
                avoidZones: resolveDangerZones(undefined, { includeAutomatic: true, combatLevel, start, destination })
            });
            expect(path.ok).toBe(true);
            return path.ok ? path.cost : Infinity;
        };

        test('the round to the cadava berries is a small one', () => {
            for (const place of [varrockWest, { x: 3195, z: 3404, level: 0 }]) {
                for (const [start, destination] of [[place, berries], [berries, place]]) {
                    const more = cost(start, destination, 3) - cost(start, destination, 41);
                    expect(more).toBeGreaterThan(0);
                    expect(more).toBeLessThan(70);
                }
            }
        });

        test("the road from Varrock's south gate to Lumbridge stays as short as it was", () => {
            const lumbridge = { x: 3222, z: 3218, level: 0 };
            expect(cost(varrockWest, lumbridge, 3)).toBe(cost(varrockWest, lumbridge, 41));
        });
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
