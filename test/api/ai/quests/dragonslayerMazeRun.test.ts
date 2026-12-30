import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { DS_ID } from '#/bot/api/ai/quests/defs/dragonslayer/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/dragonslayer/index.js';
import { MazeRun } from '#/bot/api/ai/quests/defs/dragonslayer/maze.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Input } from '#/bot/input/Input.js';
import AIOQuester from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { stubProps } from '../../../lib/stubSingletons.js';

let here: WorldTile;
let keys: Set<number>;
let walks: WorldTile[];
let restore: (() => void)[];

beforeEach(() => {
    here = { x: 3069, z: 3518, level: 0 };
    keys = new Set([DS_ID.MAZE_KEY]);
    walks = [];
    restore = [
        stubProps(reader, {
            worldTile: () => here,
            bankComId: () => -1,
            inventory: () => [...keys].map((id, slot) => ({ id, slot, name: 'Key', count: 1, ops: [], comId: 3214 })),
            groundItems: () => [],
            npcs: () => []
        }),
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
    async function fightDemon(tile: WorldTile, tick: number, hp: number, lobsters: number, hits: Record<number, number>) {
        const end = Math.max(...Object.keys(hits).map(Number));
        const run = new MazeRun();
        here = { x: 2929, z: 9651, level: 0 };
        keys.add(DS_ID.MAGENTA_KEY);
        await run.step(log);
        keys.delete(DS_ID.MAGENTA_KEY);
        here = tile;

        const quester = new AIOQuester();
        quester['runningId'] = 'dragon';
        const food = Array.from({ length: lobsters }, (_, i) => ({ slot: i + 1, id: 379, name: 'Lobster', count: 1, comId: 3214, ops: ['Eat'] }));
        const inventory = reader.inventory;
        const wait = async (done: () => boolean, ticks: number) => {
            for (let i = 0; i < ticks && tick < end && !done(); i++) hp -= hits[++tick] ?? 0;
            return done();
        };
        restore.push(
            stubProps(reader, {
                inventory: () => [...inventory(), ...food],
                inCombat: () => true,
                npcs: () => tick < end ? [{
                    index: 1, id: 752, name: 'Lesser demon', tile: here, distance: 1, ops: ['Attack'],
                    anim: -1, level: 82, size: 2, inCombat: true, health: 40, totalHealth: 79, faceEntity: -1
                }] : [],
                locs: () => [{ typecode: 0, id: 1535, name: 'Door', tile: here, distance: 1, ops: ['Open'] }]
            }),
            stubProps(Skills, { level: () => 56, effective: () => hp }),
            stubProps(Sustain, { hook: () => quester.eatOnce() }),
            stubProps(Input, {
                interactNpc: () => true,
                heldOp: (id, slot) => {
                    if (id !== 379 || food[0]?.slot !== slot) return false;
                    food.shift();
                    hp += 12;
                    return true;
                }
            }),
            stubProps(Execution, {
                delayUntil: (done, ms = 6000) => wait(done, Math.ceil(ms / 600)),
                delayUntilTicks: wait,
                delayTicks: async n => { await wait(() => false, n); }
            })
        );
        await run.step(log);
        return { tick, hp, food: food.length };
    }

    test('eats both lobsters during the lesser demon fight before the last hit', async () => {
        const result = await fightDemon({ x: 2934, z: 9652, level: 0 }, 7348, 50, 2, {
            7356: 2, 7360: 5, 7369: 8, 7372: 5, 7376: 5, 7380: 6,
            7392: 2, 7408: 3, 7412: 4, 7416: 3, 7420: 7
        });
        expect(result).toEqual({ tick: 7420, hp: 24, food: 0 });
    });

    test('maze entry supplies cover the demon hits after the three travel lobsters are gone', async () => {
        const step = decide({
            journal: 'inProgress', progress: { stage: 2, flags: new Set() },
            tile: { x: 2941, z: 3248, level: 0 }, noProgress: 0, worn: new Set(),
            inv: new Map([['maze key', 1], ['lobster', 3]]), invIds: new Map([[1542, 1], [379, 3]]),
            bankKnown: true, bankCoins: 0, bank: new Map([['lobster', 10]]), bankIds: new Map([[379, 10]])
        });
        const extra = step.kind === 'withdraw' ? step.items.find(item => item.name === 'Lobster')?.qty ?? 0 : 0;
        const result = await fightDemon({ x: 2936, z: 9655, level: 0 }, 887, 37, extra, {
            902: -1, 903: 7, 911: 2, 915: 6, 919: 6, 939: 7, 955: 4, 959: 6
        });
        expect(result).toEqual({ tick: 959, hp: 48, food: 1 });
    });

    for (const [name, facing, expectedAttacks] of [
        ['idle while the key rat attacks', -1, 1],
        ['targeting a decoy while the key rat attacks', 5553, 1],
        ['already attacking the key rat', 5546, 0]
    ] as const) test(name, async () => {
        here = { x: 2933, z: 3254, level: 0 };
        const attacks: number[] = [];
        const waits: number[] = [];
        restore.push(
            stubProps(reader, {
                selfSlot: () => 493,
                selfFaceEntity: () => facing,
                npcs: () => [{
                    index: 5546, id: 748, name: 'Giant rat', tile: { x: 2932, z: 3255, level: 0 },
                    distance: 2, ops: [null, 'Attack'], anim: 138, level: 6, size: 2,
                    inCombat: false, health: 3, totalHealth: 10, faceEntity: 32768 + 493
                }],
                locs: () => [{ typecode: 0, id: 1535, name: 'Door', tile: here, distance: 1, ops: ['Open'] }]
            }),
            stubProps(Input, { interactNpc: index => { attacks.push(index); return true; } }),
            stubProps(Execution, {
                delayUntilTicks: async (check, ticks) => { waits.push(ticks); return check(); },
                delayUntil: async check => check(),
                delayTicks: async () => { if (attacks.length > 0) keys.add(DS_ID.RED_KEY); }
            })
        );
        expect(await new MazeRun().step(log)).toBe(expectedAttacks > 0);
        expect(attacks).toEqual(expectedAttacks ? [5546] : []);
        expect(waits).toEqual(expectedAttacks ? [] : [2]);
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
        expect(walks.at(-1)).toEqual({ x: 2929, z: 9649, level: 0 });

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
        expect(walks).toEqual([
            { x: 2931, z: 9643, level: 0 },
            { x: 2929, z: 9649, level: 0 }
        ]);
    });
});
