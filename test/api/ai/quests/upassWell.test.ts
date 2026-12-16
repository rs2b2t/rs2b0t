import { describe, expect, test } from 'bun:test';

import { insideIbanTemple } from '#/bot/api/ai/quests/defs/upass/areas.js';
import {
    WELL_LANDING, WELL_SEND_HP, onBoltFloor, onWellFace, watchWell, wellSendLine, wellVerdict, type WellSeen
} from '#/bot/api/ai/quests/defs/upass/well.js';

const look = (over: Partial<WellSeen> = {}): WellSeen => ({
    said: '',
    dollHeld: true,
    inTemple: true,
    onFace: false,
    sinceSendMs: 600,
    stillMs: 0,
    onFaceMs: 0,
    ...over
});

describe("Iban's bolts", () => {
    test('the doors landing is off the bolts floor and on the temple floor', () => {
        expect(onBoltFloor(WELL_LANDING)).toBe(false);
        expect(insideIbanTemple(WELL_LANDING)).toBe(true);
    });

    test('the well face is on the bolts floor', () => {
        const face = { x: 2138, z: 4647, level: 1 };
        expect(onWellFace(face)).toBe(true);
        expect(onWellFace({ x: 2138, z: 4648, level: 1 })).toBe(true);
        expect(onBoltFloor(face)).toBe(true);
    });

    test('the rectangle is x 2136-2141, z 4639-4650 on level 1', () => {
        expect(onBoltFloor({ x: 2136, z: 4639, level: 1 })).toBe(true);
        expect(onBoltFloor({ x: 2141, z: 4650, level: 1 })).toBe(true);
        expect(onBoltFloor({ x: 2142, z: 4647, level: 1 })).toBe(false);
        expect(onBoltFloor({ x: 2138, z: 4651, level: 1 })).toBe(false);
        expect(onBoltFloor({ x: 2138, z: 4647, level: 0 })).toBe(false);
    });

    test('a throw starts at four of the hardest bolts, capped by the maximum', () => {
        expect(wellSendLine(69)).toBe(WELL_SEND_HP);
        expect(wellSendLine(35)).toBe(35);
    });
});

describe('the well verdict', () => {
    test('reads the well and the engine lines', () => {
        expect(wellVerdict('You throw the doll of Iban into the pit...')).toBe('thrown');
        expect(wellVerdict('Iban is already dead...')).toBe('dead');
        expect(wellVerdict('The doll is still incomplete.')).toBe('incomplete');
        expect(wellVerdict("I can't reach that!")).toBe('unreached');
    });

    test("the doors' line is not a verdict", () => {
        expect(wellVerdict('Join the damned, mortal!')).toBeNull();
    });
});

describe('watching a throw', () => {
    test('the doll gone is a throw', () => {
        expect(watchWell(look({ dollHeld: false }))).toBe('thrown');
    });

    test('off the temple floor with the doll is a teleport, not a throw', () => {
        expect(watchWell(look({ inTemple: false }))).toBe('left');
    });

    test('a walk a bolt stopped short of the face is cut short, not a long wait', () => {
        expect(watchWell(look({ sinceSendMs: 1_000, stillMs: 1_000 }))).toBeNull();
        expect(watchWell(look({ sinceSendMs: 2_000, stillMs: 1_200 }))).toBe('cut short');
        expect(watchWell(look({ said: "I can't reach that!" }))).toBe('cut short');
    });

    test('on the face the use gets a short window to answer', () => {
        expect(watchWell(look({ onFace: true, sinceSendMs: 3_000, stillMs: 2_000, onFaceMs: 1_000 }))).toBeNull();
        expect(watchWell(look({ onFace: true, onFaceMs: 2_400 }))).toBe('silent');
    });

    test("the doors' line goes on watching", () => {
        expect(watchWell(look({ said: 'Join the damned, mortal!' }))).toBeNull();
    });

    test('Iban gone or an element missing ends the step', () => {
        expect(watchWell(look({ said: 'Iban is already dead...' }))).toBe('dead');
        expect(watchWell(look({ said: 'The doll is still incomplete.' }))).toBe('incomplete');
    });
});
