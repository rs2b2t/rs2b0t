import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { ER_ITEM, ER_LOC, ER_TILE } from '#/bot/api/ai/quests/defs/eadgar/areas.js';
import { safeRun, storeroomLegs } from '#/bot/api/ai/quests/defs/eadgar/patrols.js';
import { takeGoutweed } from '#/bot/api/ai/quests/defs/eadgar/storeroom.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

function sightings(...points: [number, number, number][]) {
    return new Map(points.map(([id, x, z]) => [id, new Tile(2816 + x, 10048 + z)]));
}

test('each crossing has an observable departure window', () => {
    const sightingsByLeg = [
        [sightings([1142, 43, 43], [1144, 43, 41], [1149, 45, 30]), sightings([1142, 43, 42], [1144, 42, 41], [1149, 46, 31])],
        [sightings([1146, 45, 32], [1149, 48, 37]), sightings([1146, 46, 32], [1149, 48, 36])],
        [sightings([1148, 42, 34]), sightings([1148, 41, 34])]
    ];
    for (const [i, leg] of storeroomLegs.entries()) {
        const [before, now] = sightingsByLeg[i];
        expect(safeRun(leg.guards, leg.tiles, before, now)).toBe(true);
        expect(safeRun(leg.guards, leg.tiles, now, now)).toBe(false);
        now.delete(leg.guards[0]);
        expect(safeRun(leg.guards, leg.tiles, before, now)).toBe(false);
    }
});

test('a northbound guard blocks the final run until it turns west', () => {
    const { guards, tiles } = storeroomLegs[2];
    expect(safeRun(guards, tiles, sightings([1148, 42, 30]), sightings([1148, 42, 31]))).toBe(false);
    expect(safeRun(guards, tiles, sightings([1148, 42, 34]), sightings([1148, 41, 34]))).toBe(true);
});

test('waits at a safespot when the guard is missing, then searches only from beside the crate', async () => {
    let here = storeroomLegs[2].tiles[0];
    let carried = 0;
    spyOn(reader, 'serverTile').mockImplementation(() => here);
    spyOn(reader, 'npcs').mockReturnValue([]);
    spyOn(Game, 'energy').mockReturnValue(75);
    spyOn(Game, 'runEnabled').mockReturnValue(true);
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async predicate => predicate());
    spyOn(Inventory, 'countById').mockImplementation(id => id === ER_ITEM.GOUTWEED.id ? carried : 0);
    const walk = spyOn(DirectNavigator, 'walk');
    spyOn(reader, 'locs').mockReturnValue([{ id: ER_LOC.GOUTWEED_CRATE, tile: ER_TILE.GOUTWEED_CRATE,
        ops: ['Search'], typecode: 0, distance: 1, name: 'Goutweed Crate' }]);
    const search = spyOn(Loc.prototype, 'interact').mockImplementation(op => {
        if (op === 'Search') carried++;
        return true;
    });
    expect(await takeGoutweed(() => {})).toBe(false);
    expect(walk).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
    here = new Tile(2856, 10075);
    expect(await takeGoutweed(() => {})).toBe(true);
    expect(await takeGoutweed(() => {})).toBe(true);
    expect(search).toHaveBeenCalledTimes(1);
    expect(walk).not.toHaveBeenCalled();
});
