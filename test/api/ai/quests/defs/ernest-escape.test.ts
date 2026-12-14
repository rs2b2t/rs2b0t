import { describe, expect, test } from 'bun:test';

import {
    allLeverStates, beliefKey, DOOR_OPEN, DOOR_ROOMS, exitDistance, flipLever, LEVER_ROOM, nextEscapeMove,
    observeDoor, observeLever, type LeverName, type Room
} from '#/bot/api/ai/quests/defs/ernest/escape.js';
import { DOOR_OPEN as BASEMENT_DOOR_OPEN, REGION_BOX, basementRegion } from '#/bot/api/ai/quests/defs/ernest/basement.js';

const BIT: Record<LeverName, number> = { A: 1, B: 2, C: 4, D: 8, E: 16, F: 32 };
const ROOMS: Room[] = ['r1r4', 'r2', 'r5', 'r3', 'r6', 'r9'];

/** Drive the planner against a server holding `bits`, starting with no record of the levers. */
function escape(start: Room, bits: number): { room: Room; moves: number; stuck: boolean } {
    let room = start;
    let server = bits;
    let states = allLeverStates();
    const seen = new Set<string>();
    for (let moves = 0; moves < 80; moves++) {
        if (room === 'entry') return { room, moves, stuck: false };
        seen.add(beliefKey(room, states));
        const move = nextEscapeMove(room, states, seen);
        if (move.kind === 'stuck' || move.kind === 'climb') return { room, moves, stuck: true };
        if (move.kind === 'inspect') {
            states = observeLever(states, move.lever, (server & BIT[move.lever]) !== 0);
        } else if (move.kind === 'pull') {
            server ^= BIT[move.lever];
            states = flipLever(states, move.lever);
        } else {
            const open = DOOR_OPEN[move.door]!(server);
            states = observeDoor(states, move.door, open);
            if (open) room = move.to;
        }
    }
    return { room, moves: 80, stuck: false };
}

describe('Ernest basement escape', () => {
    test('basement.ts still exposes the same door rules', () => {
        expect(BASEMENT_DOOR_OPEN).toBe(DOOR_OPEN);
    });

    test('every lever and door names rooms that exist in the region boxes', () => {
        const regions = new Set(Object.keys(REGION_BOX));
        for (const room of Object.values(LEVER_ROOM)) expect(regions.has(room)).toBe(true);
        for (const [a, b] of Object.values(DOOR_ROOMS)) {
            expect(regions.has(a) && regions.has(b)).toBe(true);
        }
        expect(Object.keys(DOOR_ROOMS).sort()).toEqual(Object.keys(DOOR_OPEN).sort());
    });

    test('the levers stand in the rooms the planner inspects them from', () => {
        expect(basementRegion({ x: 3108, z: 9745, level: 0 })).toBe(LEVER_ROOM.A);
        expect(basementRegion({ x: 3112, z: 9760, level: 0 })).toBe(LEVER_ROOM.C);
        expect(basementRegion({ x: 3097, z: 9767, level: 0 })).toBe(LEVER_ROOM.E);
    });

    test('164 of the 448 room and lever states have a way to the ladder', () => {
        let ways = 0;
        for (const room of ['entry', ...ROOMS] as Room[]) {
            for (let bits = 0; bits < 64; bits++) {
                if (exitDistance(room, bits) !== Infinity) ways++;
            }
        }
        expect(ways).toBe(164);
    });

    test('from every state with a way out, a run with no lever record reaches the ladder', () => {
        let worst = 0;
        for (const room of ROOMS) {
            for (let bits = 0; bits < 64; bits++) {
                if (exitDistance(room, bits) === Infinity) continue;
                const run = escape(room, bits);
                expect(run.room, `${room} with levers ${bits}`).toBe('entry');
                worst = Math.max(worst, run.moves);
            }
        }
        expect(worst).toBeLessThanOrEqual(20);
    });

    test('a state with no way out ends in a stuck verdict, not a loop', () => {
        for (const room of ROOMS) {
            for (let bits = 0; bits < 64; bits++) {
                if (exitDistance(room, bits) !== Infinity) continue;
                const run = escape(room, bits);
                expect(run.stuck, `${room} with levers ${bits}`).toBe(true);
            }
        }
    });

    test('an unknown lever in the room is inspected before anything moves', () => {
        expect(nextEscapeMove('r3', allLeverStates())).toEqual({ kind: 'inspect', lever: 'E' });
    });

    test('the ladder room climbs, and an emptied belief is stuck', () => {
        expect(nextEscapeMove('entry', allLeverStates()).kind).toBe('climb');
        expect(nextEscapeMove('r2', []).kind).toBe('stuck');
    });

    test('the end of the oil-can chain walks straight back through 8to9', () => {
        const chainEnd = BIT.C | BIT.D | BIT.F;
        expect(nextEscapeMove('r9', [chainEnd])).toEqual({ kind: 'door', door: '8to9', to: 'entry' });
    });
});
