import { afterEach, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../lib/stubSingletons.js';

const restores: (() => void)[] = [];
afterEach(() => { for (const undo of restores.splice(0).reverse()) undo(); });

const tiles = Array.from({ length: 24 }, (_, dx) => ({ x: 3200 + dx, z: 3200, level: 0 }));

/** A server that holds the player until `freeAt`, and a client whose map flag it clears for every click it refuses. */
function walk(freeAt: number, refuses = true) {
    let tick = 0;
    let at = 0;
    let to: number | null = null;
    const clicks: number[] = [];
    restores.push(
        stubProps(reader, {
            worldTile: () => tiles[at]!,
            inCombat: () => false,
            mapFlag: () => (to === null ? null : tiles[to]!),
            toLocal: (x: number, z: number) => ({ lx: x - tiles[0]!.x, lz: z - tiles[0]!.z }),
            collisionFlags: (lx: number, lz: number) => (lz === 0 && lx >= 0 && lx < tiles.length ? 0 : null)
        }),
        stubProps(Input, { walk: (lx: number) => {
            clicks.push(tick);
            to = lx;
            return true;
        } }),
        stubProps(Execution, { delayTicks: async (n: number) => {
            for (let i = 0; i < n; i++) {
                tick++;
                if (to === null) continue;
                if (tick <= freeAt) {
                    if (refuses) to = null;
                } else {
                    at = Math.min(at + 1, to);
                    if (at === to) to = null;
                }
            }
        } })
    );
    return { early: () => clicks.filter(t => t <= 3), run: () => WalkExecutor['followPath'](tiles, tiles.at(-1)!, 0, performance.now() + 1000, () => {}) };
}

test('a walk click the server refuses is sent again at the next look', async () => {
    const { early, run } = walk(1);
    expect(await run()).toBe('arrived');
    expect(early()).toEqual([0, 2]);
});

test('a click whose flag still stands is left alone', async () => {
    const { early, run } = walk(3, false);
    expect(await run()).toBe('arrived');
    expect(early()).toEqual([0]);
});
