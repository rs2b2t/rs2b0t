import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { QuestEngine } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { MonkeyMadnessConfig } from '#/bot/api/ai/quests/defs/monkeymadness/config.js';
import AIOQuester, { AIO_SETTINGS } from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { SettingsBag, SettingsStore } from '#/bot/runtime/Settings.js';
import { renderControl } from '#/bot/panel/paramControls.js';
import { snapshotQuestConfig } from './questConfig.fixture.js';

let restore: () => void;
beforeEach(() => {
    restore = snapshotQuestConfig();
});

afterEach(() => {
    restore();
    sessionStorage.clear();
    localStorage.clear();
});

test('watchdog evidence identifies the active quest, last stage and step', async () => {
    const bot = new AIOQuester();
    const login = spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    const progress = spyOn(QuestEngine.prototype, 'coordinationProgress').mockReturnValue(new Map([['legends', { stage: 15 }]]));
    try {
        await bot.onStart();
        bot.noteState([], 'legends', 'climb down the winch', 8, 0);
        expect(bot.failureEvidence()).toMatchObject({ quest: 'legends', stage: 15, step: 'climb down the winch', noProgress: 8 });
        bot.noteState([], null, 'checking the queue', 0, 0);
        expect(bot.failureEvidence()).toMatchObject({ quest: null, stage: null });
    } finally {
        await bot.onStop();
        bot.disposeSubscriptions();
        progress.mockRestore();
        login.mockRestore();
    }
});

test.each([
    ['cook, sheep', ['cook', 'sheep']],
    ['+cook, -sheep', ['cook']],
    ['-cook, -sheep', []],
    ['+missing, -removed', []]
])('saved quest choices %s produce the same run queue after reload', async (raw, expected) => {
    SettingsStore.save('AIOQuester', 'quests', raw);
    sessionStorage.clear();
    const login = spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    const bot = new AIOQuester();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag(SettingsStore.resolve('AIOQuester', AIO_SETTINGS));
    try {
        await bot.onStart();
        expect([...bot.pickedIds()].sort()).toEqual(expected);
    } finally {
        await bot.onStop();
        bot.disposeSubscriptions();
        login.mockRestore();
    }
});

test('an unchanged legacy empty selection still runs every implemented quest', async () => {
    const login = spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    const bot = new AIOQuester();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag(SettingsStore.resolve('AIOQuester', AIO_SETTINGS));
    try {
        await bot.onStart();
        expect([...bot.pickedIds()].sort()).toEqual([...(AIO_SETTINGS.quests.options ?? [])].sort());
    } finally {
        await bot.onStop();
        bot.disposeSubscriptions();
        login.mockRestore();
    }
});

test.each([
    { saved: '', training: 'Leave it' },
    { saved: 'Strength and Hitpoints', training: 'Strength and Hitpoints' }
])('with "$saved" saved, a run settles on "$training" with Daero', async ({ saved, training }) => {
    SettingsStore.save('AIOQuester', 'daeroTraining', saved);
    MonkeyMadnessConfig.training = 'Attack and Defence';
    const login = spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    const bot = new AIOQuester();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag(SettingsStore.resolve('AIOQuester', AIO_SETTINGS));
    try {
        await bot.onStart();
        expect<string>(MonkeyMadnessConfig.training).toBe(training);
    } finally {
        await bot.onStop();
        bot.disposeSubscriptions();
        login.mockRestore();
    }
});

test('the real quest selector marks only online authoritative completed quest rows', () => {
    const login = spyOn(reader, 'ingame').mockReturnValue(true);
    const quests = spyOn(reader, 'questStatuses').mockReturnValue([
        { comId: 1, name: "Cook's Assistant", colour: 0x00f800 },
        { comId: 2, name: 'Sheep Shearer', colour: 0xf8f800 }
    ]);
    const refreshers: Array<() => void> = [];
    try {
        const host = renderControl(AIO_SETTINGS.quests, 'sheep', () => {}, {
            disabled: false,
            registerRefresh: refresh => refreshers.push(refresh)
        });
        const complete = () => Array.from(host.querySelectorAll('.is-complete')).map(row => row.querySelector('.rs2b0t-param-choice-name')?.textContent);
        expect(complete()).toEqual(["Cook's Assistant"]);
        login.mockReturnValue(false);
        refreshers.forEach(refresh => refresh());
        expect(complete()).toEqual([]);
        login.mockReturnValue(true);
        quests.mockReturnValue([]);
        refreshers.forEach(refresh => refresh());
        expect(complete()).toEqual([]);
        quests.mockReturnValue([{ comId: 2, name: 'Sheep Shearer', colour: 0x00f800 }]);
        refreshers.forEach(refresh => refresh());
        expect(complete()).toEqual(['Sheep Shearer']);
    } finally {
        login.mockRestore();
        quests.mockRestore();
    }
});
