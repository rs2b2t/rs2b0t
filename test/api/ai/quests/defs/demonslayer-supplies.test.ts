import { expect, test } from 'bun:test';
import { decide } from '#/bot/api/ai/quests/defs/demonslayer.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

function snapshot(bones = 0, bankBones = 83): QuestSnapshot {
    return {
        journal: 'inProgress', inv: new Map([['key', 1], ['bones', bones]]),
        invIds: new Map([[2400, 1], [526, bones]]), worn: new Set(),
        bank: new Map([['bones', bankBones]]), bankIds: new Map([[526, bankBones]]), bankKnown: true,
        bankCoins: 1000, noProgress: 0, freeSlots: 27 - bones
    };
}

test.each([
    [0, 83, 25],
    [1, 83, 24],
    [12, 13, 13],
    [1, 10, 10]
])('with %i Bones held and %i banked, withdraws %i before grinding', (held, banked, quantity) => {
    expect(decide(snapshot(held, banked))).toEqual({
        kind: 'withdraw', items: [{ name: 'Bones', id: 526, qty: quantity }]
    });
});

test('reads an unknown bank before choosing to grind bones', () => {
    expect(decide({ ...snapshot(), bankKnown: false })).toEqual({ kind: 'scanBank' });
});

test('leaves a full partial pack for Traiborn to accept', () => {
    expect(decide({ ...snapshot(20), freeSlots: 0 }).kind).toBe('custom');
});

test('withdraws only as many bones as the pack can hold', () => {
    expect(decide({ ...snapshot(20), freeSlots: 2 })).toEqual({
        kind: 'withdraw', items: [{ name: 'Bones', id: 526, qty: 2 }]
    });
});

test('grinds when the known bank has no bones', () => {
    expect(decide(snapshot(1, 0)).kind).toBe('custom');
});

test('takes a complete bone load to Traiborn', () => {
    expect(decide(snapshot(25)).kind).toBe('custom');
});

test('does not withdraw bones after receiving Traiborn\'s key', () => {
    expect(decide({ ...snapshot(), invIds: new Map([[2400, 1], [2399, 1]]) }).kind).toBe('custom');
});

test('gets Rovin\'s key before sourcing bones', () => {
    expect(decide({ ...snapshot(), invIds: new Map() }).kind).toBe('custom');
});

function drainSnapshot(bones: number, extra?: [number, string]): QuestSnapshot {
    const inv = new Map([['coins', 1000], ['knife', 1], ['key', 2], ['a key', 1]]);
    const invIds = new Map([[995, 1000], [946, 1], [2400, 1], [2399, 1], [298, 1]]);
    if (bones) {
        inv.set('bones', bones);
        invIds.set(526, bones);
    }
    if (extra) {
        const [id, name] = extra;
        inv.set(name, (inv.get(name) ?? 0) + 1);
        invIds.set(id, 1);
    }
    return {
        ...snapshot(), inv, invIds, tile: { x: 3219, z: 3415, level: 0 }, freeSlots: 23 - bones - (extra ? 1 : 0),
        bank: new Map([['bucket', 2], ['key', 1]]), bankIds: new Map([[1925, 2], [2400, 1]])
    };
}

test.each([23, 22])('banks only the %i leftover bones to fit both the bucket and drain key', bones => {
    const step = decide(drainSnapshot(bones));
    expect(step).toMatchObject({ kind: 'deposit', keep: [], keepIds: [995, 946, 2400, 2399, 298] });
});

test('withdraws one banked bucket after making room and falls back to the shop without one', () => {
    const snap = drainSnapshot(0);
    expect(decide(snap)).toEqual({
        kind: 'withdraw', items: [{ name: 'Bucket', id: 1925, qty: 1 }]
    });
    expect(decide({ ...snap, bank: new Map(), bankIds: new Map() })).toMatchObject({ kind: 'custom', name: 'key hunt' });
});

test.each<[string, number]>([['bucket', 1925], ['bucket of water', 1929]])('keeps one slot for the drain key with a %s', (name, id) => {
    expect(decide(drainSnapshot(22, [id, name])).kind).toBe('deposit');
    expect(decide(drainSnapshot(21, [id, name])).kind).toBe('custom');
});

test('stays on the key hunt in the sewer or with all three keys', () => {
    const snap = drainSnapshot(23);
    expect(decide({ ...snap, tile: { x: 3237, z: 9858, level: 0 } }).kind).toBe('custom');
    expect(decide(drainSnapshot(22, [2401, 'key'])).kind).toBe('custom');
});
