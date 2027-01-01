import { describe, expect, test } from 'bun:test';
import { NPC_COMBAT_DB } from '#/bot/data/npccombatdb.js';
import { castPhase, castsToKill, lossWhileCasting } from '#/bot/api/ai/quests/fight/casts.js';
import { fighterVs, foeByNpc, wornBonuses } from '#/bot/api/ai/quests/fight/melee.js';
import { CAST_TICKS } from '#/bot/api/ai/quests/fight/model.js';
import { prepareStrikes, strikesFor, strikesLeft, strikeSpell } from '#/bot/api/ai/quests/strike.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { xpAtLevel } from '#/bot/paint/levelProgress.js';

const BLACK_DEMON = { npc: 677 };
const DAD = { npc: 1125, hitpoints: 101, healTicks: 10 };
const HIT: Record<string, number> = { 'Wind Strike': 2, 'Water Strike': 4, 'Earth Strike': 6, 'Fire Strike': 8 };

function seeded(seed: number): () => number {
    return () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

/** Casts one fight takes on the content's own rolls. */
function play(magic: number, foe: { npc: number; hitpoints?: number; healTicks?: number }, roll: () => number): number {
    const row = NPC_COMBAT_DB[foe.npc]!;
    const full = foe.hitpoints ?? row.hitpoints;
    const top = HIT[strikeSpell(magic)!]!;
    const upTo = (most: number): number => Math.floor(roll() * (most + 1));
    let xp = xpAtLevel(magic);
    let casts = 0;
    let ticks = 0;
    for (let left = full; left > 0;) {
        casts++;
        const hit = upTo((magic + 9) * 64) > upTo((row.magic + 9) * (row.magicDefence + 64)) ? upTo(top) : 0;
        left -= hit;
        xp += 5.5 + 2 * hit;
        while (xp >= xpAtLevel(magic + 1)) magic++;
        for (let i = 0; i < 5; i++) if (++ticks % (foe.healTicks ?? 100) === 0 && left > 0 && left < full) left++;
    }
    return casts;
}

describe('casts to kill', () => {
    test('covers nearly every fight played out on the rolls', () => {
        for (const [magic, foe] of [[1, BLACK_DEMON], [13, BLACK_DEMON], [13, DAD], [30, DAD]] as const) {
            const casts = castsToKill(magic, strikeSpell(magic)!, [foe])!;
            const roll = seeded(magic);
            const fights = Array.from({ length: 1000 }, () => play(magic, foe, roll));
            expect(fights.filter(taken => taken <= casts).length).toBeGreaterThan(950);
            expect(casts).toBeLessThan(2.2 * fights.reduce((sum, taken) => sum + taken, 0) / fights.length);
        }
    });

    test('a foe that heals faster than the spell hurts it is out of reach', () => {
        expect(castsToKill(1, 'Wind Strike', [DAD])).toBeNull();
    });

    test('a chain costs less than its fights apart, as it carries one margin', () => {
        const apart = castsToKill(13, 'Fire Strike', [BLACK_DEMON])!;
        expect(castsToKill(13, 'Fire Strike', [BLACK_DEMON, BLACK_DEMON])).toBeLessThan(2 * apart);
    });

    test('a higher level asks for fewer casts', () => {
        const casts = [1, 5, 9, 13, 40].map(magic => castsToKill(magic, strikeSpell(magic)!, [BLACK_DEMON])!);
        expect(casts).toEqual([...casts].sort((a, b) => b - a));
    });
});

test('a spell thrown for the whole fight deals what its rolls give on average', () => {
    const foe = foeByNpc(BLACK_DEMON.npc)!;
    const phase = castPhase(13, 'Fire Strike', foe);
    const roll = seeded(7);
    const upTo = (most: number): number => Math.floor(roll() * (most + 1));
    let dealt = 0;
    for (let i = 0; i < 20_000; i++) dealt += upTo(22 * 64) > upTo((foe.magic + 9) * (foe.magicDefence! + 64)) ? upTo(8) : 0;
    expect(phase.perAction).toBeCloseTo(dealt / 20_000, 1);
    expect(phase).toMatchObject({ actionTicks: CAST_TICKS, actions: 0 });
    expect(castPhase(13, 'no such spell', foe).perAction).toBe(0);
});

describe('casting with the foe beside the account', () => {
    const loss = (npc: number, level: number): number => {
        const foe = foeByNpc(npc)!;
        const me = fighterVs({ attack: level, strength: level, defence: level, magic: level }, wornBonuses([]), foe);
        return lossWhileCasting(foe, me, castsToKill(level, strikeSpell(level)!, [{ npc }])!);
    };

    test('costs a new account more than it has, and a trained one little', () => {
        expect(loss(897, 1)).toBeGreaterThan(10);
        expect(loss(897, 40)).toBeLessThan(10);
        expect(loss(898, 40)).toBeGreaterThan(loss(897, 40));
    });
});

describe('Strikes packed for a chain of foes', () => {
    const snapshot = (extra: Partial<QuestSnapshot> = {}): QuestSnapshot => ({
        journal: 'inProgress', inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 10000,
        magic: 13, bankKnown: true, bank: new Map([['mind rune', 900], ['air rune', 900], ['fire rune', 900]]), freeSlots: 20, ...extra
    });

    test('draws what the model asks for', () => {
        const casts = castsToKill(13, 'Fire Strike', [BLACK_DEMON])!;
        expect(strikesFor(snapshot(), [BLACK_DEMON])).toEqual(prepareStrikes(snapshot(), [], [], casts));
        expect(strikesFor(snapshot(), [BLACK_DEMON])).toMatchObject({ kind: 'withdraw', items: [{ name: 'Mind rune', qty: casts }, { qty: 3 * casts }, { qty: 2 * casts }] });
    });

    test('says why when no number of casts would do', () => {
        expect(strikesFor(snapshot({ magic: 1 }), [DAD])).toMatchObject({ kind: 'wait' });
    });

    test('a pack without a full cast in it is empty', () => {
        expect(strikesLeft(snapshot({ inv: new Map([['mind rune', 5]]) }))).toBe(false);
        expect(strikesLeft(snapshot({ inv: new Map([['mind rune', 5], ['air rune', 5]]) }))).toBe(true);
        expect(strikesLeft(snapshot({ inv: new Map([['mind rune', 5]]), worn: new Set(['staff of air']) }))).toBe(true);
    });
});
