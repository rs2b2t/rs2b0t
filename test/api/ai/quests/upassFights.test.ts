import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { crossTheTemple, killPaladin } from '#/bot/api/ai/quests/defs/upass/area2.js';
import { UP_ITEM, UP_LOC, UP_NPC, UP_TILE, type UpassItem } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { killDemon, killKalrag, openIbanDoor } from '#/bot/api/ai/quests/defs/upass/doll.js';
import { UP_FLAG, UP_STAGE } from '#/bot/api/ai/quests/defs/upass/journal.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { stubProps } from '../../../lib/stubSingletons.js';
import { FightWorld, type Foe } from './fightWorld.fixture.js';
import { QuestRun } from './questRun.fixture.js';

const log = (): void => {};

let world: FightWorld;
let undo: (() => void)[] = [];
beforeEach(() => {
    world = new FightWorld();
    world.tile = UP_TILE.PALADINS;
    undo = [world.install()];
});
afterEach(() => { for (const restore of undo.reverse()) restore(); });

/** The pass on the real engine. */
function pass(stage: number, flags: () => string[] = () => []): QuestRun {
    const run = new QuestRun(world, { id: 'upass', progress: () => ({ stage, flags: new Set(flags()) }) });
    undo.push(run.install());
    return run;
}

const drops = (...items: UpassItem[]) => (w: FightWorld): void => {
    for (const item of items) w.ground.push({ id: item.id, name: item.name, tile: w.tile });
};
const give = (item: UpassItem): void => { world.pack.push({ id: item.id, name: item.name }); };
const holds = (item: UpassItem): boolean => world.pack.some(held => held.id === item.id);

const JERRO: Foe = { index: 1, id: UP_NPC.PALADIN_JERRO, name: 'Sir Jerro', hp: 57, hit: 0, rate: 5, tile: UP_TILE.PALADINS, onDeath: drops(UP_ITEM.BADGE_JERRO) };
const CARL: Foe = { index: 2, id: UP_NPC.PALADIN_CARL, name: 'Sir Carl', hp: 57, hit: 0, rate: 5, tile: UP_TILE.PALADINS.translate(2, 0), onDeath: drops(UP_ITEM.BADGE_CARL) };
const HARRY: Foe = { index: 3, id: UP_NPC.PALADIN_HARRY, name: 'Sir Harry', hp: 57, hit: 0, rate: 5, tile: UP_TILE.PALADINS.translate(4, 0), onDeath: drops(UP_ITEM.BADGE_HARRY) };

describe('the paladins', () => {
    test('are fought with food, one action a tick', async () => {
        world.carry('Lobster', 379, 6);
        world.ours = 1;
        world.add({ ...JERRO, hit: 2 });
        await killPaladin(log);
        expect(holds(UP_ITEM.BADGE_JERRO)).toBe(true);
        expect(world.held('Lobster')).toBeLessThan(6);
        expect(world.dropped).toEqual([]);
    });

    test('are fought past three minutes while they still take damage', async () => {
        world.ours = 1;
        world.add({ ...JERRO, hp: 120 });
        await killPaladin(log);
        expect(world.now).toBeGreaterThan(300);
        expect(holds(UP_ITEM.BADGE_JERRO)).toBe(true);
    });

    test('a wounded one is stayed on through two minutes of misses', async () => {
        world.ours = tick => tick < 20 || tick > 220 ? 3 : 0;
        world.add(JERRO);
        world.add(CARL);
        await killPaladin(log);
        expect(holds(UP_ITEM.BADGE_JERRO)).toBe(true);
        expect(world.ops('attack').map(op => op.op)).not.toContain('attack Sir Carl');
    });

    test('one that refuses the attack is passed over for the others before the walk off the shelf', async () => {
        world.add({ ...JERRO, refuses: true });
        world.add(CARL);
        world.add(HARRY);
        await crossTheTemple(log);
        expect(world.ops('take').filter(op => op.tick < world.walks[0]!.tick)).toHaveLength(2);
    });

    test('one passed over is tried again on the next round', async () => {
        world.add({ ...JERRO, refuses: true });
        world.onTick = w => { if (w.now === 300) w.foe(JERRO.id)!.refuses = false; };
        await crossTheTemple(log);
        expect(holds(UP_ITEM.BADGE_JERRO)).toBe(true);
    });

    test('one whose crest is already in the pack is left alone', async () => {
        give(UP_ITEM.BADGE_JERRO);
        world.add(JERRO);
        world.add(CARL);
        await killPaladin(log);
        expect(world.ops('attack').map(op => op.op)).not.toContain('attack Sir Jerro');
        expect(holds(UP_ITEM.BADGE_CARL)).toBe(true);
    });

    // Why: the pass has no bank and no way out, so a fight broken off there only ends the run.
    test('all three fall with the food long gone, and the engine goes on through the doors', async () => {
        world.hp = world.maxHp = 43;
        world.carry('Lobster', 379, 1);
        for (const foe of [JERRO, CARL, HARRY]) world.add({ ...foe, hit: 1 });
        const fed = new Set<number>();
        world.locs = [{
            id: UP_LOC.BLOODWELL, name: 'Well', op: 'Search', tile: UP_TILE.BLOODWELL,
            use: (w, id) => { if (id !== undefined) { fed.add(id); w.pack = w.pack.filter(item => item.id !== id); } }
        }, {
            id: UP_LOC.TEMPLE_DOOR_L, name: 'Door', op: 'Open', tile: UP_TILE.TEMPLE_DOOR,
            use: w => { if (fed.size === 3) w.tile = UP_TILE.MAIN_LANDING; }
        }];
        const run = pass(UP_STAGE.KILLED_UNICORN);
        await run.until(() => world.tile.level === 1);
        expect(run.troubles).toEqual([]);
        expect(fed.size).toBe(3);
        expect(world.held('Lobster')).toBe(0);
        expect(world.hp).toBeLessThan(16);
    });

    test('are left for a random event without a trip to the well', async () => {
        world.add(JERRO);
        world.event = () => world.now >= 10;
        expect(await crossTheTemple(log)).toBe(false);
        expect(world.now).toBeLessThan(15);
        expect(world.walks).toEqual([]);
    });
});

describe('Kalrag and the demons', () => {
    const kalrag: Foe = { index: 5, id: UP_NPC.KALRAG, name: 'Kalrag', hp: 78, hit: 3, tile: UP_TILE.KALRAG };
    const doomion: Foe = { index: 6, id: UP_NPC.DOOMION, name: 'Doomion', hp: 87, hit: 3, tile: UP_TILE.DOOMION, onDeath: drops(UP_ITEM.AMULET_DOOMION) };

    test('Kalrag is fought with food, one action a tick', async () => {
        world.tile = UP_TILE.KALRAG;
        give(UP_ITEM.DOLL);
        world.carry('Lobster', 379, 8);
        world.add(kalrag);
        expect(await killKalrag(log)).toBe(true);
        expect(world.held('Lobster')).toBeLessThan(8);
        expect(world.dropped).toEqual([]);
    });

    test('Kalrag stepping out of view for two ticks does not end the fight', async () => {
        world.tile = UP_TILE.KALRAG;
        give(UP_ITEM.DOLL);
        world.add({ ...kalrag, hit: 0 });
        world.onTick = w => {
            const foe = w.foe(UP_NPC.KALRAG);
            if (foe) foe.tile = w.now === 30 || w.now === 31 ? UP_TILE.KALRAG.translate(-40, 0) : UP_TILE.KALRAG;
        };
        expect(await killKalrag(log)).toBe(true);
        expect(world.foe(UP_NPC.KALRAG)).toBeUndefined();
    });

    test('a demon is fought with food and its amulet taken', async () => {
        world.tile = UP_TILE.DOOMION;
        world.carry('Lobster', 379, 8);
        world.add(doomion);
        expect(await killDemon(log)).toBe(true);
        expect(holds(UP_ITEM.AMULET_DOOMION)).toBe(true);
    });

    test('Kalrag falls after the last of the food, on the engine', async () => {
        world.tile = UP_TILE.KALRAG;
        world.hp = world.maxHp = 45;
        give(UP_ITEM.DOLL);
        world.carry('Lobster', 379, 1);
        world.add({ ...kalrag, hit: 2 });
        const dead = (): boolean => world.foe(UP_NPC.KALRAG) === undefined;
        const run = pass(UP_STAGE.FOUND_DOLL, () => [UP_FLAG.ASHES_ON_DOLL, ...(dead() ? [UP_FLAG.BLOOD_ON_DOLL] : [])]);
        await run.until(dead);
        expect(run.troubles).toEqual([]);
        expect(world.held('Lobster')).toBe(0);
        expect(world.hp).toBeLessThan(18);
    });

    test('a demon met hurt and without food is still beaten, on the engine', async () => {
        world.tile = UP_TILE.DOOMION;
        world.maxHp = 50;
        world.hp = 30;
        give(UP_ITEM.DOLL);
        world.add({ ...doomion, hit: 1, aggressive: true });
        const run = pass(UP_STAGE.FOUND_DOLL, () => [UP_FLAG.ASHES_ON_DOLL, UP_FLAG.BLOOD_ON_DOLL, UP_FLAG.DOVE_ON_DOLL]);
        await run.until(() => holds(UP_ITEM.AMULET_DOOMION));
        expect(run.troubles).toEqual([]);
        expect(holds(UP_ITEM.AMULET_DOOMION)).toBe(true);
    });
});

describe('the disciples', () => {
    const disciple = (index: number, over: Partial<Foe> = {}): Foe => ({
        index, id: UP_NPC.DISCIPLE, name: 'Iban disciple', hp: 20, hit: 3, tile: UP_TILE.DISCIPLE, onDeath: drops(UP_ITEM.ZAM_TOP, UP_ITEM.ZAM_BOTTOM), ...over
    });
    const robed = (): boolean => holds(UP_ITEM.ZAM_TOP) && holds(UP_ITEM.ZAM_BOTTOM);
    beforeEach(() => {
        world.tile = UP_TILE.DISCIPLE;
        undo.push(stubProps(Reachability, { canReach: () => true }), stubProps(reader, { equipment: () => [] }));
    });

    test('are fought with food', async () => {
        world.carry('Lobster', 379, 6);
        world.ours = 1;
        world.add(disciple(20));
        await openIbanDoor(log);
        expect(robed()).toBe(true);
        expect(world.held('Lobster')).toBeLessThan(6);
        expect(world.dropped).toEqual([]);
    });

    test('one behind a wall is passed over for the next', async () => {
        world.add(disciple(20, { refuses: true }));
        world.add(disciple(21, { hit: 0, tile: UP_TILE.DISCIPLE.translate(3, 0) }));
        await openIbanDoor(log);
        expect(robed()).toBe(true);
    });

    test('one is fought down to the last hitpoints without food, on the engine', async () => {
        world.hp = 9;
        give(UP_ITEM.DOLL);
        world.add(disciple(20, { hit: 1 }));
        const run = pass(UP_STAGE.FOUND_DOLL, () => [UP_FLAG.DOLL_COMPLETE]);
        await run.until(robed);
        expect(run.troubles).toEqual([]);
        expect(robed()).toBe(true);
        expect(world.hp).toBeLessThan(5);
    });
});
