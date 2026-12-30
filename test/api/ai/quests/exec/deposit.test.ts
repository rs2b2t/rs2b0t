import { decide as dragonStep } from '#/bot/api/ai/quests/defs/dragonslayer/index.js';
import { decide as workshopStep, EW_STAGE } from '#/bot/api/ai/quests/defs/elementalworkshop/index.js';
import { decide as ikovStep } from '#/bot/api/ai/quests/defs/ikov/index.js';
import { decide as regicideStep } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { decide as upassStep } from '#/bot/api/ai/quests/defs/upass/index.js';
import { decide as watchtowerStep } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import type { QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { itemName } from '#/bot/data/itemName.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { ScriptAborted } from '#/bot/runtime/ScriptContext.js';

afterEach(() => mock.restore());

function item(id: number, name: string | null, slot = 0): InvItemSnapshot {
    return { id, name, slot, count: 1, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] };
}

function fixture(pack: InvItemSnapshot[]) {
    const state = { pack, open: true, ready: true, closed: 0, elapsed: 0, accept: true, advance: () => {} };
    spyOn(Banking, 'open').mockResolvedValue(true);
    spyOn(reader, 'bankComId').mockImplementation(() => state.open ? 5382 : -1);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: 5292, side: state.open ? 5063 : -1, chat: -1 }));
    spyOn(reader, 'bankSideItems').mockImplementation(() => state.ready ? state.pack : []);
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => state.ready);
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(Execution, 'delayUntil').mockImplementation(async (condition, timeout = 6000) => {
        const deadline = state.elapsed + timeout;
        while (!condition() && state.elapsed < deadline) {
            state.elapsed += 20;
            state.advance();
        }
        return condition();
    });
    spyOn(Input, 'invButton').mockImplementation(id => {
        if (state.accept) state.pack = state.pack.filter(entry => entry.id !== id);
        return state.accept;
    });
    spyOn(Modals, 'close').mockImplementation(async () => {
        state.open = false;
        state.closed++;
        return true;
    });
    return state;
}

function deposit(options: Partial<Extract<QuestStep, { kind: 'deposit' }>> = {}): Promise<boolean> {
    return executeStep({ kind: 'deposit', bank: new Tile(2616, 3332, 0), keep: [], ...options }, [], () => {});
}

test('a full bank refusing a full backpack does not complete the deposit step', async () => {
    const state = fixture(Array.from({ length: 28 }, (_, slot) => item(1511, 'Logs', slot)));
    state.accept = false;
    expect(await deposit()).toBe(false);
    expect(state.pack).toHaveLength(28);
    expect(state.closed).toBe(1);
});

test('an unavailable bank side snapshot cannot count as an empty backpack', async () => {
    const state = fixture([item(1511, 'Logs')]);
    state.ready = false;
    expect(await deposit({ leaveOpen: true })).toBe(false);
    expect(state.pack.map(entry => entry.id)).toEqual([1511]);
});

test('deposit waits for delayed side contents before clearing the backpack', async () => {
    const state = fixture([item(1511, 'Logs')]);
    state.ready = false;
    state.advance = () => { if (state.elapsed >= 1600) state.ready = true; };
    expect(await deposit()).toBe(true);
    expect(state.pack).toEqual([]);
    expect(state.closed).toBe(1);
});

test('deposit preserves exact quest items and verifies the bank side before closing', async () => {
    const state = fixture([
        item(293, 'A key'), item(298, 'A key', 1), item(954, 'Rope', 2),
        item(1111, 'Rope fragment', 3), item(9999, null, 4)
    ]);
    expect(await deposit({ keep: ['ROPE'], keepIds: [293], exactKeep: true })).toBe(true);
    expect(state.pack.map(entry => entry.id)).toEqual([293, 954]);
    expect(state.closed).toBe(1);
});

test('substring keeps preserve quest item variants and leaveOpen keeps the bank open', async () => {
    const state = fixture([item(954, 'Rope'), item(1111, 'Rope fragment', 1), item(1511, 'Logs', 2)]);
    expect(await deposit({ keep: ['rope'], leaveOpen: true })).toBe(true);
    expect(state.pack.map(entry => entry.id)).toEqual([954, 1111]);
    expect(state.open).toBe(true);
});

test('a bank closing during deposit cannot report an empty side view as success', async () => {
    const state = fixture([item(1511, 'Logs')]);
    state.accept = false;
    state.advance = () => { state.open = false; state.ready = false; };
    expect(await deposit({ leaveOpen: true })).toBe(false);
    expect(state.pack.map(entry => entry.id)).toEqual([1511]);
});

test('stop interrupts deposit without closing the bank or reporting success', async () => {
    const state = fixture([item(1511, 'Logs')]);
    state.accept = false;
    const stopped = new ScriptAborted();
    spyOn(Execution, 'delayUntil').mockRejectedValue(stopped);
    await expect(deposit()).rejects.toBe(stopped);
    expect(state.closed).toBe(0);
});

test('deposit caps retain six food while removing retired tools', async () => {
    const state = fixture([...Array.from({ length: 8 }, (_, slot) => item(379, 'Lobster', slot)), item(946, 'Knife', 8)]);
    spyOn(Input, 'invButton').mockImplementation((id, slot, _comId, op) => {
        state.pack = state.pack.filter(entry => op === 1 ? entry.slot !== slot : entry.id !== id);
        return true;
    });
    expect(await deposit({ keepIds: [379], caps: [{ id: 379, qty: 6 }] })).toBe(true);
    expect(state.pack.map(entry => entry.id)).toEqual([379, 379, 379, 379, 379, 379]);
});

test('a refused food cap fails instead of reporting a prepared pack', async () => {
    const state = fixture(Array.from({ length: 8 }, (_, slot) => item(379, 'Lobster', slot)));
    state.accept = false;
    expect(await deposit({ keepIds: [379], caps: [{ id: 379, qty: 6 }] })).toBe(false);
    expect(state.pack).toHaveLength(8);
});

function bridgePack(state: { pack: InvItemSnapshot[] }, equipment: InvItemSnapshot[]) {
    spyOn(reader, 'equipment').mockReturnValue(equipment);
    const grams = new Map([[89, -4535], [86, 10], [385, 650], [33, 28], [590, 35], [946, 453], [995, 0]]);
    const weight = (lever = 0) => {
        const total = [...equipment, ...state.pack].reduce((sum, it) => sum + grams.get(it.id)! * it.count, lever);
        return Math.trunc(total / 1000) || 0;
    };
    spyOn(reader, 'weight').mockImplementation(() => weight());
    const snapshot = () => {
        const inv = new Map<string, number>();
        const invIds = new Map<number, number>();
        for (const it of state.pack) {
            const name = it.name!.toLowerCase();
            inv.set(name, (inv.get(name) ?? 0) + it.count);
            invIds.set(it.id, (invIds.get(it.id) ?? 0) + it.count);
        }
        const worn = new Set(equipment.map(it => it.name!.toLowerCase()));
        const wornIds = new Set(equipment.map(it => it.id));
        return { inv, invIds, worn, wornIds };
    };
    return { weight, snapshot };
}

test.each([
    { slots: 288, knives: 1, drawn: [946] },
    { slots: 288, knives: 2, drawn: [33] },
    { slots: 287, knives: 1, drawn: [] }
])("Ikov banks Wizard's boots at Ardougne ($slots occupied slots, knife count $knives)", async ({ slots, knives, drawn }) => {
    const state = fixture([
        { ...item(995, 'Coins'), count: 1000 },
        ...Array.from({ length: 6 }, (_, i) => item(379, 'Lobster', i + 1)),
        item(86, 'Pendant of lucien', 7), item(2579, "Wizard's boots", 8)
    ]);
    const bankIds = new Map([[995, 50858405], [379, 19], [857, 5], [946, knives], [33, 1], [590, 192]]);
    while (bankIds.size < slots) bankIds.set(5000 + bankIds.size, 1);
    spyOn(reader, 'bankSnapshotReady').mockReturnValue(true);
    spyOn(reader, 'varp').mockReturnValue(0);
    spyOn(reader, 'bankItems').mockImplementation(() => [...bankIds].map(([id, count], slot) => ({
        ...item(id, itemName(id), slot), count, comId: 5382, ops: ['Withdraw-1']
    })));
    spyOn(Input, 'invButton').mockImplementation((id, slot, com) => {
        const count = bankIds.get(id) ?? 0;
        if (com === 5382) {
            if (count === 1) bankIds.delete(id);
            else bankIds.set(id, count - 1);
            state.pack.push(item(id, itemName(id), state.pack.length));
        } else if (count || bankIds.size < 288) {
            state.pack = state.pack.filter(entry => entry.slot !== slot);
            bankIds.set(id, count + 1);
        }
        return true;
    });
    const { snapshot } = bridgePack(state, []);
    const decide = () => ikovStep({
        ...snapshot(), journal: 'inProgress', stage: 10, tile: { x: 2615, z: 3332, level: 0 }, noProgress: 5,
        bankKnown: true, bankCoins: 50858405, bankIds
    });
    const step = decide();
    if (step.kind !== 'deposit') throw new Error(step.kind);
    expect(await deposit({ ...step, leaveOpen: true }), `elapsed ${state.elapsed}ms`).toBe(true);
    expect(bankIds.get(2579)).toBe(1);
    expect(state.pack.map(it => it.id)).toEqual([995, 379, 379, 379, 379, 379, 379, 86, ...drawn]);
    const kit = decide();
    if (kit.kind !== 'withdraw') throw new Error(kit.kind);
    expect(await executeStep({ ...kit, bank: new Tile(2616, 3332, 0) }, [], () => {})).toBe(true);
    expect(decide()).toMatchObject({ kind: 'custom', name: 'fetch the boots of lightness' });
});

test.each([
    { sharks: 6, kg: 0, coins: 1000, extra: [] },
    { sharks: 8, kg: 1, coins: 1997, extra: [item(590, 'Tinderbox', 11), item(946, 'Knife', 12)] }
])('Ikov trims a $sharks shark pack at the south gate for the return crossing with the lever', async ({ sharks, kg, coins, extra }) => {
    const state = fixture([
        ...Array.from({ length: sharks }, (_, slot) => item(385, 'Shark', slot)),
        item(33, 'Lit candle', 8), item(946, 'Knife', 9),
        { ...item(995, 'Coins', 10), count: coins }, ...extra
    ]);
    spyOn(Input, 'invButton').mockImplementation((id, slot, _comId, op) => {
        state.pack = state.pack.filter(entry => op === 1 ? entry.slot !== slot : entry.id !== id);
        return true;
    });
    const { weight, snapshot } = bridgePack(state, [item(86, 'Pendant of lucien', 2), item(89, 'Boots of lightness', 10)]);
    const decide = () => ikovStep({
        ...snapshot(), journal: 'inProgress', stage: 10, tile: { x: 2661, z: 9803, level: 0 }, noProgress: 8,
        bankKnown: true, bankCoins: 215792, bankIds: new Map([[861, 1], [385, 355], [590, 2]])
    });
    expect(weight()).toBe(kg);
    const step = decide();
    expect(step.kind).toBe('deposit');
    if (step.kind !== 'deposit') return;
    expect(await deposit(step)).toBe(true);
    expect(state.pack.map(it => it.id)).toEqual([385, 385, 385, 385, 385, 995]);
    expect(state.pack.find(it => it.id === 995)?.count).toBe(coins);
    expect(weight(56)).toBeLessThan(0);
    expect(decide()).toMatchObject({ kind: 'custom', name: 'unlock the south gate' });
});

test.each([
    { slots: 288, bankedKnife: false, sharks: 4, tools: [946, 33] },
    { slots: 287, bankedKnife: false, sharks: 5, tools: [33] },
    { slots: 288, bankedKnife: true, sharks: 5, tools: [33] }
])('Ikov trims for the bridge with $slots bank slots occupied and bankedKnife=$bankedKnife', async ({ slots, bankedKnife, sharks, tools }) => {
    const state = fixture([
        { ...item(995, 'Coins'), count: 1000 },
        ...Array.from({ length: 6 }, (_, i) => item(385, 'Shark', i + 1)),
        item(946, 'Knife', 7), item(33, 'Lit candle', 8), item(86, 'Pendant of lucien', 9)
    ]);
    const bankIds = new Map([[995, 816879], [385, 31], [857, 4], [861, 1], [590, 2]]);
    if (bankedKnife) bankIds.set(946, 1);
    while (bankIds.size < slots) bankIds.set(5000 + bankIds.size, 1);
    spyOn(Input, 'invButton').mockImplementation((id, slot, _comId, op) => {
        if (!bankIds.has(id) && bankIds.size === 288) return true;
        const before = state.pack.length;
        state.pack = state.pack.filter(entry => op === 1 ? entry.slot !== slot : entry.id !== id);
        bankIds.set(id, (bankIds.get(id) ?? 0) + before - state.pack.length);
        return true;
    });
    const { weight, snapshot } = bridgePack(state, [item(89, 'Boots of lightness', 10)]);
    const decide = () => ikovStep({
        ...snapshot(), journal: 'inProgress', stage: 10, tile: { x: 2721, z: 3493, level: 0 }, noProgress: 3,
        bankKnown: true, bankCoins: 816879, bankIds
    });
    expect(weight()).toBe(0);
    const step = decide();
    expect(step.kind).toBe('deposit');
    if (step.kind !== 'deposit') return;
    expect(await deposit(step), `elapsed ${state.elapsed}ms`).toBe(true);
    expect(state.pack.map(it => it.id)).toEqual([995, ...Array(sharks).fill(385), ...tools, 86]);
    expect(bankIds.get(385)).toBe(37 - sharks);
    expect(weight(56)).toBeLessThan(0);
    expect(decide()).toMatchObject({ kind: 'custom', name: 'unlock the south gate' });
});

test.each([
    { ore: 440, food: 0, draw: 8 },
    { ore: 453, food: 3, draw: 5 }
])('Dragon Slayer banks ore $ore for maze food and keeps the key, toad and carried food', async ({ ore, food, draw }) => {
    const kept = [2875, 1542, ...Array<number>(food).fill(379)];
    const pack = [...Array<number>(21).fill(ore), ...kept];
    const state = fixture(pack.map((id, slot) => item(id, itemName(id), slot)));
    const decide = () => dragonStep({
        journal: 'inProgress', progress: { stage: 2, flags: new Set() }, noProgress: 0,
        tile: { x: 3253, z: 3420, level: 0 }, freeSlots: Inventory.free(),
        inv: new Map(state.pack.map(({ id }) => [itemName(id).toLowerCase(), Inventory.countById(id)])),
        invIds: new Map(state.pack.map(({ id }) => [id, Inventory.countById(id)])),
        worn: new Set(['rune pickaxe']), wornIds: new Set([1275]),
        bankKnown: true, bankCoins: 4015881, bankIds: new Map([[ore, 406], [379, 13]])
    });
    const step = decide();
    if (step.kind !== 'deposit') throw new Error(step.kind === 'wait' ? step.reason : step.kind);
    expect(await deposit({ ...step, leaveOpen: true })).toBe(true);
    expect(state.pack.map(entry => entry.id)).toEqual(kept);
    expect(decide()).toMatchObject({ kind: 'withdraw', items: [{ id: 379, qty: draw }] });
});

test('Dragon Slayer banks the jug behind an unbankable toad and heads for iron on the next nail step', async () => {
    const pack = [1542, 2875, 1538, 1540, 995, 2347, 1935, 1275];
    const state = fixture(pack.map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 995 ? 1000 : 1 })));
    const tile = new Tile(3092, 3245, 0);
    spyOn(Game, 'tile').mockReturnValue(tile);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'smithing' ? 37 : 56);
    spyOn(Navigator, 'findPath').mockResolvedValue({ ok: true, cost: 1, expanded: 1, waypoints: [], hops: [] });
    spyOn(reader, 'locs').mockReturnValue([]);
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    spyOn(Input, 'invButton').mockImplementation(id => {
        if (id !== 2875) state.pack = state.pack.filter(entry => entry.id !== id);
        return true;
    });
    const decide = () => dragonStep({
        journal: 'inProgress', progress: { stage: 3, flags: new Set(['map-melzar', 'map-ice', 'map-wormbrain', 'has-shield']) },
        tile, noProgress: 0, mining: 56, freeSlots: Inventory.free(),
        inv: new Map(state.pack.map(({ id, count }) => [itemName(id).toLowerCase(), count])),
        invIds: new Map(state.pack.map(({ id, count }) => [id, count])),
        worn: new Set(), wornIds: new Set(), bankKnown: true, bankCoins: 4002848, bankIds: new Map([[440, 408], [2347, 2]])
    });
    const step = decide();
    expect(step).toMatchObject({ kind: 'custom', name: expect.stringContaining('smith 12 nails') });
    await executeStep(step, [], () => {});
    expect(state.pack.map(it => it.id), `elapsed ${state.elapsed}ms`).toEqual(pack.filter(id => id !== 1935));
    await executeStep(decide(), [], () => {});
    expect(walk.mock.calls[0]?.[0]).toMatchObject({ x: 3040, z: 9773, level: 0 });
});

test('Elemental Workshop banks the talisman behind two unbankable toads and moves on to Thread', async () => {
    const pack = [946, 385, 385, 385, 385, 385, 385, 385, 385, 2875, 2875, 3697, 2887, 2886, 1275, 2347, 453, 453, 453, 453];
    const state = fixture(pack.map((id, slot) => item(id, itemName(id), slot)));
    spyOn(Input, 'invButton').mockImplementation(id => {
        if (id !== 2875) state.pack = state.pack.filter(entry => entry.id !== id);
        return true;
    });
    const worn = [1161, 1305, 1127, 1197, 1079];
    const decide = () => workshopStep({
        journal: 'inProgress', stage: EW_STAGE.SLASHED, tile: { x: 2721, z: 3493, level: 0 }, noProgress: 1,
        mining: 41, attack: 60, freeSlots: Inventory.free(),
        inv: new Map(state.pack.map(({ id }) => [itemName(id).toLowerCase(), Inventory.countById(id)])),
        invIds: new Map(state.pack.map(({ id }) => [id, Inventory.countById(id)])),
        worn: new Set(worn.map(id => itemName(id).toLowerCase())), wornIds: new Set(worn),
        bankKnown: true, bankCoins: 34605293, bankIds: new Map([[385, 1083], [453, 78], [1275, 1], [2887, 45]])
    });
    const step = decide();
    if (step.kind !== 'deposit') throw new Error(step.kind);
    expect(await deposit({ ...step, leaveOpen: true }), `elapsed ${state.elapsed}ms`).toBe(true);
    expect(state.pack.map(it => it.id)).toEqual(pack.filter(id => id !== 3697));
    expect(decide()).toMatchObject({ kind: 'wait', prepareItems: [{ item: 'Thread', count: 1 }] });
});

test.each([
    { toolsBanked: true, noProgress: 5 },
    { toolsBanked: false, noProgress: 8 }
])('Regicide stage 1 banks workshop leftovers behind unbankable toads (toolsBanked=$toolsBanked)', async ({ toolsBanked, noProgress }) => {
    const tools = [2347, 1733];
    const pack = [
        954, 954, 954, 385, 385, 385, 385, 385, 385, 385, 385, 2875, 2875, 2886, 1275, 2347,
        2890, 995, 1759, 1759, 1759, 1759, 2888, 1733, 3206
    ].filter(id => !toolsBanked || !tools.includes(id));
    const bankIds = new Map([[385, 1083], [1275, 1], [590, 1], [233, 1]]);
    if (toolsBanked) {
        for (const id of tools) bankIds.set(id, 1);
    }
    const state = fixture(pack.map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 995 ? 903 : 1 })));
    spyOn(Input, 'invButton').mockImplementation(id => {
        if (id !== 2875) state.pack = state.pack.filter(entry => entry.id !== id);
        return true;
    });
    const worn = [1161, 1305, 1127, 1197, 1079];
    const decide = () => regicideStep({
        journal: 'inProgress', stage: 1, tile: { x: 2655, z: 3283, level: 0 }, noProgress,
        mining: 41, freeSlots: Inventory.free(),
        inv: new Map(state.pack.map(({ id }) => [itemName(id).toLowerCase(), Inventory.countById(id)])),
        invIds: new Map(state.pack.map(({ id }) => [id, Inventory.countById(id)])),
        worn: new Set(worn.map(id => itemName(id).toLowerCase())), wornIds: new Set(worn),
        bankKnown: true, bankCoins: 34604292, bankIds
    });
    const step = decide();
    if (step.kind !== 'deposit') throw new Error(step.kind);
    expect(await deposit({ ...step, leaveOpen: true }), `elapsed ${state.elapsed}ms`).toBe(true);
    expect(state.pack.map(it => it.id)).toEqual(pack.filter(id => ![2886, 2347, 2890, 2888, 1733].includes(id)));
    expect(decide()).toMatchObject({ kind: 'buy', item: 'Bronze arrow', qty: 10 });
});

test('Underground Pass clears a full pack before drawing armour on a stage zero resume', async () => {
    const stacks = new Map([[995, 5519], [882, 10], [886, 190]]);
    const state = fixture([
        995, 385, 385, 385, 385, 385, 385, 385, 385, 677, 693, 954, 954, 954, 676, 691, 692,
        2875, 2875, 669, 670, 882, 590, 952, 886, 1925, 857, 1305
    ].map((id, slot) => ({ ...item(id, itemName(id), slot), count: stacks.get(id) ?? 1 })));
    const stock = [1127, 1093, 1163, 1191].map((id, slot) => ({
        ...item(id, itemName(id), slot), count: id === 1191 ? 42 : 1, comId: 5382, ops: ['Withdraw-1']
    }));
    spyOn(reader, 'bankItems').mockReturnValue(stock);
    spyOn(reader, 'varp').mockReturnValue(0);
    spyOn(Input, 'invButton').mockImplementation((id, _slot, com) => {
        if (com === 5382) {
            if (state.pack.length < 28) state.pack.push(item(id, itemName(id), state.pack.length));
        } else if (id !== 2875) {
            state.pack = state.pack.filter(entry => entry.id !== id);
        }
        return true;
    });
    const decide = () => upassStep({
        journal: 'inProgress', stage: 0, progress: { stage: 0, flags: new Set(['started']) },
        tile: { x: 2655, z: 3283, level: 0 }, noProgress: 8, freeSlots: Inventory.free(), worn: new Set(),
        inv: new Map(state.pack.map(({ id }) => [itemName(id).toLowerCase(), Inventory.countById(id)])),
        invIds: new Map(state.pack.map(({ id }) => [id, Inventory.countById(id)])),
        bankKnown: true, bankCoins: 236319, bank: new Map(stock.map(({ id, count }) => [itemName(id).toLowerCase(), count])),
        bankIds: new Map(stock.map(({ id, count }) => [id, count]))
    });
    expect(Inventory.free()).toBe(0);
    const logs: string[] = [];
    for (const kind of ['deposit', 'withdraw'] as const) {
        const step = decide();
        if (step.kind !== 'deposit' && step.kind !== 'withdraw') throw new Error(step.kind);
        expect(await executeStep({ ...step, leaveOpen: true }, [], m => logs.push(m)), logs.join('\n')).toBe(true);
        expect(step.kind).toBe(kind);
    }
    expect(state.pack.map(it => it.id)).toEqual([
        995, 385, 385, 385, 385, 385, 385, 385, 385, 954, 954, 954, 2875, 2875,
        882, 590, 952, 1925, 857, 1305, 1127, 1093, 1163, 1191
    ]);
    expect(decide()).toMatchObject({ kind: 'custom', name: expect.stringContaining('wear Dragon longsword') });
});

describe('an item the bank refuses', () => {
    const TOAD = 2875;
    function refusing(id: number): ReturnType<typeof fixture> {
        const state = fixture([item(TOAD, 'Bloated toad'), item(1511, 'Logs', 1), item(526, 'Bones', 2)]);
        spyOn(Input, 'invButton').mockImplementation(clicked => {
            if (clicked !== id) state.pack = state.pack.filter(entry => entry.id !== clicked);
            return true;
        });
        return state;
    }

    test('fails the step it was junk to, after the rest is banked', async () => {
        const state = refusing(TOAD);
        expect(await deposit()).toBe(false);
        expect(state.pack.map(entry => entry.id)).toEqual([TOAD]);
        expect(state.elapsed).toBeLessThanOrEqual(6000);
    });

    test('does not fail a step that keeps it', async () => {
        const state = refusing(TOAD);
        expect(await deposit({ keepIds: [TOAD] })).toBe(true);
        expect(state.pack.map(entry => entry.id)).toEqual([TOAD]);
    });
});

test('Watchtower cleanup executes its phase caps and preserves the active potion', async () => {
    const state = fixture([
        item(2395, 'Magic ogre potion'), item(249, 'Guam leaf', 1),
        ...Array.from({ length: 26 }, (_, i) => item(1891, 'Cake', i + 2))
    ]);
    spyOn(Input, 'invButton').mockImplementation((id, slot, _comId, op) => {
        state.pack = state.pack.filter(entry => op === 1 ? entry.slot !== slot : entry.id !== id);
        return true;
    });
    const step = watchtowerStep({
        journal: 'inProgress', stage: 10, progress: { stage: 10, flags: new Set(['shamans-left:6']) },
        inv: new Map([['magic ogre potion', 1], ['guam leaf', 1], ['cake', 26]]),
        invIds: new Map([[2395, 1], [249, 1], [1891, 26]]), worn: new Set(),
        bankKnown: true, bank: new Map(), bankIds: new Map(), bankCoins: 0, noProgress: 0, freeSlots: 0,
        tile: { x: 2612, z: 3092, level: 0 }
    });
    expect(step.kind).toBe('deposit');
    expect(await executeStep(step, [], () => {})).toBe(true);
    expect(state.pack.filter(item => item.id === 1891)).toHaveLength(8);
    expect(state.pack.some(item => item.id === 249)).toBe(false);
    expect(state.pack.some(item => item.id === 2395)).toBe(true);
});
