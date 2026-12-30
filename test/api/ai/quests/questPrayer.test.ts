import { describe, expect, test } from 'bun:test';
import { flasksHeld, holdProtection, PRAYER_FLOOR, PRAYER_POTION_IDS, PROTECTION_NAME, prayerFlaskDraw, prayerUpkeepAction, QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';

const base = {
    inCombat: true,
    protectActive: false,
    protectAvailable: true,
    points: 70,
    doses: 2
};

describe('PROTECTION_NAME', () => {
    test('names the three protection prayers the Prayer API knows', () => {
        expect(PROTECTION_NAME.melee).toBe('Protect from Melee');
        expect(PROTECTION_NAME.magic).toBe('Protect from Magic');
        expect(PROTECTION_NAME.missiles).toBe('Protect from Missiles');
    });
});

describe('the prayer float', () => {
    const [four, three, two, one] = PRAYER_POTION_IDS as [number, number, number, number];

    test('counts a flask whatever is left in it', () => {
        expect(flasksHeld(new Map([[four, 1], [two, 2], [995, 50]]))).toBe(3);
        expect(flasksHeld(undefined)).toBe(0);
    });

    test('is drawn fullest first, and from the smaller flasks when the bank has no others', () => {
        expect(prayerFlaskDraw(new Map([[one, 5], [four, 1], [three, 1]]), 3)).toEqual([
            { name: 'Prayer potion(4)', id: four, qty: 1 }, { name: 'Prayer potion(3)', id: three, qty: 1 }, { name: 'Prayer potion(1)', id: one, qty: 1 }
        ]);
        expect(prayerFlaskDraw(new Map(), 2)).toEqual([]);
    });
});

describe('prayerUpkeepAction', () => {
    test('raises protection on entering a fight', () => {
        expect(prayerUpkeepAction(base)).toBe('protect');
    });

    test('does nothing once protection is up and points are healthy', () => {
        expect(prayerUpkeepAction({ ...base, protectActive: true })).toBe('none');
    });

    test('drops protection the moment the fight ends, so the walk out does not drain it', () => {
        expect(prayerUpkeepAction({ ...base, inCombat: false, protectActive: true })).toBe('drop');
    });

    test('stays quiet out of combat with nothing lit', () => {
        expect(prayerUpkeepAction({ ...base, inCombat: false })).toBe('none');
    });

    test('drinks at the floor before topping the prayer back up', () => {
        expect(prayerUpkeepAction({ ...base, protectActive: true, points: PRAYER_FLOOR })).toBe('drink');
        expect(prayerUpkeepAction({ ...base, points: PRAYER_FLOOR })).toBe('drink');
    });

    test('with no doses left it holds what protection it can rather than idling', () => {
        expect(prayerUpkeepAction({ ...base, points: PRAYER_FLOOR, doses: 0 })).toBe('protect');
        expect(prayerUpkeepAction({ ...base, points: PRAYER_FLOOR, doses: 0, protectActive: true })).toBe('none');
    });

    test('an unavailable prayer never asks for a toggle that cannot land', () => {
        expect(prayerUpkeepAction({ ...base, protectAvailable: false })).toBe('none');
        expect(prayerUpkeepAction({ ...base, protectAvailable: false, points: 0 })).toBe('drink');
    });

    test('an empty bar out of combat is left alone', () => {
        expect(prayerUpkeepAction({ ...base, inCombat: false, points: 0 })).toBe('none');
    });
});

describe('a fight step holding its protection', () => {
    const held = { ...base, held: true };

    test('keeps it up between swings instead of dropping it out of combat', () => {
        expect(prayerUpkeepAction({ ...held, inCombat: false, protectActive: true })).toBe('none');
        expect(prayerUpkeepAction({ ...held, inCombat: false })).toBe('protect');
    });

    test('drinks at the same floor in or out of combat', () => {
        expect(prayerUpkeepAction({ ...held, inCombat: false, protectActive: true, points: PRAYER_FLOOR })).toBe('drink');
        expect(prayerUpkeepAction({ ...held, protectActive: true, points: PRAYER_FLOOR + 1 })).toBe('none');
    });

    test('holdProtection names the held prayer and null releases it', () => {
        holdProtection('magic');
        expect(QuestPrayerState.held).toBe('magic');
        holdProtection(null);
        expect(QuestPrayerState.held).toBeNull();
    });
});
