import { afterEach, describe, expect, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { SM_ID, SM_STAGE, SM_TILE } from '#/bot/api/ai/quests/defs/mortton/areas.js';
import {
    ashesShort,
    dosesNeeded,
    logsShort,
    makeAshes,
    serumDoses,
    serumsShort
} from '#/bot/api/ai/quests/defs/mortton/supplies.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

function pack(invIds: [number, number][] = []): QuestSnapshot {
    return {
        journal: 'inProgress',
        inv: new Map(),
        invIds: new Map(invIds),
        worn: new Set(),
        wornIds: new Set(),
        noProgress: 0,
        bankCoins: 0,
        bank: new Map(),
        bankIds: new Map(),
        bankKnown: true,
        tile: { x: 3490, z: 3290, level: 0 },
        freeSlots: 20
    };
}

describe('serum dose accounting', () => {
    test('a fresh quest owes four conversations', () => {
        expect(dosesNeeded(SM_STAGE.NOT_STARTED)).toBe(4);
        expect(dosesNeeded(SM_STAGE.READ_DIARY)).toBe(4);
    });

    test('each villager paid off drops one dose from the bill', () => {
        expect(dosesNeeded(SM_STAGE.KILL_SHADES)).toBe(3);
        expect(dosesNeeded(SM_STAGE.KILLED_5)).toBe(3);
        expect(dosesNeeded(SM_STAGE.SHADES_TO_RAZMIRE)).toBe(2);
        expect(dosesNeeded(SM_STAGE.ULSQUIRE_TEMPLE)).toBe(1);
        expect(dosesNeeded(SM_STAGE.LIT_PYRE)).toBe(1);
    });

    test('doses are counted across every vial size', () => {
        expect(serumDoses(pack([[SM_ID.SERUM4, 1], [SM_ID.SERUM1, 2]]))).toBe(6);
    });

    test('an empty pack at the start brews two vials, which is what the table funds', () => {
        expect(serumsShort(pack(), SM_STAGE.READ_DIARY)).toBe(2);
    });

    test('one brewed vial still leaves one to brew', () => {
        expect(serumsShort(pack([[SM_ID.SERUM3, 1]]), SM_STAGE.READ_DIARY)).toBe(1);
    });

    test('two brewed vials cover the whole quest', () => {
        expect(serumsShort(pack([[SM_ID.SERUM3, 2]]), SM_STAGE.READ_DIARY)).toBe(0);
    });

    // Why: counting the unfinished potion as a vial stopped the chain on it and left the last conversation unpayable.
    test('an unfinished potion is not a vial yet', () => {
        expect(serumsShort(pack([[SM_ID.SERUM3, 1], [SM_ID.TARROMIN_UNF, 1]]), SM_STAGE.READ_DIARY)).toBe(1);
    });

    test('a sanctified vial pays the last conversation', () => {
        expect(serumsShort(pack([[SM_ID.SERUM_PERM3, 1]]), SM_STAGE.LIT_PYRE)).toBe(0);
    });

    test('a dry pack late in the quest brews one more', () => {
        expect(serumsShort(pack(), SM_STAGE.LIT_PYRE)).toBe(1);
    });
});

describe('ashes and logs', () => {
    test('two serums to brew means two burns', () => {
        expect(ashesShort(pack(), SM_STAGE.READ_DIARY)).toBe(2);
    });

    test('ashes already held retire the burns', () => {
        expect(ashesShort(pack([[SM_ID.ASHES, 2]]), SM_STAGE.READ_DIARY)).toBe(0);
    });

    test('the logs order is one per burn plus the pyre', () => {
        expect(logsShort(pack(), SM_STAGE.READ_DIARY)).toBe(3);
        expect(logsShort(pack([[SM_ID.ASHES, 2]]), SM_STAGE.READ_DIARY)).toBe(1);
        expect(logsShort(pack([[SM_ID.ASHES, 2], [SM_ID.LOGS, 1]]), SM_STAGE.READ_DIARY)).toBe(0);
    });

    test('a made pyre log retires the spare', () => {
        expect(logsShort(pack([[SM_ID.SERUM3, 2], [SM_ID.PYRE_LOGS, 1]]), SM_STAGE.CREATED_PYRE_LOGS)).toBe(0);
    });

    // Why: the log is on the pyre by then, and asking for another sent the bot back across the swamp for it.
    test('a stacked pyre retires the spare too', () => {
        expect(logsShort(pack([[SM_ID.SERUM3, 2]]), SM_STAGE.LOGS_ON_PYRE)).toBe(0);
        expect(logsShort(pack([[SM_ID.SERUM3, 2]]), SM_STAGE.LIT_PYRE)).toBe(0);
    });
});

describe('the logs beside the Varrock bank', () => {
    const undo: (() => void)[] = [];
    afterEach(() => undo.splice(0).reverse().forEach(fn => fn()));

    // Why: a refused click waits for nothing, and a loop that goes round on it in the same tick freezes the page until its time is up.
    test('a refused Take is tried again on the next tick', async () => {
        let ticks = 0;
        let logs = 0;
        const tries: number[] = [];
        undo.push(
            stubProps(performance, { now: () => ticks * 600 }),
            stubProps(Execution, {
                delayTicks: async n => { ticks += n; },
                delayUntil: async (cond, ms = 6000) => {
                    for (let i = 0; i < Math.ceil(ms / 600) && !cond(); i++) ticks++;
                    return cond();
                }
            }),
            stubProps(reader, {
                inventory: () => Array.from({ length: logs }, (_, slot) => ({ id: SM_ID.LOGS, slot, count: 1, name: 'Logs', comId: 3214, ops: [] })),
                inventorySize: () => 28,
                bankComId: () => -1,
                groundItems: () => [{ id: SM_ID.LOGS, name: 'Logs', count: 1, ops: [null, null, 'Take'], tile: SM_TILE.VARROCK_LOGS, distance: 1 }],
                toLocal: () => ({ lx: 1, lz: 1 })
            }),
            stubProps(Traversal, { walkResilient: async () => true }),
            stubProps(Input, {
                takeObj: () => {
                    tries.push(ticks);
                    if (tries.length < 4) return false;
                    logs++;
                    return true;
                }
            })
        );

        expect(await makeAshes({ ashes: 0, logs: 1 })(() => {})).toBe(true);
        expect(tries).toEqual([2, 3, 4, 5]);
    });
});
