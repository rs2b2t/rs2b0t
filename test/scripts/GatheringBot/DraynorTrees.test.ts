import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Game } from '#/bot/api/game/Game.js';
import { createReturnToAnchorTask } from '#/bot/api/tasks/Anchor.js';
import { resolveCampRadius } from '#/bot/data/gatheringLocations.js';
import { resolveWoodcuttingLocation } from '#/bot/data/woodcuttingLocations.js';
import Tile from '#/bot/geometry/Tile.js';
import { findChopTree, inChopReach } from '#/bot/scripts/TickWoodcutter/chopping.js';
import { TickManipController } from '#/bot/scripts/TickWoodcutter/tickmanipcontroller.js';

afterEach(() => mock.restore());

test.each([
    [3122, 3254, 3125, 3258],
    [3119, 3254, 3122, 3252]
])('Draynor returns to camp from %i,%i instead of chasing the tree at %i,%i', (x, z, treeX, treeZ) => {
    let here = new Tile(x, z);
    const camp = resolveWoodcuttingLocation('Draynor (trees)', here)!;
    const radius = resolveCampRadius(camp.campRadius);
    const home = createReturnToAnchorTask({ getAnchor: () => camp.spot, leashRadius: () => radius }, { slack: 4 });
    const east = new Tile(treeX, treeZ);
    const local = new Tile(3099, 3242);
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(reader, 'npcs').mockReturnValue([]);
    spyOn(reader, 'locReachable').mockReturnValue(true);
    spyOn(reader, 'locs').mockImplementation(() => [east, local].map(tile => ({
        id: 1278, typecode: 0, name: 'Tree', width: 2, ops: ['Chop down'], tile, distance: here.distanceTo(tile)
    })));
    let tick = 16356;
    const clicks: Tile[] = [];
    const batches: Tile[] = [];
    const controller = new TickManipController({
        woodcuttingXp: () => 1000, nowMs: () => tick * 600,
        findTree: current => findChopTree('Tree', camp.spot, radius, current),
        inReach: tree => inChopReach('Tree', tree),
        clickTree: tree => clicks.push(tree.tile()),
        sendBatch: tree => { batches.push(tree.tile()); return true; },
        log: () => {}, setStatus: () => {}
    });
    const step = () => controller.tick({ tick, at: tick * 600, anim: -1, gapMs: 600 });
    for (; tick <= 16656 && !home.validate(); tick++) step();
    expect(clicks).toHaveLength(0);
    expect(home.validate()).toBe(true);
    expect(findChopTree('Tree', camp.spot, radius, null)?.tile()).toEqual(local);
    here = camp.spot;
    expect(home.validate()).toBe(false);
    step();
    tick++;
    step();
    expect(batches).toEqual([local]);
});
