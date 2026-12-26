import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { kitStep, meleeKit } from '#/bot/api/ai/quests/kit.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';

const STEEL_PLATEBODY = 1119;
const MITHRIL_PLATEBODY = 1121;
const RUNE_PLATEBODY = 1127;
const STEEL_SCIMITAR = 1325;

const snap = (over: Partial<QuestSnapshot>): QuestSnapshot => ({
    journal: 'inProgress', inv: new Map(), invIds: new Map(), worn: new Set(), wornIds: new Set(), noProgress: 0,
    bank: new Map(), bankIds: new Map(), bankKnown: true, bankCoins: 0, tile: null, attack: 20, defence: 20, ...over
} as unknown as QuestSnapshot);

afterEach(() => mock.restore());

describe('the melee kit an account owns', () => {
    test('is the best piece a slot it may wear, the weapon last', () => {
        const banked = new Map([[STEEL_SCIMITAR, 1], [STEEL_PLATEBODY, 1], [MITHRIL_PLATEBODY, 1], [RUNE_PLATEBODY, 1]]);
        expect(meleeKit(snap({ bankIds: banked })).map(({ id }) => id)).toEqual([MITHRIL_PLATEBODY, STEEL_SCIMITAR]);
        expect(meleeKit(snap({}))).toEqual([]);
    });

    const both = new Map([[STEEL_SCIMITAR, 1], [MITHRIL_PLATEBODY, 1]]);

    test('comes out of the bank in one draw, or as much of it as the pack takes', () => {
        const scimitar = { id: STEEL_SCIMITAR, qty: 1 };
        const platebody = { id: MITHRIL_PLATEBODY, qty: 1 };
        expect(kitStep(snap({ bankIds: both }))).toMatchObject({ kind: 'withdraw', items: [platebody, scimitar] });
        expect(kitStep(snap({ bankIds: both, freeSlots: 1 }))).toMatchObject({ kind: 'withdraw', items: [platebody] });
    });

    test('goes on in one step, and is left alone once it is on', async () => {
        const worn: string[] = [];
        spyOn(Equipment, 'equip').mockImplementation(async name => { worn.push(name); return name !== 'Mithril platebody'; });
        const step = kitStep(snap({ invIds: both }));
        expect(step?.kind === 'custom' && await step.run(() => {})).toBe(false);
        expect(worn).toEqual(['Mithril platebody', 'Steel scimitar']);
        expect(kitStep(snap({ invIds: new Map([[MITHRIL_PLATEBODY, 1]]) }))).toEqual({ kind: 'equip', item: 'Mithril platebody' });
        expect(kitStep(snap({ wornIds: new Set(both.keys()) }))).toBeNull();
    });
});
