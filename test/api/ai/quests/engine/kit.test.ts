import { describe, expect, test } from 'bun:test';
import { kitSatisfied, kitSlots, kitStep, planKit, resolveKitAlts, type KitLine } from '#/bot/api/ai/quests/engine/kit.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const VIAL = 227;
const PESTLE = 233;
const BRONZE_PICK = 1265;
const IRON_PICK = 1267;
const ADAMANT_PICK = 1271;

const snap = (pack: Record<number, number>, bank: Record<number, number> | null, worn: number[] = []): QuestSnapshot => ({
    journal: 'inProgress', inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0,
    invIds: new Map(Object.entries(pack).map(([id, count]) => [Number(id), count])),
    wornIds: new Set(worn),
    bankIds: new Map(Object.entries(bank ?? {}).map(([id, count]) => [Number(id), count])),
    bankKnown: bank !== null
});

const potionKit: KitLine[] = [{ id: VIAL, name: 'Vial of water', qty: 1 }, { id: PESTLE, name: 'Pestle and mortar', qty: 1 }];
const pickaxe: KitLine = {
    id: BRONZE_PICK, name: 'Bronze pickaxe', qty: 1, worn: true,
    alts: [{ id: ADAMANT_PICK, name: 'Adamant pickaxe' }, { id: IRON_PICK, name: 'Iron pickaxe' }]
};

describe('resolveKitAlts', () => {
    test('settles on a held or worn alternate first, then a banked one, then the line itself', () => {
        expect(resolveKitAlts([pickaxe], snap({ [IRON_PICK]: 1 }, { [ADAMANT_PICK]: 1 }))[0].id).toBe(IRON_PICK);
        expect(resolveKitAlts([pickaxe], snap({}, {}, [ADAMANT_PICK]))[0].id).toBe(ADAMANT_PICK);
        expect(resolveKitAlts([pickaxe], snap({}, { [IRON_PICK]: 2, [ADAMANT_PICK]: 1 }))[0].id).toBe(ADAMANT_PICK);
        expect(resolveKitAlts([pickaxe], snap({}, null))[0].id).toBe(BRONZE_PICK);
    });
});

describe('planKit', () => {
    test('draws what is short from the cached bank by id and names what no bank holds', () => {
        const plan = planKit(potionKit, snap({ [VIAL]: 1 }, { [PESTLE]: 3 }));
        expect(plan.withdraw).toEqual([{ name: 'Pestle and mortar', id: PESTLE, qty: 1 }]);
        expect(plan.missing).toEqual([]);
        expect(planKit(potionKit, snap({}, {})).missing).toEqual(['1 Vial of water', '1 Pestle and mortar']);
    });

    test('an optional line is drawn when banked and never waited for', () => {
        const lines: KitLine[] = [{ id: VIAL, name: 'Vial of water', qty: 2, optional: true }];
        expect(planKit(lines, snap({}, {})).satisfied).toBe(true);
        expect(planKit(lines, snap({}, { [VIAL]: 1 })).withdraw).toEqual([{ name: 'Vial of water', id: VIAL, qty: 1 }]);
    });

    test('a worn line counts the worn copy', () => {
        expect(kitSatisfied([pickaxe], snap({}, {}, [IRON_PICK]))).toBe(true);
        expect(kitSatisfied([{ ...pickaxe, worn: false }], snap({}, {}, [IRON_PICK]))).toBe(false);
    });
});

test('kitSlots counts a stack as one slot and leaves worn lines out', () => {
    expect(kitSlots([{ id: 554, name: 'Fire rune', qty: 50, stackable: true }, { id: 385, name: 'Shark', qty: 3 }, pickaxe])).toBe(4);
});

describe('kitStep', () => {
    test('reads an unread bank, withdraws with a room rule, and is done once held', () => {
        expect(kitStep('potion', potionKit, snap({}, null))?.kind).toBe('scanBank');
        expect(kitStep('potion', potionKit, snap({}, { [VIAL]: 5, [PESTLE]: 1 }), { room: { foods: [385] } })).toEqual({
            kind: 'withdraw', kit: 'potion', bank: undefined, room: { foods: [385] },
            items: [{ name: 'Vial of water', id: VIAL, qty: 1 }, { name: 'Pestle and mortar', id: PESTLE, qty: 1 }]
        });
        expect(kitStep('potion', potionKit, snap({ [VIAL]: 1, [PESTLE]: 1 }, null))).toBeNull();
    });

    test('waits naming the lines no bank holds', () => {
        expect(kitStep('potion', potionKit, snap({}, {}))).toEqual({ kind: 'wait', reason: 'potion: the bank holds no 1 Vial of water, 1 Pestle and mortar' });
    });
});
