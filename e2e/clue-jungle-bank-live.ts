import assert from 'node:assert/strict';
import { cheatQuiet, deployIsolatedClient, launchBrowser, logBotConsole, logout, setSettings, stopScript } from './lib/harness.js';
import { clearChatDialogs, mainlandAccount, relog, seedItemsToBank, startScript } from './tutorial/harness.js';
import { setQuestStats } from './lib/questHarness.js';

type Api = {
    __rs2b0t: {
        Inventory: { items(): { id: number; name: string; count: number }[]; count(name: string): number };
        Bank: { isOpen(): boolean };
        Quests: { status(name: string): string };
        reader: { worldTile(): { x: number; z: number; level: number } | null };
    };
    rs2b0t: { runner: { state: string; ctx?: { log: { msg: string }[] } } };
};

const tag = `jcb${Date.now().toString(36).slice(-6)}`;
const client = deployIsolatedClient(tag);
const browser = await launchBrowser({ swiftshader: true });
const page = await browser.newPage();
logBotConsole(page, Date.now());
const snapshot = () => page.evaluate(() => {
    const g = globalThis as never as Api;
    return { tile: g.__rs2b0t.reader.worldTile(), pack: g.__rs2b0t.Inventory.items().map(({ id, name, count }) => ({ id, name, count })),
        bankOpen: g.__rs2b0t.Bank.isOpen(), state: g.rs2b0t.runner.state,
        logs: g.rs2b0t.runner.ctx?.log.map(line => line.msg) ?? [] };
});
let progress: ReturnType<typeof setInterval> | undefined;
try {
    await mainlandAccount(page, 'http://localhost:8890', tag, client.page);
    await setQuestStats(page, 70);
    for (const command of ['setstat fletching 69', 'setvar zanaris 6', 'setvar legendsquest 75', '~clearinv']) {
        assert(await cheatQuiet(page, command), command);
    }
    await clearChatDialogs(page);
    await relog(page, tag);
    const quests = await page.evaluate(() => {
        const { Quests } = (globalThis as never as Api).__rs2b0t;
        return ['Lost City', 'Legends Quest'].map(name => Quests.status(name));
    });
    assert.deepEqual(quests, ['complete', 'complete']);
    await seedItemsToBank(page, [
        ...['Air', 'Earth', 'Fire', 'Law', 'Water'].map(name => ({ debugName: `${name.toLowerCase()}rune`, displayName: `${name} rune`, qty: 500 })),
        { debugName: 'coins', displayName: 'Coins', qty: 1_000_000 },
        { debugName: 'shark', displayName: 'Shark', qty: 50 },
        { debugName: '4dose2antipoison', displayName: 'Superantipoison(4)', qty: 2 },
        { debugName: 'dragon_dagger_p', displayName: 'Dragon dagger(p)', qty: 1 },
        { debugName: 'spade', displayName: 'Spade', qty: 1 },
        { debugName: 'trail_sextant', displayName: 'Sextant', qty: 1 },
        { debugName: 'trail_watch', displayName: 'Watch', qty: 1 },
        { debugName: 'trail_chart', displayName: 'Chart', qty: 1 },
        { debugName: 'machette', displayName: 'Machete', qty: 1 },
        { debugName: 'rune_axe', displayName: 'Rune axe', qty: 1 },
        { debugName: 'trail_clue_hard_sextant019', displayName: 'Clue scroll', qty: 1 }
    ], { x: 3094, z: 3489, level: 0 });
    await setSettings(page, 'AccountLeveler', { mode: 'Train skills', targetLevel: 70, supplySeers: false, wilderness: true });
    await startScript(page, 'AccountLeveler');
    progress = setInterval(() => void snapshot().then(state => console.log('PROGRESS', JSON.stringify({ ...state, logs: state.logs.slice(-12) }))), 15_000);
    await page.waitForFunction(() => {
        const g = globalThis as never as Api;
        const pack = g.__rs2b0t.Inventory;
        return !g.__rs2b0t.Bank.isOpen() && pack.count('Shark') >= 15 && pack.count('Machete') === 1 &&
            pack.count('Rune axe') === 1 && pack.count('Law rune') > 0 &&
            g.rs2b0t.runner.ctx?.log.some(line => line.msg.includes('Solving banked clue #3536'));
    }, undefined, { timeout: 240_000 });
    const prepared = await snapshot();
    assert(prepared.pack.some(item => item.id === 2448), 'antipoison packed');
    assert.equal(prepared.pack.filter(item => item.name.endsWith(' rune')).length, 4);
    await page.waitForFunction(() => {
        const g = globalThis as never as Api;
        const tile = g.__rs2b0t.reader.worldTile();
        return tile && Math.max(Math.abs(tile.x - 3094), Math.abs(tile.z - 3489)) > 20;
    }, undefined, { timeout: 90_000 });
    const travelling = await snapshot();
    assert(!travelling.logs.some(line => line.includes('Deferring banked clue')));
    const proof = { result: 'PASS', account: tag, prepared, travelling };
    await Bun.write('out/clue-jungle-bank-live.json', JSON.stringify(proof, null, 2));
    console.log('PASS', JSON.stringify(proof));
} catch (error) {
    console.log('FAILURE STATE', JSON.stringify(await snapshot().catch(() => null)));
    throw error;
} finally {
    clearInterval(progress);
    await stopScript(page).catch(() => undefined);
    await logout(page).catch(() => false);
    await browser.close();
    client.cleanup();
}
