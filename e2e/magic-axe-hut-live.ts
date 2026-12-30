/**
 * MagicAxeHut live proof.
 *
 * Starts in East Ardougne with only a rune scimitar equipped, lobsters and
 * potions banked, then runs the real script for 15 minutes. Proves the script
 * provisions from the bank, travels to the hut, and sustains combatXP.
 *
 *   HEADED=1 ENGINE_DIR=/home/shonc/rs2bot/Server/engine MINUTES=15 bun e2e/magic-axe-hut-live.ts
 */
import assert from 'node:assert/strict';
import { cheatQuiet, deployIsolatedClient, launchBrowser, logout, positionalArgs, setSettings } from './lib/harness.js';
import { clearChatDialogs, mainlandAccount, maxmeAndClearDialogs, seedItemsToBank, startScript, teleTo } from './tutorial/harness.js';

const args = positionalArgs(process.argv.slice(2), 'http://localhost:8888');
const base = args[0];
const user = args[1] ?? `mah${Date.now().toString(36).slice(-5)}`;
const RUN_MS = Number(process.env.MINUTES ?? 15) * 60_000;

const ARDOUGNE_EAST = { x: 2655, z: 3283, level: 0 };

interface Api {
    __rs2b0t: {
        Equipment: { equip(name: string): Promise<boolean>; items(): Array<{ name: string | null }> };
        Skills: { xp(name: string): number; level(name: string): number; effective(name: string): number };
        Game: { tile(): { x: number; z: number; level: number } | null };
        reader: { npcs(): Array<{ name: string | null; id: number }> };
    };
    rs2b0t: {
        runner: { state: string; ctx: { log: { msg: string }[] } | null };
    };
}

async function snap(page: import('playwright-core').Page) {
    return page.evaluate(() => {
        const g = globalThis as never as Api;
        const tile = g.__rs2b0t.Game.tile();
        return {
            state: g.rs2b0t.runner.state,
            tile,
            logs: (g.rs2b0t.runner.ctx?.log ?? []).map(entry => entry.msg),
            attack: g.__rs2b0t.Skills.xp('attack'),
            strength: g.__rs2b0t.Skills.xp('strength'),
            defence: g.__rs2b0t.Skills.xp('defence'),
            hp: g.__rs2b0t.Skills.xp('hitpoints'),
            equipped: g.__rs2b0t.Equipment.items().map(item => item.name)
        };
    });
}

const client = deployIsolatedClient(`mah${Date.now().toString(36).slice(-6)}`);
const browser = await launchBrowser();
const page = await browser.newPage();
try {
    page.on('pageerror', error => console.log(`pageerror: ${error}`));
    await mainlandAccount(page, base, user, client.page);
    await maxmeAndClearDialogs(page);
    await seedItemsToBank(page, [
        { debugName: 'lobster', displayName: 'Lobster', qty: 200 },
        { debugName: '4dose2attack', displayName: 'Super attack(4)', qty: 20 },
        { debugName: '4dose2strength', displayName: 'Super strength(4)', qty: 20 },
        { debugName: '4doseprayerrestore', displayName: 'Prayer potion(4)', qty: 20 },
        { debugName: 'lockpick', displayName: 'Lockpick', qty: 1 }
    ], ARDOUGNE_EAST);
    assert(await teleTo(page, ARDOUGNE_EAST, 4, 25_000), 'teleport to East Ardougne');
    // Why: the seed leaves a bank open, and give/equip are dropped while a modal is up.
    await page.evaluate(async () => {
        const g = globalThis as never as { __rs2b0t: { Bank: { isOpen(): boolean; close(): Promise<boolean> } } };
        if (g.__rs2b0t.Bank.isOpen()) {
            await g.__rs2b0t.Bank.close();
        }
    });
    await clearChatDialogs(page, 'post-seed dialogs');
    let worn = false;
    for (let attempt = 0; attempt < 5 && !worn; attempt++) {
        await page.evaluate(async () => {
            const g = globalThis as never as { __rs2b0t: { Bank: { isOpen(): boolean; close(): Promise<boolean> } } };
            if (g.__rs2b0t.Bank.isOpen()) {
                await g.__rs2b0t.Bank.close();
            }
        });
        await cheatQuiet(page, '~clearinv', 800);
        assert(await cheatQuiet(page, 'give rune_scimitar 1', 1000), 'give rune scimitar');
        await page.waitForFunction(() => {
            const g = globalThis as never as { __rs2b0t: { Inventory: { count(name: string): number } } };
            return g.__rs2b0t.Inventory.count('Rune scimitar') > 0;
        }, undefined, { timeout: 10_000 });
        await page.evaluate(() => (globalThis as never as Api).__rs2b0t.Equipment.equip('Rune scimitar'));
        worn = await page.evaluate(() => (globalThis as never as Api).__rs2b0t.Equipment.items()
            .some(item => item.name === 'Rune scimitar'));
        if (!worn) {
            await clearChatDialogs(page, 'equip dialogs');
        }
    }
    assert(worn, 'equip rune scimitar');
    await setSettings(page, 'MagicAxeHut', {
        spot: 'Magic axe hut',
        loadout: '',
        food: 'Lobster',
        foodQuantity: 6,
        eatAtHp: 50,
        usePotions: true,
        // Why: leave superQuantity unset so the script's default (5 of each super potion) is exercised.
        prayerQuantity: 2,
        banking: 'Auto',
        bankLocation: 'Ardougne East',
        bankEveryMinutes: 0,
        prayerFlick: 'Protect',
        meleeStyle: 'minimum',
        diagnostics: true
    });
    await startScript(page, 'MagicAxeHut');
    let started = false;
    for (let i = 0; i < 40; i++) {
        const probe = await snap(page);
        if (probe.state === 'running') {
            started = true;
            break;
        }
        if (probe.state === 'stopped' || probe.state === 'finished') {
            console.log(`script ended before running: state=${probe.state}`);
            console.log(probe.logs.slice(-25).map(line => `  ${line}`).join('\n'));
            throw new Error(`MagicAxeHut ended before running: ${probe.state}`);
        }
        await page.waitForTimeout(500);
    }
    if (!started) {
        const probe = await snap(page);
        console.log(`script stayed ${probe.state}; logs:`);
        console.log(probe.logs.slice(-25).map(line => `  ${line}`).join('\n'));
        throw new Error(`MagicAxeHut never entered running: ${probe.state}`);
    }
    const first = await snap(page);
    console.log(`start tile=${JSON.stringify(first.tile)} equipped=${first.equipped.join(',')}`);

    console.log(`running for ${RUN_MS / 60_000} minutes`);

    const deadline = Date.now() + RUN_MS;
    let last = first;
    let earlyStop = '';
    let forcedSwarm = false;
    let forcedGenie = false;
    let swarmAt = 0;
    while (Date.now() < deadline) {
        await page.waitForTimeout(5_000);
        last = await snap(page);
        const gained = (last.attack - first.attack) + (last.strength - first.strength)
            + (last.defence - first.defence) + (last.hp - first.hp);
        if (process.env.FORCE_EVENT === '1' && !forcedSwarm && gained > 0) {
            forcedSwarm = true;
            swarmAt = Date.now();
            assert(await cheatQuiet(page, 'npcadd macro_swarm', 1500), 'spawn swarm');
            const up = async (): Promise<boolean> => page.evaluate(() =>
                (globalThis as never as Api).__rs2b0t.reader.npcs()
                    .some(n => (n.name ?? '').toLowerCase() === 'swarm' || n.id === 411));
            if (!(await up())) {
                assert(await cheatQuiet(page, 'npcadd Swarm', 1500), 'spawn Swarm');
            }
            assert(await up(), 'the swarm NPC did not appear');
            console.log('forced a swarm at the hut');
        }
        if (forcedSwarm && !forcedGenie && Date.now() - swarmAt > 60_000) {
            forcedGenie = true;
            assert(await cheatQuiet(page, '~macro_event 2', 2500), 'spawn genie');
            console.log('forced a genie at the hut');
        }
        if (last.state !== 'running') {
            earlyStop = last.state;
            break;
        }
        if (last.logs.some(line => /cannot meet target inventory|out of super potions|out of prayer potions|died/i.test(line))) {
            earlyStop = last.logs.find(line => /cannot meet target inventory|out of super potions|out of prayer potions|died/i.test(line)) ?? last.state;
            break;
        }
    }

    const lastLogs = last.logs.slice(-50);
    console.log('--- last logs ---');
    console.log(lastLogs.map(line => `  ${line}`).join('\n'));
    const xp = (last.attack - first.attack) + (last.strength - first.strength)
        + (last.defence - first.defence) + (last.hp - first.hp);
    console.log(`RESULT state=${last.state} tile=${JSON.stringify(last.tile)} combatXp=${xp} equipped=${last.equipped.join(',')}`);
    await page.screenshot({ path: 'docs/e2e/magic-axe-hut-live.png' });

    assert(!earlyStop, `stopped early: ${earlyStop}`);
    if (forcedSwarm) {
        assert(last.logs.some(line => /swarm in the hut|swarm: clear/i.test(line)), 'the custom swarm flee never ran');
        assert(last.logs.some(line => /swarm: clear/i.test(line)), 'the custom swarm flee never finished');
    }
    if (forcedGenie) {
        assert(last.logs.some(line => /random event: genie/i.test(line)), 'the forced genie was never detected');
    }
    if (forcedSwarm && forcedGenie) {
        console.log('swarm and genie were both detected and the script stayed running');
    }
    assert(xp > 0, 'no combat XP gained');
    assert(last.tile !== null && Math.max(Math.abs(last.tile.x - ARDOUGNE_EAST.x), Math.abs(last.tile.z - ARDOUGNE_EAST.z)) > 20, `still at the Ardougne start tile: ${JSON.stringify(last.tile)}`);
    console.log('PASS, provisioned, travelled and gained combat XP for the full run');
} finally {
    await page.evaluate(() => {
        const g = globalThis as never as { rs2b0t?: { runner?: { stop(reason: string): void } } };
        g.rs2b0t?.runner?.stop('harness stop');
    }).catch(() => undefined);
    await logout(page).catch(() => undefined);
    await browser.close();
    client.cleanup();
}
