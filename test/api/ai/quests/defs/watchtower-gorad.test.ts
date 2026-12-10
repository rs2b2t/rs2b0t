import { describe, expect, test } from 'bun:test';
import { goradSwing, type CampNpc } from '#/bot/api/ai/quests/defs/watchtower/tribes.js';

const gorad = (onUs = false): CampNpc => ({ index: 5, name: 'Gorad', onUs });
const ogre = (onUs: boolean, index = 9): CampNpc => ({ index, name: 'Ogre', onUs });

describe('goradSwing', () => {
    test('a camp ogre on the account is fought before Gorad, since the camp is single-way', () => {
        expect(goradSwing([gorad(true), ogre(true)], -1, true)).toBe(9);
        expect(goradSwing([gorad(), ogre(false, 8), ogre(true)], 5, true)).toBe(9);
    });

    test('an ogre already being hit is left to the swing in progress', () => {
        expect(goradSwing([gorad(), ogre(true)], 9, true)).toBeNull();
    });

    test('with nothing on the account Gorad is attacked', () => {
        expect(goradSwing([gorad(), ogre(false)], -1, false)).toBe(5);
    });

    test('a fight already running with Gorad is left alone', () => {
        expect(goradSwing([gorad(true), ogre(false)], 5, true)).toBeNull();
    });

    test('no Gorad in the scene means nothing to swing at', () => {
        expect(goradSwing([ogre(false)], -1, false)).toBeNull();
    });
});
