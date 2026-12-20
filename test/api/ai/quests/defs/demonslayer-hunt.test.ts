import { describe, expect, test } from 'bun:test';
import { decide, demonCastWay, demonHuntShortfall } from '#/bot/api/ai/quests/defs/demonslayer.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

function snapshot(combatLevel: number | undefined, extra: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0,
        tile: { x: 3203, z: 3424, level: 0 }, combatLevel, ...extra
    };
}

const STRIKES = new Map([['mind rune', 200], ['air rune', 200]]);

describe('Demon Slayer dark wizard hunt', () => {
    test('41 is hunted and 42 is not', () => {
        expect(demonHuntShortfall(snapshot(41))).toContain('combat 41');
        expect(demonHuntShortfall(snapshot(42))).toBeNull();
    });

    test('a hunted account starts the quest instead of waiting for combat 42', () => {
        expect(decide(snapshot(30, { journal: 'notStarted' })).kind).toBe('talk');
    });

    test('a hunted account with Silverlight worn gets Strike runes, then casts from outside the hunt', () => {
        expect(decide(snapshot(35, { worn: new Set(['silverlight']), magic: 1 })).kind).toBe('scanBank');
        expect(decide(snapshot(35, { worn: new Set(['silverlight']), magic: 1, inv: STRIKES })))
            .toMatchObject({ kind: 'custom', name: "cast at Delrith from outside the dark wizards' hunt" });
        expect(decide(snapshot(60, { worn: new Set(['silverlight']) }))).toMatchObject({ kind: 'custom', name: 'fight Delrith' });
    });

    test('an account found in the sewer still finishes its key leg', () => {
        expect(decide(snapshot(30, { tile: { x: 3237, z: 9858, level: 0 } })).kind).toBe('custom');
    });

    test('the walk to the stands goes round the hunt from Varrock and straight in from the south', () => {
        const north = demonCastWay({ z: 3424 });
        expect(north).toHaveLength(3);
        expect(north[2]!.x).toBe(3244);
        expect(demonCastWay({ z: 3218 })).toHaveLength(1);
    });

    test('an unread combat level is not hunted', () => {
        expect(demonHuntShortfall(snapshot(undefined))).toBeNull();
        expect(demonHuntShortfall(snapshot(0))).toBeNull();
        expect(decide(snapshot(0, { journal: 'notStarted' })).kind).toBe('talk');
    });
});
