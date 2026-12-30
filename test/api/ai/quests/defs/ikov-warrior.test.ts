import { describe, expect, test } from 'bun:test';

import { IKOV_TILE, nearSideOfLava } from '#/bot/api/ai/quests/defs/ikov/areas.js';
import { pickWarrior, warriorTaken, type WarriorSighting } from '#/bot/api/ai/quests/defs/ikov/fight.js';

function seen(over: Partial<WarriorSighting> = {}): WarriorSighting {
    return { index: 7, health: 0, totalHealth: 0, inCombat: false, targetsAnother: false, aimedAt: 0, ...over };
}

describe('Temple of Ikov Fire Warrior pick', () => {
    test('a fresh warrior nobody fights is free', () => {
        expect(warriorTaken(seen())).toBeNull();
    });

    test('another player aiming at him takes him', () => {
        expect(warriorTaken(seen({ aimedAt: 1 }))).toContain('attacking him');
    });

    test('him fighting another player takes him', () => {
        expect(warriorTaken(seen({ targetsAnother: true, inCombat: true }))).toContain('another player');
    });

    test('facing another player out of combat is not a fight', () => {
        expect(warriorTaken(seen({ targetsAnother: true }))).toBeNull();
    });

    // Why: the hero points of someone else's hits stay on him, so a kill now may move only their stage.
    test('a hurt bar takes him', () => {
        expect(warriorTaken(seen({ health: 30, totalHealth: 59 }))).toContain('hurt');
    });

    test('a full bar is free', () => {
        expect(warriorTaken(seen({ health: 59, totalHealth: 59 }))).toBeNull();
    });

    test('no warrior in view raises one', () => {
        expect(pickWarrior([], -1)).toEqual({ kind: 'raise' });
    });

    test('a free warrior is shot', () => {
        expect(pickWarrior([seen({ index: 3, aimedAt: 2 }), seen({ index: 9 })], -1)).toEqual({ kind: 'shoot', index: 9 });
    });

    test('every warrior taken waits, with the reasons', () => {
        const move = pickWarrior([seen({ aimedAt: 1 })], -1);
        expect(move.kind).toBe('wait');
        expect(move.kind === 'wait' && move.why).toContain('attacking him');
    });

    test('our own warrior is kept even once hurt', () => {
        expect(pickWarrior([seen({ index: 4, health: 10, totalHealth: 59 })], 4)).toEqual({ kind: 'shoot', index: 4 });
    });
});

describe('Temple of Ikov sides of the lava', () => {
    test('the surface and the near-side rooms are short of the guardians', () => {
        expect(nearSideOfLava(IKOV_TILE.TEMPLE_LADDER)).toBe(true);
        expect(nearSideOfLava(IKOV_TILE.ENTRANCE)).toBe(true);
        expect(nearSideOfLava(IKOV_TILE.FEAR_GATE_NORTH)).toBe(true);
        expect(nearSideOfLava(IKOV_TILE.TRAP_LEVER)).toBe(true);
        expect(nearSideOfLava(IKOV_TILE.FIRE_WARRIOR_SPAWN)).toBe(true);
        expect(nearSideOfLava(IKOV_TILE.WINELDA)).toBe(true);
    });

    test('the ferry landing, the shiny key and the guardians are across', () => {
        expect(nearSideOfLava(IKOV_TILE.WINELDA_LANDING)).toBe(false);
        expect(nearSideOfLava(IKOV_TILE.SHINY_KEY_SPAWN)).toBe(false);
        expect(nearSideOfLava(IKOV_TILE.GUARDIANS)).toBe(false);
        expect(nearSideOfLava(IKOV_TILE.MCGRUBOR_LADDER)).toBe(false);
    });
});
