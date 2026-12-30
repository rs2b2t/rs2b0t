import { afterEach, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide } from '#/bot/api/ai/quests/defs/eadgar/index.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

function field(scene: 'delayed' | 'empty' | 'nearby') {
    const state = { walked: false, grain: 0, yieldGrain: true };
    let visible = scene === 'nearby';
    const wheat = { id: 1, typecode: 1, name: 'Wheat', ops: ['Pick'], tile: { x: 2647, z: 3348, level: 0 }, distance: 1 };
    const step = decide({
        journal: 'inProgress', stage: 60, progress: { stage: 60, flags: new Set(['eadgar-freed']) },
        inv: new Map([['coins', 938], ['logs', 1], ['shark', 6], ['raw chicken', 5], ['iron axe', 1], ['knife', 1]]),
        invIds: new Map([[995, 938], [1511, 1], [385, 6], [2138, 5], [1349, 1], [946, 1]]),
        worn: new Set(['climbing boots']), wornIds: new Set([3105]), bankKnown: true, bankCoins: 0, noProgress: 0
    });
    expect(step).toMatchObject({ kind: 'pickLoc', loc: 'Wheat', item: 'Grain' });
    restores.push(
        stubProps(Game, { tile: () => state.walked || visible ? { x: 2646, z: 3349, level: 0 } : { x: 2616, z: 3332, level: 0 } }),
        stubProps(Traversal, { walkResilient: async () => { state.walked = true; return true; } }),
        stubProps(reader, { locs: () => visible ? [wheat] : [] }),
        // Why: the pick checks for a free slot first, and the test reader has no backpack, so its capacity reads 0.
        stubProps(Inventory, { count: name => name === 'Grain' ? state.grain : 0, free: () => 27 }),
        stubProps(Loc.prototype, { interact: action => {
            if (action === 'Pick' && state.yieldGrain) state.grain++;
            return true;
        } }),
        stubProps(Execution, {
            delayUntil: async check => check(),
            delayTicks: async () => { if (state.walked && scene === 'delayed') visible = true; }
        })
    );
    return { state, pick: () => executeStep(step, [], () => {}) };
}

test('stage 60 picks the first sheaf in the same step as the walk to the field', async () => {
    const { state, pick } = field('delayed');
    expect(await pick()).toBe(true);
    expect(state.grain).toBe(1);
});

test('arrival at an empty wheat field fails the pick', async () => {
    const { pick } = field('empty');
    expect(await pick()).toBe(false);
});

test('picking nearby wheat requires a grain increase even with grain in the pack', async () => {
    const { state, pick } = field('nearby');
    state.grain = 1;
    state.yieldGrain = false;
    expect(await pick()).toBe(false);
    expect(state.walked).toBe(false);
});
