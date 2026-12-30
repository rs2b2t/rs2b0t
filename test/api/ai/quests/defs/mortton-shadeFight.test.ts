import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { SM_ID, SM_NPC, SM_NPC_ID, SM_STAGE, SM_TILE } from '#/bot/api/ai/quests/defs/mortton/areas.js';
import { huntShade } from '#/bot/api/ai/quests/defs/mortton/shades.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { FightWorld, type Foe } from '../fightWorld.fixture.js';
import { QuestRun } from '../questRun.fixture.js';

const SHADE: Foe = {
    index: 12, id: SM_NPC_ID.SHADOW, name: SM_NPC.SHADOW, hp: 38, hit: 0, tile: SM_TILE.TOWN,
    onDeath: w => w.ground.push({ id: SM_ID.REMAINS, name: 'Loar remains', tile: SM_TILE.TOWN })
};

let world: FightWorld;
let undo: (() => void)[] = [];
beforeEach(() => {
    world = new FightWorld();
    world.tile = SM_TILE.TOWN;
    undo = [world.install(), stubProps(Reachability, { canReach: () => true })];
});
afterEach(() => { for (const restore of undo.reverse()) restore(); });

const looted = (): boolean => world.pack.some(item => item.id === SM_ID.REMAINS);

describe('a shade met on low hitpoints', () => {
    test('is attacked when the only food is too big to fit', async () => {
        world.carry('Shark', 385, 6);
        world.hp = 25;
        world.add(SHADE);
        expect(await huntShade(() => {})).toBe(true);
        expect(looted()).toBe(true);
        expect(world.held('Shark')).toBe(6);
    });

    test('is attacked when there is no food at all', async () => {
        world.hp = 25;
        world.add(SHADE);
        expect(await huntShade(() => {})).toBe(true);
        expect(looted()).toBe(true);
    });

    test('waits for a bite that fits, one action a tick', async () => {
        world.carry('Lobster', 379, 6);
        world.hp = 20;
        world.add({ ...SHADE, hit: 3 });
        expect(await huntShade(() => {})).toBe(true);
        expect(world.ops('eat')[0]!.tick).toBeLessThan(world.ops('attack')[0]!.tick);
        expect(world.dropped).toEqual([]);
    });

    test('falls after the last of the food, on the engine', async () => {
        world.maxHp = 99;
        world.hp = 15;
        world.pack.push(
            { id: SM_ID.COINS, name: 'Coins', count: 30_000 },
            { id: SM_ID.TINDERBOX, name: 'Tinderbox' },
            { id: SM_ID.LOGS, name: 'Logs' },
            { id: SM_ID.SERUM3, name: 'Serum 207 (3)' },
            { id: SM_ID.SERUM3, name: 'Serum 207 (3)' }
        );
        world.carry('Lobster', 379, 1);
        world.add({ ...SHADE, hit: 1 });
        const run = new QuestRun(world, { id: 'mortton', progress: () => ({ stage: SM_STAGE.KILL_SHADES, flags: new Set() }) });
        undo.push(run.install());
        await run.until(looted);
        expect(run.troubles).toEqual([]);
        expect(looted()).toBe(true);
        expect(world.held('Lobster')).toBe(0);
    });
});
