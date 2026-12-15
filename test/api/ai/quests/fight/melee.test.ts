import { describe, expect, test } from 'bun:test';
import { foeAttackParts, foeByNpc, foeMaxHit, foePeakHit, foePerAttack, foeZapHit, fighterVs, meleeExchange, rollHit, wornBonuses, type Foe } from '#/bot/api/ai/quests/fight/melee.js';

const npc = (id: number): Foe => {
    const foe = foeByNpc(id);
    if (!foe) throw new Error(`npc ${id} has no combat stats`);
    return foe;
};

const MONK_ZAP = { max: 8, share: 1 / 4, lands: 'magic' as const };
const monk = (): Foe => foeByNpc(1046, MONK_ZAP)!;

describe('rollHit', () => {
    test('is the content chance of randominc(attack) beating randominc(defence)', () => {
        // A=1, D=1: only (1,0) wins, 1 in 4. A=2, D=1: three of six pairs.
        expect(rollHit(1, 1)).toBeCloseTo(0.25, 9);
        expect(rollHit(2, 1)).toBeCloseTo(0.5, 9);
        expect(rollHit(0, 100)).toBe(0);
        const far = rollHit(1000, 100000);
        expect(far).toBeGreaterThan(0.004);
        expect(far).toBeLessThan(0.006);
    });
});

describe('foe max hits', () => {
    test('carry the strength bonus the config names', () => {
        const cases: [number, number][] = [[270, 8], [271, 5], [269, 13], [247, 5], [237, 5], [757, 3], [478, 5]];
        for (const [id, want] of cases) expect([id, foeMaxHit(npc(id))]).toEqual([id, want]);
    });

    test('the bare strength says 6 for the Khazard Ogre and 4 for Sir Mordred', () => {
        expect(foeMaxHit({ ...npc(270), strengthBonus: 0 })).toBe(6);
        expect(foeMaxHit({ ...npc(247), strengthBonus: 0 })).toBe(4);
    });

    test('a zap raises the peak hit', () => {
        expect(foeMaxHit(monk())).toBe(3);
        expect(foePeakHit(monk())).toBe(8);
    });
});

describe('meleeExchange', () => {
    test('against the Monk of Zamorak is a ceiling on the logged losses', () => {
        const x = meleeExchange({ attack: 35, strength: 33, defence: 25, magic: 43 }, monk());
        expect(x.ourMaxHit).toBe(4);
        expect(x.damageTaken).toBeGreaterThanOrEqual(21);
        expect(x.damageTaken).toBeLessThanOrEqual(27);
        const minimum = meleeExchange({ attack: 30, strength: 30, defence: 20, magic: 20 }, monk());
        expect(minimum.damageTaken).toBeGreaterThanOrEqual(27);
        expect(minimum.damageTaken).toBeLessThanOrEqual(35);
        const scimitar = meleeExchange({ attack: 30, strength: 30, defence: 20, magic: 20, attackBonus: 10, strengthBonus: 9 }, monk());
        expect(scimitar.damageTaken).toBeLessThan(minimum.damageTaken);
    });

    test('an account whose attack roll is nothing never finishes the fight', () => {
        const post: Foe = { ...npc(1046), defence: 1, hitpoints: 10 };
        expect(meleeExchange({ attack: 1, strength: 1, defence: 1, magic: 1, attackBonus: -64 }, post).damageTaken).toBe(Infinity);
    });
});

describe('zaps', () => {
    test('Arrg throws a rock on half his attacks, rolled on ranged against the melee defence', () => {
        const arrg = npc(1556);
        const withRock: Foe = { ...arrg, zap: { max: 8, share: 1 / 2, lands: 'ranged' } };
        const p = { attack: 60, strength: 60, defence: 60, magic: 1 };
        const parts = foeAttackParts(withRock, p);
        expect(parts.melee).toBeCloseTo(foeAttackParts(arrg, p).melee / 2, 9);
        expect(parts.zap).toBeCloseTo(0.5 * rollHit(79 * 64, 68 * 64) * 4, 9);
        expect(foePerAttack(withRock, p)).toBeCloseTo(parts.melee + parts.zap, 9);
    });

    test('a sure zap and a fixed-chance zap ignore the account', () => {
        const p = { attack: 99, strength: 99, defence: 99, magic: 99, magicDefenceBonus: 50 };
        expect(foeZapHit({ ...monk(), zap: { max: 50, share: 0.4, lands: 'sure' } }, p)).toBe(1);
        expect(foeZapHit({ ...monk(), zap: { max: 10, share: 1, lands: 1 / 3 } }, p)).toBeCloseTo(1 / 3, 9);
    });
});

describe('worn armour', () => {
    test('sums by item id and meets each foe by its damage type', () => {
        const worn = wornBonuses([1127, 1079, 1333, 99999]);
        expect(worn.defence).toEqual({ stab: 133, slash: 130, crush: 119, ranged: 129, magic: -10 });
        expect(worn.attack).toEqual({ stab: 7, slash: 45, crush: -2 });
        expect(worn.strength).toBe(44);
        const levels = { attack: 40, strength: 40, defence: 40, magic: 1 };
        expect(fighterVs(levels, worn, npc(270)).defenceBonus).toBe(119);
        expect(fighterVs(levels, worn, npc(247)).defenceBonus).toBe(130);
    });

    test('the swing takes its best style against the foe defences', () => {
        const mordred = npc(247);
        const p = fighterVs({ attack: 40, strength: 40, defence: 40, magic: 1 }, wornBonuses([1333]), mordred);
        const slash = rollHit(48 * (45 + 64), 42 * (82 + 64));
        expect(meleeExchange(p, mordred).ourHitChance).toBeCloseTo(slash, 9);
    });

    test('a staff sets the swing to its own speed', () => {
        expect(wornBonuses([1381]).attackTicks).toBe(5);
        expect(wornBonuses([]).attackTicks).toBe(4);
    });
});
