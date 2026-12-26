import { afterEach, describe, expect, test } from 'bun:test';

import { HD_ID, HD_STAGE } from '#/bot/api/ai/quests/defs/horror/areas.js';
import { pointUpkeepAt } from '#/bot/api/ai/quests/defs/horror/fight.js';
import { horror } from '#/bot/api/ai/quests/defs/horror/index.js';
import {
    countDoses, doseDraw, dosesFor, fightPrayerNeed, killTicks, MAX_FIGHT_DOSES, prayerDosePoints, shouldDrink,
    shouldTopUpEat
} from '#/bot/api/ai/quests/defs/horror/prayer.js';
import { bankedIngredient, prayerKit } from '#/bot/api/ai/quests/defs/horror/supplies.js';
import { QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const P4 = 2434;
const P3 = 139;
const P2 = 141;
const P1 = 143;

function snap(options: {
    prayer?: number;
    magic?: number;
    invIds?: [number, number][];
    bankIds?: [number, number][];
    bankKnown?: boolean;
}): QuestSnapshot {
    return {
        journal: 'inProgress',
        inv: new Map(),
        invIds: new Map(options.invIds ?? []),
        worn: new Set(),
        wornIds: new Set(),
        noProgress: 0,
        bankCoins: 0,
        stage: HD_STAGE.REPAIRED_LIGHTHOUSE,
        bank: new Map(),
        bankIds: new Map(options.bankIds ?? []),
        bankKnown: options.bankKnown ?? true,
        prayer: options.prayer,
        magic: options.magic ?? 66
    };
}

describe('prayer dose arithmetic', () => {
    test('a dose restores 7 and a quarter of the level', () => {
        expect(prayerDosePoints(43)).toBe(17);
        expect(prayerDosePoints(70)).toBe(24);
    });

    test('every variant counts by its doses', () => {
        expect(countDoses(new Map([[P4, 1], [P3, 1], [P2, 1], [P1, 2]]))).toBe(11);
        expect(countDoses(undefined)).toBe(0);
    });

    test('doses for a need are the shortfall over the bar, rounded up', () => {
        // Why: 69 of 72 is one dose short, not satisfied.
        expect(dosesFor(72, 50, 70)).toBe(1);
        expect(dosesFor(72, 72, 70)).toBe(0);
        expect(dosesFor(93, 43, 43)).toBe(3);
        expect(dosesFor(10, -1, 43)).toBe(1);
    });

    test('the draw takes part-drunk potions first, then (4)s, exactly the shortfall', () => {
        const draw = doseDraw(6, new Map([[P4, 5], [P2, 1]]));
        expect(draw.lines).toEqual([
            { name: 'Prayer potion(2)', qty: 1, id: P2 },
            { name: 'Prayer potion(4)', qty: 1, id: P4 }
        ]);
        expect(draw.missing).toBe(0);
    });

    test('a bank short of doses reports what it cannot cover', () => {
        expect(doseDraw(9, new Map([[P4, 1], [P1, 2]])).missing).toBe(3);
    });
});

describe('the cavern fights\' prayer need', () => {
    test('the junior is priced on top of the mother at stage 4', () => {
        const mother = fightPrayerNeed(66, 43, false);
        expect(mother).toBeGreaterThan(0);
        expect(fightPrayerNeed(66, 43, true)).toBeGreaterThan(mother);
    });

    test('nothing to pray through under Protect from Missiles\' level', () => {
        expect(fightPrayerNeed(66, 39, true)).toBe(0);
    });

    test('between 40 and 42 only the mother is prayed (Missiles, not Melee)', () => {
        expect(fightPrayerNeed(66, 41, true)).toBe(fightPrayerNeed(66, 41, false));
    });

    test('a faster tier is a shorter fight', () => {
        expect(killTicks(66, false)!).toBeLessThan(killTicks(40, false)!);
        expect(killTicks(12, false)).toBeNull();
    });

    // Why: `pvm_magic_damage` deals the mother the full maximum on a landed cast and rolls the junior's from 0.
    test('the mother is priced on full hits and the junior on half', () => {
        expect(killTicks(55, false)).toBe(124);
        expect(fightPrayerNeed(55, 43, false)).toBe(41);
        expect(killTicks(55, true)).toBe(178);
    });
});

describe('the pre-fight top-up', () => {
    test('drinks while a dose fits the bar whole, and always under 4', () => {
        expect(shouldDrink(26, 43)).toBe(true);
        expect(shouldDrink(27, 43)).toBe(false);
        expect(shouldDrink(3, 4)).toBe(true);
        expect(shouldDrink(0, 0)).toBe(false);
    });

    test('eats until within 5 of max', () => {
        expect(shouldTopUpEat(60, 70)).toBe(true);
        expect(shouldTopUpEat(65, 70)).toBe(false);
    });
});

describe('prayerKit', () => {
    test('asks for exactly the missing doses as a withdraw', () => {
        const need = fightPrayerNeed(66, 43, true);
        const want = dosesFor(need, 43, 43);
        const step = prayerKit(snap({ prayer: 43, invIds: [[P1, 1]], bankIds: [[P4, 10]] }), true, 43);
        expect(step).toEqual({
            kind: 'withdraw',
            items: [{ name: 'Prayer potion(4)', qty: Math.ceil((want - 1) / 4), id: P4 }]
        });
    });

    test('a pack holding the doses needs nothing', () => {
        expect(prayerKit(snap({ prayer: 43, invIds: [[P4, 3]] }), true, 43)).toBeNull();
    });

    test('the mother alone at stage 5 asks fewer doses than stage 4', () => {
        const stage4 = prayerKit(snap({ prayer: 10, bankIds: [[P4, 10]] }), true, 43);
        const stage5 = prayerKit(snap({ prayer: 10, bankIds: [[P4, 10]] }), false, 43);
        const qty = (s: ReturnType<typeof prayerKit>): number => s?.kind === 'withdraw' ? s.items[0].qty : 0;
        expect(qty(stage4)).toBeGreaterThan(qty(stage5));
    });

    test('a short fight kit requests the extra brews after counting loose doses', () => {
        // Why: the kit fills the bar and prices the junior apart, and the mother alone fits a full bar at 66.
        const junior = fightPrayerNeed(66, 43, true) - fightPrayerNeed(66, 43, false);
        const want = dosesFor(43, 0, 43) + dosesFor(junior, 0, 43);
        expect(prayerKit(snap({ prayer: 0, bankIds: [[P1, 1], [P3, 1]] }), true, 43)).toMatchObject({
            prepareItems: [{ item: 'Prayer potion(3)', count: 1 + Math.ceil((want - 4) / 3) }]
        });
    });

    test('a fight asking more than the kit carries waits', () => {
        const step = prayerKit(snap({ prayer: 0, magic: 13, bankIds: [[P4, 50]] }), true, 43);
        expect(dosesFor(fightPrayerNeed(13, 43, true), 0, 43)).toBeGreaterThan(MAX_FIGHT_DOSES);
        expect(step?.kind).toBe('wait');
    });

    test('the mother alone fits the kit at the lowest Magic that can hurt her', () => {
        expect(prayerKit(snap({ prayer: 0, magic: 13, bankIds: [[P4, 50]] }), false, 43)).toMatchObject({
            kind: 'withdraw', items: [{ id: P4, qty: 2 }]
        });
    });

    test('an unread bank is scanned first', () => {
        expect(prayerKit(snap({ prayer: 0, bankKnown: false }), true, 43)?.kind).toBe('scanBank');
    });

    test('no prayer reading or no protection level asks nothing', () => {
        expect(prayerKit(snap({}), true, 43)).toBeNull();
        expect(prayerKit(snap({ prayer: 0 }), true, 30)).toBeNull();
    });
});

describe('the module\'s prayer', () => {
    const saved = QuestPrayerState.current;
    afterEach(() => { QuestPrayerState.current = saved; });

    test('declares no fixed potion float', () => {
        expect(horror.pray?.potions).toBeUndefined();
    });

    test('the shared upkeep follows the fight to Missiles and back', () => {
        QuestPrayerState.current = { protect: 'melee' };
        pointUpkeepAt('missiles');
        expect(QuestPrayerState.current?.protect).toBe('missiles');
        pointUpkeepAt('melee');
        expect(QuestPrayerState.current?.protect).toBe('melee');
    });

    test('no quest prayer stays none', () => {
        QuestPrayerState.current = null;
        pointUpkeepAt('missiles');
        expect(QuestPrayerState.current).toBeNull();
    });
});

describe('the glass\'s banked ingredients', () => {
    test('draws banked sand and soda ash before gathering', () => {
        const step = bankedIngredient(snap({ bankIds: [[HD_ID.BUCKET_OF_SAND, 2], [HD_ID.SODA_ASH, 1], [HD_ID.SEAWEED, 4]] }));
        expect(step).toEqual({
            kind: 'withdraw',
            items: [
                { name: 'Bucket of sand', qty: 1, id: HD_ID.BUCKET_OF_SAND },
                { name: 'Soda ash', qty: 1, id: HD_ID.SODA_ASH }
            ]
        });
    });

    test('banked seaweed stands in for soda ash', () => {
        const step = bankedIngredient(snap({ invIds: [[HD_ID.BUCKET_OF_SAND, 1]], bankIds: [[HD_ID.SEAWEED, 4]] }));
        expect(step).toEqual({ kind: 'withdraw', items: [{ name: 'Seaweed', qty: 1, id: HD_ID.SEAWEED }] });
    });

    test('nothing banked or already held draws nothing', () => {
        expect(bankedIngredient(snap({ invIds: [[HD_ID.BUCKET_OF_SAND, 1], [HD_ID.SEAWEED, 1]], bankIds: [[HD_ID.SODA_ASH, 1]] }))).toBeNull();
        expect(bankedIngredient(snap({ bankKnown: false, bankIds: [[HD_ID.SODA_ASH, 1]] }))).toBeNull();
    });
});
