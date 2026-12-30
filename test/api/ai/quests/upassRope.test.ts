import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide } from '#/bot/api/ai/quests/defs/upass/index.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import type { NavPoint } from '#/bot/event/webwalk/PathFinder.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { fullMapFinder, hasCollisionPack } from '../../../lib/navCollision.js';
import { counts } from './upass.fixture.js';

afterEach(() => mock.restore());

function next(tile: Tile, ropes = 0) {
    const invIds = counts([1359, [995, 876], 841, 1623, [882, 5], 590, 952, 1925]);
    if (ropes) invIds.set(954, ropes);
    return decide({
        journal: 'inProgress', stage: 3, progress: { stage: 3, flags: new Set(['started', 'arrowParts']) },
        tile, noProgress: 8, bankCoins: 2249313, bankKnown: true, bankIds: new Map([[995, 2249313]]),
        inv: new Map([['rune axe', 1]]), invIds, worn: new Set(['black sword']), wornIds: new Set([1159, 1283, 1123, 1073])
    });
}

test('without rope the west swing returns across the bridge for supplies', () => {
    expect(next(new Tile(2462, 9699))).toMatchObject({ kind: 'custom', name: 'pull the bridge lever to return for rope' });
    for (const tile of [new Tile(2447, 9716), new Tile(2458, 9709), new Tile(2472, 9706), new Tile(2482, 9715)]) {
        expect(next(tile)).toMatchObject({ kind: 'custom', name: 'leave the underground pass for rope' });
    }
    expect(next(new Tile(2436, 3315))).toMatchObject({ name: 'return to East Ardougne for pass supplies' });
    expect(next(new Tile(2559, 3300))).toMatchObject({ kind: 'buy', item: 'Rope', qty: 3 });
});

test('the last rope is enough and the grid side needs none', () => {
    expect(next(new Tile(2462, 9699), 1)).toMatchObject({ name: 'cross the spiked grid' });
    for (const tile of [new Tile(2466, 9699), new Tile(2491, 9692), new Tile(2479, 9679)]) {
        expect(next(tile)).toMatchObject({ name: 'cross the spiked grid' });
    }
});

function simulateRoute(tile: Tile, route: { id: number; op: string; at: Tile; lands: Tile }[]) {
    const finder = fullMapFinder();
    const path = (from: NavPoint, to: NavPoint) => finder.findPath(from, to, { policy: { useTeleports: false } });
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to) => path(from, to));
    spyOn(Traversal, 'walkResilient').mockImplementation(async (to, opts) => {
        const walk = path(tile, to);
        if (!walk.ok) return false;
        tile = Tile.from(walk.waypoints.at(-1) ?? tile);
        return tile.distanceTo(to) <= opts.radius;
    });
    const anchor = { id: 2276, op: null, at: new Tile(2460, 9699) };
    spyOn(reader, 'locs').mockImplementation(() => [anchor, ...route].map(({ id, op, at }) => ({
        id, typecode: id << 14, name: null, ops: [op], tile: at, distance: tile.distanceTo(at)
    })));
    spyOn(reader, 'inventory').mockReturnValue([]);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 2432, lz: z - 9664 }));
    spyOn(Input, 'interactLoc').mockImplementation((lx, lz, code) => {
        const edge = route.shift();
        if (!edge || code !== edge.id << 14 || !edge.at.equals(new Tile(lx + 2432, lz + 9664))) return false;
        if (tile.distanceTo(edge.at) > (edge.op === 'Fire-at' ? 10 : 1)) return false;
        tile = edge.lands;
        return true;
    });
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    return () => tile;
}

test.skipIf(!hasCollisionPack)('re-entering with the lit arrow equipped crosses three rockslides before firing', async () => {
    const here = simulateRoute(new Tile(2495, 9718), [
        { id: 3309, op: 'Climb-over', at: new Tile(2480, 9713), lands: new Tile(2480, 9712) },
        { id: 3309, op: 'Climb-over', at: new Tile(2471, 9706), lands: new Tile(2470, 9706) },
        { id: 3309, op: 'Climb-over', at: new Tile(2458, 9712), lands: new Tile(2458, 9713) },
        { id: 3340, op: 'Fire-at', at: new Tile(2442, 9716), lands: new Tile(2442, 9716) }
    ]);
    const step = decide({
        journal: 'inProgress', stage: 1, progress: { stage: 1, flags: new Set(['started', 'arrowParts']) },
        tile: here(), noProgress: 0, bankKnown: true, bankCoins: 2085566,
        inv: new Map(), invIds: counts([[995, 880], [954, 3], [882, 10], 590, 952, 1925, [379, 8], 851, 1211]),
        worn: new Set(['shortbow', 'bronze fire arrows']), wornIds: new Set([1159, 841, 1123, 1073, 942])
    });
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(step.name).toBe('fire the lit arrow at the bridge stay rope');
    const logs: string[] = [];
    const crossed = await step.run(line => logs.push(line));
    expect(crossed, logs.join('\n')).toBe(true);
    expect(here()).toEqual(new Tile(2442, 9716));
}, 20_000);

test.skipIf(!hasCollisionPack)('returns from the rope swing via the lever, three rockslides and the cave exit', async () => {
    const here = simulateRoute(new Tile(2462, 9699), [
        { id: 3241, op: 'Pull', at: new Tile(2436, 9716), lands: new Tile(2447, 9716) },
        { id: 3309, op: 'Climb-over', at: new Tile(2458, 9712), lands: new Tile(2458, 9711) },
        { id: 3309, op: 'Climb-over', at: new Tile(2471, 9706), lands: new Tile(2472, 9706) },
        { id: 3309, op: 'Climb-over', at: new Tile(2480, 9713), lands: new Tile(2480, 9714) },
        { id: 3214, op: 'Leave', at: new Tile(2496, 9713), lands: new Tile(2436, 3315) }
    ]);

    for (const landing of [new Tile(2447, 9716), new Tile(2436, 3315)]) {
        const step = next(here());
        if (step.kind !== 'custom') throw new Error(step.kind);
        expect(await step.run(() => {})).toBe(true);
        expect(here()).toEqual(landing);
    }
}, 20_000);
