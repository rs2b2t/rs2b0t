import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { castAt, waitForCatch, type CastEnd } from '#/bot/api/ai/quests/exec/fishing.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import Tile from '#/bot/geometry/Tile.js';
import { FishingWorld } from '../fishing.fixture.js';

const SPOT = new Tile(1, 0, 0);
const WINDOW_MS = 30_000;
const WINDOW_TICKS = WINDOW_MS / 600;

let world: FishingWorld;

beforeEach(() => {
    world = new FishingWorld();
    world.spots = [{ index: 4, id: 322, tile: SPOT, ops: ['Net', null, 'Harpoon'] }];
});
afterEach(() => world.restore());

async function fishOnce(readsCast = true): Promise<{ end: CastEnd; ticks: number }> {
    const from = world.tick;
    const before = world.pack.length;
    const cast = await castAt(Npcs.all()[0]!, 'Net');
    const end = await waitForCatch(cast!, () => world.pack.length > before, WINDOW_MS, readsCast);
    return { end, ticks: world.tick - from };
}

describe('the shared fishing wait', () => {
    test('a refused click is no cast', async () => {
        world.accepts = false;
        expect(await castAt(Npcs.all()[0]!, 'Net')).toBeNull();
    });

    test('ends when the pack grows', async () => {
        world.says('You cast out your net...');
        world.catches(353, 'Raw mackerel', 12);
        expect(await fishOnce()).toEqual({ end: 'caught', ticks: 12 });
    });

    test.each(['You cast out your net...', 'You cast out your line...', 'You start Harpooning fish.'])(
        'waits out its window once the server answers "%s"', async line => {
            world.says(line);
            expect(await fishOnce()).toEqual({ end: 'timeout', ticks: WINDOW_TICKS });
        });

    test.each([
        { how: 'moves', change: () => { world.spots[0]!.tile = new Tile(9, 0, 0); } },
        { how: 'turns into a whirlpool', change: () => { world.spots[0]!.id = 406; } },
        { how: 'goes away', change: () => { world.spots = []; } }
    ])('ends as soon as the spot $how', async ({ change }) => {
        world.says('You cast out your net...');
        world.after(10, change);
        expect(await fishOnce()).toEqual({ end: 'moved', ticks: 10 });
    });

    test('ends as soon as a random event is pending', async () => {
        world.says('You cast out your net...');
        world.after(10, () => { world.pending = true; });
        expect(await fishOnce()).toEqual({ end: 'event', ticks: 10 });
    });

    test('gives up on an unanswered click after about four seconds', async () => {
        expect(await fishOnce()).toEqual({ end: 'silent', ticks: 7 });
    });

    test('does not count the walk to the spot as silence', async () => {
        world.here = new Tile(9, 0, 0);
        world.after(10, () => { world.here = new Tile(0, 0, 0); });
        expect(await fishOnce()).toEqual({ end: 'silent', ticks: 17 });
    });

    test('goes back to the full window after three unanswered clicks, until a click is answered', async () => {
        for (let click = 0; click < 3; click++) expect((await fishOnce()).end).toBe('silent');
        expect(await fishOnce()).toEqual({ end: 'timeout', ticks: WINDOW_TICKS });
        world.says('You cast out your net...');
        expect((await fishOnce()).end).toBe('timeout');
        expect((await fishOnce()).end).toBe('silent');
    });

    test('a catch answers a click whose line was never seen', async () => {
        const cast = await castAt(Npcs.all()[0]!, 'Net');
        world.catches(353, 'Raw mackerel', 5);
        expect(await waitForCatch(cast!, () => world.pack.length > 0, WINDOW_MS)).toBe('caught');
        expect(await waitForCatch(cast!, () => world.pack.length > 1, WINDOW_MS)).toBe('timeout');
    });

    test('a caller that does not read the cast line only watches the spot', async () => {
        expect(await fishOnce(false)).toEqual({ end: 'timeout', ticks: WINDOW_TICKS });
        world.after(3, () => { world.spots[0]!.tile = new Tile(9, 0, 0); });
        expect(await fishOnce(false)).toEqual({ end: 'moved', ticks: 3 });
    });
});
