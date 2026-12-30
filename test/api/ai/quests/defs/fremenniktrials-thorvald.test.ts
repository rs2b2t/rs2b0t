import { describe, expect, test } from 'bun:test';

import { stubProps } from '../../../../lib/stubSingletons.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { decide, FT_TILE } from '#/bot/api/ai/quests/defs/fremenniktrials/index.js';
import { itemName } from '#/bot/data/itemName.js';
import {
    THORVALD_FOOD_FLOOR,
    koscheiHpLeft,
    koscheiTurn,
    pickOwnKoschei,
    thorvaldFoodDraw
} from '#/bot/api/ai/quests/defs/fremenniktrials/warrior.js';

const FACE_PLAYER = 32768;
const SELF = 7;
const NONE = new Set<number>();

describe("picking the account's own Koschei", () => {
    test('takes the one facing the account over a nearer one facing nobody', () => {
        const seen = [{ index: 10, faceEntity: -1 }, { index: 11, faceEntity: FACE_PLAYER + SELF }];

        expect(pickOwnKoschei(seen, SELF, -1, -1, NONE)).toBe(11);
    });

    test('takes the one the account is facing', () => {
        const seen = [{ index: 10, faceEntity: -1 }, { index: 11, faceEntity: -1 }];

        expect(pickOwnKoschei(seen, SELF, 11, -1, NONE)).toBe(11);
    });

    test('never takes one facing another player', () => {
        expect(pickOwnKoschei([{ index: 10, faceEntity: FACE_PLAYER + 3 }], SELF, -1, -1, NONE)).toBeNull();
    });

    test('takes the only one facing nobody', () => {
        const seen = [{ index: 10, faceEntity: FACE_PLAYER + 3 }, { index: 11, faceEntity: -1 }];

        expect(pickOwnKoschei(seen, SELF, -1, -1, NONE)).toBe(11);
    });

    test('waits when two face nobody', () => {
        const seen = [{ index: 10, faceEntity: -1 }, { index: 11, faceEntity: -1 }];

        expect(pickOwnKoschei(seen, SELF, -1, -1, NONE)).toBeNull();
    });

    test('never takes one an attack was refused on', () => {
        const seen = [{ index: 10, faceEntity: -1 }, { index: 11, faceEntity: -1 }];

        expect(pickOwnKoschei(seen, SELF, 10, -1, new Set([10]))).toBe(11);
    });

    test('keeps the one already known while it is in view', () => {
        const seen = [{ index: 10, faceEntity: -1 }, { index: 11, faceEntity: FACE_PLAYER + SELF }];

        expect(pickOwnKoschei(seen, SELF, -1, 10, NONE)).toBe(10);
        expect(pickOwnKoschei([{ index: 11, faceEntity: FACE_PLAYER + SELF }], SELF, -1, 10, NONE)).toBe(11);
    });
});

describe("Koschei's health bar across a form change", () => {
    test("reads a new form at full while the bar is still the old form's death bar", () => {
        expect(koscheiHpLeft(1291, 0, 30)).toBe(50);
        expect(koscheiHpLeft(1292, 0, 50)).toBe(70);
    });

    test('reads a form at full before any hit has landed on it', () => {
        expect(koscheiHpLeft(1290, 0, 0)).toBe(30);
    });

    test("reads the bar once it is the form's own", () => {
        expect(koscheiHpLeft(1291, 32, 50)).toBe(32);
        expect(koscheiHpLeft(1290, 0, 30)).toBe(0);
    });

    test('knows nothing of another npc', () => {
        expect(koscheiHpLeft(1, 5, 10)).toBeNull();
    });
});

describe('fight, eat or leave', () => {
    const base = { form: 3, maxHit: 7, hp: 60, maxHp: 70, food: 5, protectedNow: false };

    test('never eats or leaves against the fourth form', () => {
        expect(koscheiTurn({ ...base, form: 4, maxHit: 1, hp: 1 })).toBe('fight');
        expect(koscheiTurn({ ...base, form: 4, maxHit: 1, hp: 1, food: 0 })).toBe('fight');
    });

    test('eats at half hitpoints or within two hits of death', () => {
        expect(koscheiTurn({ ...base, hp: 35 })).toBe('eat');
        expect(koscheiTurn({ ...base, maxHp: 20, hp: 14 })).toBe('eat');
        expect(koscheiTurn(base)).toBe('fight');
    });

    test('leaves by the ladder with no food and no prayer near death', () => {
        expect(koscheiTurn({ ...base, hp: 14, food: 0 })).toBe('leave');
    });

    test('fights on under Protect from Melee with no food', () => {
        expect(koscheiTurn({ ...base, hp: 14, food: 0, protectedNow: true })).toBe('fight');
    });
});

describe("Thorvald's food", () => {
    test('restocks after a foodless retreat even when the configured fish is absent', () => {
        const bankIds = new Map([[383, 153], [381, 228], [1891, 534], [2309, 189], [1897, 1], [1901, 75], [347, 1]]);
        const bank = new Map([...bankIds].map(([id, count]) => [itemName(id).toLowerCase(), count]));
        const flags = new Set(['navigator-done', 'merchant-done', 'hunter-done', 'seer-done', 'warrior-started', 'reveller-done', 'bard-done']);
        const retry = {
            journal: 'inProgress' as const, stage: 6, progress: { stage: 6, flags }, noProgress: 8,
            bankKnown: true, bank, bankIds, bankCoins: 1603892, inv: new Map<string, number>(), worn: new Set<string>(),
            tile: FT_TILE.WARRIOR_LADDER, freeSlots: 28, hitpoints: 58, prayerLevel: 48, prayer: 0
        };
        const restore = stubProps(QuestFood, { name: 'Trout' });
        try {
            expect(decide(retry)).toEqual({
                kind: 'withdraw', bank: FT_TILE.SEERS_BANK,
                items: [{ name: 'Chocolate cake', qty: 1 }, { name: 'Chocolate slice', qty: 27 }]
            });
            const inv = new Map([['2/3 chocolate cake', 1], ['chocolate slice', 27]]);
            expect(decide({ ...retry, inv, freeSlots: 0 })).toMatchObject({ kind: 'custom', name: "climb down to Thorvald's battleground" });
        } finally {
            restore();
        }
    });

    test('fills every free slot with the best food the bank holds', () => {
        expect(thorvaldFoodDraw(0, 28, [{ name: 'Shark', count: 20 }, { name: 'Lobster', count: 50 }]))
            .toEqual([{ name: 'Shark', qty: 20 }, { name: 'Lobster', qty: 8 }]);
    });

    test('draws nothing once the pack holds the floor', () => {
        expect(thorvaldFoodDraw(THORVALD_FOOD_FLOOR, 18, [{ name: 'Shark', count: 20 }])).toEqual([]);
    });

    test('draws nothing when the bank has no food', () => {
        expect(thorvaldFoodDraw(0, 28, [{ name: 'Shark', count: 0 }])).toEqual([]);
    });
});
