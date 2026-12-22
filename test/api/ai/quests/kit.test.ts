import { describe, expect, test } from 'bun:test';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { kitStep, meleeKit } from '#/bot/api/ai/quests/kit.js';

const STEEL_PLATEBODY = 1119;
const MITHRIL_PLATEBODY = 1121;
const RUNE_PLATEBODY = 1127;
const STEEL_SCIMITAR = 1325;

const snap = (over: Partial<QuestSnapshot>): QuestSnapshot => ({
    journal: 'inProgress', inv: new Map(), invIds: new Map(), worn: new Set(), wornIds: new Set(), noProgress: 0,
    bank: new Map(), bankIds: new Map(), bankKnown: true, bankCoins: 0, tile: null, attack: 20, defence: 20, ...over
} as unknown as QuestSnapshot);

describe('the melee kit an account owns', () => {
    test('is the best piece a slot it may wear, the weapon last', () => {
        const banked = new Map([[STEEL_SCIMITAR, 1], [STEEL_PLATEBODY, 1], [MITHRIL_PLATEBODY, 1], [RUNE_PLATEBODY, 1]]);
        expect(meleeKit(snap({ bankIds: banked })).map(({ id }) => id)).toEqual([MITHRIL_PLATEBODY, STEEL_SCIMITAR]);
        expect(meleeKit(snap({}))).toEqual([]);
    });

    test('comes out of the bank and on a piece at a time', () => {
        const banked = new Map([[STEEL_SCIMITAR, 1], [MITHRIL_PLATEBODY, 1]]);
        expect(kitStep(snap({ bankIds: banked }))).toMatchObject({ kind: 'withdraw', items: [{ id: MITHRIL_PLATEBODY, qty: 1 }] });
        const held = { bankIds: new Map([[STEEL_SCIMITAR, 1]]), invIds: new Map([[MITHRIL_PLATEBODY, 1]]) };
        expect(kitStep(snap(held))).toEqual({ kind: 'equip', item: 'Mithril platebody' });
        expect(kitStep(snap({ wornIds: new Set([STEEL_SCIMITAR, MITHRIL_PLATEBODY]) }))).toBeNull();
    });
});
