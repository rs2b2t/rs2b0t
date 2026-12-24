import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import type { QuestEngine } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { resolveLoopCadence } from '#/bot/api/bot/Bot.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { resolvePathFollowConfig } from '#/bot/event/webwalk/pathFollowPolicy.js';
import { SettingsBag, SettingsStore } from '#/bot/runtime/Settings.js';
import AIOQuester, { AIO_SETTINGS } from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { snapshotQuestConfig } from './questConfig.fixture.js';

let restore: () => void;
beforeEach(() => { restore = snapshotQuestConfig(); });
afterEach(() => restore());

test('its walks lose no tick at doors and stairs, and only while it runs', async () => {
    const login = spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    const bot = new AIOQuester();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag(SettingsStore.resolve('AIOQuester', AIO_SETTINGS));
    try {
        await bot.onStart();
        expect(resolvePathFollowConfig()).toMatchObject({ doorStepTicks: 0, stairsOnScene: true });
    } finally {
        await bot.onStop();
        bot.disposeSubscriptions();
        login.mockRestore();
    }
    expect(resolvePathFollowConfig()).toMatchObject({ doorStepTicks: 1, stairsOnScene: false });
});

test('the next step follows a finished one in the same tick, and any other after a tick', async () => {
    const ready = spyOn(Game, 'sceneReady').mockReturnValue(true);
    const bot = new AIOQuester();
    try {
        let done = true;
        bot['engine'] = { takeStepDone: () => done } as unknown as QuestEngine;
        expect(await bot.loop()).toBeLessThan(600);
        done = false;
        expect(await bot.loop()).toBeUndefined();
        expect(resolveLoopCadence(bot.loopDelay, bot.loopCadence)).toEqual({ kind: 'server-tick', ticks: 1 });
    } finally {
        ready.mockRestore();
    }
});
