import { describe, expect, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Input } from '#/bot/input/Input.js';
import { returnThroughUnicornTunnel } from '#/bot/api/ai/quests/defs/upass/area2.js';
import { Game } from '#/bot/api/game/Game.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { travelTo } from '#/bot/api/ai/quests/defs/upass/pass.js';
import { stubProps } from '../../../lib/stubSingletons.js';
import { chainFrom } from '#/bot/api/ai/quests/defs/upass/cross.js';
import { UPASS_AREAS, UPASS_CROSSINGS } from '#/bot/api/ai/quests/defs/upass/route.js';
import Tile from '#/bot/geometry/Tile.js';

// Why: straight-line ranking crosses walls; each pocket has one valid exit action.

/** The mud pocket the spade dig lands in, and the pocket the loose railings sit in. */
const MUD_POCKET = '94725ac';
const RAILINGS = '9592589';
const LEDGE_SOUTH = '9422597';

describe('the route table', () => {
    test('names every area a crossing touches', () => {
        const named = new Set(UPASS_AREAS.map(a => a.area));
        for (const edge of UPASS_CROSSINGS) {
            expect(named.has(edge.from)).toBe(true);
            expect(named.has(edge.to)).toBe(true);
        }
    });

    test('gives every area an anchor tile to identify it by', () => {
        for (const area of UPASS_AREAS) {
            expect(area.anchor.level).toBe(0);
            expect(area.anchor.x).toBeGreaterThan(2300);
        }
    });

    test('never has a crossing that starts and ends in the same area', () => {
        for (const edge of UPASS_CROSSINGS) {
            expect(edge.from).not.toBe(edge.to);
        }
    });
});

describe('leaving the mud pocket', () => {
    test('takes the northernmost ledge, from the tile beside it', () => {
        const first = chainFrom(MUD_POCKET, RAILINGS);
        expect(first?.loc).toBe(3238);
        expect(first?.op).toBe('Cross');
        expect(first?.at).toEqual(new Tile(2374, 9644, 0));
        expect(first?.stand).toEqual(new Tile(2375, 9644, 0));
        expect(first?.lands).toEqual(new Tile(2374, 9638, 0));
    });

    test('and the ledge is the only way out of it', () => {
        expect(UPASS_CROSSINGS.filter(e => e.from === MUD_POCKET)).toHaveLength(1);
    });

    test('offers the other ledge loc only from the pocket that can reach it', () => {
        const ledges = UPASS_CROSSINGS.filter(e => e.loc === 3238);
        expect(ledges.map(e => `${e.from}:${e.stand.z}`).sort())
            .toEqual(['94725a6:9639', '94725ac:9644']);
    });
});

describe('past the ledge', () => {
    test('the way to the railings runs through the pipe, not the cages', () => {
        const first = chainFrom(LEDGE_SOUTH, RAILINGS);
        expect(first).not.toBeNull();
        expect(chainFrom(RAILINGS, RAILINGS)).toBeNull();
    });

    test('the pipe into the railings is used from the tile east of it', () => {
        const pipe = UPASS_CROSSINGS.find(e => e.loc === 3237 && e.to === RAILINGS);
        expect(pipe?.stand).toEqual(new Tile(2419, 9605, 0));
        expect(pipe?.lands).toEqual(new Tile(2412, 9605, 0));
    });
});

describe('the cage corridor', () => {
    test('opens the mud cell from the door tile itself', () => {
        const cage = UPASS_CROSSINGS.find(e => e.loc === 3266 && e.stand.x === 2393 && e.stand.z === 9655);
        expect(cage?.op).toBe('Pick-lock');
        expect(cage?.lands).toEqual(new Tile(2393, 9654, 0));
    });
});

test('an interrupted walk to the horn yields before searching for a tunnel', async () => {
    const dest = new Tile(2375, 9604, 0);
    const restore = [
        stubProps(Game, { tile: () => new Tile(2382, 9598, 0) }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(WalkExecutor, { lastOutcome: 'failed' }),
        stubProps(Traversal, { walkResilient: async () => { WalkExecutor.lastOutcome = 'interrupted'; return false; } }),
        stubProps(Navigator, { findPath: async () => { throw new Error('searched for a crossing after interruption'); } })
    ];
    try {
        expect(await travelTo(dest, 3, () => {})).toBe(false);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

test('uses the tunnel on the shelf to return to the smashed cage', async () => {
    let tile = new Tile(2371, 9666);
    const restore = [
        stubProps(Game, { tile: () => tile }),
        stubProps(reader, {
            toLocal: (x, z) => ({ lx: x - 2368, lz: z - 9664 }),
            locs: () => [3218, 3219].map((id, i) => ({
                id, typecode: id << 14, name: 'Tunnel', ops: ['Pass-through'],
                tile: new Tile(2370 + i, 9665), distance: 1
            }))
        }),
        stubProps(Traversal, { walkResilient: async stand => tile.equals(stand) }),
        stubProps(Input, { interactLoc: (lx, lz, code, op) => {
            expect([lx, lz, code, op]).toEqual([3, 1, 3219 << 14, 1]);
            tile = new Tile(2376, 9610);
            return true;
        } })
    ];
    try {
        expect(await returnThroughUnicornTunnel(() => {})).toBe(true);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

test('the cavern walker yields on the surface before searching for the dwarf tunnel', async () => {
    const undo = stubProps(Game, { tile: () => new Tile(2501, 3381, 0) });
    const walking = stubProps(Traversal, { walkResilient: async () => { throw new Error('searched on the surface'); } });
    try {
        expect(await travelTo(new Tile(2150, 4545, 1), 3, () => {})).toBe(false);
    } finally {
        walking();
        undo();
    }
});

test.each([false, true])('discards remaining pocket probes after relocation (walk returned %p)', async arrived => {
    const dest = new Tile(2150, 4545, 1);
    let tile = new Tile(2486, 9716, 0);
    let probes = 0;
    const restore = [
        stubProps(Game, { tile: () => tile }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(WalkExecutor, { lastOutcome: 'failed' }),
        stubProps(reader, { locs: () => [] }),
        stubProps(Inventory, { items: () => [] }),
        stubProps(Reachability, { canReach: () => true }),
        stubProps(Traversal, { walkResilient: async target => {
            if (dest.equals(target)) return false;
            probes++;
            tile = new Tile(2655, 3283, 0);
            return arrived;
        } })
    ];
    try {
        expect(await travelTo(dest, 3, () => {})).toBe(false);
        expect(probes).toBe(1);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});
