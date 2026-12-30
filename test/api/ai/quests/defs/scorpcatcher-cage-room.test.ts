import { describe, expect, test } from 'bun:test';

import { CAGE_ID, EVERY_CAGE } from '#/bot/api/ai/quests/defs/scorpcatcher/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/scorpcatcher/index.js';
import type { QuestStep } from '#/bot/api/ai/quests/engine/types.js';

import { snap } from './scorpcatcher-snapshot.fixture.js';

const npcOf = (step: QuestStep): string | null => (step.kind === 'talk' ? step.stop.npc : null);

function depositOf(step: QuestStep): Extract<QuestStep, { kind: 'deposit' }> {
    if (step.kind !== 'deposit') throw new Error(`expected a deposit, got ${step.kind}`);
    return step;
}

describe("room for Thormac's cage", () => {
    test('a full pack without a cage goes to the bank before he is asked for another', () => {
        const step = depositOf(decide(snap({ freeSlots: 0 })));
        expect(step.room).toBe(1);
        expect(step.roomKeep?.foods?.length).toBeGreaterThan(0);
    });

    test('a full pack goes to the bank before the quest and its first cage', () => {
        expect(depositOf(decide(snap({ journal: 'notStarted', freeSlots: 0 }))).room).toBe(1);
    });

    test('the deposit keeps what the quest uses', () => {
        const keep = depositOf(decide(snap({ freeSlots: 0 }))).keep.map(name => name.toLowerCase());
        for (const name of ['scorpion cage', 'dusty key', 'jail key', 'barcrawl card', 'antipoison(4)', 'coins', 'shark']) {
            expect(keep.some(kept => name.includes(kept))).toBe(true);
        }
    });

    test('one free slot is enough to ask him', () => {
        expect(npcOf(decide(snap({ freeSlots: 1 })))).toBe('Thormac');
        expect(npcOf(decide(snap({ journal: 'notStarted', freeSlots: 1 })))).toBe('Thormac');
    });

    test('a banked cage is drawn, and a full cage handed in, with a full pack as before', () => {
        for (const cage of EVERY_CAGE) {
            expect(decide(snap({ bankIds: [cage], freeSlots: 0 })).kind).toBe('withdraw');
        }
        expect(npcOf(decide(snap({ invIds: [CAGE_ID.FULL], freeSlots: 0 })))).toBe('Thormac');
    });
});
