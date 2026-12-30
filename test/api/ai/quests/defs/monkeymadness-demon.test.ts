import { describe, expect, test } from 'bun:test';

import { MM_STAGE, MM_TILE } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import {
    arenaLeg, attackDue, demonEatAt, demonGone, demonLeave, demonLeaveAt, demonReady, ownDemon, sigilStep, stepOff, type DemonReading
} from '#/bot/api/ai/quests/defs/monkeymadness/demon.js';
import { decideMonkeyMadness } from '#/bot/api/ai/quests/defs/monkeymadness/index.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import Tile from '#/bot/geometry/Tile.js';

const SIGIL = 4035;
const LOBSTER = 379;
const RING = 2552;
const POTION = 2434;
const LAW = 563;
const AIR = 556;
const FIRE = 554;
const BOW = 861;
const RUNE_ARROW = 892;
const PLATEBODY = 1127;
const KITESHIELD = 1201;
const STACKS = [LAW, AIR, FIRE, 558, RUNE_ARROW];
const ARENA = { x: 2702, z: 9173, level: 1 };
const VARROCK = { x: 3185, z: 3440, level: 0 };
/** Ranged 75's kit: the bow, 110 arrows for the 84 the kill is priced at, the spare potion and one more, and Varrock Teleport twice. */
const KIT = { [SIGIL]: 1, [BOW]: 1, [RUNE_ARROW]: 110, [LAW]: 2, [AIR]: 6, [FIRE]: 2, [RING]: 1, [POTION]: 2, [LOBSTER]: 18 };

const counts = (items: Record<number, number>): Map<number, number> => new Map(Object.entries(items).map(([id, n]) => [Number(id), n]));

interface At { tile?: QuestSnapshot['tile']; pack?: Record<number, number>; worn?: number[]; bank?: Record<number, number>; over?: Partial<QuestSnapshot> }

/** The next step at the Jungle Demon's stage. */
function decide({ tile = VARROCK, pack = {}, worn = [], bank = {}, over = {} }: At): QuestStep {
    const invIds = counts(pack);
    return decideMonkeyMadness({
        journal: 'inProgress', inv: new Map(), invIds, worn: new Set(), wornIds: new Set(worn), noProgress: 0, bankCoins: 0, bankKnown: true,
        bankIds: counts(bank), freeSlots: 28 - [...invIds].reduce((sum, [id, n]) => sum + (STACKS.includes(id) ? 1 : n), 0), tile,
        ranged: 75, attack: 40, magic: 50, prayerLevel: 43, hitpoints: 71, defence: 40, progress: { stage: MM_STAGE.DEMON, flags: new Set() }, ...over
    });
}

const reasonOf = (step: QuestStep): string => step.kind === 'wait' ? step.reason : `a ${step.kind} step`;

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
        const { [SIGIL]: sigil, ...pack } = KIT;
        expect(decide({ pack, bank: { [SIGIL]: sigil } })).toMatchObject({ kind: 'withdraw', items: [{ id: SIGIL, qty: 1 }] });
        const asked = decide({ pack: { [LOBSTER]: 12, [RING]: 1, [POTION]: 7 } });
        expect(asked).toMatchObject({ kind: 'custom', name: 'Monkey Madness: to Ape Atoll' });
    });
});

describe("the Jungle Demon's kit", () => {
    const FIGHT = { kind: 'custom', name: 'Monkey Madness: the Jungle Demon' };

    test('is the arm, its shots, the doses of its price and a teleport, then the sigil is worn from the bank', () => {
        const step = decide({ pack: { [SIGIL]: 1 }, bank: { [BOW]: 1, [RUNE_ARROW]: 900, [LAW]: 50, [AIR]: 90, [FIRE]: 90, [RING]: 1, [POTION]: 9, [LOBSTER]: 99 } });
        const drawn = step.kind === 'withdraw' ? Object.fromEntries(step.items.map(({ id, qty }) => [id, qty])) : {};
        expect(drawn).toEqual({ [BOW]: 1, [RUNE_ARROW]: 110, [LAW]: 2, [AIR]: 6, [FIRE]: 2, [RING]: 1, [POTION]: 2, [LOBSTER]: 18 });
        expect(decide({ pack: KIT })).toMatchObject(FIGHT);
        expect(decide({ pack: KIT, tile: { ...MM_TILE.garkor } })).toMatchObject({ name: 'Monkey Madness: home for the demon kit' });
    });

    test('leaves the slots of what comes off for the bow', () => {
        const worn = [PLATEBODY, KITESHIELD, 1079, 1163];
        const full = { ...KIT, [LOBSTER]: 19 };
        expect(decide({ pack: full })).toMatchObject(FIGHT);
        const step = decide({ pack: full, worn });
        const caps = step.kind === 'deposit' ? step.caps : [];
        const keepIds = step.kind === 'deposit' ? step.keepIds : [];
        expect(caps).toEqual([{ id: LOBSTER, qty: 15 }]);
        expect(keepIds).toContain(BOW);
        expect(keepIds).toContain(RUNE_ARROW);
        expect(decide({ pack: { ...full, [LOBSTER]: 15 }, worn })).toMatchObject(FIGHT);
    });

    test('is not begun with nothing that wins: the wait names what would', () => {
        const step = decide({ pack: { [SIGIL]: 1, [LAW]: 9, [AIR]: 900, [FIRE]: 900, 558: 900 }, bank: { [BOW]: 1, [RUNE_ARROW]: 60 } });
        expect(reasonOf(step)).toContain('a Magic shortbow and 84 Rune arrows');
    });

    test('counts no arrows it cannot see: those in the quiver come off first', () => {
        const { [RUNE_ARROW]: arrows, ...pack } = KIT;
        expect(arrows).toBe(110);
        expect(decide({ pack, worn: [RUNE_ARROW] })).toMatchObject({ kind: 'custom', name: 'Monkey Madness: the worn arrows back in the pack' });
    });

    test('is out of the question under the levels that could win it, and is said so before the quest begins', () => {
        const weak = { ranged: 20, magic: 40 };
        expect(reasonOf(decide({ pack: KIT, over: weak }))).toContain('to bring the demon down by bow or spell');
        expect(reasonOf(decide({ over: { ...weak, journal: 'notStarted' } }))).toContain('to bring the demon down by bow or spell');
        expect(reasonOf(decide({ over: { magic: 24 } }))).toContain('Magic 25');
        expect(decide({ tile: ARENA, over: weak })).toMatchObject(FIGHT);
    });
});

test('in the arena the fight goes on whatever the pack holds and however often it failed', () => {
    expect(decide({ tile: ARENA, worn: [SIGIL] })).toEqual({ kind: 'custom', name: 'Monkey Madness: the Jungle Demon', run: arenaLeg });
});

describe('the arena is left', () => {
    const FINE: DemonReading = {
        hp: 71, maxHp: 71, points: 43, doses: 6, prayerOffMs: 0, shots: 80, fightMs: 60_000, idleMs: 1800, shootingMs: 50_000, pricedMs: 151_200,
        demonHp: 120, demonHpSeen: true
    };

    test('for none of these while the fight goes well', () => {
        expect(demonLeave(FINE)).toBeNull();
        expect(demonLeave({ ...FINE, prayerOffMs: 2500, idleMs: 44_000, fightMs: 18 * 60_000 })).toBeNull();
        expect(demonLeave({ ...FINE, points: 15, doses: 1 })).toBeNull();
        expect(demonLeave({ ...FINE, shootingMs: 400_000, demonHp: 80 })).toBeNull();
    });

    test.each([
        { over: { hp: 62 }, why: '62/71 hitpoints' },
        { over: { points: 0 }, why: 'prayer bar is empty' },
        { over: { prayerOffMs: 2600 }, why: 'has read off for 2600 ms' },
        { over: { points: 20, doses: 0 }, why: 'no prayer potion dose left' },
        { over: { shots: 0 }, why: 'the last shot is gone and the demon at 120/170' },
        { over: { fightMs: 19 * 60_000 }, why: '20 minutes are nearly up' },
        { over: { idleMs: 45_000 }, why: 'no shot has left for 45 seconds' },
        { over: { shootingMs: 303_000 }, why: 'twice the time the kill was priced at' },
        { over: { shootingMs: 303_000, demonHp: 60, demonHpSeen: false }, why: 'twice the time' }
    ])('$why', ({ over, why }) => {
        expect(demonLeave({ ...FINE, ...over })).toContain(why);
    });

    test('and is not entered without the bar, the doses, a teleport spell and the hitpoints', () => {
        expect(demonReady(43, 43, 2, 2, 71, 71, true)).toBeNull();
        expect(demonReady(43, 20, 2, 2, 71, 71, true)).toContain('prayer bar is at 20 of 43');
        expect(demonReady(43, 43, 1, 2, 71, 71, true)).toContain('the fight wants 2');
        expect(demonReady(43, 43, 2, 2, 71, 71, false)).toContain('no teleport spell');
        expect(demonReady(43, 43, 2, 2, 62, 71, true)).toContain('62/71 hitpoints');
    });

    test.each([
        { maxHp: 45, leave: 44, eat: 44 },
        { maxHp: 62, leave: 61, eat: 61 },
        { maxHp: 63, leave: 62, eat: 62 },
        { maxHp: 71, leave: 62, eat: 67 },
        { maxHp: 99, leave: 62, eat: 79 }
    ])('with $maxHp hitpoints at $leave of them, after eating at $eat', ({ maxHp, leave, eat }) => {
        expect(demonLeaveAt(maxHp)).toBe(leave);
        expect(demonEatAt(maxHp)).toBe(eat);
    });

    test('by no account that is full when it comes in', () => {
        for (let maxHp = 45; maxHp <= 99; maxHp++) {
            expect(demonReady(43, 43, 2, 2, maxHp, maxHp, true)).toBeNull();
            expect(demonLeave({ ...FINE, hp: maxHp, maxHp })).toBeNull();
        }
        expect(demonReady(43, 43, 2, 2, 54, 55, true)).toContain('54/55 hitpoints');
    });
});

describe('the fight', () => {
    const demon = (index: number, faces: 'me' | 'another' | 'nobody') => ({ index, targetsMe: () => faces === 'me', targetsAnotherPlayer: () => faces === 'another' });

    test("is with the account's own demon", () => {
        const none = new Set<number>();
        expect(ownDemon([demon(1, 'another'), demon(2, 'me')], none)?.index).toBe(2);
        expect(ownDemon([demon(1, 'another'), demon(2, 'nobody'), demon(3, 'nobody')], none)?.index).toBe(2);
        expect(ownDemon([demon(1, 'another')], none)).toBeNull();
        expect(ownDemon([demon(1, 'nobody'), demon(2, 'nobody')], new Set([1]))?.index).toBe(2);
    });

    test('is won only when its demon goes out of view within a blow of nothing', () => {
        expect(demonGone(false, 9, 170, 15)).toBe('lag');
        expect(demonGone(true, 3, 5, 15)).toBe('lag');
        expect(demonGone(true, 4, 15, 15)).toBe('dead');
        expect(demonGone(true, 4, 16, 15)).toBe('moved');
    });

    test('sends a bow once and again when it stands idle, a spell for every cast', () => {
        const bow = { every: 3 };
        expect(attackDue(bow, 60_000, 0, 0)).toBe(true);
        expect(attackDue(bow, 63_000, 60_000, 0)).toBe(false);
        expect(attackDue(bow, 64_000, 60_000, 0)).toBe(true);
        expect(attackDue(bow, 90_000, 60_000, 88_800)).toBe(false);
        expect(attackDue(bow, 90_000, 60_000, 86_000)).toBe(true);
        const spell = { spell: 'Fire Blast', every: 5 };
        expect(attackDue(spell, 62_400, 60_000, 60_600)).toBe(false);
        expect(attackDue(spell, 63_000, 60_000, 60_600)).toBe(true);
        expect(attackDue(spell, 63_000, 60_000, 57_000)).toBe(false);
        expect(attackDue(spell, 64_900, 60_000, 57_000)).toBe(true);
    });

    test('steps straight away from the demon', () => {
        const centre = new Tile(2700, 9180, 1);
        const from = (x: number, z: number): string => `${stepOff(new Tile(x, z, 1), centre)}`;
        expect(from(2702, 9180)).toBe(`${new Tile(2707, 9180, 1)}`);
        expect(from(2698, 9178)).toBe(`${new Tile(2693, 9173, 1)}`);
        expect(from(2700, 9180)).toBe(`${new Tile(2705, 9180, 1)}`);
    });
});
