import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { ITEM_DB } from '#/bot/data/itemdb.js';
import { WT_ITEM as I } from '#/bot/api/ai/quests/defs/watchtower/areas.js';
import { decide, watchtower } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import { visitFood } from '#/bot/api/ai/quests/defs/watchtower/visit.js';
import { resumePreparation } from '#/bot/api/ai/quests/engine/resumePreparation.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';

const SHARK = 385;
const LOBSTER = 379;
const STAFF_OF_AIR = 1381;
const AIR_RUNE = 556;
const DRAGONFIRE_SHIELD = 1540;
const STACKS = new Set<number>([I.COINS.id, AIR_RUNE, I.DEATH_RUNE.id]);

const previousFood = QuestFood.name;
beforeEach(() => { QuestFood.name = 'Lobster'; });
afterEach(() => { QuestFood.name = previousFood; });

const nameOf = (id: number): string => Object.values(I).find(item => item.id === id)?.name ?? ITEM_DB.find(item => item.id === id)?.name ?? `item ${id}`;
const byName = (ids: ReadonlyMap<number, number>): Map<string, number> => {
    const names = new Map<string, number>();
    for (const [id, count] of ids) names.set(nameOf(id).toLowerCase(), (names.get(nameOf(id).toLowerCase()) ?? 0) + count);
    return names;
};

type Counts = [number, number][];
function snapshot(flags: string[], pack: Counts, bank: Counts = [], over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    const invIds = new Map(pack.filter(([, count]) => count > 0));
    const bankIds = new Map(bank.filter(([, count]) => count > 0));
    const slots = [...invIds].reduce((n, [id, count]) => n + (STACKS.has(id) ? 1 : count), 0);
    return {
        stage: 10, progress: { stage: 10, flags: new Set(flags) }, journal: 'inProgress',
        inv: byName(invIds), invIds, bank: byName(bankIds), bankIds, bankKnown: true, bankCoins: 0,
        worn: new Set(), wornIds: new Set([DRAGONFIRE_SHIELD]), noProgress: 0,
        freeSlots: 28 - slots, tile: { x: 2612, z: 3092, level: 0 }, defence: 1, hitpoints: 45, magic: 55, ...over
    };
}

/** The snapshot after a bank step, as the bank would leave it. */
function banked(snap: QuestSnapshot, step: QuestStep): QuestSnapshot {
    const pack = new Map(snap.invIds);
    const bank = new Map(snap.bankIds);
    const move = (id: number, count: number): void => {
        pack.set(id, (pack.get(id) ?? 0) + count);
        bank.set(id, (bank.get(id) ?? 0) - count);
    };
    if (step.kind === 'deposit') {
        for (const [id, count] of snap.invIds ?? []) {
            const kept = step.keepIds?.includes(id) ? step.caps?.find(cap => cap.id === id)?.qty ?? count : 0;
            move(id, kept - count);
        }
    }
    if (step.kind === 'withdraw') {
        for (const item of step.items) {
            const id = item.id ?? [...bank.keys()].find(key => nameOf(key) === item.name)!;
            expect(bank.get(id) ?? 0).toBeGreaterThanOrEqual(item.qty);
            move(id, item.qty);
        }
    }
    return snapshot([...snap.progress?.flags ?? []], [...pack], [...bank], { defence: snap.defence, wornIds: snap.wornIds });
}

/** Follows the bank steps to the first one that leaves the bank. */
function provision(snap: QuestSnapshot): { snap: QuestSnapshot; trips: QuestStep[]; step: QuestStep } {
    const trips: QuestStep[] = [];
    for (;;) {
        const step = decide(snap);
        if (step.kind !== 'deposit' && step.kind !== 'withdraw') return { snap, trips, step };
        trips.push(step);
        expect(trips.length).toBeLessThan(6);
        snap = banked(snap, step);
        expect(snap.freeSlots).toBeGreaterThanOrEqual(0);
    }
}
const named = (step: QuestStep): string => step.kind === 'custom' ? step.name : step.kind;

const KIT: Counts = [[I.MAGIC_OGRE_POTION.id, 1], [I.NIGHTSHADE.id, 1], [I.PICKAXE.id, 1], [I.COINS.id, 1500]];
const SPENT: Counts = [
    [I.CRYSTAL1.id, 1], [I.CRYSTAL2.id, 1], [I.RELIC_PART1.id, 1], [I.TOBAN_KEY.id, 1], [I.GOLD_BAR.id, 1], [I.PESTLE.id, 1],
    [I.SKAVID_MAP.id, 1], [I.LIT_CANDLE.id, 1], [I.ROPE.id, 1], [I.DEATH_RUNE.id, 3], [STAFF_OF_AIR, 1], [AIR_RUNE, 200]
];

describe('the enclave pack of a low-Defence account', () => {
    test('what the quest is done with and the combat kit are banked, and their slots filled with food', () => {
        const start = snapshot(['shamans-left:6'], [...KIT, ...SPENT, [LOBSTER, 8]], [[LOBSTER, 200]]);
        const { snap, trips, step } = provision(start);
        expect(named(step)).toBe('dissolve the ogre shamans');
        expect(trips.map(trip => trip.kind)).toEqual(['deposit', 'withdraw']);
        for (const [id] of SPENT) expect(snap.invIds?.get(id) ?? 0).toBe(0);
        for (const [id, count] of KIT) expect(snap.invIds?.get(id)).toBe(count);
        expect(snap.freeSlots).toBe(3);
        expect(snap.invIds?.get(LOBSTER)).toBe(21);
    });

    test('food that pays for the whole visit is not topped up to the last slot', () => {
        const { snap } = provision(snapshot(['shamans-left:6'], [...KIT, [SHARK, 8]], [[SHARK, 200]]));
        expect(snap.invIds?.get(SHARK)).toBeGreaterThanOrEqual(17);
        expect(snap.freeSlots).toBeGreaterThan(3);
    });

    test('the best food goes first, and the next one fills what it leaves', () => {
        const { snap } = provision(snapshot(['shamans-left:6'], [...KIT, [LOBSTER, 8]], [[SHARK, 5], [LOBSTER, 200]]));
        expect(snap.invIds?.get(SHARK)).toBe(5);
        expect(snap.freeSlots).toBe(3);
    });

    test('a few bites on the way do not send it back to the bank, a spent pack does', () => {
        const after = (food: number) => decide(snapshot(['shamans-left:6'], [...KIT, [LOBSTER, food]], [[LOBSTER, 200]], { tile: { x: 2507, z: 3037, level: 0 } }));
        expect(named(after(18))).toBe('dissolve the ogre shamans');
        expect(after(10).kind).toBe('withdraw');
    });

    test('a full pack is not sent to read the bank first', () => {
        const snap = snapshot(['shamans-left:6'], [...KIT, [LOBSTER, 21]], [], { bankKnown: false });
        expect(named(decide(snap))).toBe('dissolve the ogre shamans');
    });

    test('a bank without food does not stop an account that holds the usual ration', () => {
        expect(named(decide(snapshot(['shamans-left:6'], [...KIT, [LOBSTER, 8]])))).toBe('dissolve the ogre shamans');
        expect(decide(snapshot(['shamans-left:6'], [...KIT, [LOBSTER, 7]])).kind).toBe('wait');
    });

    test('the Nightshade is fetched before the pack is filled', () => {
        const pack: Counts = [[I.MAGIC_OGRE_POTION.id, 1], [I.PICKAXE.id, 1], [I.SKAVID_MAP.id, 1], [I.LIT_CANDLE.id, 1], [I.CRYSTAL1.id, 1], [LOBSTER, 8]];
        expect(named(decide(snapshot(['shamans-left:6'], pack, [[LOBSTER, 200]])))).toBe('take Nightshade for the enclave');
    });

    test('nothing sends it out of the enclave while the visit goes on', () => {
        const snap = snapshot(['shamans-left:3'], [...KIT.filter(([id]) => id !== I.NIGHTSHADE.id), [LOBSTER, 21]], [[LOBSTER, 200]], { tile: { x: 2588, z: 9410, level: 0 } });
        expect(named(decide(snap))).toBe('dissolve the ogre shamans');
    });

    test('the first two crystals come back out of the bank before the walk to the wizard', () => {
        const start = snapshot(['shamans-left:0'], [[I.CRYSTAL3.id, 1], [I.CRYSTAL4.id, 1], [I.PICKAXE.id, 1], [LOBSTER, 12]], [[I.CRYSTAL1.id, 1], [I.CRYSTAL2.id, 1]]);
        const { snap, step } = provision(start);
        expect(named(step)).toBe('take all four crystals to the wizard');
        for (const crystal of [I.CRYSTAL1, I.CRYSTAL2, I.CRYSTAL3, I.CRYSTAL4]) expect(snap.invIds?.get(crystal.id)).toBe(1);
        expect(named(decide({ ...start, bankKnown: false, bank: new Map(), bankIds: new Map() }))).toBe('scanBank');
    });

    test('the crystals won in the enclave stay in the pack while the other one is fetched', () => {
        const start = snapshot(['shamans-left:0'], [...KIT.slice(1), [I.CRYSTAL2.id, 1], [I.CRYSTAL3.id, 1], [STAFF_OF_AIR, 1], [LOBSTER, 8]], [[LOBSTER, 200], [I.CRYSTAL1.id, 1]]);
        const { snap, step } = provision(start);
        expect(named(step)).toBe('mine the Rock of Dalgroth');
        expect(snap.invIds?.get(I.CRYSTAL3.id)).toBe(1);
        expect(snap.bankIds?.get(I.CRYSTAL2.id)).toBe(1);
    });

    test('food left over from the visit is not banked on the way to the wizard', () => {
        const pack: Counts = [[I.CRYSTAL1.id, 1], [I.CRYSTAL2.id, 1], [I.CRYSTAL3.id, 1], [I.CRYSTAL4.id, 1], [LOBSTER, 12]];
        expect(named(decide(snapshot(['shamans-left:0'], pack)))).toBe('take all four crystals to the wizard');
        expect(named(decide(snapshot([], pack, [], { stage: 11, progress: { stage: 11, flags: new Set() } })))).toBe('pull the lever to activate the shield');
    });

    test('a resumed pack keeps the visit\'s food and banks the crystals', () => {
        const pack: Counts = [...KIT, [I.CRYSTAL1.id, 1], [LOBSTER, 20]];
        const plan = resumePreparation(watchtower, snapshot(['shamans-left:6'], pack), pack.map(([id, count]) => ({ id, count, name: nameOf(id) })), 'Lobster');
        expect(plan?.keepIds).toEqual([...KIT.map(([id]) => id), LOBSTER]);
        expect(plan?.caps).toEqual([]);
    });
});

describe('the usual enclave pack', () => {
    for (const defence of [40, 70, undefined]) test(`Defence ${defence} takes the ration and its crystals`, () => {
        const pack: Counts = [...KIT, [I.CRYSTAL1.id, 1], [I.CRYSTAL2.id, 1], [STAFF_OF_AIR, 1], [LOBSTER, 8]];
        expect(named(decide(snapshot(['shamans-left:6'], pack, [[LOBSTER, 200]], { defence })))).toBe('dissolve the ogre shamans');
        const over = decide(snapshot(['shamans-left:6'], [...pack, [SHARK, 2]], [], { defence }));
        expect(over.kind === 'deposit' && over.keepIds).toContain(I.CRYSTAL1.id);
    });
});

describe('what a visit costs', () => {
    const food = (flags: string[], over: Partial<QuestSnapshot> = {}): number => visitFood(snapshot(flags, KIT, [], over));

    test('one attacker at a time: six shamans, the rock and the way out at Defence 1', () => {
        // 253 ticks under the worst of the hunters, two hard hits to spare, less the account's own 45 hitpoints.
        expect(Math.round(food(['shamans-left:6']))).toBeGreaterThan(300);
        expect(Math.round(food(['shamans-left:6']))).toBeLessThan(400);
    });

    test('the kills already made and the crystals already won cost nothing more', () => {
        expect(food(['shamans-left:2'])).toBeLessThan(food(['shamans-left:6']));
        const rock = food(['shamans-left:0']);
        expect(rock).toBeLessThan(food(['shamans-left:2']));
        expect(visitFood(snapshot(['shamans-left:0'], [...KIT, [I.CRYSTAL4.id, 1]]))).toBeLessThan(rock);
        expect(visitFood(snapshot(['shamans-left:0'], [...KIT, [I.CRYSTAL3.id, 1], [I.CRYSTAL4.id, 1]]))).toBe(0);
    });

    test('dragonfire without the shield is dearer, and Defence cheaper', () => {
        expect(food(['shamans-left:6'], { wornIds: new Set() })).toBeGreaterThan(1.5 * food(['shamans-left:6']));
        expect(food(['shamans-left:6'], { defence: 39 })).toBeLessThan(food(['shamans-left:6']));
        expect(food(['shamans-left:6'], { defence: 40 })).toBe(0);
        expect(food(['shamans-left:6'], { defence: undefined })).toBe(0);
    });
});
