import assert from 'node:assert/strict';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

GlobalRegistrator.register();
const directory = mkdtempSync(join(tmpdir(), 'rs2b0t-shared-vault-'));
const require = createRequire(import.meta.url);
const { sharedStorage } = require('../../desktop/shared-storage.cjs');
const store = sharedStorage(directory);
window.rs2b0tDesktopStorage = { ...store, subscribe() {} };
Object.defineProperty(globalThis, 'rs2b0tDesktopStorage', { configurable: true, value: window.rs2b0tDesktopStorage });
window.localStorage.setItem('rs2b0t:legacy:set:Fisher:fishMethod', 'Fly fishing');
window.localStorage.setItem('rs2b0t:legacy:selectedScript', 'Fisher');
window.localStorage.setItem('rs2b0t:shared:set:Miner:ore', 'Tin');
store.setItem('rs2b0t:shared:set:Miner:ore', 'Gold');
await import('../../src/bot/panel/desktopStorage.js');
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: window.localStorage });
const { ProfileVault } = await import('../../src/bot/multibox/ProfileVault.js');
const { SettingsStore } = await import('../../src/bot/runtime/Settings.js');
try {
    assert.equal(store.getItem('rs2b0t:legacy:set:Fisher:fishMethod'), 'Fly fishing');
    assert.equal(store.getItem('rs2b0t:legacy:selectedScript'), 'Fisher');
    assert.equal(store.getItem('rs2b0t:shared:set:Miner:ore'), 'Gold');
    SettingsStore.save('Miner', 'ore', 'Tin');
    store.setItem('rs2b0t:set:Miner:ore', 'Iron');
    assert.equal(SettingsStore.saved('Miner', 'ore'), 'Iron');
    assert.ok(Object.keys(localStorage).includes('rs2b0t:set:Miner:ore'));
    const browser = Reflect.get(window, 'happyDOM') as { setURL(url: string): void };
    browser.setURL('http://localhost:8081/bot.html?box=alice&world=1');
    SettingsStore.save('MarketMaker', 'blacklist', 'trade_troll');
    SettingsStore.save('Miner', 'ore', 'Coal');
    browser.setURL('http://localhost:8081/bot.html?box=alice&world=2');
    sessionStorage.clear();
    assert.equal(SettingsStore.saved('MarketMaker', 'blacklist'), 'trade_troll');
    assert.equal(SettingsStore.saved('Miner', 'ore'), 'Coal');
    SettingsStore.save('Miner', 'ore', 'Gold');
    browser.setURL('http://localhost:8081/bot.html?box=bob&world=2');
    assert.equal(SettingsStore.saved('Miner', 'ore'), undefined);
    browser.setURL('http://localhost:8081/bot.html?box=alice&world=1');
    assert.equal(SettingsStore.saved('Miner', 'ore'), 'Gold');
    SettingsStore.save('NatureCrafter', 'rune', 'Cosmic runes');
    sessionStorage.setItem('rs2b0t:alice:set:NatureCrafter:rune', 'Air runes');
    assert.equal(SettingsStore.saved('JiveRC', 'rune'), 'Cosmic runes');
    SettingsStore.save('JiveRC', 'rune', 'Nature runes');
    assert.equal(SettingsStore.saved('JiveRC', 'rune'), 'Nature runes');
    SettingsStore.clear('JiveRC', 'rune');
    assert.equal(SettingsStore.saved('JiveRC', 'rune'), undefined);
    assert.equal(SettingsStore.saved('NatureCrafter', 'rune'), undefined);
    const first = new ProfileVault();
    await first.setup('fixture-passphrase');
    const second = new ProfileVault();
    assert.equal(await second.unlock('fixture-passphrase'), true);
    await first.saveTabState(['Mining'], new Map(), 'Mining');
    await second.refresh();
    await second.saveTabState(['Fishing'], new Map(), 'Fishing');
    await first.refresh();
    assert.deepEqual(first.tabState().tabs.sort(), ['Fishing', 'Mining']);
    await first.unlock('fixture-passphrase');
    await first.saveTabState(['Fishing', 'Mining'], new Map(), 'Fishing');
    await second.unlock('fixture-passphrase');
    assert.deepEqual(second.tabState().tabs, ['Fishing', 'Mining']);
    await first.saveTabState(['Fishing'], new Map(), 'Fishing');
    await second.saveTabState(['Fishing', 'Mining', 'Woodcutting'], new Map(), 'Woodcutting');
    await first.refresh();
    assert.deepEqual(first.tabState().tabs, ['Fishing', 'Woodcutting']);
    await second.saveTabState(['Fishing', 'Woodcutting'], new Map(), 'Fishing');
    await first.saveTabState(['Fishing', 'Woodcutting', 'Local'], new Map());
    await second.refresh();
    assert.deepEqual(second.tabState(), { tabs: ['Fishing', 'Woodcutting', 'Local'], activeTab: 'Fishing' });
    await Promise.all([first.upsert({ username: 'first', password: 'one', world: 1 }), second.upsert({ username: 'second', password: 'two', world: 2 })]);
    const reopened = new ProfileVault();
    assert.equal(await reopened.unlock('fixture-passphrase'), true);
    assert.deepEqual(
        reopened
            .list()
            .map(p => p.username)
            .sort(),
        ['first', 'second']
    );
    await Promise.all([first.setWorld('first', 2), second.upsert({ username: 'first', password: 'updated' })]);
    await reopened.unlock('fixture-passphrase');
    assert.deepEqual(
        reopened.list().find(p => p.username === 'first'),
        { username: 'first', password: 'updated', world: 2, tab: 'Main' }
    );
    await second.refresh();
    assert.equal(second.list().find(p => p.username === 'first')?.password, 'updated');
    await Promise.all([first.assignGroup(['first'], 'Ores'), second.assignGroup(['second'], 'Logs')]);
    await reopened.refresh();
    const groups = reopened.adoptGroupState();
    assert.equal(groups.assignments.get('first'), 'Ores');
    assert.equal(groups.assignments.get('second'), 'Logs');
    await reopened.saveTabState(groups.tabs.filter(tab => tab !== 'Ores'), new Map(), 'Main');
    await first.refresh();
    assert.equal(first.list().find(p => p.username === 'first')?.tab, 'Main');
    assert.equal(first.list().find(p => p.username === 'second')?.tab, 'Logs');
    await second.assignGroup(['second'], 'Fleet');
    await first.saveActiveTab('Logs');
    assert.equal(await reopened.unlock('fixture-passphrase'), true);
    assert.deepEqual(reopened.snapshot(), { ...second.snapshot(), activeTab: 'Logs' });
    const profile = { username: 'fixture', password: 'fixture', tab: 'Old' };
    const backup = { profiles: [{ ...profile, tab: 'Fleet' }], tabs: ['Fleet'], activeTab: 'Fleet' };
    for (const importedTabs of [['Fleet'], ['Fleet', 'Old']]) {
        await first.replaceAll({ profiles: [profile], tabs: ['Work', 'Old'], activeTab: 'Old' });
        await second.refresh();
        const { tabs } = second.adoptGroupState();
        await first.replaceAll({ ...backup, tabs: importedTabs });
        await second.saveTabState(['Work'], new Map([[profile.username, 'Work']]), 'Work', { from: 'Old' }, tabs);
        assert.equal(await reopened.unlock('fixture-passphrase'), true);
        assert.deepEqual(reopened.snapshot(), backup);
    }
    first.reset();
    await second.refresh();
    assert.equal(second.status(), 'empty');
    const results = await Promise.allSettled([first.setup('one'), second.setup('two')]);
    assert.equal(results.filter(result => result.status === 'rejected').length, 1);
    const loser = results[0].status === 'rejected' ? first : second;
    assert.equal(loser.status(), 'locked');
    await assert.rejects(loser.setup('retry'), /Unlock the existing profiles first/);
    console.log('shared vault preserves concurrent account and world edits');
} finally {
    rmSync(directory, { recursive: true, force: true });
    await GlobalRegistrator.unregister();
}
