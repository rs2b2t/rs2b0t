import { describe, expect, test } from 'bun:test';
import { LEAVE_HARD_RATE, LEAVE_UNPRICED, lastQuarter, leaveOnRate, overPrice, pricedLossPerMinute } from '#/bot/api/ai/quests/fight/leave.js';
import type { Fighter, Foe } from '#/bot/api/ai/quests/fight/melee.js';

const foe: Foe = {
    name: 'Test brute', attack: 40, strength: 40, defence: 30, magic: 40, ranged: 1, hitpoints: 60, attackTicks: 4,
    attackBonus: 10, strengthBonus: 10, defenceBonus: 0, damageType: 'slash'
};
const fighter: Fighter = { attack: 40, strength: 40, defence: 40, magic: 1 };

describe('overPrice', () => {
    test('a priced fight is over at twice its price or 15 a minute over it, whichever is more', () => {
        expect(overPrice(29, 14)).toBe(false);
        expect(overPrice(30, 14)).toBe(true);
        expect(overPrice(80, 40)).toBe(false);
        expect(overPrice(81, 40)).toBe(true);
    });

    test('an unpriced fight is over past the unpriced rate', () => {
        expect(overPrice(LEAVE_UNPRICED, 0)).toBe(false);
        expect(overPrice(LEAVE_UNPRICED + 1, 0)).toBe(true);
    });
});

describe('leaveOnRate', () => {
    test('an opening burst over the price at near full health with food stays in the fight', () => {
        expect(leaveOnRate(39, 14, 58, 61, 10)).toBe(false);
        expect(leaveOnRate(46, 0, 61, 61, 11)).toBe(false);
    });

    test('a rate over the price leaves under half hitpoints, under three food, or past the hard rate', () => {
        expect(leaveOnRate(39, 14, 25, 61, 10)).toBe(true);
        expect(leaveOnRate(39, 14, 58, 61, 2)).toBe(true);
        expect(leaveOnRate(70, 18.6, 15, 61, 0)).toBe(true);
        expect(leaveOnRate(LEAVE_HARD_RATE + 10, 14, 61, 61, 20)).toBe(true);
    });

    test('the last quarter of the foe is fought out past the hard rate while hitpoints and food cover it', () => {
        expect(lastQuarter(25, 150, 7)).toBe(true);
        expect(lastQuarter(38, 150, 7)).toBe(false);
        expect(lastQuarter(25, 150, 4)).toBe(false);
        expect(lastQuarter(0, 0, 7)).toBe(false);
        expect(leaveOnRate(LEAVE_HARD_RATE + 9, 14, 45, 69, 7)).toBe(true);
        expect(leaveOnRate(LEAVE_HARD_RATE + 9, 14, 45, 69, 7, true)).toBe(false);
        expect(leaveOnRate(LEAVE_HARD_RATE + 9, 14, 30, 69, 7, true)).toBe(true);
    });

    test('a rate under the price never leaves, whatever the hitpoints', () => {
        expect(leaveOnRate(20, 14, 5, 61, 0)).toBe(false);
        expect(leaveOnRate(0, 0, 5, 61, 0)).toBe(false);
    });
});

describe('pricedLossPerMinute', () => {
    test('prices a melee foe a minute, and Protect from Melee takes all of it', () => {
        const open = pricedLossPerMinute(foe, fighter);
        expect(open).toBeGreaterThan(0);
        expect(pricedLossPerMinute(foe, fighter, 'melee')).toBe(0);
        expect(pricedLossPerMinute(foe, fighter, 'magic')).toBe(open);
    });

    test('a held protection stops only the zap it covers', () => {
        const caster: Foe = { ...foe, zap: { max: 12, share: 0.5, lands: 'magic' } };
        const both = pricedLossPerMinute(caster, fighter);
        const prayedMelee = pricedLossPerMinute(caster, fighter, 'melee');
        const prayedMagic = pricedLossPerMinute(caster, fighter, 'magic');
        expect(prayedMelee).toBeGreaterThan(0);
        expect(prayedMagic).toBeGreaterThan(0);
        expect(prayedMelee + prayedMagic).toBeCloseTo(both, 6);
        expect(pricedLossPerMinute(caster, fighter, 'missiles')).toBe(both);
    });

    test('a slower foe costs less a minute', () => {
        expect(pricedLossPerMinute({ ...foe, attackTicks: 6 }, fighter)).toBeLessThan(pricedLossPerMinute(foe, fighter));
    });
});
