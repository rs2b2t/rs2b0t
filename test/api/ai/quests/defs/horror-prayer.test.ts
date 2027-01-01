import { describe, expect, test } from 'bun:test';

import { HD_ID, HD_STAGE } from '#/bot/api/ai/quests/defs/horror/areas.js';
import { horror } from '#/bot/api/ai/quests/defs/horror/index.js';
import { fightPrayerNeed, killTicks, shouldTopUpEat } from '#/bot/api/ai/quests/defs/horror/prayer.js';
import { bankedIngredient } from '#/bot/api/ai/quests/defs/horror/supplies.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

function snap(options: {
    invIds?: [number, number][];
    bankIds?: [number, number][];
    bankKnown?: boolean;
}): QuestSnapshot {
    return {
        journal: 'inProgress',
        inv: new Map(),
        invIds: new Map(options.invIds ?? []),
        worn: new Set(),
        wornIds: new Set(),
        noProgress: 0,
        bankCoins: 0,
        stage: HD_STAGE.REPAIRED_LIGHTHOUSE,
        bank: new Map(),
        bankIds: new Map(options.bankIds ?? []),
        bankKnown: options.bankKnown ?? true
    };
}

describe('the mother\'s prayer need', () => {
    test('a faster tier is a shorter fight', () => {
        expect(killTicks(66)!).toBeLessThan(killTicks(40)!);
        expect(killTicks(40)!).toBeLessThan(killTicks(13)!);
        expect(killTicks(12)).toBeNull();
    });

    test('a full bar at Prayer 40 holds the longest fight there is', () => {
        expect(fightPrayerNeed(13)).toBeLessThanOrEqual(30);
        expect(fightPrayerNeed(66)).toBeLessThan(fightPrayerNeed(13));
        expect(fightPrayerNeed(66)).toBeGreaterThan(0);
    });
});

describe('the pre-fight top-up', () => {
    test('eats until within 5 of max', () => {
        expect(shouldTopUpEat(60, 70)).toBe(true);
        expect(shouldTopUpEat(65, 70)).toBe(false);
    });
});

describe('the module\'s prayer', () => {
    test('is the one the mother takes, with no potions to carry', () => {
        expect(horror.pray).toEqual({ protect: 'missiles' });
    });
});

describe('the glass\'s banked ingredients', () => {
    test('draws banked sand and soda ash before gathering', () => {
        const step = bankedIngredient(snap({ bankIds: [[HD_ID.BUCKET_OF_SAND, 2], [HD_ID.SODA_ASH, 1], [HD_ID.SEAWEED, 4]] }));
        expect(step).toEqual({
            kind: 'withdraw',
            items: [
                { name: 'Bucket of sand', qty: 1, id: HD_ID.BUCKET_OF_SAND },
                { name: 'Soda ash', qty: 1, id: HD_ID.SODA_ASH }
            ]
        });
    });

    test('banked seaweed stands in for soda ash', () => {
        const step = bankedIngredient(snap({ invIds: [[HD_ID.BUCKET_OF_SAND, 1]], bankIds: [[HD_ID.SEAWEED, 4]] }));
        expect(step).toEqual({ kind: 'withdraw', items: [{ name: 'Seaweed', qty: 1, id: HD_ID.SEAWEED }] });
    });

    test('nothing banked or already held draws nothing', () => {
        expect(bankedIngredient(snap({ invIds: [[HD_ID.BUCKET_OF_SAND, 1], [HD_ID.SEAWEED, 1]], bankIds: [[HD_ID.SODA_ASH, 1]] }))).toBeNull();
        expect(bankedIngredient(snap({ bankKnown: false, bankIds: [[HD_ID.SODA_ASH, 1]] }))).toBeNull();
    });
});
