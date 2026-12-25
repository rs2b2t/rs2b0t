import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { ITEM, TILE } from '#/bot/api/ai/quests/defs/trollstronghold/areas.js';
import { attackable, fight } from '#/bot/api/ai/quests/defs/trollstronghold/combat.js';
import { TROLL_STAGE } from '#/bot/api/ai/quests/defs/trollstronghold/journal.js';
import { setQuestPrayer } from '#/bot/api/ai/quests/prayer.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { FightWorld } from '../fightWorld.fixture.js';
import { QuestRun } from '../questRun.fixture.js';

const GENERAL = 1115;

let world: FightWorld;
let undo: (() => void)[] = [];
beforeEach(() => {
    world = new FightWorld();
    undo = [world.install()];
});
afterEach(() => { for (const restore of undo.reverse()) restore(); });

const fightGeneral = (): Promise<boolean> => fight({
    what: 'Troll general',
    target: () => attackable('Troll general', 14),
    won: () => world.foe(GENERAL) === undefined,
    protect: 'melee',
    guard: 200
}, () => {});

describe('a hurt account in the shared fight loop', () => {
    test('attacks when the only food is too big to fit', async () => {
        world.carry('Shark', 385, 6);
        world.hp = 25;
        world.add({ index: 3, id: GENERAL, name: 'Troll general', hp: 40, hit: 0 });
        expect(await fightGeneral()).toBe(true);
        expect(world.held('Shark')).toBe(6);
    });

    test('attacks when there is no food at all', async () => {
        world.hp = 25;
        world.add({ index: 3, id: GENERAL, name: 'Troll general', hp: 40, hit: 0 });
        expect(await fightGeneral()).toBe(true);
    });

    test('eats before it attacks when the food fits, one action a tick', async () => {
        world.carry('Lobster', 379, 6);
        world.hp = 20;
        world.add({ index: 3, id: GENERAL, name: 'Troll general', hp: 40, hit: 4 });
        expect(await fightGeneral()).toBe(true);
        expect(world.ops('eat')[0]!.tick).toBeLessThan(world.ops('attack')[0]!.tick);
        expect(world.dropped).toEqual([]);
    });

    test('a dose the upkeep drinks gets a tick of its own', async () => {
        setQuestPrayer({ protect: 'melee' }, null);
        world.carry('Shark', 385, 6);
        world.carry('Prayer potion(1)', 143, 1);
        world.hp = 25;
        world.prayerLevel = 43;
        world.points = 23;
        world.add({ index: 3, id: GENERAL, name: 'Troll general', hp: 40, hit: 1, aggressive: true });
        // Already in combat, so the dose and the first Attack click fall due in the same pass.
        await Execution.delayTicks(4);
        expect(await fightGeneral()).toBe(true);
        expect(world.ops('drink')[0]!.tick).toBeLessThan(world.ops('attack')[0]!.tick);
        expect(world.held('Prayer potion(1)')).toBe(0);
        expect(world.dropped).toEqual([]);
    });
});

test('Dad is fought to the end after the last of the food, on the engine', async () => {
    const DAD = 1125;
    world.tile = TILE.DAD;
    world.carry('Lobster', 379, 4);
    world.add({ index: 5, id: DAD, name: 'Dad', hp: 120, hit: 2, tile: TILE.DAD });
    const beaten = (): boolean => world.foe(DAD) === undefined;
    const run = new QuestRun(world, {
        id: 'troll', progress: () => ({ stage: TROLL_STAGE.STARTED, flags: new Set() }), worn: [{ id: 3105, name: ITEM.CLIMBING_BOOTS }]
    });
    undo.push(run.install());
    await run.until(beaten);
    expect(run.troubles).toEqual([]);
    expect(beaten()).toBe(true);
    expect(world.held('Lobster')).toBe(0);
});
