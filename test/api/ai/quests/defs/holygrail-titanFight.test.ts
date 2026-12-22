import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { GRAIL_TILE, ITEM, TITAN_ID } from '#/bot/api/ai/quests/defs/holygrail/areas.js';
import { GRAIL_STAGE } from '#/bot/api/ai/quests/defs/holygrail/index.js';
import { realmLeg } from '#/bot/api/ai/quests/defs/holygrail/legs.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Game } from '#/bot/api/game/Game.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { FightWorld, type Foe } from '../fightWorld.fixture.js';
import { QuestRun } from '../questRun.fixture.js';

// The win is a teleport past him.
const TITAN: Foe = {
    index: 4, id: TITAN_ID, name: 'Black Knight Titan', hp: 40, hit: 0, tile: GRAIL_TILE.TITAN_WEST.translate(1, 0),
    onDeath: w => { w.tile = GRAIL_TILE.TITAN_WEST; }
};

let world: FightWorld;
let undo: (() => void)[] = [];
beforeEach(() => {
    world = new FightWorld();
    world.tile = GRAIL_TILE.TITAN_STAND;
    undo = [world.install(), stubProps(Game, { setCombatStyle: () => true }), stubProps(Equipment, { contains: name => name === ITEM.EXCALIBUR })];
});
afterEach(() => { for (const restore of undo.reverse()) restore(); });

const past = (): boolean => GRAIL_TILE.TITAN_WEST.equals(world.tile);

describe('the titan met on low hitpoints', () => {
    test('is attacked when the only food is too big to fit', async () => {
        world.carry('Shark', 385, 6);
        world.hp = 24;
        world.add(TITAN);
        expect(await realmLeg(() => {})).toBe(true);
        expect(past()).toBe(true);
        expect(world.held('Shark')).toBe(6);
    });

    test('is attacked when there is no food at all', async () => {
        world.hp = 24;
        world.add(TITAN);
        expect(await realmLeg(() => {})).toBe(true);
        expect(past()).toBe(true);
    });

    test('waits for a bite that fits, one action a tick', async () => {
        world.carry('Lobster', 379, 6);
        world.hp = 20;
        world.add({ ...TITAN, hit: 3 });
        expect(await realmLeg(() => {})).toBe(true);
        expect(world.ops('eat')[0]!.tick).toBeLessThan(world.ops('attack')[0]!.tick);
        expect(world.dropped).toEqual([]);
    });

    test('falls after the last of the food, on the engine', async () => {
        world.maxHp = 99;
        world.hp = 20;
        world.ours = 6;
        world.carry('Lobster', 379, 1);
        world.add({ ...TITAN, hp: 142, hit: 1 });
        const run = new QuestRun(world, {
            id: 'grail',
            progress: () => ({ stage: GRAIL_STAGE.SPOKEN_CRONE, flags: new Set() }),
            worn: [{ id: 35, name: ITEM.EXCALIBUR }]
        });
        undo.push(run.install());
        await run.until(past);
        expect(run.troubles).toEqual([]);
        expect(past()).toBe(true);
        expect(world.held('Lobster')).toBe(0);
    });
});
