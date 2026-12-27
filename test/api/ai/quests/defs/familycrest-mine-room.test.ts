import { afterEach, describe, expect, test } from 'bun:test';

import { customName } from '../../../../lib/questSteps.js';
import { FC_ID, FC_STAGE, decide } from '#/bot/api/ai/quests/defs/familycrest/index.js';
import { minePerfectGold } from '#/bot/api/ai/quests/defs/familycrest/mine.js';
import { LEG_BANK } from '#/bot/api/ai/quests/defs/familycrest/supplies.js';
import { bestEscapeJewellery } from '#/bot/api/ai/quests/fight/escape.js';
import { packHoldings, planRoomTrims } from '#/bot/api/ai/quests/engine/room.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { ITEMS_BY_ID } from '#/bot/data/itemIndex.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const restores: (() => void)[] = [];
afterEach(() => {
    while (restores.length > 0) {
        restores.pop()?.();
    }
});

const SHARK = 385;
const STEEL_PICK = 1269;
const RUNE_SCIMITAR = 1333;
const DUEL_RING = 2552;
const COAL = 453;
const GOLD_ROOM = { x: 2737, z: 9689, level: 0 };
const ARDOUGNE = { x: 2655, z: 3283, level: 0 };
const TELEPORT = [FC_ID.LAW_RUNE, FC_ID.AIR_RUNE, FC_ID.FIRE_RUNE, FC_ID.WATER_RUNE];
const STACKED = new Set<number>([...TELEPORT, FC_ID.COINS]);

type Pack = Map<number, number>;

function slots(pack: Pack): number {
    return [...pack].reduce((sum, [id, count]) => sum + (STACKED.has(id) ? 1 : count), 0);
}

function atTheMine(pack: Pack, tile = ARDOUGNE): QuestSnapshot {
    return {
        journal: 'inProgress',
        inv: new Map([...pack].map(([id, count]) => [ITEMS_BY_ID.get(id)?.name.toLowerCase() ?? `obj ${id}`, count])),
        invIds: new Map([[FC_ID.CREST_FROM_CALEB, 1], ...pack]),
        worn: new Set(['rune scimitar']), wornIds: new Set([RUNE_SCIMITAR]),
        noProgress: 0, bankCoins: 0, attack: 60, mining: 40,
        stage: FC_STAGE.SPOKEN_BOOT, progress: { stage: FC_STAGE.SPOKEN_BOOT, flags: new Set() },
        bank: new Map([['shark', 40]]), bankIds: new Map([[SHARK, 40]]), bankKnown: true,
        tile, freeSlots: 27 - slots(pack)
    };
}

/** What the pack holds after the deposit, by the engine's own rules. */
function afterDeposit(pack: Pack, step: Extract<QuestStep, { kind: 'deposit' }>): Pack {
    const kept = new Map([...pack].filter(([id]) => step.keepIds?.includes(id)));
    const items = [...kept].flatMap(([id, count]) => STACKED.has(id) ? [{ id, count }] : Array.from({ length: count }, () => ({ id, count: 1 })));
    for (const trim of planRoomTrims(packHoldings(items), (step.room ?? 0) - (27 - slots(kept)), step.roomKeep ?? {})) {
        kept.set(trim.id, trim.keep);
    }
    return kept;
}

const wayOut = (): Pack => new Map([...TELEPORT.map(id => [id, 30] as const), [DUEL_RING, 1], [FC_ID.COINS, 5000]]);

describe('room for the perfect gold ore', () => {
    test('a full pack goes by the bank before the mine and keeps its way out', () => {
        const pack = new Map([...wayOut(), [STEEL_PICK, 1], [SHARK, 10], [COAL, 10]]);
        const step = decide(atTheMine(pack));
        expect(step).toMatchObject({ kind: 'deposit', bank: LEG_BANK.mine, room: 2 });
        if (step.kind !== 'deposit') return;
        const left = afterDeposit(pack, step);
        expect(left.has(COAL)).toBe(false);
        for (const id of [...TELEPORT, STEEL_PICK, FC_ID.COINS]) expect(left.get(id)).toBe(pack.get(id)!);
        expect(bestEscapeJewellery(left)?.id).toBe(DUEL_RING);
        expect(left.get(SHARK)).toBe(10);
        expect(customName(decide(atTheMine(left)))).toContain('climb down');
    });

    test('spare food is what goes when the pack holds nothing else to spare', () => {
        const pack = new Map([...wayOut(), [STEEL_PICK, 1], [SHARK, 20]]);
        const step = decide(atTheMine(pack));
        expect(step.kind).toBe('deposit');
        if (step.kind !== 'deposit') return;
        const left = afterDeposit(pack, step);
        expect(left.get(SHARK)).toBe(18);
        expect(TELEPORT.every(id => left.get(id) === 30)).toBe(true);
        expect(customName(decide(atTheMine(left)))).toContain('climb down');
    });

    test('the food still to be drawn is counted, so the draw does not fill the pack again', () => {
        const pack = new Map([...wayOut(), [STEEL_PICK, 1], [COAL, 12]]);
        const step = decide(atTheMine(pack));
        expect(step).toMatchObject({ kind: 'deposit', room: 12 });
        if (step.kind !== 'deposit') return;
        expect(decide(atTheMine(afterDeposit(pack, step)))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Shark', qty: 10 }] });
    });

    test('two free slots need no bank', () => {
        expect(customName(decide(atTheMine(new Map([...wayOut(), [STEEL_PICK, 1], [SHARK, 10], [COAL, 8]]))))).toContain('climb down');
    });

    test('in the mine a full pack with nothing to eat climbs out, and one with food stays', () => {
        const full = (food: number) => atTheMine(new Map([...wayOut(), [STEEL_PICK, 1], [SHARK, food], [COAL, 20 - food]]), GOLD_ROOM);
        expect(customName(decide(full(0)))).toContain('climb out');
        expect(customName(decide(full(1)))).toContain('mine perfect gold');
    });
});

const PIE_DISH = 2313;
const BOWL = 1923;
const MEAT_PIE = 2327;
const HALF_PIE = 2331;
const STEW = 2003;
const CAKE = 1891;
const PART_CAKE = 1893;
const CAKE_SLICE = 1895;
/** What one bite puts in the food's slot, as `next_obj_stage` has it. */
const LEAVES = new Map([[MEAT_PIE, HALF_PIE], [HALF_PIE, PIE_DISH], [STEW, BOWL], [CAKE, PART_CAKE], [PART_CAKE, CAKE_SLICE]]);

/** The rock as `mining.rs2` works it: a full pack is answered with a box and no ore. */
function goldRock(food: number, count: number) {
    const w = { pack: [...Array.from({ length: count }, () => food), ...Array.from({ length: 28 - count }, () => COAL)], swings: 0, dropped: [] as number[] };
    const item = (id: number) => ({
        id, name: ITEMS_BY_ID.get(id)?.name ?? '', count: 1,
        interact: (op: string) => {
            const left = op === 'Eat' ? LEAVES.get(id) : undefined;
            w.pack.splice(w.pack.indexOf(id), 1, ...(left === undefined ? [] : [left]));
            if (op === 'Drop') w.dropped.push(id);
            return true;
        }
    });
    const rock = { interact: () => { w.swings++; if (w.pack.length < 28) w.pack.push(FC_ID.PERFECT_GOLD_ORE); return true; } };
    const query = { where: () => query, action: () => query, within: () => query, nearest: () => rock };
    restores.push(
        stubProps(Game, { tile: () => GOLD_ROOM as never }),
        stubProps(Locs, { query: () => query as never }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntil: async check => check() }),
        stubProps(Inventory, {
            isFull: () => w.pack.length >= 28,
            items: () => w.pack.map(item) as never,
            contains: name => w.pack.some(id => item(id).name === name),
            first: name => w.pack.map(item).find(held => held.name === name) as never,
            countById: id => w.pack.filter(held => held === id).length
        })
    );
    return w;
}

describe('a full pack at the perfect gold rock', () => {
    test('eats one food for each ore and swings twice', async () => {
        const w = goldRock(SHARK, 5);
        expect(await minePerfectGold(() => {})).toBe(true);
        expect(w.swings).toBe(2);
        expect(w.pack.filter(id => id === SHARK)).toHaveLength(3);
    });

    const slow: [string, number, number[]][] = [
        ['a pie is finished before the next one and its dish dropped', MEAT_PIE, [PIE_DISH, PIE_DISH]],
        ['the bowl of a stew is dropped', STEW, [BOWL, BOWL]],
        ['a cake is finished before the next one', CAKE, []]
    ];
    for (const [what, food, dropped] of slow) {
        test(`${what}, so each ore costs one of five`, async () => {
            const w = goldRock(food, 5);
            expect(await minePerfectGold(() => {})).toBe(true);
            expect(w.pack.filter(id => id === food)).toHaveLength(3);
            expect(w.pack).toHaveLength(28);
            expect(w.dropped).toEqual(dropped);
        });
    }

    test('stops at once with the reason when there is nothing to eat', async () => {
        const w = goldRock(SHARK, 0);
        const said: string[] = [];
        expect(await minePerfectGold(m => said.push(m))).toBe(false);
        expect(w.swings).toBe(0);
        expect(said.at(-1)).toContain('no food left to eat');
    });
});
