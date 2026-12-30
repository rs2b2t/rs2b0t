import { describe, expect, test } from 'bun:test';
import { AFFECTION_DONE, COURT_BIT, EMOTE } from '#/bot/api/ai/quests/defs/miscellania/areas.js';
import { nextCourtAct } from '#/bot/api/ai/quests/defs/miscellania/courting.js';

const bits = (...set: number[]): number => set.reduce((all, bit) => all | (1 << bit), 0);
const STAGE_ONE = bits(...COURT_BIT.TALKS[0], COURT_BIT.S1_GIVE);
const STAGE_THREE = bits(...COURT_BIT.TALKS[2]);

describe('Throne of Miscellania courting', () => {
    test('the prince is applauded, the princess gets the dance', () => {
        expect(nextCourtAct(true, 14, STAGE_ONE)).toMatchObject({ kind: 'emote', button: EMOTE.CLAP, bit: COURT_BIT.S1_EMOTE });
        expect(nextCourtAct(false, 14, STAGE_ONE)).toMatchObject({ kind: 'emote', button: EMOTE.DANCE, bit: COURT_BIT.S1_EMOTE });
    });

    test('both take the blown kiss, and nothing is left once the affection is full', () => {
        for (const female of [true, false]) {
            expect(nextCourtAct(female, 33, STAGE_THREE)).toMatchObject({ kind: 'emote', button: EMOTE.BLOW_KISS });
            expect(nextCourtAct(female, AFFECTION_DONE, 0)).toEqual({ kind: 'done' });
        }
    });
});
