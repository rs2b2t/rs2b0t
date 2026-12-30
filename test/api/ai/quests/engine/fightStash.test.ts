import { describe, expect, test } from 'bun:test';
import { FIGHT_PURSE, STASH_KIT, fightAhead, fightStash, stashBack } from '#/bot/api/ai/quests/engine/fightStash.js';
import { COIN_FLOAT } from '#/bot/api/ai/quests/engine/provisioning.js';
import { blockedStep, fightStep } from '#/bot/api/ai/quests/engine/questSteps.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import Tile from '#/bot/geometry/Tile.js';
import { itemName } from '#/bot/data/itemName.js';

const COINS = 995;
const LOBSTER = 379;
const HAMMER = 2347;
const GHOSTSPEAK = 552;
const DRAMEN_STAFF = 772;

const fight = fightStep('kill the count', async () => true);
const walk: QuestStep = { kind: 'custom', name: 'walk to the manor', run: async () => true };

const quest = (decide: (snap: QuestSnapshot) => QuestStep = () => fight, toolIds: number[] = []): QuestModule => ({
    record: { id: 'count', name: 'Count', questPoints: 1, requirements: {}, items: [] }, toolIds, decide
});

const named = (items: Record<number, number>): Map<string, number> => new Map(Object.entries(items).map(([id, count]) => [itemName(Number(id)).toLowerCase(), count]));
const counted = (items: Record<number, number>): Map<number, number> => new Map(Object.entries(items).map(([id, count]) => [Number(id), count]));
const snap = (pack: Record<number, number>, bank: Record<number, number> = {}, over: Partial<QuestSnapshot> = {}): QuestSnapshot => ({
    journal: 'inProgress', inv: named(pack), invIds: counted(pack), worn: new Set(), wornIds: new Set(), noProgress: 0, freeSlots: 10,
    bankKnown: true, bankCoins: bank[COINS] ?? 0, bank: named(bank), bankIds: counted(bank), ...over
});
const stash = (module: QuestModule, state: QuestSnapshot) => fightStash(module, state, module.decide(state));

describe('fightStash', () => {
    test('banks a rich purse down to a fare, and one-of-a-kind items the fight goes on without', () => {
        const pack = snap({ [COINS]: 5000, [LOBSTER]: 8, [GHOSTSPEAK]: 1 });
        expect(stash(quest(), pack)).toEqual({
            keepIds: [LOBSTER], purse: FIGHT_PURSE,
            items: [{ name: 'Ghostspeak amulet', id: GHOSTSPEAK, qty: 1 }, { name: 'Coins', id: COINS, qty: 5000 - FIGHT_PURSE }]
        });
    });

    test('keeps what the fight names, and what the quest decides differently without', () => {
        const needs = quest(() => ({ ...fight, needIds: [GHOSTSPEAK] }));
        expect(stash(needs, snap({ [GHOSTSPEAK]: 1, [LOBSTER]: 8 }))).toBeNull();
        const staff = quest(state => state.invIds?.has(DRAMEN_STAFF) ? fight : walk);
        expect(stash(staff, snap({ [DRAMEN_STAFF]: 1, [GHOSTSPEAK]: 1 }))?.items.map(item => item.id)).toEqual([GHOSTSPEAK]);
    });

    test("the quest's own ordinary tools go too, a stranger's do not", () => {
        expect(stash(quest(undefined, [HAMMER]), snap({ [HAMMER]: 1 }))?.items).toEqual([{ name: 'Hammer', id: HAMMER, qty: 1 }]);
        expect(stash(quest(), snap({ [HAMMER]: 1 }))).toBeNull();
    });

    test('a small purse stays, and so does everything before a step that is no fight or with a bank not read yet', () => {
        expect(stash(quest(), snap({ [COINS]: COIN_FLOAT }))).toBeNull();
        expect(stash(quest(() => walk), snap({ [GHOSTSPEAK]: 1 }))).toBeNull();
        expect(stash(quest(), snap({ [GHOSTSPEAK]: 1 }, {}, { bankKnown: false }))).toBeNull();
    });
});

describe('giving a stash back', () => {
    const owed = [{ name: 'Coins', id: COINS, qty: 4800 }, { name: 'Ghostspeak amulet', id: GHOSTSPEAK, qty: 1 }];

    test('waits until the fight and what readies for it are over', () => {
        expect(fightAhead(fight)).toBe(true);
        expect(fightAhead({ kind: 'fight', npc: 'Count Draynor', anchor: new Tile(3077, 9770, 0) })).toBe(true);
        expect(fightAhead({ kind: 'equip', item: 'Rune scimitar' })).toBe(true);
        expect(fightAhead(blockedStep('no stake'))).toBe(true);
        expect(fightAhead(walk)).toBe(false);
    });

    test('draws what the bank still has of it, in one visit', () => {
        expect(stashBack(snap({ [COINS]: 90 }, { [COINS]: 1200, [GHOSTSPEAK]: 1 }), owed))
            .toEqual({ kind: 'withdraw', kit: STASH_KIT, bank: undefined, items: [{ name: 'Coins', id: COINS, qty: 1200 }, { name: 'Ghostspeak amulet', id: GHOSTSPEAK, qty: 1 }] });
        expect(stashBack(snap({}, { [COINS]: 9000, [GHOSTSPEAK]: 1 }, { freeSlots: 1 }), owed)).toMatchObject({ items: [{ id: COINS, qty: 4800 }] });
    });

    test('is settled once nothing of it lies in the bank, and reads a bank it has not seen', () => {
        expect(stashBack(snap({ [GHOSTSPEAK]: 1 }, { [GHOSTSPEAK]: 1 }), owed)).toBeNull();
        expect(stashBack(snap({}, {}, { bankKnown: false }), owed)).toEqual({ kind: 'scanBank', bank: undefined });
    });
});
