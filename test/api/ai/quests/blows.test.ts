import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { biteLine, blowsComing } from '#/bot/api/ai/quests/blows.js';
import { PLAYER_FACE_BASE } from '#/bot/api/game/Game.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { PrayerFlick } from '#/bot/api/prayer/PrayerFlick.js';

const SLOT = 7;
const ICE_WARRIOR = 125, ICE_GIANT = 111, SQUIRE = 606;

function npc(id: number, over: Partial<NpcSnapshot> = {}): NpcSnapshot {
    return {
        id, index: id, name: String(id), tile: { x: 3049, z: 9567, level: 0 }, distance: 1, level: 1, size: 1, ops: ['Attack'], anim: -1,
        inCombat: false, health: 0, totalHealth: 0, faceEntity: PLAYER_FACE_BASE + SLOT, ...over
    };
}

describe('the blows coming at the account', () => {
    let npcs: NpcSnapshot[] = [];
    let up = false;

    beforeEach(() => {
        npcs = [];
        up = false;
        spyOn(reader, 'npcs').mockImplementation(() => npcs);
        spyOn(reader, 'selfSlot').mockReturnValue(SLOT);
        spyOn(Prayer, 'active').mockImplementation(() => up);
        spyOn(PrayerFlick, 'running').mockReturnValue(false);
    });

    afterEach(() => mock.restore());

    test('are the hardest hits of every npc that has turned on it', () => {
        expect(blowsComing()).toBe(0);
        npcs = [npc(ICE_WARRIOR), npc(ICE_GIANT)];
        expect(blowsComing()).toBe(6 + 7);
    });

    test('leave out one that faces elsewhere, one that is dying and one nobody can fight', () => {
        npcs = [npc(ICE_WARRIOR, { faceEntity: -1 }), npc(ICE_WARRIOR, { totalHealth: 59 }), npc(SQUIRE, { ops: ['Talk-to'] })];
        expect(blowsComing()).toBe(0);
    });

    test('are what the account eats at, up to three quarters of its bar', () => {
        expect(biteLine(40)).toBe(5);
        npcs = [npc(ICE_WARRIOR)];
        expect(biteLine(40)).toBe(6);
        npcs = [npc(ICE_WARRIOR), npc(ICE_GIANT)];
        expect(biteLine(40)).toBe(13);
        expect(biteLine(12)).toBe(9);
    });

    test('count for nothing under Protect from Melee', () => {
        npcs = [npc(ICE_WARRIOR), npc(ICE_GIANT)];
        up = true;
        expect(biteLine(40)).toBe(5);
    });
});
