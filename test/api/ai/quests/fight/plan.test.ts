import { afterEach, describe, expect, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { foeByNpc } from '#/bot/api/ai/quests/fight/melee.js';
import { fightAccount, leastBites, leastFood, planFight, rationStep, rowRations, wearing, type PlannedFight } from '#/bot/api/ai/quests/fight/plan.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { nameCounts } from '../../../../lib/questSteps.js';

const GOBLIN_GUARD = 489;
const STEEL_SWORD = 1281;
const RUNE_PLATEBODY = 1127;
const FIGHT: PlannedFight = { foe: foeByNpc(GOBLIN_GUARD)! };
const FOODS = ['Lobster', 'Trout', 'Cake'];
const BANK = new Tile(3093, 3243, 0);
const configured = QuestFood.name;

function snap(levels: Partial<QuestSnapshot>, inv: string[] = [], bank: string[] = []): QuestSnapshot {
    return {
        journal: 'inProgress', inv: nameCounts(inv), worn: new Set(), wornIds: new Set([STEEL_SWORD]), noProgress: 0, bankCoins: 0,
        bank: nameCounts(bank), bankKnown: true, freeSlots: 28 - inv.length, magic: 1, ...levels
    };
}
const LOW = { attack: 30, strength: 30, defence: 30, hitpoints: 33 };
const HIGH = { attack: 70, strength: 70, defence: 70, hitpoints: 70 };

test('a kit still in the bank counts as worn, in place of what it pushes off', () => {
    const dressed = wearing({ ...snap(LOW), wornIds: new Set([STEEL_SWORD]) }, ['Rune scimitar', 'Rune platebody', 'no such thing']);
    expect([...dressed.wornIds!].sort((a, b) => a - b)).toEqual([1127, 1333]);
    expect([...wearing(snap(LOW), []).wornIds!]).toEqual([...snap(LOW).wornIds ?? []]);
});

describe('planning the food of a melee fight', () => {
    afterEach(() => { QuestFood.name = configured; });

    test('a strong account needs none and a weak one some', () => {
        expect(leastBites(FIGHT, fightAccount(snap(HIGH), FIGHT.foe)!, 7, 27)).toBe(0);
        const need = leastBites(FIGHT, fightAccount(snap(LOW), FIGHT.foe)!, 7, 27)!;
        expect(need).toBeGreaterThan(2);
        expect(leastBites(FIGHT, fightAccount(snap(LOW), FIGHT.foe)!, 7, need - 1)).toBeNull();
    });

    test('a flicked Protect from Melee stands in for the food, and only from its level', () => {
        const flicked = { ...FIGHT, flick: true };
        const at = (prayerLevel: number) => fightAccount(snap({ ...LOW, prayerLevel, prayer: prayerLevel }), FIGHT.foe)!;
        expect(leastBites(flicked, at(43), 7, 27)).toBe(0);
        expect(leastBites(flicked, at(42), 7, 27)).toBe(leastBites(FIGHT, at(1), 7, 27));
    });

    test('a fight with Strikes is won on Magic, and in no metal', () => {
        const strikes = { ...FIGHT, strikes: true };
        const at = (magic: number, wornIds = new Set<number>()) => leastFood({ ...snap({ attack: 1, strength: 1, defence: 20, hitpoints: 20, magic }), wornIds }, [strikes], 12, 28);
        expect(at(1)).toBeGreaterThan(at(13)!);
        expect(at(13, new Set([RUNE_PLATEBODY]))).toBe(at(13));
        expect(leastFood(snap({ attack: 1, strength: 1, defence: 20, hitpoints: 20 }), [FIGHT], 12, 28)).toBeNull();
    });

    test('a foe that leaves before it is dead is not beaten', () => {
        const me = fightAccount(snap(LOW), FIGHT.foe)!;
        const verdict = planFight({ ...FIGHT, lasts: 20 }, me, Array<number>(20).fill(7));
        expect(verdict).toMatchObject({ ok: false });
        expect(verdict.why).toContain('runs out of time');
    });

    test('a foe that heals fast takes more food, and one that heals faster than it is hurt is not beaten', () => {
        const me = fightAccount(snap(LOW), FIGHT.foe)!;
        expect(leastBites({ ...FIGHT, healTicks: 20 }, me, 7, 27)).toBeGreaterThan(leastBites(FIGHT, me, 7, 27)!);
        const verdict = planFight({ ...FIGHT, healTicks: 2 }, me, Array<number>(20).fill(7));
        expect(verdict).toMatchObject({ ok: false, why: expect.stringContaining('heals faster') });
    });

    test('draws the food that heals most, and mixes when one kind runs short', () => {
        const one = rationStep(snap(LOW, [], [...Array<string>(20).fill('Trout'), ...Array<string>(20).fill('Lobster')]), FIGHT, FOODS, BANK);
        expect(one).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster' }], bank: BANK });
        const mixed = rationStep(snap(LOW, [], ['Lobster', ...Array<string>(20).fill('Trout')]), FIGHT, FOODS, BANK);
        expect(mixed).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 1 }, { name: 'Trout' }] });
    });

    test('counts the food already in the pack', () => {
        const need = leastBites(FIGHT, fightAccount(snap(LOW), FIGHT.foe)!, 7, 27)!;
        expect(rationStep(snap(LOW, Array<string>(need).fill('Trout')), FIGHT, FOODS)).toBeNull();
        const last = rationStep(snap(LOW, Array<string>(need - 1).fill('Trout'), Array<string>(9).fill('Trout')), FIGHT, FOODS);
        expect(last).toMatchObject({ kind: 'withdraw', items: [{ name: 'Trout', qty: 1 }] });
    });

    test('a row of fights is taken on one pack, each starting on what the last one left', () => {
        const all = (count: number) => rationStep(snap(LOW, [], Array<string>(28).fill('Lobster')), Array<PlannedFight>(count).fill(FIGHT), FOODS);
        const drawn = (count: number) => { const step = all(count); return step?.kind === 'withdraw' ? step.items[0]!.qty : null; };
        expect(drawn(1)).toBe(leastBites(FIGHT, fightAccount(snap(LOW), FIGHT.foe)!, 12, 28));
        expect(drawn(2)).toBeGreaterThan(drawn(1)!);
        expect(drawn(3)).toBeGreaterThan(drawn(2)!);
        const step = all(9);
        expect(step?.kind === 'wait' && step.reason).toContain('Goblin guard');
    });

    test('a row with the bank between its fights is packed as far as one pack goes', () => {
        const banked = snap(LOW, [], Array<string>(28).fill('Lobster'));
        const row = (count: number) => rowRations(banked, Array<PlannedFight>(count).fill(FIGHT), FOODS);
        expect(rationStep(banked, Array<PlannedFight>(9).fill(FIGHT), FOODS)?.kind).toBe('wait');
        expect(row(9)?.kind).toBe('withdraw');
        expect(row(2)).toEqual(rationStep(banked, [FIGHT, FIGHT], FOODS));
        expect(rowRations({ ...banked, freeSlots: 0 }, [FIGHT, FIGHT], FOODS)).toEqual(rationStep({ ...banked, freeSlots: 0 }, FIGHT, FOODS));
        expect(rowRations(snap(LOW), [FIGHT, FIGHT], FOODS)).toEqual(rationStep(snap(LOW), [FIGHT, FIGHT], FOODS));
    });

    test('asks the host for the configured food, and for a stronger one when a full pack of it does not win', () => {
        QuestFood.name = 'Trout';
        expect(rationStep(snap(LOW), FIGHT, FOODS)).toMatchObject({ kind: 'wait', prepareFood: { item: 'Trout' } });
        QuestFood.name = 'Shrimps';
        const crowded = { ...snap(LOW), freeSlots: 10 };
        expect(rationStep(crowded, FIGHT, FOODS)).toMatchObject({ kind: 'wait', prepareFood: { item: 'Lobster' } });
    });

    test('names the reason when no pack of food wins, and never holds on unread levels', () => {
        const step = rationStep({ ...snap(LOW), freeSlots: 0 }, FIGHT, FOODS);
        expect(step?.kind === 'wait' && step.reason).toContain('Goblin guard');
        expect(rationStep(snap({}), FIGHT, FOODS)).toBeNull();
        expect(rationStep({ ...snap(LOW), bankKnown: false }, FIGHT, FOODS)).toMatchObject({ kind: 'scanBank' });
    });
});
