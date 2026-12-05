import { describe, expect, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { escapeDraw } from '#/bot/api/ai/quests/engine/escapeKit.js';
import type { FightStep, QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

describe('escapeDraw', () => {
    const fight: FightStep = { kind: 'fight', npc: 'Brute', anchor: new Tile(3200, 3200, 0), escape: 'unsafe' };
    const snap = (inv: [number, number][], bank: [number, number][], freeSlots = 10): QuestSnapshot => ({
        journal: 'inProgress', inv: new Map(), invIds: new Map(inv), worn: new Set(), noProgress: 0, bankCoins: 0,
        bankIds: new Map(bank), bankKnown: true, freeSlots
    });

    test('draws the best jewellery the bank holds when the pack holds none', () => {
        expect(escapeDraw(snap([], [[1712, 1], [2558, 2]]), fight)).toEqual({ kind: 'withdraw', items: [{ name: 'Ring of dueling(5)', qty: 1, id: 2558 }], bank: undefined });
    });

    test('draws nothing when the pack already holds a way out, or has no slot', () => {
        expect(escapeDraw(snap([[3853, 1]], [[2552, 1]]), fight)).toBeNull();
        expect(escapeDraw(snap([], [[2552, 1]], 0), fight)).toBeNull();
    });

    test('a fight with no escape and other steps draw nothing', () => {
        expect(escapeDraw(snap([], [[2552, 1]]), { ...fight, escape: undefined })).toBeNull();
        expect(escapeDraw(snap([], [[2552, 1]]), { kind: 'wait', reason: 'x' })).toBeNull();
    });
});
