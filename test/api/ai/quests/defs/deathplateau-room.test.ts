import { describe, expect, test } from 'bun:test';
import {
    DEATH_ITEM,
    DP_FLAG,
    DP_STAGE,
    TENZING_FOOD_FLOOR,
    decide,
    spareFoodCaps
} from '#/bot/api/ai/quests/defs/deathplateau/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

/** At Tenzing's climbing-boots re-issue with a full pack of nothing but Death Plateau items. */
function fullPack(trout: number, bread: number, extra: [string, number][] = []): QuestSnapshot {
    const invIds = new Map<number, number>([
        [DEATH_ITEM.TROUT.id, trout],
        [DEATH_ITEM.BREAD.id, bread],
        [DEATH_ITEM.IRON_BAR.id, 1],
        [995, 500]
    ]);
    return {
        journal: 'inProgress',
        inv: new Map<string, number>([['trout', trout], ['bread', bread], ['iron bar', 1], ['coins', 500], ...extra]),
        invIds,
        worn: new Set(),
        noProgress: 0,
        bankCoins: 0,
        stage: DP_STAGE.UNLOCKED_DOOR,
        progress: { stage: DP_STAGE.UNLOCKED_DOOR, flags: new Set([DP_FLAG.GIVEN_CERT]) },
        bank: new Map(),
        bankIds: new Map(),
        bankKnown: true,
        tile: { x: 2896, z: 3528, level: 0 },
        freeSlots: 0
    };
}

describe('Death Plateau make-room', () => {
    test('spare food is only the trout and bread above the ten Tenzing takes', () => {
        expect(spareFoodCaps(fullPack(10, 10))).toEqual([]);
        expect(spareFoodCaps(fullPack(14, 10))).toEqual([{ id: DEATH_ITEM.TROUT.id, qty: TENZING_FOOD_FLOOR }]);
        expect(spareFoodCaps(fullPack(12, 11))).toEqual([
            { id: DEATH_ITEM.TROUT.id, qty: TENZING_FOOD_FLOOR },
            { id: DEATH_ITEM.BREAD.id, qty: TENZING_FOOD_FLOOR }
        ]);
    });

    test('a full pack of quest items banks the spare trout, never the ten, the bread or the bar', () => {
        const step = decide(fullPack(15, 10));
        expect(step.kind).toBe('deposit');
        if (step.kind !== 'deposit') return;
        expect(step.caps).toEqual([{ id: DEATH_ITEM.TROUT.id, qty: TENZING_FOOD_FLOOR }]);
        for (const kept of ['trout', 'bread', 'iron bar', 'coins']) {
            expect(step.keep).toContain(kept);
        }
    });

    test('with nothing spare it waits with its reason rather than banking the supplies', () => {
        const step = decide(fullPack(10, 10));
        expect(step.kind).toBe('wait');
        if (step.kind === 'wait') expect(step.reason).toContain("Tenzing's 10");
    });

    test('iron bars past the one Dunstan takes go to the bank', () => {
        const pack = { ...fullPack(6, 0), invIds: new Map<number, number>([[DEATH_ITEM.TROUT.id, 6], [DEATH_ITEM.IRON_BAR.id, 21]]) };
        expect(spareFoodCaps(pack)).toEqual([{ id: DEATH_ITEM.IRON_BAR.id, qty: 1 }]);
    });

    test('a pack with anything else still banks that first', () => {
        const step = decide(fullPack(10, 10, [['lobster', 6]]));
        expect(step.kind).toBe('deposit');
        if (step.kind === 'deposit') {
            expect(step.caps).toBeUndefined();
            expect(step.keep).not.toContain('lobster');
        }
    });

    test('with the slot free the re-issue runs', () => {
        const state = fullPack(10, 10);
        state.freeSlots = 1;
        const step = decide(state);
        expect(step.kind === 'custom' && step.name).toBe('reclaim climbing boots from Tenzing');
    });
});
