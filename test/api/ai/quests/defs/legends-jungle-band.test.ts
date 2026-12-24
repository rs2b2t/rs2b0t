import { afterEach, expect, spyOn, test } from 'bun:test';

import { LQ_TILE } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { enterJungle, leaveJungle } from '#/bot/api/ai/quests/defs/legends/jungle.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

const spies: { mockRestore: () => void }[] = [];

afterEach(() => {
    for (const spy of spies.splice(0)) {
        spy.mockRestore();
    }
});

/** A band whose plants stand where `plants` says; a chop moves the player 2 tiles only towards a plant straight ahead of it. */
function band(start: Tile, plants: Tile[], reachable: (to: Tile) => boolean): { walks: string[]; chops: number } {
    let at = start;
    const seen = { walks: [] as string[], chops: 0 };
    const locs = plants.map(t => ({
        name: 'Jungle Tree',
        tile: () => t,
        interact: async () => {
            seen.chops++;
            if (t.x === at.x) {
                at = new Tile(at.x, at.z + 2 * Math.sign(t.z - at.z), 0);
            }
            return true;
        }
    }));
    const query = (keep: (l: unknown) => boolean): unknown => ({
        name: () => query(keep),
        action: () => query(keep),
        where: (f: (l: unknown) => boolean) => query(l => keep(l) && f(l)),
        results: () => locs.filter(keep),
        nearest: () => locs.filter(keep)[0] ?? null
    });
    spies.push(
        spyOn(Game, 'tile').mockImplementation(() => at),
        spyOn(Locs, 'query').mockImplementation(() => query(() => true) as ReturnType<typeof Locs.query>),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockImplementation(async cond => !!(await cond())),
        spyOn(Traversal, 'walkResilient').mockImplementation(async to => {
            const target = new Tile(to.x, to.z, 0);
            seen.walks.push(`${to.x},${to.z}`);
            if (!reachable(target)) {
                return false;
            }
            at = target;
            return true;
        })
    );
    return seen;
}

const quiet = (): void => {};
const COLUMN = [new Tile(2816, 2939, 0), new Tile(2816, 2937, 0)];

test('a player whose only plant stands diagonally walks to the column and crosses there', async () => {
    const seen = band(new Tile(2814, 2938, 0), [new Tile(2813, 2937, 0), ...COLUMN], to => to.z === LQ_TILE.JUNGLE_MOUTH.z);
    expect(await enterJungle(quiet)).toBe(true);
    expect(seen.walks).toEqual(['2816,2940']);
    expect(seen.chops).toBe(3);
});

test('the other side of the band is tried when the first has no way', async () => {
    const seen = band(new Tile(2775, 2937, 0), COLUMN, to => to.z === LQ_TILE.JUNGLE_INSIDE.z);
    expect(await leaveJungle(quiet)).toBe(true);
    expect(seen.walks).toEqual(['2816,2936']);

    for (const spy of spies.splice(0)) {
        spy.mockRestore();
    }
    const far = band(new Tile(2775, 2937, 0), COLUMN, to => to.z === LQ_TILE.JUNGLE_INSIDE.z);
    expect(await enterJungle(quiet)).toBe(true);
    expect(far.walks).toEqual(['2816,2940', '2816,2936']);
});
