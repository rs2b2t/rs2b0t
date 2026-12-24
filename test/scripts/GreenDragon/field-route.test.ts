import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'fflate';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import { expandWaypoints } from '#/bot/event/webwalk/geometry/pathExpand.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { richTransportQuestMap } from '#/bot/event/webwalk/transportQuestReqs.js';
import { RED_DRAGON_ROUTE, SPIDER_ZONES, walkToDragonField } from '#/bot/scripts/JiveDragons/fieldRoute.js';

afterEach(() => mock.restore());

test('green dragon field walks keep the existing escalation ladder', async () => {
    const field = new Tile(3096, 3814);
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    const baked = spyOn(Traversal, 'walkTo').mockResolvedValue(false);
    await walkToDragonField(field, 'Green dragon', () => {});
    expect(walk.mock.calls[0]).toEqual([field, expect.objectContaining({ attempts: 6, radius: 4 })]);
    expect(walk.mock.calls[0][1].avoidZones).toBeUndefined();
    expect(baked).not.toHaveBeenCalled();
});

test.skipIf(!existsSync('out/collision.lcnav.gz'))('safe routes reach Red Dragon Isle from Edgeville and both sides of the spider nests', () => {
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const dest = { x: 3216, z: 3820, level: 0 };
    const state = emptyWorldStateData();
    for (const [x, z] of [[3094, 3493], [3195, 3744], [3256, 3773], [3335, 3810]]) {
        const route = finder.findPath({ x, z, level: 0 }, dest, { state, avoidZones: SPIDER_ZONES, useTeleportCatalog: false });
        expect(route.ok).toBe(true);
        if (!route.ok) continue;
        const tiles = expandWaypoints(route.waypoints);
        expect(tiles.at(-1)).toMatchObject(dest);
        expect(tiles.some(t => t.level === 0 && (
            (t.x >= 3134 && t.x <= 3194 && t.z >= 3719 && t.z <= 3755)
            || (t.x >= 3257 && t.x <= 3334 && t.z >= 3771 && t.z <= 3845)
        ))).toBe(false);
    }
});

test.skipIf(!existsSync('out/collision.lcnav.gz'))('red dragon trips can reach the bank and field without re-entering the maze', () => {
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const field = new Tile(3216, 3820), bank = new Tile(2616, 3332);
    const village = new Tile(2542, 3169), battlefield = new Tile(2555, 3259);
    for (const canSlashWeb of [true, false]) {
        const state = { ...emptyWorldStateData(), quests: richTransportQuestMap(), canSlashWeb };
        for (const [from, to] of [[bank, field], [field, bank], [village, bank], [battlefield, field]]) {
            const path = finder.findPath(from, to, { state, policy: RED_DRAGON_ROUTE, useTeleportCatalog: false,
                avoidZones: to === field ? SPIDER_ZONES : [], maxExpansions: 1_200_000 });
            expect(path.ok).toBe(true);
            if (!path.ok) continue;
            expect(path.waypoints.at(-1)).toMatchObject({ x: to.x, z: to.z, level: to.level });
            const names = path.hops.map(hop => hop.locName);
            expect(names).not.toContain('Spirit Tree');
            if (canSlashWeb && (from === field || to === field)) expect(names).toContain('Lever');
        }
    }
});
