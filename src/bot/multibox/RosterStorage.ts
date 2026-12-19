import { sharedWildernessSettings, wildernessSettings } from '../scripts/JiveDragons/wildernessSettings.js';
import { isRosterScript } from './RosterTypes.js';
import { boxKey, boxKeyTail, clearBoxItem, profileStorageKeys, readBoxItem } from '../runtime/box.js';
import { desktopStorage, storeKeys } from '../runtime/desktopStorage.js';

const kbdSettings = new Map([
    ['combatStyle', 'kbd_combatStyle'], ['staff', 'kbd_staff'], ['spell', 'kbd_spell'],
    ['runesWithdraw', 'kbd_runesWithdraw'], ['runeBuffer', 'kbd_runeBuffer'],
    ['safespot1', 'kbd_safespot1'], ['safespot2', 'kbd_safespot2'],
    ['loot', 'lootKbd'], ['dosesWithdraw', 'kbdAntipoison']
]);

function canonicalScript(script: string): string {
    return script === 'NatureCrafter' ? 'JiveRC' : script;
}

function requireScript(script: string): string {
    if (!isRosterScript(script)) throw new Error('Choose a script.');
    return canonicalScript(script);
}

function stores(): Storage[] {
    return [localStorage, sessionStorage];
}

function keys(id: string): string[] {
    const saved = stores().flatMap(store => profileStorageKeys(store, id));
    return [...new Set(saved)];
}

export function readProfileScript(username: string): string {
    const selected = readBoxItem('selectedScript', username) ?? '';
    if (selected !== 'JiveKBD' && selected !== 'GreenDragon') return canonicalScript(selected);
    const legacy = savedSettings(username, selected);
    const converted = selected === 'GreenDragon'
        ? wildernessSettings({ bankTile: '3094,3493,0', ...legacy }, legacy.target === 'Red dragon' ? 'wilderness-red' : 'wilderness-green')
        : { ...Object.fromEntries(Object.entries(legacy).map(([key, value]) => [kbdSettings.get(key) ?? key, value])), site: 'kbd-lair', kbd_combatStyle: 'mage' };
    const selectionKey = boxKey('selectedScript', username);
    const targets = stores().filter(store => {
        const saved = store.getItem(selectionKey);
        return saved === null || saved === selected;
    });
    const previous = selected === 'GreenDragon' ? scriptEntries(username, 'JiveDragons') : [];
    for (const store of targets) {
        for (const { suffix, setting } of previous) {
            if (setting.startsWith('wild_') || sharedWildernessSettings.has(setting)) clearBoxItem(store, suffix, username);
        }
        for (const [key, value] of Object.entries(converted)) {
            store.setItem(boxKey('set:JiveDragons:' + key, username), value);
        }
    }
    for (const store of targets) store.setItem(selectionKey, 'JiveDragons');
    return 'JiveDragons';
}

export function readProfileScripts(usernames: string[]): Map<string, string> {
    if (!usernames.length) return new Map();
    if (!desktopStorage?.getItems) return new Map(usernames.map(name => [name, readProfileScript(name)]));
    const values = desktopStorage.getItems(usernames.map(name => boxKey('selectedScript', name)));
    return new Map(usernames.map((name, i) => [name, canonicalScript(values[i] ?? '')]));
}

export function writeProfileScript(username: string, script: string): void {
    script = requireScript(script);
    for (const store of stores()) store.setItem(boxKey('selectedScript', username), script);
}

function scriptEntries(username: string, script: string) {
    const names = script === 'JiveRC' ? ['NatureCrafter', script] : [script];
    const saved = keys(username);
    const entries = [];
    for (const name of names) {
        const prefix = `set:${name}:`;
        for (const key of saved) {
            const setting = boxKeyTail(key, prefix, username);
            if (setting !== null) entries.push({ suffix: `set:${name}:${setting}`, setting });
        }
    }
    return entries;
}

function savedSettings(username: string, script: string): Record<string, string> {
    return Object.fromEntries(scriptEntries(username, script).flatMap(({ suffix, setting }) => {
        const value = readBoxItem(suffix, username);
        return value === null ? [] : [[setting, value]];
    }));
}

export function readScriptSettings(username: string, script: string): Record<string, string> {
    script = requireScript(script);
    if (script === 'JiveDragons') readProfileScript(username);
    return savedSettings(username, script);
}

export function replaceScriptSettings(username: string, script: string, values: Record<string, string>): void {
    script = requireScript(script);
    if (script === 'JiveDragons') readProfileScript(username);
    const previous = scriptEntries(username, script);
    for (const store of stores()) {
        for (const { suffix } of previous) clearBoxItem(store, suffix, username);
        for (const [key, value] of Object.entries(values)) store.setItem(boxKey(`set:${script}:${key}`, username), value);
    }
}

export function storedScripts(usernames: string[], selections = readProfileScripts(usernames)): string[] {
    const scripts = new Set(selections.values());
    for (const store of stores()) {
        const saved = storeKeys(store);
        for (const username of usernames) {
            for (const key of profileStorageKeys(store, username, saved)) {
                const suffix = boxKeyTail(key, 'set:', username);
                if (suffix === null) continue;
                const end = suffix.indexOf(':');
                if (end > 0) {
                    const name = suffix.slice(0, end);
                    scripts.add(name === 'JiveKBD' || name === 'GreenDragon' ? 'JiveDragons' : canonicalScript(name));
                }
            }
        }
    }
    return [...scripts].filter(isRosterScript).sort();
}
