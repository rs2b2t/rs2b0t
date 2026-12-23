import { expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import Tile from '#/bot/geometry/Tile.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import JiveCrafting from '#/bot/scripts/JiveCrafting/JiveCrafting.js';
import { CollisionFlag } from '#/client/dash3d/CollisionFlag.js';
import { stubProps } from '../../lib/stubSingletons.js';

test.each(['clear', 'blocked', 'stalled'])('Al Kharid bank return from the furnace (%s)', async mode => {
    const stand = new Tile(3269, 3167, 0);
    let here = new Tile(3274, 3184, 0);
    const inventory = Array.from({ length: 28 }, (_, slot) => ({
        slot, id: slot === 0 ? 1595 : 1673, name: slot === 0 ? 'Amulet mould' : 'Gold amulet', count: 1, comId: 3214, ops: []
    }));
    const calls: string[] = [];
    const restores = [
        stubProps(reader, {
            inventory: () => inventory, bankComId: () => -1, locs: () => [],
            worldTile: () => here,
            toLocal: (x, z) => ({ lx: x - 3224, lz: z - 3136 }),
            collisionFlags: (_, lz) => mode === 'blocked' && lz === 40 ? CollisionFlag.WALK_SCENERY : CollisionFlag._OPEN
        }),
        stubProps(Game, { ingame: () => true, sceneReady: () => true, tile: () => here }),
        stubProps(Skills, { level: () => 50, xp: () => 0 }),
        stubProps(ChatDialog, { canContinue: () => false }),
        stubProps(Execution, { delayUntil: async condition => condition(), delayTicks: async () => {} }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(DirectNavigator, { walkTo: async (tile, radius) => {
            calls.push('local');
            expect(tile).toEqual(stand);
            expect(radius).toBe(0);
            if (mode === 'stalled') return false;
            here = stand;
            return true;
        } }),
        stubProps(Traversal, { walkTo: async () => {
            calls.push('route');
            if (mode === 'clear') return false;
            here = stand;
            return true;
        } }),
        stubProps(Bank, { openBooth: async () => { calls.push('bank'); return false; } })
    ];
    try {
        const bot = new JiveCrafting();
        bot.settings = new SettingsBag({ product: 'Gold amulet' });
        bot.bindLog(() => {});
        await bot.onStart();
        await bot.loop();
        expect(calls).toEqual(mode === 'blocked' ? ['route', 'bank'] : mode === 'stalled' ? ['local', 'route', 'bank'] : ['local', 'bank']);
    } finally {
        for (const restore of restores.reverse()) restore();
    }
});
