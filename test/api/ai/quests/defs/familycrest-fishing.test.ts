import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { sourceCalebFish } from '#/bot/api/ai/quests/defs/familycrest/fish.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import Tile from '#/bot/geometry/Tile.js';
import { FishingWorld } from '../fishing.fixture.js';

const NET_SPOT = 322;
const RAW_BASS = 363;
const CAST = 'You cast out your net...';

let world: FishingWorld;

beforeEach(() => {
    world = new FishingWorld();
    world.pack = [{ id: 305, name: 'Big fishing net' }];
    world.spots = [{ index: 4, id: NET_SPOT, tile: new Tile(2846, 3431, 0), ops: ['Net', null, 'Harpoon'] }];
});
afterEach(() => world.restore());

function catchBass(): Promise<boolean> {
    const snap = { inv: new Map([['big fishing net', 1]]), invIds: new Map(), bank: new Map(), bankIds: new Map(), bankKnown: true, freeSlots: 27 };
    const step = sourceCalebFish(snap as unknown as QuestSnapshot, [{ id: 365, name: 'Bass' }], 83, 83);
    if (step.kind !== 'custom' || step.name !== 'catch Bass for Caleb') throw new Error(`expected the fishing step, got ${step.kind}`);
    return step.run(world.log);
}
const clickTicks = (): number[] => world.clicks.map(click => click.tick);

describe('fishing for Caleb', () => {
    test('clicks the spot again as soon as it moves', async () => {
        world.onClick = () => {
            world.says(CAST);
            if (world.clicks.length === 1) world.after(10, () => { world.spots[0]!.tile = new Tile(2850, 3431, 0); });
            else world.catches(RAW_BASS, 'Raw bass', 5);
        };
        expect(await catchBass()).toBe(true);
        expect(clickTicks()).toEqual([0, 10]);
    });

    test('clicks again after about four seconds when the server does not answer', async () => {
        world.onClick = () => {
            if (world.clicks.length === 1) return;
            world.says(CAST);
            world.catches(RAW_BASS, 'Raw bass', 5);
        };
        expect(await catchBass()).toBe(true);
        expect(clickTicks()).toEqual([0, 7]);
    });

    test('leaves an answered cast alone for the whole window', async () => {
        world.onClick = () => world.says(CAST);
        expect(await catchBass()).toBe(false);
        expect(clickTicks()).toEqual([0]);
        expect(world.tick).toBe(50);
    });

    test('keeps the first cast through unwanted catches until the wanted fish is held', async () => {
        world.onClick = () => {
            world.says(CAST);
            world.catches(353, 'Raw mackerel', 10);
            world.catches(341, 'Raw cod', 40);
            world.catches(RAW_BASS, 'Raw bass', 80);
        };
        expect(await catchBass()).toBe(true);
        expect(clickTicks()).toEqual([0]);
        expect(world.pack.map(item => item.id)).toEqual([305, 353, 341, RAW_BASS]);
    });

    test('hands back once unwanted catches leave too little room', async () => {
        world.onClick = () => {
            world.says(CAST);
            for (let fish = 1; fish <= 27; fish++) world.catches(353, 'Raw mackerel', fish * 10);
        };
        expect(await catchBass()).toBe(true);
        expect(world.pack).toHaveLength(25);
        expect(clickTicks()).toEqual([0]);
    });

    test('hands back when a level-up box follows a catch', async () => {
        world.onClick = () => {
            world.says(CAST);
            world.catches(353, 'Raw mackerel', 10);
            world.after(11, () => { world.dialog = true; });
        };
        expect(await catchBass()).toBe(true);
        expect(world.tick).toBe(11);
    });

    test('returns at once for a random event', async () => {
        world.onClick = () => {
            world.says(CAST);
            world.after(6, () => { world.pending = true; });
        };
        expect(await catchBass()).toBe(false);
        expect(world.tick).toBe(6);
    });

    test('never clicks a spot that turned into a whirlpool', async () => {
        world.onClick = () => {
            world.says(CAST);
            world.after(6, () => { world.spots[0]!.id = 406; });
        };
        expect(await catchBass()).toBe(false);
        expect(clickTicks()).toEqual([0]);
        expect(world.tick).toBe(6);
    });

    test('a server with another cast line costs three early clicks and then the usual window', async () => {
        world.onClick = () => world.says('You drop the net in.');
        expect(await catchBass()).toBe(false);
        expect(clickTicks()).toEqual([0, 7, 14, 21]);
        expect(world.tick).toBe(71);
        expect(await catchBass()).toBe(false);
        expect(clickTicks()).toEqual([0, 7, 14, 21, 71]);
        expect(world.tick).toBe(121);
    });
});
