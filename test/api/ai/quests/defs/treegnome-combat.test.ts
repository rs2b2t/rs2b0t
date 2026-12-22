import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TG_ITEM, TG_TILE } from '#/bot/api/ai/quests/defs/treegnome/areas.js';
import { clearCommander, forgetWarlordTrips, killTheWarlord } from '#/bot/api/ai/quests/defs/treegnome/combat.js';
import { TG_STAGE } from '#/bot/api/ai/quests/defs/treegnome/journal.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import Tile from '#/bot/geometry/Tile.js';
import { FightWorld, type Foe } from '../fightWorld.fixture.js';
import { QuestRun } from '../questRun.fixture.js';

const WARLORD = 477;
const COMMANDER = 478;

let world: FightWorld;
let undo: (() => void)[] = [];
const food = QuestFood.name;

beforeEach(() => {
    world = new FightWorld();
    world.tile = Tile.from(TG_TILE.WARLORD);
    QuestFood.name = 'Lobster';
    forgetWarlordTrips();
    undo = [world.install()];
});

afterEach(() => {
    for (const restore of undo.reverse()) restore();
    QuestFood.name = food;
});

const warlord = (over: Partial<Foe> = {}): Foe => ({
    index: 7, id: WARLORD, name: 'Khazard warlord', hp: 60, hit: 0, tile: Tile.from(TG_TILE.WARLORD),
    onDeath: w => w.pack.push({ id: TG_ITEM.ORBS.id, name: TG_ITEM.ORBS.name }), ...over
});

describe('the warlord fight on low hitpoints', () => {
    test('attacks when the only food is too big to fit', async () => {
        QuestFood.name = 'Shark';
        world.carry('Shark', 385, 6);
        world.hp = 24;
        world.add(warlord());
        expect(await killTheWarlord(() => {})).toBe(true);
        expect(world.held('Shark')).toBe(6);
    });

    test('attacks when there is no food at all', async () => {
        world.hp = 24;
        world.add(warlord());
        expect(await killTheWarlord(() => {})).toBe(true);
    });

    test('eats before it attacks when the food fits, one action a tick', async () => {
        world.carry('Lobster', 379, 6);
        world.hp = 20;
        world.add(warlord({ hit: 3 }));
        expect(await killTheWarlord(() => {})).toBe(true);
        expect(world.ops('eat')[0]!.tick).toBeLessThan(world.ops('attack')[0]!.tick);
        expect(world.dropped).toEqual([]);
    });
});

describe('the warlord fight once the food is gone', () => {
    test('leaves before two of his hits can kill, while the bank holds more', async () => {
        world.carry('Lobster', 379, 2);
        world.add(warlord({ hp: 170, hit: 9 }));
        const lines: string[] = [];
        expect(await killTheWarlord(line => lines.push(line), true)).toBe(false);
        expect(world.held('Lobster')).toBe(0);
        expect(world.hp).toBeGreaterThan(0);
        expect(world.foe(WARLORD)!.hp).toBeLessThan(170);
        expect(lines.at(-1)).toContain('out of food');
    });

    test('a fight begun without food is fought out', async () => {
        world.hp = 24;
        world.add(warlord({ hit: 1 }));
        expect(await killTheWarlord(() => {})).toBe(true);
        expect(world.hp).toBeLessThan(18);
    });

    test('is fought out when the bank holds none', async () => {
        world.carry('Lobster', 379, 1);
        world.hp = 12;
        world.add(warlord({ hit: 1 }));
        expect(await killTheWarlord(() => {})).toBe(true);
        expect(world.held('Lobster')).toBe(0);
        expect(world.hp).toBeLessThan(18);
    });

    test('stays while Protect from Melee holds', async () => {
        world.prayerLevel = 43;
        world.points = 43;
        world.hp = 16;
        world.carry('Lobster', 379, 1);
        world.maxHp = 27;
        world.add(warlord({ hit: 9 }));
        expect(await killTheWarlord(() => {}, true)).toBe(true);
    });
});

describe('the warlord on the engine', () => {
    const orbs = (): boolean => world.pack.some(item => item.id === TG_ITEM.ORBS.id);
    const hunting = (stage: number, banked: number): QuestRun => {
        const run = new QuestRun(world, {
            id: 'tree', progress: () => ({ stage, flags: new Set() }), bank: [{ id: 379, name: 'Lobster', count: banked }]
        });
        undo.push(run.install());
        return run;
    };
    const hunt = async (stage: number, banked: number): Promise<QuestRun> => {
        const run = hunting(stage, banked);
        await run.until(orbs);
        return run;
    };
    const leaves = (run: QuestRun): number => run.logs.filter(line => line.includes('leaving for the bank')).length;
    const ore = (slots: number): void => { for (let i = 0; i < slots; i++) world.pack.push({ id: 440, name: 'Iron ore' }); };

    for (const [name, stage] of [['the first hunt', TG_STAGE.RETURNED_FIRST_ORB], ['a hunt for lost orbs', TG_STAGE.DEFEATED_WARLORD]] as const) {
        test(`${name} goes back for food each time it runs out`, async () => {
            world.carry('Lobster', 379, 3);
            world.add(warlord({ hp: 170, hit: 6 }));
            const run = await hunt(stage, 100);
            expect(run.troubles).toEqual([]);
            expect(orbs()).toBe(true);
            expect(run.bankTrips).toBeGreaterThan(0);
            expect(run.logs.filter(line => line.includes('leaving for the bank'))).toHaveLength(run.bankTrips);
        });

        test(`${name} is fought to the end on the last of the food`, async () => {
            world.carry('Lobster', 379, 3);
            world.add(warlord({ hp: 90, hit: 2 }));
            const run = await hunt(stage, 0);
            expect(run.troubles).toEqual([]);
            expect(orbs()).toBe(true);
            expect(world.held('Lobster')).toBe(0);
            expect(world.hp).toBeLessThan(18);
            expect(run.logs.join()).not.toContain('leaving for the bank');
        });
    }

    // Why: each trip changes the pack and the xp, so the engine sees progress in a fight that gets nowhere.
    test('an account he heals back from stops going for food, and three deaths end the quest', async () => {
        world.ours = 1;
        world.respawn = new Tile(3222, 3218, 0);
        world.onTick = w => { if (w.tile.distanceTo(TG_TILE.WARLORD) > 20) w.foe(WARLORD)!.hp = 170; };
        world.carry('Lobster', 379, 8);
        world.add(warlord({ hp: 170, hit: 6 }));
        const run = await hunt(TG_STAGE.RETURNED_FIRST_ORB, 1000);
        expect(world.deaths).toBe(3);
        expect(run.troubles).toHaveLength(1);
        expect(run.troubles[0]).toContain('3 deaths');
        // In each life the food float, then two trips that win nothing.
        expect(run.bankTrips).toBeLessThanOrEqual(9);
        expect(leaves(run)).toBeLessThanOrEqual(6);
        // The next life begins its trips anew.
        expect(leaves(run)).toBeGreaterThan(2);
        expect(run.logs.join()).toContain('no longer pays');
    });

    test('one trip that wins nothing does not end the trips', async () => {
        const left: number[] = [];
        let near = true;
        world.onTick = w => {
            const foe = w.foe(WARLORD);
            const isNear = w.tile.distanceTo(TG_TILE.WARLORD) <= 20;
            if (foe && near && !isNear) {
                left.push(foe.hp);
                if (left.length === 1) foe.hp = 170;
            }
            near = isNear;
        };
        world.carry('Lobster', 379, 8);
        world.add(warlord({ hp: 170, hit: 6 }));
        const run = await hunt(TG_STAGE.RETURNED_FIRST_ORB, 100);
        expect(left[1]).toBeGreaterThanOrEqual(left[0]!);
        expect(left[2]).toBeLessThan(left[1]!);
        expect(run.troubles).toEqual([]);
        expect(orbs()).toBe(true);
    });

    test('is not left while he is dying', async () => {
        world.hp = 10;
        world.add(warlord({ hp: 170, hit: 1 }));
        world.foe(WARLORD)!.hp = 0;
        expect(await killTheWarlord(() => {}, true)).toBe(true);
    });

    test('a fight that goes too slowly is fought out after 15 trips', async () => {
        world.ours = tick => tick % 5 === 0 ? 1 : 0;
        world.carry('Lobster', 379, 8);
        world.add(warlord({ hp: 170, hit: 6 }));
        const run = hunting(TG_STAGE.RETURNED_FIRST_ORB, 1000);
        await expect(run.until(orbs)).rejects.toThrow('the account died');
        expect(leaves(run)).toBe(15);
    });

    for (const free of [1, 2]) {
        test(`lost orbs are hunted without a trip when ${free} free slot(s) cannot hold the food`, async () => {
            ore(28 - free);
            world.hp = 30;
            world.add(warlord({ hit: 1 }));
            const run = await hunt(TG_STAGE.DEFEATED_WARLORD, 50);
            expect(run.troubles).toEqual([]);
            expect(orbs()).toBe(true);
            expect(world.hp).toBeLessThan(18);
            expect(run.bankTrips).toBe(0);
            expect(leaves(run)).toBe(0);
        });
    }

    test('bank notes in a pack with no room for the food do not hold the first hunt up', async () => {
        world.pack.push({ id: 380, name: 'Lobster', count: 50, noted: true });
        ore(26);
        world.add(warlord({ hit: 1 }));
        const run = await hunt(TG_STAGE.RETURNED_FIRST_ORB, 50);
        expect(run.troubles).toEqual([]);
        expect(orbs()).toBe(true);
    });

    test('orbs a full pack without food cannot take do not stop the hunt', async () => {
        world.tile = TG_TILE.WARLORD.translate(20, 0);
        world.ground.push({ id: TG_ITEM.ORBS.id, name: TG_ITEM.ORBS.name, tile: world.tile });
        ore(28);
        world.add(warlord({ hit: 1, onDeath: w => { w.pack[0] = { id: TG_ITEM.ORBS.id, name: TG_ITEM.ORBS.name }; } }));
        const run = await hunt(TG_STAGE.DEFEATED_WARLORD, 50);
        expect(run.troubles).toEqual([]);
        expect(world.ops('attack').length).toBeGreaterThan(0);
    });

    test('lost orbs are hunted with the food that five free slots hold', async () => {
        ore(23);
        world.add(warlord({ hit: 1 }));
        const run = await hunt(TG_STAGE.DEFEATED_WARLORD, 50);
        expect(run.troubles).toEqual([]);
        expect(orbs()).toBe(true);
        expect(run.bankTrips).toBe(1);
    });

    for (const [name, away, filler] of [['at its feet', 0, 0], ['ten tiles from his spot', 10, 0], ['beside a full pack', 0, 27]] as const) {
        test(`lost orbs lying ${name} are picked up before any food is fetched`, async () => {
            world.tile = TG_TILE.WARLORD.translate(away, 0);
            world.ground.push({ id: TG_ITEM.ORBS.id, name: TG_ITEM.ORBS.name, tile: world.tile });
            ore(filler);
            world.carry('Lobster', 379, 1);
            world.add(warlord({ hp: 170, hit: 9 }));
            const run = await hunt(TG_STAGE.DEFEATED_WARLORD, 50);
            expect(run.troubles).toEqual([]);
            expect(orbs()).toBe(true);
            expect(run.bankTrips).toBe(0);
            expect(world.ops('attack')).toEqual([]);
        });
    }

    test('bank notes of the food do not count as food', async () => {
        world.pack.push({ id: 380, name: 'Lobster', count: 50, noted: true });
        world.hp = 18;
        world.add(warlord({ hp: 170, hit: 6 }));
        const run = await hunt(TG_STAGE.RETURNED_FIRST_ORB, 50);
        expect(run.troubles).toEqual([]);
        expect(orbs()).toBe(true);
        expect(run.logs.find(line => line.includes('withdraw Lobster'))).toBeDefined();
        expect(leaves(run)).toBe(run.bankTrips - 1);
    });
});

test('the commander has no bank behind him, so that fight runs on without food', async () => {
    world.hp = 28;
    world.carry('Lobster', 379, 1);
    world.add({ index: 8, id: COMMANDER, name: 'Khazard commander', hp: 22, hit: 4, tile: world.tile });
    expect(await clearCommander(() => {})).toBe(true);
    expect(world.held('Lobster')).toBe(0);
    expect(world.hp).toBeLessThanOrEqual(10);
});
