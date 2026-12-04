import { describe, expect, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { BANKED_DRAW_KIT, drawBankedQuestItems, withOneDrawn } from '#/bot/api/ai/quests/engine/bankedDraw.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';

const FEATHER = 1583;
const SEAL = 4004;
const HAMMER = 2347;
const SHARK = 385;
const COINS = 995;
const LAW_RUNE = 563;
const IRON_PICK = 1267;
const ADAMANT_PICK = 1271;

const NAMES = new Map([[FEATHER, 'Fire feather'], [SEAL, 'Gnome royal seal'], [HAMMER, 'Hammer'], [SHARK, 'Shark'],
    [COINS, 'Coins'], [LAW_RUNE, 'Law rune'], [IRON_PICK, 'Iron pickaxe'], [ADAMANT_PICK, 'Adamant pickaxe']]);
const names = (id: number): string => NAMES.get(id) ?? '';
const custom = (name: string, needIds?: number[]): QuestStep => ({ kind: 'custom', name, needIds, run: async () => true });
const held = (snap: QuestSnapshot, id: number): number => snap.invIds?.get(id) ?? 0;

// Why: the shape of Heroes' Quest, which fights a firebird for a feather the bank already held nine of.
const featherQuest = (decide?: (snap: QuestSnapshot) => QuestStep): QuestModule => ({
    record: { id: 'hero', name: 'Heroes', questPoints: 1, requirements: {}, items: [] },
    toolIds: [FEATHER, SEAL, HAMMER, COINS, SHARK],
    sustain: { foods: ['Shark'], eatBelowHp: 0.5 },
    decide: decide ?? (snap => held(snap, FEATHER) === 0 ? custom('fight the firebird') : custom('hand in the feather'))
});

const snap = (bank: Record<number, number>, pack: Record<number, number> = {}): QuestSnapshot => ({
    journal: 'inProgress', inv: new Map(), worn: new Set(), wornIds: new Set(), noProgress: 0, bankCoins: 0, freeSlots: 0,
    invIds: new Map(Object.entries(pack).map(([id, count]) => [Number(id), count])),
    bank: new Map(), bankIds: new Map(Object.entries(bank).map(([id, count]) => [Number(id), count])), bankKnown: true
});

const draw = (module: QuestModule, s: QuestSnapshot, decided?: QuestStep, skip?: (id: number) => boolean) =>
    drawBankedQuestItems(module, s, decided ?? module.decide(s), { names, skip });

describe('drawBankedQuestItems', () => {
    test('draws one copy of what changes the decision, and only that', () => {
        const module = featherQuest();
        const s = snap({ [FEATHER]: 9, [SEAL]: 1, [HAMMER]: 2 });
        expect(draw(module, s)).toEqual({ kind: 'withdraw', kit: BANKED_DRAW_KIT, items: [{ name: 'Fire feather', id: FEATHER, qty: 1 }] });
        expect(s.invIds?.size).toBe(0);
        expect(s.bankIds?.get(FEATHER)).toBe(9);
    });

    test('holds back when held, unread, capped, done, or already a bank visit', () => {
        const module = featherQuest();
        expect(draw(module, snap({ [FEATHER]: 9 }, { [FEATHER]: 1 }))).toBeNull();
        expect(draw(module, { ...snap({ [FEATHER]: 9 }), bankKnown: false })).toBeNull();
        expect(draw(module, snap({ [FEATHER]: 9 }), undefined, id => id === FEATHER)).toBeNull();
        for (const decided of [
            { kind: 'done' },
            { kind: 'deposit', keep: [] },
            { kind: 'scanBank' },
            { kind: 'withdraw', items: [{ name: 'Fire feather', id: FEATHER, qty: 1 }] }
        ] satisfies QuestStep[]) {
            expect(draw(module, snap({ [FEATHER]: 9 }), decided)).toBeNull();
        }
        expect(draw({ ...featherQuest(), toolIds: undefined }, snap({ [FEATHER]: 9 }))).toBeNull();
    });

    test('not into a deposit that banks it again, but into one that keeps it', () => {
        const walk = custom('walk');
        const banks = featherQuest(s => held(s, FEATHER) > 0 ? { kind: 'deposit', keep: ['coins'] } : walk);
        expect(draw(banks, snap({ [FEATHER]: 1 }))).toBeNull();
        const keeps = featherQuest(s => held(s, FEATHER) > 0 ? { kind: 'deposit', keep: [], keepIds: [FEATHER] } : walk);
        expect(draw(keeps, snap({ [FEATHER]: 1 }))?.items.map(item => item.id)).toEqual([FEATHER]);
    });

    test('leaves coins, runes and the quest food in the bank', () => {
        for (const id of [COINS, SHARK, LAW_RUNE]) {
            const module = featherQuest(s => held(s, id) > 0 ? custom('go') : custom('walk'));
            module.toolIds = [...module.toolIds ?? [], LAW_RUNE];
            expect(draw(module, snap({ [id]: 100 }))).toBeNull();
        }
    });

    test('draws what the step names though the decision would not change', () => {
        const shipyard = custom('shipyard', [SEAL]);
        const s = snap({ [SEAL]: 1 });
        expect(draw(featherQuest(() => shipyard), s)?.items.map(item => item.id)).toEqual([SEAL]);
        const use: QuestStep = { kind: 'useOn', item: 'Gnome royal seal', targetKind: 'npc', target: 'Narnode', anchor: new Tile(2465, 3496, 0) };
        expect(draw(featherQuest(() => use), s)?.items.map(item => item.id)).toEqual([SEAL]);
    });

    test('a wait whose reason changes is a changed decision', () => {
        const module = featherQuest(s => ({ kind: 'wait', reason: held(s, FEATHER) > 0 ? 'partner' : 'no feather' }));
        expect(draw(module, snap({ [FEATHER]: 1 }))?.items.map(item => item.id)).toEqual([FEATHER]);
    });

    test('a decision read by display name sees the drawn item, and the shared maps stay as they were', () => {
        const module = featherQuest(s => s.inv.has('fire feather') ? custom('hand in') : custom('fight'));
        const s = { ...snap({ [FEATHER]: 1 }), bank: new Map([['fire feather', 1]]) };
        expect(draw(module, s)).not.toBeNull();
        expect(s.inv.get('fire feather')).toBeUndefined();
        expect(s.bank.get('fire feather')).toBe(1);
        expect(withOneDrawn(s, FEATHER, 'Fire feather').bank?.has('fire feather')).toBe(false);
    });

    test('takes one of two banked alternate pickaxes', () => {
        const pickaxes = [IRON_PICK, ADAMANT_PICK];
        const module = featherQuest(s => pickaxes.some(id => held(s, id) > 0) ? custom('mine clay') : custom('walk'));
        module.toolIds = pickaxes;
        expect(draw(module, snap({ [IRON_PICK]: 1, [ADAMANT_PICK]: 1 }))?.items.map(item => item.id)).toEqual([IRON_PICK]);
    });

    test('never draws what the module says it is done with', () => {
        const module = { ...featherQuest(), spent: () => [FEATHER] };
        expect(draw(module, snap({ [FEATHER]: 9 }))).toBeNull();
    });
});
