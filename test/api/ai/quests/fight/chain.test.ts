import { describe, expect, test } from 'bun:test';
import { fightChain, type FightChainInput } from '#/bot/api/ai/quests/fight/chain.js';
import { foeByNpc, foePerAttack, fighterVs, wornBonuses, type Foe } from '#/bot/api/ai/quests/fight/melee.js';
import { FIGHT_INCOMING_SCALE, foodBites } from '#/bot/api/ai/quests/fight/model.js';
import { strikeSpell } from '#/bot/api/ai/quests/strike.js';
import { highestSpell } from './spells.fixture.js';

const ogre = foeByNpc(270)!;
const scorpion = foeByNpc(271)!;
const bouncer = foeByNpc(269)!;
const arena = [ogre, scorpion, bouncer];

function arenaOdds(maxHp: number, magic: number, defence: number, runes: [string, number][], food: [string, number][], foes: Foe[] = arena, over: Partial<FightChainInput> = {}) {
    return fightChain({
        foes,
        fighter: { attack: 1, strength: 1, defence, magic },
        hp: maxHp,
        maxHp,
        bites: foodBites(new Map(food), ['Shark', 'Cake']),
        casts: { runes: new Map(runes), wielded: [], choose: highestSpell },
        meleeAfterCasts: true,
        ...over
    });
}

describe('the Fight Arena chain', () => {
    test('the cake account beats the ogre and the scorpion and dies to Bouncer', () => {
        const odds = arenaOdds(53, 55, 30, [['mind rune', 200], ['fire rune', 224], ['air rune', 400]], [['cake', 22]]);
        expect(odds.ok).toBe(false);
        expect(odds.sims.map(s => s.won)).toEqual([true, true, false]);
        expect(odds.why).toContain('Bouncer');
        expect(odds.why).toContain('dies');
        expect(odds.why).toContain('foe 3 of 3');
    });

    test('the host eats a cake whenever one fits, so the ogre costs bites, not hitpoints', () => {
        const odds = arenaOdds(53, 55, 30, [['mind rune', 200], ['fire rune', 224], ['air rune', 400]], [['cake', 22]]);
        expect(53 - odds.sims[0]!.minHp).toBeLessThan(10);
        expect(odds.sims[0]!.bitesUsed).toBeGreaterThanOrEqual(20);
    });

    test('Bouncer from 41 hitpoints with 13 sharks and Wind Bolts is lost at the logged pace', () => {
        const odds = arenaOdds(41, 20, 1, [['chaos rune', 100], ['air rune', 300]], [['shark', 13]], [bouncer]);
        expect(odds.ok).toBe(false);
        expect(odds.sims).toHaveLength(1);
        expect(odds.sims[0]!.won).toBe(false);
        const perTick = foePerAttack(bouncer, { attack: 1, strength: 1, defence: 1, magic: 1 }) * FIGHT_INCOMING_SCALE / bouncer.attackTicks;
        expect(perTick).toBeGreaterThan(1.5);
        expect(perTick).toBeLessThan(2.4);
        expect(odds.sims[0]!.bitesUsed).toBeGreaterThanOrEqual(9);
    });

    test('Fire Blast at Magic 66 needs a 13th shark once the host eats whenever one fits', () => {
        const runes: [string, number][] = [['death rune', 60], ['fire rune', 300], ['air rune', 240]];
        const twelve = arenaOdds(60, 66, 30, runes, [['shark', 12]]);
        expect(twelve.ok).toBe(false);
        expect(twelve.why).toContain('keeps none for the walk out');
        expect(arenaOdds(60, 66, 30, runes, [['shark', 13]]).ok).toBe(true);
        expect(arenaOdds(60, 66, 30, runes, [['cake', 6]]).ok).toBe(false);
    });

    test('the quest Strike picker has nothing to cast with Bolt runes and no mind runes', () => {
        const odds = arenaOdds(41, 20, 1, [['chaos rune', 100], ['air rune', 300]], [['shark', 13]], [bouncer], { casts: { runes: new Map([['chaos rune', 100], ['air rune', 300]]), wielded: [], choose: strikeSpell }, meleeAfterCasts: false });
        expect(odds.sims[0]!.done).toEqual([]);
        expect(odds.ok).toBe(false);
    });
});

describe('fightChain', () => {
    test('judges nothing whose max HP or offence levels are unread', () => {
        const unreadHp = arenaOdds(0, 55, 30, [], [['shark', 1]]);
        expect([unreadHp.ok, unreadHp.judged]).toEqual([true, false]);
        const unreadMagic = arenaOdds(53, 0, 30, [], [['shark', 1]]);
        expect([unreadMagic.ok, unreadMagic.judged]).toEqual([true, false]);
        const unreadSwing = fightChain({ foes: [ogre], fighter: { attack: 0, strength: 0, defence: 1, magic: 1 }, hp: 50, maxHp: 50, bites: [] });
        expect(unreadSwing.judged).toBe(false);
    });

    test('carries spent runes and bites from one foe to the next', () => {
        const odds = arenaOdds(60, 66, 30, [['death rune', 60], ['fire rune', 300], ['air rune', 240]], [['shark', 13]]);
        const [first, second] = odds.sims;
        expect(second!.bitesLeft.length).toBe(13 - first!.bitesUsed - second!.bitesUsed);
        const blasts = odds.sims.reduce((n, s) => n + s.done[0]!, 0);
        expect(blasts).toBeLessThanOrEqual(60);
    });

    test('prices a begun fight from the foe hitpoints left', () => {
        const fresh = arenaOdds(53, 55, 30, [['mind rune', 200], ['fire rune', 224], ['air rune', 400]], [['cake', 22]], [ogre]);
        const begun = arenaOdds(53, 55, 30, [['mind rune', 200], ['fire rune', 224], ['air rune', 400]], [['cake', 22]], [ogre], { firstFoeHp: 10 });
        expect(begun.sims[0]!.ticks).toBeLessThan(fresh.sims[0]!.ticks);
    });

    test('meets each foe with the armour bonus of its damage type', () => {
        const worn = wornBonuses([1127, 1079]);
        const levels = { attack: 60, strength: 60, defence: 60, magic: 1 };
        const bare = fightChain({ foes: [ogre], fighter: levels, hp: 60, maxHp: 60, bites: [] });
        const armoured = fightChain({ foes: [ogre], fighter: foe => fighterVs(levels, worn, foe), hp: 60, maxHp: 60, bites: [] });
        expect(armoured.sims[0]!.minHp).toBeGreaterThan(bare.sims[0]!.minHp);
    });
});
