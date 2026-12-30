import { afterEach, beforeEach, expect, test } from 'bun:test';
import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { SICK_MOURNER_ID } from '#/bot/api/ai/quests/defs/biohazard/areas.js';
import { freeMourner } from '#/bot/api/ai/quests/defs/biohazard/west.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const TICK = 600;
/** What the server configures for the sick mourners. */
const RESPAWN = 140;

let restores: (() => void)[] = [];
let ticks: number;
let eventAt: number;
/** The tick from which each mourner stands there. */
let backAt: number[];
let lines: string[];

function mourner(index: number): NpcSnapshot {
    return {
        index, id: SICK_MOURNER_ID, anim: -1, name: 'Mourner', level: 13, size: 1,
        tile: { x: 2551, z: 3324 + 3 * index, level: 1 }, distance: 2 + index,
        ops: ['Talk-to', 'Attack'], inCombat: false, health: 0, totalHealth: 0, faceEntity: -1
    };
}

beforeEach(() => {
    ticks = 0;
    eventAt = Infinity;
    backAt = [];
    lines = [];
    restores = [
        stubProps(reader, { npcs: () => backAt.flatMap((from, index) => ticks >= from ? [mourner(index)] : []) }),
        stubProps(EventSignal, { pending: () => ticks >= eventAt }),
        stubProps(Execution, {
            delayTicks: async (n: number) => { ticks += n; },
            delayUntil: async (cond: () => boolean, timeoutMs = 6000) => {
                for (const end = ticks + timeoutMs / TICK; ticks < end; ticks++) {
                    if (cond()) return true;
                }
                return cond();
            }
        })
    ];
});
afterEach(() => { for (const restore of restores.reverse()) restore(); });

const find = () => freeMourner(line => lines.push(line));

test('a mourner who stands there is taken at once', async () => {
    backAt = [Infinity, 0];
    expect((await find())?.index).toBe(1);
    expect([ticks, lines]).toEqual([0, []]);
});

test('with both dead the step waits out the respawn instead of failing', async () => {
    backAt = [RESPAWN, RESPAWN + 9];
    expect((await find())?.index).toBe(0);
    expect(ticks).toBe(RESPAWN);
    expect(lines).toHaveLength(1);
});

test('a random event ends the wait, also when a mourner comes back with it', async () => {
    eventAt = 20;
    for (const back of [RESPAWN, 20]) {
        ticks = 0;
        backAt = [back];
        expect(await find()).toBeNull();
        expect(ticks).toBe(20);
    }
});

test('a room that stays empty ends the wait', async () => {
    expect(await find()).toBeNull();
    expect(ticks).toBeLessThan(200);
});
