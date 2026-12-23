import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import * as crossings from '#/bot/api/ai/quests/defs/upass/cross.js';
import { decide } from '#/bot/api/ai/quests/defs/upass/index.js';
import { UP_FLAG, UP_STAGE } from '#/bot/api/ai/quests/defs/upass/journal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import type { NavPoint } from '#/bot/event/webwalk/PathFinder.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { fullMapFinder, hasCollisionPack } from '../../../lib/navCollision.js';

afterEach(() => mock.restore());

function next(tile: Tile) {
    const stage = UP_STAGE.PASSED_BRIDGE;
    return decide({
        journal: 'inProgress', stage, progress: { stage, flags: new Set([UP_FLAG.STARTED, UP_FLAG.ARROW_PARTS]) },
        tile, noProgress: 0, bankCoins: 0, bankKnown: false,
        inv: new Map(), invIds: new Map([[954, 2], [882, 9], [843, 1], [590, 1]]),
        worn: new Set(['rune battleaxe']), wornIds: new Set([1161, 1371, 1123, 1073])
    });
}

test('resumes the climb from the swing landing and the rockslide pockets', () => {
    for (const [x, z] of [[2485, 9649], [2485, 9640], [2478, 9629], [2457, 9633], [2455, 9633], [2454, 9647], [2444, 9651]]) {
        expect(next(new Tile(x, z))).toMatchObject({ kind: 'custom', name: 'climb out of the rope swing crevasse' });
    }
});

test('a failed swing stops the grid walk for a new decision', async () => {
    let tile = new Tile(2462, 9699);
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    const cross = spyOn(crossings, 'crossOnce').mockImplementation(async () => {
        tile = new Tile(2485, 9649);
        return 'same';
    });

    const step = next(tile);
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(await step.run(() => {})).toBe(false);
    expect(cross).toHaveBeenCalledTimes(1);
});

test.skipIf(!hasCollisionPack)('routes from the crevasse through five rockslides and climbs back to the bridge', async () => {
    const finder = fullMapFinder();
    const path = (from: NavPoint, to: NavPoint) => finder.findPath(from, to, { policy: { useTeleports: false } });
    let tile = new Tile(2485, 9640);
    const slides = [new Tile(2479, 9629), new Tile(2467, 9646), new Tile(2456, 9633), new Tile(2455, 9647), new Tile(2448, 9650)];
    const pile = new Tile(2443, 9651);
    const crossed: Tile[] = [];
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to) => path(from, to));
    spyOn(Reachability, 'canReach').mockImplementation(to => path(tile, to).ok);
    spyOn(Traversal, 'walkResilient').mockImplementation(async to => {
        if (!path(tile, to).ok) return false;
        tile = Tile.from(to);
        return true;
    });
    spyOn(reader, 'locs').mockImplementation(() => [...slides, pile].map(at => {
        const id = at === pile ? 3265 : 3309;
        return { id, typecode: id << 14, name: null, ops: [at === pile ? 'Climb' : 'Climb-over'], tile: at, distance: tile.distanceTo(at) };
    }));
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 2432, lz: z - 9600 }));
    spyOn(Input, 'interactLoc').mockImplementation((lx, lz, code) => {
        const at = new Tile(lx + 2432, lz + 9600);
        if (tile.distanceTo(at) !== 1) return false;
        if (code === 3265 << 14 && pile.equals(at)) {
            tile = new Tile(2482, 9715);
        } else {
            crossed.push(at);
            tile = at.translate(Math.sign(at.x - tile.x), 0);
        }
        return true;
    });
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());

    const step = next(tile);
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(await step.run(() => {})).toBe(true);
    expect(crossed).toEqual(slides);
    expect(tile).toEqual(new Tile(2482, 9715));
    expect(next(tile)).toMatchObject({ name: 'take the damp cloth from Koftik' });
});
