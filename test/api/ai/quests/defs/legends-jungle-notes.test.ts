import { expect, test } from 'bun:test';

import { LQ_ID } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { jungleNotes } from '#/bot/api/ai/quests/defs/legends/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const snap = (invIds: [number, number][], bankIds: [number, number][], bankKnown = true): QuestSnapshot => ({
    journal: 'inProgress',
    inv: new Map(),
    invIds: new Map(invIds),
    worn: new Set(),
    wornIds: new Set(),
    noProgress: 0,
    bankCoins: 0,
    bank: new Map(),
    bankIds: new Map(bankIds),
    bankKnown
});

// Why: `jungle_tree.rs2` refuses the chop without either copy of the notes in the pack, so a leg into the jungle needs them drawn first.
test('either copy of the notes in the pack needs nothing more', () => {
    expect(jungleNotes(snap([[LQ_ID.MAP, 1]], []))).toBeNull();
    expect(jungleNotes(snap([[LQ_ID.MAP_COMPLETE, 1]], []))).toBeNull();
});

test('banked notes are withdrawn, the completed copy first', () => {
    expect(jungleNotes(snap([], [[LQ_ID.MAP, 1]]))).toMatchObject({ kind: 'withdraw', items: [{ id: LQ_ID.MAP, qty: 1 }] });
    expect(jungleNotes(snap([], [[LQ_ID.MAP, 1], [LQ_ID.MAP_COMPLETE, 1]]))).toMatchObject({ kind: 'withdraw', items: [{ id: LQ_ID.MAP_COMPLETE, qty: 1 }] });
});

test('an unread bank is read before a copy is bought', () => {
    expect(jungleNotes(snap([], [], false))?.kind).not.toBe('custom');
    expect(jungleNotes(snap([], []))).toMatchObject({ kind: 'custom', name: 'buy a replacement map from Radimus' });
});
