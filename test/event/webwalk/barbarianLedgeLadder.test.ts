import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, test } from 'bun:test';

import stairs from '#/bot/event/webwalk/data/stairEdges.json';
import type { NavPoint, TransportEdgeData } from '#/bot/event/webwalk/PathFinder.js';
import { loadStaticFinder } from '../../lib/navigation.js';

// The pack is a build artifact, not a committed file, so CI runs without it.
const PACK_PATH = path.join(process.cwd(), 'out/collision.lcnav.gz');
const HAS_COLLISION_PACK = fs.existsSync(PACK_PATH);

const FOOT: NavPoint = { x: 2532, z: 3546, level: 0 };
const TOP: NavPoint = { x: 2532, z: 3546, level: 1 };
const COURSE: NavPoint = { x: 2543, z: 3550, level: 0 };

// Why: `climb_ladder` moves the player one level on his own tile, and the ledge's forced walk ends on this one, which no walk joins to its neighbours.
describe('the Barbarian Outpost ledge ladder', () => {
    test('is climbed on its own tile both ways', () => {
        const ends = (stairs as TransportEdgeData[]).filter(edge => edge.locX === 2532 && edge.locZ === 3545).map(edge => [edge.from, edge.to]);
        expect(ends).toEqual([[FOOT, TOP], [TOP, FOOT]]);
    });

    test.skipIf(!HAS_COLLISION_PACK)('leads from the end of the ledge to the course and back', () => {
        const finder = loadStaticFinder(PACK_PATH);
        for (const [from, to] of [[TOP, COURSE], [COURSE, TOP]]) {
            const route = finder.findPath(from, to);
            expect(route.ok).toBe(true);
            if (route.ok) expect(route.hops?.map(hop => hop.locId)).toEqual([from === TOP ? 3205 : 1747]);
        }
    });
});
