import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { PC_ITEM } from '#/bot/api/ai/quests/defs/plaguecity/areas.js';
import { fillBuckets } from '#/bot/api/ai/quests/defs/plaguecity/east.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

/** A fountain that fills one tick after a use and drops a use sent in the tick it filled; a dry one never fills. */
function fountain(buckets: number, dry = false) {
    const w = { now: 0, empty: buckets, full: 0, uses: 0, fillsAt: -1, filledIn: -1 };
    const tick = () => Math.floor(w.now / 600);
    const pass = (ms: number) => {
        w.now += ms;
        if (w.fillsAt >= 0 && tick() >= w.fillsAt) {
            w.empty--; w.full++; w.filledIn = tick(); w.fillsAt = -1;
        }
    };
    const bucket = {
        id: PC_ITEM.BUCKET.id, count: 1,
        useOn: async () => {
            w.uses++;
            if (!dry && tick() !== w.filledIn) w.fillsAt = tick() + 1;
            return true;
        }
    };
    const query = { name: () => query, within: () => query, nearest: () => ({ name: 'Fountain' }) };
    spyOn(Game, 'tile').mockReturnValue(new Tile(2629, 3311, 0) as never);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true as never);
    spyOn(Traversal, 'walkTo').mockResolvedValue(true as never);
    spyOn(Locs, 'query').mockReturnValue(query as never);
    spyOn(Inventory, 'items').mockImplementation((() => [
        ...Array.from({ length: w.empty }, () => bucket),
        ...Array.from({ length: w.full }, () => ({ id: PC_ITEM.BUCKET_WATER.id, count: 1 }))
    ]) as never);
    spyOn(performance, 'now').mockImplementation(() => w.now);
    spyOn(Execution, 'delayTicks').mockImplementation((async (ticks: number) => { pass(ticks * 600); }) as never);
    spyOn(Execution, 'delayUntil').mockImplementation((async (cond: () => boolean, ms = 0) => {
        const end = w.now + ms;
        while (!cond() && w.now < end) pass(100);
        return cond();
    }) as never);
    return w;
}

test('all four buckets are filled in one visit, without waiting out a use the fountain dropped', async () => {
    const w = fountain(4);
    expect(await fillBuckets(() => {})).toBe(true);
    expect(w.full).toBe(4);
    expect(w.now).toBeLessThan(15_000);
});

test('a fountain that never answers is given up after a few uses', async () => {
    const w = fountain(4, true);
    expect(await fillBuckets(() => {})).toBe(false);
    expect(w.uses).toBeLessThanOrEqual(5);
    expect(w.now).toBeLessThan(12_000);
});
