import { describe, expect, test } from 'bun:test';

import { BURN_TILES, EVENT_HOLD_CAP_MS, EVENT_SQUARES, EventClock, HELD_GAP_MS, burnVerdict, canLightHere, inEventSquare, nextBurnTile } from '#/bot/api/ai/quests/defs/mortton/burn.js';

const none = (): boolean => false;
const key = (t: { x: number; z: number }): string => `${t.x},${t.z}`;

describe("Shades of Mort'ton serum burn", () => {
    test('the burn tiles are the alley east of the log house, never its rooms', () => {
        expect(BURN_TILES).toHaveLength(12);
        for (const t of BURN_TILES) {
            expect(t.x).toBeGreaterThanOrEqual(3249);
            expect(t.x).toBeLessThanOrEqual(3252);
            expect(t.z).toBeGreaterThanOrEqual(3393);
            expect(t.z).toBeLessThanOrEqual(3395);
            expect(t.level).toBe(0);
        }
        expect(key(BURN_TILES[0])).toBe('3252,3394');
    });

    test('from the log spawns the walk goes to the nearest open burn tile', () => {
        expect(key(nextBurnTile({ x: 3243, z: 3396, level: 0 }, none)!)).toBe('3249,3394');
    });

    test('a tile with a fire or a refusal is passed over', () => {
        const taken = new Set(['3252,3394', '3251,3394']);
        const next = nextBurnTile({ x: 3252, z: 3394, level: 0 }, t => taken.has(key(t)));
        expect(next).not.toBeNull();
        expect(taken.has(key(next!))).toBe(false);
    });

    test('every tile taken leaves nowhere to light', () => {
        expect(nextBurnTile({ x: 3250, z: 3394, level: 0 }, () => true)).toBeNull();
    });

    test('a light goes out only from a free burn tile', () => {
        expect(canLightHere({ x: 3250, z: 3394, level: 0 }, none)).toBe(true);
        expect(canLightHere({ x: 3245, z: 3395, level: 0 }, none)).toBe(false);
        expect(canLightHere({ x: 3250, z: 3394, level: 0 }, () => true)).toBe(false);
    });

    test('the clock stops while a random event holds the player', () => {
        const clock = new EventClock(0);
        clock.sample(60_000, false);
        clock.sample(166_000, true);
        clock.sample(200_000, false);
        expect(clock.spent).toBe(94_000);
        expect(clock.held).toBe(106_000);
    });

    test('an inner wait hands its event time back to the outer budget', () => {
        const clock = new EventClock(0);
        clock.sample(200_000, false);
        clock.credit(106_000);
        expect(clock.spent).toBe(94_000);
        expect(clock.held).toBe(106_000);
    });

    test('ashes lost to a random event are burnt again, not failed', () => {
        expect(burnVerdict(true, 0)).toBe('ashes');
        expect(burnVerdict(false, 106_000)).toBe('lost');
        expect(burnVerdict(false, 0)).toBe('failed');
    });

    test('the maze and the mime squares count as an event', () => {
        const squares = [{ mx: 45, mz: 71 }, { mx: 31, mz: 74 }];
        expect(inEventSquare({ x: 2910, z: 4576, level: 0 }, squares)).toBe(true);
        expect(inEventSquare({ x: 3250, z: 3394, level: 0 }, squares)).toBe(false);
    });
});

describe("Shades of Mort'ton burn clock gaps", () => {
    test('a long gap between the ashes wait polls counts as held', () => {
        const clock = new EventClock(0, HELD_GAP_MS);
        clock.sample(600, false);
        clock.sample(90_600, false);
        clock.sample(91_200, false);
        expect(clock.spent).toBe(1200);
        expect(clock.held).toBe(90_000);
    });

    test('the outer budget counts its own long walks as spent', () => {
        const clock = new EventClock(0);
        clock.sample(60_000, false);
        expect(clock.spent).toBe(60_000);
        expect(clock.held).toBe(0);
    });

    test('the event squares are the maze and the mime', () => {
        expect(EVENT_SQUARES).toHaveLength(2);
        expect(EVENT_HOLD_CAP_MS).toBeGreaterThan(0);
    });
});
