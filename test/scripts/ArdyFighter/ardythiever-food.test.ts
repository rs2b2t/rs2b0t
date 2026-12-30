import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Npc } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import * as CakeStall from '#/bot/api/thieving/CakeStall.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import ArdyThiever from '#/bot/scripts/ArdyThiever/ArdyThiever.js';

const man = new Tile(2614, 3318, 0);
const stall = new Tile(2668, 3312, 0);
const bank = new Tile(2655, 3286, 0);
let here: Tile;
let level: number;
let hp: number;
let pack: InvItemSnapshot[];
let actions: string[];
let bot: ArdyThiever;

beforeEach(async () => {
    here = man;
    level = 1;
    hp = 10;
    pack = [];
    actions = [];
    spyOn(reader, 'worldTile').mockImplementation(() => here);
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'npcs').mockImplementation(() => here.equals(man) ? [{ index: 1, id: 24, name: 'Man', anim: -1, level: 2, size: 1,
        tile: man, networkTile: man, distance: 1, ops: ['Pickpocket'], inCombat: false, health: 10, totalHealth: 10, faceEntity: -1 }] : []);
    spyOn(reader, 'groundItems').mockReturnValue([]);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'tick').mockReturnValue(100);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'thieving' ? level : 10);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Skills, 'effective').mockImplementation(() => hp);
    spyOn(Skills, 'hpFraction').mockImplementation(() => hp / 10);
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(Reachability, 'canReach').mockReturnValue(true);
    spyOn(Npc.prototype, 'interact').mockImplementation(action => { actions.push(action); return true; });
    spyOn(CakeStall, 'stealCakes').mockImplementation(async options => {
        actions.push('steal cakes');
        here = stall;
        pack = Array.from({ length: options.fillTo ?? 28 }, (_, slot) => ({ id: 1891, name: 'Cake', count: 1, slot, comId: 3214, ops: ['Eat'] }));
        return 'stocked';
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { here = Tile.from(tile); return true; });
    spyOn(Traversal, 'walkTo').mockImplementation(async tile => { here = Tile.from(tile); return true; });
    bot = new ArdyThiever();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag({ thieveTarget: 'Man', solveClues: false });
    await bot.onStart();
});

afterEach(() => { bot.disposeSubscriptions(); Sustain.set(null); mock.restore(); });

test('trains without food before level 5, steals cakes on unlock and returns to the Man', async () => {
    await bot.loop();
    expect(actions).toEqual(['Pickpocket']);
    level = 5;
    await bot.loop();
    expect(actions).toEqual(['Pickpocket', 'steal cakes']);
    await bot.loop();
    expect(here).toEqual(man);
    await bot.loop();
    expect(actions).toEqual(['Pickpocket', 'steal cakes', 'Pickpocket']);
});

test.each([man, stall])('a wounded thief at %s retreats and waits for regen before returning to the Man', async tile => {
    here = tile;
    if (here.equals(stall)) level = 5;
    hp = 2;
    spyOn(Bank, 'openBooth').mockResolvedValue(true);
    spyOn(Bank, 'items').mockReturnValue([]);
    spyOn(Bank, 'close').mockResolvedValue(true);
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
        expect(here).toEqual(bank);
        expect(condition()).toBe(false);
        hp = 6;
        return condition();
    });
    await bot.loop();
    expect(hp).toBe(6);
    expect(here).toEqual(man);
    expect(actions).toEqual([]);
});

test('a thief waits for a full chocolate slice heal before eating during a walk', async () => {
    pack = [{ id: 1895, name: 'Chocolate slice', count: 1, slot: 0, comId: 3214, ops: ['Eat'] }];
    spyOn(Skills, 'level').mockReturnValue(50);
    const eat = spyOn(InvItem.prototype, 'interact').mockReturnValue(true);
    hp = 46;
    await Sustain.run();
    expect(eat).not.toHaveBeenCalled();
    hp = 45;
    await Sustain.run();
    expect(eat).toHaveBeenCalledWith('Eat');
});
