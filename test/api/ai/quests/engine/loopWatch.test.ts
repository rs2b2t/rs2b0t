import { describe, expect, test } from 'bun:test';
import { GRIND_MS, LOOP_MS, LOOP_ROUNDS, LoopWatch } from '#/bot/api/ai/quests/engine/loopWatch.js';

interface Walk { rounds: number; everyMs: number; stage?: (round: number) => string; states?: readonly string[]; xp?: (round: number) => number }

/** Goes round the same states and returns the first verdict with the round it came in. */
function walk(watch: LoopWatch, { rounds, everyMs, stage = () => '1', states = ['open the gate', 'close the gate'], xp = () => 0 }: Walk): { round: number; why: string } | null {
    for (let round = 0; round < rounds; round++) {
        for (const state of states) {
            const why = watch.note(stage(round), state, xp(round), round * everyMs);
            if (why) return { round, why };
        }
    }
    return null;
}

describe('LoopWatch', () => {
    test('tells a circle of steps that all work', () => {
        const found = walk(new LoopWatch(), { rounds: 100, everyMs: 60_000 });
        expect(found).toEqual({ round: LOOP_ROUNDS - 1, why: 'the same steps came round 20 times in 19 minutes without moving the quest on' });
    });

    test('leaves a quick repeat alone until it has gone on for a while', () => {
        const found = walk(new LoopWatch(), { rounds: 1000, everyMs: 10_000 });
        expect(found?.round).toBe(LOOP_MS / 10_000);
    });

    test('a new stage starts the count again', () => {
        expect(walk(new LoopWatch(), { rounds: 200, everyMs: 60_000, stage: round => String(Math.floor(round / 15)) })).toBeNull();
    });

    test('states that differ are no loop', () => {
        const watch = new LoopWatch();
        for (let i = 0; i < 200; i++) expect(watch.note('1', `mine ore ${i}`, 0, i * 60_000)).toBeNull();
    });

    test('a fight or a training that gives experience is given longer, but not for ever', () => {
        const found = walk(new LoopWatch(), { rounds: 1000, everyMs: 60_000, xp: round => round });
        expect(found?.round).toBe(GRIND_MS / 60_000);
        expect(found?.why).toContain('the same fight or training came round');
    });

    test('forgets everything on a reset', () => {
        const watch = new LoopWatch();
        walk(watch, { rounds: LOOP_ROUNDS - 1, everyMs: 60_000 });
        watch.reset();
        expect(watch.note('1', 'open the gate', 0, 60 * 60_000)).toBeNull();
    });
});
