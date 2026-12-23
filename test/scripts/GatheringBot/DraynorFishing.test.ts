import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { resolveFishingLocation } from '#/bot/data/fishingLocations.js';
import { FISH_RECIPES, resolveFishMethod } from '#/bot/data/fishingMethods.js';
import { resolveCampRadius } from '#/bot/data/gatheringLocations.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import GatheringBot from '#/bot/scripts/GatheringBot/GatheringBot.js';
import { Gather } from '#/bot/scripts/GatheringBot/GatheringBotTasks.js';

afterEach(() => mock.restore());

test('Fisher leaves Draynor bank and nets a spot that only becomes visible near shore', async () => {
    let here = new Tile(3092, 3245);
    const shrimp = FISH_RECIPES.find(recipe => recipe.food === 'Shrimps')!;
    const camp = resolveFishingLocation(shrimp.location, here)!;
    const method = resolveFishMethod(shrimp.method);
    const bot = new GatheringBot();
    bot.bindLog(() => {});
    bot['fishing'] = true;
    bot['location'] = camp;
    bot['anchor'] = camp.spot;
    bot['leash'] = resolveCampRadius(camp.campRadius);
    bot['targetType'] = 'npc';
    bot['target'] = 'Fishing spot';
    bot['fishMethod'] = method;
    bot['action'] = method.op;
    bot['pairOp'] = method.pair;
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'animating').mockReturnValue(false);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(reader, 'inventory').mockReturnValue([{ slot: 0, id: 303, name: 'Small fishing net', count: 1, ops: [], comId: 0 }]);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    const npcs = spyOn(reader, 'npcs').mockReturnValue([]);
    const home = spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
        here = Tile.from(tile);
        return true;
    });
    const net = spyOn(Input, 'interactNpc').mockReturnValue(false);
    const task = new Gather(bot);
    for (let tick = 0; tick < 150; tick++) {
        expect(task.validate()).toBe(true);
        await task.execute();
    }
    expect(here, bot.stallDetails()).toEqual(new Tile(3086, 3231));
    expect(home).toHaveBeenCalledTimes(1);

    npcs.mockReturnValue([{
        index: 7, id: 316, name: 'Fishing spot', tile: new Tile(3085, 3231), distance: 1, ops: ['Net', 'Bait'],
        anim: -1, level: 0, size: 1, inCombat: false, health: 0, totalHealth: 0, faceEntity: -1
    }]);
    await task.execute();
    expect(net).toHaveBeenCalledWith(7, 1);
});
