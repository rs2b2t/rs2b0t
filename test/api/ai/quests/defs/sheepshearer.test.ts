import { expect, test, describe } from 'bun:test';
import { decide, gatherBalls, sheepshearer } from '#/bot/api/ai/quests/defs/sheepshearer.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { snap } from './inventory-snapshot.fixture.js';

describe('sheepshearer gatherBalls', () => {
    test('no shears and short of wool -> grab the free shears spawn', () => {
        expect(gatherBalls(snap('inProgress'), 20).kind).toBe('grabGround');
    });
    test('shears held, short of wool -> shear (custom)', () => {
        const s = gatherBalls(snap('inProgress', [['shears', 1], ['wool', 3]]), 20);
        expect(s.kind).toBe('custom');
    });
    test('enough wool -> spin the batch (custom, Lumbridge Castle wheel)', () => {
        const s = gatherBalls(snap('inProgress', [['shears', 1], ['wool', 20]]), 20);
        expect(s.kind === 'custom' && s.name).toBe('spin wool at Lumbridge Castle');
    });
});

describe('sheepshearer decide', () => {
    test('notStarted -> Fred; balls held -> Fred (hand-in); complete -> done', () => {
        const s = decide(snap('notStarted'));
        expect(s.kind === 'talk' && s.stop.npc).toBe('Fred the Farmer');
        const s2 = decide(snap('inProgress', [['ball of wool', 20]]));
        expect(s2.kind === 'talk' && s2.stop.npc).toBe('Fred the Farmer');
        expect(decide(snap('complete')).kind).toBe('done');
    });
    test('inProgress with no balls -> re-gather (partial hand-in / lost wool recovery)', () => {
        expect(decide(snap('inProgress')).kind).not.toBe('talk');
    });
});

describe('sheepshearer module', () => {
    test('spends nothing, so it carries no engine coin float', () => {
        expect(sheepshearer.coinFloat).toBe(0);
    });
});

describe('sheepshearer buys its wool in East Ardougne', () => {
    const ardougne = { x: 2655, z: 3286, level: 0 };
    const at = (tile: QuestSnapshot['tile'], more: Partial<QuestSnapshot> = {}): QuestSnapshot => ({ ...snap('notStarted'), tile, freeSlots: 27, ...more });

    test('near Aemad it buys all that are missing', () => {
        const step = gatherBalls(at(ardougne), 20);
        expect(step.kind === 'buy' && [step.item, step.qty, step.shop.npc]).toEqual(['Ball of wool', 20, 'Aemad']);
        expect(step.kind === 'buy' && step.estGp).toBeGreaterThanOrEqual(60);
        expect(sheepshearer.tools).toContain('coins');
    });

    test('a pack without room for them goes to the bank first', () => {
        const step = gatherBalls(at(ardougne, { freeSlots: 12 }), 20);
        expect(step.kind === 'deposit' && step.keep).toContain('coins');
    });

    test('at Fred\'s, below ground, with raw wool or after a purchase that failed it shears', () => {
        expect(gatherBalls(at({ x: 3189, z: 3273, level: 0 }), 20).kind).toBe('grabGround');
        expect(gatherBalls(at({ x: 2575, z: 9862, level: 0 }), 20).kind).toBe('grabGround');
        expect(gatherBalls(at(ardougne, { inv: new Map([['wool', 4]]) }), 20).kind).toBe('grabGround');
        expect(gatherBalls(at(ardougne, { noProgress: 1 }), 20).kind).toBe('grabGround');
    });
});
