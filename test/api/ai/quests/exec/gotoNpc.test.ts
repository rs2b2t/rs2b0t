import { expect, test, describe, beforeEach, afterAll } from 'bun:test';

import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { WIZARD_HOPS } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

interface WorldTileLike {
    x: number;
    z: number;
    level: number;
}

let current: Tile;
let walkTargets: WorldTileLike[];
let interactOps: string[];
let waits: number[] = [];
let npcReturns = false;
let walkScript: (dest: WorldTileLike) => Tile | false;

const fakeLadder = {
    tile: () => current,
    interact: async (op: string): Promise<boolean> => {
        interactOps.push(op);
        current = new Tile(3105, 3162, 0);
        return true;
    }
};
const locChain = {
    name: () => locChain,
    action: () => locChain,
    where: () => locChain,
    nearest: () => fakeLadder
};
let npcInSight = false;
let nearNpc: { tile: () => Tile; distance: () => number } | null = null;
let wallBetween = false;
const npcChain = {
    name: () => npcChain,
    nearest: () => nearNpc ?? (npcInSight ? { distance: () => 1 } : null)
};

// Why: Bun's mock.module is permanent for the process, so stub the singleton instead.
const restoreGame = stubProps(Game, { tile: () => current });
const restoreExec = stubProps(Execution, {
    delayUntil: async (fn: () => boolean, timeoutMs = 0): Promise<boolean> => {
        waits.push(timeoutMs);
        npcInSight = npcReturns;
        return fn();
    },
    delayTicks: async (): Promise<void> => {}
});
const restoreTraversal = stubProps(Traversal, {
    walkResilient: async (dest: WorldTileLike): Promise<boolean> => {
        walkTargets.push(dest);
        const landed = walkScript(dest);
        if (landed === false) {
            return false;
        }
        current = landed;
        return true;
    }
});
const restoreLocs = stubProps(Locs, { query: () => locChain as never });
const restoreNpcs = stubProps(Npcs, { query: () => npcChain as never });
const restoreReach = stubProps(Reachability, { canReach: () => !wallBetween });
afterAll(() => {
    restoreGame();
    restoreExec();
    restoreTraversal();
    restoreLocs();
    restoreNpcs();
    restoreReach();
});

const { gotoNpc } = await import('#/bot/api/ai/quests/exec/primitives.js');

const HOPS = [
    { stand: new Tile(3105, 3162, 0), locName: 'Ladder', op: 'Climb-down', arrive: new Tile(3104, 9576, 0) },
    { stand: new Tile(3104, 9576, 0), locName: 'Ladder', op: 'Climb-up', arrive: new Tile(3105, 3162, 0) }
];
const SEDRIDOR = {
    npc: 'Sedridor',
    anchor: new Tile(3103, 9572, 0),
    leash: 8,
    prefer: [],
    approach: [new Tile(3108, 9572, 0)]
};

beforeEach(() => {
    walkTargets = [];
    interactOps = [];
    waits = [];
    npcInSight = false;
    npcReturns = false;
});

describe('gotoNpc and an npc that is away', () => {
    const KELI = { npc: 'Lady Keli', anchor: new Tile(3128, 3244, 0), leash: 8, prefer: [] };

    beforeEach(() => {
        current = new Tile(3110, 3260, 0);
        walkScript = dest => new Tile(dest.x, dest.z, dest.level);
    });

    test('waits at the stop for one that comes back', async () => {
        npcReturns = true;
        expect(await gotoNpc({ ...KELI, awayMs: 90_000 }, [], () => {})).toBe(true);
        expect(waits).toEqual([90_000]);
    });

    test('gives up when the time is over', async () => {
        expect(await gotoNpc({ ...KELI, awayMs: 90_000 }, [], () => {})).toBe(false);
        expect(waits).toEqual([90_000]);
    });

    test('does not wait where the stop names no time', async () => {
        npcReturns = true;
        expect(await gotoNpc(KELI, [], () => {})).toBe(false);
        expect(waits).toEqual([]);
    });

    test('does not wait where the walk did not arrive', async () => {
        npcReturns = true;
        walkScript = () => false;
        expect(await gotoNpc({ ...KELI, awayMs: 90_000 }, [], () => {})).toBe(false);
        expect(waits).toEqual([]);
    });
    nearNpc = null;
    wallBetween = false;
});

describe('empty-hop cross-plane fallback (clue talk anchors)', () => {
    test('no supplied hop toward an underground anchor falls back to the baked walk', async () => {
        current = new Tile(2387, 3435, 0);
        walkScript = dest => new Tile(dest.x, dest.z, dest.level);
        const stop = { npc: 'Brimstail', anchor: new Tile(2390, 9810, 0), leash: 8, prefer: [] };
        await gotoNpc(stop, [], () => {});
        expect(walkTargets.some(t => t.x === 2390 && t.z === 9810)).toBe(true);
    });
});

describe('gotoNpc trapped-landing recovery', () => {
    test('approach-leg failure in the basement climbs back up to re-roll the landing', async () => {
        current = new Tile(3107, 9575, 0);
        walkScript = dest => {
            if (dest.x === 3108 && dest.z === 9572) {
                return false;
            }
            return new Tile(dest.x, dest.z, dest.level);
        };

        const ok = await gotoNpc(SEDRIDOR, HOPS, () => {});

        expect(ok).toBe(false);
        expect(interactOps).toEqual(['Climb-up']);
    });

    test('anchor-leg failure in the basement still climbs back up (pre-existing path)', async () => {
        current = new Tile(3108, 9572, 0);
        walkScript = dest => {
            if (dest.x === 3103 && dest.z === 9572) {
                return false;
            }
            return new Tile(dest.x, dest.z, dest.level);
        };

        const ok = await gotoNpc(SEDRIDOR, HOPS, () => {});

        expect(ok).toBe(false);
        expect(interactOps).toEqual(['Climb-up']);
    });

    test('surface approach failure never climbs — recovery is basement-gated', async () => {
        current = new Tile(3210, 3220, 0);
        const surfaceStop = {
            npc: 'Aubury',
            anchor: new Tile(3253, 3402, 0),
            leash: 8,
            prefer: [],
            approach: [new Tile(3230, 3300, 0)]
        };
        walkScript = () => false;

        const ok = await gotoNpc(surfaceStop, HOPS, () => {});

        expect(ok).toBe(false);
        expect(interactOps).toEqual([]);
    });
});

describe('gotoNpc wizard-tower hop walk dest', () => {
    test('long-walks the hall east of the inner door, then the ladder stand, then climbs', async () => {
        current = new Tile(3251, 3420, 0);
        walkScript = dest => new Tile(dest.x, dest.z, dest.level);

        await gotoNpc(SEDRIDOR, WIZARD_HOPS, () => {});

        expect(walkTargets[0]).toMatchObject({ x: 3108, z: 3162, level: 0 });
        expect(walkTargets[1]).toMatchObject({ x: 3105, z: 3162, level: 0 });
        expect(interactOps[0]).toBe('Climb-down');
    });
});

for (const failedX of [3108, 3105]) {
    test(`does not climb when the Wizard Tower walk to x=${failedX} fails`, async () => {
        current = new Tile(3251, 3420, 0);
        walkScript = dest => dest.x === failedX ? false : new Tile(dest.x, dest.z, dest.level);

        expect(await gotoNpc(SEDRIDOR, WIZARD_HOPS, () => {})).toBe(false);
        expect(interactOps).toEqual([]);
    });
}

describe('gotoNpc with an npc that wandered', () => {
    const OZIACH = { npc: 'Oziach', anchor: new Tile(3068, 3516, 0), leash: 8, prefer: [] };

    beforeEach(() => {
        current = new Tile(3071, 3513, 0);
        walkScript = dest => new Tile(dest.x, dest.z, dest.level);
        nearNpc = { tile: () => new Tile(3070, 3513, 0), distance: () => 1 };
    });

    test('stays beside him instead of walking to his anchor', async () => {
        expect(await gotoNpc(OZIACH, [], () => {})).toBe(true);
        expect(walkTargets).toEqual([]);
    });

    test('walks to the anchor with a wall between them', async () => {
        wallBetween = true;
        await gotoNpc(OZIACH, [], () => {});
        expect(walkTargets[0]).toMatchObject({ x: 3068, z: 3516 });
    });
});
