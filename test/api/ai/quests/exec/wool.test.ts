import { describe, expect, test } from 'bun:test';

import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { UNSHEARED_SHEEP_ID, gatherWool, type WoolSites } from '#/bot/api/ai/quests/exec/wool.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const SITES: WoolSites = {
    pen: new Tile(3197, 3266, 0),
    wheelStand: new Tile(3209, 3213, 1),
    shearsSpawn: new Tile(3152, 3306, 0),
    spinLabel: 'spin wool at Lumbridge'
};

const snap = (items: [string, number][] = []): QuestSnapshot => ({
    journal: 'inProgress',
    inv: new Map(items),
    invIds: new Map(),
    worn: new Set(),
    wornIds: new Set(),
    noProgress: 0,
    bankCoins: 0
});

describe('gatherWool', () => {
    test('the unsheared sheep npc id is 43', () => {
        expect(UNSHEARED_SHEEP_ID).toBe(43);
    });

    test('no shears -> grab the shears spawn, not the pen', () => {
        const step = gatherWool(snap(), 3, SITES);
        expect(step.kind === 'grabGround' && step.item).toBe('Shears');
        expect(step.kind === 'grabGround' && step.anchor.x).toBe(3152);
    });

    test('shears but not enough wool -> shear', () => {
        const step = gatherWool(snap([['shears', 1]]), 3, SITES);
        expect(step.kind === 'custom' && step.name).toContain('shear');
    });

    test('enough wool -> spin, under the caller-supplied label', () => {
        const step = gatherWool(snap([['shears', 1], ['wool', 3]]), 3, SITES);
        expect(step.kind === 'custom' && step.name).toBe('spin wool at Lumbridge');
    });
});

describe('a shear that gives no wool', () => {
    let wool = 0;

    /** Shears once, the server answering with `reply`; returns the step's result and how many polls it waited. */
    async function shear(reply: () => void): Promise<{ ok: boolean; polls: number }> {
        let polls = 0;
        const tile = { x: 3198, z: 3266, level: 0 };
        const sheep: NpcSnapshot = { index: 1, id: UNSHEARED_SHEEP_ID, name: 'Sheep', anim: -1, level: 0, size: 1, tile, networkTile: tile,
            distance: 1, ops: [], inCombat: false, health: 0, totalHealth: 0, faceEntity: -1 };
        const undo = [
            stubProps(reader, { npcs: () => [sheep] }),
            stubProps(Reachability, { canReach: () => true }),
            stubProps(Inventory, { count: () => wool, first: () => ({ useOn: async () => { reply(); return true; } }) as never }),
            stubProps(Execution, { delayUntil: async condition => {
                while (polls < 100 && !condition()) polls++;
                return condition();
            } })
        ];
        try {
            const step = gatherWool(snap([['shears', 1]]), 3, SITES);
            const ok = step.kind === 'custom' && await step.run(() => {});
            return { ok, polls };
        } finally {
            undo.reverse().forEach(back => back());
        }
    }

    test('the wait ends as soon as the server says so', async () => {
        expect(await shear(() => GameMessages.record('The sheep manages to get away from you!'))).toEqual({ ok: false, polls: 0 });
        expect(await shear(() => GameMessages.record('This sheep has already been shorn.'))).toEqual({ ok: false, polls: 0 });
    });

    test('an old message does not end it, and wool still counts', async () => {
        GameMessages.record('The sheep manages to get away from you!');
        expect(await shear(() => {})).toEqual({ ok: false, polls: 100 });
        expect(await shear(() => { wool++; })).toEqual({ ok: true, polls: 0 });
    });
});

describe('sheepshearer keeps its own sites and its own labels', () => {
    test('gatherBalls still returns the same step kinds and the Lumbridge Castle label', async () => {
        const { gatherBalls } = await import('#/bot/api/ai/quests/defs/sheepshearer.js');
        expect(gatherBalls(snap(), 20).kind).toBe('grabGround');
        expect(gatherBalls(snap([['shears', 1]]), 20).kind).toBe('custom');
        const spin = gatherBalls(snap([['shears', 1], ['wool', 20]]), 20);
        expect(spin.kind === 'custom' && spin.name).toBe('spin wool at Lumbridge Castle');
    });

    test('its shears spawn is still the free one at 3152,3306', async () => {
        const { gatherBalls } = await import('#/bot/api/ai/quests/defs/sheepshearer.js');
        const step = gatherBalls(snap(), 20);
        expect(step.kind === 'grabGround' && step.anchor.x).toBe(3152);
        expect(step.kind === 'grabGround' && step.anchor.z).toBe(3306);
    });
});
