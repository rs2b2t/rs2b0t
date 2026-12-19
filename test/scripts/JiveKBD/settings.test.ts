import { expect, test } from 'bun:test';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';
import { DROP_DB } from '#/bot/data/dropdb.js';
import { SETTINGS } from '#/bot/scripts/JiveDragons/JiveDragons.js';
import '#/bot/scripts/index.js';

test('the script library offers KBD as a JiveDragons site', () => {
    expect(ScriptRegistry.get('JiveKBD')).toBeUndefined();
    expect(SETTINGS.site.options).toContain('kbd-lair');
    expect(SETTINGS.kbd_combatStyle.options).toEqual(['mage', 'melee']);
    expect(SETTINGS.kbd_combatStyle.default).toBe('mage');
    expect(SETTINGS.lootKbd.default).toEqual(DROP_DB['King black dragon']);
    expect(SETTINGS.kbdAntipoison.min).toBe(1);
    expect(SETTINGS.kbdAntipoison.default).toBe(1);
});
