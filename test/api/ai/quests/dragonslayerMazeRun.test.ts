import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';

import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { DS_ID } from '#/bot/api/ai/quests/defs/dragonslayer/areas.js';
import { MAZE_NPC, MazeRun } from '#/bot/api/ai/quests/defs/dragonslayer/maze.js';
import type { FightStep } from '#/bot/api/ai/quests/engine/types.js';
import * as fightExec from '#/bot/api/ai/quests/exec/fight.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { stubProps } from '../../../lib/stubSingletons.js';

let here: WorldTile;
let keys: Set<number>;
let walks: WorldTile[];
let fights: FightStep[];
let restore: (() => void)[];

beforeEach(() => {
    here = { x: 3069, z: 3518, level: 0 };
    keys = new Set([DS_ID.MAZE_KEY]);
    walks = [];
    fights = [];
    const fight = spyOn(fightExec, 'runFightStep').mockImplementation(async step => { fights.push(step); return false; });
    restore = [
        () => fight.mockRestore(),
        stubProps(reader, {
            worldTile: () => here,
            bankComId: () => -1,
            inventory: () => [...keys].map((id, slot) => ({ id, slot, name: 'Key', count: 1, ops: [], comId: 3214 })),
            groundItems: () => [],
            locs: () => [{ typecode: 0, id: 1535, name: 'Door', tile: here, distance: 1, ops: ['Open'] }],
            npcs: () => []
        }),
        stubProps(Execution, { delayUntil: async check => check() }),
        stubProps(Traversal, {
            walkResilient: async to => {
                walks.push({ x: to.x, z: to.z, level: to.level });
                return false;
            }
        })
    ];
});

afterEach(() => restore.reverse().forEach(fn => fn()));

const log = () => {};

describe('MazeRun recovery', () => {
    test('the rat that drops the key is fought by its id, and a fight broken off is taken up again', async () => {
        here = { x: 2933, z: 3254, level: 0 };
        const run = new MazeRun();
        await run.step(log);
        await run.step(log);
        const rat = { npcId: MAZE_NPC.GIANT_RAT, pray: 'melee', anchor: { x: 2930, z: 3252 }, retreat: { x: 2930, z: 3252 } };
        expect(fights).toMatchObject([rat, rat]);
    });

    test('Melzar is priced with the spells he casts', async () => {
        here = { x: 2930, z: 9643, level: 0 };
        const run = new MazeRun();
        keys.add(DS_ID.BLUE_KEY);
        await run.step(log);
        keys.delete(DS_ID.BLUE_KEY);
        await run.step(log);
        expect(fights.at(-1)?.foe).toMatchObject({ name: 'Melzar the mad', zap: { max: 8, lands: 'magic' } });
    });

    test('a fresh run from Oziach walks to the front door', async () => {
        expect(await new MazeRun().step(log)).toBe(false);
        expect(walks).toEqual([{ x: 2941, z: 3248, level: 0 }]);
    });

    test('returning to Oziach after reaching Melzar restarts at the front door', async () => {
        const run = new MazeRun();
        here = { x: 2931, z: 9643, level: 0 };
        keys.add(DS_ID.BLUE_KEY);
        await run.step(log);
        keys.delete(DS_ID.BLUE_KEY);
        here = { x: 2929, z: 9649, level: 0 };
        await run.step(log);
        expect(fights.map(({ npcId }) => npcId)).toEqual([MAZE_NPC.MELZAR]);

        here = { x: 3069, z: 3518, level: 0 };
        walks = [];
        expect(await run.step(log)).toBe(false);
        expect(await run.step(log)).toBe(false);
        expect(walks).toEqual([
            { x: 2941, z: 3248, level: 0 },
            { x: 2941, z: 3248, level: 0 }
        ]);
    });

    test('a coloured key outside the maze cannot skip the front door', async () => {
        keys.add(DS_ID.BLUE_KEY);
        expect(await new MazeRun().step(log)).toBe(false);
        expect(walks).toEqual([{ x: 2941, z: 3248, level: 0 }]);
    });

    test('spending the blue key inside keeps the route moving to Melzar', async () => {
        const run = new MazeRun();
        here = { x: 2931, z: 9643, level: 0 };
        keys.add(DS_ID.BLUE_KEY);
        await run.step(log);
        keys.delete(DS_ID.BLUE_KEY);
        here = { x: 2930, z: 9643, level: 0 };
        await run.step(log);
        expect(walks).toEqual([{ x: 2931, z: 9643, level: 0 }]);
        expect(fights.map(({ npcId }) => npcId)).toEqual([MAZE_NPC.MELZAR]);
    });
});
