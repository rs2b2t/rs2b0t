import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import AIOQuester, { AIO_SETTINGS, QUEST_OPTION_LABELS } from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { QuestPreparation } from '#/bot/scripts/AIOQuester/preparationRuntime.js';
import { FOOD_OPTIONS } from '#/bot/api/combat/food.js';
import { QUEST_DEFS } from '#/bot/api/ai/quests/defs/index.js';
import { SettingsBag, SettingsStore } from '#/bot/runtime/Settings.js';

afterEach(() => {
    mock.restore();
    sessionStorage.clear();
    localStorage.clear();
});

test('AIO quest options keep stable IDs but display canonical quest names', () => {
    const ids = QUEST_DEFS.map(def => def.record.id);
    expect([...(AIO_SETTINGS.quests.options ?? [])].sort()).toEqual([...ids].sort());
    expect(QUEST_OPTION_LABELS).toEqual(Object.fromEntries(
        QUEST_DEFS.map(def => [def.record.id, def.record.name])
    ));
    expect(AIO_SETTINGS.quests.optionLabels).toBe(QUEST_OPTION_LABELS);
});

test('the quest picker lists every quest alphabetically by name, not in run order', () => {
    const names = (AIO_SETTINGS.quests.options ?? []).map(id => QUEST_OPTION_LABELS[id]);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(names[0]).toBe('Big Chompy Bird Hunting');
    expect(QUEST_DEFS[0].record.name).not.toBe(names[0]);
});

test('canonical labels do not migrate or invalidate existing stored quest IDs', () => {
    SettingsStore.save('AIOQuester', 'quests', 'cook, sheep');
    expect(SettingsStore.resolve('AIOQuester', AIO_SETTINGS).quests).toEqual(['cook', 'sheep']);
});

test('the food the engine provisions is a setting, and defaults to Lobster', () => {
    expect(AIO_SETTINGS.food.default).toBe('Lobster');
    expect(AIO_SETTINGS.food.options).toEqual(FOOD_OPTIONS);
});

test('a configured food is what gets withdrawn', () => {
    SettingsStore.save('AIOQuester', 'food', 'Shark');
    expect(SettingsStore.resolve('AIOQuester', AIO_SETTINGS).food).toBe('Shark');
});

test.each([{}, { wildernessAgility: true }])('Agility goes to the Wilderness only when that is switched on, and resting courses are remembered: %j', async settings => {
    const bot = new AIOQuester();
    bot.settings = new SettingsBag({ ...SettingsStore.resolve('AIOQuester', AIO_SETTINGS), ...settings });
    bot.bindLog(() => {});
    spyOn(QuestPreparation.prototype, 'tick').mockResolvedValue('ready');
    const prepare = async () => {
        bot['preparation'] = null;
        await bot.prepare({ skills: [{ skill: 'agility', level: 56 }] });
        return bot['preparation']! as QuestPreparation;
    };
    const first = await prepare();
    expect(first['options'].wilderness).toBe('wildernessAgility' in settings);
    expect((await prepare())['memory']).toBe(first['memory']);
});
