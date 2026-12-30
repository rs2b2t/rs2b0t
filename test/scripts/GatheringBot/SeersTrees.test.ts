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

test('Seers returns to camp instead of retrying the enclosed tree south of town', () => {
    let here = new Tile(2724, 3456);
    const south = new Tile(2725, 3447);
    const local = new Tile(2722, 3481);
    const camp = resolveWoodcuttingLocation('Seers (trees)', here)!;
    const radius = resolveCampRadius(camp.campRadius);
    const home = createReturnToAnchorTask({ getAnchor: () => camp.spot, leashRadius: () => radius }, { slack: 4 });
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(reader, 'npcs').mockReturnValue([]);
    spyOn(reader, 'locReachable').mockReturnValue(true);
    spyOn(reader, 'locs').mockImplementation(() => [south, local].map(tile => ({
        id: 1276, typecode: 0, name: 'Tree', width: 2, ops: ['Chop down'], tile, distance: here.distanceTo(tile)
    })));
    let tick = 127204;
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
    for (; tick <= 127507 && !home.validate(); tick++) step();
    expect(clicks, JSON.stringify(controller.debug())).toHaveLength(0);
    expect(home.validate()).toBe(true);
    expect(findChopTree('Tree', camp.spot, radius, null)?.tile()).toEqual(local);

    here = local.translate(2, 0);
    expect(home.validate()).toBe(false);
    step();
    tick++;
    step();
    expect(batches).toEqual([local]);
});
