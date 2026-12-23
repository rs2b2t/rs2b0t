import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { SV_TILE, shiloArea } from '#/bot/api/ai/quests/defs/shilo/areas.js';
import { workTheDolmen } from '#/bot/api/ai/quests/defs/shilo/rashtomb.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

test('breaks off the Nazastarool fight and climbs out when hurt without food', async () => {
    const health = [47, 48, 43, 39, 36, 27, 20, 19, 14, 13, 4, 0];
    let sample = 0;
    let tile = SV_TILE.RASH_DOLMEN;
    let retaliate = true;
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(Game, 'autoRetaliateOn').mockImplementation(() => retaliate);
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => {
        retaliate = on;
        return true;
    });
    spyOn(Skills, 'level').mockReturnValue(48);
    spyOn(Skills, 'effective').mockImplementation(() => health[sample]);
    spyOn(reader, 'inventory').mockReturnValue([]);
    spyOn(reader, 'npcs').mockImplementation(() => health[sample] > 0 ? [{
        id: 509, index: 1, name: 'Nazastarool', anim: -1, level: 0, size: 1,
        tile: SV_TILE.RASH_DOLMEN, distance: 1, ops: ['Attack'], inCombat: true,
        health: 60, totalHealth: 80, faceEntity: -1
    }] : []);
    spyOn(Execution, 'delayTicks').mockImplementation(async () => {
        if (tile === SV_TILE.RASH_DOLMEN) sample++;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        if (dest === SV_TILE.RASH_ROCKS_BOTTOM && tile !== SV_TILE.TOMB_DOORS) return false;
        tile = Tile.from(dest);
        return true;
    });
    spyOn(reader, 'locs').mockImplementation(() => [
        { id: 1, typecode: 0, name: 'Tomb doors', ops: ['Open'], tile: SV_TILE.TOMB_DOORS_INSIDE, distance: tile.distanceTo(SV_TILE.TOMB_DOORS_INSIDE) },
        { id: 2, typecode: 0, name: 'Rocks', ops: ['Climb'], tile: SV_TILE.RASH_ROCKS_BOTTOM, distance: tile.distanceTo(SV_TILE.RASH_ROCKS_BOTTOM) }
    ]);
    spyOn(Loc.prototype, 'interact').mockImplementation(op => {
        tile = op === 'Open' ? SV_TILE.TOMB_DOORS : new Tile(2929, 9515);
        return true;
    });

    expect(await workTheDolmen(() => {})).toBe(false);
    expect(health[sample]).toBe(27);
    expect(retaliate).toBe(false);
    expect(shiloArea(tile)).toBe('rashLedge');
});
