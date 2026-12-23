import { expect, test, describe } from 'bun:test';
import { decide, gatherOnion, gatherRatsTail, gatherEyeOfNewt, gatherBurntMeat, hetty, inRatHouse } from '#/bot/api/ai/quests/defs/hetty.js';
import { snap } from './inventory-snapshot.fixture.js';

const TAIL = "rat's tail";
const ALL_FOUR: [string, number][] = [[TAIL, 1], ['onion', 1], ['eye of newt', 1], ['burnt meat', 1]];

describe('hetty decide — quest states', () => {
    test('complete -> done, unknown -> wait', () => {
        expect(decide(snap('complete')).kind).toBe('done');
        expect(decide(snap('unknown')).kind).toBe('wait');
    });

    test('notStarted talks to Hetty with the start dialogue options', () => {
        const s = decide(snap('notStarted'));
        expect(s.kind === 'talk' && s.stop.npc).toBe('Hetty');
        expect(s.kind === 'talk' && s.stop.prefer).toEqual(['I am in search of a quest.', 'Yes help me become one with my darker side.']);
    });

    test('holding all four ingredients hands in and drinks (one custom step)', () => {
        const s = decide(snap('inProgress', ALL_FOUR));
        expect(s.kind).toBe('custom');
        expect(s.kind === 'custom' && s.name).toMatch(/drink/i);
    });
});

describe('hetty decide — gather routing (record-item order, self-heal any gap)', () => {
    test('nothing held -> the quest-gated rat tail first', () => {
        const s = decide(snap('inProgress'));
        expect(s.kind === 'custom' && s.name).toMatch(/rat/i);
    });
    test('tail held -> onion next', () => {
        const s = decide(snap('inProgress', [[TAIL, 1]]));
        expect(s.kind === 'pickLoc' && s.item).toBe('Onion');
    });
    test('tail+onion held, funded -> buy the eye of newt from Betty', () => {
        const s = decide(snap('inProgress', [[TAIL, 1], ['onion', 1]], 50));
        expect(s.kind === 'buy' && s.shop.npc).toBe('Betty');
        expect(s.kind === 'buy' && s.item).toBe('Eye of newt');
    });
    test('tail+onion+eye held, funded -> burnt meat buys raw beef from Wydin', () => {
        const s = decide(snap('inProgress', [[TAIL, 1], ['onion', 1], ['eye of newt', 1]], 50));
        expect(s.kind === 'buy' && s.shop.npc).toBe('Wydin');
        expect(s.kind === 'buy' && s.item).toBe('Raw beef');
    });
});

describe('hetty decide — rev 289 display name', () => {
    test("holding Rat's tail is enough to leave the kill and to hand in", () => {
        expect(decide(snap('inProgress', [[TAIL, 1]])).kind).toBe('pickLoc');
        const s = decide(snap('inProgress', ALL_FOUR));
        expect(s.kind === 'custom' && s.name).toMatch(/drink/i);
    });

    test("the pre-289 'rats tail' spelling is not the packed item", () => {
        const s = decide(snap('inProgress', [['rats tail', 1]]));
        expect(s.kind === 'custom' && s.name).toMatch(/rat/i);
        const fakeFour = decide(snap('inProgress', [
            ['rats tail', 1], ['onion', 1], ['eye of newt', 1], ['burnt meat', 1]
        ]));
        expect(fakeFour.kind === 'custom' && fakeFour.name).toMatch(/rat/i);
    });
});

describe('hetty gathers — startedOr gate + shape', () => {
    test('every gather starts the quest first when notStarted (the rat tail is quest-gated)', () => {
        for (const g of [gatherOnion, gatherRatsTail, gatherEyeOfNewt, gatherBurntMeat]) {
            const s = g(snap('notStarted'));
            expect(s.kind === 'talk' && s.stop.npc).toBe('Hetty');
        }
    });
    test('onion picks from the field; rat tail is a custom kill', () => {
        expect(gatherOnion(snap('inProgress')).kind).toBe('pickLoc');
        expect(gatherRatsTail(snap('inProgress')).kind).toBe('custom');
    });
    test('eye of newt: buy when funded, earn the coins when broke', () => {
        expect(gatherEyeOfNewt(snap('inProgress', [], 50)).kind).toBe('buy');
        const broke = gatherEyeOfNewt({ ...snap('inProgress'), bankKnown: true });
        expect(broke.kind === 'custom' && broke.name).toMatch(/earn 20 gp/);
        expect(gatherEyeOfNewt(snap('inProgress')).kind).toBe('scanBank');
    });
    test('burnt meat: raw meat first (buy), then the burn custom once meat is held', () => {
        expect(gatherBurntMeat(snap('inProgress', [], 50)).kind).toBe('buy');
        expect(gatherBurntMeat(snap('inProgress', [['raw beef', 2]])).kind).toBe('custom');
        expect(gatherBurntMeat(snap('inProgress', [['cooked meat', 1]])).kind).toBe('custom');
        const broke = gatherBurntMeat({ ...snap('inProgress'), bankKnown: true });
        expect(broke.kind === 'custom' && broke.name).toMatch(/earn 20 gp/);
    });
});

describe('hetty module wiring', () => {
    test('binds the existing record, banks at Draynor, grinds the Rat, gathers all four', () => {
        expect(hetty.record.id).toBe('hetty');
        expect(hetty.record.name).toBe("Witch's Potion");
        expect(hetty.record.items.some(i => i.name === "Rat's tail")).toBe(true);
        expect(hetty.grind).toContain('Rat');
        expect(Object.keys(hetty.gather ?? {}).sort()).toEqual(['burnt meat', 'eye of newt', 'onion', TAIL]);
    });
});

describe('hetty rat house', () => {
    test('the four rat spawns are inside and the street past its door is not', () => {
        for (const [x, z] of [[2953, 3204], [2955, 3202], [2959, 3202], [2960, 3205]]) {
            expect(inRatHouse({ x: x!, z: z!, level: 0 })).toBe(true);
        }
        expect(inRatHouse({ x: 2955, z: 3206, level: 0 })).toBe(false);
        expect(inRatHouse({ x: 2961, z: 3203, level: 0 })).toBe(false);
        expect(inRatHouse({ x: 2956, z: 3203, level: 1 })).toBe(false);
        expect(inRatHouse(null)).toBe(false);
    });
});
