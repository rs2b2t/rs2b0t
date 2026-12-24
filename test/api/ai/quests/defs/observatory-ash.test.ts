import { expect, test } from 'bun:test';

import { OBS_ID, OBS_TILE } from '#/bot/api/ai/quests/defs/observatory/areas.js';
import { cookSeaweed } from '#/bot/api/ai/quests/defs/observatory/supplies.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

// The two the server's map has on the way: Catherby's range and the fire in the camp north-west of Ardougne.
const SURFACES = [
    { name: 'Range', tile: new Tile(2817, 3444, 0) },
    { name: 'Fire', tile: new Tile(2573, 3384, 0) }
];

function chebyshev(a: Tile, b: Tile): number {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
}

test('seaweed is burnt on the camp fire the road to the furnace passes', async () => {
    const walks: Tile[] = [];
    let at = OBS_TILE.SEAWEED_SPAWN as Tile;
    let pack: number[] = [OBS_ID.SEAWEED];
    const query = (list: typeof SURFACES) => ({
        name: (name: string) => query(list.filter(loc => loc.name === name)),
        within: (radius: number) => query(list.filter(loc => chebyshev(loc.tile, at) <= radius)),
        nearest: () => list[0] ?? null
    });
    const restores = [
        stubProps(Traversal, { walkResilient: async (to: Tile) => { walks.push(to); at = to; return true; } } as never),
        stubProps(Locs, { query: () => query(SURFACES) } as never),
        stubProps(Inventory, {
            countById: (id: number) => pack.filter(held => held === id).length,
            items: () => pack.map(id => ({ id, useOn: async () => { pack = [OBS_ID.SODA_ASH]; return true; } }))
        } as never),
        stubProps(Execution, { delayTicks: async () => true, delayUntil: async (check: () => boolean) => check() } as never)
    ];
    try {
        expect(await cookSeaweed(() => {})).toBe(true);
        expect(pack).toEqual([OBS_ID.SODA_ASH]);
        expect(walks.length).toBe(1);
        expect(chebyshev(walks[0], SURFACES[1].tile)).toBe(1);
    } finally {
        for (const restore of restores.reverse()) restore();
    }
});
