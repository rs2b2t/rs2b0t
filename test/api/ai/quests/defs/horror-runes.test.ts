import { describe, expect, test } from 'bun:test';
import { HD_ID, HD_STAGE } from '#/bot/api/ai/quests/defs/horror/areas.js';
import { bossKit } from '#/bot/api/ai/quests/defs/horror/bossKit.js';
import { canHurtMother, juniorSpell, motherReserve, motherSpell, RUNE_ID, runesReady, type Caster } from '#/bot/api/ai/quests/defs/horror/runes.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const AIR_STAFF = 1381;
const WIZARDS_HAT = 579;
const PRAYER_POTION_4 = 2434;

/** The kit's elemental runes with these on top, under a staff of air. */
const caster = (magic: number, runes: Record<string, number>, worn = ['Staff of air']): Caster => {
    const pack: Record<string, number> = { 'Water rune': 120, 'Earth rune': 120, 'Fire rune': 130, ...runes };
    return { magic, worn, held: rune => pack[rune] ?? 0 };
};

describe('the mother\'s runes', () => {
    test('are six casts of each of her four elements', () => {
        const blasts = { 'Death rune': 24, 'Water rune': 18, 'Earth rune': 24, 'Fire rune': 30 };
        expect(Object.fromEntries(motherReserve(caster(59, { 'Death rune': 24 }))!)).toEqual(blasts);
        expect(Object.fromEntries(motherReserve(caster(59, { 'Death rune': 24, 'Air rune': 100 }, []))!)).toEqual({ ...blasts, 'Air rune': 78 });
    });

    test('come from the best tier the pack holds all of', () => {
        expect(motherReserve(caster(59, { 'Death rune': 23, 'Chaos rune': 24 }))?.get('Chaos rune')).toBe(24);
        expect(motherReserve(caster(58, { 'Death rune': 80, 'Chaos rune': 24 }))?.get('Chaos rune')).toBe(24);
        expect(motherReserve(caster(59, { 'Death rune': 23, 'Chaos rune': 23 }))).toBeNull();
        expect(motherReserve(caster(59, { 'Death rune': 24, 'Earth rune': 10 }))).toBeNull();
    });

    test('are never spent on the junior', () => {
        expect(juniorSpell(caster(59, { 'Death rune': 25, 'Chaos rune': 5 }))).toBe('Wind blast');
        expect(juniorSpell(caster(59, { 'Death rune': 24, 'Chaos rune': 5 }))).toBe('Wind bolt');
        expect(juniorSpell(caster(59, { 'Death rune': 24 }))).toBeNull();
        expect(juniorSpell(caster(40, { 'Chaos rune': 24 }))).toBeNull();
        expect(juniorSpell(caster(59, { 'Death rune': 60, 'Air rune': 80 }, []))).toBeNull();
    });

    test('go on her at the best tier each colour can still be paid at', () => {
        expect(motherSpell(caster(59, { 'Death rune': 1, 'Chaos rune': 9 }), 'Fire')).toBe('Fire blast');
        expect(motherSpell(caster(59, { 'Chaos rune': 9 }), 'Fire')).toBe('Fire bolt');
        expect(motherSpell(caster(59, { 'Death rune': 9, 'Chaos rune': 9, 'Fire rune': 4 }), 'Fire')).toBe('Fire bolt');
        expect(motherSpell(caster(59, { 'Death rune': 9, 'Fire rune': 0 }), 'Fire')).toBeNull();
        expect(canHurtMother(caster(59, { 'Death rune': 9, 'Fire rune': 0 }))).toBe(true);
        expect(canHurtMother(caster(59, {}))).toBe(false);
    });
});

describe('runes for the cavern fights', () => {
    test('a half stack kills the junior in two tiers and not in one', () => {
        expect(runesReady(caster(59, { 'Death rune': 40, 'Chaos rune': 40 }), true)).toBe(true);
        expect(runesReady(caster(40, { 'Death rune': 40, 'Chaos rune': 40 }), true)).toBe(false);
        expect(runesReady(caster(40, { 'Death rune': 40, 'Chaos rune': 40 }), false)).toBe(true);
        expect(runesReady(caster(40, { 'Chaos rune': 80 }), true)).toBe(true);
    });

    test('a full kit is enough at the lowest Magic that can hurt her', () => {
        expect(runesReady(caster(13, { 'Mind rune': 300 }), true)).toBe(true);
        expect(runesReady(caster(13, { 'Mind rune': 150 }), true)).toBe(false);
    });

    const snap = (chaos: number, banked = 0): QuestSnapshot => ({
        journal: 'inProgress', inv: new Map([['lobster', 15]]), worn: new Set(), wornIds: new Set([AIR_STAFF, WIZARDS_HAT]),
        invIds: new Map([[PRAYER_POTION_4, 3], [RUNE_ID['Air rune']!, 200], [HD_ID.WATER_RUNE, 60], [HD_ID.EARTH_RUNE, 60],
            [HD_ID.FIRE_RUNE, 65], [HD_ID.DEATH_RUNE, 40], [HD_ID.CHAOS_RUNE, chaos]]),
        bank: new Map(), bankIds: new Map([[HD_ID.CHAOS_RUNE, banked]]), bankKnown: true, bankCoins: 0, noProgress: 0,
        stage: HD_STAGE.REPAIRED_LIGHTHOUSE, magic: 50, prayerLevel: 50, prayer: 50, freeSlots: 0
    });

    test('are topped up before the junior, from the bank or the shop', () => {
        expect(bossKit(snap(40, 500), true, false)).toMatchObject({ kind: 'withdraw', items: [{ id: HD_ID.CHAOS_RUNE }] });
        expect(bossKit(snap(40), true, false)).toMatchObject({ kind: 'buy', item: 'Chaos rune', qty: 40 });
        expect(bossKit(snap(80), true, false)).toBeNull();
    });

    test('send an account that is short back out of the lighthouse', () => {
        expect(bossKit(snap(40, 500), true, true)).toMatchObject({ kind: 'custom', name: 'leave the lighthouse to prepare for the cavern fight' });
        expect(bossKit(snap(80), true, true)).toBeNull();
    });

    test('ask no more than her round once the junior is dead', () => {
        expect(bossKit(snap(40, 500), false, true)).toBeNull();
        expect(bossKit(snap(20, 500), false, true)).toMatchObject({ kind: 'custom' });
    });
});
