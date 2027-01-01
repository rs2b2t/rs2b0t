import { afterEach, expect, spyOn, test } from 'bun:test';
import { decide } from '#/bot/api/ai/quests/defs/legends/index.js';
import { dressForCombat, junkIds } from '#/bot/api/ai/quests/defs/legends/supplies.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';

afterEach(() => {
    spyOn(Skills, 'level').mockRestore();
    spyOn(Quests, 'status').mockRestore();
});

function snap(overrides: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return { journal: 'inProgress', inv: new Map(), invIds: new Map(), worn: new Set(),
        wornIds: new Set([1333, 1079, 1163, 1201, 1704]), attack: 70,
        bankKnown: true, bank: new Map(), bankIds: new Map(), noProgress: 0, bankCoins: 0, ...overrides };
}

test('stage 0 withdraws and equips the Dragonfire shield when it is the only shield', () => {
    spyOn(Skills, 'level').mockReturnValue(40);
    spyOn(Quests, 'status').mockImplementation(name => name === 'Lost City' ? 'complete' : 'unknown');
    const invIds = new Map([[946, 1], [385, 6], [557, 2], [995, 5000]]);
    const wornIds = new Set([1153, 1305, 1127, 1079]);
    const bankIds = new Map([[1540, 1]]);
    const state = snap({ journal: 'notStarted', stage: 0, tile: { x: 2615, z: 3332, level: 0 },
        inv: new Map([['coins', 5000], ['shark', 6]]), invIds, wornIds, bankIds });

    expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ id: 1540, name: 'Dragonfire shield', qty: 1 }] });
    bankIds.delete(1540);
    invIds.set(1540, 1);
    expect(junkIds(state)).not.toContain(1540);
    expect(decide(state)).toEqual({ kind: 'equip', item: 'Dragonfire shield' });
    invIds.delete(1540);
    wornIds.add(1540);
    expect(dressForCombat(state)).toBeNull();
});

test('stage 0 equips the shield and resumes provisioning without a usable helm', () => {
    spyOn(Skills, 'level').mockReturnValue(70);
    spyOn(Quests, 'status').mockImplementation(name => name === 'Lost City' ? 'complete' : 'unknown');
    const invIds = new Map([[954, 2], [882, 9], [861, 1], [995, 5000], [379, 4]]);
    const wornIds = new Set([1305, 1127, 1093]);
    const bankIds = new Map([[579, 1], [1506, 1], [3057, 1], [1540, 1], [2890, 1]]);
    const state = snap({ journal: 'notStarted', stage: 0, tile: { x: 2945, z: 3368, level: 0 },
        inv: new Map([['coins', 5000], ['lobster', 4]]), invIds, wornIds, bankIds });

    expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ id: 1540, qty: 1 }] });
    bankIds.delete(1540);
    invIds.set(1540, 1);
    expect(decide(state)).toEqual({ kind: 'equip', item: 'Dragonfire shield' });
    invIds.delete(1540);
    wornIds.add(1540);
    expect(decide(state)).toMatchObject({ kind: 'buy', item: 'Soul rune' });
});

test('checks the bank and takes a usable helm before skipping the slot', () => {
    spyOn(Skills, 'level').mockReturnValue(40);
    const state = snap({ wornIds: new Set([1333, 1127, 1093, 1540]), bankIds: new Map([[1163, 1]]) });
    expect(dressForCombat({ ...state, bankKnown: false })?.kind).toBe('scanBank');
    expect(dressForCombat(state)).toMatchObject({ kind: 'withdraw', items: [{ id: 1163, qty: 1 }] });
});

test('withdraws lower armor when Rune is not owned', () => {
    spyOn(Skills, 'level').mockReturnValue(70);
    const step = dressForCombat(snap({ bankIds: new Map([[1111, 1]]) }));
    expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: 1111, name: 'Adamant chainbody', qty: 1 }] });
});

test('skips banked Rune when Defence is insufficient', () => {
    spyOn(Skills, 'level').mockReturnValue(30);
    const step = dressForCombat(snap({ bankIds: new Map([[1113, 1], [1111, 1]]) }));
    expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: 1111, qty: 1 }] });
});

test('upgrades worn adamant armour to banked rune armour', () => {
    spyOn(Skills, 'level').mockReturnValue(70);
    const step = dressForCombat(snap({ wornIds: new Set([1333, 1111, 1073, 1161, 1199]), bankIds: new Map([[1113, 1]]) }));
    expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: 1113, name: 'Rune chainbody', qty: 1 }] });
});

test('equips carried lower armor without scanning the bank', () => {
    spyOn(Skills, 'level').mockReturnValue(30);
    const step = dressForCombat(snap({ bankKnown: false, invIds: new Map([[1111, 1], [1113, 1]]) }));
    expect(step).toEqual({ kind: 'equip', item: 'Adamant chainbody' });
});

test('keeps withdrawn lower armor through the junk deposit', () => {
    const junk = junkIds(snap({ invIds: new Map([[1111, 1], [1073, 1], [1161, 1], [1199, 1]]) }));
    expect(junk).toEqual([]);
});

test('goes on without a piece the account does not own', () => {
    spyOn(Skills, 'level').mockReturnValue(70);
    expect(dressForCombat(snap())).toBeNull();
    expect(dressForCombat(snap({ wornIds: new Set([1333]), bankIds: new Map([[1201, 1]]) }))).toMatchObject({ kind: 'withdraw', items: [{ id: 1201 }] });
});

test('still withdraws wearable Rune', () => {
    spyOn(Skills, 'level').mockReturnValue(40);
    expect(dressForCombat(snap({ bankIds: new Map([[1113, 1]]) })))
        .toMatchObject({ kind: 'withdraw', items: [{ id: 1113, qty: 1 }] });
});

test('still equips the required usable melee weapon first', () => {
    spyOn(Skills, 'level').mockReturnValue(30);
    expect(dressForCombat(snap({ wornIds: new Set(), invIds: new Map([[1331, 1]]) })))
        .toEqual({ kind: 'equip', item: 'Adamant scimitar' });
});

test('preserves a worn amulet rather than replacing it with banked glory', () => {
    const step = dressForCombat(snap({ wornIds: new Set([1333, 1111, 1073, 1161, 1199, 1725]),
        bankIds: new Map([[1704, 1]]) }));
    expect(step).toBeNull();
});

test('keeps selected leather and studded armor through the junk deposit', () => {
    expect(junkIds(snap({ invIds: new Map([1129, 1095, 1167, 1131, 1133, 1097, 1169].map(id => [id, 1])) })))
        .toEqual([]);
});
