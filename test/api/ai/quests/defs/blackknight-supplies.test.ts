import { describe, expect, test } from 'bun:test';
import { blackknight, decide } from '#/bot/api/ai/quests/defs/blackknight.js';
import { evaluate } from '#/bot/api/ai/quests/EligibilityEvaluator.js';
import { planProvisioning } from '#/bot/api/ai/quests/engine/provisioning.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Loc, Locs } from '#/bot/api/locs/Locs.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { reader, type InvItemSnapshot, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { Input } from '#/bot/input/Input.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const snapshot = (over: Partial<QuestSnapshot> = {}): QuestSnapshot => ({
    journal: 'inProgress', stage: 1, inv: new Map(), worn: new Set(), bank: new Map(), bankKnown: true,
    bankCoins: 1000, noProgress: 0, freeSlots: 28, ...over
});

test('an account with 12 quest points can acquire its fortress disguise instead of being blocked', () => {
    expect(evaluate(blackknight.record, { questPoints: 12, skillLevels: new Map(), completedQuests: new Set() },
        { counts: new Map(), bankKnown: true }, 'notStarted')).toMatchObject({ status: 'READY', reasons: [] });
    const plan = planProvisioning(blackknight.record.items, new Map(), new Map());
    expect(plan.blocked).toEqual([]);
    for (const item of plan.gather) expect(blackknight.gather?.[item.name.toLowerCase()]).toBeFunction();
});

test('the quest point requirement still applies when supplies are acquirable', () => {
    expect(evaluate(blackknight.record, { questPoints: 11, skillLevels: new Map(), completedQuests: new Set() },
        { counts: new Map(), bankKnown: true }, 'notStarted').status).toBe('BLOCKED');
});

test('startup withdraws one ordinary cabbage with the coin float already held', async () => {
    const pack: InvItemSnapshot[] = [{ id: 995, name: 'Coins', count: 1000, slot: 0, comId: 5064, ops: [] }];
    const row = { id: 1965, name: 'Cabbage', count: 4, slot: 1, comId: 5382, ops: ['Withdraw-1'] };
    const plan = planProvisioning(blackknight.record.items, new Map([['coins', 1000]]), new Map([['cabbage', 4]]),
        new Map(), { invIds: new Map([[995, 1000]]), bankIds: new Map([[1965, 4]]) });
    const restore = [
        stubProps(Banking, { open: async () => true }),
        stubProps(reader, {
            bankComId: () => 5382, bankItems: () => [row], bankSideItems: () => pack,
            bankSideSnapshotReady: () => true, varp: () => 0, modals: () => ({ main: 5292, side: 5063, chat: -1 })
        }),
        stubProps(Input, { invButton: (id, slot, com, op) => {
            if (id !== row.id || slot !== row.slot || com !== row.comId || op !== 1) return false;
            pack.push({ ...row, count: 1, comId: 5064 });
            return true;
        } }),
        stubProps(Execution, { delayUntil: async check => check() })
    ];
    try {
        const ok = await executeStep({ kind: 'withdraw', bank: new Tile(3252, 3420, 0), items: plan.withdraw, leaveOpen: true }, [], () => {});
        expect(ok).toBe(true);
        expect(Inventory.countById(1965)).toBe(1);
    } finally { restore.reverse().forEach(fn => fn()); }
});

test('startup gathers ordinary cabbage when only Draynor Manor cabbage is held or banked', () => {
    const plan = planProvisioning(blackknight.record.items, new Map([['cabbage', 1]]), new Map([['cabbage', 2]]),
        new Map(), { invIds: new Map([[1967, 1]]), bankIds: new Map([[1967, 2]]) });
    expect(plan.withdraw).toEqual([]);
    expect(plan.gather).toContainEqual({ name: 'Cabbage', need: 1 });
});

test('resuming without disguise checks the bank before shopping', () => {
    expect(decide(snapshot({ bankKnown: false }))).toEqual({ kind: 'scanBank' });
    expect(decide(snapshot({ bank: new Map([['iron chainbody', 1]]) }))).toEqual({ kind: 'withdraw', items: [{ name: 'Iron chainbody', qty: 1 }] });
});

test('missing disguise pieces are bought from stocked shops', () => {
    expect(decide(snapshot())).toMatchObject({ kind: 'buy', item: 'Iron chainbody', qty: 1, shop: { npc: 'Wayne' } });
    expect(decide(snapshot({ worn: new Set(['iron chainbody']) }))).toMatchObject({ kind: 'buy', item: 'Bronze med helm', qty: 1, shop: { npc: 'Peksa' } });
});

test('missing cabbage does not imply the potion was sabotaged', () => {
    const s = snapshot({ stage: 2, worn: new Set(['iron chainbody', 'bronze med helm']) });
    expect(decide(s)).toMatchObject({ kind: 'custom', name: 'pick cabbage' });
    expect(decide({ ...s, bank: new Map([['cabbage', 1]]) })).toEqual({ kind: 'withdraw', items: [{ name: 'Cabbage', id: 1965, qty: 1 }] });
});

describe('food past the knights', () => {
    const LOBSTER = 379;
    const TROUT = 333;
    const ready = (over: Partial<QuestSnapshot> = {}): QuestSnapshot => snapshot({
        hitpoints: 15, tile: new Tile(2946, 3369, 0), worn: new Set(['iron chainbody', 'bronze med helm']),
        inv: new Map([['cabbage', 1]]), invIds: new Map([[1965, 1]]), bankIds: new Map([[LOBSTER, 20]]), ...over
    });

    test('an account with a small bar takes rations before it looks for the disguise', () => {
        const step = { kind: 'withdraw', items: [{ id: LOBSTER, name: 'Lobster', qty: 8 }] };
        expect(decide(ready())).toMatchObject(step);
        expect(decide(ready({ worn: new Set(), inv: new Map(), invIds: new Map() }))).toMatchObject(step);
    });

    test.each([
        { hitpoints: 35, held: 0, stage: 1, x: 2946, z: 3369, what: 'a larger bar' },
        { hitpoints: 15, held: 3, stage: 1, x: 2946, z: 3369, what: 'enough for the way in the pack' },
        { hitpoints: 15, held: 0, stage: 1, x: 3016, z: 3514, what: 'it at the door' },
        { hitpoints: 15, held: 0, stage: 2, x: 3025, z: 3507, what: 'it at the grill' }
    ])('no trip to the bank with $what', ({ hitpoints, held, stage, x, z }) => {
        const step = decide(ready({ hitpoints, stage, tile: new Tile(x, z, 0), invIds: new Map([[1965, 1], [TROUT, held]]) }));
        expect(step).toMatchObject({ kind: 'custom', name: stage === 1 ? 'listen at the grill' : 'sabotage the potion' });
    });

    test('a bank without food does not hold it up, and nor does the reward', () => {
        expect(decide(ready({ bankIds: new Map() }))).toMatchObject({ kind: 'custom', name: 'listen at the grill' });
        expect(decide(ready({ stage: 3 }))).toMatchObject({ kind: 'talk', stop: { npc: 'Sir Amik Varze' } });
    });
});

test('confirmed sabotage claims the reward even with a spare cabbage and no disguise', () => {
    expect(decide(snapshot({ stage: 3, inv: new Map([['cabbage', 1]]) }))).toMatchObject({ kind: 'talk', stop: { npc: 'Sir Amik Varze' } });
});

test('Draynor Manor cabbage cannot satisfy the ordinary cabbage requirement', () => {
    const s = snapshot({ stage: 2, worn: new Set(['iron chainbody', 'bronze med helm']),
        inv: new Map([['cabbage', 1]]), invIds: new Map([[1967, 1]]), bank: new Map([['cabbage', 2]]), bankIds: new Map([[1967, 2]]) });
    expect(decide(s)).toMatchObject({ kind: 'custom', name: 'pick cabbage' });
    expect(decide({ ...s, bankIds: new Map([[1965, 1], [1967, 1]]) })).toMatchObject({ kind: 'withdraw', items: [{ name: 'Cabbage', id: 1965, qty: 1 }] });
});

test('cabbage gathering walks inside the farm fence before attempting a pick', async () => {
    const walks: WorldTile[] = [];
    const restore = [
        stubProps(Inventory, { items: () => [] }),
        stubProps(Game, { tile: () => new Tile(3053, 3306, 0) }),
        stubProps(reader, { locs: () => [] }),
        stubProps(Traversal, { walkResilient: async tile => { walks.push(tile); return false; } })
    ];
    try {
        const step = blackknight.gather!.cabbage(snapshot(), 1);
        expect(step.kind).toBe('custom');
        if (step.kind === 'custom') await step.run(() => {});
        expect(walks).toHaveLength(1);
        expect(walks[0].x).toBeGreaterThanOrEqual(3044);
        expect(walks[0].x).toBeLessThanOrEqual(3066);
        expect(walks[0].z).toBeLessThanOrEqual(3298);
    } finally { restore.reverse().forEach(fn => fn()); }
});

test('a successful cabbage pick reports progress to the quest watchdog', async () => {
    let picked = false;
    const query = Locs.query();
    const plant = new Loc({ typecode: 0, id: 1161, name: 'Cabbage', tile: new Tile(3053, 3295, 0), ops: ['Pick'], distance: 1 });
    const item = new InvItem({ slot: 0, id: 1965, name: 'Cabbage', count: 1, ops: ['Eat'], comId: 3214 });
    const restore = [
        stubProps(Inventory, { items: () => picked ? [item] : [] }),
        stubProps(Locs, { query: () => query }),
        stubProps(query, { name: () => query, action: () => query, within: () => query, nearest: () => plant }),
        stubProps(plant, { interact: async () => { picked = true; return true; } }),
        stubProps(Traversal, { walkResilient: async () => true }),
        stubProps(Execution, { delayUntil: async check => check() })
    ];
    try {
        const step = blackknight.gather!.cabbage(snapshot(), 1);
        if (step.kind !== 'custom') throw new Error('expected cabbage pickup');
        expect(await step.run(() => {})).toBe(true);
    } finally { restore.reverse().forEach(fn => fn()); }
});
