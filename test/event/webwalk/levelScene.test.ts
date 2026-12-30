import { afterEach, expect, test } from 'bun:test';
import { reader, type LocSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { resolvePathFollowConfig } from '#/bot/event/webwalk/pathFollowPolicy.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../lib/stubSingletons.js';

const restores: (() => void)[] = [];
afterEach(() => { for (const undo of restores.splice(0).reverse()) undo(); });

const bottom = { x: 3200, z: 3200, level: 0 };
const top = { ...bottom, level: 1 };

/** Climb a staircase whose upper scene the client shows `buildMs` after the landing; the time from the landing to the walker going on. */
async function climb(buildMs: number, stairsOnScene: boolean): Promise<number> {
    let now = 0;
    let landed: number | null = null;
    const shown = () => landed === null || now >= landed + buildMs;
    const stair = (): LocSnapshot => ({
        typecode: 1, id: 1738, name: 'Staircase', width: 1, ops: ['Climb-up'], distance: 1,
        tile: { x: 3201, z: 3200, level: landed === null ? 0 : 1 }
    });
    restores.push(
        stubProps(reader, {
            ingame: () => true,
            sceneState: () => (shown() ? 2 : 1),
            worldTile: () => (landed === null ? bottom : top),
            toLocal: () => ({ lx: 50, lz: 50 }),
            locs: () => (shown() ? [stair()] : [])
        }),
        stubProps(Input, { interactLoc: () => {
            landed = now;
            return true;
        } }),
        stubProps(Execution, {
            delay: async (ms: number) => { now += ms; },
            delayTicks: async (n: number) => { now += n * 600; },
            delayUntil: async (cond: () => boolean, timeoutMs = 0) => {
                const end = now + timeoutMs;
                while (!cond() && now < end) now += 20;
                return cond();
            }
        })
    );
    WalkExecutor['pathFollow'] = resolvePathFollowConfig({ stairsOnScene });
    restores.push(() => { WalkExecutor['pathFollow'] = resolvePathFollowConfig(); });
    const transport = { locName: 'Staircase', action: 'Climb-up', locX: 3201, locZ: 3200, locId: 1738, toLevel: 1 };
    expect(await WalkExecutor['handleTransport'](bottom, { ...top, transport }, () => {})).toBe(true);
    return now - landed!;
}

test('with stairsOnScene a walk goes on as soon as the new level is there', async () => {
    expect(await climb(0, true)).toBeLessThan(300);
    for (const undo of restores.splice(0).reverse()) undo();
    const slow = await climb(700, true);
    expect(slow).toBeGreaterThanOrEqual(700);
    expect(slow).toBeLessThan(800);
});

test('a scene that never shows is waited for no longer than before', async () => {
    expect(await climb(60_000, true)).toBeLessThanOrEqual(1300);
});

test('other walks keep the two ticks', async () => {
    expect(await climb(0, false)).toBe(1200);
});
