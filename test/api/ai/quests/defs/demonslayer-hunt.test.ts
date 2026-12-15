import { describe, expect, test } from 'bun:test';
import { decide, demonHuntShortfall } from '#/bot/api/ai/quests/defs/demonslayer.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

function snapshot(combatLevel: number | undefined, extra: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0,
        tile: { x: 3203, z: 3424, level: 0 }, combatLevel, ...extra
    };
}

describe('Demon Slayer dark wizard hunt', () => {
    test('41 is held and 42 goes ahead', () => {
        expect(demonHuntShortfall(snapshot(41))).toContain('combat 41');
        expect(demonHuntShortfall(snapshot(42))).toBeNull();
    });

    test('a hunted account waits before the Gypsy spends a coin', () => {
        const step = decide(snapshot(30, { journal: 'notStarted' }));
        expect(step.kind).toBe('wait');
    });

    test('a hunted account waits instead of walking to Delrith with Silverlight worn', () => {
        expect(decide(snapshot(35, { worn: new Set(['silverlight']) })).kind).toBe('wait');
        expect(decide(snapshot(60, { worn: new Set(['silverlight']) }))).toMatchObject({ kind: 'custom', name: 'fight Delrith' });
    });

    test('an account found in the sewer still finishes its key leg', () => {
        expect(decide(snapshot(30, { tile: { x: 3237, z: 9858, level: 0 } })).kind).toBe('custom');
    });

    test('an unread combat level never holds the quest', () => {
        expect(demonHuntShortfall(snapshot(undefined))).toBeNull();
        expect(demonHuntShortfall(snapshot(0))).toBeNull();
        expect(decide(snapshot(0, { journal: 'notStarted' })).kind).toBe('talk');
    });
});
