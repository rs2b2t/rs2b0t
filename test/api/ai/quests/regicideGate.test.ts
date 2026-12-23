import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import * as bridge from '#/bot/api/ai/quests/defs/upass/bridge.js';
import { NO_PROGRESS_PARK, ProgressWatchdog, progressSignature } from '#/bot/api/ai/quests/engine/watchdog.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { collisionPack } from '../../../lib/syntheticCollisionPack.js';

afterEach(() => mock.restore());

const east = new Tile(2559, 3299);
const west = new Tile(2556, 3299);

function gateWithTwoTickSpriteLag(start: Tile) {
    const finder = new PathFinder(collisionPack([east, UP_TILE.WALL_GATE_EAST], [west, west.translate(0, 1), UP_TILE.WALL_GATE_WEST]));
    loadDefaultNavEdges(finder);
    const state = { ...emptyWorldStateData(), quests: { Biohazard: 'complete' as const } };
    let tile = start;
    let previousX = start.x;
    let serverX = start.x;
    let target = serverX;
    let openTicks = 0;
    const advance = (ticks: number) => {
        for (let i = 0; i < ticks; i++) {
            tile = new Tile(previousX, start.z);
            previousX = serverX;
            serverX += Math.sign(target - serverX);
            openTicks--;
        }
    };
    spyOn(reader, 'worldTile').mockImplementation(() => tile);
    spyOn(reader, 'serverTile').mockImplementation(() => new Tile(serverX, start.z));
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 2496, lz: z - 3264 }));
    spyOn(reader, 'locs').mockImplementation(() => [2557, 2558].map(x => {
        const left = start.z === 3299 ? 2558 : 2557;
        const id = (x === left) !== (openTicks > 0) ? 2048 : 2049;
        return { id, typecode: id << 14, name: 'Door', ops: ['Open'], tile: new Tile(x, start.z), distance: Math.abs(x - tile.x) };
    }));
    const open = spyOn(Input, 'interactLoc').mockImplementation(lx => {
        const doorX = lx + 2496;
        target = doorX + (serverX < doorX ? 2 : -2);
        openTicks = 5;
        return true;
    });
    spyOn(Reachability, 'canReach').mockReturnValue(true);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => advance(ticks));
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
        await Promise.resolve();
        for (let i = 0; i < 10 && !condition(); i++) advance(1);
        return condition();
    });
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to) => finder.findPath(from, to, { state }));
    return { open, advance, here: () => tile };
}

test('Regicide stage 11 opens the gate once and continues to the cave', async () => {
    const { open, advance, here } = gateWithTwoTickSpriteLag(east);
    const cave = spyOn(bridge, 'enterCave').mockResolvedValue(true);
    const snap = {
        journal: 'inProgress' as const, stage: 11, mining: 41, bankKnown: true, bankCoins: 199699,
        inv: new Map<string, number>(), invIds: new Map([
            [995, 486], [1275, 1], [843, 1], [3224, 1], [1931, 1], [3220, 1], [954, 3],
            [3230, 1], [882, 10], [590, 1], [233, 1], [952, 1], [385, 8]
        ]),
        worn: new Set(['dragon longsword']), wornIds: new Set([1305]), noProgress: 0
    };
    const watchdog = new ProgressWatchdog();
    for (let i = 0; i <= NO_PROGRESS_PARK; i++) {
        const step = decide({ ...snap, tile: here() });
        if (step.kind !== 'custom') throw Error(step.kind);
        expect(await step.run(() => {})).toBe(true);
        if (cave.mock.calls.length) break;
        expect(here()).toEqual(west);
        snap.noProgress = watchdog.note(progressSignature({ ...snap, tile: here() }));
        advance(6);
    }
    expect(snap.noProgress).toBe(0);
    expect(open).toHaveBeenCalledTimes(1);
    expect(cave).toHaveBeenCalledTimes(1);
});

test('the return gate waits past the doorway to the east landing', async () => {
    const { open, here } = gateWithTwoTickSpriteLag(new Tile(2556, 3300));
    expect(await bridge.crossToEast(() => {})).toBe(true);
    expect(here()).toEqual(UP_TILE.WALL_GATE_EAST);
    expect(open).toHaveBeenCalledTimes(1);
});
