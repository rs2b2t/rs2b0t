import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { LQ_ID, LQ_STAGE } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { foodRoom } from '#/bot/api/ai/quests/defs/legends/foodRoom.js';
import { decide } from '#/bot/api/ai/quests/defs/legends/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import Tile from '#/bot/geometry/Tile.js';

const WORN = [1333, 1127, 1079, 1163, 1201, 1704];
const SPARE_BODY = 1111;

function snap(pack: [number, number][], overrides: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', stage: LQ_STAGE.SPOKE_UNGADULU, tile: new Tile(2852, 2955, 0), inv: new Map([['coins', 5000]]),
        invIds: new Map([[LQ_ID.COINS, 5000], [2434, 3], ...pack]), worn: new Set(), wornIds: new Set(WORN), attack: 70, defence: 70,
        bankKnown: true, bank: new Map([['lobster', 200]]), bankIds: new Map([[379, 200]]), noProgress: 0, bankCoins: 0, freeSlots: 0, ...overrides
    };
}

describe("room for food in Legends' Quest", () => {
    beforeEach(() => { spyOn(Skills, 'level').mockReturnValue(70); });
    afterEach(() => { spyOn(Skills, 'level').mockRestore(); });

    const kit: [number, number][] = [[LQ_ID.OPAL, 1], [LQ_ID.SOUL_RUNE, 1], [LQ_ID.MIND_RUNE, 1], [LQ_ID.LAW_RUNE, 4]];
    const book: [number, number] = [LQ_ID.BOOK_OF_BINDING, 1];

    test('banks the gems and wall runes once the book is held, and keeps the rest', () => {
        const step = foodRoom(snap([book, ...kit]), 9);
        if (step?.kind !== 'deposit') throw new Error(`expected a deposit, got ${step?.kind}`);
        for (const id of [LQ_ID.OPAL, LQ_ID.SOUL_RUNE, LQ_ID.MIND_RUNE]) expect(step.keepIds).not.toContain(id);
        for (const id of [LQ_ID.BOOK_OF_BINDING, LQ_ID.LAW_RUNE, LQ_ID.COINS, 2434]) expect(step.keepIds).toContain(id);
    });

    test('keeps them while the book is still to be fetched', () => {
        expect(foodRoom(snap(kit), 9)).toBeNull();
    });

    test('banks an armour piece only when nothing is left to put on', () => {
        const step = foodRoom(snap([[SPARE_BODY, 1]]), 9);
        expect(step?.kind === 'deposit' && step.keepIds?.includes(SPARE_BODY)).toBe(false);
        expect(step?.kind).toBe('deposit');
        expect(foodRoom(snap([[SPARE_BODY, 1]], { wornIds: new Set(WORN.filter(id => id !== 1127)) }), 9)).toBeNull();
    });

    test('asks for nothing with a slot free, food enough, no food banked, or nothing to give up', () => {
        const held = snap([book, ...kit]);
        expect(foodRoom({ ...held, freeSlots: 1 }, 9)).toBeNull();
        expect(foodRoom({ ...held, inv: new Map([['lobster', 5]]) }, 9)).toBeNull();
        expect(foodRoom({ ...held, bank: new Map() }, 9)).toBeNull();
        expect(foodRoom(snap([book]), 9)).toBeNull();
    });

    test('the quest banks them first and draws the food next', () => {
        const full = snap([book, ...kit]);
        expect(decide(full).kind).toBe('deposit');
        const after = snap([book, [LQ_ID.LAW_RUNE, 4]], { freeSlots: 3 });
        expect(decide(after)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 3 }] });
    });
});
