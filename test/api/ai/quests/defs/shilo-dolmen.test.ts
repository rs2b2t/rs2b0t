import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { SV_TILE, shiloArea } from '#/bot/api/ai/quests/defs/shilo/areas.js';
import { passGate, workTheDolmen } from '#/bot/api/ai/quests/defs/shilo/rashtomb.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

test.each([
    { health: [48, 48, 43, 39, 36, 27, 20, 19, 14, 13, 4, 0], base: 48, lastFoodGone: 5, retreatHp: 27 },
    { health: [56, 48, 42, 33, 0], base: 56, lastFoodGone: 0, retreatHp: 48 }
])('leaves Nazastarool as soon as food runs out at $retreatHp HP', async ({ health, base, lastFoodGone, retreatHp }) => {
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
    spyOn(Skills, 'level').mockReturnValue(base);
    spyOn(Skills, 'effective').mockImplementation(() => health[sample]);
    spyOn(reader, 'inventory').mockImplementation(() => sample < lastFoodGone
        ? [{ id: 379, name: 'Lobster', count: 1, slot: 0, ops: ['Eat'], comId: 0 }]
        : []);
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
    spyOn(Npc.prototype, 'interact').mockReturnValue(true);
    spyOn(Prayer, 'available').mockReturnValue(false);
    spyOn(Loc.prototype, 'interact').mockImplementation(op => {
        tile = op === 'Open' ? SV_TILE.TOMB_DOORS : new Tile(2929, 9515);
        return true;
    });

    expect(await workTheDolmen(() => {})).toBe(false);
    expect(health[sample]).toBe(retreatHp);
    expect(retaliate).toBe(false);
    expect(shiloArea(tile)).toBe('rashLedge');
});

test.each([
    { landing: new Tile(2928, 9511), crossed: false },
    { landing: new Tile(2929, 9517), crossed: true }
])('stops waiting at the outbound gate on reaching $landing.z and reports crossed=$crossed', async ({ landing, crossed }) => {
    let tile = new Tile(2928, 9513);
    let tick = 9400;
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(reader, 'locs').mockReturnValue([
        { id: 3, typecode: 0, name: 'Ancient metal gate', ops: ['Open'], tile: SV_TILE.ANCIENT_GATE, distance: 4 }
    ]);
    spyOn(Loc.prototype, 'interact').mockReturnValue(true);
    spyOn(Execution, 'delayTicks').mockImplementation(async () => {});
    spyOn(Execution, 'delayUntil').mockImplementation(async (ready, ms = 6000) => {
        const end = tick + Math.ceil(ms / 600);
        while (tick < end && !ready()) {
            if (++tick === 9409) tile = landing;
        }
        return ready();
    });

    expect(await passGate('out', () => {})).toBe(crossed);
    expect(tick).toBe(9409);
});
