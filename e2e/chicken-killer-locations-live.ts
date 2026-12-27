/**
 * ChickenKiller locations + default feather loot live proof.
 *
 * Teleports to every MonsterMap chicken anchor and checks at least one Chicken
 * is in the 12-tile leash, then runs ChickenKiller with default loot at
 * Lumbridge East Farm and proves feathers are looted and bones buried.
 *
 *   ENGINE_DIR=/home/shonc/rs2bot/Server/engine bun e2e/chicken-killer-locations-live.ts
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { deployIsolatedClient, launchBrowser, logout, setSettings, stopScript } from './lib/harness.js';
import { clearChatDialogs, mainlandAccount, maxmeAndClearDialogs, startScript, teleTo } from './tutorial/harness.js';
import { CHICKEN_LOCATIONS } from '../src/bot/data/chickenLocations.js';

type Api = {
    __rs2b0t: {
        Inventory: { count(name: string): number };
    };
    rs2b0t: {
        reader: {
            worldTile(): { x: number; z: number; level: number } | null;
            npcs(): { name: string | null; tile: { x: number; z: number; level: number } }[];
        };
        runner: {
            state: string;
            bot?: { status?: string };
            ctx: { log: { msg: string }[] } | null;
        };
    };
};

const base = process.env.BASE ?? 'http://localhost:8888';
const tag = `ckloc-${Date.now().toString(36).slice(-5)}`;
const directory = `out/e2e/${tag}`;
const client = deployIsolatedClient(tag);
const browser = await launchBrowser();
const page = await browser.newPage();
const anchors: Array<{ name: string; near: number; expected: number }> = [];

try {
    page.on('pageerror', error => console.log(`pageerror: ${error}`));
    await mainlandAccount(page, base, `ck${Date.now().toString(36).slice(-5)}`, client.page);
    await maxmeAndClearDialogs(page);

    for (const location of CHICKEN_LOCATIONS) {
        assert(await teleTo(page, location.anchor, 0, 30_000), `teleport to ${location.name}`);
        let near = 0;
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline) {
            near = await page.evaluate(anchor => {
                const g = globalThis as never as Api;
                const me = g.rs2b0t.reader.worldTile();
                return g.rs2b0t.reader.npcs().filter(npc => {
                    if (npc.name !== 'Chicken' || !me) return false;
                    return Math.max(Math.abs(npc.tile.x - anchor.x), Math.abs(npc.tile.z - anchor.z)) <= 12
                        && npc.tile.level === anchor.level;
                }).length;
            }, { x: location.anchor.x, z: location.anchor.z, level: location.anchor.level });
            if (near > 0) break;
            await page.waitForTimeout(400);
        }
        anchors.push({ name: location.name, near, expected: location.spawnCount });
        console.log(`anchor ${location.name}: ${near}/${location.spawnCount} chicken(s) in leash`);
        assert(near > 0, `${location.name} anchor has no Chicken within the 12-tile leash`);
    }

    const lumbridgeEast = CHICKEN_LOCATIONS.find(location => location.name === 'Lumbridge East Farm');
    assert(lumbridgeEast, 'Lumbridge East Farm fixture');
    assert(await teleTo(page, lumbridgeEast.anchor, 0, 30_000), 'teleport to Lumbridge East Farm');
    await clearChatDialogs(page, 'pre-start dialogs');
    await setSettings(page, 'ChickenKiller', {
        location: 'Auto',
        leashRadius: 12,
        fightHpGate: 45,
        restUntilHp: 70,
        buryBones: true,
        bankStrategy: 'Off',
        combatStyle: 'melee',
        meleeStyle: 'strength'
    });
    await startScript(page, 'ChickenKiller');

    const runningDeadline = Date.now() + 60_000;
    let running = false;
    while (Date.now() < runningDeadline) {
        const state = await page.evaluate(() => (globalThis as never as Api).rs2b0t.runner.state);
        if (state === 'running') {
            running = true;
            break;
        }
        if (state === 'stopped' || state === 'finished') throw new Error(`ChickenKiller ended early: ${state}`);
        await page.waitForTimeout(250);
    }
    assert(running, 'ChickenKiller entered running');

    const huntDeadline = Date.now() + 180_000;
    let final = { feathers: 0, buried: 0, kills: 0, logs: [] as string[], state: '' };
    while (Date.now() < huntDeadline) {
        final = await page.evaluate(() => {
            const g = globalThis as never as Api;
            const logs = g.rs2b0t.runner.ctx?.log.slice(-80).map(entry => entry.msg) ?? [];
            return {
                feathers: g.__rs2b0t.Inventory.count('Feather'),
                buried: logs.filter(line => /buried bones/i.test(line)).length,
                kills: logs.filter(line => /Chicken killed/i.test(line)).length,
                logs,
                state: g.rs2b0t.runner.state
            };
        });
        if (final.state === 'stopped' || final.state === 'finished') break;
        if (final.feathers > 0 && final.buried >= 1) break;
        await page.waitForTimeout(500);
    }
    console.log('hunt', JSON.stringify({ feathers: final.feathers, buried: final.buried, kills: final.kills, state: final.state }));
    console.log(final.logs.slice(-20).map(line => `  ${line}`).join('\n'));
    assert(final.state === 'running', `ChickenKiller stayed running (${final.state})`);
    assert(final.logs.some(line => line.includes('chicken hotspot: Lumbridge East Farm')), 'Auto selected Lumbridge East Farm');
    assert(final.feathers > 0, 'default loot picked up Feather');
    assert(final.logs.some(line => /looted feather/i.test(line)), 'logged looted Feather');
    assert(final.buried >= 1, 'buried a chicken bone');

    await mkdir(directory, { recursive: true });
    await page.screenshot({ path: `${directory}/chicken-killer-locations.png` });
    await writeFile(`${directory}/evidence.json`, JSON.stringify({
        status: 'pass',
        anchors,
        lumbridgeEast: {
            location: 'Auto',
            actual: 'Lumbridge East Farm',
            feathers: final.feathers,
            buried: final.buried,
            kills: final.kills,
            logs: final.logs.slice(-25)
        }
    }, null, 2) + '\n');
    console.log('PASS', JSON.stringify({ anchors: anchors.length, feathers: final.feathers, buried: final.buried, kills: final.kills }));
} finally {
    await stopScript(page).catch(() => undefined);
    await logout(page).catch(() => undefined);
    await browser.close();
    client.cleanup();
}
