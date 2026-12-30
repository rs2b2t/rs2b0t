import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { BANKED_DRAW_KIT } from '#/bot/api/ai/quests/engine/bankedDraw.js';
import { FOOD_REDRAW_KIT } from '#/bot/api/ai/quests/engine/provisioning.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';

const SEAL = 4004;
const SHARK = 385;

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

function packOf(slots: { id: number; name: string; count: number }[]): void {
    const spies = [
        spyOn(Inventory, 'items').mockImplementation(() => slots.map((slot, i) => new InvItem({ ...slot, slot: i, comId: 0, ops: [] }))),
        spyOn(Inventory, 'free').mockImplementation(() => 28 - slots.length),
        spyOn(Inventory, 'count').mockImplementation(name => slots.filter(slot => slot.name === name).reduce((sum, slot) => sum + slot.count, 0))
    ];
    restores.push(() => spies.forEach(spy => spy.mockRestore()));
}

function engineWith(food: string | null = 'Shark'): QuestEngine {
    const host = { foodItem: () => food, log: () => {} } as unknown as QuestHost;
    const engine = new QuestEngine(host);
    engine['bankKnown'] = true;
    return engine;
}

const walk: QuestStep = { kind: 'custom', name: 'walk to the shipyard', needIds: [SEAL], run: async () => true };
const module = (extra: Partial<QuestModule> = {}): QuestModule => ({
    record: { id: 'mm', name: 'Monkey', questPoints: 3, requirements: {}, items: [] },
    bank: 'nearest',
    decide: () => walk,
    ...extra
});
const snap = (bank: Record<number, number>, inv: Record<string, number> = {}): QuestSnapshot => ({
    journal: 'inProgress', inv: new Map(Object.entries(inv)), invIds: new Map(), worn: new Set(), wornIds: new Set(),
    noProgress: 0, bankCoins: 0, bankKnown: true, bank: new Map(),
    bankIds: new Map(Object.entries(bank).map(([id, n]) => [Number(id), n]))
});

describe('the engine\'s banked-item draw', () => {
    test('is off unless the module names its tool ids', () => {
        expect(engineWith()['engineDraw'](module(), 'mm', snap({ [SEAL]: 1 }), walk)).toBe(walk);
    });

    test('draws a banked item at most twice a run, and not again after a failed draw', () => {
        packOf([]);
        const engine = engineWith();
        const mm = module({ toolIds: [SEAL] });
        for (let i = 0; i < 2; i++) {
            const step = engine['engineDraw'](mm, 'mm', snap({ [SEAL]: 1 }), walk);
            expect(step).toMatchObject({ kind: 'withdraw', kit: BANKED_DRAW_KIT, items: [{ id: SEAL, qty: 1 }] });
            engine['noteEngineDraw']('mm', step, true, snap({}));
        }
        expect(engine['engineDraw'](mm, 'mm', snap({ [SEAL]: 1 }), walk)).toBe(walk);

        const failing = engineWith();
        const step = failing['engineDraw'](mm, 'mm', snap({ [SEAL]: 1 }), walk);
        failing['noteEngineDraw']('mm', step, false, snap({}));
        expect(failing['engineDraw'](mm, 'mm', snap({ [SEAL]: 1 }), walk)).toBe(walk);
    });
});

describe('the engine\'s food redraw', () => {
    const hungry = module({ food: 8, foodAgain: () => true });

    test('redraws an eaten float once when the module asks', () => {
        packOf([]);
        const engine = engineWith();
        engine['lastBankCounts'] = new Map([['shark', 900]]);
        expect(engine['engineDraw'](hungry, 'mm', snap({}), walk)).toBe(walk);
        engine['foodDrawn'].add('mm');
        const step = engine['engineDraw'](hungry, 'mm', snap({}), walk);
        expect(step).toMatchObject({ kind: 'withdraw', kit: FOOD_REDRAW_KIT, items: [{ name: 'Shark', qty: 8 }] });
        engine['noteEngineDraw']('mm', step, true, snap({}));
        expect(engine['engineDraw'](hungry, 'mm', snap({}), walk)).toBe(walk);
    });

    test('a bank walk cut short leaves the redraw unspent', () => {
        packOf([]);
        const engine = engineWith();
        engine['lastBankCounts'] = new Map([['shark', 900]]);
        engine['foodDrawn'].add('mm');
        const step = engine['engineDraw'](hungry, 'mm', snap({}), walk);
        engine['noteEngineDraw']('mm', step, false, snap({}));
        expect(engine['engineDraw'](hungry, 'mm', snap({}), walk)).toMatchObject({ kit: FOOD_REDRAW_KIT });
    });
});

test('a deposit for room that never reached a bank is not held against the pack', () => {
    packOf(Array.from({ length: 28 }, () => ({ id: 1511, name: 'Logs', count: 1 })));
    const open = spyOn(Bank, 'isOpen').mockReturnValue(false);
    restores.push(() => open.mockRestore());
    const engine = engineWith();
    const step: QuestStep = { kind: 'deposit', keep: [], room: 1, reason: 'room for the mirror' };
    engine['noteEngineDraw']('mm', step, false, snap({}));
    expect(engine['roomNotes'].repeat(step, new Map([[1511, 28]]))).toBeNull();
});

test('a deposit for room left short is refused over the same pack', () => {
    packOf([{ id: SHARK, name: 'Shark', count: 1 }, ...Array.from({ length: 25 }, () => ({ id: 1511, name: 'Logs', count: 1 }))]);
    const engine = engineWith();
    const step: QuestStep = { kind: 'deposit', keep: ['logs', 'shark'], room: 5, reason: 'room for the ore' };
    engine['noteEngineDraw']('mm', step, true, snap({}));
    expect(engine['roomNotes'].repeat(step, new Map([[SHARK, 1], [1511, 25]]))).toContain('25 Logs, 1 Shark');
});
