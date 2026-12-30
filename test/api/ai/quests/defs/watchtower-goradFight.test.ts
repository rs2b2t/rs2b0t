import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { WT_ITEM, WT_LOC, WT_NPC, WT_TILE, watchtowerArea } from '#/bot/api/ai/quests/defs/watchtower/areas.js';
import { WATCHTOWER_STAGE } from '#/bot/api/ai/quests/defs/watchtower/journal.js';
import { forgetGoradTrips, killGorad } from '#/bot/api/ai/quests/defs/watchtower/tribes.js';
import { QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { FightWorld, type Foe } from '../fightWorld.fixture.js';
import { QuestRun } from '../questRun.fixture.js';

const GORAD: Foe = {
    index: 9, id: 856, name: WT_NPC.GORAD, hp: 80, hit: 3, tile: WT_TILE.GORAD, aggressive: true,
    onDeath: w => w.pack.push({ id: WT_ITEM.OGRE_TOOTH.id, name: WT_ITEM.OGRE_TOOTH.name })
};

let world: FightWorld;
let undo: (() => void)[] = [];
beforeEach(() => {
    let talking = false;
    forgetGoradTrips();
    world = new FightWorld();
    world.tile = WT_TILE.GORAD;
    world.locs = [
        { id: WT_LOC.TOBAN_CAVE, name: 'Cave entrance', op: 'Enter', tile: WT_TILE.TOBAN_CAVE, use: w => { w.tile = WT_TILE.GORAD; } },
        { id: WT_LOC.TOBAN_LADDER_DOWN, name: 'Ladder', op: 'Climb-down', tile: WT_TILE.TOBAN_LADDER, use: w => { w.tile = WT_TILE.TOBAN_CAVE; } }
    ];
    undo = [
        world.install(),
        stubProps(Reach, { npcDialog: async () => { talking = true; return 'done'; } }),
        stubProps(ChatDialog, { isOpen: () => talking, canContinue: () => talking, continue: async () => { talking = false; return true; } })
    ];
});
afterEach(() => { for (const restore of undo.reverse()) restore(); });

const hasTooth = (): boolean => world.pack.some(item => item.id === WT_ITEM.OGRE_TOOTH.id);

describe('the fight for the ogre tooth', () => {
    test('is fought with food, one action a tick', async () => {
        world.carry('Lobster', 379, 8);
        world.add(GORAD);
        expect(await killGorad(() => {})).toBe(true);
        expect(hasTooth()).toBe(true);
        expect(world.held('Lobster')).toBeLessThan(8);
        expect(world.dropped).toEqual([]);
    });

    test('is fought under Protect from Melee, which is dropped at the end', async () => {
        world.prayerLevel = 43;
        world.points = 43;
        world.add({ ...GORAD, hit: 7 });
        expect(await killGorad(() => {})).toBe(true);
        expect(world.ops('raise')).toHaveLength(1);
        expect(Prayer.active('Protect from Melee')).toBe(false);
        expect(QuestPrayerState.held).toBeNull();
        expect(world.dropped).toEqual([]);
    });

    test('is left by the ladder when the food runs out and the bank holds more', async () => {
        world.carry('Lobster', 379, 1);
        world.add({ ...GORAD, hit: 7 });
        expect(await killGorad(() => {}, true)).toBe(false);
        expect(watchtowerArea(world.tile)).not.toBe('tobanCamp');
        expect(world.held('Lobster')).toBe(0);
    });

    test('is fought to the end without food when the bank holds none', async () => {
        world.hp = 12;
        world.add({ ...GORAD, hp: 27, hit: 1 });
        expect(await killGorad(() => {})).toBe(true);
        expect(hasTooth()).toBe(true);
    });
});

describe('the tooth on the engine', () => {
    const tribes = (lobsters: number): QuestRun => {
        const run = new QuestRun(world, {
            id: 'itwatchtower',
            progress: () => ({ stage: WATCHTOWER_STAGE.GIVEN_FINGERNAILS, flags: new Set(['helped-og', 'helped-toban', 'spoken-grew']) }),
            bank: [{ id: 379, name: 'Lobster', count: lobsters }]
        });
        undo.push(run.install());
        return run;
    };

    test('food is drawn first, and drawn again once it is gone', async () => {
        world.tile = WT_TILE.TOBAN_CAVE;
        world.ours = 2;
        world.add({ ...GORAD, hit: 7 });
        const run = tribes(100);
        await run.until(hasTooth);
        expect(run.troubles).toEqual([]);
        expect(hasTooth()).toBe(true);
        expect(run.bankTrips).toBeGreaterThan(1);
        expect(run.logs[0]).toContain('withdraw Lobster');
    });

    test('with the last of the food in the pack he is fought to the end', async () => {
        world.tile = WT_TILE.TOBAN_CAVE;
        world.ours = 5;
        world.carry('Lobster', 379, 2);
        world.add(GORAD);
        const run = tribes(0);
        await run.until(hasTooth);
        expect(run.troubles).toEqual([]);
        expect(hasTooth()).toBe(true);
        expect(world.held('Lobster')).toBe(0);
        expect(world.hp).toBeLessThan(14);
        expect(run.bankTrips).toBe(0);
    });

    // Why: each trip changes the pack and the xp, so the engine sees progress in a fight that gets nowhere.
    test('an account he heals back from stops going for food, and three deaths end the quest', async () => {
        world.tile = WT_TILE.TOBAN_CAVE;
        world.respawn = new Tile(3222, 3218, 0);
        world.ours = 1;
        world.onTick = w => { if (watchtowerArea(w.tile) !== 'tobanCamp') w.foe(GORAD.id)!.hp = 80; };
        world.add({ ...GORAD, hit: 7 });
        const run = tribes(1000);
        await run.until(hasTooth);
        expect(world.deaths).toBe(3);
        expect(run.troubles).toHaveLength(1);
        expect(run.troubles[0]).toContain('3 deaths');
        const leaves = run.logs.filter(line => line.includes('leaving Gorad for more')).length;
        expect(leaves).toBeLessThanOrEqual(6);
        // The next life begins its trips anew.
        expect(leaves).toBeGreaterThan(3);
        expect(run.bank[0]!.count).toBeGreaterThan(850);
    });

    // Why: the engine's recovery finishes the climb, so the account goes to the bank after a failed one too.
    test('a trip counts when the climb out of the fight fails', async () => {
        let climbs = 0;
        world.tile = WT_TILE.TOBAN_CAVE;
        world.respawn = new Tile(3222, 3218, 0);
        world.ours = 1;
        world.locs[1]!.use = w => { if (++climbs % 2 === 0) w.tile = WT_TILE.TOBAN_CAVE; };
        world.onTick = w => { if (watchtowerArea(w.tile) !== 'tobanCamp') w.foe(GORAD.id)!.hp = 80; };
        world.add({ ...GORAD, hit: 2 });
        const run = tribes(1000);
        await run.until(hasTooth);
        expect(world.deaths).toBe(3);
        expect(climbs).toBeGreaterThan(1);
        expect(run.logs.filter(line => line.includes('leaving Gorad for more')).length).toBeLessThanOrEqual(6);
    });
});
