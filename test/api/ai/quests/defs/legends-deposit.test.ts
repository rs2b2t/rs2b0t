import { describe, expect, test } from 'bun:test';
import { LQ_ID, LQ_ITEM, LQ_STAGE } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/legends/index.js';
import { deposit, junkIds, provision } from '#/bot/api/ai/quests/defs/legends/supplies.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { QUEST_FOOD_ITEMS } from '#/bot/api/ai/quests/food.js';
import { packFields, runDeposit, slots, type PackSlot } from '../deposit-step.fixture.js';

const COINS: PackSlot = { id: LQ_ID.COINS, name: LQ_ITEM.COINS, count: 20_000 };
const FOOD = slots(LQ_ID.LOBSTER, 'Lobster', 4);
// Why: all but the logs share part of their name with a food the quest keeps.
const JUNK: PackSlot[] = [
    { id: 377, name: 'Raw lobster' }, { id: 381, name: 'Burnt lobster' }, { id: 3107, name: 'Spiked boots' },
    { id: 380, name: 'Lobster', count: 40 }, { id: 1511, name: 'Logs' }
];

function snap(pack: readonly PackSlot[], over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', worn: new Set(), wornIds: new Set([LQ_ID.RUNE_SCIMITAR, 1113, 1079, 1163, 1201, 1704]), noProgress: 0, bankCoins: 0,
        mining: 52, bankKnown: true, bank: new Map(), bankIds: new Map(), tile: { x: 2850, z: 2960, level: 0 }, ...packFields(pack), ...over
    };
}

describe('Legends banks what it calls junk', () => {
    test('every junk id leaves with the deposit, and the kit and the food stay', async () => {
        const kept = [COINS, { id: LQ_ID.RUNE_AXE, name: LQ_ITEM.RUNE_AXE }, { id: LQ_ID.MACHETE, name: LQ_ITEM.MACHETE }, ...FOOD];
        const pack = [...kept, ...JUNK];
        expect(junkIds(snap(pack))).toEqual(JUNK.map(item => item.id));
        const after = await runDeposit(deposit(), pack);

        expect(after.ok).toBe(true);
        expect(after.held).toEqual(packFields(kept).invIds);
    });

    test('no food the quest eats is junk to the deposit', async () => {
        for (let i = 0; i < QUEST_FOOD_ITEMS.length; i += 28) {
            const pack = QUEST_FOOD_ITEMS.slice(i, i + 28);
            expect((await runDeposit(deposit(), pack)).pack).toHaveLength(pack.length);
        }
    });

    test('a pack at its reserve on raw lobsters alone is emptied of them, then draws', async () => {
        const pack = [{ id: LQ_ID.RUNE_AXE, name: LQ_ITEM.RUNE_AXE }, { id: LQ_ID.MACHETE, name: LQ_ITEM.MACHETE },
            { id: LQ_ID.YOMMI_SEEDS_GERM, name: LQ_ITEM.YOMMI_SEEDS_GERM }, ...slots(LQ_ID.LOBSTER, 'Lobster', 14), ...slots(377, 'Raw lobster', 7)];
        const banked = { stage: LQ_STAGE.SACRED_WATER, bankIds: new Map([[LQ_ID.LOCKPICK, 1], [LQ_ID.UNPOWERED_ORB, 1]]), bank: new Map([['coins', 1]]) };
        const after = await runDeposit(decide(snap(pack, banked)), pack);

        expect(after.free).toBe(11);
        expect(decide(snap(after.pack, banked)).kind).toBe('withdraw');
    });

    test('the stocking-up deposit leaves only the coins and the food', async () => {
        const runes = [
            { id: LQ_ID.SOUL_RUNE, name: LQ_ITEM.SOUL_RUNE }, { id: LQ_ID.MIND_RUNE, name: LQ_ITEM.MIND_RUNE }, { id: LQ_ID.EARTH_RUNE, name: LQ_ITEM.EARTH_RUNE },
            { id: LQ_ID.LAW_RUNE, name: LQ_ITEM.LAW_RUNE, count: 2 }, { id: LQ_ID.WATER_RUNE, name: LQ_ITEM.WATER_RUNE, count: 30 }
        ];
        const pack = [COINS, ...FOOD, ...runes, ...JUNK];
        const step = provision(snap(pack));
        if (!step) throw new Error('expected a deposit at the counter');
        const after = await runDeposit(step, pack);

        expect(after.ok).toBe(true);
        expect(after.held).toEqual(packFields([COINS, ...FOOD]).invIds);
    });
});
