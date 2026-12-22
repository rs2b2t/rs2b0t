import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Input } from '#/bot/input/Input.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import JiveDemons from '#/bot/scripts/JiveDemons/JiveDemons.js';
import { TAVERLEY_BLACK_DEMON } from '#/bot/scripts/JiveDemons/sites.js';

afterEach(() => mock.restore());

test('making room for loot never drops a stack of food notes', async () => {
    const bot = new JiveDemons();
    const tile = TAVERLEY_BLACK_DEMON.safespots[0];
    bot.settings = new SettingsBag({ food: 'Lobster', loot: ['Rune chainbody'] });
    bot.bindLog(() => {});
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue(tile);
    spyOn(Skills, 'hpFraction').mockReturnValue(1);
    spyOn(Skills, 'effective').mockReturnValue(99);
    spyOn(Skills, 'level').mockReturnValue(99);
    spyOn(Sustain, 'set').mockImplementation(() => {});
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'inventory').mockReturnValue(Array.from({ length: 28 }, (_, slot) => ({
        id: slot ? 379 : 380, name: 'Lobster', noted: slot === 0, count: slot ? 1 : 500, slot, comId: 3214, ops: ['Drop']
    })));
    spyOn(reader, 'groundItems').mockReturnValue([{ id: 1113, name: 'Rune chainbody', count: 1, tile, distance: 0, ops: ['Take'] }]);
    const drop = spyOn(Input, 'heldOp').mockReturnValue(true);
    try {
        await bot.onStart();
        const task = bot['tasks'].find(t => t.constructor.name === 'FreeSlot')!;
        expect(task.validate()).toBe(true);
        await task.execute();
        expect(drop.mock.calls[0]?.[0]).toBe(379);
    } finally {
        bot.disposeSubscriptions();
    }
});
