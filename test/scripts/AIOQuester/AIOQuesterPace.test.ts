import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { Execution } from '#/bot/api/execution/Execution.js';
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
