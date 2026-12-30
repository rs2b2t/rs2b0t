import { afterEach, expect, test } from 'bun:test';

import { AIO_SETTINGS, QUEST_OPTION_LABELS } from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { FOOD_OPTIONS } from '#/bot/api/combat/food.js';
import { QUEST_DEFS } from '#/bot/api/ai/quests/defs/index.js';
import { SettingsStore } from '#/bot/runtime/Settings.js';

afterEach(() => {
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

test('same-area quests are worked together only when a combination is ticked', () => {
    const { sameArea } = AIO_SETTINGS;
    expect(sameArea.label).toBe('Work same-area quests together');
    expect(sameArea.default).toEqual([]);
    expect(SettingsStore.resolve('AIOQuester', AIO_SETTINGS).sameArea).toEqual([]);
    SettingsStore.save('AIOQuester', 'sameArea', 'varrock, ardougne, no longer offered');
    expect(SettingsStore.resolve('AIOQuester', AIO_SETTINGS).sameArea).toEqual(['varrock', 'ardougne']);
});

test('a combination is shown by the names of its quests', () => {
    expect(AIO_SETTINGS.sameArea.optionLabels?.['ardougne-south']).toBe('Clock Tower + Tree Gnome Village');
    expect(AIO_SETTINGS.sameArea.optionLabels?.['ardougne-khazard']).toBe('Plague City + Fight Arena');
    expect(AIO_SETTINGS.sameArea.optionLabels?.['varrock-alkharid']).toBe("Gertrude's Cat + Goblin Diplomacy + Pirate's Treasure + Prince Ali Rescue");
    expect(AIO_SETTINGS.sameArea.optionLabels?.falador).toBe("Druidic Ritual + Black Knight's Fortress + Goblin Diplomacy + Witch's House");
    for (const id of AIO_SETTINGS.sameArea.options ?? []) {
        expect(AIO_SETTINGS.sameArea.optionLabels?.[id]).not.toContain('undefined');
    }
});

test('the food the engine provisions is a setting, and defaults to Lobster', () => {
    expect(AIO_SETTINGS.food.default).toBe('Lobster');
    expect(AIO_SETTINGS.food.options).toEqual(FOOD_OPTIONS);
});

test('a configured food is what gets withdrawn', () => {
    SettingsStore.save('AIOQuester', 'food', 'Shark');
    expect(SettingsStore.resolve('AIOQuester', AIO_SETTINGS).food).toBe('Shark');
});
