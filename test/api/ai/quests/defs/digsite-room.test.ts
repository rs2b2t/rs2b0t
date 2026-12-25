import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { DIG_ID, DIG_SOIL_IDS, DIG_TILE, DIG_ZONE } from '#/bot/api/ai/quests/defs/digsite/areas.js';
import { tabletLeg, westShaftLeg } from '#/bot/api/ai/quests/defs/digsite/caves.js';
import { decide } from '#/bot/api/ai/quests/defs/digsite/index.js';
import { DIG_STAGE } from '#/bot/api/ai/quests/defs/digsite/journal.js';
import { digUntil } from '#/bot/api/ai/quests/defs/digsite/supplies.js';
import { packHoldings, planRoomTrims } from '#/bot/api/ai/quests/engine/room.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItems } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { ITEMS_BY_ID } from '#/bot/data/itemIndex.js';
import { customName, itemCounts } from '../../../../lib/questSteps.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const TROUT = 333;
const COAL = 453;
const MEAT_PIE = 2327;
const HALF_PIE = 2331;
const PIE_DISH = 2313;
const STEW = 2003;
const BOWL = 1923;
const PIZZA = 2301;
const HALF_PIZZA = 2303;
/** What one bite puts in the food's slot, as `next_obj_stage` has it. */
const LEAVES = new Map([[MEAT_PIE, HALF_PIE], [HALF_PIE, PIE_DISH], [STEW, BOWL], [PIZZA, HALF_PIZZA]]);
const FULL = 28;
const WEST_SHAFT = { x: 3353, z: 9818, level: 0 };
const ALTAR_CAVE = { x: 3368, z: 9767, level: 0 };
const SITE = { x: 3358, z: 3410, level: 0 };

const EXAMS_LEFT = [DIG_ID.CERT_1, DIG_ID.CERT_2, DIG_ID.CERT_3, DIG_ID.TRAY_EMPTY, DIG_ID.OPAL, DIG_ID.CHISEL];
const TOOLS = [DIG_ID.COINS, DIG_ID.TROWEL, DIG_ID.SPECIMEN_JAR, DIG_ID.SPECIMEN_BRUSH, DIG_ID.ROPE, DIG_ID.ROPE];
/** Kept by every rule the quest has: nothing here is spoil or a leftover of the exams. */
const NEEDED = [...TOOLS, DIG_ID.TINDERBOX, DIG_ID.PESTLE, DIG_ID.VIAL];

const of = (id: number, n: number): number[] => Array.from({ length: n }, () => id);

const restores: (() => void)[] = [];
let food: string | null;
beforeEach(() => {
    food = QuestFood.name;
    QuestFood.name = 'Trout';
});
afterEach(() => {
    QuestFood.name = food;
    for (const restore of restores.splice(0).reverse()) restore();
});

const nameOf = (id: number): string => ITEMS_BY_ID.get(id)?.name.toLowerCase() ?? `obj ${id}`;

function snap(stage: number, ids: number[], tile = SITE): QuestSnapshot {
    const invIds = itemCounts(ids);
    return {
        journal: 'inProgress',
        inv: new Map([...invIds].map(([id, n]) => [nameOf(id), n])),
        invIds, worn: new Set(), wornIds: new Set(), noProgress: 0, bankCoins: 0,
        stage, progress: { stage, flags: new Set() },
        bank: new Map(), bankIds: new Map(), bankKnown: true,
        tile: tile as QuestSnapshot['tile'], freeSlots: FULL - ids.length
    };
}

type Deposit = Extract<QuestStep, { kind: 'deposit' }>;

/** The pack after a deposit for room, by the engine's own rules. */
function afterDeposit(pack: number[], step: QuestStep): number[] {
    if (step.kind !== 'deposit') throw new Error(`${step.kind} instead of a deposit`);
    let left = pack.filter(id => step.keepIds?.includes(id));
    const short = (step.room ?? 0) - (FULL - left.length);
    for (const trim of planRoomTrims(packHoldings(left.map(id => ({ id, count: 1 }))), short, step.roomKeep ?? {})) {
        left = [...left.filter(id => id !== trim.id), ...of(trim.id, trim.keep)];
    }
    return left;
}

describe('room for the finds, made on the surface', () => {
    const cases: [string, number, number, number[]][] = [
        ['the talisman dig', DIG_STAGE.IMPRESS_EXPERT, 1, TOOLS],
        ['the west shaft', DIG_STAGE.MINESHAFT_PERMIT, 2, TOOLS],
        ['the stone tablet', DIG_STAGE.REMOVED_BLOCKAGE, 1, TOOLS]
    ];
    for (const [what, stage, room, tools] of cases) {
        test(`${what}: what the exams left goes to the bank, the tools stay`, () => {
            const pack = [...tools, ...EXAMS_LEFT, ...of(TROUT, FULL - tools.length - EXAMS_LEFT.length)];
            const step = decide(snap(stage, pack)) as Deposit;
            expect(step).toMatchObject({ kind: 'deposit', room, bank: DIG_TILE.VARROCK_BANK });
            for (const id of EXAMS_LEFT) expect(step.keepIds).not.toContain(id);
            for (const id of [...tools, TROUT]) expect(step.keepIds).toContain(id);
        });
    }

    test('with nothing left of the exams the spare food makes the room, down to a floor', () => {
        const step = decide(snap(DIG_STAGE.MINESHAFT_PERMIT, [...NEEDED, ...of(TROUT, FULL - NEEDED.length)])) as Deposit;
        expect(step.kind).toBe('deposit');
        expect(step.roomKeep?.foods).toEqual([TROUT]);
    });

    test('enough free slots need no bank', () => {
        const step = decide(snap(DIG_STAGE.MINESHAFT_PERMIT, [...TOOLS, ...EXAMS_LEFT, ...of(TROUT, 5)]));
        expect(step.kind).toBe('custom');
    });

    test('surplus copies from the pockets go to the bank, one brush and two ropes stay', () => {
        const pack = [DIG_ID.COINS, DIG_ID.TROWEL, DIG_ID.SPECIMEN_JAR, ...of(DIG_ID.SPECIMEN_BRUSH, 13), ...of(DIG_ID.ROPE, 12)];
        const left = afterDeposit(pack, decide(snap(DIG_STAGE.IMPRESS_EXPERT, pack)));
        expect(left.sort()).toEqual([DIG_ID.COINS, DIG_ID.TROWEL, DIG_ID.SPECIMEN_JAR, DIG_ID.SPECIMEN_BRUSH, DIG_ID.ROPE, DIG_ID.ROPE].sort());
        expect(customName(decide(snap(DIG_STAGE.IMPRESS_EXPERT, left)))).toContain('dig the level 3 site');
    });

    test('a pack of nothing but what the quest still needs says why it cannot go on', () => {
        const step = decide(snap(DIG_STAGE.REMOVED_BLOCKAGE, [...NEEDED, ...of(DIG_ID.CHARCOAL, FULL - NEEDED.length)]));
        expect(step.kind === 'wait' && step.reason).toContain('no slot for the stone tablet');
    });
});

describe('a bank draw into a full pack', () => {
    const banked = (stage: number, ids: number[], id: number, count: number): QuestSnapshot => ({
        ...snap(stage, ids), bank: new Map([[nameOf(id), count]]), bankIds: new Map([[id, count]])
    });

    test('with two food left the exam papers go first, then the food comes, then the dig', () => {
        const pack = [...TOOLS, ...EXAMS_LEFT, ...of(COAL, 14), TROUT, TROUT];
        const step = decide(banked(DIG_STAGE.IMPRESS_EXPERT, pack, TROUT, 200));
        expect(step).toMatchObject({ kind: 'deposit', room: 6 });
        const left = afterDeposit(pack, step);
        expect(decide(banked(DIG_STAGE.IMPRESS_EXPERT, left, TROUT, 200))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Trout', qty: 6 }] });
        expect(customName(decide(banked(DIG_STAGE.IMPRESS_EXPERT, [...left, ...of(TROUT, 6)], TROUT, 194)))).toContain('dig the level 3 site');
    });

    test('before the last exam its opal, tray and certificates stay', () => {
        const pack = [...TOOLS, ...EXAMS_LEFT, ...of(COAL, 15), TROUT];
        const left = afterDeposit(pack, decide(banked(DIG_STAGE.THIRD_EXAM, pack, TROUT, 200)));
        expect(left).not.toContain(COAL);
        for (const id of [...TOOLS, ...EXAMS_LEFT, TROUT]) expect(left).toContain(id);
    });

    test('with nothing to bank the quest goes on with the food it has', () => {
        const pack = [...NEEDED, ...of(DIG_ID.CHARCOAL, FULL - NEEDED.length - 2), TROUT, TROUT];
        expect(customName(decide(banked(DIG_STAGE.REMOVED_BLOCKAGE, pack, TROUT, 200)))).toContain('stone tablet');
    });

    test('banked ropes wait for their two slots too', () => {
        const pack = [...NEEDED.filter(id => id !== DIG_ID.ROPE), ...EXAMS_LEFT, ...of(COAL, 10), ...of(TROUT, 5)];
        expect(decide(banked(DIG_STAGE.MINESHAFT_PERMIT, pack, DIG_ID.ROPE, 4))).toMatchObject({ kind: 'deposit', room: 2 });
    });
});

/** The pack and the shaft around it; a find is lifted only when a slot is free, as on the server. */
function shaft(ids: number[], at: { x: number; z: number; level: number }) {
    const w = { pack: [...ids], tile: at, takes: 0, digs: 0, dropped: [] as number[], said: [] as string[] };
    const item = (id: number) => ({
        id, name: ITEMS_BY_ID.get(id)?.name ?? '', count: 1,
        interact: (op: string) => {
            const left = op === 'Eat' ? LEAVES.get(id) : undefined;
            w.pack.splice(w.pack.indexOf(id), 1, ...(left === undefined ? [] : [left]));
            if (op === 'Drop') w.dropped.push(id);
            return true;
        },
        useOn: () => { w.digs++; return true; }
    });
    const lying = (id: number) => ({
        id, distance: () => 0, tile: () => w.tile,
        interact: () => { w.takes++; if (w.pack.length < FULL) w.pack.push(id); return true; }
    });
    const query = (hits: { id: number }[]) => {
        const q = {
            where: (pick: (x: never) => boolean) => query(hits.filter(hit => pick(hit as never))),
            within: () => q, action: () => q, name: () => q, nearest: () => hits[0] ?? null
        };
        return q;
    };
    const rope = { id: 1, distance: () => 0, tile: () => w.tile, interact: () => { w.tile = SITE; return true; } };
    const soil = { id: DIG_SOIL_IDS[0], distance: () => 0, tile: () => w.tile };
    restores.push(
        stubProps(Game, { tile: () => w.tile as never }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntil: async check => check(), delayUntilTicks: async check => check() }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false }),
        stubProps(Modals, { isOpen: () => false, closeIfOpen: async () => {} }),
        stubProps(GroundItems, { query: () => query([lying(DIG_ID.ARCENIA_ROOT), lying(DIG_ID.STONE_TABLET)]) as never }),
        stubProps(Locs, { query: () => query([rope, soil]) as never }),
        stubProps(Inventory, {
            free: () => FULL - w.pack.length,
            items: () => w.pack.map(item) as never,
            countById: id => w.pack.filter(held => held === id).length
        })
    );
    return w;
}

async function run(step: QuestStep, w: { said: string[] }): Promise<boolean> {
    if (step.kind !== 'custom') throw new Error('not a custom step');
    return step.run(m => w.said.push(m));
}

const ALTAR_AT_TABLET = { x: DIG_TILE.TABLET.x, z: DIG_TILE.TABLET.z, level: 0 };
const noFood = [...NEEDED, ...of(DIG_ID.ROCK_SAMPLE_GREEN, FULL - NEEDED.length)];
const oneFood = [...noFood.slice(1), TROUT];

describe('a full pack down the shaft', () => {
    test('one food is eaten for the stone tablet', async () => {
        const w = shaft(oneFood, ALTAR_AT_TABLET);
        expect(await run(tabletLeg(), w)).toBe(true);
        expect(w.pack).toContain(DIG_ID.STONE_TABLET);
        expect(w.pack).not.toContain(TROUT);
    });

    test('with nothing to eat it leaves the altar cave at once and says why', async () => {
        const w = shaft(noFood, ALTAR_AT_TABLET);
        expect(await run(tabletLeg(), w)).toBe(false);
        expect(w.takes).toBe(0);
        expect(w.tile).toEqual(SITE);
        expect(w.said.join('\n')).toContain('nothing in it to eat for the stone tablet');
    });

    test('nothing from other work is dropped down there: the food goes first, and without food the bank takes it', async () => {
        const fed = shaft([COAL, ...oneFood.slice(1)], ALTAR_AT_TABLET);
        expect(await run(tabletLeg(), fed)).toBe(true);
        expect(fed.pack).toContain(COAL);
        const hungry = shaft([COAL, ...noFood.slice(1)], ALTAR_AT_TABLET);
        expect(await run(tabletLeg(), hungry)).toBe(false);
        expect(hungry.tile).toEqual(SITE);
        expect([...fed.dropped, ...hungry.dropped]).toEqual([]);
    });

    const slow: [string, string, number, number[]][] = [
        ['a pie is finished and its dish dropped', 'Meat pie', MEAT_PIE, [PIE_DISH]],
        ['the bowl of a stew is dropped', 'Stew', STEW, [BOWL]],
        ['a pizza is finished', 'Pineapple pizza', PIZZA, []]
    ];
    for (const [what, name, id, dropped] of slow) {
        test(`${what}, so the slot costs one of three`, async () => {
            QuestFood.name = name;
            const w = shaft([...noFood.slice(3), ...of(id, 3)], ALTAR_AT_TABLET);
            expect(await run(tabletLeg(), w)).toBe(true);
            expect(w.pack.filter(held => held === id)).toHaveLength(2);
            expect(w.pack).toHaveLength(FULL);
            expect(w.dropped).toEqual(dropped);
        });
    }

    test('one food is eaten for the arcenia root', async () => {
        const w = shaft(oneFood, WEST_SHAFT);
        expect(await run(westShaftLeg(false, true), w)).toBe(true);
        expect(w.pack).toContain(DIG_ID.ARCENIA_ROOT);
    });

    test('with nothing to eat it leaves the west shaft without begging for a key it cannot hold', async () => {
        const w = shaft(noFood, WEST_SHAFT);
        expect(await run(westShaftLeg(true, true), w)).toBe(false);
        expect(w.takes).toBe(0);
        expect(w.tile).toEqual(SITE);
        expect(w.said.join('\n')).toContain("nothing in it to eat for the workman's key");
    });
});

test('the dig ends with the reason instead of being refused three times by the site', async () => {
    const stand = DIG_ZONE.LEVEL3.stand;
    const w = shaft(noFood, { x: stand.x, z: stand.z, level: stand.level });
    expect(await digUntil(DIG_ZONE.LEVEL3, () => false, m => w.said.push(m))).toBe(false);
    expect(w.digs).toBe(0);
    expect(w.said.at(-1)).toContain('nothing in it to eat for the next find');
});

test('in the altar cave the leg goes on, as the bank is out of reach there', () => {
    expect(decide(snap(DIG_STAGE.REMOVED_BLOCKAGE, oneFood, ALTAR_CAVE)).kind).toBe('custom');
});
