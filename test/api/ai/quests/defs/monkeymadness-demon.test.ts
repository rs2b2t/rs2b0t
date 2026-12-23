import { describe, expect, test } from 'bun:test';

import { MM_STAGE, MM_TILE } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { demonLeg, sigilStep } from '#/bot/api/ai/quests/defs/monkeymadness/demon.js';
import { decideMonkeyMadness } from '#/bot/api/ai/quests/defs/monkeymadness/index.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';

const SIGIL = 4035;
const LOBSTER = 379;
const RING = 2552;
const POTION = 2434;
const ARENA = { x: 2702, z: 9173, level: 1 };
const VARROCK = { x: 3185, z: 3440, level: 0 };

const counts = (items: Record<number, number>): Map<number, number> => new Map(Object.entries(items).map(([id, n]) => [Number(id), n]));

interface At { tile?: QuestSnapshot['tile']; pack?: Record<number, number>; worn?: number[]; bank?: Record<number, number> }

/** The next step at the Jungle Demon's stage. */
function decide({ tile = VARROCK, pack = {}, worn = [], bank = {} }: At): QuestStep {
    const invIds = counts(pack);
    return decideMonkeyMadness({
        journal: 'inProgress', inv: new Map(), invIds, worn: new Set(), wornIds: new Set(worn), noProgress: 0, bankCoins: 0, bankKnown: true,
        bankIds: counts(bank), freeSlots: 28 - [...invIds.values()].reduce((sum, n) => sum + n, 0), tile,
        magic: 50, prayerLevel: 43, hitpoints: 71, defence: 40, progress: { stage: MM_STAGE.DEMON, flags: new Set() }
    });
}

describe('the sigil', () => {
    test('one in the pack is worn, one still worn comes off first', () => {
        expect(sigilStep(1, false)).toBe('wear');
        expect(sigilStep(1, true)).toBe('wear');
        expect(sigilStep(0, true)).toBe('take off');
        expect(sigilStep(0, false)).toBe('missing');
    });

    test('one worn on an earlier visit comes off wherever the account stands but the arena', () => {
        const off = { kind: 'custom', name: 'Monkey Madness: the worn sigil back in the pack' };
        expect(decide({ worn: [SIGIL], pack: { [LOBSTER]: 12, [RING]: 1, [POTION]: 7 } })).toMatchObject(off);
        expect(decide({ worn: [SIGIL], pack: { [LOBSTER]: 12, [RING]: 1, [POTION]: 7 }, tile: { ...MM_TILE.garkor } })).toMatchObject(off);
        expect(decide({ worn: [SIGIL], tile: ARENA })).not.toMatchObject(off);
    });

    test('a banked one is drawn with the kit, and Waymottin is asked only when the bank holds none', () => {
        const pack = { [LOBSTER]: 12, [RING]: 1, [POTION]: 7 };
        expect(decide({ pack, bank: { [SIGIL]: 1 } })).toMatchObject({ kind: 'withdraw', items: [{ id: SIGIL, qty: 1 }] });
        expect(decide({ pack })).toMatchObject({ kind: 'custom', name: 'Monkey Madness: to Ape Atoll' });
    });
});

test('in the arena the fight goes on whatever the pack holds and however often it failed', () => {
    expect(decide({ tile: ARENA, worn: [SIGIL] })).toEqual({ kind: 'custom', name: 'Monkey Madness: the Jungle Demon', run: demonLeg });
});
