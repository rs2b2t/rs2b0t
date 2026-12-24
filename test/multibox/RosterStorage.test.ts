import { afterEach, beforeEach, expect, test } from 'bun:test';
import { readProfileScript, writeProfileScript, readScriptSettings, replaceScriptSettings, storedScripts } from '#/bot/multibox/RosterStorage.js';

const clearStorage = () => { localStorage.clear(); sessionStorage.clear(); };
beforeEach(clearStorage);
afterEach(clearStorage);

test('copy replaces one script, preserves other settings, and leaves independent values', () => {
    localStorage.setItem('rs2b0t:source:set:Miner:rock', 'iron');
    sessionStorage.setItem('rs2b0t:source:set:Miner:rock', 'coal');
    localStorage.setItem('rs2b0t:target:set:Miner:rock', 'copper');
    sessionStorage.setItem('rs2b0t:target:set:Miner:old', 'remove');
    localStorage.setItem('rs2b0t:target:set:Global:runAuto', 'false');
    localStorage.setItem('rs2b0t:target:set:MinerPlus:rock', 'gold');
    localStorage.setItem('rs2b0t:target:creds', 'private');
    writeProfileScript('target', 'NatureCrafter');
    const settings = readScriptSettings('source', 'Miner');
    replaceScriptSettings('target', 'Miner', settings);
    expect(readScriptSettings('target', 'Miner')).toEqual({ rock: 'coal' });
    expect(localStorage.getItem('rs2b0t:target:set:Miner:rock')).toBe('coal');
    expect(sessionStorage.getItem('rs2b0t:target:set:Miner:old')).toBeNull();
    expect(localStorage.getItem('rs2b0t:target:set:Global:runAuto')).toBe('false');
    expect(localStorage.getItem('rs2b0t:target:set:MinerPlus:rock')).toBe('gold');
    expect(localStorage.getItem('rs2b0t:target:creds')).toBe('private');
    expect(readProfileScript('target')).toBe('JiveRC');
    replaceScriptSettings('target', 'Miner', { rock: 'iron' });
    expect(readScriptSettings('source', 'Miner')).toEqual({ rock: 'coal' });
});

test('copying defaults clears stale destination overrides in both stores', () => {
    localStorage.setItem('rs2b0t:target:set:Miner:rock', 'coal');
    sessionStorage.setItem('rs2b0t:target:set:Miner:bank', 'false');
    replaceScriptSettings('target', 'Miner', readScriptSettings('source', 'Miner'));
    expect(readScriptSettings('target', 'Miner')).toEqual({});
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
});

test('script assignment persists without copying parameters and catalog excludes globals', () => {
    localStorage.setItem('rs2b0t:a:set:Miner:rock', 'iron');
    localStorage.setItem('rs2b0t:a:set:Global:runAuto', 'false');
    localStorage.setItem('rs2b0t:other:set:Fisher:fish', 'trout');
    writeProfileScript('a', 'NatureCrafter');
    expect(localStorage.getItem('rs2b0t:a:selectedScript')).toBe('JiveRC');
    expect(sessionStorage.getItem('rs2b0t:a:selectedScript')).toBe('JiveRC');
    expect(readScriptSettings('a', 'Miner')).toEqual({ rock: 'iron' });
    expect(storedScripts(['a'])).toEqual(['JiveRC', 'Miner']);
    expect(() => replaceScriptSettings('a', 'Global', {})).toThrow();
    expect(() => writeProfileScript('a', '')).toThrow();
});

test('discovering scripts for set keeps raw settings visible to the set:set profile', () => {
    localStorage.setItem('rs2b0t:set:set:set:Miner:rock', 'iron');
    sessionStorage.setItem('rs2b0t:set:set:Fisher:fish', 'trout');
    expect(readScriptSettings('set:set', 'Miner')).toEqual({ rock: 'iron' });
    expect(storedScripts(['set', 'set:set'])).toContain('Miner');
    expect(storedScripts(['set'])).toContain('Fisher');
    expect(storedScripts(['set'])).not.toContain('Miner');
});

test('desktop copying reads durable settings instead of stale session values', () => {
    const result = Bun.spawnSync(['bun', 'test/fixtures/roster-desktop-storage.ts'], { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe' });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout.toString())).toEqual({
        script: 'Miner', source: { rock: 'coal' }, target: { rock: 'coal' }, durable: 'coal', session: 'coal'
    });
});

for (const reserved of ['Global', 'MapPicker', 'Loadouts', 'PriceBooks']) test(`storage rejects reserved ${reserved} discovery and direct mutation`, () => {
    for (const store of [localStorage, sessionStorage]) {
        store.setItem(`rs2b0t:alice:set:${reserved}:value`, 'keep');
        store.setItem('rs2b0t:alice:selectedScript', reserved);
    }
    expect(storedScripts(['alice'])).toEqual([]);
    expect(() => writeProfileScript('alice', reserved)).toThrow();
    expect(() => readScriptSettings('alice', reserved)).toThrow();
    expect(() => replaceScriptSettings('alice', reserved, { value: 'overwrite' })).toThrow();
    for (const store of [localStorage, sessionStorage]) {
        expect(store.getItem(`rs2b0t:alice:set:${reserved}:value`)).toBe('keep');
        expect(store.getItem('rs2b0t:alice:selectedScript')).toBe(reserved);
    }
});

test('desktop roster opens and refreshes without enumerating shared storage for every setting', () => {
    const result = Bun.spawnSync(['bun', 'test/fixtures/roster-desktop-storage.ts', '--roster'], { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe' });
    expect(result.exitCode).toBe(0);
    const report = JSON.parse(result.stdout.toString().trim().split('\n').at(-1)!);
    expect(report.rows).toBe(12);
    expect(report.scripts).toEqual(['Fisher', 'JiveRC', 'Miner']);
    expect(report.labels).toEqual(['Miner', 'JiveRC', 'None', ...Array(9).fill('Miner')]);
    expect(report.openSelectionReads).toBe(1);
    expect(report.refreshSelectionReads).toBe(1);
    expect(report.updated).toBe(true);
    expect(report.openReads).toBeLessThan(100);
    expect(report.refreshReads).toBeLessThan(100);
});


test('unloaded NatureCrafter profiles copy inherited values into the JiveRC namespace', () => {
    localStorage.setItem('rs2b0t:source:selectedScript', 'NatureCrafter');
    localStorage.setItem('rs2b0t:source:set:NatureCrafter:rune', 'Nature runes');
    sessionStorage.setItem('rs2b0t:source:set:NatureCrafter:rune', 'Cosmic runes');
    sessionStorage.setItem('rs2b0t:source:set:NatureCrafter:partner', 'legacy runner');
    localStorage.setItem('rs2b0t:source:set:JiveRC:partner', 'current runner');
    const values = readScriptSettings('source', 'JiveRC');
    expect(values).toEqual({ rune: 'Cosmic runes', partner: 'current runner' });
    replaceScriptSettings('target', 'JiveRC', values);
    expect(readScriptSettings('target', 'JiveRC')).toEqual(values);
    expect(localStorage.getItem('rs2b0t:target:set:JiveRC:rune')).toBe('Cosmic runes');
    expect(readProfileScript('source')).toBe('JiveRC');
    expect(storedScripts(['source', 'target'])).toEqual(['JiveRC']);
    localStorage.setItem('rs2b0t:unselected:set:NatureCrafter:mode', 'Runner');
    expect(storedScripts(['unselected'])).toEqual(['JiveRC']);
});

test('replacing JiveRC defaults clears both namespaces without touching other scripts', () => {
    for (const storage of [localStorage, sessionStorage]) {
        storage.setItem('rs2b0t:target:set:NatureCrafter:rune', 'Cosmic runes');
        storage.setItem('rs2b0t:target:set:NatureCrafter:obsolete', 'old');
        storage.setItem('rs2b0t:target:set:JiveRC:partner', 'runner');
        storage.setItem('rs2b0t:target:set:Miner:rock', 'iron');
        storage.setItem('rs2b0t:target:set:Global:runAuto', 'false');
    }
    replaceScriptSettings('target', 'JiveRC', {});
    expect(readScriptSettings('target', 'JiveRC')).toEqual({});
    for (const storage of [localStorage, sessionStorage]) {
        expect(storage.getItem('rs2b0t:target:set:NatureCrafter:obsolete')).toBeNull();
        expect(storage.getItem('rs2b0t:target:set:Miner:rock')).toBe('iron');
        expect(storage.getItem('rs2b0t:target:set:Global:runAuto')).toBe('false');
    }
});

test('an unloaded KBD profile keeps its mage gear, loot and supply settings in JiveDragons', () => {
    const profile = 'alice';
    writeProfileScript(profile, 'JiveKBD');
    replaceScriptSettings(profile, 'JiveKBD', {
        combatStyle: 'mage', staff: 'Air battlestaff', spell: 'Fire Bolt', runesWithdraw: '250', runeBuffer: '0',
        safespot1: '1,2,0', safespot2: '3,4,0', bankTile: '5,6,0', dosesWithdraw: '3',
        loot: 'Dragon bones', foodWithdraw: '24', teleStock: '0', bankCommonJunk: 'false'
    });
    sessionStorage.setItem('rs2b0t:alice:set:JiveKBD:spell', 'Fire Blast');
    localStorage.setItem('rs2b0t:alice:set:JiveDragons:spell', 'Water Wave');
    localStorage.setItem('rs2b0t:alice:set:JiveDragons:combatStyle', 'range');
    localStorage.setItem('rs2b0t:alice:set:JiveDragons:loot', 'Blue dragonhide');

    expect(readScriptSettings(profile, 'JiveDragons')).toEqual({
        site: 'kbd-lair', kbd_combatStyle: 'mage', kbd_staff: 'Air battlestaff', kbd_spell: 'Fire Blast',
        kbd_runesWithdraw: '250', kbd_runeBuffer: '0', kbd_safespot1: '1,2,0', kbd_safespot2: '3,4,0',
        bankTile: '5,6,0', kbdAntipoison: '3', lootKbd: 'Dragon bones', foodWithdraw: '24', teleStock: '0',
        bankCommonJunk: 'false', spell: 'Water Wave', combatStyle: 'range', loot: 'Blue dragonhide'
    });
    expect(readProfileScript(profile)).toBe('JiveDragons');
    expect(storedScripts([profile])).toEqual(['JiveDragons']);
    for (const store of [localStorage, sessionStorage]) expect(store.getItem('rs2b0t:alice:selectedScript')).toBe('JiveDragons');
    replaceScriptSettings(profile, 'JiveDragons', { site: 'heroes-blue' });
    expect(readScriptSettings(profile, 'JiveDragons')).toEqual({ site: 'heroes-blue' });
});

test('legacy KBD settings on a profile that switched scripts leave the current dragon site alone', () => {
    localStorage.setItem('rs2b0t:bob:selectedScript', 'JiveKBD');
    sessionStorage.setItem('rs2b0t:bob:selectedScript', 'Miner');
    localStorage.setItem('rs2b0t:bob:set:JiveKBD:spell', 'Fire Strike');
    localStorage.setItem('rs2b0t:bob:set:JiveDragons:site', 'heroes-blue');
    expect(storedScripts(['bob'])).toEqual(['JiveDragons', 'Miner']);
    expect(readProfileScript('bob')).toBe('Miner');
    expect(readScriptSettings('bob', 'JiveDragons')).toEqual({ site: 'heroes-blue' });
});

test.each(['Green dragon', 'Red dragon'])('migrates a %s profile with Wilderness gear and routes', target => {
    writeProfileScript('alice', 'GreenDragon');
    replaceScriptSettings('alice', 'GreenDragon', { target, weapon: 'Dragon longsword', food: 'Shark', loot: 'Dragon bones', useCannon: 'true', anchorTile: '3011,3800,0' });
    expect(readProfileScript('alice')).toBe('JiveDragons');
    expect(readScriptSettings('alice', 'JiveDragons')).toMatchObject({
        site: target === 'Green dragon' ? 'wilderness-green' : 'wilderness-red', wild_weapon: 'Dragon longsword',
        food: 'Shark', wild_loot: 'Dragon bones', wild_useCannon: 'true', wild_anchorTile: '3011,3800,0'
    });
    expect(storedScripts(['alice'])).toEqual(['JiveDragons']);
});
