import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { Execution } from '#/bot/api/execution/Execution.js';
import { resolvePathFollowConfig } from '#/bot/event/webwalk/pathFollowPolicy.js';
import { SettingsBag, SettingsStore } from '#/bot/runtime/Settings.js';
import AIOQuester, { AIO_SETTINGS } from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { snapshotQuestConfig } from './questConfig.fixture.js';

let restore: () => void;
beforeEach(() => { restore = snapshotQuestConfig(); });
afterEach(() => restore());

test('its walks go through a door on the frame it opens, and only while it runs', async () => {
    const login = spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    const bot = new AIOQuester();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag(SettingsStore.resolve('AIOQuester', AIO_SETTINGS));
    try {
        await bot.onStart();
        expect(resolvePathFollowConfig().doorStepTicks).toBe(0);
    } finally {
        await bot.onStop();
        bot.disposeSubscriptions();
        login.mockRestore();
    }
    expect(resolvePathFollowConfig().doorStepTicks).toBe(1);
});
