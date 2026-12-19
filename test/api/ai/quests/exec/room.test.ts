import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { reader, type ObjRecord } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { decide as decideHorror } from '#/bot/api/ai/quests/defs/horror/index.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { depositForRoom } from '#/bot/api/ai/quests/exec/room.js';

const COINS = 995;
const SHARK = 385;
const BAR = 2349;
const ONION = 1957;
const ROPE = 954;
const KEY = 2418;
const WIG = 2419;
const GOLD_BAR = 2357;
const VIAL = 227;
const PESTLE = 233;
const LOBSTER = 379;
const STACKS = new Set([COINS, 554, 555, 556, 557, 560, 562, 563, 882]);
const NAMES = new Map([[COINS, 'Coins'], [SHARK, 'Shark'], [BAR, 'Bronze bar'], [ONION, 'Onion'], [ROPE, 'Rope'],
    [GOLD_BAR, 'Gold bar'], [VIAL, 'Vial of water'], [PESTLE, 'Pestle and mortar'], [LOBSTER, 'Lobster'], [1265, 'Bronze pickaxe'], [1267, 'Iron pickaxe']]);

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

/** An in-memory pack and bank behind the Inventory and Bank calls the room rules make. */
function fakeBank(pack: { id: number; count: number }[], bank: Record<number, number> = {}) {
    const state = { pack: pack.map(slot => ({ ...slot })), bank: new Map(Object.entries(bank).map(([id, n]) => [Number(id), n])) };
    const countById = (id: number): number => state.pack.filter(slot => slot.id === id).reduce((sum, slot) => sum + slot.count, 0);
    const take = (id: number, qty: number): boolean => {
        const banked = state.bank.get(id) ?? 0;
        if (banked <= 0) return false;
        const n = Math.min(qty, banked);
        if (STACKS.has(id)) {
            const held = state.pack.find(slot => slot.id === id);
            if (held) held.count += n;
            else if (state.pack.length < 28) state.pack.push({ id, count: n });
            else return false;
        } else {
            if (state.pack.length + n > 28) return false;
            for (let i = 0; i < n; i++) state.pack.push({ id, count: 1 });
        }
        state.bank.set(id, banked - n);
        return true;
    };
    const spies = [
        spyOn(Inventory, 'items').mockImplementation(() => state.pack.map((slot, i) =>
            new InvItem({ id: slot.id, name: NAMES.get(slot.id) ?? `obj ${slot.id}`, count: slot.count, slot: i, comId: 0, ops: [] }))),
        spyOn(Inventory, 'free').mockImplementation(() => 28 - state.pack.length),
        spyOn(Inventory, 'countById').mockImplementation(countById),
        spyOn(Bank, 'backpackReady').mockResolvedValue(true),
        spyOn(Bank, 'depositAllMatching').mockImplementation(async match => {
            for (const slot of state.pack.filter(slot => match(NAMES.get(slot.id) ?? '', slot.id))) {
                state.bank.set(slot.id, (state.bank.get(slot.id) ?? 0) + slot.count);
            }
            state.pack = state.pack.filter(slot => !match(NAMES.get(slot.id) ?? '', slot.id));
        }),
        spyOn(Bank, 'withdrawXById').mockImplementation(async (id: number, qty: number) => take(id, qty)),
        spyOn(Banking, 'open').mockResolvedValue(true),
        spyOn(Execution, 'delayUntil').mockImplementation(async cond => cond()),
        spyOn(reader, 'objCatalog').mockReturnValue([...STACKS].map(id => ({ id, stackable: true }) as ObjRecord))
    ];
    restores.push(() => spies.forEach(spy => spy.mockRestore()));
    return { state, countById };
}

const ones = (id: number, n: number) => Array.from({ length: n }, () => ({ id, count: 1 }));
const log: string[] = [];
const keepLog = (m: string): void => { log.push(m); };

describe('depositForRoom', () => {
    test('banks the kept surplus when the keep list covers the pack', async () => {
        // Why: a Prince Ali pack at stage 40 held the disguise, the key, spare bars, onions and ropes and 14 sharks, all kept, at 2 free slots.
        const { state, countById } = fakeBank([{ id: COINS, count: 738 }, { id: KEY, count: 1 }, { id: WIG, count: 1 }, { id: 1013, count: 1 },
            { id: 2424, count: 1 }, { id: 590, count: 1 }, ...ones(ONION, 2), ...ones(BAR, 2), ...ones(ROPE, 2), ...ones(SHARK, 14)]);
        expect(Inventory.free()).toBe(2);
        const keep = { caps: [{ id: BAR, qty: 1 }, { id: ONION, qty: 2 }, { id: ROPE, qty: 2 }], foods: [SHARK, 373, 379] };
        const pass = await depositForRoom(5, keep, keepLog);
        expect(pass.ok).toBe(true);
        expect(pass.trims.length).toBeGreaterThan(0);
        expect(Inventory.free()).toBeGreaterThanOrEqual(5);
        expect([countById(BAR), countById(ONION), countById(ROPE), countById(KEY), countById(WIG)]).toEqual([1, 2, 2, 1, 1]);
        expect(countById(SHARK)).toBe(12);
        expect(state.bank.get(SHARK)).toBe(2);
        expect(await depositForRoom(5, keep, keepLog)).toEqual({ trims: [], ok: true });
    });

    test('four lobsters trimmed to three with a failed redraw reports failure and logs the true count', async () => {
        const { state, countById } = fakeBank([...ones(KEY, 24), ...ones(LOBSTER, 4)]);
        spyOn(Bank, 'withdrawXById').mockResolvedValue(false);
        log.length = 0;
        const pass = await depositForRoom(1, { foods: [LOBSTER], foodFloor: 3 }, keepLog);
        expect(pass.ok).toBe(false);
        expect(pass.trims).toEqual([{ id: LOBSTER, name: 'Lobster', held: 4, keep: 3, freed: 1 }]);
        expect(countById(LOBSTER)).toBe(0);
        expect(state.bank.get(LOBSTER)).toBe(4);
        expect(log.some(line => line.includes('kept 0 Lobster of the 3'))).toBe(true);
        expect(log.some(line => line.includes('keeping 3'))).toBe(false);
    });
});

describe('room rules on the bank steps', () => {
    const bank = new Tile(2614, 3093, 0);

    test.each([
        { held: 0, sharks: 15, kept: 8, free: 6 },
        { held: 5, sharks: 14, kept: 14, free: 0 }
    ])('Horror only banks surplus food for a new rune stack (held $held)', async ({ held, sharks, kept, free }) => {
        const original = QuestFood.name;
        restores.push(() => { QuestFood.name = original; });
        QuestFood.name = 'Shark';
        const invIds = new Map([
            [778, 1], [COINS, 19958], [556, 572], [555, 197], [557, 196], [554, 230], [560, 52],
            [3848, 1], [177, 1], [SHARK, sharks], [590, 1], [1925, 1], [1205, 1], [882, 5]
        ]);
        if (held) invIds.set(562, held);
        const pack = [...invIds].flatMap(([id, count]) => STACKS.has(id) ? [{ id, count }] : ones(id, count));
        const { state, countById } = fakeBank(pack, { 562: 868, [SHARK]: 2 });
        expect(Inventory.free()).toBe(0);
        const step = decideHorror({
            journal: 'inProgress', stage: 1, progress: { stage: 1, flags: new Set(['bridge', 'key']) },
            inv: new Map([['shark', sharks]]), invIds, freeSlots: Inventory.free(), worn: new Set(), wornIds: new Set([1305]),
            bankKnown: true, bankIds: state.bank, bankCoins: 3564502, noProgress: 0, tile: { x: 3252, z: 3420, level: 0 }
        });
        if (step.kind !== 'withdraw') throw new Error(`expected a withdrawal, got ${step.kind}`);
        expect(await executeStep({ ...step, bank, leaveOpen: true }, [], keepLog)).toBe(true);
        expect(countById(562)).toBe(held + 80);
        expect(countById(SHARK)).toBe(kept);
        expect(Inventory.free()).toBe(free);
        for (const [id, count] of invIds) {
            if (id !== SHARK && id !== 562) expect(countById(id)).toBe(count);
        }
    });

    test('a kit withdrawal into a full pack banks the gold bars past the one kept, then draws', async () => {
        const { countById } = fakeBank([{ id: 594, count: 1 }, ...ones(GOLD_BAR, 9), { id: 2376, count: 1 }, { id: 556, count: 95 },
            { id: 554, count: 20 }, { id: 199, count: 1 }, { id: 563, count: 14 }, { id: COINS, count: 2000 }, { id: 555, count: 9 },
            ...ones(SHARK, 10), { id: 247, count: 1 }], { [VIAL]: 3, [PESTLE]: 1 });
        expect(Inventory.free()).toBe(0);
        const ok = await executeStep({
            kind: 'withdraw', kit: 'potion', bank, leaveOpen: true,
            items: [{ name: 'Vial of water', id: VIAL, qty: 1 }, { name: 'Pestle and mortar', id: PESTLE, qty: 1 }],
            room: { caps: [{ id: GOLD_BAR, qty: 1 }], foods: [SHARK, 373] }
        }, [], keepLog);
        expect(ok).toBe(true);
        expect([countById(GOLD_BAR), countById(SHARK), countById(VIAL), countById(PESTLE)]).toEqual([1, 10, 1, 1]);
        expect(Inventory.free()).toBe(6);
    });

    test('a kit that still cannot fit says it is the pack, not the bank', async () => {
        fakeBank(ones(SHARK, 28), { [VIAL]: 3 });
        log.length = 0;
        const ok = await executeStep({
            kind: 'withdraw', kit: 'potion', bank, leaveOpen: true, items: [{ name: 'Vial of water', id: VIAL, qty: 1 }], room: { foods: [SHARK], foodFloor: 28 }
        }, [], keepLog);
        expect(ok).toBe(false);
        expect(log.some(line => line.includes('no room in the pack'))).toBe(true);
    });

    test('a failed redraw fails the deposit step while the bank stays open', async () => {
        fakeBank([...ones(KEY, 24), ...ones(LOBSTER, 4)]);
        spyOn(Bank, 'withdrawXById').mockResolvedValue(false);
        const ok = await executeStep({
            kind: 'deposit', keep: ['lobster'], keepIds: [KEY], bank, leaveOpen: true, room: 1, roomKeep: { foods: [LOBSTER], foodFloor: 3 }, reason: 'room'
        }, [], keepLog);
        expect(ok).toBe(false);
    });

    test('a failed redraw fails a kit withdrawal before it draws the kit', async () => {
        const { countById } = fakeBank([...ones(KEY, 24), ...ones(LOBSTER, 4)], { [VIAL]: 3 });
        const withdraw = spyOn(Bank, 'withdrawXById').mockResolvedValue(false);
        const ok = await executeStep({
            kind: 'withdraw', kit: 'potion', bank, leaveOpen: true, items: [{ name: 'Vial of water', id: VIAL, qty: 1 }],
            room: { foods: [LOBSTER], foodFloor: 3 }
        }, [], keepLog);
        expect(ok).toBe(false);
        expect(withdraw.mock.calls.map(call => call[0])).toEqual([LOBSTER]);
        expect(countById(VIAL)).toBe(0);
    });

    test('a deposit sheds a spent id its keep names would hold, and makes its room', async () => {
        const { countById } = fakeBank([{ id: 1265, count: 1 }, { id: 1267, count: 1 }, ...ones(SHARK, 24)]);
        const ok = await executeStep({
            kind: 'deposit', keep: ['pickaxe', 'shark'], shed: [1265], bank, leaveOpen: true, room: 5, roomKeep: { foods: [SHARK] }, reason: 'room for the ore'
        }, [], keepLog);
        expect(ok).toBe(true);
        expect([countById(1265), countById(1267)]).toEqual([0, 1]);
        expect(countById(SHARK)).toBe(22);
        expect(Inventory.free()).toBe(5);
    });
});
