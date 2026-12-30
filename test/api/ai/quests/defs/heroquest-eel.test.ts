import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { HERO_ID, HERO_NPC, HERO_TILE, inDeepDungeon } from '#/bot/api/ai/quests/defs/heroquest/areas.js';
import { fishLavaEel } from '#/bot/api/ai/quests/defs/heroquest/eel.js';
import { Game } from '#/bot/api/game/Game.js';
import Tile from '#/bot/geometry/Tile.js';
import { FishingWorld } from '../fishing.fixture.js';

let world: FishingWorld;

beforeEach(() => {
    world = new FishingWorld();
    world.here = HERO_TILE.LAVA_FISH;
    world.pack = [{ id: HERO_ID.OILY_ROD, name: 'Oily fishing rod' }, { id: HERO_ID.FISHING_BAIT, name: 'Fishing bait' }];
    world.spots = [{ index: 4, id: HERO_NPC.LAVA_FISH, tile: new Tile(2891, 9766, 0), ops: ['Bait'] }];
});
afterEach(() => world.restore());

const clickTicks = (): number[] => world.clicks.map(click => click.tick);

/** The gate out is not modelled, so only what happened at the lava counts. */
async function fish(): Promise<void> {
    expect(inDeepDungeon(Game.tile())).toBe(true);
    await fishLavaEel(world.log);
}
const landEel = (ticks: number): void => world.catches(HERO_ID.RAW_LAVA_EEL, 'Raw lava eel', ticks);

describe('lava eel fishing', () => {
    test('clicks the lava spot again as soon as it moves', async () => {
        world.onClick = () => {
            if (world.clicks.length === 1) world.after(4, () => { world.spots[0]!.tile = new Tile(2889, 9766, 0); });
            else landEel(6);
        };
        await fish();
        expect(clickTicks()).toEqual([0, 4]);
    });

    test('leaves a quiet cast alone, since a line click is always kept', async () => {
        world.onClick = () => landEel(30);
        await fish();
        expect(clickTicks()).toEqual([0]);
    });

    test('stops at once for a random event', async () => {
        world.onClick = () => world.after(5, () => { world.pending = true; });
        let yielded = -1;
        await fishLavaEel(message => { if (message === 'lava eel: yielding to a random event') yielded = world.tick; });
        expect(clickTicks()).toEqual([0]);
        expect(yielded).toBe(5);
    });

    test('a refused click is tried again until the time limit', async () => {
        world.accepts = false;
        world.after(9, () => { world.accepts = true; });
        world.onClick = () => landEel(6);
        await fish();
        expect(clickTicks()).toEqual([10]);
    });
});
