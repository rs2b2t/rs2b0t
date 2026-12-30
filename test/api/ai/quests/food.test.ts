import { afterEach, describe, expect, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { QUEST_FOOD_ITEMS, QuestFood, drawQuestRations, foodTarget, needRations } from '#/bot/api/ai/quests/food.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { stubProps } from '../../../lib/stubSingletons.js';

const BANK = new Tile(3093, 3243, 0);
const LOBSTER = QUEST_FOOD_ITEMS.find(item => item.name === 'Lobster')!;

let restore = stubProps(QuestFood, {});
afterEach(() => restore());

function extra(count: number): void {
    restore = stubProps(QuestFood, { extra: count });
}

describe('foodTarget', () => {
    test("is the quest's own count until a death asks for more", () => {
        extra(0);
        expect(foodTarget(8, 0, 28)).toBe(8);
        extra(4);
        expect(foodTarget(8, 0, 28)).toBe(12);
    });

    test('adds only what the pack has room for once the kit is in it, and never takes away', () => {
        extra(6);
        expect(foodTarget(8, 0, 18, 4)).toBe(11);
        expect(foodTarget(8, 8, 2)).toBe(8);
        expect(foodTarget(8, 0, 5)).toBe(8);
    });
});

test('rations are drawn up to the raised count', () => {
    const snap = (held: number): QuestSnapshot => ({
        journal: 'inProgress', inv: new Map(), invIds: new Map([[LOBSTER.id, held]]), worn: new Set(), noProgress: 0, bankCoins: 0,
        bankKnown: true, bankIds: new Map([[LOBSTER.id, 90]]), freeSlots: 28 - held
    });
    extra(0);
    expect(drawQuestRations(snap(8), 8, BANK)).toBeNull();
    extra(5);
    expect(drawQuestRations(snap(8), 8, BANK)).toEqual({ kind: 'withdraw', items: [{ ...LOBSTER, qty: 5 }], bank: BANK });
});

test('a quest short of food asks for the food the script is set to', () => {
    restore = stubProps(QuestFood, { name: ' Swordfish ' });
    expect(needRations(9, 'food for the ghast')).toEqual({ kind: 'wait', reason: 'food for the ghast', prepareFood: { item: 'Swordfish', count: 9 } });
    restore();
    restore = stubProps(QuestFood, { name: null });
    expect(needRations(1, 'food').prepareFood?.item).toBe('Trout');
});
