import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { reader, type ObjRecord } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { decide as decideDragon } from '#/bot/api/ai/quests/defs/dragonslayer/index.js';
import { decide as decideHero, HERO_STAGE } from '#/bot/api/ai/quests/defs/heroquest/index.js';
import { decide as decideHorror } from '#/bot/api/ai/quests/defs/horror/index.js';
import { decide as decideLegends } from '#/bot/api/ai/quests/defs/legends/index.js';
import { LQ_ID } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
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
const STACKS = new Set([COINS, 554, 555, 556, 557, 560, 562, 563, 564, 882]);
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

    test('Dragon Slayer banks four lobsters for the last four coal and resumes the nail step', async () => {
        const levels = spyOn(Skills, 'effective').mockImplementation(skill => skill === 'smithing' ? 34 : 57);
        restores.push(() => levels.mockRestore());
        const invIds = new Map([[1542, 1], [1538, 1], [2347, 1], [440, 6], [1275, 1], [LOBSTER, 9], [COINS, 1000], [453, 8]]);
        const pack = [...invIds].flatMap(([id, count]) => id === COINS ? [{ id, count }] : ones(id, count));
        const { state, countById } = fakeBank(pack, { [LOBSTER]: 28, 440: 790, 453: 217 });
        const decide = () => decideDragon({
            journal: 'inProgress', progress: { stage: 3, flags: new Set(['map-melzar', 'map-ice', 'map-wormbrain', 'has-shield']) },
            tile: { x: 3038, z: 9761, level: 0 }, noProgress: 8, mining: 57, freeSlots: Inventory.free(),
            inv: new Map([['iron ore', countById(440)], ['coal', countById(453)], ['lobster', countById(LOBSTER)]]),
            invIds: new Map(state.pack.map(({ id }) => [id, countById(id)])),
            worn: new Set(), wornIds: new Set([1161, 1329, 1121, 1073]), bankKnown: true, bankIds: state.bank, bankCoins: 2473798
        });
        expect(Inventory.free()).toBe(0);
        const step = decide();
        if (step.kind !== 'deposit') throw new Error(`expected a deposit, got ${step.kind}`);
        expect(await executeStep({ ...step, bank, leaveOpen: true }, [], keepLog)).toBe(true);
        expect(Inventory.free()).toBe(4);
        expect(state.bank.get(LOBSTER)).toBe(32);
        for (const [id, count] of invIds) expect(countById(id)).toBe(id === LOBSTER ? 5 : count);
        expect(decide()).toMatchObject({ kind: 'custom', name: expect.stringContaining('smith 12 nails') });
    });

    test.each([0, 1, 2])('Hero banks caskets only when the herb or vial needs room (%i free)', async free => {
        const invIds = new Map([
            [2372, 1], [2376, 1], [2396, 1], [33, 1], [464, 3], [1971, 3], [405, 4 - free], [COINS, 5151],
            [1579, 1], [1586, 1], [229, 1], [1275, 1], [1305, 1], [233, 1], [1540, 1], [247, 1],
            [1917, 2], [1623, 2], [1619, 1]
        ]);
        const pack = [...invIds].flatMap(([id, count]) => STACKS.has(id) ? [{ id, count }] : ones(id, count));
        const { state, countById } = fakeBank(pack, { 255: 32, [VIAL]: 21, 405: 29 });
        const decide = () => decideHero({
            journal: 'inProgress', stage: HERO_STAGE.PHOENIX_ARMBAND, tile: { x: 3094, z: 3489, level: 0 }, noProgress: 0,
            inv: new Map(), invIds: new Map(state.pack.map(({ id }) => [id, countById(id)])), freeSlots: Inventory.free(),
            worn: new Set(), wornIds: new Set([845, 886]), bankKnown: true, bankIds: state.bank, bankCoins: 21673611
        });
        expect(Inventory.free()).toBe(free);
        for (const id of [255, VIAL]) {
            const step = decide();
            if (step.kind !== 'withdraw') throw new Error(step.kind);
            expect(step.items).toMatchObject([{ id, qty: 1 }]);
            const full = Inventory.free() === 0;
            const caskets = countById(405);
            expect(await executeStep({ ...step, bank, leaveOpen: true }, [], keepLog)).toBe(true);
            expect(countById(id)).toBe(1);
            expect(countById(405)).toBe(full ? 0 : caskets);
        }
        expect(state.bank.get(405)).toBe(29 + (free < 2 ? 4 - free : 0));
        for (const [id, count] of invIds) {
            if (id !== 405) expect(countById(id)).toBe(count);
        }
        expect(decide()).toMatchObject({ kind: 'custom', name: 'mix the harralander into the vial of water' });
    });

    test.each([0, 1])('Legends banks the chisel only for a new Law rune stack at stage 10 (held %i)', async held => {
        const status = spyOn(Quests, 'status').mockImplementation(name => name === 'Lost City' ? 'complete' : 'unknown');
        restores.push(() => status.mockRestore());
        const invIds = new Map([
            [995, 1137], [722, 1], [564, 3], [555, 30], [557, 1], [715, 1], [975, 1], [1359, 1],
            [716, 1], [held ? 563 : 143, 1], [1271, 1], [139, 2], [379, 2], [566, 1], [558, 1],
            [1607, 1], [1601, 1], [1603, 1], [1605, 1], [1609, 1], [1523, 1], [567, 1], [1611, 1],
            [1755, 1], [1613, 1], [954, 1]
        ]);
        const pack = [...invIds].flatMap(([id, count]) => STACKS.has(id) ? [{ id, count }] : ones(id, count));
        const { state, countById } = fakeBank(pack, { 563: 24077, 379: 12 });
        expect(Inventory.free()).toBe(0);
        const decide = () => decideLegends({
            journal: 'inProgress', stage: 10, tile: { x: 2853, z: 2954, level: 0 }, noProgress: 0,
            inv: new Map([['coins', countById(COINS)], ['lobster', countById(LOBSTER)]]),
            invIds: new Map(state.pack.map(({ id }) => [id, countById(id)])), freeSlots: Inventory.free(),
            worn: new Set(), wornIds: new Set([2673, 1305, 1127, 1191, 1079]), attack: 60, mining: 52,
            bankKnown: true, bankIds: state.bank, bank: new Map([['lobster', 12]]), bankCoins: 7209593
        });
        const step = decide();
        if (step.kind !== 'withdraw') throw new Error(`expected a withdrawal, got ${step.kind}`);
        expect(step.items).toEqual([{ id: LQ_ID.LAW_RUNE, name: 'Law rune', qty: 2 - held }]);
        expect(await executeStep({ ...step, bank, leaveOpen: true }, [], keepLog)).toBe(true);
        expect(countById(LQ_ID.LAW_RUNE)).toBe(2);
        expect(state.bank.get(LQ_ID.CHISEL) ?? 0).toBe(1 - held);
        expect(countById(LOBSTER)).toBe(2);
        expect(decide()).toMatchObject({ kind: 'custom', name: 'fetch the Book of Binding from the gem room' });
    });

    test('Legends banks spare wall runes before picking Snake weed with a full pack at stage 15', async () => {
        const invIds = new Map([
            [722, 1], [564, 3], [555, 30], [557, 1], [715, 1], [975, 1], [1359, 1], [716, 1],
            [736, 3], [1271, 1], [727, 1], [139, 4], [566, 1], [558, 1], [730, 1], [379, 5],
            [1523, 1], [567, 1], [563, 2], [954, 1], [995, 5000]
        ]);
        const pack = [...invIds].flatMap(([id, count]) => STACKS.has(id) || id === LQ_ID.YOMMI_SEEDS_GERM ? [{ id, count }] : ones(id, count));
        const { state, countById } = fakeBank(pack, { 139: 21, 227: 22, 379: 7, 557: 1776, 558: 372, 563: 24075 });
        const decide = () => decideLegends({
            journal: 'inProgress', stage: 15, tile: { x: 2761, z: 3016, level: 0 }, noProgress: 8,
            inv: new Map([['coins', countById(COINS)], ['lobster', countById(LOBSTER)]]),
            invIds: new Map(state.pack.map(({ id }) => [id, countById(id)])), freeSlots: Inventory.free(),
            worn: new Set(), wornIds: new Set([2673, 1305, 1127, 1191, 1079]), attack: 60, mining: 52,
            bankKnown: true, bankIds: state.bank, bank: new Map([['lobster', 7]]), bankCoins: 7205730
        });
        expect(Inventory.free()).toBe(0);
        const step = decide();
        expect(step).toMatchObject({ kind: 'deposit' });
        if (step.kind !== 'deposit') return;
        expect(await executeStep({ ...step, leaveOpen: true }, [], keepLog)).toBe(true);
        expect(Inventory.free()).toBe(4);
        for (const [id, count] of invIds) {
            expect(countById(id)).toBe([557, 558, 563, 566].includes(id) ? 0 : count);
        }
        expect(decide()).toMatchObject({ kind: 'custom', name: 'pick the Snake weed' });
        state.pack.push(...ones(LQ_ID.SNAKE_WEED, 1));
        expect(decide()).toMatchObject({ kind: 'custom', name: 'pick the Ardrigal' });
        state.pack.push(...ones(LQ_ID.ARDRIGAL, 1));
        expect(decide()).toMatchObject({ kind: 'withdraw', items: [{ id: VIAL, qty: 1 }] });
    });

    test.each([0, 1])('Legends banks the chisel only when the stage 15 vial needs room (%i free)', async free => {
        const status = spyOn(Quests, 'status').mockImplementation(name => name === 'Lost City' ? 'complete' : 'unknown');
        restores.push(() => status.mockRestore());
        const invIds = new Map([
            [1523, 1], [567, 1], [564, 3], [555, 30], [722, 1], [995, 1020], [715, 1], [975, 1],
            [1359, 1], [716, 1], [139, 4], [1275, 1], [736, 3], [143, 1], [730, 1], [727, 1],
            [1526, 1], [1528, 1], [385, 5], [1755, 1], [954, 1]
        ]);
        if (free) invIds.delete(143);
        const pack = [...invIds].flatMap(([id, count]) => STACKS.has(id) || id === LQ_ID.YOMMI_SEEDS_GERM ? [{ id, count }] : ones(id, count));
        const { state, countById } = fakeBank(pack, { 227: 1, 1755: 1, 385: 283, 139: 15 });
        const decide = () => decideLegends({
            journal: 'inProgress', stage: 15, tile: { x: 2853, z: 2954, level: 0 }, noProgress: 8,
            inv: new Map([['coins', countById(COINS)], ['shark', countById(SHARK)]]),
            invIds: new Map(state.pack.map(({ id }) => [id, countById(id)])), freeSlots: Inventory.free(),
            worn: new Set(), wornIds: new Set([1159, 1305, 1127, 1197, 1079]), attack: 60, mining: 52,
            bankKnown: true, bankIds: state.bank, bank: new Map([['shark', 283]]), bankCoins: 224243
        });
        expect(Inventory.free()).toBe(free);
        const step = decide();
        if (step.kind !== 'withdraw') throw new Error(`expected a withdrawal, got ${step.kind}`);
        expect(step.items).toEqual([{ id: VIAL, name: 'Vial of water', qty: 1 }]);
        expect(await executeStep({ ...step, bank, leaveOpen: true }, [], keepLog)).toBe(true);
        expect(state.bank.get(LQ_ID.CHISEL)).toBe(2 - free);
        expect(countById(VIAL)).toBe(1);
        for (const [id, count] of invIds) {
            expect(countById(id)).toBe(id === LQ_ID.CHISEL ? free : count);
        }
        expect(decide()).toMatchObject({ kind: 'useOn', item: 'Snake weed', target: 'Vial of water' });
    });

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
