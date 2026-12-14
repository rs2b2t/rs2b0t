import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { foeByNpc, type Foe } from '#/bot/api/ai/quests/fight/melee.js';
import {
    BITE_TICKS,
    SPELL_MAX_HIT,
    castPlan,
    fightStartHp,
    foeEatLine,
    foodBites,
    foodPoolHeal,
    judgeFight,
    meleeOdds,
    pickBite,
    prayerDosePoints,
    simulateFight,
    spareBites,
    spellsOf,
    type FightSimResult
} from '#/bot/api/ai/quests/fight/model.js';
import { strikeSpell } from '#/bot/api/ai/quests/strike.js';
import { highestSpell } from './spells.fixture.js';

const CONTENT = process.env.CONTENT_DIR ?? join(homedir(), 'code', 'rs2b2t-content');
const ogre = foeByNpc(270)!;
const captain = foeByNpc(830)!;

const won = (over: Partial<FightSimResult>): FightSimResult => ({ won: true, ticks: 100, minHp: 20, endHp: 20, bitesUsed: 0, bitesLeft: [], done: [], ...over });

describe('food', () => {
    test('bites come food by food in the policy order, each cake form with its bites left', () => {
        const inv = new Map([['shark', 2], ['cake', 2], ['2/3 cake', 1], ['chocolate slice', 1], ['coins', 500], ['air rune', 99]]);
        const foods = ['Shark', 'Cake', 'Chocolate cake'];
        expect(foodBites(inv, foods)).toEqual([20, 20, 4, 4, 4, 4, 4, 4, 4, 4, 5]);
        expect(foodPoolHeal(inv, foods)).toBe(2 * 20 + 2 * 12 + 8 + 5);
    });

    test('the host eats the first bite that heals without overheal, else any bite at the floor or the line', () => {
        expect(pickBite([20, 4], 40, 53)).toBe(1);
        expect(pickBite([20, 4], 33, 53)).toBe(0);
        expect(pickBite([20], 6, 20)).toBe(-1);
        expect(pickBite([20], 5, 20)).toBe(0);
        expect(pickBite([20], 12, 20, 12)).toBe(0);
        expect(pickBite([], 1, 20)).toBe(-1);
    });
});

describe('foeEatLine', () => {
    const cases: [string, number, number, number, number][] = [
        ['the ogre (8) on 53 hitpoints, a line of 14', 14, 8, 53, 16],
        ['the scorpion (5): the line of 14 stays', 14, 5, 53, 14],
        ['Bouncer (13) on 53 hitpoints', 14, 13, 53, 26],
        ['Mordred (5) on 53: the line of 12 stays', 12, 5, 53, 12],
        ['never over three quarters: a foe of 30 on 40 hitpoints', 14, 30, 40, 30],
        ['unless the base line already is', 35, 30, 40, 35],
        ['hitpoints unread', 14, 8, 0, 16],
        ['a base that never eats never eats', 0, 13, 53, 0]
    ];
    test.each(cases)('%s', (_name, base, peak, maxHp, want) => {
        expect(foeEatLine(base, peak, maxHp)).toBe(want);
    });
});

test('fightStartHp is four peak hits or four fifths of max HP, capped at max HP', () => {
    const cases: [number, number, number][] = [[53, 8, 42], [53, 5, 42], [53, 13, 52], [53, 20, 53], [28, 13, 28], [0, 8, 0]];
    for (const [maxHp, peak, want] of cases) expect([maxHp, peak, fightStartHp(maxHp, peak)]).toEqual([maxHp, peak, want]);
});

describe('simulateFight', () => {
    const harmless: Foe = { ...ogre, name: 'post', attack: 1, strength: 1, defence: 1, hitpoints: 10, attackTicks: 4, attackBonus: 0, strengthBonus: 0 };
    const tough = { attack: 1, strength: 1, defence: 99, magic: 1 };

    test('acts on ticks 1, 5, 9, 13 and 17 to take a 10 hitpoint foe with 2 an action', () => {
        const res = simulateFight({ foe: harmless, fighter: tough, hp: 20, maxHp: 20, bites: [], phases: [{ name: 'poke', perAction: 2, actionTicks: 4, actions: 0 }], scale: 0.0001 });
        expect([res.won, res.ticks, res.done[0]]).toEqual([true, 17, 5]);
    });

    test('runs out of phases when the offence is spent', () => {
        const res = simulateFight({ foe: harmless, fighter: tough, hp: 20, maxHp: 20, bites: [], phases: [{ name: 'one poke', perAction: 2, actionTicks: 4, actions: 1 }], scale: 0.0001, maxTicks: 50 });
        expect([res.won, res.how]).toEqual([false, 'has nothing left to attack with']);
    });

    test('a foe that hits hard every tick kills a 20 hitpoint account inside ten ticks', () => {
        const killer: Foe = { ...harmless, name: 'killer', attack: 200, strength: 300, hitpoints: 100, attackTicks: 1 };
        const res = simulateFight({ foe: killer, fighter: { ...tough, defence: 1 }, hp: 20, maxHp: 20, bites: [], phases: [{ name: 'poke', perAction: 1, actionTicks: 4, actions: 0 }] });
        expect([res.won, res.how]).toEqual([false, 'dies']);
        expect(res.ticks).toBeLessThanOrEqual(10);
    });

    test('eats at the line, heals capped at max HP and delays the next action', () => {
        const biter: Foe = { ...harmless, name: 'biter', attack: 200, strength: 100, hitpoints: 1000 };
        const res = simulateFight({ foe: biter, fighter: { ...tough, defence: 1 }, hp: 20, maxHp: 20, eatLine: 12, maxTicks: 30, bites: [20, 20, 20, 20], phases: [{ name: 'poke', perAction: 1, actionTicks: 4, actions: 0 }] });
        expect(res.bitesUsed).toBeGreaterThanOrEqual(1);
        expect(res.minHp).toBeGreaterThan(0);
        expect(res.how).toBe('runs out of time');
        expect(res.done[0]).toBeLessThan(Math.ceil(30 / 4));
        expect(BITE_TICKS).toBe(3);
    });

    test('Protect from Melee stops the melee and drains a point every five ticks, with a dose at the floor', () => {
        const prayer = { points: 26, level: 50, doses: 1 };
        const base = { foe: ogre, fighter: { attack: 1, strength: 1, defence: 1, magic: 1 }, hp: 50, maxHp: 50, bites: [], phases: [], maxTicks: 60 };
        const prayed = simulateFight({ ...base, prayer });
        expect(prayed.minHp).toBe(50);
        expect(prayed.prayerLeft).toEqual({ points: 26 - 1 + prayerDosePoints(50) - 11, level: 50, doses: 0 });
        expect(simulateFight(base).minHp).toBeLessThan(50);
    });

    test('under Prayer 43 the supply buys no Protect from Melee against a Lesser demon', () => {
        const demon = foeByNpc(82)!;
        const base = { foe: demon, fighter: { attack: 1, strength: 1, defence: 1, magic: 1 }, hp: 80, maxHp: 80, bites: [], phases: [], maxTicks: 50 };
        const low = simulateFight({ ...base, prayer: { points: 42, level: 42, doses: 0 } });
        expect(low.minHp).toBeLessThan(80);
        expect(low.prayerLeft).toEqual({ points: 42, level: 42, doses: 0 });
        expect(simulateFight({ ...base, prayer: { points: 43, level: 43, doses: 0 } }).minHp).toBe(80);
    });

    test('other attackers hit through the prayer unless they melee too', () => {
        const base = { foe: { ...ogre, hitpoints: 10 }, fighter: { attack: 1, strength: 1, defence: 1, magic: 1 }, hp: 50, maxHp: 50, bites: [], phases: [], maxTicks: 20, extra: 0.5, prayer: { points: 40, level: 50, doses: 0 } };
        expect(simulateFight(base).minHp).toBeCloseTo(50 - 20 * 0.5 * 1.25, 9);
        expect(simulateFight({ ...base, protectExtra: true }).minHp).toBe(50);
    });
});

describe('judgeFight', () => {
    test('a win that dips under the hardest hit or eats every bite is no win to enter on', () => {
        expect(judgeFight(won({ minHp: 20, bitesUsed: 5 }), ogre, 20).ok).toBe(true);
        expect(judgeFight(won({ minHp: 7, bitesUsed: 5 }), ogre, 20).ok).toBe(false);
        expect(judgeFight(won({ minHp: 30, bitesUsed: 20 }), ogre, 20).ok).toBe(false);
        expect(judgeFight(won({ won: false, how: 'dies' }), ogre, 20).ok).toBe(false);
        expect(spareBites(5)).toBe(1);
        expect(spareBites(25)).toBe(2);
    });

    test('an empty pack is said as missing food, not as a lost fight', () => {
        const empty = judgeFight(won({ minHp: 30 }), captain, 0);
        expect(empty.ok).toBe(false);
        expect(empty.why).toContain('the pack holds no food');
        expect(empty.why).toContain('Mercenary Captain');
        expect(empty.why).not.toContain('0 of the 0');
        expect(judgeFight(won({ won: false, how: 'dies' }), captain, 0).why).toContain('lose to');
    });
});

describe('castPlan', () => {
    test('falls down the spell list when the best spell runs dry, leaving the stock as it was', () => {
        const stock = new Map([['chaos rune', 1], ['air rune', 20], ['fire rune', 40], ['mind rune', 5]]);
        const plan = castPlan(stock, [], 55, highestSpell, 400);
        expect(plan[0]).toMatchObject({ name: 'Fire Bolt', actions: 1 });
        expect(plan[1]?.name).toBe('Fire Strike');
        expect(spellsOf(plan).startsWith('1 Fire Bolt, then ')).toBe(true);
        expect(stock.get('chaos rune')).toBe(1);
    });

    test('a worn staff of air pays the air', () => {
        const plan = castPlan(new Map([['mind rune', 3]]), ['Staff of air'], 5, highestSpell, 400);
        expect(plan).toHaveLength(1);
        expect(plan[0]).toMatchObject({ name: 'Wind Strike', actions: 3 });
    });

    test('the quest Strike picker casts by damage budget and never a Bolt', () => {
        const plan = castPlan(new Map([['chaos rune', 1], ['air rune', 20], ['fire rune', 40], ['mind rune', 5]]), [], 55, strikeSpell, 400);
        expect(plan[0]?.name).toBe('Fire Strike');
        expect(plan.some(p => p.name.endsWith('Bolt'))).toBe(false);
    });
});

test('meleeOdds refuses a swing that cannot finish the foe and names the swing', () => {
    expect(meleeOdds(ogre, { attack: 0, strength: 0, defence: 1, magic: 1 }, 50, 50, 60, []).why).toContain('no swing');
    const weak = meleeOdds(ogre, { attack: 1, strength: 1, defence: 1, magic: 1 }, 30, 53, 60, [4, 4]);
    expect(weak.ok).toBe(false);
    expect(weak.why).toContain('meleeing Khazard Ogre from 30 hitpoints');
    expect(meleeOdds(captain, { attack: 70, strength: 70, defence: 70, magic: 1 }, 70, 70, 80, Array(10).fill(20)).ok).toBe(true);
});

describe.skipIf(!existsSync(join(CONTENT, 'scripts')))('spell max hits (content-gated)', () => {
    test('match magic_combat_spells.dbrow', () => {
        const text = readFileSync(join(CONTENT, 'scripts', 'skill_combat', 'configs', 'magic', 'magic_combat_spells.dbrow'), 'utf8');
        const found: Record<string, number> = {};
        for (const block of text.split(/\n\s*\n/)) {
            const name = /data=name,(.+)/.exec(block)?.[1]?.trim();
            const max = /data=maxhit,(\d+)/.exec(block)?.[1];
            if (name && max && SPELL_MAX_HIT[name] !== undefined) found[name] = Number(max);
        }
        expect(found).toEqual({ ...SPELL_MAX_HIT });
    });
});
