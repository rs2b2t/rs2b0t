import { describe, expect, test } from 'bun:test';
import { NEAR_DEATHS_TO_HOLD, NEAR_DEATH_HOLD_MS, NEAR_DEATH_WINDOW_MS, NearDeathLedger, nearDeathHoldUntil } from '#/bot/api/ai/quests/engine/nearDeaths.js';

const HOUR = 60 * 60_000;

describe('nearDeathHoldUntil', () => {
    test('one near-death is under the default cap of two', () => {
        expect(NEAR_DEATHS_TO_HOLD).toBe(2);
        expect(nearDeathHoldUntil([0], 0)).toBeNull();
    });

    test('the cap holds the quest from the last near-death', () => {
        expect(nearDeathHoldUntil([0, HOUR], HOUR)).toBe(HOUR + NEAR_DEATH_HOLD_MS);
    });

    test('each near-death past the cap doubles the hold, up to the window', () => {
        expect(nearDeathHoldUntil([0, 1, 2], 2)).toBe(2 + 2 * NEAR_DEATH_HOLD_MS);
        const many = Array.from({ length: 10 }, (_, i) => i);
        expect(nearDeathHoldUntil(many, 9)).toBe(9 + NEAR_DEATH_WINDOW_MS);
    });

    test('a module cap of one holds on the first', () => {
        expect(nearDeathHoldUntil([5], 5, 1)).toBe(5 + NEAR_DEATH_HOLD_MS);
    });

    test('near-deaths older than the window do not count', () => {
        expect(nearDeathHoldUntil([0, NEAR_DEATH_WINDOW_MS + 1], NEAR_DEATH_WINDOW_MS + 1)).toBeNull();
    });
});

describe('NearDeathLedger', () => {
    test('counts per step, and holds the quest once one step reaches its cap', () => {
        const ledger = new NearDeathLedger();
        expect(ledger.note('q', 'fight Brute', 0).until).toBeNull();
        expect(ledger.note('q', 'fight Ogre', HOUR).until).toBeNull();
        expect(ledger.held('q', HOUR)).toBe(false);
        const capped = ledger.note('q', 'fight Brute', 2 * HOUR);
        expect(capped).toEqual({ count: 2, cap: 2, until: 2 * HOUR + NEAR_DEATH_HOLD_MS });
        expect(ledger.held('q', 3 * HOUR)).toBe(true);
        expect(ledger.held('other', 3 * HOUR)).toBe(false);
    });

    test('an ended hold lets the quest run again', () => {
        const ledger = new NearDeathLedger();
        ledger.note('q', 'fight Brute', 0, 1);
        expect(ledger.held('q', NEAR_DEATH_HOLD_MS - 1)).toBe(true);
        expect(ledger.held('q', NEAR_DEATH_HOLD_MS)).toBe(false);
    });
});
