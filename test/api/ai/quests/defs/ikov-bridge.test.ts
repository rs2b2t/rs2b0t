import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { IKOV_TILE, acrossBridge } from '#/bot/api/ai/quests/defs/ikov/areas.js';
import { escapePocket } from '#/bot/api/ai/quests/defs/ikov/dungeon.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

test('the bridge tiles count as neither side', () => {
    for (const z of [9828, 9829]) {
        for (const x of [2648, 2649, 2650]) {
            expect(acrossBridge({ x, z }, true)).toBe(false);
            expect(acrossBridge({ x, z }, false)).toBe(false);
        }
    }
    expect(acrossBridge(IKOV_TILE.BRIDGE_WEST, true)).toBe(true);
    expect(acrossBridge(IKOV_TILE.BRIDGE_EAST, false)).toBe(true);
    expect(acrossBridge(IKOV_TILE.BRIDGE_WEST, false)).toBe(false);
});

test('the way back east waits out both of the moves the server makes', async () => {
    let here = IKOV_TILE.BRIDGE_WEST;
    const moves = [new Tile(2649, 9828, 0), new Tile(2649, 9828, 0), IKOV_TILE.BRIDGE_EAST];
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(Game, 'weight').mockReturnValue(-4);
    spyOn(Equipment, 'contains').mockReturnValue(true);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(DirectNavigator, 'walkTo').mockImplementation(async () => { here = IKOV_TILE.BRIDGE_ZONE_WEST; return true; });
    const landedOn: Tile[] = [];
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
        while (!ready() && moves.length > 0) here = moves.shift()!;
        landedOn.push(here);
        return ready();
    });
    expect(await escapePocket(() => {})).toBe(true);
    expect(landedOn[0]).toEqual(IKOV_TILE.BRIDGE_EAST);
});
