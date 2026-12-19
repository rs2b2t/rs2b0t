import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { createReturnToAnchorTask } from '#/bot/api/tasks/Anchor.js';
import { resolveCampRadius } from '#/bot/data/gatheringLocations.js';
import { resolveWoodcuttingLocation } from '#/bot/data/woodcuttingLocations.js';
import Tile from '#/bot/geometry/Tile.js';
import { findChopTree } from '#/bot/scripts/TickWoodcutter/chopping.js';

afterEach(() => mock.restore());

test.each([
    [2758, 2757, 3433],
    [2754, 2755, 3430]
])('Seers cemetery releases the Catherby yew from x=%p and allows a return when the cemetery trees are depleted', (x, treeX, treeZ) => {
    const here = new Tile(x, 3432);
    const camp = resolveWoodcuttingLocation('Seers Yews (cemetery)', here)!;
    const radius = resolveCampRadius(camp.campRadius);
    const yew = (tile: Tile) => ({
        id: 1309, typecode: 0, name: 'Yew', width: 3, ops: ['Chop down'], tile, distance: here.distanceTo(tile)
    });
    const remote = yew(new Tile(treeX, treeZ));
    const local = yew(new Tile(2705, 3459));
    spyOn(Game, 'tile').mockReturnValue(here);
    spyOn(reader, 'npcs').mockReturnValue([]);
    const scene = spyOn(reader, 'locs').mockReturnValue([remote]);
    expect(findChopTree('Yew', camp.spot, radius, null)).toBeNull();
    expect(findChopTree('Yew', camp.spot, radius, new Loc(remote))).toBeNull();
    const home = createReturnToAnchorTask({ getAnchor: () => camp.spot, leashRadius: () => radius }, { slack: 4 });
    expect(home.validate()).toBe(true);
    scene.mockReturnValue([remote, local]);
    expect(findChopTree('Yew', camp.spot, radius, null)?.tile()).toEqual(local.tile);
});
