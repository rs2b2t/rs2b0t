import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { gatherBones } from '#/bot/api/ai/quests/defs/shilo/supplies.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { resolveDangerZones } from '#/bot/event/webwalk/data/dangerZones.js';
import { wildernessLevelAt } from '#/bot/event/webwalk/wilderness.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import { loadDefaultFinder } from '../../../../lib/navigation.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const pack = 'out/collision.lcnav.gz';

test.skipIf(!existsSync(pack))('the Shilo battlefield walk from Varrock East avoids the Wilderness lever', async () => {
    const finder = loadDefaultFinder(pack);
    const start = { x: 3253, z: 3420, level: 0 };
    const state = { ...emptyWorldStateData(), items: { Coins: 2000, Bones: 1, Trout: 8 }, canSlashWeb: true, entranaRestrictedGear: true };
    const walks: Parameters<typeof Traversal.walkResilient>[] = [];
    const restoreInventory = stubProps(Inventory, { items: () => [] });
    const restoreWalk = stubProps(Traversal, {
        walkResilient: async (...args) => {
            walks.push(args);
            return false;
        }
    });
    try {
        await gatherBones(3, () => {});
    } finally {
        restoreWalk();
        restoreInventory();
    }
    expect(walks.length).toBeGreaterThan(0);
    for (const [dest, opts] of walks) {
        const route = finder.findPath(start, dest, {
            state, useTeleportCatalog: false, avoidZones: resolveDangerZones(opts.avoidZones)
        });
        expect(route.ok).toBe(true);
        if (route.ok) expect(route.waypoints.some(tile => wildernessLevelAt(tile) > 0)).toBe(false);
    }
});
