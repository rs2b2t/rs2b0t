import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { KS_ID } from '#/bot/api/ai/quests/defs/knightssword/areas.js';
import { mineBlurite } from '#/bot/api/ai/quests/defs/knightssword/dungeon.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { QUEST_ROCK_TYPES } from '#/bot/data/miningRocks.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import Tile from '#/bot/geometry/Tile.js';

const LOBSTER = 379;

describe('the blurite rock', () => {
    let tick = 0;
    let food = 0;
    let clicks: number[] = [];
    let retaliates: boolean[] = [];
    let oreAt = 0;
    let biteAt = -1;

    beforeEach(() => {
        tick = 0;
        food = 3;
        clicks = [];
        retaliates = [];
        biteAt = -1;
        const rock = new Loc({
            id: [...QUEST_ROCK_TYPES.Blurite][0], name: 'Rocks', tile: { x: 3049, z: 9566, level: 0 }, distance: 1, ops: ['Mine'], layer: 2, width: 1, length: 1
        } as never);
        spyOn(Game, 'tile').mockReturnValue(new Tile(3049, 9567, 0));
        spyOn(Game, 'setAutoRetaliate').mockImplementation(on => { retaliates.push(on); return true; });
        spyOn(Navigator, 'findPath').mockResolvedValue({ ok: true } as never);
        spyOn(reader, 'locs').mockReturnValue([rock.snap]);
        spyOn(Loc.prototype, 'interact').mockImplementation(() => { clicks.push(tick); return true; });
        spyOn(reader, 'inventory').mockImplementation(() => [
            ...Array.from({ length: food }, (_, slot) => ({ id: LOBSTER, name: 'Lobster', count: 1, slot, comId: 3214, ops: ['Eat'] })),
            ...(tick >= oreAt ? [{ id: KS_ID.BLURITE_ORE, name: 'Blurite ore', count: 1, slot: 20, comId: 3214, ops: [] }] : [])
        ]);
        spyOn(Execution, 'delayTicks').mockImplementation(async n => { tick += n; });
        spyOn(Sustain, 'run').mockImplementation(async () => { if (tick === biteAt) { food--; biteAt = -1; } });
    });

    afterEach(() => mock.restore());

    test('is clicked again after a bite, which drops the pick', async () => {
        biteAt = 3;
        oreAt = 8;
        expect(await mineBlurite(() => {})).toBe(true);
        expect(clicks).toEqual([0, 3]);
        expect(retaliates).toEqual([false, true]);
    });

    test('is clicked again when ten ticks bring no ore', async () => {
        oreAt = 15;
        expect(await mineBlurite(() => {})).toBe(true);
        expect(clicks).toEqual([0, 10]);
    });
});
