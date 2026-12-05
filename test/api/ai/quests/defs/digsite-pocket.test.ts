import { describe, expect, test } from 'bun:test';

import { pocketFloor, pocketResume } from '#/bot/api/ai/quests/defs/digsite/supplies.js';

describe('digsite pickpocket hitpoint floor', () => {
    test('never steals at or under 4, or a quarter of a larger pool', () => {
        expect(pocketFloor(10)).toBe(4);
        expect(pocketFloor(16)).toBe(4);
        expect(pocketFloor(40)).toBe(10);
        expect(pocketFloor(99)).toBe(24);
    });

    test('a foodless rest climbs back to half before stealing again', () => {
        expect(pocketResume(10)).toBe(5);
        expect(pocketResume(40)).toBe(20);
        expect(pocketResume(99)).toBe(50);
    });

    test('the resume point is always above the floor', () => {
        for (let max = 1; max <= 99; max++) {
            expect(pocketResume(max)).toBeGreaterThan(pocketFloor(max));
        }
    });
});
