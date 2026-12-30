import { describe, expect, test } from 'bun:test';

import { ANTIPOISON_GP, CAGE_ID, SC_ID, SC_ITEM } from '#/bot/api/ai/quests/defs/scorpcatcher/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/scorpcatcher/index.js';
import {
    TAVERLEY_FOOD_HP, TAVERLEY_FOODS, foodHealHeld, taverleyShield, taverleySupplies
} from '#/bot/api/ai/quests/defs/scorpcatcher/supplies.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { SHOP_DB } from '#/bot/data/shopdb.js';

import { snap } from './scorpcatcher-snapshot.fixture.js';

function stocked(inv: [string, number][], bank: [string, number][] = [], bankKnown = true): QuestSnapshot {
    const s = snap({ invIds: [CAGE_ID.B], bankKnown });
    s.inv = new Map(inv);
    s.bank = new Map(bank);
    s.tile = { x: 2946, z: 3369, level: 0 };
    return s;
}

const READY: [string, number][] = [['shark', 5], ['antipoison(4)', 1]];

describe('Scorpion Catcher Taverley supplies', () => {
    test('food heal counts only the foods the leg eats', () => {
        expect(foodHealHeld(new Map([['shark', 2], ['lobster', 3], ['cabbage', 9]]), TAVERLEY_FOODS)).toBe(2 * 20 + 3 * 12);
    });

    test('five sharks and a dose let the leg run', () => {
        expect(taverleySupplies(stocked(READY), TAVERLEY_FOODS)).toBeNull();
    });

    test('a short pack draws the best banked food up to the floor', () => {
        const step = taverleySupplies(stocked([['lobster', 2], ['antipoison(2)', 1]], [['tuna', 50], ['swordfish', 50]]), TAVERLEY_FOODS);
        // Why: 2 lobsters heal 24, so 76 more is 6 swordfish at 14.
        expect(step).toEqual({ kind: 'withdraw', items: [{ name: 'Swordfish', qty: Math.ceil((TAVERLEY_FOOD_HP - 24) / 14) }] });
    });

    test('a bank with too little of the best food draws what it has', () => {
        const step = taverleySupplies(stocked([['antipoison(1)', 1]], [['shark', 2]]), TAVERLEY_FOODS);
        expect(step).toEqual({ kind: 'withdraw', items: [{ name: 'Shark', qty: 2 }] });
    });

    test('no food anywhere waits rather than run the leg hungry', () => {
        expect(taverleySupplies(stocked([['antipoison(3)', 1]]), TAVERLEY_FOODS)?.kind).toBe('wait');
    });

    test('an unread bank is scanned before anything is called missing', () => {
        expect(taverleySupplies(stocked([], [], false), TAVERLEY_FOODS)?.kind).toBe('scanBank');
    });

    test('a banked dose is withdrawn before the shop is tried', () => {
        const step = taverleySupplies(stocked([['shark', 5]], [['antipoison(4)', 3]]), TAVERLEY_FOODS);
        expect(step).toEqual({ kind: 'withdraw', items: [{ name: 'Antipoison(4)', qty: 1 }] });
    });

    test('no dose in the bank buys one at the Karamja store', () => {
        const step = taverleySupplies(stocked([['shark', 5]]), TAVERLEY_FOODS);
        expect(step?.kind).toBe('buy');
        expect(step?.kind === 'buy' && step.item).toBe(SC_ITEM.ANTIPOISON);
        expect(step?.kind === 'buy' && step.estGp).toBe(ANTIPOISON_GP);
    });

    test.each([
        { food: 'Bread', x: 2902, z: 3147 },
        { food: 'Cake', x: 2905, z: 3145 }
    ])('stage 2 at Musa Point targets a shop that stocks Antipoison(3) with %o', ({ food, x, z }) => {
        const s = stocked([['coins', 1058], ['swordfish', 5], [food.toLowerCase(), 8]]);
        s.tile = { x, z, level: 0 };
        const previous = QuestFood.name;
        QuestFood.name = food;
        try {
            const step = decide(s);
            if (step.kind !== 'buy') throw new Error(`expected antipoison purchase, got ${step.kind}`);
            expect(step.item).toBe('Antipoison(3)');
            expect(step.qty).toBe(1);
            const sellers = Object.values(SHOP_DB).filter(shop =>
                shop.items.some(item => item.name === step.item && item.baseline >= step.qty));
            expect(sellers.flatMap(shop => shop.keepers)).toContain(step.shop.npc);
            expect(step.shop.anchor).toMatchObject({ x: 2767, z: 3122, level: 0 });
        } finally {
            QuestFood.name = previous;
        }
    });

    test('a run restarted underground carries on without the check', () => {
        const below = stocked([]);
        below.tile = { x: 2930, z: 9690, level: 0 };
        expect(taverleySupplies(below, TAVERLEY_FOODS)).toBeNull();
    });

    test('decide stocks up before the Taverley leg', () => {
        expect(decide(stocked([['antipoison(3)', 1]], [['shark', 20]]), () => false).kind).toBe('withdraw');
        expect(decide(stocked(READY), () => false).kind).toBe('custom');
    });

    test('the other legs never wait on the Taverley supplies', () => {
        const s = stocked([]);
        s.invIds = new Map([[CAGE_ID.EMPTY, 1]]);
        expect(decide(s).kind).toBe('custom');
    });
});

describe('Scorpion Catcher anti-dragon shield', () => {
    const done = (): boolean => true;
    const notDone = (): boolean => false;

    test('the Duke gives one to an account past Dragon Slayer that owns none', () => {
        const step = decide(stocked(READY), done);
        expect(step.kind === 'talk' && step.stop.npc).toBe('Duke Horacio');
    });

    test('before Dragon Slayer the leg runs without one', () => {
        expect(taverleyShield(stocked(READY), notDone)).toBeNull();
    });

    test('a full pack does not send for one', () => {
        const full = stocked(READY);
        full.freeSlots = 0;
        expect(taverleyShield(full, done)).toBeNull();
    });

    test('a banked one is drawn, a held one worn, a worn one left alone', () => {
        const banked = stocked(READY);
        banked.bankIds = new Map([[SC_ID.DRAGON_SHIELD, 1]]);
        expect(taverleyShield(banked, notDone)?.kind).toBe('withdraw');
        const held = stocked(READY);
        held.invIds = new Map([[CAGE_ID.B, 1], [SC_ID.DRAGON_SHIELD, 1]]);
        expect(taverleyShield(held, notDone)).toEqual({ kind: 'equip', item: SC_ITEM.DRAGON_SHIELD });
        const worn = stocked(READY);
        worn.wornIds = new Set([SC_ID.DRAGON_SHIELD]);
        expect(decide(worn, done).kind).toBe('custom');
    });

    test('the other legs do not ask for it', () => {
        const s = stocked([]);
        s.invIds = new Map([[CAGE_ID.EMPTY, 1]]);
        expect(decide(s, done).kind).toBe('custom');
    });
});
