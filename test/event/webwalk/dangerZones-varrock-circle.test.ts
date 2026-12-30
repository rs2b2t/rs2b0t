import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'fflate';
import { knownDangerZone, resolveDangerZones, tileInDangerZones } from '#/bot/event/webwalk/data/dangerZones.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';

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
