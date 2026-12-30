import { describe, expect, test } from 'bun:test';
import { RETRY_WAITS_MS, SetAsideLedger } from '#/bot/api/ai/quests/engine/setAside.js';

const [FIRST, SECOND, LONGEST] = RETRY_WAITS_MS as [number, number, number];

describe('SetAsideLedger', () => {
    test('waits longer before each further try, and has none after the last', () => {
        const asides = new SetAsideLedger();
        const waits = RETRY_WAITS_MS.map(() => asides.note('doric', 1000)! - 1000);
        expect(waits).toEqual([FIRST, SECOND, LONGEST]);
        expect(waits).toEqual([...waits].sort((a, b) => a - b));
        expect(asides.note('doric', 1000)).toBeNull();
        expect(asides.retryAt('doric')).toBeNull();
    });

    test('a quest that killed the account waits longest, and is tried once more only', () => {
        const asides = new SetAsideLedger();
        expect(asides.note('dragon', 0, true)).toBe(LONGEST);
        expect(asides.due(LONGEST)).toEqual(['dragon']);
        expect(asides.note('dragon', LONGEST, true)).toBeNull();
    });

    test('lifts a quest once, when its wait is over', () => {
        const asides = new SetAsideLedger();
        asides.note('doric', 0);
        expect(asides.due(FIRST - 1)).toEqual([]);
        expect(asides.due(FIRST)).toEqual(['doric']);
        expect(asides.due(FIRST + 1)).toEqual([]);
        expect(asides.retryAt('doric')).toBeNull();
        expect(asides.note('doric', FIRST)).toBe(FIRST + SECOND);
    });

    test('names the soonest try among the quests asked about', () => {
        const asides = new SetAsideLedger();
        asides.note('doric', 5);
        asides.note('imp', 3);
        asides.note('cook', 0);
        expect(asides.soonest(['doric', 'imp', 'hetty'])).toEqual({ id: 'imp', at: 3 + FIRST });
        expect(asides.soonest(['hetty'])).toBeNull();
    });

    test('a quest that moved on starts over with the shortest wait', () => {
        const asides = new SetAsideLedger();
        asides.note('doric', 0);
        asides.note('doric', 0);
        asides.forget('doric');
        expect(asides.note('doric', 0)).toBe(FIRST);
    });
});
