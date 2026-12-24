import { describe, expect, test } from 'bun:test';
import { ARDOUGNE_PICKPOCKET_TARGETS } from '#/bot/data/pickpocketTargets.js';
import { HOSTILE_NAMES, chooseTarget, isHostileAttacker, requiredThieving, targetSpot } from '#/bot/api/thieving/targets.js';

const SPAWNS: Record<string, [number, number][]> = {
    'Guard': [[2651, 3307], [2659, 3309], [2660, 3309], [2661, 3309], [2663, 3301], [2665, 3300], [2664, 3318]],
    'Knight of Ardougne': [[2652, 3318], [2653, 3300], [2669, 3298], [2671, 3313]],
    'Paladin': [[2653, 3315], [2657, 3307]],
    'Hero': [[2647, 3306], [2667, 3316]]
};

const MAXRANGE: Record<string, number> = {
    'Guard': 7,
    'Knight of Ardougne': 17,
    'Paladin': 4,
    'Hero': 7
};

describe('targetSpot', () => {
    test.each<[string, number, number]>([
        ['Man', 2614, 3318], ['Farmer', 2645, 3367], ['Warrior woman', 2629, 3295]
    ])('%s is available at its Ardougne pickpocket spot', (name, x, z) => {
        expect(ARDOUGNE_PICKPOCKET_TARGETS).toContain(name);
        expect(targetSpot(name).anchor).toMatchObject({ x, z, level: 0 });
    });
    test('resolves a spot for every Ardougne dropdown target', () => {
        for (const name of ARDOUGNE_PICKPOCKET_TARGETS) {
            const spot = targetSpot(name);
            expect(spot.anchor.level).toBe(0);
            expect(spot.leash).toBeGreaterThanOrEqual(12);
        }
    });
    test('every spawn PLUS its engine roam cap sits within the target leash (Chebyshev)', () => {
        for (const [name, spawns] of Object.entries(SPAWNS)) {
            const spot = targetSpot(name);
            for (const [x, z] of spawns) {
                expect(spot.anchor.distanceTo({ x, z, level: 0 }) + MAXRANGE[name]).toBeLessThanOrEqual(spot.leash);
            }
        }
    });
    test('unknown target falls back to the Guard spot', () => {
        expect(targetSpot('Nonexistent')).toEqual(targetSpot('Guard'));
    });
});

describe('requiredThieving', () => {
    test('per-target pickpocket requirements from the content table', () => {
        expect(requiredThieving('Guard')).toBe(40);
        expect(requiredThieving('Knight of Ardougne')).toBe(55);
        expect(requiredThieving('Paladin')).toBe(70);
        expect(requiredThieving('Hero')).toBe(80);
    });
    test('unknown target does not gate (level 1)', () => {
        expect(requiredThieving('Nonexistent')).toBe(1);
    });
});

describe('isHostileAttacker', () => {
    const guard = { name: 'Guard', inCombat: true, distance: 1, actions: ['Pickpocket', 'Attack'], targetsAnotherPlayer: false };
    test('accepts an in-combat adjacent market hostile with an Attack op', () => {
        expect(isHostileAttacker(guard, 5)).toBe(true);
    });
    test('rejects a guard already fighting ANOTHER player (not us)', () => {
        expect(isHostileAttacker({ ...guard, targetsAnotherPlayer: true }, 5)).toBe(false);
    });
    test('fight mode only engages market defenders', () => {
        expect(HOSTILE_NAMES).toEqual(['Guard', 'Knight of Ardougne', 'Paladin', 'Hero']);
        expect(isHostileAttacker({ ...guard, name: 'Man' }, 5)).toBe(false);
    });
    test('rejects a bystander not in combat', () => {
        expect(isHostileAttacker({ ...guard, inCombat: false }, 5)).toBe(false);
    });
    test('rejects a hostile beyond the engage radius', () => {
        expect(isHostileAttacker({ ...guard, distance: 6 }, 5)).toBe(false);
    });
    test('accepts a hostile at the exact engage radius (inclusive boundary)', () => {
        expect(isHostileAttacker({ ...guard, distance: 5 }, 5)).toBe(true);
    });
    test('rejects non-hostile NPCs (the Baker) and null names', () => {
        expect(isHostileAttacker({ ...guard, name: 'Baker' }, 5)).toBe(false);
        expect(isHostileAttacker({ ...guard, name: null }, 5)).toBe(false);
    });
    test('rejects a hostile with no Attack op (mid-death / op-less variant)', () => {
        expect(isHostileAttacker({ ...guard, actions: ['Pickpocket'] }, 5)).toBe(false);
    });
});

describe('chooseTarget (reachability-aware pickpocket selection)', () => {
    const reach = (set: Set<string>) => (t: string) => set.has(t);

    test('picks the nearest REACHABLE target, skipping closer unreachable ones', () => {
        const r = chooseTarget(['A', 'B', 'C'], reach(new Set(['B', 'C'])));
        expect(r).toEqual({ target: 'B', blocked: null });
    });

    test('nearest reachable wins when the closest IS reachable', () => {
        expect(chooseTarget(['A', 'B'], reach(new Set(['A', 'B'])))).toEqual({ target: 'A', blocked: null });
    });

    test('none reachable → no target, surfaces the nearest as blocked for a bounded clear', () => {
        expect(chooseTarget(['A', 'B'], reach(new Set()))).toEqual({ target: null, blocked: 'A' });
    });

    test('empty candidate list → nothing to do', () => {
        expect(chooseTarget([], reach(new Set()))).toEqual({ target: null, blocked: null });
    });
});

